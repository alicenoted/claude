// 共用：常數、資料存取、Markdown 產生、合併邏輯。
// 以一般 script 載入（service worker、content script、擴充頁面、獨立快照檔都能用），掛在 globalThis.DN。
(() => {
  if (globalThis.DN) return;

  const CATEGORIES = ['版面／樣式', '文案', 'Bug', '功能', '互動／UX', '效能', '其他'];
  const PRIORITIES = [
    { id: 'high', label: '高', color: '#e5484d' },
    { id: 'mid', label: '中', color: '#f76b15' },
    { id: 'low', label: '低', color: '#0090ff' },
  ];
  const JOURNAL_TYPES = ['心得', '踩坑與解法', '新技術／新工具', '成果里程碑', 'Claude 使用技巧', '設計決策', '未來想法'];
  const OVERALL_PROJECT = 'AI 開發整體';

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const pad = (n) => String(n).padStart(2, '0');

  function formatDate(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function formatDateTime(ts) {
    const d = new Date(ts);
    return `${formatDate(ts)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  // 檔名用：2026-12-13-1532
  function stamp(ts) {
    const d = new Date(ts);
    return `${formatDate(ts)}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  }
  // 保留中英文與數字，其餘換成 -
  function slugify(s, max = 40) {
    const out = String(s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, max)
      .replace(/-+$/g, '');
    return out || 'untitled';
  }

  // 同一頁的標註用「網域 + 路徑」歸在一起；hash 路由（#/xxx）也算不同頁。
  function pageKey(url) {
    try {
      const u = new URL(url);
      const hashRoute = u.hash.startsWith('#/') ? u.hash.split('?')[0] : '';
      return u.origin + u.pathname.replace(/\/$/, '') + hashRoute;
    } catch {
      return url;
    }
  }

  // 從網址猜專案名稱：先查設定的對照表，再用 github.io / vercel.app 慣例。
  function detectProject(url, domainMap = []) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return '';
    }
    if (!/^https?:$/.test(u.protocol)) return '';
    const full = u.host + u.pathname;
    const hit = domainMap
      .filter((m) => m.domain && m.project)
      .sort((a, b) => b.domain.length - a.domain.length)
      .find((m) => full.startsWith(m.domain.replace(/^https?:\/\//, '').replace(/\/$/, '')));
    if (hit) return hit.project;
    if (u.hostname.endsWith('.github.io')) {
      const seg = u.pathname.split('/').filter(Boolean)[0];
      return seg || u.hostname.replace('.github.io', '');
    }
    if (u.hostname.endsWith('.vercel.app')) return u.hostname.replace('.vercel.app', '');
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return 'localhost:' + (u.port || '80');
    return u.hostname.replace(/^www\./, '');
  }

  function priorityOf(id) {
    return PRIORITIES.find((p) => p.id === id) || PRIORITIES[1];
  }

  // ---------- 儲存（chrome.storage.local） ----------
  // reviews:        { [id]: review }      一次「頁面檢查」= 一頁 + 多則 note + 快照
  // snapdom:<id>:   快照的網頁 HTML 字串
  // snapshot:<id>:  整頁長截圖（JPEG dataURL）
  // journal:        [entry]
  // pendingDeletes: [repo 路徑]            已刪除、待從 repo 移除的檔案
  // settings:       { github: {owner, repo, branch, token}, domainMap: [], lastProject }
  // syncState:      { lastSyncAt, lastError, running }
  const store = {
    async get(key, fallback) {
      const r = await chrome.storage.local.get(key);
      return r[key] ?? fallback;
    },
    set(key, value) {
      return chrome.storage.local.set({ [key]: value });
    },
    remove(keys) {
      return chrome.storage.local.remove(keys);
    },

    async getSettings() {
      const s = await this.get('settings', {});
      return {
        github: { owner: '', repo: '', branch: 'main', token: '', ...(s.github || {}) },
        domainMap: s.domainMap || [],
        lastProject: s.lastProject || '',
        displayMode: s.displayMode === 'sidepanel' ? 'sidepanel' : 'popup', // 點圖示時：popup 小視窗／sidepanel 側邊欄
      };
    },
    async patchSettings(patch) {
      const s = await this.get('settings', {});
      return this.set('settings', { ...s, ...patch });
    },

    // --- 頁面檢查 ---
    async getReviews() {
      return this.get('reviews', {});
    },
    async getReview(id) {
      return (await this.getReviews())[id] || null;
    },
    async findOpenReview(key) {
      const all = await this.getReviews();
      return Object.values(all).find((r) => r.pageKey === key && r.status === 'open') || null;
    },
    // updater(review) → 新的 review；回傳 null 代表刪除
    async updateReview(id, updater, { markDirty = true } = {}) {
      const all = await this.getReviews();
      const cur = all[id] ? structuredClone(all[id]) : null;
      const next = updater(cur);
      if (!next) {
        if (cur && cur.syncedPath) await this.queueDelete([cur.syncedPath + '/']);
        delete all[id];
        await this.remove(['snapdom:' + id, 'snapshot:' + id]);
      } else {
        next.updatedAt = Date.now();
        if (markDirty) {
          next.dirty = true;
          next.rev = (next.rev || 0) + 1;
        }
        all[id] = next;
      }
      await this.set('reviews', all);
      if (markDirty) requestSync();
      return all[id] || null;
    },

    // --- 開發心得 ---
    async getJournal() {
      return this.get('journal', []);
    },
    async saveEntry(entry) {
      const list = await this.getJournal();
      const i = list.findIndex((e) => e.id === entry.id);
      const next = { ...entry, updatedAt: Date.now(), dirty: true, rev: (entry.rev || 0) + 1 };
      if (i >= 0) list[i] = next;
      else list.unshift(next);
      await this.set('journal', list);
      requestSync();
      return next;
    },
    async deleteEntry(id) {
      const list = await this.getJournal();
      const e = list.find((x) => x.id === id);
      if (e && e.syncedPath) await this.queueDelete([e.syncedPath]);
      await this.set('journal', list.filter((x) => x.id !== id));
      requestSync();
    },

    async queueDelete(paths) {
      const cur = await this.get('pendingDeletes', []);
      await this.set('pendingDeletes', [...new Set([...cur, ...paths])]);
    },
  };

  function requestSync() {
    try {
      chrome.runtime.sendMessage({ type: 'sync-soon' }).catch(() => {});
    } catch {
      /* 獨立快照檔裡沒有 chrome.runtime */
    }
  }

  function newReview({ url, title, project }) {
    const now = Date.now();
    return {
      id: uid(),
      pageKey: pageKey(url),
      url,
      title: title || url,
      project: project || '',
      status: 'open',
      createdAt: now,
      updatedAt: now,
      notes: [],
      snapshot: null,
    };
  }

  function nextNoteNumber(review) {
    return review.notes.reduce((m, n) => Math.max(m, n.n || 0), 0) + 1;
  }

  // ---------- 合併（擴充功能 ↔ repo ↔ 獨立快照檔） ----------
  // 回覆以 id 取聯集；note 狀態以較新的 statusAt 為準；只存在遠端的 note 也加回來。
  function mergeReview(local, remote) {
    if (!remote || !remote.notes) return { merged: local, changed: false };
    const merged = structuredClone(local);
    let changed = false;
    for (const rn of remote.notes) {
      const ln = merged.notes.find((n) => n.id === rn.id);
      if (!ln) {
        if (!(merged.deletedNoteIds || []).includes(rn.id)) {
          merged.notes.push(structuredClone(rn));
          changed = true;
        }
        continue;
      }
      const ids = new Set((ln.replies || []).map((r) => r.id));
      for (const rr of rn.replies || []) {
        if (!ids.has(rr.id)) {
          ln.replies = [...(ln.replies || []), rr];
          changed = true;
        }
      }
      ln.replies = (ln.replies || []).sort((a, b) => a.createdAt - b.createdAt);
      if ((rn.statusAt || 0) > (ln.statusAt || 0)) {
        ln.status = rn.status;
        ln.statusAt = rn.statusAt;
        changed = true;
      }
    }
    merged.notes.sort((a, b) => a.n - b.n);
    return { merged, changed };
  }

  // ---------- Markdown ----------
  function firstLine(s) {
    return (s || '').trim().split('\n')[0];
  }
  function restLines(s) {
    return (s || '').trim().split('\n').slice(1).join('\n').trim();
  }

  function noteToMarkdown(note) {
    const p = priorityOf(note.priority);
    const lines = [];
    const done = note.status === 'done' ? '✅ ' : '';
    lines.push(`### ${done}#${note.n} [${p.label}][${note.category}] ${firstLine(note.text) || '（未填寫）'}`);
    const rest = restLines(note.text);
    if (rest) lines.push('', rest, '');
    const t = note.target || {};
    if (t.desc) lines.push(`- 元素：${t.desc}`);
    if (t.text) lines.push(`- 元素文字：「${t.text}」`);
    if (t.selector) lines.push(`- CSS selector：\`${t.selector}\``);
    if (note.anchor && note.anchor.selector && note.anchor.selector !== t.selector) {
      lines.push(`- 所在區塊：\`${note.anchor.selector}\``);
    }
    if (note.rect) {
      const r = note.rect;
      const shape = note.shape === 'ellipse' ? '圈選' : note.shape === 'element' ? '選取元素' : '框選';
      const vw = note.viewport ? `（視窗 ${note.viewport.w}×${note.viewport.h}）` : '';
      lines.push(`- 位置：${shape} x=${Math.round(r.x)} y=${Math.round(r.y)} ${Math.round(r.w)}×${Math.round(r.h)}${vw}`);
    }
    if (note.replies && note.replies.length) {
      lines.push('- 留言：');
      for (const r of note.replies) lines.push(`  - ${formatDateTime(r.createdAt)}：${r.text.replace(/\n/g, ' ')}`);
    }
    return lines.join('\n');
  }

  // opts.forClaude：開頭加上給 Claude 的指示、只列待處理
  function reviewToMarkdown(review, opts = {}) {
    const open = review.notes.filter((n) => n.status !== 'done');
    const done = review.notes.filter((n) => n.status === 'done');
    const out = [];
    if (opts.forClaude) {
      out.push(
        '請依照下面的「頁面修改清單」修改程式碼。每一項都標了編號、優先度與分類；',
        '「元素文字」與「CSS selector」可用來在原始碼中找到對應元件。改完請逐項回報做了什麼。',
        ''
      );
      if (review.syncedPath) {
        out.push(`（附註：標號截圖在筆記 repo 的 \`${review.syncedPath}/screenshot-annotated.jpg\`）`, '');
      }
    }
    out.push(`# 頁面檢查：${review.title}`);
    out.push('');
    out.push(`- 網址：${review.url}`);
    if (review.project) out.push(`- 專案：${review.project}`);
    out.push(`- 建立：${formatDateTime(review.createdAt)}`);
    if (review.snapshot) {
      out.push(`- 快照：${formatDateTime(review.snapshot.takenAt)}（screenshot-annotated.jpg 上的編號 = 下方 #編號）`);
    }
    out.push('');
    out.push(`## 待處理（${open.length}）`, '');
    for (const n of open) out.push(noteToMarkdown(n), '');
    if (!opts.forClaude && done.length) {
      out.push(`## 已完成（${done.length}）`, '');
      for (const n of done) out.push(noteToMarkdown(n), '');
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n');
  }

  function yamlStr(s) {
    return JSON.stringify(String(s ?? ''));
  }

  function entryTitle(e) {
    return (e.title || firstLine(e.content) || '(無標題)').slice(0, 80);
  }

  function entryToMarkdown(e) {
    const fm = [
      '---',
      `id: ${yamlStr(e.id)}`,
      `date: ${yamlStr(formatDateTime(e.createdAt))}`,
      `project: ${yamlStr(e.project || OVERALL_PROJECT)}`,
      `type: ${yamlStr(e.type || '心得')}`,
      `tags: [${(e.tags || []).map(yamlStr).join(', ')}]`,
      `star: ${e.star ? 'true' : 'false'}`,
    ];
    if (e.url) fm.push(`url: ${yamlStr(e.url)}`);
    if (e.pageTitle) fm.push(`page_title: ${yamlStr(e.pageTitle)}`);
    fm.push('---', '');
    const body = [`# ${entryTitle(e)}`, ''];
    // 沒填標題時第一行已當標題，內文就不再重複
    const content = (e.content || '').trim();
    const usedFirstLine = !e.title && firstLine(content).length <= 80;
    const rest = usedFirstLine ? restLines(content) : content;
    if (rest) body.push(rest, '');
    const sections = [
      ['遇到的問題', e.challenge],
      ['怎麼做的', e.action],
      ['結果', e.result],
      ['學到的事', e.learning],
    ];
    for (const [h, v] of sections) if (v && v.trim()) body.push(`## ${h}`, '', v.trim(), '');
    return fm.join('\n') + body.join('\n');
  }

  // repo 內的路徑
  function entryPath(e) {
    const d = new Date(e.createdAt);
    return `journal/${d.getFullYear()}/${pad(d.getMonth() + 1)}/${stamp(e.createdAt)}-${slugify(entryTitle(e), 30)}.md`;
  }
  function reviewPath(r) {
    let pathPart = '';
    try {
      pathPart = new URL(r.url).pathname;
    } catch {}
    const page = slugify(pathPart === '/' || !pathPart ? 'home' : pathPart, 30);
    return `reviews/${slugify(r.project || 'misc', 30)}/${stamp(r.createdAt)}-${page}`;
  }

  // 給 Claude 整理心得用的 prompt
  function journalToClaudePrompt(list, goal) {
    const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
    const raw = sorted.map(entryToMarkdown).join('\n\n---\n\n');
    if (!raw) return '';
    const goals = {
      resume:
        '請幫我把以下的開發紀錄整理成履歷素材：\n' +
        '1. 依專案分組，每個專案 3–5 點，用 STAR（情境、任務、行動、結果）精神寫成一句話，以強動詞開頭。\n' +
        '2. 盡量量化成果；紀錄裡沒有的數字不要編造，改用 [待補數字] 標示。\n' +
        '3. 列出技術能力關鍵字，並指出哪些紀錄值得補充細節。\n' +
        '請先用繁體中文（台灣用語），再附英文版。',
      article:
        '請幫我把以下的開發紀錄整理成一篇可以分享的文章（部落格或社群貼文）：\n' +
        '1. 下一個吸引人的標題，開頭 2–3 句說明背景。\n' +
        '2. 挑出最有價值的心得與踩坑解法，寫成讀者可以照著做的段落。\n' +
        '3. 結尾整理「我學到的事」與「接下來想做的」。語氣自然、不浮誇，用繁體中文（台灣用語）。',
    };
    return `${goals[goal] || goals.resume}\n\n---\n\n${raw}`;
  }

  function tagStats(list) {
    const m = new Map();
    for (const e of list) for (const t of e.tags || []) m.set(t, (m.get(t) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }

  function parseTags(s) {
    return [
      ...new Set(
        String(s || '')
          .split(/[,，、#\s]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      ),
    ];
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    }
  }

  globalThis.DN = {
    CATEGORIES,
    PRIORITIES,
    JOURNAL_TYPES,
    OVERALL_PROJECT,
    uid,
    pad,
    formatDate,
    formatDateTime,
    stamp,
    slugify,
    pageKey,
    detectProject,
    priorityOf,
    store,
    requestSync,
    newReview,
    nextNoteNumber,
    mergeReview,
    noteToMarkdown,
    reviewToMarkdown,
    entryTitle,
    entryToMarkdown,
    entryPath,
    reviewPath,
    journalToClaudePrompt,
    tagStats,
    parseTags,
    copyText,
  };
})();
