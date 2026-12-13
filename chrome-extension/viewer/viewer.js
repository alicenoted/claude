// 快照檢視器：同一份程式用在
//   1. 擴充功能內的檢視頁（viewer.html?id=...，資料在 chrome.storage，改動自動同步 GitHub）
//   2. 獨立快照檔（資料內嵌在 #dn-data，回覆先存瀏覽器，按「同步」寫回 GitHub）
(() => {
  const dataEl = document.getElementById('dn-data');
  const STANDALONE = !!dataEl;
  const app = document.getElementById('app');

  let review = null;
  let dom = '';
  let shot = null;
  let repo = null;
  let mode = 'dom';
  let fit = true;
  let hideDone = false;
  let activeId = null;
  const hidden = new Set();

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const el = (tag, attrs = {}, html = '') => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    e.innerHTML = html;
    return e;
  };

  function stripLocal(r) {
    const { dirty, rev, snapshotDirty, snapshotRev, annotatedKey, ...rest } = r;
    return rest;
  }

  // ---------------- 資料來源 ----------------
  const extSource = {
    async load() {
      const id = new URLSearchParams(location.search).get('id');
      review = await DN.store.getReview(id);
      if (!review) return false;
      dom = await DN.store.get('snapdom:' + id, '');
      shot = await DN.store.get('snapshot:' + id, null);
      const s = await DN.store.getSettings();
      repo = { owner: s.github.owner, repo: s.github.repo, branch: s.github.branch, path: review.syncedPath || DN.reviewPath(review) };
      chrome.runtime.sendMessage({ type: 'pull-review', id }).catch(() => {});
      chrome.storage.onChanged.addListener((ch, area) => {
        if (area !== 'local') return;
        if (ch.reviews) {
          const r = (ch.reviews.newValue || {})[review.id];
          if (r) {
            review = r;
            renderMarks();
            renderList();
          }
        }
        if (ch.reviews || ch.syncState) renderSync();
      });
      return true;
    },
    async save(fn) {
      review = await DN.store.updateReview(review.id, (cur) => (cur ? fn(cur) : cur));
    },
  };

  const LS_KEY = () => 'dn-review:' + review.id;
  const fileSource = {
    async load() {
      const data = JSON.parse(dataEl.textContent);
      review = data.review;
      dom = data.dom || '';
      shot = data.shot || null;
      repo = data.repo || null;
      try {
        const local = JSON.parse(localStorage.getItem(LS_KEY()) || 'null');
        if (local) review = DN.mergeReview(review, local).merged;
      } catch {}
      if (getToken()) setTimeout(() => syncFile({ quiet: true }), 300);
      return true;
    },
    async save(fn) {
      review = fn(structuredClone(review));
      localStorage.setItem(LS_KEY(), JSON.stringify(review));
      localStorage.setItem(LS_KEY() + ':pending', '1');
    },
  };
  const source = STANDALONE ? fileSource : extSource;

  // ---------------- 獨立檔：GitHub 同步 ----------------
  function getToken() {
    try {
      return sessionStorage.getItem('dn-gh-token') || localStorage.getItem('dn-gh-token') || '';
    } catch {
      return '';
    }
  }

  function askToken() {
    return new Promise((resolve) => {
      const bg = el(
        'div',
        { class: 'modal-bg' },
        `<div class="modal">
          <h3>同步到 GitHub</h3>
          <p>請貼上可寫入 <b>${esc(repo.owner)}/${esc(repo.repo)}</b> 的 GitHub token（與擴充功能設定頁用的同一把）。只會存在這台電腦的瀏覽器裡。</p>
          <input type="password" placeholder="github_pat_…" autocomplete="off">
          <div class="row"><label><input type="checkbox"> 記住（下次打開快照檔自動同步）</label>
          <button class="lbtn" data-a="cancel">取消</button><button class="hbtn primary" data-a="ok">同步</button></div>
        </div>`
      );
      document.body.appendChild(bg);
      const input = bg.querySelector('input[type=password]');
      input.focus();
      const done = (val) => {
        bg.remove();
        resolve(val);
      };
      bg.querySelector('[data-a=cancel]').onclick = () => done('');
      const ok = () => {
        const t = input.value.trim();
        if (!t) return;
        if (bg.querySelector('input[type=checkbox]').checked) localStorage.setItem('dn-gh-token', t);
        else sessionStorage.setItem('dn-gh-token', t);
        done(t);
      };
      bg.querySelector('[data-a=ok]').onclick = ok;
      input.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
    });
  }

  let syncing = false;
  async function syncFile({ quiet = false } = {}) {
    if (!repo || !repo.owner || !repo.repo) return toast('這個快照檔沒有 GitHub repo 資訊');
    if (syncing) return;
    let token = getToken();
    if (!token) {
      if (quiet) return;
      token = await askToken();
      if (!token) return;
    }
    syncing = true;
    setSyncText('同步中…');
    try {
      const gh = GH.client({ owner: repo.owner, repo: repo.repo, branch: repo.branch || 'main', token });
      const remoteText = await gh.readText(repo.path + '/review.json');
      const remote = remoteText ? JSON.parse(remoteText).review : null;
      // 以 repo 上的版本為主，把這裡新增的回覆／狀態合併上去
      const pushRes = remote ? DN.mergeReview(remote, review) : { merged: review, changed: true };
      const pending = localStorage.getItem(LS_KEY() + ':pending') === '1';
      if (pushRes.changed && pending) {
        const merged = pushRes.merged;
        await gh.commitFiles(
          [
            { path: repo.path + '/review.json', text: JSON.stringify({ version: 1, review: stripLocal(merged) }, null, 2) + '\n' },
            { path: repo.path + '/notes.md', text: DN.reviewToMarkdown({ ...merged, syncedPath: repo.path }) },
          ],
          `快照檔留言同步：${review.title}`.slice(0, 120)
        );
      }
      review = pushRes.merged;
      localStorage.setItem(LS_KEY(), JSON.stringify(review));
      localStorage.removeItem(LS_KEY() + ':pending');
      renderMarks();
      renderList();
      setSyncText('已同步 ' + DN.formatDateTime(Date.now()).slice(11), 'ok');
      if (!quiet) toast(pushRes.changed && pending ? '已同步到 GitHub' : '已是最新');
    } catch (e) {
      setSyncText('同步失敗', 'err');
      if (e.status === 401) {
        sessionStorage.removeItem('dn-gh-token');
        localStorage.removeItem('dn-gh-token');
      }
      toast(e.message || String(e));
    } finally {
      syncing = false;
    }
  }

  // ---------------- 畫面 ----------------
  let toastTimer;
  function toast(msg) {
    let t = document.querySelector('.toast');
    if (!t) {
      t = el('div', { class: 'toast' });
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function setSyncText(text, cls = '') {
    const s = app.querySelector('.sync');
    if (!s) return;
    s.textContent = text;
    s.className = 'sync ' + cls;
  }

  async function renderSync() {
    if (STANDALONE) return;
    const st = await DN.store.get('syncState', {});
    const s = await DN.store.getSettings();
    if (!s.github.token || !s.github.repo) return setSyncText('尚未設定 GitHub（只存在瀏覽器）');
    if (review.dirty || review.snapshotDirty) {
      if (st.lastError) return setSyncText('同步失敗：' + st.lastError, 'err');
      return setSyncText('等待同步…');
    }
    setSyncText('已同步到 GitHub', 'ok');
  }

  function renderShell() {
    const snap = review.snapshot;
    app.innerHTML = `
      <header class="v-head">
        <div class="v-title">
          <b>頁面檢查：${esc(review.title)}</b>
          <span class="sub"><a href="${esc(review.url)}" target="_blank" rel="noopener">${esc(review.url)}</a>
          ${review.project ? ' · ' + esc(review.project) : ''}
          ${snap ? ' · 快照 ' + DN.formatDateTime(snap.takenAt) : ' · 尚未建立快照'}</span>
        </div>
        <div class="v-actions">
          <div class="seg mode">
            <button data-mode="dom" ${dom ? '' : 'disabled'}>網頁</button>
            <button data-mode="shot" ${shot ? '' : 'disabled'}>截圖</button>
          </div>
          <button class="hbtn" data-a="zoom">符合寬度</button>
          <button class="hbtn primary" data-a="copy">複製修改清單</button>
          ${STANDALONE ? '<button class="hbtn" data-a="sync">同步 GitHub</button>' : '<button class="hbtn" data-a="download">下載 HTML 檔</button>'}
          <span class="sync"></span>
        </div>
      </header>
      <div class="v-main">
        <section class="stage-scroll"><div class="stage-outer"><div class="stage"><div class="content"></div><div class="marks"></div></div></div></section>
        <aside class="side">
          <div class="side-head">
            <div class="row"><h2>Note</h2>
              <button class="lbtn" data-a="show-all">全部顯示</button>
              <button class="lbtn" data-a="hide-all">全部隱藏</button>
            </div>
            <div class="row"><label><input type="checkbox" data-a="hide-done"> 隱藏已完成</label></div>
          </div>
          <div class="list"></div>
        </aside>
      </div>`;
    app.querySelector('.v-head').addEventListener('click', onHeadClick);
    app.querySelector('.side-head').addEventListener('click', onSideHeadClick);
    app.querySelector('[data-a="hide-done"]').addEventListener('change', (e) => {
      hideDone = e.target.checked;
      renderMarks();
      renderList();
    });
    if (STANDALONE) setSyncText(getToken() ? '' : '回覆會先存在這台電腦');
  }

  function renderStage() {
    const snap = review.snapshot;
    const content = app.querySelector('.content');
    content.innerHTML = '';
    if (!snap || (!dom && !shot)) {
      app.querySelector('.stage-outer').innerHTML = '<div class="empty-stage">這次檢查還沒有快照。<br>回到網頁，在標註工具列按「快照」。</div>';
      return;
    }
    if (mode === 'dom' && !dom) mode = 'shot';
    if (mode === 'shot' && !shot) mode = 'dom';
    app.querySelectorAll('.seg.mode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    const W = snap.docW, H = snap.docH;
    if (mode === 'dom') {
      const f = document.createElement('iframe');
      // 擴充功能頁面會被 Chrome 套用 75% 預設字級；同源 iframe 也會被影響，所以在擴充功能內用完全隔離的 iframe。
      // 獨立快照檔沒有這個問題，保留同源以便還原內部捲動位置。
      f.setAttribute('sandbox', STANDALONE ? 'allow-same-origin' : '');
      f.width = W;
      f.height = H;
      f.style.width = W + 'px';
      f.style.height = H + 'px';
      f.srcdoc = dom;
      f.addEventListener('load', () => {
        try {
          f.contentDocument.querySelectorAll('[data-dn-scroll]').forEach((n) => {
            const [t, l] = n.getAttribute('data-dn-scroll').split(',').map(Number);
            n.scrollTop = t;
            n.scrollLeft = l;
          });
        } catch {}
      });
      content.appendChild(f);
    } else {
      const img = el('img', { class: 'shot', src: shot, alt: '整頁截圖' });
      img.style.width = W + 'px';
      content.appendChild(img);
    }
    layout();
  }

  function scale() {
    const snap = review.snapshot;
    if (!snap) return 1;
    const avail = app.querySelector('.stage-scroll').clientWidth - 40;
    return fit ? Math.min(1, avail / snap.docW) : 1;
  }

  function layout() {
    const snap = review.snapshot;
    if (!snap) return;
    const s = scale();
    const outer = app.querySelector('.stage-outer');
    const stage = app.querySelector('.stage');
    outer.style.width = snap.docW * s + 'px';
    outer.style.height = snap.docH * s + 'px';
    stage.style.width = snap.docW + 'px';
    stage.style.height = snap.docH + 'px';
    stage.style.transform = `scale(${s})`;
    app.querySelector('[data-a="zoom"]').textContent = fit ? '縮放：符合寬度' : '縮放：100%';
  }

  function noteRect(n) {
    const snap = review.snapshot;
    return (snap && snap.noteRects && snap.noteRects[n.id]) || n.rect;
  }

  function isShown(n) {
    return !hidden.has(n.id) && !(hideDone && n.status === 'done');
  }

  function renderMarks() {
    const box = app.querySelector('.marks');
    if (!box || !review.snapshot) return;
    box.innerHTML = '';
    for (const n of review.notes) {
      if (!isShown(n)) continue;
      const r = noteRect(n);
      if (!r) continue;
      const color = n.status === 'done' ? '#8b8d98' : DN.priorityOf(n.priority).color;
      const m = el(
        'div',
        { class: `mark ${n.shape === 'ellipse' ? 'ellipse' : ''} ${n.status === 'done' ? 'done' : ''} ${n.id === activeId ? 'focus' : ''}`, 'data-id': n.id },
        `<div class="badge" title="${esc(n.text)}">${n.n}</div>`
      );
      m.style.setProperty('--c', color);
      Object.assign(m.style, { left: r.x + 'px', top: r.y + 'px', width: Math.max(r.w, 4) + 'px', height: Math.max(r.h, 4) + 'px' });
      m.querySelector('.badge').addEventListener('click', () => focusNote(n.id, { fromMark: true }));
      box.appendChild(m);
    }
  }

  function renderList() {
    const list = app.querySelector('.list');
    if (!list) return;
    const notes = review.notes.filter((n) => !(hideDone && n.status === 'done'));
    app.querySelector('.side-head h2').textContent = `Note（待處理 ${review.notes.filter((n) => n.status !== 'done').length} / 共 ${review.notes.length}）`;
    // 保留正在輸入的回覆
    const drafts = {};
    list.querySelectorAll('.card').forEach((c) => {
      const ta = c.querySelector('textarea');
      if (ta && ta.value) drafts[c.dataset.id] = ta.value;
    });
    list.innerHTML = notes.length ? '' : '<p style="color:#71717a;text-align:center">沒有 note</p>';
    for (const n of notes) {
      const p = DN.priorityOf(n.priority);
      const color = n.status === 'done' ? '#8b8d98' : p.color;
      const t = n.target || {};
      const late = review.snapshot && !(review.snapshot.noteRects || {})[n.id];
      const card = el(
        'div',
        { class: `card ${n.status === 'done' ? 'done' : ''} ${hidden.has(n.id) ? 'off' : ''} ${n.id === activeId ? 'active' : ''}`, 'data-id': n.id },
        `<div class="card-head">
           <input type="checkbox" title="在畫面上顯示／隱藏" ${hidden.has(n.id) ? '' : 'checked'}>
           <span class="num" style="background:${color}">#${n.n}</span>
           <span class="tag">${p.label}</span><span class="tag">${esc(n.category)}</span>
           <span class="grow"></span>
           <button class="stat ${n.status === 'done' ? 'done' : ''}">${n.status === 'done' ? '✓ 已完成' : '標記完成'}</button>
         </div>
         <div class="text">${esc(n.text || '（未填寫）')}</div>
         ${t.text || t.selector ? `<div class="meta">${t.text ? '「' + esc(t.text.slice(0, 60)) + '」 ' : ''}${t.selector ? `<code>${esc(t.selector)}</code>` : ''}</div>` : ''}
         ${late ? '<div class="late">快照之後才新增，位置以當時畫面為準（重新快照可更新）</div>' : ''}
         <div class="replies">${(n.replies || [])
           .map((r) => `<div class="reply"><time>${DN.formatDateTime(r.createdAt)}</time>${esc(r.text)}</div>`)
           .join('')}</div>
         <div class="reply-row"><textarea rows="1" placeholder="回覆、補充想法…（Ctrl/⌘+Enter 送出）"></textarea><button>回覆</button></div>`
      );
      const ta = card.querySelector('textarea');
      if (drafts[n.id]) ta.value = drafts[n.id];
      card.querySelector('input[type=checkbox]').addEventListener('change', (e) => {
        if (e.target.checked) hidden.delete(n.id);
        else hidden.add(n.id);
        card.classList.toggle('off', !e.target.checked);
        renderMarks();
      });
      card.querySelector('.num').addEventListener('click', () => focusNote(n.id));
      card.querySelector('.text').addEventListener('click', () => focusNote(n.id));
      card.querySelector('.stat').addEventListener('click', () => toggleStatus(n.id));
      const send = () => addReply(n.id, ta);
      card.querySelector('.reply-row button').addEventListener('click', send);
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          send();
        }
      });
      list.appendChild(card);
    }
  }

  function focusNote(id, { fromMark = false } = {}) {
    activeId = id;
    hidden.delete(id);
    renderMarks();
    renderList();
    const n = review.notes.find((x) => x.id === id);
    const r = n && noteRect(n);
    if (r && review.snapshot && !fromMark) {
      const s = scale();
      const sc = app.querySelector('.stage-scroll');
      sc.scrollTo({ top: Math.max(0, r.y * s - 120), left: Math.max(0, r.x * s - 80), behavior: 'smooth' });
    }
    const card = app.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
    if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  async function toggleStatus(id) {
    await source.save((r) => {
      const n = r.notes.find((x) => x.id === id);
      if (n) {
        n.status = n.status === 'done' ? 'open' : 'done';
        n.statusAt = Date.now();
      }
      return r;
    });
    renderMarks();
    renderList();
    if (STANDALONE) setSyncText('有變更尚未同步');
  }

  async function addReply(id, ta) {
    const text = ta.value.trim();
    if (!text) return;
    ta.value = '';
    await source.save((r) => {
      const n = r.notes.find((x) => x.id === id);
      if (n) n.replies = [...(n.replies || []), { id: DN.uid(), text, createdAt: Date.now(), from: STANDALONE ? 'file' : 'viewer' }];
      return r;
    });
    renderList();
    if (STANDALONE) setSyncText('有變更尚未同步');
  }

  async function onHeadClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.mode) {
      mode = b.dataset.mode;
      renderStage();
      renderMarks();
      return;
    }
    switch (b.dataset.a) {
      case 'zoom':
        fit = !fit;
        layout();
        break;
      case 'copy': {
        const ok = await DN.copyText(DN.reviewToMarkdown(review, { forClaude: true }));
        toast(ok ? '已複製，可以直接貼給 Claude' : '複製失敗');
        break;
      }
      case 'sync':
        syncFile();
        break;
      case 'download':
        downloadStandalone();
        break;
    }
  }

  function onSideHeadClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.a === 'show-all') hidden.clear();
    if (b.dataset.a === 'hide-all') review.notes.forEach((n) => hidden.add(n.id));
    renderMarks();
    renderList();
  }

  async function downloadStandalone() {
    toast('產生中…');
    const html = await DNStandalone.build({
      review: stripLocal(review),
      dom,
      shot,
      repo: repo && repo.owner ? { owner: repo.owner, repo: repo.repo, branch: repo.branch, path: repo.path } : null,
    });
    const blob = new Blob([html], { type: 'text/html' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `頁面檢查-${DN.slugify(review.title, 30)}-${DN.stamp(review.snapshot ? review.snapshot.takenAt : review.createdAt)}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  window.addEventListener('resize', () => {
    layout();
  });

  (async () => {
    const ok = await source.load();
    if (!ok) {
      app.innerHTML = '<p style="padding:40px;text-align:center">找不到這次頁面檢查（可能已被刪除）。</p>';
      return;
    }
    document.title = '頁面檢查：' + review.title;
    renderShell();
    renderStage();
    renderMarks();
    renderList();
    renderSync();
  })();
})();
