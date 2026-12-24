// Service worker：快捷鍵、右鍵選單、截圖、外部資源下載、GitHub 同步排程。
importScripts('lib/shared.js', 'lib/github.js', 'lib/standalone.js', 'lib/sync.js');

const ANNOTATOR_FILES = ['lib/shared.js', 'content/snapshot.js', 'content/annotator.js'];

async function toggleAnnotator(tab, action) {
  if (!tab || !tab.id) return { ok: false, error: '找不到分頁' };
  try {
    if (action) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (a) => {
          window.__devNotesAction = a;
        },
        args: [action],
      });
    }
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ANNOTATOR_FILES });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: '這個頁面無法標註（Chrome 內建頁面、擴充功能商店等受限制）。' };
  }
}

// ---------- 顯示方式：小視窗 or 側邊欄 ----------
async function applyDisplayMode() {
  const { displayMode } = await DN.store.getSettings();
  const side = displayMode === 'sidepanel';
  // 側邊欄模式：拿掉 popup，點圖示（或 Alt+Shift+J）改成開關側邊欄
  await chrome.action.setPopup({ popup: side ? '' : 'popup/popup.html' });
  if (chrome.sidePanel) {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: side }).catch(() => {});
  }
}
applyDisplayMode();
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && ch.settings) applyDisplayMode();
});

// ---------- 同步排程 ----------
let syncTimer = null;
function syncSoon(delay = 4000) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => DNSync.runSync(), delay);
}

chrome.alarms.create('dn-sync', { periodInMinutes: 2 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'dn-sync') DNSync.runSync();
});
chrome.runtime.onStartup.addListener(() => syncSoon(1000));

// ---------- 快捷鍵與右鍵選單 ----------
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'toggle-annotate') {
    const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    await toggleAnnotator(t);
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'journal-from-selection', title: '把選取的文字記到開發心得', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'annotate-page', title: '標註這個頁面', contexts: ['page'] });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'annotate-page') {
    await toggleAnnotator(tab);
  }
  if (info.menuItemId === 'journal-from-selection') {
    const settings = await DN.store.getSettings();
    await DN.store.set('journalDraft', {
      content: info.selectionText || '',
      url: tab ? tab.url : '',
      pageTitle: tab ? tab.title : '',
      project: tab ? DN.detectProject(tab.url, settings.domainMap) : '',
      createdAt: Date.now(),
    });
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/dashboard.html#journal') });
  }
});

// ---------- 訊息 ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {
    case 'capture': {
      const windowId = sender.tab ? sender.tab.windowId : chrome.windows.WINDOW_ID_CURRENT;
      chrome.tabs
        .captureVisibleTab(windowId, { format: 'jpeg', quality: 92 })
        .then((dataUrl) => sendResponse({ dataUrl }))
        .catch((e) => sendResponse({ error: String((e && e.message) || e) }));
      return true;
    }
    // 快照時抓跨網域的 CSS／圖片（需要使用者在設定頁允許「存取所有網站」）
    case 'fetch-resource': {
      fetch(msg.url, { credentials: 'omit' })
        .then(async (res) => {
          if (!res.ok) throw new Error(String(res.status));
          if (msg.as === 'text') return sendResponse({ text: await res.text() });
          const blob = await res.blob();
          if (blob.size > (msg.maxBytes || 3e6)) return sendResponse({ error: 'too-large' });
          const reader = new FileReader();
          reader.onload = () => sendResponse({ dataUrl: reader.result });
          reader.onerror = () => sendResponse({ error: 'read-failed' });
          reader.readAsDataURL(blob);
        })
        .catch((e) => sendResponse({ error: String(e.message || e) }));
      return true;
    }
    case 'toggle-annotator':
      toggleAnnotator(msg.tab, msg.action).then(sendResponse);
      return true;
    case 'open-page':
      chrome.tabs.create({ url: chrome.runtime.getURL(msg.path) });
      return false;
    case 'sync-soon':
      syncSoon();
      return false;
    case 'sync-now':
      DNSync.runSync().then(() => sendResponse({ ok: true }));
      return true;
    case 'pull-review':
      DNSync.pullReview(msg.id)
        .then(sendResponse)
        .catch((e) => sendResponse({ ok: false, error: e.message }));
      return true;
  }
  return false;
});
