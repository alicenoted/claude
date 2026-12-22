// 跨裝置同步的資料格式與合併規則（伺服器和瀏覽器共用，不能 import 只在其中一邊存在的東西）。
//
// 雲端存一份 SyncDoc：每張照片、每個商品各自一筆，各有 updatedAt。
// 兩台裝置都改了同一筆時，以 updatedAt 較新的為準（逐筆合併，不是整份覆蓋），
// 所以手機改商品 A、電腦改商品 B 不會互相蓋掉。刪除用「墓碑」記下，id 不會重複使用，墓碑一律優先。

import type { Listing, Photo, PhotoRole, Product, ProductInfo } from "@/lib/types";

/** 同步用的照片資料（不含檔案本身；檔案另存一個 blob） */
export interface SyncPhoto {
  id: string;
  key: string;
  name: string;
  folder: string;
  role?: PhotoRole;
  note?: string;
  roleEdited?: boolean;
  /** 匯入時間，用來排序 */
  addedAt: number;
  updatedAt: number;
}

/** 同步用的商品資料（不含處理中、錯誤訊息這類只在當下裝置有意義的狀態） */
export interface SyncProduct {
  id: string;
  photoIds: string[];
  source: "manual" | "ai";
  info?: ProductInfo;
  /** 只存「AI 是否填過」：done 或 idle */
  infoDone: boolean;
  listing?: Listing;
  editedFields?: (keyof Listing)[];
  createdAt: number;
  updatedAt: number;
}

export interface SyncDoc {
  v: 1;
  photos: Record<string, SyncPhoto>;
  products: Record<string, SyncProduct>;
  /** 墓碑：被刪掉的照片或商品 id → 刪除時間 */
  deleted: Record<string, number>;
}

export const emptyDoc = (): SyncDoc => ({ v: 1, photos: {}, products: {}, deleted: {} });

/** 墓碑保留 120 天：之後還沒同步過的裝置才可能把刪掉的東西帶回來 */
const TOMBSTONE_TTL = 120 * 24 * 60 * 60 * 1000;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const isValidId = (id: unknown): id is string => typeof id === "string" && ID_RE.test(id);

// ---------------------------------------------------------------------------
// 本機物件 ↔ 同步資料
// ---------------------------------------------------------------------------

/** 照片的同步內容（不含 updatedAt），用來判斷「這台裝置有沒有改過」 */
export function photoView(p: Photo): Omit<SyncPhoto, "updatedAt"> {
  return {
    id: p.id,
    key: p.key,
    name: p.name,
    folder: p.folder,
    ...(p.role ? { role: p.role } : {}),
    ...(p.note ? { note: p.note } : {}),
    ...(p.roleEdited ? { roleEdited: true } : {}),
    addedAt: p.addedAt ?? 0,
  };
}

export function productView(p: Product): Omit<SyncProduct, "updatedAt"> {
  return {
    id: p.id,
    photoIds: p.photoIds,
    source: p.source,
    ...(p.info ? { info: p.info } : {}),
    infoDone: p.infoStatus === "done",
    ...(p.listing ? { listing: p.listing } : {}),
    ...(p.editedFields?.length ? { editedFields: p.editedFields } : {}),
    createdAt: p.createdAt ?? 0,
  };
}

/** 雲端的商品 → 本機商品（保留本機正在處理中的狀態） */
export function productFromSync(s: SyncProduct, local?: Product): Product {
  const running = local?.infoStatus === "running";
  return {
    id: s.id,
    photoIds: s.photoIds,
    source: s.source,
    info: s.info,
    infoStatus: running ? "running" : s.infoDone ? "done" : "idle",
    infoError: running ? undefined : local?.infoError,
    listing: s.listing,
    editedFields: s.editedFields,
    createdAt: s.createdAt,
    priceStatus: local?.priceStatus,
    priceError: local?.priceError,
  };
}

/** 照片資料套到本機照片（檔案、預覽網址沿用本機的） */
export function photoFromSync(s: SyncPhoto, local: Pick<Photo, "file" | "previewUrl">): Photo {
  return {
    id: s.id,
    key: s.key,
    name: s.name,
    folder: s.folder,
    role: s.role,
    note: s.note,
    roleEdited: s.roleEdited,
    addedAt: s.addedAt,
    file: local.file,
    previewUrl: local.previewUrl,
  };
}

/** 物件的指紋：key 排序後的 JSON，再算成短雜湊 */
export function fingerprint(value: unknown): string {
  const json = stableJson(value);
  // FNV-1a 32-bit ×2（不同種子）就夠用來比對「有沒有改過」
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ json.length;
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + json.length.toString(36);
}

export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v
  );
}

// ---------------------------------------------------------------------------
// 合併
// ---------------------------------------------------------------------------

function newer<T extends { updatedAt: number }>(a: T | undefined, b: T | undefined): T | undefined {
  if (!a) return b;
  if (!b) return a;
  return b.updatedAt > a.updatedAt ? b : a;
}

/**
 * 合併兩份資料（順序無關，a 通常是雲端、b 是裝置送上來的）。
 * 結果保證：墓碑的東西都不在；每張照片最多在一個商品裡；沒有照片的商品不留。
 */
export function mergeDocs(a: SyncDoc, b: SyncDoc, now = Date.now()): SyncDoc {
  const deleted: Record<string, number> = {};
  for (const src of [a.deleted, b.deleted]) {
    for (const [id, t] of Object.entries(src ?? {})) {
      if (!isValidId(id) || typeof t !== "number") continue;
      if (now - t > TOMBSTONE_TTL) continue;
      deleted[id] = Math.max(deleted[id] ?? 0, t);
    }
  }

  const photos: Record<string, SyncPhoto> = {};
  for (const id of new Set([...Object.keys(a.photos ?? {}), ...Object.keys(b.photos ?? {})])) {
    if (!isValidId(id) || id in deleted) continue;
    const p = newer(a.photos?.[id], b.photos?.[id]);
    if (p) photos[id] = p;
  }

  let products: Record<string, SyncProduct> = {};
  for (const id of new Set([...Object.keys(a.products ?? {}), ...Object.keys(b.products ?? {})])) {
    if (!isValidId(id) || id in deleted) continue;
    const p = newer(a.products?.[id], b.products?.[id]);
    if (p) products[id] = { ...p, photoIds: (p.photoIds ?? []).filter((x) => !(x in deleted)) };
  }

  // 同一張照片被兩台裝置分到不同商品：留在最近改過的那個商品
  const owner = new Map<string, SyncProduct>();
  for (const p of Object.values(products)) {
    for (const x of p.photoIds) {
      const cur = owner.get(x);
      if (!cur || p.updatedAt > cur.updatedAt || (p.updatedAt === cur.updatedAt && p.id > cur.id)) {
        owner.set(x, p);
      }
    }
  }
  const cleaned: Record<string, SyncProduct> = {};
  for (const p of Object.values(products)) {
    const photoIds = p.photoIds.filter((x, i, arr) => owner.get(x) === p && arr.indexOf(x) === i);
    if (photoIds.length === 0) {
      // 照片都被移走的商品：直接當作刪除
      deleted[p.id] = Math.max(deleted[p.id] ?? 0, p.updatedAt);
      continue;
    }
    cleaned[p.id] = photoIds.length === p.photoIds.length ? p : { ...p, photoIds };
  }
  products = cleaned;

  return { v: 1, photos, products, deleted };
}

/** 檢查／清理外部送進來的資料（伺服器收到的 JSON） */
export function sanitizeDoc(raw: unknown): SyncDoc {
  const d = (raw && typeof raw === "object" ? raw : {}) as Partial<SyncDoc>;
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const photos: Record<string, SyncPhoto> = {};
  for (const [id, p] of Object.entries(obj(d.photos))) {
    const x = p as SyncPhoto;
    if (!isValidId(id) || !x || x.id !== id || typeof x.updatedAt !== "number") continue;
    photos[id] = x;
  }
  const products: Record<string, SyncProduct> = {};
  for (const [id, p] of Object.entries(obj(d.products))) {
    const x = p as SyncProduct;
    if (!isValidId(id) || !x || x.id !== id || typeof x.updatedAt !== "number" || !Array.isArray(x.photoIds)) continue;
    products[id] = { ...x, photoIds: x.photoIds.filter(isValidId) };
  }
  const deleted: Record<string, number> = {};
  for (const [id, t] of Object.entries(obj(d.deleted))) {
    if (isValidId(id) && typeof t === "number") deleted[id] = t;
  }
  return { v: 1, photos, products, deleted };
}
