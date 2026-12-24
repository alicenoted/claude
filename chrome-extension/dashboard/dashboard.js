(async () => {
  const { store } = DN;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  let toastTimer;
  function toast(msg) {
    const t = $('.toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function download(name, text, type = 'text/plain') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ---------------- 分頁 ----------------
  function showTab() {
    const name = (location.hash || '#journal').slice(1).split('?')[0];
    const tab = ['journal', 'reviews', 'settings'].includes(name) ? name : 'journal';
    document.querySelectorAll('.tab').forEach((t) => (t.hidden = t.id !== 'tab-' + tab));
    document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  }
  window.addEventListener('hashchange', showTab);
  showTab();

  // ---------------- 同步狀態 ----------------
  async function renderSync() {
    const st = await store.get('syncState', {});
    const s = await store.getSettings();
    const el = $('.sync');
    const journal = await store.getJournal();
    const reviews = Object.values(await store.getReviews());
    const deletes = await store.get('pendingDeletes', []);
    const pending = journal.filter((e) => e.dirty).length + reviews.filter((r) => r.dirty || r.snapshotDirty).length + deletes.length;
    let text, cls;
    if (!s.github.token || !s.github.repo) {
      text = '未設定 GitHub（只存在瀏覽器）';
      cls = '';
    } else if (st.running) {
      text = '同步中…';
      cls = 'wait';
    } else if (pending && st.lastError) {
      text = '同步失敗';
      cls = 'err';
    } else if (pending) {
      text = `${pending} 項待同步`;
      cls = 'wait';
    } else {
      text = '已同步' + (st.lastSyncAt ? ' ' + DN.formatDateTime(st.lastSyncAt).slice(5) : '');
      cls = 'ok';
    }
    el.textContent = '● ' + text;
    el.className = 'sync ' + cls;
    el.title = st.lastError || '';
    const box = $('.sync-box');
    if (box) {
      box.innerHTML = `
        <div>狀態：${esc(text)}</div>
        ${st.lastSyncAt ? `<div>上次成功同步：${DN.formatDateTime(st.lastSyncAt)}</div>` : ''}
        ${pending && st.lastError ? `<div class="err">錯誤：${esc(st.lastError)}</div>` : ''}
        ${s.github.owner && s.github.repo ? `<div><a href="https://github.com/${esc(s.github.owner)}/${esc(s.github.repo)}" target="_blank">在 GitHub 上打開 repo ↗</a></div>` : ''}`;
    }
  }
  $('.sync-now').addEventListener('click', async () => {
    toast('同步中…');
    await chrome.runtime.sendMessage({ type: 'sync-now' });
    const st = await store.get('syncState', {});
    toast(st.lastError ? '同步失敗：' + st.lastError : '同步完成');
  });

  // =====================================================================
  // 開發心得
  // =====================================================================
  let journal = await store.getJournal();
  let editingId = null;
  const J = {
    content: $('#j-content'),
    title: $('#j-title'),
    time: $('#j-time'),
    project: $('#j-project'),
    type: $('#j-type'),
    tags: $('#j-tags'),
    url: $('#j-url'),
    star: $('#j-star'),
    challenge: $('#j-challenge'),
    action: $('#j-action'),
    result: $('#j-result'),
    learning: $('#j-learning'),
  };
  J.type.innerHTML = DN.JOURNAL_TYPES.map((t) => `<option>${esc(t)}</option>`).join('');

  const toLocalInput = (ts) => {
    const d = new Date(ts);
    return `${DN.formatDate(ts)}T${DN.pad(d.getHours())}:${DN.pad(d.getMinutes())}`;
  };

  async function resetEditor(prefill = {}) {
    const s = await store.getSettings();
    editingId = null;
    J.content.value = prefill.content || '';
    J.title.value = '';
    J.time.value = toLocalInput(prefill.createdAt || Date.now());
    J.project.value = prefill.project || s.lastProject || DN.OVERALL_PROJECT;
    J.type.value = DN.JOURNAL_TYPES[0];
    J.tags.value = '';
    J.url.value = prefill.url || '';
    J.star.checked = false;
    for (const k of ['challenge', 'action', 'result', 'learning']) J[k].value = '';
    $('#j-star-fields').open = false;
    $('.editor-title').textContent = '寫一則心得';
    $('.editor').classList.remove('editing');
    $('#j-cancel').hidden = true;
    J.content.dataset.pageTitle = prefill.pageTitle || '';
  }

  function loadIntoEditor(e) {
    editingId = e.id;
    J.content.value = e.content || '';
    J.title.value = e.title || '';
    J.time.value = toLocalInput(e.createdAt);
    J.project.value = e.project || '';
    J.type.value = e.type || DN.JOURNAL_TYPES[0];
    J.tags.value = (e.tags || []).join(' ');
    J.url.value = e.url || '';
    J.star.checked = !!e.star;
    for (const k of ['challenge', 'action', 'result', 'learning']) J[k].value = e[k] || '';
    $('#j-star-fields').open = !!(e.challenge || e.action || e.result || e.learning);
    $('.editor-title').textContent = '編輯心得';
    $('.editor').classList.add('editing');
    $('#j-cancel').hidden = false;
    J.content.dataset.pageTitle = e.pageTitle || '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    J.content.focus();
  }

  async function saveEditor() {
    const content = J.content.value.trim();
    const hasStar = ['challenge', 'action', 'result', 'learning'].some((k) => J[k].value.trim());
    if (!content && !J.title.value.trim() && !hasStar) return J.content.focus();
    const prev = journal.find((x) => x.id === editingId) || {};
    const t = J.time.value ? new Date(J.time.value).getTime() : Date.now();
    const entry = {
      ...prev,
      id: editingId || DN.uid(),
      createdAt: t,
      title: J.title.value.trim(),
      content,
      project: J.project.value.trim() || DN.OVERALL_PROJECT,
      type: J.type.value,
      tags: DN.parseTags(J.tags.value),
      url: J.url.value.trim(),
      pageTitle: J.content.dataset.pageTitle || prev.pageTitle || '',
      star: J.star.checked,
      challenge: J.challenge.value.trim(),
      action: J.action.value.trim(),
      result: J.result.value.trim(),
      learning: J.learning.value.trim(),
      source: prev.source || 'dashboard',
    };
    await store.saveEntry(entry);
    await store.patchSettings({ lastProject: entry.project });
    toast(editingId ? '已更新' : '已儲存');
    await resetEditor();
  }

  $('#j-save').addEventListener('click', saveEditor);
  $('#j-cancel').addEventListener('click', () => resetEditor());
  $('.editor').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      saveEditor();
    }
  });

  // --- 篩選 ---
  const F = { q: $('#f-q'), project: $('#f-project'), type: $('#f-type'), tag: $('#f-tag'), star: $('#f-star') };
  function fillFilterOptions() {
    const keep = { project: F.project.value, type: F.type.value, tag: F.tag.value };
    const projects = [...new Set(journal.map((e) => e.project).filter(Boolean))].sort();
    const tags = DN.tagStats(journal).map(([t]) => t);
    F.project.innerHTML = `<option value="">全部專案</option>` + projects.map((p) => `<option>${esc(p)}</option>`).join('');
    F.type.innerHTML = `<option value="">全部類型</option>` + DN.JOURNAL_TYPES.map((t) => `<option>${esc(t)}</option>`).join('');
    F.tag.innerHTML = `<option value="">全部標籤</option>` + tags.map((t) => `<option>${esc(t)}</option>`).join('');
    for (const k of Object.keys(keep)) F[k].value = keep[k];
    $('#j-projects').innerHTML = [...new Set([DN.OVERALL_PROJECT, ...projects])].map((p) => `<option value="${esc(p)}">`).join('');
  }

  function filtered() {
    const q = F.q.value.trim().toLowerCase();
    return journal
      .filter((e) => !F.project.value || e.project === F.project.value)
      .filter((e) => !F.type.value || e.type === F.type.value)
      .filter((e) => !F.tag.value || (e.tags || []).includes(F.tag.value))
      .filter((e) => !F.star.checked || e.star)
      .filter((e) => !q || JSON.stringify([e.title, e.content, e.challenge, e.action, e.result, e.learning, e.tags, e.project]).toLowerCase().includes(q))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  function renderJournal() {
    fillFilterOptions();
    const list = filtered();
    const projects = new Set(journal.map((e) => e.project)).size;
    $('.stats').textContent = `顯示 ${list.length} / 共 ${journal.length} 則・${projects} 個專案`;
    const box = $('#j-list');
    if (!list.length) {
      box.innerHTML = `<div class="empty">${journal.length ? '沒有符合的心得' : '還沒有心得。左邊寫第一則，或在任何網頁按 Alt+Shift+J 快速記錄。'}</div>`;
      return;
    }
    box.innerHTML = '';
    let lastDay = '';
    for (const e of list) {
      const day = DN.formatDate(e.createdAt);
      if (day !== lastDay) {
        box.insertAdjacentHTML('beforeend', `<div class="group-title">${day}</div>`);
        lastDay = day;
      }
      const star = [
        ['遇到的問題', e.challenge],
        ['怎麼做的', e.action],
        ['結果', e.result],
        ['學到的事', e.learning],
      ].filter(([, v]) => v);
      const dotCls = e.dirty ? 'wait' : e.syncedPath ? '' : 'local';
      const dotTitle = e.dirty ? '待同步' : e.syncedPath ? '已同步：' + e.syncedPath : '只在瀏覽器';
      const div = document.createElement('div');
      div.className = 'entry';
      div.innerHTML = `
        <div class="entry-head">
          <span>${DN.formatDateTime(e.createdAt).slice(11)}</span>
          <span class="proj">${esc(e.project || DN.OVERALL_PROJECT)}</span>
          <span class="type">${esc(e.type || '心得')}</span>
          ${e.star ? '<span>⭐</span>' : ''}
        </div>
        ${e.title ? `<h3>${esc(e.title)}</h3>` : ''}
        ${e.content ? `<div class="body">${esc(e.content)}</div>` : ''}
        ${star.length ? `<div class="star-fields">${star.map(([k, v]) => `<div><b>${k}：</b>${esc(v)}</div>`).join('')}</div>` : ''}
        ${e.tags && e.tags.length ? `<div class="tags">${e.tags.map((t) => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}
        <div class="entry-foot">
          <span class="dot ${dotCls}" title="${esc(dotTitle)}"></span>
          ${e.url ? `<a href="${esc(e.url)}" target="_blank" title="${esc(e.url)}">${esc(e.pageTitle || e.url)}</a>` : ''}
          <span class="grow"></span>
          <button class="btn small" data-a="expand">展開</button>
          <button class="btn small" data-a="edit">編輯</button>
          <button class="btn small danger" data-a="delete">刪除</button>
        </div>`;
      div.querySelector('[data-a=expand]').onclick = (ev) => {
        div.classList.toggle('expanded');
        ev.target.textContent = div.classList.contains('expanded') ? '收合' : '展開';
      };
      div.querySelector('[data-a=edit]').onclick = () => loadIntoEditor(e);
      div.querySelector('[data-a=delete]').onclick = async () => {
        if (!confirm('刪除這則心得？（GitHub 上的檔案也會一起刪除）')) return;
        await store.deleteEntry(e.id);
        if (editingId === e.id) resetEditor();
      };
      box.appendChild(div);
    }
  }
  Object.values(F).forEach((x) => x.addEventListener('input', renderJournal));

  document.querySelectorAll('[data-export]').forEach((b) =>
    b.addEventListener('click', async () => {
      const list = filtered();
      if (!list.length) return toast('目前沒有心得可以匯出');
      const kind = b.dataset.export;
      if (kind === 'md') {
        const md = list
          .sort((a, b) => a.createdAt - b.createdAt)
          .map(DN.entryToMarkdown)
          .join('\n\n---\n\n');
        download(`開發心得-${DN.stamp(Date.now())}.md`, md, 'text/markdown');
        return;
      }
      const ok = await DN.copyText(DN.journalToClaudePrompt(list, kind));
      toast(ok ? `已複製 ${list.length} 則，貼到 Claude 就可以` : '複製失敗');
    })
  );

  // 右鍵選單帶過來的草稿
  const draft = await store.get('journalDraft', null);
  if (draft) {
    await store.remove('journalDraft');
    await resetEditor({ ...draft, content: draft.content ? `> ${draft.content.replace(/\n/g, '\n> ')}\n\n` : '' });
    location.hash = '#journal';
    J.content.focus();
    J.content.setSelectionRange(J.content.value.length, J.content.value.length);
  } else {
    await resetEditor();
  }

  // =====================================================================
  // 頁面檢查
  // =====================================================================
  let reviews = await store.getReviews();
  const R = { status: $('#r-status'), project: $('#r-project') };
  Object.values(R).forEach((x) => x.addEventListener('input', renderReviews));

  async function renderReviews() {
    const all = Object.values(reviews).sort((a, b) => b.updatedAt - a.updatedAt);
    const keep = R.project.value;
    const projects = [...new Set(all.map((r) => r.project || '未分類'))].sort();
    R.project.innerHTML = `<option value="">全部專案</option>` + projects.map((p) => `<option>${esc(p)}</option>`).join('');
    R.project.value = keep;
    const list = all
      .filter((r) => R.status.value === 'all' || r.status === R.status.value)
      .filter((r) => !R.project.value || (r.project || '未分類') === R.project.value);
    const box = $('#r-list');
    if (!list.length) {
      box.innerHTML = `<div class="empty">${all.length ? '沒有符合的頁面檢查' : '還沒有頁面檢查。打開你的 webapp，按 Alt+Shift+A 開始標註。'}</div>`;
      return;
    }
    box.innerHTML = '';
    for (const r of list) {
      const open = r.notes.filter((n) => n.status !== 'done').length;
      const div = document.createElement('div');
      div.className = 'review';
      const sync = r.dirty || r.snapshotDirty ? '待同步' : r.syncedPath ? '已同步' : '只在瀏覽器';
      div.innerHTML = `
        <div class="thumb">${r.snapshot ? '' : '沒有快照'}</div>
        <div>
          <h3>${esc(r.title)}${r.status === 'closed' ? '<span class="badge-closed">已結束</span>' : ''}</h3>
          <div class="url"><a href="${esc(r.url)}" target="_blank">${esc(r.url)}</a></div>
          <div class="meta">${esc(r.project || '未分類')}・建立 ${DN.formatDateTime(r.createdAt)}${
            r.snapshot ? `・快照 ${DN.formatDateTime(r.snapshot.takenAt)}` : ''
          }・${sync}</div>
          <div class="meta counts">待處理 <b>${open}</b>・已完成 ${r.notes.length - open}</div>
          <div class="actions">
            ${r.snapshot ? '<button class="btn small" data-a="view">開啟檢視</button>' : ''}
            <button class="btn small" data-a="copy">複製修改清單</button>
            <button class="btn small" data-a="toggle">${r.status === 'open' ? '結束這次檢查' : '重新開啟'}</button>
            <button class="btn small danger" data-a="delete">刪除</button>
          </div>
        </div>`;
      if (r.snapshot) {
        store.get('snapshot:' + r.id, null).then((src) => {
          if (src) div.querySelector('.thumb').style.backgroundImage = `url("${src}")`;
        });
      }
      div.querySelector('[data-a=copy]').onclick = async () => {
        const ok = await DN.copyText(DN.reviewToMarkdown(r, { forClaude: true }));
        toast(ok ? '已複製，可以直接貼給 Claude' : '複製失敗');
      };
      const view = div.querySelector('[data-a=view]');
      if (view) view.onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('viewer/viewer.html?id=' + r.id) });
      div.querySelector('[data-a=toggle]').onclick = async () => {
        if (r.status === 'closed') {
          const other = Object.values(reviews).find((x) => x.pageKey === r.pageKey && x.status === 'open' && x.id !== r.id);
          if (other) return toast('這頁已經有一個進行中的檢查，請先結束它');
        }
        await store.updateReview(r.id, (cur) => ({ ...cur, status: cur.status === 'open' ? 'closed' : 'open' }));
      };
      div.querySelector('[data-a=delete]').onclick = async () => {
        if (!confirm(`刪除「${r.title}」這次頁面檢查？\nGitHub 上對應的資料夾也會一起刪除。`)) return;
        await store.updateReview(r.id, () => null);
      };
      box.appendChild(div);
    }
  }

  // =====================================================================
  // 設定
  // =====================================================================
  async function renderSettings() {
    const s = await store.getSettings();
    $('#s-owner').value = s.github.owner;
    $('#s-repo').value = s.github.repo;
    $('#s-branch').value = s.github.branch || 'main';
    $('#s-token').value = s.github.token;
    renderMap(s.domainMap.length ? s.domainMap : [{ domain: '', project: '' }]);
    renderPerm();
    document.querySelectorAll('input[name="s-display"]').forEach((r) => (r.checked = r.value === s.displayMode));
  }

  function readGithubForm() {
    return {
      owner: $('#s-owner').value.trim(),
      repo: $('#s-repo').value.trim().replace(/\.git$/, ''),
      branch: $('#s-branch').value.trim() || 'main',
      token: $('#s-token').value.trim(),
    };
  }

  $('#s-test').addEventListener('click', async () => {
    const g = readGithubForm();
    const out = $('#s-test-result');
    if (!g.owner || !g.repo || !g.token) return (out.textContent = '請先填完帳號、repo 與 token');
    out.textContent = '測試中…';
    try {
      const info = await GH.client(g).testConnection();
      out.textContent = `✓ 連線成功：${info.fullName}（${info.private ? '私人' : '⚠️ 公開'} repo）`;
    } catch (e) {
      out.textContent = '✗ ' + e.message;
    }
  });
  $('#s-save').addEventListener('click', async () => {
    const g = readGithubForm();
    await store.patchSettings({ github: g });
    toast('已儲存，開始同步…');
    chrome.runtime.sendMessage({ type: 'sync-now' });
    renderSync();
  });

  function renderMap(rows) {
    const box = $('#s-map');
    box.innerHTML = '';
    rows.forEach((m) => addMapRow(m));
  }
  function addMapRow(m = { domain: '', project: '' }) {
    const row = document.createElement('div');
    row.className = 'map-row';
    row.innerHTML = `<input class="d" placeholder="網址開頭，例如 photo-ai-demo.vercel.app 或 alicenoted.github.io/tarot-app" value="${esc(m.domain)}">
      <input class="p" placeholder="專案名稱" value="${esc(m.project)}">
      <button class="btn small danger" title="刪除">✕</button>`;
    row.querySelector('button').onclick = () => row.remove();
    $('#s-map').appendChild(row);
  }
  $('#s-map-add').addEventListener('click', () => addMapRow());
  $('#s-map-save').addEventListener('click', async () => {
    const domainMap = [...document.querySelectorAll('.map-row')]
      .map((r) => ({ domain: r.querySelector('.d').value.trim().replace(/^https?:\/\//, ''), project: r.querySelector('.p').value.trim() }))
      .filter((m) => m.domain && m.project);
    await store.patchSettings({ domainMap });
    toast('已儲存對照表');
  });

  const ALL = { origins: ['<all_urls>'] };
  async function renderPerm() {
    const has = await chrome.permissions.contains(ALL);
    $('#s-perm').textContent = has ? '✓ 已允許' : '尚未允許';
    $('#s-perm-btn').textContent = has ? '取消允許' : '允許';
  }
  $('#s-perm-btn').addEventListener('click', async () => {
    const has = await chrome.permissions.contains(ALL);
    if (has) await chrome.permissions.remove(ALL);
    else await chrome.permissions.request(ALL);
    renderPerm();
  });
  document.querySelectorAll('input[name="s-display"]').forEach((r) =>
    r.addEventListener('change', async () => {
      const out = $('#s-display-result');
      if (r.value === 'sidepanel') {
        // 側邊欄沒有「點圖示」的臨時權限，要整體允許才讀得到目前分頁
        const ok = (await chrome.permissions.contains(ALL)) || (await chrome.permissions.request(ALL));
        out.textContent = ok
          ? '✓ 已改成側邊欄，點擴充功能圖示試試看'
          : '已改成側邊欄，但沒有允許「存取所有網站」：側邊欄會讀不到目前分頁，標註請改用 Alt+Shift+A';
        renderPerm();
      } else {
        out.textContent = '✓ 已改成小視窗';
      }
      await store.patchSettings({ displayMode: r.value });
    })
  );
  $('#s-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

  // --- 備份 ---
  $('#b-export').addEventListener('click', async () => {
    const all = await chrome.storage.local.get(null);
    const withSnap = $('#b-snap').checked;
    const data = {};
    for (const [k, v] of Object.entries(all)) {
      if (k === 'settings') {
        data.settings = { ...v, github: { ...(v.github || {}), token: '' } }; // 不匯出 token
        continue;
      }
      if (!withSnap && (k.startsWith('snapdom:') || k.startsWith('snapshot:'))) continue;
      if (k === 'popupDraft' || k === 'journalDraft' || k === 'syncState') continue;
      data[k] = v;
    }
    download(`dev-notes-backup-${DN.stamp(Date.now())}.json`, JSON.stringify({ app: 'dev-notes', version: 1, data }, null, 1), 'application/json');
  });
  $('#b-import').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.app !== 'dev-notes') throw new Error('不是開發筆記的備份檔');
      const d = parsed.data;
      // 心得、頁面檢查以 id 合併（不覆蓋本機已有的）
      const curJ = await store.getJournal();
      const ids = new Set(curJ.map((e) => e.id));
      const addJ = (d.journal || []).filter((e) => !ids.has(e.id));
      await store.set('journal', [...curJ, ...addJ]);
      const curR = await store.getReviews();
      let addR = 0;
      for (const [id, r] of Object.entries(d.reviews || {})) {
        if (!curR[id]) {
          curR[id] = r;
          addR++;
        }
      }
      await store.set('reviews', curR);
      for (const [k, v] of Object.entries(d)) {
        if ((k.startsWith('snapdom:') || k.startsWith('snapshot:')) && !(await store.get(k, null))) await store.set(k, v);
      }
      if (d.settings) {
        const s = await store.getSettings();
        await store.patchSettings({ domainMap: s.domainMap.length ? s.domainMap : d.settings.domainMap || [] });
      }
      toast(`已匯入：心得 ${addJ.length} 則、頁面檢查 ${addR} 個`);
    } catch (e) {
      toast('匯入失敗：' + e.message);
    }
    ev.target.value = '';
  });

  // ---------------- 即時更新 ----------------
  chrome.storage.onChanged.addListener(async (ch, area) => {
    if (area !== 'local') return;
    if (ch.journal) {
      journal = ch.journal.newValue || [];
      renderJournal();
    }
    if (ch.reviews) {
      reviews = ch.reviews.newValue || {};
      renderReviews();
    }
    if (ch.journal || ch.reviews || ch.syncState || ch.pendingDeletes || ch.settings) renderSync();
  });

  renderJournal();
  renderReviews();
  renderSettings();
  renderSync();
})();
