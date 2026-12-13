// 頁面快照：A. 網頁結構（DOM → 單一 HTML 字串）  B. 整頁長截圖（捲動拼接）
// 由 annotator.js 呼叫，掛在 window.DNSnapshot。
(() => {
  if (window.DNSnapshot) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  // ---------------- A. 網頁結構 ----------------
  function absUrl(u, base) {
    try {
      return new URL(u, base).href;
    } catch {
      return u;
    }
  }

  function absolutizeCss(text, base) {
    if (!base) return text;
    return text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => {
      if (/^(data:|blob:|#|about:)/i.test(u)) return m;
      return `url("${absUrl(u, base)}")`;
    });
  }

  function bgFetch(url, as, maxBytes) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'fetch-resource', url, as, maxBytes }, (res) => {
          if (chrome.runtime.lastError) return resolve(null);
          resolve(res || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  async function fetchText(url) {
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (res.ok) return await res.text();
    } catch {}
    const r = await bgFetch(url, 'text');
    return r && r.text != null ? r.text : null;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(blob);
    });
  }

  async function fetchDataUrl(url, maxBytes) {
    if (/^data:/i.test(url)) return url;
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > maxBytes) return null;
        return await blobToDataUrl(blob);
      }
    } catch {}
    const r = await bgFetch(url, 'dataUrl', maxBytes);
    return r && r.dataUrl ? r.dataUrl : null;
  }

  async function sheetText(sheet, depth = 0) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      rules = null;
    }
    if (!rules) {
      if (!sheet.href) return null;
      const t = await fetchText(sheet.href);
      return t == null ? null : absolutizeCss(t, sheet.href);
    }
    const base = sheet.href || location.href;
    const out = [];
    for (const rule of rules) {
      if (rule instanceof CSSImportRule && rule.styleSheet && depth < 4) {
        const inner = await sheetText(rule.styleSheet, depth + 1);
        if (inner != null) {
          const media = rule.media && rule.media.mediaText;
          out.push(media ? `@media ${media} {\n${inner}\n}` : inner);
          continue;
        }
      }
      out.push(absolutizeCss(rule.cssText, base));
    }
    return out.join('\n');
  }

  function placeholder(doc, orig, label) {
    const r = orig.getBoundingClientRect();
    const div = doc.createElement('div');
    div.setAttribute(
      'style',
      `width:${Math.round(r.width)}px;height:${Math.round(r.height)}px;display:${getComputedStyle(orig).display === 'inline' ? 'inline-block' : 'block'};` +
        'box-sizing:border-box;border:1px dashed #999;background:repeating-linear-gradient(45deg,#f4f4f5,#f4f4f5 8px,#e4e4e7 8px,#e4e4e7 16px);' +
        'color:#666;font:12px sans-serif;display:flex;align-items:center;justify-content:center;'
    );
    div.textContent = label;
    return div;
  }

  async function captureDom({ exclude, onProgress = () => {}, imageBudget = 12e6 } = {}) {
    onProgress('讀取樣式…');
    const sheets = [...document.styleSheets];
    const sheetMap = new Map(); // ownerNode → css text
    for (const s of sheets) {
      if (!s.ownerNode) continue;
      const text = await sheetText(s);
      sheetMap.set(s.ownerNode, { text, media: s.media && s.media.mediaText, disabled: s.disabled });
    }
    const adopted = [];
    for (const s of document.adoptedStyleSheets || []) {
      try {
        adopted.push([...s.cssRules].map((r) => r.cssText).join('\n'));
      } catch {}
    }

    onProgress('複製頁面結構…');
    const root = document.documentElement;
    const clone = root.cloneNode(true);
    const origs = [root, ...root.querySelectorAll('*')];
    const clones = [clone, ...clone.querySelectorAll('*')];
    const cdoc = document.implementation.createHTMLDocument('');
    const removals = [];
    const replacements = [];
    const imgJobs = [];

    for (let i = 0; i < origs.length; i++) {
      const o = origs[i];
      const c = clones[i];
      if (!c) continue;
      const tag = o.localName;
      if (exclude && (o === exclude || exclude.contains(o))) {
        removals.push(c);
        continue;
      }
      if (tag === 'script' || tag === 'noscript' || tag === 'template' && !o.hasAttribute('shadowrootmode')) {
        removals.push(c);
        continue;
      }
      if (tag === 'base') {
        removals.push(c);
        continue;
      }
      if (tag === 'link') {
        const rel = (o.rel || '').toLowerCase();
        if (/preload|prefetch|modulepreload|preconnect|dns-prefetch|manifest/.test(rel)) {
          removals.push(c);
          continue;
        }
        if (o.href) c.setAttribute('href', o.href);
      }
      if (sheetMap.has(o)) {
        const info = sheetMap.get(o);
        if (info.text != null) {
          const st = cdoc.createElement('style');
          if (info.media && info.media !== 'all') st.setAttribute('media', info.media);
          if (info.disabled) st.setAttribute('media', 'not all');
          st.textContent = info.text;
          replacements.push([c, st]);
        }
        continue;
      }
      if (o.nodeType !== 1) continue;
      // 元件內部的 shadow DOM（開放式）用宣告式 shadow DOM 保留
      if (o.shadowRoot && o.shadowRoot.mode === 'open') {
        const tpl = cdoc.createElement('template');
        tpl.setAttribute('shadowrootmode', 'open');
        let inner = o.shadowRoot.innerHTML;
        for (const s of o.shadowRoot.adoptedStyleSheets || []) {
          try {
            inner = `<style>${[...s.cssRules].map((r) => r.cssText).join('\n')}</style>` + inner;
          } catch {}
        }
        tpl.innerHTML = inner;
        c.prepend(tpl);
      }
      switch (tag) {
        case 'img': {
          const src = o.currentSrc || o.src || o.getAttribute('data-src') || '';
          c.removeAttribute('srcset');
          c.removeAttribute('sizes');
          c.removeAttribute('loading');
          if (src) {
            c.setAttribute('src', absUrl(src, location.href));
            imgJobs.push({ el: c, url: absUrl(src, location.href) });
          }
          break;
        }
        case 'source':
          if (o.parentElement && o.parentElement.localName === 'picture') removals.push(c);
          break;
        case 'input':
          if (o.type === 'checkbox' || o.type === 'radio') {
            if (o.checked) c.setAttribute('checked', '');
            else c.removeAttribute('checked');
          } else if (o.type !== 'password' && o.type !== 'file') {
            c.setAttribute('value', o.value);
          }
          break;
        case 'textarea':
          c.textContent = o.value;
          break;
        case 'select':
          [...c.options].forEach((opt, k) => {
            if (o.options[k] && o.options[k].selected) opt.setAttribute('selected', '');
            else opt.removeAttribute('selected');
          });
          break;
        case 'canvas':
          try {
            const img = cdoc.createElement('img');
            img.src = o.toDataURL('image/png');
            img.setAttribute('style', c.getAttribute('style') || '');
            img.className = c.className;
            img.width = o.width;
            img.height = o.height;
            img.style.width = o.getBoundingClientRect().width + 'px';
            img.style.height = o.getBoundingClientRect().height + 'px';
            replacements.push([c, img]);
          } catch {
            replacements.push([c, placeholder(cdoc, o, '（canvas 無法擷取）')]);
          }
          break;
        case 'iframe':
        case 'frame':
        case 'embed':
        case 'object':
          replacements.push([c, placeholder(cdoc, o, `（${tag} 內容未擷取）`)]);
          break;
        case 'video': {
          if (o.poster) c.setAttribute('poster', absUrl(o.poster, location.href));
          c.removeAttribute('autoplay');
          break;
        }
      }
      // 內部捲動位置，檢視時還原
      if (o.scrollTop > 0 || o.scrollLeft > 0) c.setAttribute('data-dn-scroll', `${o.scrollTop},${o.scrollLeft}`);
    }

    for (const c of removals) c.remove();
    for (const [c, n] of replacements) c.replaceWith(n);

    // 圖片轉成內嵌，離線也看得到（有總量上限）
    let used = 0;
    let done = 0;
    const uniq = new Map();
    for (const job of imgJobs) {
      if (!uniq.has(job.url)) uniq.set(job.url, []);
      uniq.get(job.url).push(job.el);
    }
    const urls = [...uniq.keys()];
    const CONC = 6;
    let idx = 0;
    async function worker() {
      while (idx < urls.length) {
        const url = urls[idx++];
        if (used < imageBudget) {
          const data = await fetchDataUrl(url, Math.min(2.5e6, imageBudget - used));
          if (data) {
            used += data.length;
            for (const el of uniq.get(url)) el.setAttribute('src', data);
          }
        }
        done++;
        onProgress(`內嵌圖片 ${done}/${urls.length}…`);
      }
    }
    await Promise.all(Array.from({ length: CONC }, worker));

    // head：編碼、base（讓沒內嵌的資源在有網路時仍能載入）、停用動畫
    let head = clone.querySelector('head');
    if (!head) {
      head = cdoc.createElement('head');
      clone.prepend(head);
    }
    const meta = cdoc.createElement('meta');
    meta.setAttribute('charset', 'utf-8');
    const base = cdoc.createElement('base');
    base.setAttribute('href', location.href);
    base.setAttribute('target', '_blank');
    const freeze = cdoc.createElement('style');
    freeze.textContent =
      '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important}';
    head.prepend(meta, base);
    head.append(freeze);
    for (const t of adopted) {
      const st = cdoc.createElement('style');
      st.textContent = t;
      head.append(st);
    }
    clone.querySelectorAll('[data-dn-ui]').forEach((n) => n.remove());

    const doctype = document.doctype ? `<!DOCTYPE ${document.doctype.name}>` : '<!DOCTYPE html>';
    return doctype + '\n' + clone.outerHTML;
  }

  // ---------------- B. 整頁長截圖 ----------------
  function capture() {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'capture' }, (res) => {
        if (chrome.runtime.lastError || !res || !res.dataUrl) return resolve(null);
        resolve(res.dataUrl);
      });
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  async function captureFullPage({ maxHeight = 16000, onProgress = () => {} } = {}) {
    const se = document.scrollingElement || document.documentElement;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const docH = Math.max(vh, Math.min(se.scrollHeight, maxHeight));
    const startX = window.scrollX;
    const startY = window.scrollY;

    const all = [...document.querySelectorAll('body *')];
    const fixed = [];
    const sticky = [];
    for (const el of all) {
      if (el.closest('[data-dn-ui]')) continue;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed') fixed.push(el);
      else if (cs.position === 'sticky') sticky.push({ el, top: parseFloat(cs.top) });
    }
    const hidden = [];
    const hide = (el) => {
      hidden.push([el, el.style.getPropertyValue('visibility'), el.style.getPropertyPriority('visibility')]);
      el.style.setProperty('visibility', 'hidden', 'important');
    };
    const unhideFrom = (k) => {
      while (hidden.length > k) {
        const [el, v, p] = hidden.pop();
        if (v) el.style.setProperty('visibility', v, p);
        else el.style.removeProperty('visibility');
      }
    };

    const canvas = document.createElement('canvas');
    canvas.width = vw;
    canvas.height = docH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, vw, docH);

    const positions = [];
    for (let y = 0; y < docH; y += vh) positions.push(Math.min(y, Math.max(0, docH - vh)));
    const uniqPos = [...new Set(positions)];

    let lastCapture = 0;
    try {
      for (let i = 0; i < uniqPos.length; i++) {
        onProgress(`長截圖 ${i + 1}/${uniqPos.length}…`);
        window.scrollTo({ left: 0, top: uniqPos[i], behavior: 'instant' });
        await sleep(i === 0 ? 150 : 300);
        await frames();
        const fixedCount = hidden.length;
        if (i > 0) {
          if (i === 1) fixed.forEach(hide);
          for (const s of sticky) {
            const r = s.el.getBoundingClientRect();
            if (!isNaN(s.top) && Math.abs(r.top - s.top) < 2) hide(s.el);
          }
          await frames();
        }
        // captureVisibleTab 每秒最多約 2 次
        const wait = 550 - (Date.now() - lastCapture);
        if (wait > 0) await sleep(wait);
        const dataUrl = await capture();
        lastCapture = Date.now();
        if (i > 0) unhideFrom(i === 1 ? fixedCount + fixed.length : fixedCount);
        if (!dataUrl) {
          if (i === 0) throw new Error('截圖失敗');
          continue;
        }
        const img = await loadImage(dataUrl);
        const actualY = window.scrollY;
        ctx.drawImage(img, 0, 0, img.width, img.height, 0, actualY, vw, vh);
      }
    } finally {
      unhideFrom(0);
      window.scrollTo({ left: startX, top: startY, behavior: 'instant' });
    }
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.82), docW: vw, docH, viewportH: vh };
  }

  window.DNSnapshot = { captureDom, captureFullPage };
})();
