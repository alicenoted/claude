// 同步引擎（在 service worker 中執行）。
// 把「有改過」的心得、頁面檢查、待刪除檔案合成一個 commit 推到 GitHub；失敗就留著，之後自動重試。
(() => {
  const { store } = DN;
  let running = false;
  let again = false;

  async function setState(patch) {
    const cur = await store.get('syncState', {});
    await store.set('syncState', { ...cur, ...patch });
  }

  function stripLocal(review) {
    const { dirty, rev, snapshotDirty, snapshotRev, syncedPath, annotatedKey, ...rest } = review;
    return rest;
  }

  function annotatedKeyOf(review) {
    if (!review.snapshot) return '';
    return review.notes.map((n) => `${n.id}:${n.n}:${n.status}:${n.priority}`).join('|') + '@' + review.snapshot.takenAt;
  }

  async function dataUrlToBase64(dataUrl) {
    return dataUrl.slice(dataUrl.indexOf(',') + 1);
  }

  async function blobToBase64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  // 在長截圖上畫出每則 note 的框與編號（給 Claude Code 看圖用）
  async function annotatedJpeg(review, shotDataUrl) {
    const blob = await (await fetch(shotDataUrl)).blob();
    const bmp = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const snap = review.snapshot;
    const scale = bmp.width / (snap.docW || bmp.width);
    for (const note of review.notes) {
      const r = (snap.noteRects || {})[note.id];
      if (!r) continue;
      const color = note.status === 'done' ? '#8b8d98' : DN.priorityOf(note.priority).color;
      const x = r.x * scale, y = r.y * scale, w = r.w * scale, h = r.h * scale;
      ctx.lineWidth = 3;
      ctx.strokeStyle = color;
      ctx.setLineDash(note.status === 'done' ? [8, 6] : []);
      ctx.beginPath();
      if (note.shape === 'ellipse') ctx.ellipse(x + w / 2, y + h / 2, Math.max(w / 2, 1), Math.max(h / 2, 1), 0, 0, Math.PI * 2);
      else ctx.rect(x, y, w, h);
      ctx.stroke();
      ctx.setLineDash([]);
      const label = String(note.n);
      ctx.font = 'bold 15px sans-serif';
      const bw = Math.max(24, ctx.measureText(label).width + 12);
      const bx = Math.max(0, x - 10), by = Math.max(0, y - 12);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 24, 12);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + bw / 2, by + 12.5);
    }
    return blobToBase64(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }));
  }

  async function buildReviewFiles(gh, review, path) {
    const files = [];
    let merged = review;
    // 先把 repo 上的留言（例如在獨立快照檔回覆的）合併進來，避免覆蓋掉
    if (review.syncedPath) {
      const remoteText = await gh.readText(path + '/review.json');
      if (remoteText) {
        try {
          merged = DN.mergeReview(review, JSON.parse(remoteText).review).merged;
        } catch {}
      }
    }
    const clean = stripLocal(merged);
    files.push({ path: path + '/review.json', text: JSON.stringify({ version: 1, review: clean }, null, 2) + '\n' });
    files.push({ path: path + '/notes.md', text: DN.reviewToMarkdown({ ...merged, syncedPath: path }) });

    const shot = merged.snapshot ? await store.get('snapshot:' + review.id, null) : null;
    if (merged.snapshot && review.snapshotDirty) {
      const dom = await store.get('snapdom:' + review.id, '');
      const settings = await store.getSettings();
      const html = await DNStandalone.build({
        review: { ...clean, syncedPath: path },
        dom,
        shot,
        repo: { owner: settings.github.owner, repo: settings.github.repo, branch: settings.github.branch, path },
      });
      files.push({ path: path + '/snapshot.html', text: html });
      if (shot) files.push({ path: path + '/screenshot.jpg', base64: await dataUrlToBase64(shot) });
    }
    const key = annotatedKeyOf(merged);
    if (shot && key && (review.snapshotDirty || review.annotatedKey !== key)) {
      try {
        files.push({ path: path + '/screenshot-annotated.jpg', base64: await annotatedJpeg(merged, shot) });
      } catch (e) {
        console.warn('標號截圖失敗', e);
      }
    }
    return { files, merged, key };
  }

  async function runSync() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      const settings = await store.getSettings();
      const g = settings.github;
      if (!g.owner || !g.repo || !g.token) {
        await setState({ configured: false, lastError: null });
        return;
      }
      const gh = GH.client(g);

      const journal = await store.getJournal();
      const dirtyEntries = journal.filter((e) => e.dirty);
      const reviews = await store.getReviews();
      const dirtyReviews = Object.values(reviews).filter((r) => r.dirty || r.snapshotDirty);
      const deletes = await store.get('pendingDeletes', []);
      if (!dirtyEntries.length && !dirtyReviews.length && !deletes.length) {
        await setState({ configured: true, lastError: null, pending: 0 });
        return;
      }
      await setState({ configured: true, running: true });

      const files = [];
      const entryDone = [];
      for (const e of dirtyEntries) {
        const path = DN.entryPath(e);
        if (e.syncedPath && e.syncedPath !== path) files.push({ path: e.syncedPath, delete: true });
        files.push({ path, text: DN.entryToMarkdown(e) });
        entryDone.push({ id: e.id, rev: e.rev, path });
      }
      const reviewDone = [];
      for (const r of dirtyReviews) {
        const path = r.syncedPath || DN.reviewPath(r);
        const built = await buildReviewFiles(gh, r, path);
        files.push(...built.files);
        reviewDone.push({ id: r.id, rev: r.rev, snapshotRev: r.snapshotRev, path, merged: built.merged, key: built.key });
      }
      for (const p of deletes) files.push({ path: p, delete: true });

      const parts = [];
      if (entryDone.length) parts.push(`心得 ${entryDone.length} 則`);
      if (reviewDone.length) parts.push(`頁面檢查 ${reviewDone.length} 個`);
      if (deletes.length) parts.push(`刪除 ${deletes.length} 項`);
      await gh.commitFiles(files, `開發筆記同步：${parts.join('、')}`);

      // 寫回本機狀態（同步期間若又有修改，保留 dirty 等下一輪）
      const curJournal = await store.getJournal();
      for (const d of entryDone) {
        const e = curJournal.find((x) => x.id === d.id);
        if (!e) continue;
        e.syncedPath = d.path;
        if (e.rev === d.rev) e.dirty = false;
      }
      await store.set('journal', curJournal);

      for (const d of reviewDone) {
        await store.updateReview(
          d.id,
          (cur) => {
            if (!cur) return null;
            const next = DN.mergeReview(cur, d.merged).merged;
            next.syncedPath = d.path;
            next.annotatedKey = d.key;
            if (cur.rev === d.rev) next.dirty = false;
            if (cur.snapshotRev === d.snapshotRev) next.snapshotDirty = false;
            return next;
          },
          { markDirty: false }
        );
      }
      const leftDeletes = (await store.get('pendingDeletes', [])).filter((p) => !deletes.includes(p));
      await store.set('pendingDeletes', leftDeletes);
      await setState({ running: false, lastSyncAt: Date.now(), lastError: null });
    } catch (e) {
      console.warn('同步失敗', e);
      await setState({ running: false, lastError: e.message || String(e), lastErrorAt: Date.now() });
    } finally {
      running = false;
      if (again) {
        again = false;
        runSync();
      }
    }
  }

  // 從 repo 拉回某次頁面檢查的最新留言（例如在獨立快照檔回覆的）
  async function pullReview(id) {
    const settings = await store.getSettings();
    const r = await store.getReview(id);
    if (!r || !r.syncedPath || !settings.github.token) return { ok: false };
    const gh = GH.client(settings.github);
    const text = await gh.readText(r.syncedPath + '/review.json');
    if (!text) return { ok: false };
    const { merged, changed } = DN.mergeReview(r, JSON.parse(text).review);
    if (changed) await store.updateReview(id, () => merged, { markDirty: false });
    return { ok: true, changed };
  }

  globalThis.DNSync = { runSync, pullReview };
})();
