// 產生「獨立快照檔」：一個 HTML 檔內含網頁快照、長截圖、所有 note 與檢視器程式，雙擊就能打開。
(() => {
  if (globalThis.DNStandalone) return;

  const cache = {};
  async function asset(path) {
    if (!cache[path]) cache[path] = await (await fetch(chrome.runtime.getURL(path))).text();
    return cache[path];
  }

  function safeJson(obj) {
    return JSON.stringify(obj)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  }

  // 程式碼裡若出現 </script 會提早結束標籤，保險起見跳脫
  const inlineJs = (s) => s.replace(/<\/script/gi, '<\\/script');

  async function build({ review, dom, shot, repo }) {
    const [css, shared, github, viewer] = await Promise.all([
      asset('viewer/viewer.css'),
      asset('lib/shared.js'),
      asset('lib/github.js'),
      asset('viewer/viewer.js'),
    ]);
    return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>頁面檢查：${escapeHtml(review.title)}</title>
<style>${css}</style>
</head>
<body>
<div id="app"></div>
<script type="application/json" id="dn-data">${safeJson({ review, dom, shot, repo })}</script>
<script>${inlineJs(shared)}</script>
<script>${inlineJs(github)}</script>
<script>${inlineJs(viewer)}</script>
</body>
</html>
`;
  }

  globalThis.DNStandalone = { build };
})();
