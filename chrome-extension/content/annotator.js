// 頁面標註工具：框選／圈選／選元素 → 寫 note；複製給 Claude 的清單；建立快照。
// 透過 chrome.scripting.executeScript 注入（lib/shared.js、content/snapshot.js 先載入）。
(() => {
  const pendingAction = window.__devNotesAction || null;
  window.__devNotesAction = null;
  if (window.__devNotesAnnotator) {
    window.__devNotesAnnotator.handle(pendingAction || 'toggle');
    return;
  }

  const { store } = DN;

  // ---------- 狀態 ----------
  let key = DN.pageKey(location.href);
  let review = null;
  let settings = { domainMap: [] };
  let tool = 'rect';
  let showDone = false;
  let shapesHidden = false;
  let editing = null; // { mode: 'new', draft } | { mode: 'edit', id }
  let busy = false;
  const anchorCache = new Map();
  const shapeEls = new Map();
  const cleanups = [];

  // ---------- DOM ----------
  const host = document.createElement('dev-notes-root');
  host.setAttribute('data-dn-ui', '');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;display:block;';
  const root = host.attachShadow({ mode: 'closed' });
  document.documentElement.appendChild(host);

  const ICON = {
    browse: '<path d="M5 3l14 8-6 1.5L10 19z"/>',
    rect: '<rect x="4" y="5" width="16" height="14" rx="1.5"/>',
    ellipse: '<ellipse cx="12" cy="12" rx="9" ry="7"/>',
    element: '<rect x="6" y="6" width="12" height="12" rx="1" stroke-dasharray="3 2"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 5.1A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
    camera: '<path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13" r="3.5"/>',
    viewer: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M15 9v11"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
  };
  const svg = (name) =>
    `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`;

  root.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; font-family: system-ui, -apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif; }
  .layer { position: fixed; inset: 0; pointer-events: none; }
  .layer.drawing { pointer-events: auto; cursor: crosshair; }
  .layer.picking { pointer-events: auto; cursor: pointer; }
  .shape { position: fixed; border: 2.5px solid var(--c); background: color-mix(in srgb, var(--c) 7%, transparent); border-radius: 4px; pointer-events: none; }
  .shape.ellipse { border-radius: 50%; }
  .shape.done { border-style: dashed; opacity: .55; }
  .shape.flash { animation: flash .9s ease 2; }
  @keyframes flash { 50% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--c) 35%, transparent); } }
  .badge { position: absolute; top: -13px; left: -13px; min-width: 24px; height: 24px; padding: 0 6px; border-radius: 12px; background: var(--c); color: #fff;
    font: 700 13px/24px system-ui, sans-serif; text-align: center; pointer-events: auto; cursor: pointer; box-shadow: 0 1px 4px rgba(0,0,0,.3); }
  .badge .tip { display: none; position: absolute; left: 28px; top: 0; width: max-content; max-width: 280px; padding: 6px 9px; border-radius: 8px;
    background: #18181b; color: #fafafa; font: 500 12.5px/1.45 system-ui, sans-serif; text-align: left; white-space: pre-wrap; box-shadow: 0 4px 16px rgba(0,0,0,.25); }
  .badge:hover .tip { display: block; }
  .shapes.hidden .shape { display: none; }
  .draft { position: fixed; border: 2.5px dashed #7c3aed; background: rgba(124,58,237,.08); display: none; pointer-events: none; }
  .draft.ellipse { border-radius: 50%; }
  .hover { position: fixed; border: 2px solid #7c3aed; background: rgba(124,58,237,.10); display: none; pointer-events: none; border-radius: 3px; }
  .hover span { position: absolute; left: -2px; bottom: 100%; margin-bottom: 3px; background: #7c3aed; color: #fff; font: 600 11px/1 ui-monospace, monospace;
    padding: 4px 6px; border-radius: 4px; white-space: nowrap; max-width: 420px; overflow: hidden; text-overflow: ellipsis; }

  .tb { position: fixed; left: 50%; transform: translateX(-50%); bottom: 18px; display: flex; align-items: center; gap: 4px; padding: 6px;
    background: #18181b; color: #e4e4e7; border-radius: 14px; box-shadow: 0 8px 30px rgba(0,0,0,.35); pointer-events: auto; font-size: 13px; user-select: none; }
  .tb.top { bottom: auto; top: 18px; }
  .tb button { all: unset; display: inline-flex; align-items: center; gap: 5px; padding: 7px 9px; border-radius: 9px; cursor: pointer; color: #d4d4d8; font: 500 13px system-ui, sans-serif; white-space: nowrap; }
  .tb button:hover { background: #27272a; color: #fff; }
  .tb button.on { background: #7c3aed; color: #fff; }
  .tb .sep { width: 1px; height: 22px; background: #3f3f46; margin: 0 3px; }
  .tb .count { padding: 0 6px; color: #a1a1aa; font-size: 12.5px; white-space: nowrap; }
  .tb .count b { color: #fff; }
  .menu { position: absolute; right: 6px; bottom: calc(100% + 8px); background: #18181b; border-radius: 10px; padding: 5px; display: none; flex-direction: column; min-width: 190px; box-shadow: 0 8px 30px rgba(0,0,0,.35); }
  .tb.top .menu { bottom: auto; top: calc(100% + 8px); }
  .menu.open { display: flex; }
  .menu button { justify-content: flex-start; }
  .kbd { margin-left: auto; color: #71717a; font: 11px ui-monospace, monospace; }

  .pop { position: fixed; width: 340px; background: #fff; color: #18181b; border-radius: 12px; box-shadow: 0 12px 40px rgba(0,0,0,.28), 0 0 0 1px rgba(0,0,0,.06);
    pointer-events: auto; display: none; flex-direction: column; gap: 10px; padding: 12px; font-size: 13px; }
  .pop.open { display: flex; }
  .pop-head { display: flex; align-items: center; gap: 8px; }
  .num { background: #7c3aed; color: #fff; border-radius: 10px; padding: 1px 8px; font-weight: 700; font-size: 12px; }
  .target { flex: 1; color: #71717a; font: 11.5px ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pop :where(button) { all: unset; cursor: pointer; }
  .x { color: #a1a1aa; padding: 2px 6px; border-radius: 6px; }
  .x:hover { background: #f4f4f5; color: #18181b; }
  textarea, input.reply { width: 100%; border: 1px solid #d4d4d8; border-radius: 8px; padding: 8px 10px; font: 14px/1.5 system-ui, "PingFang TC", "Noto Sans TC", sans-serif; color: #18181b; background: #fff; outline: none; resize: vertical; }
  textarea { min-height: 84px; }
  textarea:focus, input.reply:focus { border-color: #7c3aed; box-shadow: 0 0 0 3px rgba(124,58,237,.15); }
  .row { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
  .row > label { width: 34px; color: #71717a; font-size: 12px; }
  .chip { padding: 3px 9px; border-radius: 999px; border: 1px solid #e4e4e7; font-size: 12.5px; color: #3f3f46; }
  .chip:hover { border-color: #a1a1aa; }
  .chip.on { background: #18181b; border-color: #18181b; color: #fff; }
  .chip.p.on { background: var(--c); border-color: var(--c); }
  .replies { display: flex; flex-direction: column; gap: 6px; max-height: 150px; overflow: auto; }
  .reply-item { background: #f4f4f5; border-radius: 8px; padding: 6px 8px; font-size: 12.5px; line-height: 1.45; white-space: pre-wrap; }
  .reply-item time { display: block; color: #a1a1aa; font-size: 11px; }
  .reply-row { display: flex; gap: 6px; }
  .actions { display: flex; gap: 6px; align-items: center; }
  .actions .grow { flex: 1; }
  .btn { padding: 6px 12px; border-radius: 8px; font-weight: 600; font-size: 13px; }
  .btn.primary { background: #7c3aed; color: #fff; }
  .btn.primary:hover { background: #6d28d9; }
  .btn.ghost { color: #3f3f46; }
  .btn.ghost:hover { background: #f4f4f5; }
  .btn.danger { color: #dc2626; }
  .btn.danger:hover { background: #fef2f2; }
  .btn.small { padding: 6px 10px; background: #18181b; color: #fff; }
  .hint { color: #a1a1aa; font-size: 11.5px; }

  .toast { position: fixed; left: 50%; transform: translateX(-50%); bottom: 76px; background: #18181b; color: #fafafa; padding: 9px 14px; border-radius: 10px;
    font: 500 13px system-ui, "PingFang TC", sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,.3); display: none; align-items: center; gap: 10px; pointer-events: auto; }
  .tb.top ~ .toast { bottom: auto; top: 76px; }
  .toast.show { display: flex; }
  .toast button { all: unset; cursor: pointer; color: #c4b5fd; font-weight: 600; }
  .capturing .tb, .capturing .pop, .capturing .toast, .capturing .shapes, .capturing .hover, .capturing .draft { visibility: hidden !important; }
</style>
<div class="wrap">
  <div class="layer">
    <div class="shapes"></div>
    <div class="draft"></div>
    <div class="hover"><span></span></div>
  </div>
  <div class="tb">
    <button data-tool="browse" title="操作頁面（V）：可以正常點擊、捲動網頁">${svg('browse')}</button>
    <button data-tool="rect" title="框選（R）">${svg('rect')}框選</button>
    <button data-tool="ellipse" title="圈選（O）">${svg('ellipse')}圈選</button>
    <button data-tool="element" title="選取元素（E）：點一下就選定按鈕或區塊">${svg('element')}選元素</button>
    <div class="sep"></div>
    <span class="count"></span>
    <button data-act="toggle-shapes" title="隱藏／顯示標記（H）">${svg('eye')}</button>
    <button data-act="copy" title="複製給 Claude 的修改清單">${svg('copy')}複製清單</button>
    <button data-act="snapshot" title="把整頁與所有 note 存成快照">${svg('camera')}快照</button>
    <button data-act="more" title="更多">${svg('more')}</button>
    <button data-act="close" title="關閉標註工具（Esc）">${svg('close')}</button>
    <div class="menu">
      <button data-act="toggle-done">顯示已完成的 note</button>
      <button data-act="viewer">開啟快照檢視頁</button>
      <button data-act="copy-all">複製完整清單（含已完成、留言）</button>
      <button data-act="finish">結束這次檢查…</button>
      <button data-act="move">工具列移到上方</button>
      <button data-act="dashboard">開啟管理頁</button>
    </div>
  </div>
  <div class="pop"></div>
  <div class="toast"></div>
</div>`;

  const $ = (s) => root.querySelector(s);
  const wrap = $('.wrap');
  const layer = $('.layer');
  const shapesBox = $('.shapes');
  const draftEl = $('.draft');
  const hoverEl = $('.hover');
  const tb = $('.tb');
  const menu = $('.menu');
  const pop = $('.pop');
  const toastEl = $('.toast');

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // ---------- 工具函式 ----------
  function isOurs(el) {
    return el === host || host.contains(el);
  }
  function elementAt(x, y) {
    const list = document.elementsFromPoint(x, y);
    return list.find((e) => !isOurs(e) && e !== document.documentElement) || document.body;
  }

  function cssPath(el) {
    if (!el || el.nodeType !== 1) return '';
    const parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) {
        parts.unshift('#' + CSS.escape(el.id));
        break;
      }
      let part = el.localName;
      const testId = el.getAttribute('data-testid');
      if (testId) {
        part += `[data-testid="${testId.replace(/"/g, '\\"')}"]`;
      } else {
        const parent = el.parentElement;
        if (parent) {
          const same = [...parent.children].filter((c) => c.localName === el.localName);
          if (same.length > 1) part += `:nth-of-type(${same.indexOf(el) + 1})`;
        }
      }
      parts.unshift(part);
      if (el.localName === 'body') break;
      el = el.parentElement;
    }
    return parts.join(' > ');
  }

  function describe(el) {
    const id = el.id ? '#' + el.id : '';
    const cls = [...el.classList].slice(0, 3).map((c) => '.' + c).join('');
    const role = el.getAttribute('role');
    const text = (
      el.getAttribute('aria-label') ||
      el.innerText ||
      el.value ||
      el.getAttribute('placeholder') ||
      el.getAttribute('alt') ||
      el.getAttribute('title') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    return { desc: `<${el.localName}${id}${cls}>${role ? ` role=${role}` : ''}`, text, selector: cssPath(el) };
  }

  // 往上找第一個完整包住框選範圍的元素，當作定位錨點（讓框跟著內部捲動區移動）
  function containing(el, vr) {
    const tol = 6;
    while (el && el !== document.body && el !== document.documentElement) {
      const r = el.getBoundingClientRect();
      if (r.left <= vr.x + tol && r.top <= vr.y + tol && r.right >= vr.x + vr.w - tol && r.bottom >= vr.y + vr.h - tol) return el;
      el = el.parentElement;
    }
    return null;
  }

  function liveRect(note) {
    if (note.anchor && note.anchor.selector) {
      let el = anchorCache.get(note.id);
      if (!el || !el.isConnected) {
        try {
          el = document.querySelector(note.anchor.selector);
        } catch {
          el = null;
        }
        anchorCache.set(note.id, el);
      }
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return null;
        if (note.shape === 'element') return { x: r.left, y: r.top, w: r.width, h: r.height };
        return { x: r.left + note.anchor.dx, y: r.top + note.anchor.dy, w: note.rect.w, h: note.rect.h };
      }
    }
    return { x: note.rect.x - window.scrollX, y: note.rect.y - window.scrollY, w: note.rect.w, h: note.rect.h };
  }

  let toastTimer;
  function toast(msg, { persist = false, action } = {}) {
    clearTimeout(toastTimer);
    toastEl.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
    if (action) toastEl.querySelector('button').onclick = action.run;
    toastEl.classList.add('show');
    if (!persist) toastTimer = setTimeout(() => toastEl.classList.remove('show'), action ? 6000 : 2600);
  }

  // ---------- 資料 ----------
  async function load() {
    settings = await store.getSettings();
    review = await store.findOpenReview(key);
    renderShapes();
  }

  function visibleNotes() {
    if (!review) return [];
    return review.notes.filter((n) => showDone || n.status !== 'done');
  }

  async function ensureReview() {
    if (review) return review;
    const r = DN.newReview({ url: location.href, title: document.title, project: DN.detectProject(location.href, settings.domainMap) });
    review = await store.updateReview(r.id, () => r);
    return review;
  }

  async function mutate(fn) {
    if (!review) return;
    review = await store.updateReview(review.id, (cur) => (cur ? fn(cur) : null));
    renderShapes();
  }

  // ---------- 畫標記 ----------
  function renderShapes() {
    shapesBox.innerHTML = '';
    shapeEls.clear();
    for (const n of visibleNotes()) {
      const p = DN.priorityOf(n.priority);
      const d = document.createElement('div');
      d.className = `shape ${n.shape === 'ellipse' ? 'ellipse' : ''} ${n.status === 'done' ? 'done' : ''}`;
      d.style.setProperty('--c', n.status === 'done' ? '#8b8d98' : p.color);
      d.innerHTML = `<div class="badge">${n.n}<div class="tip">${esc(`[${p.label}][${n.category}]\n${n.text || '（未填寫）'}`)}${
        n.replies && n.replies.length ? esc(`\n💬 ${n.replies.length} 則留言`) : ''
      }</div></div>`;
      d.querySelector('.badge').addEventListener('click', (e) => {
        e.stopPropagation();
        openEditor({ mode: 'edit', id: n.id });
      });
      shapesBox.appendChild(d);
      shapeEls.set(n.id, d);
    }
    positionShapes();
    updateCount();
  }

  function positionShapes() {
    if (!review) return;
    for (const n of review.notes) {
      const d = shapeEls.get(n.id);
      if (!d) continue;
      const r = liveRect(n);
      if (!r) {
        d.style.display = 'none';
        continue;
      }
      d.style.display = '';
      d.style.left = r.x + 'px';
      d.style.top = r.y + 'px';
      d.style.width = Math.max(r.w, 4) + 'px';
      d.style.height = Math.max(r.h, 4) + 'px';
    }
    if (editing) placePopover();
  }

  let raf = 0;
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(() => ((raf = 0), positionShapes()));
  };
  window.addEventListener('scroll', schedule, true);
  window.addEventListener('resize', schedule);
  cleanups.push(() => {
    window.removeEventListener('scroll', schedule, true);
    window.removeEventListener('resize', schedule);
  });
  const layoutTimer = setInterval(positionShapes, 700);
  cleanups.push(() => clearInterval(layoutTimer));

  function updateCount() {
    const open = review ? review.notes.filter((n) => n.status !== 'done').length : 0;
    const done = review ? review.notes.length - open : 0;
    $('.count').innerHTML = `<b>${open}</b> 則待處理${done ? `・${done} 完成` : ''}`;
    menu.querySelector('[data-act="toggle-done"]').textContent = showDone ? '隱藏已完成的 note' : '顯示已完成的 note';
  }

  // ---------- 工具切換 ----------
  function setTool(t) {
    tool = t;
    tb.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    layer.classList.toggle('drawing', t === 'rect' || t === 'ellipse');
    layer.classList.toggle('picking', t === 'element');
    hoverEl.style.display = 'none';
  }

  // ---------- 畫框 ----------
  let drag = null;
  layer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || tool === 'browse') return;
    e.preventDefault();
    if (editing) {
      if (pop.querySelector('textarea').value.trim()) return flashPop();
      closeEditor();
    }
    if (tool === 'element') {
      const el = elementAt(e.clientX, e.clientY);
      const r = el.getBoundingClientRect();
      hoverEl.style.display = 'none';
      openEditor({ mode: 'new', draft: { shape: 'element', vr: { x: r.left, y: r.top, w: r.width, h: r.height }, el } });
      return;
    }
    layer.setPointerCapture(e.pointerId);
    drag = { x0: e.clientX, y0: e.clientY };
    draftEl.className = `draft ${tool === 'ellipse' ? 'ellipse' : ''}`;
    Object.assign(draftEl.style, { display: 'block', left: e.clientX + 'px', top: e.clientY + 'px', width: '0px', height: '0px' });
  });
  layer.addEventListener('pointermove', (e) => {
    if (drag) {
      const x = Math.min(drag.x0, e.clientX), y = Math.min(drag.y0, e.clientY);
      Object.assign(draftEl.style, {
        left: x + 'px',
        top: y + 'px',
        width: Math.abs(e.clientX - drag.x0) + 'px',
        height: Math.abs(e.clientY - drag.y0) + 'px',
      });
      return;
    }
    if (tool === 'element' && !editing) {
      const el = elementAt(e.clientX, e.clientY);
      const r = el.getBoundingClientRect();
      Object.assign(hoverEl.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      hoverEl.querySelector('span').textContent = describe(el).desc;
    }
  });
  layer.addEventListener('pointerup', (e) => {
    if (!drag) return;
    let x = Math.min(drag.x0, e.clientX), y = Math.min(drag.y0, e.clientY);
    let w = Math.abs(e.clientX - drag.x0), h = Math.abs(e.clientY - drag.y0);
    drag = null;
    if (w < 8 && h < 8) {
      // 單點一下：在該點放一個小圈
      x = e.clientX - 22;
      y = e.clientY - 22;
      w = h = 44;
    }
    const vr = { x, y, w, h };
    Object.assign(draftEl.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
    openEditor({ mode: 'new', draft: { shape: tool, vr } });
  });
  layer.addEventListener('pointerleave', () => {
    if (tool === 'element') hoverEl.style.display = 'none';
  });

  // 覆蓋層擋住了網頁，把滾輪轉給底下可捲動的區塊
  layer.addEventListener(
    'wheel',
    (e) => {
      let el = elementAt(e.clientX, e.clientY);
      while (el && el !== document.body && el !== document.documentElement) {
        const cs = getComputedStyle(el);
        const canY = /(auto|scroll|overlay)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1;
        const canX = /(auto|scroll|overlay)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
        if (canY || canX) {
          el.scrollBy(e.deltaX, e.deltaY);
          e.preventDefault();
          return;
        }
        el = el.parentElement;
      }
    },
    { passive: false }
  );

  // ---------- 編輯框 ----------
  function flashPop() {
    pop.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], {
      duration: 240,
    });
  }

  function currentEditRect() {
    if (!editing) return null;
    if (editing.mode === 'new') return editing.draft.vr;
    const n = review && review.notes.find((x) => x.id === editing.id);
    return n ? liveRect(n) : null;
  }

  function placePopover() {
    const r = currentEditRect();
    if (!r) return;
    const W = 340, H = pop.offsetHeight || 300, M = 12;
    const vw = window.innerWidth, vh = window.innerHeight;
    let x, y;
    if (r.x + r.w + M + W < vw) {
      x = r.x + r.w + M;
      y = r.y;
    } else if (r.x - M - W > 0) {
      x = r.x - M - W;
      y = r.y;
    } else {
      x = r.x;
      y = r.y + r.h + M + H < vh ? r.y + r.h + M : r.y - M - H;
    }
    x = Math.max(M, Math.min(x, vw - W - M));
    y = Math.max(M, Math.min(y, vh - H - M));
    pop.style.left = x + 'px';
    pop.style.top = y + 'px';
  }

  function openEditor(state) {
    editing = state;
    const isNew = state.mode === 'new';
    const note = isNew ? null : review.notes.find((n) => n.id === state.id);
    if (!isNew && !note) return closeEditor();
    let target;
    if (isNew) {
      const vr = state.draft.vr;
      const el = state.draft.el || elementAt(vr.x + vr.w / 2, vr.y + vr.h / 2);
      state.draft.centerEl = el;
      target = describe(el);
      state.draft.target = target;
    } else {
      target = note.target || {};
    }
    const num = isNew ? (review ? DN.nextNoteNumber(review) : 1) : note.n;
    const cat = isNew ? settings.lastCategory || DN.CATEGORIES[0] : note.category;
    const pri = isNew ? 'mid' : note.priority;

    pop.innerHTML = `
      <div class="pop-head">
        <span class="num">#${num}</span>
        <span class="target" title="${esc(target.selector || '')}">${esc(target.desc || '')} ${target.text ? '「' + esc(target.text.slice(0, 30)) + '」' : ''}</span>
        <button class="x" data-a="cancel" title="取消（Esc）">✕</button>
      </div>
      <textarea placeholder="要怎麼改？例如：按鈕顏色太淡，改成主色。第一行會當作標題。">${esc(isNew ? '' : note.text)}</textarea>
      <div class="row"><label>分類</label>${DN.CATEGORIES.map(
        (c) => `<button class="chip c ${c === cat ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`
      ).join('')}</div>
      <div class="row"><label>優先</label>${DN.PRIORITIES.map(
        (p) => `<button class="chip p ${p.id === pri ? 'on' : ''}" style="--c:${p.color}" data-pri="${p.id}">${p.label}</button>`
      ).join('')}</div>
      ${
        isNew
          ? ''
          : `<div class="replies">${(note.replies || [])
              .map((r) => `<div class="reply-item"><time>${DN.formatDateTime(r.createdAt)}</time>${esc(r.text)}</div>`)
              .join('')}</div>
             <div class="reply-row"><input class="reply" placeholder="補充想法或回覆…（Enter 送出）"><button class="btn small" data-a="reply">回覆</button></div>`
      }
      <div class="actions">
        ${isNew ? '<span class="hint">Ctrl/⌘ + Enter 儲存</span>' : `<button class="btn danger" data-a="delete">刪除</button><button class="btn ghost" data-a="status">${note.status === 'done' ? '改回待處理' : '✓ 標記完成'}</button>`}
        <span class="grow"></span>
        <button class="btn ghost" data-a="cancel">取消</button>
        <button class="btn primary" data-a="save">儲存</button>
      </div>`;
    pop.classList.add('open');
    placePopover();
    const ta = pop.querySelector('textarea');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);

    pop.querySelectorAll('.chip.c').forEach((b) =>
      b.addEventListener('click', () => {
        pop.querySelectorAll('.chip.c').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
      })
    );
    pop.querySelectorAll('.chip.p').forEach((b) =>
      b.addEventListener('click', () => {
        pop.querySelectorAll('.chip.p').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
      })
    );
    pop.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => onPopAction(b.dataset.a)));
    const replyInput = pop.querySelector('input.reply');
    if (replyInput)
      replyInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          onPopAction('reply');
        }
      });
  }

  function closeEditor() {
    editing = null;
    pop.classList.remove('open');
    draftEl.style.display = 'none';
  }

  async function onPopAction(a) {
    if (!editing) return;
    const text = pop.querySelector('textarea').value.trim();
    const category = (pop.querySelector('.chip.c.on') || {}).dataset?.cat || DN.CATEGORIES[0];
    const priority = (pop.querySelector('.chip.p.on') || {}).dataset?.pri || 'mid';
    if (a === 'cancel') return closeEditor();
    if (a === 'save') {
      if (editing.mode === 'new') await saveNew(editing.draft, { text, category, priority });
      else {
        const id = editing.id;
        await mutate((r) => {
          const n = r.notes.find((x) => x.id === id);
          if (n) Object.assign(n, { text, category, priority, updatedAt: Date.now() });
          return r;
        });
      }
      store.patchSettings({ lastCategory: category });
      return closeEditor();
    }
    if (a === 'delete') {
      if (!confirm('確定刪除這則 note？')) return;
      const id = editing.id;
      closeEditor();
      await mutate((r) => {
        r.notes = r.notes.filter((x) => x.id !== id);
        r.deletedNoteIds = [...(r.deletedNoteIds || []), id];
        return r.notes.length || r.snapshot ? r : null;
      });
      return;
    }
    if (a === 'status') {
      const id = editing.id;
      await mutate((r) => {
        const n = r.notes.find((x) => x.id === id);
        if (n) {
          n.status = n.status === 'done' ? 'open' : 'done';
          n.statusAt = Date.now();
        }
        return r;
      });
      return closeEditor();
    }
    if (a === 'reply') {
      const input = pop.querySelector('input.reply');
      const t = input.value.trim();
      if (!t) return;
      const id = editing.id;
      await mutate((r) => {
        const n = r.notes.find((x) => x.id === id);
        if (n) n.replies = [...(n.replies || []), { id: DN.uid(), text: t, createdAt: Date.now(), from: 'page' }];
        return r;
      });
      openEditor({ mode: 'edit', id });
    }
  }

  async function saveNew(draft, { text, category, priority }) {
    const vr = draft.vr;
    const centerEl = draft.centerEl || elementAt(vr.x + vr.w / 2, vr.y + vr.h / 2);
    let anchor = null;
    const anchorEl = draft.shape === 'element' ? draft.el : containing(centerEl, vr);
    if (anchorEl) {
      const ar = anchorEl.getBoundingClientRect();
      anchor = { selector: cssPath(anchorEl), dx: vr.x - ar.left, dy: vr.y - ar.top };
    }
    const now = Date.now();
    await ensureReview();
    await mutate((r) => {
      r.notes.push({
        id: DN.uid(),
        n: DN.nextNoteNumber(r),
        shape: draft.shape,
        rect: { x: vr.x + window.scrollX, y: vr.y + window.scrollY, w: vr.w, h: vr.h },
        anchor,
        target: draft.target || describe(centerEl),
        viewport: { w: window.innerWidth, h: window.innerHeight },
        text,
        category,
        priority,
        status: 'open',
        statusAt: now,
        createdAt: now,
        replies: [],
      });
      if (!r.title || r.title === r.url) r.title = document.title;
      return r;
    });
    toast(`已新增 #${review.notes[review.notes.length - 1].n}`);
  }

  // ---------- 工具列動作 ----------
  async function onToolbar(act) {
    menu.classList.remove('open');
    switch (act) {
      case 'toggle-shapes':
        shapesHidden = !shapesHidden;
        shapesBox.classList.toggle('hidden', shapesHidden);
        tb.querySelector('[data-act="toggle-shapes"]').innerHTML = svg(shapesHidden ? 'eyeOff' : 'eye');
        break;
      case 'toggle-done':
        showDone = !showDone;
        renderShapes();
        break;
      case 'copy':
      case 'copy-all': {
        if (!review || !review.notes.length) return toast('這頁還沒有 note');
        const md = DN.reviewToMarkdown(review, { forClaude: act === 'copy' });
        (await DN.copyText(md)) ? toast(act === 'copy' ? '已複製，可以直接貼給 Claude' : '已複製完整清單') : toast('複製失敗');
        break;
      }
      case 'snapshot':
        await takeSnapshot();
        break;
      case 'viewer':
        if (!review || !review.snapshot) return toast('還沒有快照，先按「快照」');
        chrome.runtime.sendMessage({ type: 'open-page', path: 'viewer/viewer.html?id=' + review.id });
        break;
      case 'finish': {
        if (!review) return toast('這頁目前沒有進行中的檢查');
        if (!confirm('結束這次檢查？\n之後在這頁新增的 note 會開一個新的檢查（這次的內容會保留在管理頁與 GitHub）。')) return;
        await mutate((r) => ({ ...r, status: 'closed', closedAt: Date.now() }));
        review = null;
        renderShapes();
        toast('已結束這次檢查');
        break;
      }
      case 'move':
        tb.classList.toggle('top');
        menu.querySelector('[data-act="move"]').textContent = tb.classList.contains('top') ? '工具列移到下方' : '工具列移到上方';
        break;
      case 'dashboard':
        chrome.runtime.sendMessage({ type: 'open-page', path: 'dashboard/dashboard.html#reviews' });
        break;
      case 'more':
        menu.classList.toggle('open');
        break;
      case 'close':
        destroy();
        break;
    }
  }
  tb.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tool) setTool(b.dataset.tool);
    else if (b.dataset.act) onToolbar(b.dataset.act);
  });

  // ---------- 快照 ----------
  async function takeSnapshot() {
    if (busy) return;
    if ((!review || !review.notes.length) && !confirm('這頁還沒有任何 note，仍要建立快照嗎？')) return;
    busy = true;
    closeEditor();
    try {
      await ensureReview();
      const sx = window.scrollX, sy = window.scrollY;
      const noteRects = {};
      for (const n of review.notes) {
        const r = liveRect(n);
        noteRects[n.id] = r ? { x: r.x + sx, y: r.y + sy, w: r.w, h: r.h } : n.rect;
      }
      toast('建立快照中，請先不要捲動或操作頁面…', { persist: true });
      await new Promise((r) => setTimeout(r, 400));
      wrap.classList.add('capturing');
      let shot;
      try {
        shot = await DNSnapshot.captureFullPage({});
      } finally {
        wrap.classList.remove('capturing');
      }
      const dom = await DNSnapshot.captureDom({ exclude: host, onProgress: (t) => toast('快照：' + t, { persist: true }) });
      await store.set('snapdom:' + review.id, dom);
      await store.set('snapshot:' + review.id, shot.dataUrl);
      await mutate((r) => {
        r.snapshot = {
          takenAt: Date.now(),
          docW: shot.docW,
          docH: shot.docH,
          viewportH: shot.viewportH,
          noteRects,
          url: location.href,
          title: document.title,
        };
        r.title = document.title || r.title;
        r.snapshotDirty = true;
        r.snapshotRev = (r.snapshotRev || 0) + 1;
        return r;
      });
      toast('快照完成，會自動同步到 GitHub', {
        action: {
          label: '開啟檢視',
          run: () => chrome.runtime.sendMessage({ type: 'open-page', path: 'viewer/viewer.html?id=' + review.id }),
        },
      });
    } catch (e) {
      console.error(e);
      toast('快照失敗：' + (e.message || e));
    } finally {
      busy = false;
    }
  }

  // ---------- 鍵盤 ----------
  // 編輯框內打字時，不讓網頁本身的快捷鍵收到
  for (const t of ['keydown', 'keyup', 'keypress']) root.addEventListener(t, (e) => e.stopPropagation());
  root.addEventListener('keydown', (e) => {
    if (!editing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeEditor();
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onPopAction('save');
    }
  });

  function onKey(e) {
    if (editing || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    const t = e.target;
    if (t && t !== host && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))) return;
    const k = e.key.toLowerCase();
    const map = { v: 'browse', r: 'rect', o: 'ellipse', e: 'element' };
    if (map[k]) setTool(map[k]);
    else if (k === 'h') onToolbar('toggle-shapes');
    else if (e.key === 'Escape') {
      if (menu.classList.contains('open')) menu.classList.remove('open');
      else if (tool !== 'browse') setTool('browse');
      else destroy();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  window.addEventListener('keydown', onKey, true);
  cleanups.push(() => window.removeEventListener('keydown', onKey, true));

  // ---------- 同步外部變更 & 單頁應用換頁 ----------
  function onStorage(changes, area) {
    if (area !== 'local' || !changes.reviews) return;
    const all = changes.reviews.newValue || {};
    const next = review ? all[review.id] : Object.values(all).find((r) => r.pageKey === key && r.status === 'open');
    review = next && next.status === 'open' ? next : null;
    renderShapes();
  }
  chrome.storage.onChanged.addListener(onStorage);
  cleanups.push(() => chrome.storage.onChanged.removeListener(onStorage));

  const urlTimer = setInterval(async () => {
    const k = DN.pageKey(location.href);
    if (k !== key) {
      key = k;
      closeEditor();
      anchorCache.clear();
      await load();
    }
  }, 800);
  cleanups.push(() => clearInterval(urlTimer));

  function destroy() {
    cleanups.forEach((f) => f());
    host.remove();
    delete window.__devNotesAnnotator;
  }

  window.__devNotesAnnotator = {
    handle(action) {
      if (action === 'snapshot') takeSnapshot();
      else if (action === 'open') {
        /* 已開啟 */
      } else destroy();
    },
  };

  setTool('rect');
  load().then(() => {
    if (pendingAction === 'snapshot') takeSnapshot();
  });
})();
