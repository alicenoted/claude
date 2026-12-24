(async () => {
  const { store } = DN;
  const $ = (s) => document.querySelector(s);
  // 同一份畫面有兩種顯示方式：點圖示跳出的小視窗，或固定在右側的側邊欄（manifest 的 side_panel 帶 ?view=side）
  const SIDE = new URLSearchParams(location.search).get('view') === 'side';
  document.documentElement.classList.toggle('side', SIDE);
  // 小視窗做完事就關掉；側邊欄要一直留著
  const done = () => {
    if (!SIDE) window.close();
  };
  const ALL = { origins: ['<all_urls>'] };

  let settings = await store.getSettings();
  let tab = null;
  let isWeb = false;
  let project = '';
  let review = null;
  // ---------- 開頁面 ----------
  document.querySelectorAll('[data-open]').forEach((a) =>
    a.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.create({ url: chrome.runtime.getURL(a.dataset.open) });
      done();
    })
  );

  // 小視窗右上角：改在側邊欄打開（不用先去設定）
  const sideBtn = $('[data-act="open-side"]');
  if (SIDE || !chrome.sidePanel) sideBtn.hidden = true;
  sideBtn.addEventListener('click', () => {
    // 必須直接在點擊裡呼叫，不能先 await，否則 Chrome 會當成不是使用者操作
    chrome.sidePanel.open({ windowId: tab ? tab.windowId : chrome.windows.WINDOW_ID_CURRENT }).then(() => window.close());
  });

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
  const ps = $('.page-status');
  async function renderPage() {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    settings = await store.getSettings();
    isWeb = !!tab && /^https?:|^file:/.test(tab.url || '');
    project = isWeb ? DN.detectProject(tab.url, settings.domainMap) : '';
    review = isWeb ? await store.findOpenReview(DN.pageKey(tab.url)) : null;

    $('.project').textContent = project;
    const btns = document.querySelectorAll('.page .btn');
    btns.forEach((b) => (b.disabled = false));
    if (!isWeb) {
      // 側邊欄不是點圖示打開的，沒有「目前分頁」的臨時權限，要「存取所有網站」才讀得到網址
      if (SIDE && tab && !tab.url && !(await chrome.permissions.contains(ALL))) {
        ps.innerHTML = '側邊欄要允許「存取所有網站」，才能讀取目前分頁並標註。<br><button class="btn" data-act="grant">允許</button>';
      } else {
        ps.textContent = '這個頁面無法標註（Chrome 內建頁面等）。';
      }
      btns.forEach((b) => (b.disabled = true));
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
    $('#attach').disabled = !isWeb;
    if (!isWeb) $('#attach').checked = false;
  }
  await renderPage();

  document.querySelector('.page').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'grant') {
      await chrome.permissions.request(ALL);
      return renderPage();
    }
    if (act === 'annotate' || act === 'snapshot') {
      const res = await chrome.runtime.sendMessage({ type: 'toggle-annotator', tab, action: act === 'snapshot' ? 'snapshot' : null });
      if (res && !res.ok) {
        ps.innerHTML = `<span class="msg">${res.error}</span>`;
        return;
      }
      done();
    }
    if (act === 'copy') {
      await DN.copyText(DN.reviewToMarkdown(review, { forClaude: true }));
      const label = b.innerHTML;
      b.textContent = '✓ 已複製';
      setTimeout(() => (SIDE ? (b.innerHTML = label) : window.close()), 1200);
    }
    if (act === 'viewer') {
      chrome.tabs.create({ url: chrome.runtime.getURL('viewer/viewer.html?id=' + review.id) });
      done();
    }
  });

  // ---------- 快速記心得 ----------
  const content = $('#content');
  const projectInput = $('#project');
  const typeSel = $('#type');
  const tagsInput = $('#tags');
  typeSel.innerHTML = DN.JOURNAL_TYPES.map((t) => `<option>${t}</option>`).join('');

  let attachTouched = false;
  $('#attach').addEventListener('change', () => (attachTouched = true));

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
    attachTouched = false;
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

  if (SIDE) {
    // 側邊欄會一直開著：切換分頁、換網址、note 有變動時重新整理
    let t = null;
    const refresh = () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        const before = project;
        await renderPage();
        // 還沒開始寫的時候，專案跟著目前分頁換；寫到一半就不動
        if (!content.value.trim() && project && projectInput.value === before) projectInput.value = project;
        if (isWeb && !$('#attach').checked && !attachTouched) $('#attach').checked = true;
      }, 150);
    };
    chrome.tabs.onActivated.addListener(refresh);
    chrome.tabs.onUpdated.addListener((id, info) => {
      if (tab && id === tab.id && (info.url || info.status === 'complete')) refresh();
    });
    chrome.windows.onFocusChanged.addListener(refresh);
    chrome.storage.onChanged.addListener((ch) => {
      if (ch.reviews || ch.settings) refresh();
    });
    chrome.permissions.onAdded.addListener(refresh);
  }
})();
