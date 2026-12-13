// 照片整理進度的自動保存（IndexedDB，存在這台裝置的瀏覽器裡）。
//
// - images：每張照片縮到最長邊 1600px 的 JPEG（約 200–400 KB），重新整理後仍可再分組 / 辨識
// - meta：照片清單順序、照片角色與說明、商品分組、上架資料、勾選狀態
//
// localStorage 只有約 5 MB，放不下照片，所以用 IndexedDB。

import { resizeToBlob } from "@/lib/compress";
import { normalizeListing } from "@/lib/listing";
import type { Photo, Product } from "@/lib/types";

const DB_NAME = "photo-workspace";
const DB_VERSION = 1;
const IMAGES = "images";
const META = "meta";
const META_KEY = "state";

const STORE_DIM = 1600;
const STORE_QUALITY = 0.85;

interface StoredImage {
  id: string;
  blob: Blob;
}

interface StoredPhoto {
  id: string;
  key: string;
  name: string;
  folder: string;
  role?: Photo["role"];
  note?: string;
  roleEdited?: boolean;
}

interface StoredMeta {
  photos: StoredPhoto[];
  products: Product[];
  checkedProducts: string[];
}

export interface Workspace {
  photos: Photo[];
  products: Product[];
  checkedProducts: Set<string>;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IMAGES)) db.createObjectStore(IMAGES, { keyPath: "id" });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** 讀回上次保存的進度；沒有或讀取失敗時回傳空的工作區 */
export async function loadWorkspace(): Promise<Workspace> {
  const empty: Workspace = { photos: [], products: [], checkedProducts: new Set() };
  try {
    const db = await openDb();
    const tx = db.transaction([IMAGES, META], "readonly");
    const meta = (await request(tx.objectStore(META).get(META_KEY))) as StoredMeta | undefined;
    if (!meta) return empty;
    const images = (await request(tx.objectStore(IMAGES).getAll())) as StoredImage[];
    const blobs = new Map(images.map((img) => [img.id, img.blob]));

    // 照片檔還沒寫完就關掉頁面的，那張就略過
    const photos: Photo[] = [];
    for (const p of meta.photos) {
      const blob = blobs.get(p.id);
      if (!blob) continue;
      const file = new File([blob], p.name, { type: blob.type || "image/jpeg" });
      photos.push({ ...p, file, previewUrl: URL.createObjectURL(file) });
    }
    const present = new Set(photos.map((p) => p.id));
    const products = meta.products
      .map((prod) => {
        const photoIds = prod.photoIds.filter((id) => present.has(id));
        const changed = photoIds.length !== prod.photoIds.length;
        return {
          ...prod,
          listing: normalizeListing(prod.listing),
          // 中斷的自動查價不用接著做
          ...(prod.priceStatus === "running" ? { priceStatus: undefined } : {}),
          photoIds,
          // 中斷的辨識改回待辨識；照片少了的商品也要重新辨識
          ...(prod.infoStatus === "running" || changed
            ? { infoStatus: "idle" as const, info: changed ? undefined : prod.info, infoError: undefined }
            : {}),
        };
      })
      .filter((prod) => prod.photoIds.length > 0);
    const productIds = new Set(products.map((p) => p.id));
    return {
      photos,
      products,
      checkedProducts: new Set(meta.checkedProducts.filter((id) => productIds.has(id))),
    };
  } catch {
    return empty;
  }
}

/** 保存清單與商品分組（不含照片檔） */
export async function saveMeta(ws: Workspace): Promise<void> {
  const meta: StoredMeta = {
    photos: ws.photos.map(({ id, key, name, folder, role, note, roleEdited }) => ({
      id,
      key,
      name,
      folder,
      role,
      note,
      roleEdited,
    })),
    products: ws.products,
    checkedProducts: [...ws.checkedProducts],
  };
  const db = await openDb();
  const tx = db.transaction(META, "readwrite");
  tx.objectStore(META).put(meta, META_KEY);
  await done(tx);
}

/** 背景保存新匯入的照片檔（縮小後）。一張失敗不影響其他張。 */
export async function savePhotoFiles(photos: Photo[]): Promise<void> {
  const db = await openDb();
  for (const photo of photos) {
    try {
      const blob = await resizeToBlob(photo.file, { maxDimension: STORE_DIM, quality: STORE_QUALITY });
      const tx = db.transaction(IMAGES, "readwrite");
      tx.objectStore(IMAGES).put({ id: photo.id, blob } satisfies StoredImage);
      await done(tx);
    } catch {
      // 例如空間不足：這張就不保存，頁面照常可用
    }
  }
}

export async function deletePhotoFile(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(IMAGES, "readwrite");
  tx.objectStore(IMAGES).delete(id);
  await done(tx);
}

export async function clearWorkspace(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([IMAGES, META], "readwrite");
  tx.objectStore(IMAGES).clear();
  tx.objectStore(META).clear();
  await done(tx);
}
