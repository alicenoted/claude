// Service worker：快捷鍵、右鍵選單、截圖。

const ANNOTATOR_FILES = ['lib/shared.js', 'content/annotator.js'];

async function toggleAnnotator(tab) {
  if (!tab || !tab.id) return { ok: false, error: '找不到分頁' };
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ANNOTATOR_FILES });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: '這個頁面無法標註（Chrome 內建頁面、擴充功能商店等受限制）。' };
  }
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'toggle-annotate') {
    const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    await toggleAnnotator(t);
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'journal-from-selection',
    title: '把選取的文字記到開發心得',
    contexts: ['selection'],
  });
  chrome.contextMenus.create({
    id: 'annotate-page',
    title: '標註這個頁面',
    contexts: ['page'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'annotate-page') {
    await toggleAnnotator(tab);
  }
  if (info.menuItemId === 'journal-from-selection') {
    await chrome.storage.local.set({
      journalDraft: {
        content: info.selectionText || '',
        url: tab ? tab.url : '',
        title: tab ? tab.title : '',
      },
    });
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/dashboard.html#journal') });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'capture') {
    const windowId = sender.tab ? sender.tab.windowId : chrome.windows.WINDOW_ID_CURRENT;
    chrome.tabs
      .captureVisibleTab(windowId, { format: 'png' })
      .then((dataUrl) => sendResponse({ dataUrl }))
      .catch((e) => sendResponse({ error: String(e && e.message ? e.message : e) }));
    return true; // 非同步回應
  }
  if (msg.type === 'open-dashboard') {
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/dashboard.html' + (msg.hash || '')) });
  }
  if (msg.type === 'toggle-annotator') {
    toggleAnnotator(msg.tab).then(sendResponse);
    return true;
  }
});
