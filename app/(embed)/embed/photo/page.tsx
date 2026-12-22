"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { compressImage, type CompressedImage } from "@/lib/compress";
import { postJsonWithRetry } from "@/lib/api";
import {
  clearWorkspace,
  deletePhotoFile,
  loadWorkspace,
  saveMeta,
  savePhotoFiles,
} from "@/lib/photo-store";
import { reportBusy } from "@/lib/projects";
import {
  emptyListing,
  formatPrice,
  listingsCsv,
  loadSellerDefaults,
  applyAutoPrice,
  mergeAiListing,
  normalizeListing,
  searchQuery,
} from "@/lib/listing";
import { downloadBlob } from "@/lib/zip";
import {
  fileKey,
  fromDataTransfer,
  fromFileList,
  sortImported,
  type ImportedFile,
} from "@/lib/files";
import type {
  GroupResponseBody,
  Listing,
  Photo,
  PhotoRole,
  PriceResponseBody,
  Product,
  RecognizeResponseBody,
} from "@/lib/types";
import { ListingEditor } from "./components/ListingEditor";
import { SyncPanel } from "./components/SyncPanel";
import { syncKeyEnabled, useSync } from "./useSync";
import { PhotoTile } from "./components/PhotoTile";
import { ProductCard } from "./components/ProductCard";

/** AI 分組：每張縮成 512px 送出，夠判斷外觀又省流量 */
const GROUP_DIM = 512;
const GROUP_QUALITY = 0.7;
/** 一次 API 呼叫最多幾張；更多則分批，批次邊界的商品會帶到下一批重新配對 */
const GROUP_MAX_PER_CALL = 24;
/** 每次呼叫 base64 總量上限（Vercel request body 上限約 4.5MB） */
const GROUP_BYTE_BUDGET = 3_000_000;
/** AI 填上架資料：每個商品最多送幾張、尺寸（每張都要標記角色，所以送多一點） */
const RECOG_DIM = 1024;
const RECOG_QUALITY = 0.8;
const RECOG_MAX_PHOTOS = 10;

const AUTO_GROUP_KEY = "photo-demo:autoGroupOnImport";
const AUTO_PRICE_KEY = "photo-demo:autoPriceAfterAi";

let seq = 0;
const newId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** 照片組成有變就清掉已辨識的商品資訊（需要重新辨識）。 */
function withPhotoIds(p: Product, photoIds: string[]): Product {
  if (
    photoIds.length === p.photoIds.length &&
    photoIds.every((id, i) => id === p.photoIds[i])
  ) {
    return p;
  }
  return {
    ...p,
    photoIds,
    info: undefined,
    infoStatus: "idle",
    infoError: undefined,
  };
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 新的上架資料：帶入賣家預設的交易方式，和已辨識的品名／品牌／分類 */
function newListing(p: Product): Listing {
  return emptyListing({
    ...loadSellerDefaults(),
    ...(p.info
      ? { name: p.info.name, brand: p.info.brand, category: p.info.category }
      : {}),
  });
}

/** 還需要 AI 填資料的商品（沒辨識過，或舊版只有品名沒有上架欄位） */
const needsAi = (p: Product) =>
  p.infoStatus !== "running" && (p.infoStatus !== "done" || !p.listing);

export default function Home() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedPhotos, setSelectedPhotos] = useState<Set<string>>(new Set());
  const [checkedProducts, setCheckedProducts] = useState<Set<string>>(
    new Set()
  );
  const [autoGroup, setAutoGroup] = useState(false);
  /** AI 填完上架資料後順便查行情（預設關閉） */
  const [autoPrice, setAutoPrice] = useState(false);
  const [groupingIds, setGroupingIds] = useState<Set<string>>(new Set());
  const [groupProgress, setGroupProgress] = useState({ done: 0, total: 0 });
  const [groupError, setGroupError] = useState<string | null>(null);
  const [photoErrors, setPhotoErrors] = useState<Record<string, string>>({});
  const [recognizing, setRecognizing] = useState(false);
  const [zoomId, setZoomId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [copiedAt, setCopiedAt] = useState(0);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  // 非同步工作（AI 分組 / 辨識）需要讀到最新狀態，用 ref 同步一份
  const photosRef = useRef<Photo[]>([]);
  const productsRef = useRef<Product[]>([]);
  const autoGroupRef = useRef(false);
  const autoPriceRef = useRef(false);
  const groupingIdsRef = useRef<Set<string>>(new Set());
  const groupChainRef = useRef<Promise<void>>(Promise.resolve());
  const compressCacheRef = useRef(new Map<string, Promise<CompressedImage>>());

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);
  useEffect(() => {
    productsRef.current = products;
  }, [products]);

  useEffect(() => {
    const saved = window.localStorage.getItem(AUTO_GROUP_KEY) === "1";
    autoGroupRef.current = saved;
    setAutoGroup(saved);
    const price = window.localStorage.getItem(AUTO_PRICE_KEY) === "1";
    autoPriceRef.current = price;
    setAutoPrice(price);
  }, []);

  const changeAutoPrice = useCallback((on: boolean) => {
    autoPriceRef.current = on;
    setAutoPrice(on);
    window.localStorage.setItem(AUTO_PRICE_KEY, on ? "1" : "0");
  }, []);

  // ---------- 自動保存（IndexedDB）----------

  const [restored, setRestored] = useState(false);

  // 還原上次的進度。還原完成前就匯入的照片排在還原內容之後。
  useEffect(() => {
    let cancelled = false;
    // 開啟同步時，還沒下載到這台的照片也要留在商品裡
    loadWorkspace({ keepMissing: syncKeyEnabled() }).then((ws) => {
      if (cancelled) return;
      if (ws.photos.length > 0) {
        photosRef.current = [...ws.photos, ...photosRef.current];
        setPhotos(photosRef.current);
        productsRef.current = [...ws.products, ...productsRef.current];
        setProducts(productsRef.current);
        setCheckedProducts((prev) => new Set([...ws.checkedProducts, ...prev]));
      }
      setRestored(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 清單、分組、辨識結果、勾選有變動就保存（稍微延遲，避免頻繁寫入）
  useEffect(() => {
    if (!restored) return;
    const t = setTimeout(() => {
      saveMeta({ photos, products, checkedProducts }).catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [photos, products, checkedProducts, restored]);

  // ---------- 跨裝置同步 ----------

  const sync = useSync({
    restored,
    photos,
    products,
    photosRef,
    productsRef,
    setPhotos,
    setProducts,
  });

  const changeAutoGroup = useCallback((on: boolean) => {
    autoGroupRef.current = on;
    setAutoGroup(on);
    window.localStorage.setItem(AUTO_GROUP_KEY, on ? "1" : "0");
  }, []);

  // ---------- 衍生資料 ----------

  const photoById = useMemo(
    () => new Map(photos.map((p) => [p.id, p])),
    [photos]
  );
  const productOfPhoto = useMemo(() => {
    const m = new Map<string, string>();
    for (const prod of products) for (const id of prod.photoIds) m.set(id, prod.id);
    return m;
  }, [products]);
  const pool = useMemo(
    () => photos.filter((p) => !productOfPhoto.has(p.id)),
    [photos, productOfPhoto]
  );
  const poolByFolder = useMemo(() => {
    const m = new Map<string, Photo[]>();
    for (const p of pool) {
      if (!m.has(p.folder)) m.set(p.folder, []);
      m.get(p.folder)!.push(p);
    }
    return Array.from(m.entries());
  }, [pool]);
  const groupablePool = pool.filter((p) => !groupingIds.has(p.id));
  const grouping = groupingIds.size > 0;

  // ---------- 共用工具 ----------

  const getCompressed = useCallback(
    (photo: Photo, maxDimension: number, quality: number) => {
      const key = `${photo.id}@${maxDimension}`;
      const cache = compressCacheRef.current;
      let job = cache.get(key);
      if (!job) {
        job = compressImage(photo.file, { maxDimension, quality });
        job.catch(() => cache.delete(key));
        cache.set(key, job);
      }
      return job;
    },
    []
  );

  const isUngrouped = useCallback((id: string) => {
    if (!photosRef.current.some((p) => p.id === id)) return false;
    return !productsRef.current.some((prod) => prod.photoIds.includes(id));
  }, []);

  // ---------- 階段 2：AI 自動分組 ----------

  const finishGrouping = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    for (const id of ids) groupingIdsRef.current.delete(id);
    setGroupingIds(new Set(groupingIdsRef.current));
    setGroupProgress((p) => ({ ...p, done: p.done + ids.length }));
  }, []);

  const commitAiGroups = useCallback((groups: string[][]) => {
    const ids = groups.map(() => newId("prd"));
    setProducts((prev) => {
      const assigned = new Set(prev.flatMap((p) => p.photoIds));
      const present = new Set(photosRef.current.map((p) => p.id));
      const added: Product[] = [];
      groups.forEach((g, i) => {
        // 使用者可能在 AI 處理期間手動分組或刪除照片，以使用者為準
        const photoIds = g.filter((id) => present.has(id) && !assigned.has(id));
        if (photoIds.length === 0) return;
        photoIds.forEach((id) => assigned.add(id));
        added.push({
          id: ids[i],
          photoIds,
          source: "ai",
          infoStatus: "idle",
          createdAt: Date.now() + i,
        });
      });
      return added.length > 0 ? [...prev, ...added] : prev;
    });
  }, []);

  const runGroupingJob = useCallback(
    async (order: string[]) => {
      let idx = 0;
      let carry: string[] = [];

      while (idx < order.length || carry.length > 0) {
        const chunk: { id: string; img: CompressedImage; name: string }[] = [];
        let bytes = 0;

        // 上一批尾端那組（可能被批次邊界切開）放到這批開頭重新配對
        for (const id of carry) {
          const photo = photosRef.current.find((p) => p.id === id);
          if (!photo || !isUngrouped(id)) {
            finishGrouping([id]);
            continue;
          }
          const img = await getCompressed(photo, GROUP_DIM, GROUP_QUALITY);
          chunk.push({ id, img, name: photo.name });
          bytes += img.base64.length;
        }
        carry = [];

        while (idx < order.length && chunk.length < GROUP_MAX_PER_CALL) {
          const id = order[idx];
          const photo = photosRef.current.find((p) => p.id === id);
          if (!photo || !isUngrouped(id)) {
            idx++;
            finishGrouping([id]);
            continue;
          }
          let img: CompressedImage;
          try {
            img = await getCompressed(photo, GROUP_DIM, GROUP_QUALITY);
          } catch (e) {
            idx++;
            setPhotoErrors((prev) => ({ ...prev, [id]: `無法讀取：${errMsg(e)}` }));
            finishGrouping([id]);
            continue;
          }
          if (chunk.length > 0 && bytes + img.base64.length > GROUP_BYTE_BUDGET) {
            break;
          }
          chunk.push({ id, img, name: photo.name });
          bytes += img.base64.length;
          idx++;
        }

        if (chunk.length === 0) continue;
        const hasMore = idx < order.length;

        try {
          const res = await postJsonWithRetry<GroupResponseBody>("/api/group", {
            images: chunk.map((c) => ({
              data: c.img.base64,
              mimeType: c.img.mimeType,
              name: c.name,
            })),
          });
          let groups = res.groups
            .map((g) => g.map((i) => chunk[i]?.id).filter((id): id is string => !!id))
            .filter((g) => g.length > 0);

          if (hasMore) {
            const lastId = chunk[chunk.length - 1].id;
            const tail = groups.find((g) => g.includes(lastId));
            if (tail && tail.length <= Math.floor(chunk.length / 2)) {
              carry = tail;
              groups = groups.filter((g) => g !== tail);
            }
          }

          commitAiGroups(groups);
          finishGrouping(groups.flat());
          // 模型漏掉的照片（理論上 server 已補齊）留在未分類
          const covered = new Set([...groups.flat(), ...carry]);
          finishGrouping(chunk.map((c) => c.id).filter((id) => !covered.has(id)));
        } catch (e) {
          setGroupError(errMsg(e));
          finishGrouping(chunk.map((c) => c.id));
        }
      }
    },
    [commitAiGroups, finishGrouping, getCompressed, isUngrouped]
  );

  const enqueueGrouping = useCallback(
    (ids: string[]) => {
      const fresh = ids.filter((id) => !groupingIdsRef.current.has(id));
      if (fresh.length === 0) return;
      const wasIdle = groupingIdsRef.current.size === 0;
      fresh.forEach((id) => groupingIdsRef.current.add(id));
      setGroupingIds(new Set(groupingIdsRef.current));
      setGroupProgress((p) =>
        wasIdle
          ? { done: 0, total: fresh.length }
          : { ...p, total: p.total + fresh.length }
      );
      if (wasIdle) setGroupError(null);
      groupChainRef.current = groupChainRef.current
        .then(() => runGroupingJob(fresh))
        .catch((e) => setGroupError(errMsg(e)));
    },
    [runGroupingJob]
  );

  const groupPool = useCallback(() => {
    enqueueGrouping(groupablePool.map((p) => p.id));
  }, [enqueueGrouping, groupablePool]);

  // ---------- 階段 0：匯入 ----------

  const addImported = useCallback(
    (files: ImportedFile[]) => {
      if (files.length === 0) {
        setImportNote("沒有找到可匯入的圖片檔");
        return;
      }
      const existing = new Set(photosRef.current.map((p) => p.key));
      const next: Photo[] = [];
      // 匯入時間：跨裝置同步後照片順序一致
      const importedAt = Date.now();
      let dup = 0;
      for (const f of sortImported(files)) {
        const key = fileKey(f);
        if (existing.has(key)) {
          dup++;
          continue;
        }
        existing.add(key);
        next.push({
          id: newId("img"),
          key,
          file: f.file,
          name: f.file.name,
          folder: f.folder,
          previewUrl: URL.createObjectURL(f.file),
          addedAt: importedAt + next.length,
        });
      }
      const folders = new Set(next.map((p) => p.folder).filter(Boolean)).size;
      setImportNote(
        `已匯入 ${next.length} 張` +
          (folders > 0 ? `（${folders} 個資料夾）` : "") +
          (dup > 0 ? `，略過重複 ${dup} 張` : "")
      );
      if (next.length === 0) return;

      photosRef.current = [...photosRef.current, ...next];
      setPhotos(photosRef.current);
      savePhotoFiles(next).catch(() => {});
      if (autoGroupRef.current) enqueueGrouping(next.map((p) => p.id));
    },
    [enqueueGrouping]
  );

  // 拖放：可一次拖入多個資料夾 + 檔案
  const addImportedRef = useRef(addImported);
  useEffect(() => {
    addImportedRef.current = addImported;
  }, [addImported]);

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e) || !e.dataTransfer) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      fromDataTransfer(e.dataTransfer)
        .then((files) => addImportedRef.current(files))
        .catch((err) => setImportNote(`匯入失敗：${errMsg(err)}`));
    };
    document.addEventListener("dragenter", onEnter);
    document.addEventListener("dragover", onOver);
    document.addEventListener("dragleave", onLeave);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("dragenter", onEnter);
      document.removeEventListener("dragover", onOver);
      document.removeEventListener("dragleave", onLeave);
      document.removeEventListener("drop", onDrop);
    };
  }, []);

  // ---------- 照片 / 商品操作 ----------

  const deletePhoto = useCallback((id: string) => {
    const target = photosRef.current.find((p) => p.id === id);
    if (target) URL.revokeObjectURL(target.previewUrl);
    deletePhotoFile(id).catch(() => {});
    photosRef.current = photosRef.current.filter((p) => p.id !== id);
    setPhotos(photosRef.current);
    setProducts((prev) =>
      prev
        .map((p) =>
          p.photoIds.includes(id)
            ? withPhotoIds(p, p.photoIds.filter((x) => x !== id))
            : p
        )
        .filter((p) => p.photoIds.length > 0)
    );
    setSelectedPhotos((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    for (const key of compressCacheRef.current.keys()) {
      if (key.startsWith(`${id}@`)) compressCacheRef.current.delete(key);
    }
  }, []);

  const clearAll = useCallback(() => {
    if (
      syncKeyEnabled() &&
      !window.confirm(
        "已開啟跨裝置同步：全部清除會同時刪掉雲端和其他裝置上的照片與資料。\n只想清這台裝置的話，請先關閉同步。\n\n確定全部清除？"
      )
    ) {
      return;
    }
    photosRef.current.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    photosRef.current = [];
    setPhotos([]);
    setProducts([]);
    setSelectedPhotos(new Set());
    setCheckedProducts(new Set());
    setPhotoErrors({});
    setImportNote(null);
    setGroupError(null);
    compressCacheRef.current.clear();
    clearWorkspace().catch(() => {});
  }, []);

  const togglePhoto = useCallback((id: string) => {
    setSelectedPhotos((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleFolder = useCallback(
    (folderPhotos: Photo[]) => {
      const ids = folderPhotos
        .map((p) => p.id)
        .filter((id) => !groupingIds.has(id));
      setSelectedPhotos((prev) => {
        const next = new Set(prev);
        const allOn = ids.every((id) => next.has(id));
        ids.forEach((id) => (allOn ? next.delete(id) : next.add(id)));
        return next;
      });
    },
    [groupingIds]
  );

  /** 把已勾選的照片移到指定商品；沒有指定就建立新商品（階段 1）。 */
  const moveSelected = useCallback(
    (targetProductId?: string) => {
      const ids = photos
        .map((p) => p.id)
        .filter((id) => selectedPhotos.has(id) && !groupingIds.has(id));
      if (ids.length === 0) return;
      const moving = new Set(ids);
      const createdId = newId("prd");

      setProducts((prev) => {
        const next: Product[] = [];
        for (const p of prev) {
          if (p.id === targetProductId) {
            const keep = p.photoIds.filter((id) => !moving.has(id));
            next.push(withPhotoIds(p, [...keep, ...ids]));
            continue;
          }
          const keep = p.photoIds.filter((id) => !moving.has(id));
          if (keep.length > 0) next.push(withPhotoIds(p, keep));
        }
        if (!targetProductId) {
          next.push({
            id: createdId,
            photoIds: ids,
            source: "manual",
            infoStatus: "idle",
            createdAt: Date.now(),
          });
        }
        return next;
      });
      setSelectedPhotos(new Set());
    },
    [photos, selectedPhotos, groupingIds]
  );

  const removeFromProduct = useCallback((productId: string, photoId: string) => {
    setProducts((prev) =>
      prev
        .map((p) =>
          p.id === productId
            ? withPhotoIds(p, p.photoIds.filter((id) => id !== photoId))
            : p
        )
        .filter((p) => p.photoIds.length > 0)
    );
  }, []);

  const dissolveProduct = useCallback((productId: string) => {
    setProducts((prev) => prev.filter((p) => p.id !== productId));
    setCheckedProducts((prev) => {
      if (!prev.has(productId)) return prev;
      const next = new Set(prev);
      next.delete(productId);
      return next;
    });
  }, []);

  // ---------- 照片角色、上架資料 ----------

  const updatePhoto = useCallback(
    (id: string, patch: { role?: PhotoRole; note?: string }) => {
      photosRef.current = photosRef.current.map((p) =>
        p.id === id ? { ...p, ...patch, roleEdited: true } : p
      );
      setPhotos(photosRef.current);
    },
    []
  );

  /** 調整上架順序（不影響已填的資料） */
  const reorderPhotos = useCallback((productId: string, photoIds: string[]) => {
    setProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        const same =
          photoIds.length === p.photoIds.length &&
          photoIds.every((id) => p.photoIds.includes(id));
        return same ? { ...p, photoIds } : p;
      })
    );
  }, []);

  const setListingField = useCallback(
    <K extends keyof Listing>(productId: string, key: K, value: Listing[K]) => {
      setProducts((prev) =>
        prev.map((p) => {
          if (p.id !== productId) return p;
          const edited = p.editedFields ?? [];
          return {
            ...p,
            listing: { ...(normalizeListing(p.listing) ?? newListing(p)), [key]: value },
            editedFields: edited.includes(key) ? edited : [...edited, key],
          };
        })
      );
    },
    []
  );

  const openEditor = useCallback((productId: string) => {
    setProducts((prev) =>
      prev.map((p) => (p.id === productId && !p.listing ? { ...p, listing: newListing(p) } : p))
    );
    setEditingId(productId);
  }, []);

  // ---------- 階段 3：AI 填上架資料 ----------

  /**
   * AI 看一個商品的照片 → 填入上架欄位、標記每張照片。
   * overwrite=false 只填空白欄位；true 覆蓋 AI 填過的欄位。使用者改過的欄位與照片標記一律保留。
   */
  const recognizeOne = useCallback(
    async (pid: string, overwrite: boolean) => {
      const prod = productsRef.current.find((p) => p.id === pid);
      if (!prod || prod.infoStatus === "running") return;
      const signature = prod.photoIds.join(",");
      const update = (fn: (p: Product) => Product) =>
        setProducts((prev) =>
          prev.map((p) =>
            // 處理期間照片組成被改過，就丟棄這次結果
            p.id === pid && p.photoIds.join(",") === signature ? fn(p) : p
          )
        );

      update((p) => ({ ...p, infoStatus: "running", infoError: undefined }));
      try {
        const sentIds: string[] = [];
        const images = [];
        for (const id of prod.photoIds.slice(0, RECOG_MAX_PHOTOS)) {
          const photo = photosRef.current.find((p) => p.id === id);
          if (!photo) continue;
          const img = await getCompressed(photo, RECOG_DIM, RECOG_QUALITY);
          images.push({ data: img.base64, mimeType: img.mimeType });
          sentIds.push(id);
        }
        const res = await postJsonWithRetry<RecognizeResponseBody>("/api/recognize", {
          images,
        });

        const labels = new Map(
          (res.photos ?? [])
            .filter((l) => sentIds[l.index])
            .map((l) => [sentIds[l.index], l])
        );
        if (labels.size > 0) {
          photosRef.current = photosRef.current.map((p) => {
            const l = labels.get(p.id);
            if (!l || p.roleEdited) return p;
            if (!overwrite && p.role) return p;
            return { ...p, role: l.role, note: l.note || (overwrite ? "" : p.note) };
          });
          setPhotos(photosRef.current);
        }
        const mergeInto = (p: Product) =>
          mergeAiListing(
            normalizeListing(p.listing) ?? newListing(p),
            res.listing ?? {},
            p.editedFields,
            overwrite
          );
        update((p) => ({ ...p, info: res.product, infoStatus: "done", listing: mergeInto(p) }));

        // 順便查行情：用剛填好的品牌型號（setState 是延後執行的，所以從目前的快照再算一次）
        // 處理期間照片組成被改過（結果被丟棄）就不查價
        const now = productsRef.current.find((p) => p.id === pid);
        if (autoPriceRef.current && now && now.photoIds.join(",") === signature) {
          await lookupPriceFor(pid, mergeInto(now));
        }
      } catch (e) {
        update((p) => ({ ...p, infoStatus: "error", infoError: errMsg(e) }));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getCompressed]
  );

  /** 「填完順便查行情」：用 AI 認出的品牌型號查價，結果填入空白的參考價與查價筆記 */
  const lookupPriceFor = async (pid: string, listing: Listing) => {
    const query = searchQuery(listing).trim();
    if (!query) return;
    const setPrice = (fn: (p: Product) => Product) =>
      setProducts((prev) => prev.map((p) => (p.id === pid ? fn(p) : p)));
    setPrice((p) => ({ ...p, priceStatus: "running", priceError: undefined }));
    try {
      const r = await postJsonWithRetry<PriceResponseBody>("/api/price", {
        query,
        condition: listing.condition || undefined,
      });
      setPrice((p) => ({
        ...p,
        priceStatus: "done",
        listing: applyAutoPrice(
          normalizeListing(p.listing) ?? newListing(p),
          r,
          query,
          p.editedFields
        ),
      }));
    } catch (e) {
      setPrice((p) => ({ ...p, priceStatus: "error", priceError: errMsg(e) }));
    }
  };

  const pendingInfo = products.filter(needsAi);

  const recognizeProducts = useCallback(async () => {
    if (recognizing) return;
    setRecognizing(true);
    const targets = productsRef.current.filter(needsAi).map((p) => p.id);
    for (const pid of targets) {
      const prod = productsRef.current.find((p) => p.id === pid);
      if (!prod || !needsAi(prod)) continue;
      await recognizeOne(pid, false);
    }
    setRecognizing(false);
  }, [recognizing, recognizeOne]);

  const exportCsv = useCallback(() => {
    const rows = productsRef.current.map((p) => ({
      listing: normalizeListing(p.listing) ?? newListing(p),
      photos: p.photoIds
        .map((id) => photosRef.current.find((x) => x.id === id))
        .filter((x): x is Photo => !!x),
    }));
    const date = new Date().toISOString().slice(0, 10);
    downloadBlob(
      new Blob([listingsCsv(rows)], { type: "text/csv;charset=utf-8" }),
      `上架資料_${date}.csv`
    );
  }, []);

  // ---------- 複製清單 ----------

  const recognizedProducts = products.filter(
    (p) => p.infoStatus === "done" && p.info
  );
  const checkedCount = recognizedProducts.filter((p) =>
    checkedProducts.has(p.id)
  ).length;
  const allChecked =
    recognizedProducts.length > 0 && checkedCount === recognizedProducts.length;

  const toggleChecked = useCallback((id: string) => {
    setCheckedProducts((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAllChecked = useCallback(() => {
    setCheckedProducts(
      allChecked ? new Set() : new Set(recognizedProducts.map((p) => p.id))
    );
  }, [allChecked, recognizedProducts]);

  const copyChecked = useCallback(async () => {
    const lines = recognizedProducts
      .filter((p) => checkedProducts.has(p.id))
      .map((p) => {
        const price = formatPrice(p.listing?.price ?? "");
        const title = p.listing?.title.trim();
        const brand = p.info!.brand?.trim();
        const name = title || (brand ? `${p.info!.name}（${brand}）` : p.info!.name);
        return price ? `${name} ${price}` : name;
      });
    if (lines.length === 0) return;
    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAt(Date.now());
    } catch {
      window.prompt("無法自動複製，請手動複製以下內容：", text);
    }
  }, [recognizedProducts, checkedProducts]);

  const justCopied = copiedAt > 0 && Date.now() - copiedAt < 2000;

  // ---------- 放大檢視 ----------

  const zoomPhoto = zoomId ? photoById.get(zoomId) : undefined;
  useEffect(() => {
    if (!zoomId && !editingId) return;
    // Esc：先關放大圖，再關上架資料
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (zoomId) setZoomId(null);
      else setEditingId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomId, editingId]);

  const editingIndex = editingId ? products.findIndex((p) => p.id === editingId) : -1;
  const editingProduct = editingIndex >= 0 ? products[editingIndex] : undefined;

  const selectedCount = selectedPhotos.size;
  const anyRunning = products.some(
    (p) => p.infoStatus === "running" || p.priceStatus === "running"
  );
  const busy = grouping || recognizing || anyRunning;
  /** 未分類和商品都有東西時，寬螢幕左右並排（左：未分類，右：商品） */
  const split = pool.length > 0 && products.length > 0;

  // 告訴外層側邊欄「背景執行中」，切到別的項目時會顯示轉圈
  useEffect(() => {
    reportBusy(busy);
  }, [busy]);

  return (
    <main
      className={`mx-auto px-4 py-6 sm:py-10 pb-32 ${split ? "max-w-3xl md:max-w-6xl" : "max-w-3xl"}`}
    >
      <header className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
          二手商品照片整理
        </h1>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
          匯入照片 → 把同一件商品的多張照片分成一組（手動勾選或 AI 自動配對）→ AI 看照片填上架資料、標記每張照片 → 查行情定價、產生商品圖 → 複製文字、下載上架包。
        </p>
        <p className="mt-1 text-xs text-neutral-500">
          照片、分組與上架資料會自動保存在這台裝置，重新整理或關掉再開都能接著做；按「全部清除」才會刪除。開啟跨裝置同步後，手機和電腦會看到同一份。
        </p>
        <div className="mt-3">
          <SyncPanel
            enabled={sync.enabled}
            status={sync.status}
            onEnable={sync.enable}
            onDisable={sync.disable}
            onSyncNow={sync.syncNow}
          />
        </div>
      </header>

      {/* ---------- 1. 匯入 ---------- */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-neutral-500">① 匯入照片</h2>
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            className="rounded-lg bg-neutral-900 text-white px-3 py-3 text-sm font-medium dark:bg-white dark:text-neutral-900"
          >
            📷 拍照
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded-lg border border-neutral-300 px-3 py-3 text-sm font-medium dark:border-neutral-700"
          >
            🖼️ 選照片
          </button>
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="rounded-lg border border-neutral-300 px-3 py-3 text-sm font-medium dark:border-neutral-700"
          >
            📁 加入資料夾
          </button>
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              addImported(fromFileList(e.target.files));
              e.target.value = "";
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              addImported(fromFileList(e.target.files));
              e.target.value = "";
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            className="hidden"
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            onChange={(e) => {
              addImported(fromFileList(e.target.files));
              e.target.value = "";
            }}
          />
        </div>
        <p className="text-xs text-neutral-500">
          「選照片」可一次多選檔案；「加入資料夾」會連同子資料夾一起匯入，可重複點選累加多個資料夾。桌機也可以直接把多個資料夾／檔案一起拖進這個頁面。重複的檔案會自動略過。
        </p>

        <label className="flex items-start gap-3 rounded-lg border border-neutral-200 dark:border-neutral-800 px-3 py-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={autoGroup}
            onChange={(e) => changeAutoGroup(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-violet-600 flex-shrink-0"
          />
          <span className="text-sm">
            <span className="font-medium">匯入後自動 AI 分類</span>
            <span className="block text-xs text-neutral-500">
              開啟：每次匯入完立即自動把同一商品的照片配成一組。關閉：匯入後先手動勾選整理，需要時再按「AI 自動分類」。
            </span>
          </span>
        </label>

        {(photos.length > 0 || importNote) && (
          <div className="flex items-center justify-between gap-3 text-sm">
            <p className="text-neutral-600 dark:text-neutral-400">
              共 {photos.length} 張 · 未分類 {pool.length} · 商品 {products.length}
              {importNote && (
                <span className="text-neutral-400"> · {importNote}</span>
              )}
            </p>
            {photos.length > 0 && (
              <button
                type="button"
                onClick={clearAll}
                disabled={busy}
                className="text-neutral-500 underline disabled:opacity-50 flex-shrink-0"
              >
                全部清除
              </button>
            )}
          </div>
        )}
      </section>

      <div
        className={
          split
            ? "md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:gap-6 md:items-start"
            : ""
        }
      >
      {/* ---------- 2. 未分類照片 ---------- */}
      {/* 並排時左欄固定在畫面上，往下捲商品時還看得到未分類照片，方便勾選後「移入已選」 */}
      {pool.length > 0 && (
        <section
          className={`mt-8 space-y-3 ${
            split
              ? "md:sticky md:top-4 md:max-h-[calc(100vh-7rem)] md:overflow-y-auto md:pr-1"
              : ""
          }`}
        >
          {/* 並排時標題和 AI 按鈕固定在左欄頂端，捲照片時不會跑掉 */}
          <div
            className={`space-y-3 ${
              split
                ? "md:sticky md:top-0 md:z-10 md:bg-white md:dark:bg-neutral-950 md:pb-3"
                : ""
            }`}
          >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-neutral-500">
              ② 未分類照片（{pool.length}）
            </h2>
          </div>
          <p className="text-xs text-neutral-500">
            點照片勾選同一件商品的多張照片 → 按下方「建立商品」；或交給 AI 一次配對全部。
          </p>

          <button
            type="button"
            onClick={groupPool}
            disabled={groupablePool.length === 0}
            className="w-full rounded-lg bg-violet-600 text-white px-4 py-3 text-sm font-semibold disabled:opacity-50 hover:bg-violet-700 transition-colors"
          >
            {grouping
              ? `AI 分類中… ${groupProgress.done}/${groupProgress.total}` +
                (groupablePool.length > 0
                  ? `（再加入 ${groupablePool.length} 張）`
                  : "")
              : `🤖 AI 自動分類（${groupablePool.length} 張）`}
          </button>
          {groupError && (
            <p className="text-xs text-red-600">AI 分類失敗：{groupError}</p>
          )}
          </div>

          <div className="space-y-4">
            {poolByFolder.map(([folder, folderPhotos]) => {
              const selectable = folderPhotos.filter((p) => !groupingIds.has(p.id));
              const allOn =
                selectable.length > 0 &&
                selectable.every((p) => selectedPhotos.has(p.id));
              return (
                <div key={folder || "__loose"}>
                  {(poolByFolder.length > 1 || folder) && (
                    <div className="flex items-center justify-between mb-1.5 text-xs">
                      <span className="text-neutral-600 dark:text-neutral-400 truncate">
                        {folder ? `📁 ${folder}` : "個別選取的照片"}
                        <span className="text-neutral-400">（{folderPhotos.length}）</span>
                      </span>
                      {selectable.length > 0 && (
                        <button
                          type="button"
                          onClick={() => toggleFolder(folderPhotos)}
                          className="text-blue-600 underline flex-shrink-0"
                        >
                          {allOn ? "取消全選" : "全選此組"}
                        </button>
                      )}
                    </div>
                  )}
                  <div
                    className={`grid grid-cols-3 sm:grid-cols-5 gap-2 ${
                      split ? "md:grid-cols-3 lg:grid-cols-4" : ""
                    }`}
                  >
                    {folderPhotos.map((photo) => (
                      <PhotoTile
                        key={photo.id}
                        photo={photo}
                        selected={selectedPhotos.has(photo.id)}
                        busy={groupingIds.has(photo.id)}
                        error={photoErrors[photo.id]}
                        onToggle={() => togglePhoto(photo.id)}
                        onRemove={() => deletePhoto(photo.id)}
                        removeLabel="刪除照片"
                        onZoom={() => setZoomId(photo.id)}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ---------- 3. 商品 ---------- */}
      {products.length > 0 && (
        <section className="mt-8 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-neutral-500">
              ③ 商品（{products.length}）
            </h2>
            <span className="flex-1" />
            <button
              type="button"
              onClick={exportCsv}
              className="text-sm text-neutral-600 dark:text-neutral-400 underline"
              title="一個商品一列，可以用 Excel／Google 試算表打開"
            >
              匯出 CSV
            </button>
            {recognizedProducts.length > 0 && (
              <button
                type="button"
                onClick={toggleAllChecked}
                className="text-sm text-emerald-700 dark:text-emerald-400 underline"
              >
                {allChecked ? "全不選" : "全選已辨識"}
              </button>
            )}
          </div>
          <p className="text-xs text-neutral-500">
            點照片可勾選，再按其他商品的「移入已選」搬移；✕ 把照片移回未分類；「拆散」整組放回。分組調整好後，再讓 AI 填上架資料；按「📝 上架資料」可以逐欄修改、標記照片、查行情、產生商品圖。
          </p>

          <button
            type="button"
            onClick={recognizeProducts}
            disabled={recognizing || pendingInfo.length === 0}
            className="w-full rounded-lg bg-blue-600 text-white px-4 py-3 text-sm font-semibold disabled:opacity-50 hover:bg-blue-700 transition-colors"
          >
            {recognizing
              ? "AI 填上架資料中…"
              : pendingInfo.length === 0
              ? "上架資料已全部由 AI 填過"
              : `🤖 AI 填入上架資料（${pendingInfo.length} 個商品）`}
          </button>
          <label className="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400">
            <input
              type="checkbox"
              checked={autoPrice}
              onChange={(e) => changeAutoPrice(e.target.checked)}
              className="mt-0.5 accent-blue-600"
            />
            <span>
              <span className="font-medium text-neutral-800 dark:text-neutral-200">填完順便查行情</span>
              ：每件填完後上網查官方原定價（含年份）、目前新品價、二手行情，記到上架資料。每件多 10–20 秒、會用搜尋額度；大量處理時建議關掉，確認型號後再逐件查。
            </span>
          </label>

          <div className="space-y-3">
            {products.map((product, i) => {
              const productPhotos = product.photoIds
                .map((id) => photoById.get(id))
                .filter((p): p is Photo => !!p);
              let movable = 0;
              for (const id of selectedPhotos) {
                if (!groupingIds.has(id) && productOfPhoto.get(id) !== product.id) movable++;
              }
              return (
                <ProductCard
                  key={product.id}
                  product={product}
                  index={i}
                  photos={productPhotos}
                  selectedPhotos={selectedPhotos}
                  movableCount={movable}
                  checked={checkedProducts.has(product.id)}
                  photoErrors={photoErrors}
                  onToggleChecked={() => toggleChecked(product.id)}
                  onMoveSelectedHere={() => moveSelected(product.id)}
                  onDissolve={() => dissolveProduct(product.id)}
                  onRemovePhoto={(photoId) => removeFromProduct(product.id, photoId)}
                  onTogglePhoto={togglePhoto}
                  onZoom={setZoomId}
                  onEdit={() => openEditor(product.id)}
                />
              );
            })}
          </div>
        </section>
      )}
      </div>

      {/* ---------- 底部操作列 ---------- */}
      {selectedCount > 0 ? (
        <div className="fixed bottom-0 inset-x-0 border-t border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-neutral-950/95 backdrop-blur px-4 py-3">
          <div
            className={`mx-auto flex items-center gap-3 ${split ? "max-w-3xl md:max-w-6xl" : "max-w-3xl"}`}
          >
            <div className="text-sm text-neutral-600 dark:text-neutral-400 flex-1">
              已選{" "}
              <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                {selectedCount}
              </span>{" "}
              張照片
            </div>
            <button
              type="button"
              onClick={() => setSelectedPhotos(new Set())}
              className="text-sm text-neutral-500 underline"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => moveSelected()}
              className="rounded-lg bg-blue-600 text-white px-4 py-2.5 text-sm font-semibold hover:bg-blue-700 transition-colors"
            >
              ＋ 建立商品（{selectedCount} 張）
            </button>
          </div>
        </div>
      ) : (
        recognizedProducts.length > 0 && (
          <div className="fixed bottom-0 inset-x-0 border-t border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-neutral-950/95 backdrop-blur px-4 py-3">
            <div
            className={`mx-auto flex items-center gap-3 ${split ? "max-w-3xl md:max-w-6xl" : "max-w-3xl"}`}
          >
              <div className="text-sm text-neutral-600 dark:text-neutral-400 flex-1">
                已勾選{" "}
                <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                  {checkedCount}
                </span>{" "}
                / {recognizedProducts.length} 個商品
              </div>
              <button
                type="button"
                onClick={copyChecked}
                disabled={checkedCount === 0}
                className="rounded-lg bg-emerald-600 text-white px-4 py-2.5 text-sm font-semibold disabled:opacity-40 hover:bg-emerald-700 transition-colors"
              >
                {justCopied ? "✓ 已複製" : `📋 複製勾選 (${checkedCount})`}
              </button>
            </div>
          </div>
        )
      )}

      {/* ---------- 拖放提示 ---------- */}
      {dragging && (
        <div className="fixed inset-0 z-40 bg-blue-600/15 border-4 border-dashed border-blue-600 flex items-center justify-center pointer-events-none">
          <div className="rounded-lg bg-white dark:bg-neutral-900 px-5 py-3 text-sm font-medium shadow">
            放開以匯入照片／資料夾
          </div>
        </div>
      )}

      {/* ---------- 上架資料編輯 ---------- */}
      {editingProduct && (
        <ListingEditor
          product={editingProduct}
          index={editingIndex}
          total={products.length}
          photos={editingProduct.photoIds
            .map((id) => photoById.get(id))
            .filter((p): p is Photo => !!p)}
          onField={(key, value) => setListingField(editingProduct.id, key, value)}
          onPhoto={updatePhoto}
          onReorder={(ids) => reorderPhotos(editingProduct.id, ids)}
          onAiFill={(overwrite) => recognizeOne(editingProduct.id, overwrite)}
          autoPrice={autoPrice}
          onAutoPrice={changeAutoPrice}
          onPrev={
            editingIndex > 0 ? () => openEditor(products[editingIndex - 1].id) : undefined
          }
          onNext={
            editingIndex < products.length - 1
              ? () => openEditor(products[editingIndex + 1].id)
              : undefined
          }
          onClose={() => setEditingId(null)}
          onZoom={setZoomId}
        />
      )}

      {/* ---------- 放大檢視 ---------- */}
      {zoomPhoto && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex flex-col items-center justify-center p-4"
          onClick={() => setZoomId(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomPhoto.previewUrl}
            alt={zoomPhoto.name}
            className="max-w-full max-h-[85vh] object-contain"
          />
          <p className="mt-3 text-xs text-white/80 text-center break-all">
            {zoomPhoto.folder ? `${zoomPhoto.folder}/` : ""}
            {zoomPhoto.name}
          </p>
        </div>
      )}
    </main>
  );
}
