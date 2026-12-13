(async () => {
  const { store } = DN;
  const $ = (s) => document.querySelector(s);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const settings = await store.getSettings();
  const isWeb = tab && /^https?:|^file:/.test(tab.url || '');
  const project = isWeb ? DN.detectProject(tab.url, settings.domainMap) : '';
  const review = isWeb ? await store.findOpenReview(DN.pageKey(tab.url)) : null;

  // ---------- 開頁面 ----------
  document.querySelectorAll('[data-open]').forEach((a) =>
    a.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.create({ url: chrome.runtime.getURL(a.dataset.open) });
      window.close();
    })
  );

  // ---------- 同步狀態 ----------
  async function renderSync() {
    const st = await store.get('syncState', {});
    const s = $('.sync');
    if (!settings.github.token || !settings.github.repo) {
      $('.banner').hidden = false;
      s.textContent = '';
      return;
    }
    const journal = await store.getJournal();
    const reviews = Object.values(await store.getReviews());
    const pending = journal.filter((e) => e.dirty).length + reviews.filter((r) => r.dirty || r.snapshotDirty).length;
    if (st.lastError && pending) {
      s.textContent = '● 同步失敗';
      s.className = 'sync err';
      s.title = st.lastError;
    } else if (pending) {
      s.textContent = `● ${pending} 項待同步`;
      s.className = 'sync wait';
    } else {
      s.textContent = '● 已同步';
      s.className = 'sync ok';
      s.title = st.lastSyncAt ? '上次同步 ' + DN.formatDateTime(st.lastSyncAt) : '';
    }
  }
  renderSync();
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.syncState || ch.journal || ch.reviews) renderSync();
  });

  // ---------- 這一頁 ----------
  $('.project').textContent = project;
  const ps = $('.page-status');
  if (!isWeb) {
    ps.textContent = '這個頁面無法標註（Chrome 內建頁面等）。';
    document.querySelectorAll('.page .btn').forEach((b) => (b.disabled = true));
  } else if (review) {
    const open = review.notes.filter((n) => n.status !== 'done').length;
    ps.innerHTML = `進行中的檢查：<b>${open}</b> 則待處理、${review.notes.length - open} 則完成${
      review.snapshot ? `<br>快照：${DN.formatDateTime(review.snapshot.takenAt)}` : '<br>尚未建立快照'
    }`;
  } else {
    ps.textContent = '這頁還沒有 note。按「標註此頁」開始圈選要調整的地方。';
  }
  if (!review || !review.notes.length) $('[data-act="copy"]').disabled = true;
  if (!review || !review.snapshot) $('[data-act="viewer"]').disabled = true;

  document.querySelector('.page').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'annotate' || act === 'snapshot') {
      const res = await chrome.runtime.sendMessage({ type: 'toggle-annotator', tab, action: act === 'snapshot' ? 'snapshot' : null });
      if (res && !res.ok) {
        ps.innerHTML = `<span class="msg">${res.error}</span>`;
        return;
      }
      window.close();
    }
    if (act === 'copy') {
      await DN.copyText(DN.reviewToMarkdown(review, { forClaude: true }));
      b.textContent = '✓ 已複製';
      setTimeout(() => window.close(), 700);
    }
    if (act === 'viewer') {
      chrome.tabs.create({ url: chrome.runtime.getURL('viewer/viewer.html?id=' + review.id) });
      window.close();
    }
  });

  // ---------- 快速記心得 ----------
  const content = $('#content');
  const projectInput = $('#project');
  const typeSel = $('#type');
  const tagsInput = $('#tags');
  typeSel.innerHTML = DN.JOURNAL_TYPES.map((t) => `<option>${t}</option>`).join('');

  const journal = await store.getJournal();
  const projects = [...new Set([DN.OVERALL_PROJECT, project, settings.lastProject, ...journal.map((e) => e.project)].filter(Boolean))];
  $('#projects').innerHTML = projects.map((p) => `<option value="${p.replace(/"/g, '&quot;')}">`).join('');

  const tick = () => ($('.now').textContent = DN.formatDateTime(Date.now()));
  tick();
  setInterval(tick, 15000);

  // 小視窗關掉也不會遺失正在寫的內容
  const draft = await store.get('popupDraft', null);
  projectInput.value = (draft && draft.project) || project || settings.lastProject || DN.OVERALL_PROJECT;
  if (draft) {
    content.value = draft.content || '';
    typeSel.value = draft.type || DN.JOURNAL_TYPES[0];
    tagsInput.value = draft.tags || '';
    $('#star').checked = !!draft.star;
  }
  if (!isWeb) $('#attach').checked = false;
  const saveDraft = () =>
    store.set('popupDraft', {
      content: content.value,
      project: projectInput.value,
      type: typeSel.value,
      tags: tagsInput.value,
      star: $('#star').checked,
      createdAt: (draft && draft.createdAt) || Date.now(),
    });
  [content, projectInput, typeSel, tagsInput, $('#star')].forEach((x) => x.addEventListener('input', saveDraft));
  content.focus();

  async function save() {
    const text = content.value.trim();
    if (!text) return content.focus();
    const now = Date.now();
    const attach = $('#attach').checked && isWeb;
    await store.saveEntry({
      id: DN.uid(),
      createdAt: now,
      title: '',
      content: text,
      project: projectInput.value.trim() || DN.OVERALL_PROJECT,
      type: typeSel.value,
      tags: DN.parseTags(tagsInput.value),
      star: $('#star').checked,
      url: attach ? tab.url : '',
      pageTitle: attach ? tab.title : '',
      source: 'popup',
    });
    await store.patchSettings({ lastProject: projectInput.value.trim() });
    await store.remove('popupDraft');
    content.value = '';
    tagsInput.value = '';
    $('#star').checked = false;
    $('.saved').hidden = false;
    setTimeout(() => ($('.saved').hidden = true), 1800);
    content.focus();
  }
  $('#save').addEventListener('click', save);
  content.addEventListener('keydown', (e) => {
    // 中文輸入法選字時的 Enter 不算
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      save();
    }
  });
})();
