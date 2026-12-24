"use client";

// 跨裝置同步（照片頁）。
//
// 每次同步：
//   1. 上傳這台裝置還沒上傳過的照片（一張只傳一次）
//   2. 比對每筆照片／商品的指紋，找出這台裝置改過的、刪掉的
//   3. 有改動 → 送到雲端逐筆合併（POST）；沒改動 → 只讀雲端（GET，不耗寫入額度）
//   4. 把合併結果套回畫面（同步期間又被你改過的那筆先保留，下次再送）
//   5. 下載其他裝置新增的照片
//
// 什麼時候同步：打開頁面、改動後 6 秒、切回這個分頁（最多每分鐘一次）、每 5 分鐘、按「立即同步」。

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import {
  clearSyncState,
  deletePhotoFile,
  loadSyncState,
  photoUploadBlob,
  putImageBlob,
  saveSyncState,
  type SyncState,
} from "@/lib/photo-store";
import {
  fingerprint,
  photoFromSync,
  photoView,
  productFromSync,
  productView,
  type SyncDoc,
  type SyncPhoto,
} from "@/lib/sync-doc";
import type { Photo, Product } from "@/lib/types";

export const SYNC_KEY_STORAGE = "photo-demo:syncKey";

const PUSH_DELAY = 6_000;
const PULL_MIN_GAP = 60_000;
const PULL_INTERVAL = 5 * 60_000;

export type SyncPhase = "off" | "idle" | "syncing" | "error";

export interface SyncStatus {
  phase: SyncPhase;
  /** 進度或錯誤訊息 */
  message?: string;
  lastSyncAt?: number;
  /** 還在等其他裝置上傳的照片數 */
  waiting?: number;
}

class SyncHttpError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export function syncKeyEnabled(): boolean {
  try {
    return !!window.localStorage.getItem(SYNC_KEY_STORAGE);
  } catch {
    return false;
  }
}

const byAddedAt = (a: Photo, b: Photo) =>
  (a.addedAt ?? 0) - (b.addedAt ?? 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
const byCreatedAt = (a: Product, b: Product) =>
  (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id);

export function useSync({
  restored,
  photos,
  products,
  photosRef,
  productsRef,
  setPhotos,
  setProducts,
}: {
  restored: boolean;
  photos: Photo[];
  products: Product[];
  photosRef: MutableRefObject<Photo[]>;
  productsRef: MutableRefObject<Product[]>;
  setPhotos: (p: Photo[]) => void;
  setProducts: (p: Product[]) => void;
}) {
  const [key, setKey] = useState<string | null>(null);
  const [status, setStatus] = useState<SyncStatus>({ phase: "off" });
  const keyRef = useRef<string | null>(null);
  const stateRef = useRef<SyncState | null>(null);
  const runningRef = useRef(false);
  const againRef = useRef(false);
  const lastPullRef = useRef(0);

  useEffect(() => {
    const k = window.localStorage.getItem(SYNC_KEY_STORAGE);
    keyRef.current = k;
    setKey(k);
    if (k) setStatus({ phase: "idle" });
  }, []);

  // ---------- 呼叫 API ----------

  const api = useCallback(async <T,>(url: string, init: RequestInit = {}, k = keyRef.current): Promise<T> => {
    const res = await fetch(url, {
      ...init,
      headers: { ...(init.headers ?? {}), "x-sync-key": encodeURIComponent(k ?? "") },
      cache: "no-store",
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      throw new SyncHttpError(body.error ?? `HTTP ${res.status}`, res.status, body.code);
    }
    return (await res.json()) as T;
  }, []);

  const getState = useCallback(async () => {
    if (!stateRef.current) stateRef.current = await loadSyncState();
    return stateRef.current;
  }, []);

  // ---------- 這台裝置的資料 → SyncDoc ----------

  /** sent：送出時每筆的指紋，套回結果時用來判斷「同步期間有沒有又被改過」 */
  const buildDoc = useCallback((st: SyncState) => {
    const now = Date.now();
    const doc: SyncDoc = { v: 1, photos: {}, products: {}, deleted: {} };
    const sent = new Map<string, string>();
    let dirty = false;
    for (const p of photosRef.current) {
      const view = photoView(p);
      const h = fingerprint(view);
      const prev = st.rev[p.id];
      const u = prev && prev[0] === h ? prev[1] : now;
      if (u === now) dirty = true;
      doc.photos[p.id] = { ...view, updatedAt: u };
      sent.set(p.id, h);
    }
    for (const p of productsRef.current) {
      const view = productView(p);
      const h = fingerprint(view);
      const prev = st.rev[p.id];
      const u = prev && prev[0] === h ? prev[1] : now;
      if (u === now) dirty = true;
      doc.products[p.id] = { ...view, updatedAt: u };
      sent.set(p.id, h);
    }
    // 上次同步時還在、現在不見了 → 這台裝置刪掉的
    for (const id of Object.keys(st.rev)) {
      if (!sent.has(id)) {
        doc.deleted[id] = now;
        dirty = true;
      }
    }
    return { doc, sent, dirty };
  }, [photosRef, productsRef]);

  // ---------- 合併結果套回畫面 ----------

  const apply = useCallback(
    (merged: SyncDoc, sent: Map<string, string> | null, st: SyncState) => {
      // 照片
      const removed: Photo[] = [];
      let photosChanged = false;
      const nextPhotos: Photo[] = [];
      for (const p of photosRef.current) {
        if (p.id in merged.deleted) {
          removed.push(p);
          delete st.rev[p.id];
          photosChanged = true;
          continue;
        }
        const m = merged.photos[p.id];
        const cur = fingerprint(photoView(p));
        // sent 為 null（只讀）時：以上次同步的指紋判斷這台有沒有改過
        const untouched = sent ? sent.get(p.id) === cur : st.rev[p.id]?.[0] === cur;
        if (m && untouched) {
          const np = photoFromSync(m, p);
          const h = fingerprint(photoView(np));
          st.rev[p.id] = [h, m.updatedAt];
          if (h !== cur) photosChanged = true;
          nextPhotos.push(h !== cur ? np : p);
        } else {
          nextPhotos.push(p);
        }
      }

      // 商品
      let productsChanged = false;
      const nextProducts: Product[] = [];
      const localIds = new Set<string>();
      for (const p of productsRef.current) {
        localIds.add(p.id);
        if (p.id in merged.deleted) {
          delete st.rev[p.id];
          productsChanged = true;
          continue;
        }
        const m = merged.products[p.id];
        const cur = fingerprint(productView(p));
        const untouched = sent ? sent.get(p.id) === cur : st.rev[p.id]?.[0] === cur;
        if (m && untouched) {
          const np = productFromSync(m, p);
          const h = fingerprint(productView(np));
          st.rev[p.id] = [h, m.updatedAt];
          if (h !== cur) productsChanged = true;
          nextProducts.push(h !== cur ? np : p);
        } else {
          nextProducts.push(p);
        }
      }
      for (const m of Object.values(merged.products)) {
        if (localIds.has(m.id) || st.rev[m.id]) continue;
        const np = productFromSync(m);
        st.rev[m.id] = [fingerprint(productView(np)), m.updatedAt];
        nextProducts.push(np);
        productsChanged = true;
      }
      for (const id of Object.keys(merged.deleted)) delete st.rev[id];

      if (photosChanged) {
        const sorted = nextPhotos.sort(byAddedAt);
        photosRef.current = sorted;
        setPhotos(sorted);
      }
      if (productsChanged) {
        const sorted = nextProducts.sort(byCreatedAt);
        productsRef.current = sorted;
        setProducts(sorted);
      }
      for (const p of removed) {
        URL.revokeObjectURL(p.previewUrl);
        deletePhotoFile(p.id).catch(() => {});
      }
      st.uploaded = st.uploaded.filter((id) => !(id in merged.deleted));
    },
    [photosRef, productsRef, setPhotos, setProducts]
  );

  // ---------- 下載其他裝置的照片 ----------

  const downloadMissing = useCallback(
    async (merged: SyncDoc, st: SyncState): Promise<number> => {
      const have = new Set(photosRef.current.map((p) => p.id));
      // 雲端有、這台沒有：其他裝置新增的（st.rev 有紀錄的是這台剛刪掉、還沒送出的，不要再下載回來）
      const missing: SyncPhoto[] = Object.values(merged.photos).filter(
        (m) => !have.has(m.id) && !st.rev[m.id]
      );
      let waiting = 0;
      for (let i = 0; i < missing.length; i++) {
        const m = missing[i];
        setStatus((s) => ({ ...s, phase: "syncing", message: `下載照片 ${i + 1}/${missing.length}` }));
        const res = await fetch(`/api/sync/photo?id=${encodeURIComponent(m.id)}`, {
          headers: { "x-sync-key": encodeURIComponent(keyRef.current ?? "") },
        });
        if (res.status === 404) {
          // 另一台裝置還沒上傳完，下次再下載
          waiting++;
          continue;
        }
        if (!res.ok) throw new SyncHttpError(`下載照片失敗（HTTP ${res.status}）`, res.status);
        const blob = await res.blob();
        await putImageBlob(m.id, blob);
        // 下載期間被刪掉了就不加
        if (photosRef.current.some((p) => p.id === m.id)) continue;
        const file = new File([blob], m.name, { type: blob.type || "image/jpeg" });
        const photo = photoFromSync(m, { file, previewUrl: URL.createObjectURL(file) });
        const next = [...photosRef.current, photo].sort(byAddedAt);
        photosRef.current = next;
        setPhotos(next);
        st.rev[m.id] = [fingerprint(photoView(photo)), m.updatedAt];
        if (!st.uploaded.includes(m.id)) st.uploaded.push(m.id);
      }
      return waiting;
    },
    [photosRef, setPhotos]
  );

  // ---------- 同步一次 ----------

  const runSync = useCallback(
    async (force = false) => {
      if (!keyRef.current) return;
      if (runningRef.current) {
        againRef.current = true;
        return;
      }
      runningRef.current = true;
      setStatus((s) => ({ ...s, phase: "syncing", message: "同步中…" }));
      try {
        const st = await getState();

        // 1. 上傳照片
        const uploaded = new Set(st.uploaded);
        const toUpload = photosRef.current.filter((p) => !uploaded.has(p.id));
        for (let i = 0; i < toUpload.length; i++) {
          const p = toUpload[i];
          setStatus((s) => ({ ...s, message: `上傳照片 ${i + 1}/${toUpload.length}` }));
          const blob = await photoUploadBlob(p);
          await api(`/api/sync/photo?id=${encodeURIComponent(p.id)}`, {
            method: "PUT",
            headers: { "Content-Type": "image/jpeg" },
            body: blob,
          });
          st.uploaded.push(p.id);
          if (i % 5 === 4) await saveSyncState(st);
        }

        // 2–3. 有改動才寫，沒改動只讀
        const { doc, sent, dirty } = buildDoc(st);
        setStatus((s) => ({ ...s, message: "同步資料…" }));
        const res = dirty || force
          ? await api<{ doc: SyncDoc }>("/api/sync/state", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(doc),
            })
          : await api<{ doc: SyncDoc }>("/api/sync/state");
        lastPullRef.current = Date.now();

        // 4. 套回畫面（只讀時沒有 sent：用上次同步的指紋判斷）
        apply(res.doc, dirty || force ? sent : null, st);

        // 5. 下載其他裝置的照片
        const waiting = await downloadMissing(res.doc, st);

        st.lastSyncAt = Date.now();
        await saveSyncState(st);
        setStatus({ phase: "idle", lastSyncAt: st.lastSyncAt, waiting });
      } catch (e) {
        await saveSyncState(stateRef.current ?? { rev: {}, uploaded: [] }).catch(() => {});
        if (e instanceof SyncHttpError && e.code === "BAD_KEY") {
          // 伺服器的密語換了：請使用者重新輸入
          window.localStorage.removeItem(SYNC_KEY_STORAGE);
          keyRef.current = null;
          setKey(null);
          setStatus({ phase: "off", message: "同步密語已變更，請重新輸入" });
        } else {
          setStatus((s) => ({
            ...s,
            phase: "error",
            message: e instanceof Error ? e.message : String(e),
          }));
        }
      } finally {
        runningRef.current = false;
        if (againRef.current) {
          againRef.current = false;
          setTimeout(() => runSync(), 500);
        }
      }
    },
    [api, apply, buildDoc, downloadMissing, getState, photosRef]
  );

  // ---------- 何時同步 ----------

  // 打開頁面（還原完成後）
  useEffect(() => {
    if (restored && key) runSync();
  }, [restored, key, runSync]);

  // 改動後稍等再送（沒有實際改動就不連線）
  useEffect(() => {
    if (!restored || !key) return;
    const t = setTimeout(async () => {
      const st = await getState();
      const uploaded = new Set(st.uploaded);
      const needUpload = photosRef.current.some((p) => !uploaded.has(p.id));
      if (needUpload || buildDoc(st).dirty) runSync();
    }, PUSH_DELAY);
    return () => clearTimeout(t);
  }, [photos, products, restored, key, buildDoc, getState, photosRef, runSync]);

  // 切回分頁、每 5 分鐘：拉其他裝置的變更
  useEffect(() => {
    if (!restored || !key) return;
    const pull = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastPullRef.current < PULL_MIN_GAP) return;
      runSync();
    };
    document.addEventListener("visibilitychange", pull);
    window.addEventListener("focus", pull);
    const timer = setInterval(pull, PULL_INTERVAL);
    return () => {
      document.removeEventListener("visibilitychange", pull);
      window.removeEventListener("focus", pull);
      clearInterval(timer);
    };
  }, [restored, key, runSync]);

  // ---------- 開啟／關閉 ----------

  /** 開啟同步：先用密語試讀一次，成功才記住 */
  const enable = useCallback(
    async (pass: string): Promise<string | null> => {
      const k = pass.trim();
      if (!k) return "請輸入密語";
      try {
        await api("/api/sync/state", {}, k);
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
      window.localStorage.setItem(SYNC_KEY_STORAGE, k);
      keyRef.current = k;
      setKey(k);
      setStatus({ phase: "idle" });
      return null;
    },
    [api]
  );

  /** 關閉同步：這台裝置的資料留著，雲端的也留著；之後再開啟會重新合併 */
  const disable = useCallback(async () => {
    window.localStorage.removeItem(SYNC_KEY_STORAGE);
    keyRef.current = null;
    setKey(null);
    stateRef.current = { rev: {}, uploaded: [] };
    await clearSyncState().catch(() => {});
    setStatus({ phase: "off" });
  }, []);

  return {
    enabled: !!key,
    status,
    syncNow: () => runSync(true),
    enable,
    disable,
  };
}
