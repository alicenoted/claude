// 極簡 GitHub REST client：把多個檔案合成「一個 commit」推上去。
// 可在 service worker、擴充頁面、獨立快照檔（file://）中使用，掛在 globalThis.GH。
(() => {
  if (globalThis.GH) return;

  const API = 'https://api.github.com';

  class GitHubError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  function friendly(status, msg) {
    if (status === 401) return 'Token 無效或已過期，請到設定頁重新貼上。';
    if (status === 403) return 'Token 沒有這個 repo 的寫入權限（Contents: Read and write），或已達 API 次數上限。';
    if (status === 404) return '找不到 repo 或分支，請確認帳號／repo 名稱，以及 token 是否包含這個 repo。';
    return msg || `GitHub 回應錯誤（${status}）`;
  }

  function client({ owner, repo, branch = 'main', token }) {
    const base = `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

    async function req(path, { method = 'GET', body } = {}) {
      let res;
      try {
        res = await fetch(base + path, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          cache: 'no-store',
        });
      } catch (e) {
        throw new GitHubError(0, '連不上 GitHub（可能沒有網路），稍後會自動重試。');
      }
      if (res.status === 204) return null;
      const text = await res.text();
      const data = text ? JSON.parse(text) : null;
      if (!res.ok) throw new GitHubError(res.status, friendly(res.status, data && data.message));
      return data;
    }

    // 回傳分支最新 commit；repo 完全是空的回傳 null
    async function getHead() {
      try {
        const ref = await req(`/git/ref/heads/${encodeURIComponent(branch)}`);
        return ref.object.sha;
      } catch (e) {
        if (e.status === 409) return null; // 空 repo
        if (e.status === 404) {
          const info = await req('');
          if (info.size === 0) return null; // 剛建立、還沒有任何 commit
          throw new GitHubError(404, `repo 裡找不到分支「${branch}」，請到設定頁確認（通常是 main）。`);
        }
        throw e;
      }
    }

    // 空 repo 無法用 Git Data API，先用 Contents API 建一個檔案讓 repo 有第一個 commit。
    async function initRepo() {
      const readme = '# dev-journal\n\n由「開發筆記 Dev Notes」Chrome 擴充功能自動同步。\n';
      await req(`/contents/README.md`, {
        method: 'PUT',
        body: { message: '初始化開發筆記 repo', content: b64(readme), branch },
      });
    }

    async function testConnection() {
      const info = await req('');
      const canPush = info.permissions ? info.permissions.push : true;
      if (!canPush) throw new GitHubError(403, friendly(403));
      return { private: info.private, defaultBranch: info.default_branch, fullName: info.full_name };
    }

    // files: [{ path, text } | { path, base64 } | { path, delete: true }]
    // 路徑以 / 結尾代表刪除整個資料夾。
    async function commitFiles(files, message) {
      for (let attempt = 0; attempt < 3; attempt++) {
        let head = await getHead();
        if (!head) {
          await initRepo();
          head = await getHead();
        }
        const headCommit = await req(`/git/commits/${head}`);
        const tree = [];
        const deletes = files.filter((f) => f.delete);
        if (deletes.length) {
          const full = await req(`/git/trees/${headCommit.tree.sha}?recursive=1`);
          const existing = new Set(full.tree.filter((t) => t.type === 'blob').map((t) => t.path));
          for (const d of deletes) {
            if (d.path.endsWith('/')) {
              for (const p of existing) if (p.startsWith(d.path)) tree.push({ path: p, mode: '100644', type: 'blob', sha: null });
            } else if (existing.has(d.path)) {
              tree.push({ path: d.path, mode: '100644', type: 'blob', sha: null });
            }
          }
        }
        for (const f of files) {
          if (f.delete) continue;
          const blob = await req('/git/blobs', {
            method: 'POST',
            body: f.base64 != null ? { content: f.base64, encoding: 'base64' } : { content: f.text, encoding: 'utf-8' },
          });
          tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
        }
        if (tree.length === 0) return null;
        const newTree = await req('/git/trees', { method: 'POST', body: { base_tree: headCommit.tree.sha, tree } });
        const commit = await req('/git/commits', {
          method: 'POST',
          body: { message, tree: newTree.sha, parents: [head] },
        });
        try {
          await req(`/git/refs/heads/${encodeURIComponent(branch)}`, {
            method: 'PATCH',
            body: { sha: commit.sha, force: false },
          });
          return commit.sha;
        } catch (e) {
          // 422：有人（例如你在別台電腦）同時推了新的 commit，重來一次。
          if (e.status !== 422 || attempt === 2) throw e;
        }
      }
    }

    // 讀取文字檔；不存在回傳 null
    async function readText(path) {
      try {
        const data = await req(`/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`);
        if (!data || data.type !== 'file') return null;
        if (data.content) return unb64(data.content);
        // 超過 1MB 的檔案沒有 content，改用 blob API
        const blob = await req(`/git/blobs/${data.sha}`);
        return unb64(blob.content);
      } catch (e) {
        if (e.status === 404 || e.status === 409) return null;
        throw e;
      }
    }

    return { testConnection, commitFiles, readText };
  }

  function b64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function unb64(s) {
    const bin = atob(s.replace(/\n/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  globalThis.GH = { client, GitHubError, b64, unb64 };
})();
