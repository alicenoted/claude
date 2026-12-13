// 共用：資料存取、常數、Markdown 產生。
// 以一般 script 載入（content script 與擴充頁面都能用），掛在 globalThis.DN。
(() => {
  if (globalThis.DN) return;

  const CATEGORIES = ['版面／樣式', '文案', 'Bug', '功能', '互動／UX', '效能', '其他'];
  const PRIORITIES = [
    { id: 'high', label: '高', color: '#e5484d' },
    { id: 'mid', label: '中', color: '#f76b15' },
    { id: 'low', label: '低', color: '#0090ff' },
  ];
  const JOURNAL_TYPES = ['踩坑與解法', '新技術／新工具', '成果里程碑', 'Claude 使用技巧', '設計決策', '其他'];

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  // 同一頁的標註用「網域 + 路徑」歸在一起；hash 路由（#/xxx）也算不同頁。
  function pageKey(url) {
    try {
      const u = new URL(url);
      const hashRoute = u.hash.startsWith('#/') ? u.hash.split('?')[0] : '';
      return u.origin + u.pathname + hashRoute;
    } catch {
      return url;
    }
  }

  function priorityOf(id) {
    return PRIORITIES.find((p) => p.id === id) || PRIORITIES[1];
  }

  function pad(n) {
    return String(n).padStart(2, '0');
  }
  function formatDate(ts, withTime = false) {
    const d = new Date(ts);
    const s = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return withTime ? `${s} ${pad(d.getHours())}:${pad(d.getMinutes())}` : s;
  }
  function today() {
    return formatDate(Date.now());
  }

  // ---------- 儲存 ----------
  // pages:   { [pageKey]: { url, title, updatedAt, items: [annotation] } }
  // shot:<id>: 標註截圖（dataURL）
  // journal: [entry]
  // settings: { lastProject }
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
    async getPages() {
      return this.get('pages', {});
    },
    async getPage(key) {
      const pages = await this.getPages();
      return pages[key] || null;
    },
    // updater(page) 回傳新的 page（items 為空時整頁移除）
    async updatePage(key, updater) {
      const pages = await this.getPages();
      const next = updater(pages[key] ? structuredClone(pages[key]) : null);
      if (!next || !next.items || next.items.length === 0) delete pages[key];
      else pages[key] = { ...next, updatedAt: Date.now() };
      await this.set('pages', pages);
      return pages[key] || null;
    },
    async getShot(id) {
      return this.get('shot:' + id, null);
    },
    async getJournal() {
      return this.get('journal', []);
    },
    async saveJournal(list) {
      return this.set('journal', list);
    },
    async getSettings() {
      return this.get('settings', {});
    },
    async patchSettings(patch) {
      const s = await this.getSettings();
      return this.set('settings', { ...s, ...patch });
    },
  };

  // ---------- 標註 → Markdown（貼給 Claude 用） ----------
  function annotationLines(a, n) {
    const p = priorityOf(a.priority);
    const lines = [];
    const done = a.status === 'done' ? '～已完成～ ' : '';
    lines.push(`### ${n}. ${done}[${p.label}][${a.category}] ${firstLine(a.note) || '（未填寫）'}`);
    const rest = restLines(a.note);
    if (rest) lines.push('', rest, '');
    const t = a.target || {};
    if (t.desc) lines.push(`- 元素：${t.desc}`);
    if (t.text) lines.push(`- 元素文字：「${t.text}」`);
    if (t.selector) lines.push(`- CSS selector：\`${t.selector}\``);
    if (a.anchor && a.anchor.selector && a.anchor.selector !== t.selector) {
      lines.push(`- 所在區塊：\`${a.anchor.selector}\``);
    }
    const r = a.rect;
    if (r) {
      const vw = a.viewport ? `，當時視窗 ${a.viewport.w}×${a.viewport.h}` : '';
      const shape = a.shape === 'ellipse' ? '圈選' : a.shape === 'element' ? '選取元素' : '框選';
      lines.push(`- 位置：${shape} x=${Math.round(r.x)}, y=${Math.round(r.y)}, ${Math.round(r.w)}×${Math.round(r.h)}${vw}`);
    }
    return lines.join('\n');
  }
  function firstLine(s) {
    return (s || '').trim().split('\n')[0];
  }
  function restLines(s) {
    return (s || '').trim().split('\n').slice(1).join('\n').trim();
  }

  // opts.includeDone：是否包含已完成
  function pageToMarkdown(page, opts = {}) {
    const items = page.items
      .map((a, i) => ({ a, n: i + 1 }))
      .filter(({ a }) => opts.includeDone || a.status !== 'done');
    if (items.length === 0) return '';
    const out = [];
    out.push(`## ${page.title || '(無標題)'}`);
    out.push(`網址：${page.url}`);
    out.push(`共 ${items.length} 項${opts.includeDone ? '' : '待處理'}`);
    out.push('');
    for (const { a, n } of items) {
      out.push(annotationLines(a, n));
      out.push('');
    }
    return out.join('\n');
  }

  function pagesToMarkdown(pages, opts = {}) {
    const body = pages
      .map((p) => pageToMarkdown(p, opts))
      .filter(Boolean)
      .join('\n---\n\n');
    if (!body) return '';
    const head = [
      '# 頁面修改清單',
      '',
      '以下是我在瀏覽器上標註、需要調整的地方。請依照每一項的說明修改程式碼；',
      '「元素文字」與「CSS selector」可用來在原始碼中找到對應的元件。改完請逐項回報。',
      '',
    ].join('\n');
    return head + '\n' + body;
  }

  // ---------- 開發心得 → 各種格式 ----------
  function groupBy(list, fn) {
    const m = new Map();
    for (const x of list) {
      const k = fn(x);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(x);
    }
    return m;
  }

  function sortJournal(list) {
    return [...list].sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
  }

  // 分享用文章（依專案分段，時間由舊到新）
  function journalToArticle(list) {
    if (list.length === 0) return '';
    const out = ['# 開發心得', ''];
    const byProject = groupBy(
      [...list].sort((a, b) => (a.date || '').localeCompare(b.date || '')),
      (e) => e.project || '未分類'
    );
    for (const [project, entries] of byProject) {
      out.push(`## ${project}`, '');
      for (const e of entries) {
        out.push(`### ${e.title || '(無標題)'}`);
        const meta = [e.date, e.type, ...(e.tags || []).map((t) => '#' + t)].filter(Boolean).join(' · ');
        if (meta) out.push(`*${meta}*`);
        out.push('');
        if (e.content) out.push(e.content.trim(), '');
        if (e.challenge) out.push(`**遇到的問題：** ${e.challenge.trim()}`, '');
        if (e.action) out.push(`**怎麼做的：** ${e.action.trim()}`, '');
        if (e.result) out.push(`**結果：** ${e.result.trim()}`, '');
        if (e.learning) out.push(`**學到的事：** ${e.learning.trim()}`, '');
        if (e.url) out.push(`相關連結：${e.url}`, '');
      }
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n');
  }

  // 技能統計（依標籤出現次數）
  function tagStats(list) {
    const m = new Map();
    for (const e of list) for (const t of e.tags || []) m.set(t, (m.get(t) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }

  // 履歷條列：優先用有填「做法／成果」或標了 ⭐ 的紀錄
  function journalToResume(list) {
    const picked = list.filter((e) => e.star || e.action || e.result);
    const src = picked.length ? picked : list;
    if (src.length === 0) return '';
    const out = ['# 履歷素材', ''];
    const byProject = groupBy(sortJournal(src), (e) => e.project || '未分類');
    for (const [project, entries] of byProject) {
      const dates = entries.map((e) => e.date).filter(Boolean).sort();
      const range = dates.length ? `（${dates[0].slice(0, 7)} – ${dates[dates.length - 1].slice(0, 7)}）` : '';
      const tags = tagStats(entries).map(([t]) => t);
      out.push(`## ${project}${range}`);
      if (tags.length) out.push(`技術：${tags.join('、')}`);
      out.push('');
      for (const e of entries) {
        const what = (e.action || e.content || e.title || '').trim().replace(/\s*\n\s*/g, '；');
        const result = (e.result || '').trim().replace(/\s*\n\s*/g, '；');
        let line = `- ${e.star ? '⭐ ' : ''}${what}`;
        if (result) line += `，成果：${result}`;
        out.push(line);
      }
      out.push('');
    }
    const stats = tagStats(list);
    if (stats.length) {
      out.push('## 技能出現次數', '');
      out.push(stats.map(([t, n]) => `${t}（${n}）`).join('、'), '');
    }
    return out.join('\n');
  }

  function journalToClaudePrompt(list, goal) {
    const raw = journalToArticle(list);
    if (!raw) return '';
    const goals = {
      resume:
        '請幫我把以下的開發紀錄整理成「履歷用」的條列：\n' +
        '1. 依專案分組，每個專案 3–5 點，用 STAR（情境、任務、行動、結果）精神寫成一句話。\n' +
        '2. 以強動詞開頭，盡量量化成果（時間、數量、比例）；紀錄裡沒有的數字不要編造，改用 [待補數字] 標示。\n' +
        '3. 最後列出我的技術能力關鍵字，並指出哪些紀錄值得補充細節。\n' +
        '請用繁體中文（台灣用語），另附一份英文版。',
      article:
        '請幫我把以下的開發紀錄整理成一篇可以分享的技術文章（部落格或社群貼文）：\n' +
        '1. 下一個吸引人的標題，開頭用 2–3 句說明背景。\n' +
        '2. 挑出最有價值的踩坑與解法，寫成讀者可以照著做的段落。\n' +
        '3. 結尾整理「我學到的事」。語氣自然、不浮誇，用繁體中文（台灣用語）。',
    };
    return `${goals[goal] || goals.resume}\n\n---\n\n${raw}`;
  }

  globalThis.DN = {
    CATEGORIES,
    PRIORITIES,
    JOURNAL_TYPES,
    uid,
    pageKey,
    priorityOf,
    formatDate,
    today,
    store,
    pageToMarkdown,
    pagesToMarkdown,
    journalToArticle,
    journalToResume,
    journalToClaudePrompt,
    sortJournal,
    tagStats,
  };
})();
