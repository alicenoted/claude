// 跨裝置同步的伺服器端：密語檢查、雲端儲存。
//
// 正式環境用 Vercel Blob（私人存取，網址外流也打不開）：
//   photo-sync/state.json          同步資料（SyncDoc）
//   photo-sync/photos/<id>.jpg     照片（縮到最長邊 1600px）
// 本機開發沒有 Blob 金鑰時，可設 SYNC_DEV_DIR 改存到一個資料夾（只在非 production 有效）。
//
// Vercel Blob 免費方案每月約 2,000 次寫入（put），所以：資料沒變就不寫；照片只上傳一次。

import { createHash, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { BlobNotFoundError, BlobPreconditionFailedError, del, get, put } from "@vercel/blob";
import { emptyDoc, sanitizeDoc, type SyncDoc } from "@/lib/sync-doc";

const PREFIX = "photo-sync";
const STATE_PATH = `${PREFIX}/state.json`;
const photoPath = (id: string) => `${PREFIX}/photos/${id}.jpg`;

export class SyncConfigError extends Error {}
export class SyncAuthError extends Error {}
export class SyncConflictError extends Error {}

// ---------------------------------------------------------------------------
// 密語
// ---------------------------------------------------------------------------

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** 檢查 x-sync-key；沒設定 SYNC_PASSPHRASE 或沒有儲存空間時丟 SyncConfigError */
export function checkAuth(request: Request): void {
  const pass = process.env.SYNC_PASSPHRASE;
  // 沒設、或還是 .env.example 的範例字串，都當作沒設定
  if (!pass || pass.startsWith("請改成") || !storage()) throw new SyncConfigError("SYNC_NOT_CONFIGURED");
  const given = decodeURIComponent(request.headers.get("x-sync-key") ?? "");
  if (!given || !timingSafeEqual(digest(given), digest(pass))) {
    throw new SyncAuthError("密語不正確");
  }
}

/** 統一的錯誤回應 */
export function syncError(error: unknown): Response {
  if (error instanceof SyncConfigError) {
    return Response.json(
      { error: "伺服器還沒設定同步：需要 Vercel Blob（BLOB_READ_WRITE_TOKEN）和 SYNC_PASSPHRASE", code: "NOT_CONFIGURED" },
      { status: 503 }
    );
  }
  if (error instanceof SyncAuthError) {
    return Response.json({ error: error.message, code: "BAD_KEY" }, { status: 401 });
  }
  const message = error instanceof Error ? error.message : "Unknown error";
  return Response.json({ error: `同步失敗：${message}` }, { status: 502 });
}

// ---------------------------------------------------------------------------
// 儲存空間
// ---------------------------------------------------------------------------

interface Storage {
  /** 讀同步資料；etag 用來避免兩台裝置同時寫入時互相覆蓋 */
  readState(): Promise<{ doc: SyncDoc; etag: string | null }>;
  /** etag 不符（期間被別台裝置寫過）丟 SyncConflictError */
  writeState(doc: SyncDoc, etag: string | null): Promise<void>;
  writePhoto(id: string, data: ArrayBuffer): Promise<void>;
  readPhoto(id: string): Promise<ReadableStream<Uint8Array> | null>;
  deletePhotos(ids: string[]): Promise<void>;
}

const blobStorage: Storage = {
  async readState() {
    const res = await get(STATE_PATH, { access: "private", useCache: false });
    if (!res || res.statusCode !== 200) return { doc: emptyDoc(), etag: null };
    const text = await new Response(res.stream).text();
    return { doc: sanitizeDoc(JSON.parse(text)), etag: res.blob.etag };
  },
  async writeState(doc, etag) {
    try {
      await put(STATE_PATH, JSON.stringify(doc), {
        access: "private",
        contentType: "application/json",
        addRandomSuffix: false,
        cacheControlMaxAge: 60,
        // 第一次寫入：檔案不能已經存在；之後：只有 etag 還是讀到的那個才寫
        ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }),
      });
    } catch (e) {
      if (e instanceof BlobPreconditionFailedError) throw new SyncConflictError("conflict");
      if (!etag && e instanceof Error && /exist/i.test(e.message)) throw new SyncConflictError("conflict");
      throw e;
    }
  },
  async writePhoto(id, data) {
    await put(photoPath(id), data, {
      access: "private",
      contentType: "image/jpeg",
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 60 * 60 * 24 * 365,
    });
  },
  async readPhoto(id) {
    try {
      const res = await get(photoPath(id), { access: "private" });
      return res && res.statusCode === 200 ? res.stream : null;
    } catch (e) {
      if (e instanceof BlobNotFoundError) return null;
      throw e;
    }
  },
  async deletePhotos(ids) {
    if (ids.length > 0) await del(ids.map(photoPath));
  },
};

/** 本機測試用：存到資料夾，etag 用內容雜湊 */
function fsStorage(dir: string): Storage {
  const file = (p: string) => path.join(dir, p);
  const tag = (s: string) => createHash("md5").update(s).digest("hex");
  return {
    async readState() {
      try {
        const text = await readFile(file(STATE_PATH), "utf8");
        return { doc: sanitizeDoc(JSON.parse(text)), etag: tag(text) };
      } catch {
        return { doc: emptyDoc(), etag: null };
      }
    },
    async writeState(doc, etag) {
      const current = await readFile(file(STATE_PATH), "utf8").catch(() => null);
      if ((current === null ? null : tag(current)) !== etag) throw new SyncConflictError("conflict");
      await mkdir(path.dirname(file(STATE_PATH)), { recursive: true });
      await writeFile(file(STATE_PATH), JSON.stringify(doc));
    },
    async writePhoto(id, data) {
      await mkdir(path.dirname(file(photoPath(id))), { recursive: true });
      await writeFile(file(photoPath(id)), Buffer.from(data));
    },
    async readPhoto(id) {
      try {
        const buf = await readFile(file(photoPath(id)));
        return new Response(buf).body;
      } catch {
        return null;
      }
    },
    async deletePhotos(ids) {
      await Promise.all(ids.map((id) => rm(file(photoPath(id)), { force: true })));
    },
  };
}

export function storage(): Storage | null {
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) return blobStorage;
  const dev = process.env.SYNC_DEV_DIR;
  if (dev && process.env.VERCEL !== "1") return fsStorage(dev);
  return null;
}
