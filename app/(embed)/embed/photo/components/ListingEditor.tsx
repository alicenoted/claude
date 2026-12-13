"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { postJsonWithRetry } from "@/lib/api";
import {
  CATEGORIES,
  CONDITIONS,
  PHOTO_ROLES,
  PLATFORMS,
  SELLER_ONLY_FIELDS,
  SHIPPING_OPTIONS,
  defectPhotos,
  emptyListing,
  formatPrice,
  listingText,
  missingFields,
  normalizeListing,
  parsePrices,
  photoFileName,
  priceNoteText,
  priceRefFields,
  priceStats,
  saveSellerDefaults,
  searchQuery,
  today,
} from "@/lib/listing";
import {
  ACCENTS,
  renderProductImage,
  type ImageLayout,
  type ProductImageOptions,
} from "@/lib/product-image";
import { downloadBlob, makeZip, safeFileName } from "@/lib/zip";
import type {
  Listing,
  Photo,
  PhotoRole,
  PriceResponseBody,
  Product,
} from "@/lib/types";

const IMAGE_OPTS_KEY = "photo-demo:productImageOptions";

const inputCls =
  "w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function loadImageOptions(): ProductImageOptions {
  const fallback: ProductImageOptions = { layout: "collage", showPrice: true, accent: ACCENTS[0].value };
  try {
    const raw = window.localStorage.getItem(IMAGE_OPTS_KEY);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<ProductImageOptions>) } : fallback;
  } catch {
    return fallback;
  }
}

function Section({
  title,
  step,
  children,
  right,
}: {
  title: string;
  step?: string;
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 sm:p-4 space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">
          {step && <span className="text-neutral-400 mr-1">{step}</span>}
          {title}
        </h3>
        <span className="flex-1" />
        {right}
      </div>
      {children}
    </section>
  );
}

export function ListingEditor({
  product,
  index,
  total,
  photos,
  onField,
  onPhoto,
  onReorder,
  onAiFill,
  autoPrice,
  onAutoPrice,
  onPrev,
  onNext,
  onClose,
  onZoom,
}: {
  product: Product;
  index: number;
  total: number;
  /** 依上架順序排好的照片（第 1 張是封面） */
  photos: Photo[];
  onField: <K extends keyof Listing>(key: K, value: Listing[K]) => void;
  onPhoto: (photoId: string, patch: { role?: PhotoRole; note?: string }) => void;
  onReorder: (photoIds: string[]) => void;
  onAiFill: (overwrite: boolean) => void;
  /** 「填完順便查行情」開關（預設關閉） */
  autoPrice: boolean;
  onAutoPrice: (on: boolean) => void;
  onPrev?: () => void;
  onNext?: () => void;
  onClose: () => void;
  onZoom: (photoId: string) => void;
}) {
  const listing = normalizeListing(product.listing) ?? emptyListing();
  const edited = useMemo(() => new Set(product.editedFields ?? []), [product.editedFields]);
  const aiRunning = product.infoStatus === "running" || product.priceStatus === "running";
  const missing = missingFields(listing);

  // 鎖住背後頁面的捲動
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // 換商品時捲回頂端
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [product.id]);

  /** AI 填的欄位標示「AI」，提醒要確認 */
  const aiTag = (k: keyof Listing) => {
    const v = listing[k];
    const filled = Array.isArray(v) ? v.length > 0 : String(v).trim() !== "";
    if (!filled || edited.has(k) || SELLER_ONLY_FIELDS.includes(k)) return null;
    return (
      <span className="ml-1 text-[10px] px-1 rounded bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300 align-middle">
        AI
      </span>
    );
  };

  const label = (text: string, k?: keyof Listing, hint?: string) => (
    <span className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
      {text}
      {k && aiTag(k)}
      {hint && <span className="ml-1 font-normal text-neutral-400">{hint}</span>}
    </span>
  );

  const text = (k: keyof Listing, labelText: string, opts?: { placeholder?: string; hint?: string; numeric?: boolean }) => (
    <label className="block">
      {label(labelText, k, opts?.hint)}
      <input
        className={inputCls}
        value={listing[k] as string}
        inputMode={opts?.numeric ? "numeric" : undefined}
        placeholder={opts?.placeholder}
        onChange={(e) => onField(k, e.target.value as never)}
      />
    </label>
  );

  // ---------- 標籤（hashtag）：打字時先存草稿，離開欄位才拆成陣列 ----------
  const [tagDraft, setTagDraft] = useState<string | null>(null);
  useEffect(() => setTagDraft(null), [product.id]);
  const tagText = tagDraft ?? listing.hashtags.map((t) => `#${t}`).join(" ");
  const commitTags = () => {
    if (tagDraft === null) return;
    onField(
      "hashtags",
      tagDraft
        .split(/[\s,，、]+/)
        .map((t) => t.replace(/^#+/, "").trim())
        .filter(Boolean)
        .filter((t, i, a) => a.indexOf(t) === i)
    );
    setTagDraft(null);
  };

  // ---------- 照片對照 ----------
  const move = (from: number, to: number) => {
    if (to < 0 || to >= photos.length) return;
    const ids = photos.map((p) => p.id);
    const [x] = ids.splice(from, 1);
    ids.splice(to, 0, x);
    onReorder(ids);
  };
  const defects = defectPhotos(photos);

  // ---------- 查價 ----------
  const defaultQuery = searchQuery(listing);
  const [query, setQuery] = useState<string | null>(null);
  const [addUsed, setAddUsed] = useState(true);
  const [aiPrice, setAiPrice] = useState<PriceResponseBody | null>(null);
  const [aiPriceBusy, setAiPriceBusy] = useState(false);
  const [aiPriceErr, setAiPriceErr] = useState<string | null>(null);
  useEffect(() => {
    setQuery(null);
    setAiPrice(null);
    setAiPriceErr(null);
  }, [product.id]);
  const q = (query ?? defaultQuery).trim();
  const stats = priceStats(parsePrices(listing.priceRefs));

  const askAiPrice = async () => {
    if (!q || aiPriceBusy) return;
    setAiPriceBusy(true);
    setAiPriceErr(null);
    const pid = product.id;
    try {
      const res = await postJsonWithRetry<PriceResponseBody>("/api/price", {
        query: q,
        condition: listing.condition || undefined,
      });
      if (pid === product.id) setAiPrice(res);
    } catch (e) {
      setAiPriceErr(errMsg(e));
    } finally {
      setAiPriceBusy(false);
    }
  };

  /** 把 AI 查到的官方原定價（年份）、目前新品價（查詢日期）填進參考價欄位 */
  const applyAiRefs = () => {
    if (!aiPrice) return;
    for (const [k, v] of Object.entries(priceRefFields(aiPrice)) as [keyof Listing, never][]) {
      onField(k, v);
    }
  };

  const saveAiPriceNote = () => {
    if (!aiPrice) return;
    onField(
      "priceNote",
      [listing.priceNote.trim(), priceNoteText(aiPrice, q)].filter(Boolean).join("\n\n")
    );
  };

  // ---------- 商品圖 ----------
  const [imgOpts, setImgOpts] = useState<ProductImageOptions>(() =>
    typeof window === "undefined" ? { layout: "collage", showPrice: true, accent: ACCENTS[0].value } : loadImageOptions()
  );
  const changeImgOpts = (patch: Partial<ProductImageOptions>) => {
    setImgOpts((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(IMAGE_OPTS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [imgErr, setImgErr] = useState<string | null>(null);
  const imgBlobRef = useRef<Blob | null>(null);
  const imgUrlRef = useRef<string | null>(null);

  // 資料或照片變動後稍等一下再重畫預覽
  const imageKey = JSON.stringify([
    photos.map((p) => [p.id, p.role, p.note]),
    listing.title, listing.name, listing.brand, listing.model, listing.size, listing.color,
    listing.condition, listing.conditionNote, listing.accessories, listing.price, listing.originalPrice,
    imgOpts,
  ]);
  useEffect(() => {
    if (photos.length === 0) return;
    let cancelled = false;
    const t = setTimeout(() => {
      renderProductImage(photos, listing, imgOpts)
        .then((blob) => {
          if (cancelled) return;
          imgBlobRef.current = blob;
          setImgErr(null);
          if (imgUrlRef.current) URL.revokeObjectURL(imgUrlRef.current);
          imgUrlRef.current = URL.createObjectURL(blob);
          setImgUrl(imgUrlRef.current);
        })
        .catch((e) => !cancelled && setImgErr(errMsg(e)));
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageKey]);
  useEffect(
    () => () => {
      if (imgUrlRef.current) URL.revokeObjectURL(imgUrlRef.current);
    },
    []
  );

  const baseName = safeFileName(listing.title || listing.name || `商品${index + 1}`);

  const downloadImage = async () => {
    try {
      const blob = imgBlobRef.current ?? (await renderProductImage(photos, listing, imgOpts));
      downloadBlob(blob, `${baseName}_商品圖.jpg`);
    } catch (e) {
      setImgErr(errMsg(e));
    }
  };

  // ---------- 輸出 ----------
  const fullText = listingText(listing, photos);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (what: string, value: string) => {
    if (!value.trim()) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 1500);
    } catch {
      window.prompt("無法自動複製，請手動複製以下內容：", value);
    }
  };

  const [zipping, setZipping] = useState(false);
  const downloadPackage = async () => {
    setZipping(true);
    try {
      const entries = [];
      try {
        const img = await renderProductImage(photos, listing, imgOpts);
        entries.push({ name: "00_商品圖.jpg", data: img });
      } catch {
        // 商品圖失敗就只打包照片
      }
      photos.forEach((p, i) => entries.push({ name: photoFileName(p, i + 1), data: p.file }));
      entries.push({
        name: "上架資料.txt",
        data: `標題：${listing.title}\n分類：${listing.category}\n售價：${formatPrice(listing.price) || "未定"}\n\n${fullText}\n`,
      });
      downloadBlob(await makeZip(entries), `${baseName}.zip`);
    } finally {
      setZipping(false);
    }
  };

  // ---------- 畫面 ----------
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex sm:items-center sm:justify-center sm:p-4" role="dialog" aria-modal>
      <div className="bg-white dark:bg-neutral-950 w-full h-full sm:h-[94vh] sm:max-w-6xl sm:rounded-xl overflow-hidden flex flex-col shadow-2xl">
        {/* 標頭 */}
        <div className="flex items-center gap-2 px-3 sm:px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800">
          <button
            type="button"
            onClick={onPrev}
            disabled={!onPrev}
            className="w-8 h-8 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-30"
            aria-label="上一個商品"
          >
            ‹
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-xs text-neutral-500">
              商品 {index + 1} / {total} · 上架資料
            </div>
            <div className="font-semibold truncate">
              {listing.title || listing.name || "（尚未填寫標題）"}
            </div>
          </div>
          <button
            type="button"
            onClick={onNext}
            disabled={!onNext}
            className="w-8 h-8 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-30"
            aria-label="下一個商品"
          >
            ›
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-1 rounded-md bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 px-3 py-1.5 text-sm font-medium"
          >
            完成
          </button>
        </div>

        {/* 完成度 */}
        <div
          className={`px-3 sm:px-4 py-1.5 text-xs border-b border-neutral-100 dark:border-neutral-900 ${
            missing.length === 0
              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
          }`}
        >
          {missing.length === 0 ? "✓ 上架必填資料都齊了，可以複製文字、下載照片包去上架" : `還缺：${missing.join("、")}`}
        </div>

        <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 sm:p-4">
          {/* AI 填寫 */}
          <div className="rounded-lg bg-violet-50 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-900 p-3 space-y-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onAiFill(false)}
                disabled={aiRunning}
                className="flex-1 min-w-40 rounded-md bg-violet-600 text-white px-3 py-2 text-sm font-semibold disabled:opacity-50 hover:bg-violet-700"
              >
                {product.infoStatus === "running"
                  ? "AI 看照片填資料中…"
                  : product.priceStatus === "running"
                  ? "AI 上網查行情中…"
                  : "🤖 AI 看照片填入空白欄位"}
              </button>
              <button
                type="button"
                onClick={() => onAiFill(true)}
                disabled={aiRunning}
                className="rounded-md border border-violet-300 dark:border-violet-800 text-violet-700 dark:text-violet-300 px-3 py-2 text-sm disabled:opacity-50"
                title="AI 重新判斷，覆蓋 AI 填過的欄位；你手動改過的欄位和照片標記會保留"
              >
                重新填寫
              </button>
            </div>
            <p className="text-xs text-violet-800/80 dark:text-violet-300/80">
              AI 會看這個商品的照片（最多 10 張），填入品名、品牌、型號、規格、品相、描述，並標記每張照片拍的是什麼。標「AI」的欄位請確認一下；你改過的欄位不會被覆蓋。售價、交易方式要自己填。
            </p>
            <label className="flex items-start gap-2 text-xs text-violet-900 dark:text-violet-200">
              <input
                type="checkbox"
                checked={autoPrice}
                onChange={(e) => onAutoPrice(e.target.checked)}
                className="mt-0.5 accent-violet-600"
              />
              <span>
                <span className="font-medium">填完順便查行情</span>
                <span className="block text-violet-800/70 dark:text-violet-300/70">
                  用 AI 認出的品牌型號上網查：官方原定價（含年份）、目前新品價、二手行情，填入空白的參考價並記到查價筆記；售價不會動。每件多 10–20 秒，也會用掉搜尋額度；型號不確定時建議先關掉，確認型號後再到下面按「AI 上網查行情」。
                </span>
              </span>
            </label>
            {product.infoStatus === "error" && (
              <p className="text-xs text-red-600">AI 填寫失敗：{product.infoError}</p>
            )}
            {product.priceStatus === "error" && (
              <p className="text-xs text-red-600">自動查行情失敗：{product.priceError}</p>
            )}
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-start">
            {/* ================= 左欄：照片對照、商品圖 ================= */}
            <div className="space-y-4">
              <Section
                step="1"
                title="照片與品相對照"
                right={<span className="text-xs text-neutral-500">{photos.length} 張，依上架順序</span>}
              >
                <p className="text-xs text-neutral-500">
                  上傳到各平台時照這個順序；第 1 張是封面。每張標記拍的是什麼，瑕疵照寫位置，品相說明和描述會自動對照「第幾張」。下載照片包時檔名也會是「01_正面.jpg」這樣。
                </p>
                <ol className="space-y-2">
                  {photos.map((p, i) => (
                    <li
                      key={p.id}
                      className={`flex gap-2 items-start rounded-md p-1.5 ${
                        p.role === "瑕疵" ? "bg-red-50 dark:bg-red-950/30" : "bg-neutral-50 dark:bg-neutral-900"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onZoom(p.id)}
                        className="relative w-16 h-16 flex-shrink-0 rounded overflow-hidden bg-neutral-200 dark:bg-neutral-800"
                        title="放大檢視"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.previewUrl} alt={p.name} className="w-full h-full object-cover" />
                        <span className="absolute top-0 left-0 min-w-5 h-5 px-1 rounded-br bg-black/70 text-white text-[11px] font-bold flex items-center justify-center">
                          {i + 1}
                        </span>
                        {i === 0 && (
                          <span className="absolute bottom-0 inset-x-0 bg-blue-600/90 text-white text-[10px] text-center">
                            封面
                          </span>
                        )}
                      </button>
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex gap-1">
                          <select
                            value={p.role ?? ""}
                            onChange={(e) => onPhoto(p.id, { role: e.target.value as PhotoRole })}
                            className={`${inputCls} py-1 ${p.role ? "" : "text-neutral-400"}`}
                            aria-label={`第 ${i + 1} 張照片拍的是`}
                          >
                            <option value="" disabled>
                              這張拍的是…
                            </option>
                            {PHOTO_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        </div>
                        <input
                          className={`${inputCls} py-1`}
                          value={p.note ?? ""}
                          placeholder={p.role === "瑕疵" ? "瑕疵位置與狀況，例：左下角刮痕" : "補充說明（可空白）"}
                          onChange={(e) => onPhoto(p.id, { note: e.target.value })}
                        />
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          onClick={() => move(i, i - 1)}
                          disabled={i === 0}
                          className="w-7 h-6 rounded text-xs hover:bg-neutral-200 dark:hover:bg-neutral-800 disabled:opacity-25"
                          aria-label="往前"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          onClick={() => move(i, i + 1)}
                          disabled={i === photos.length - 1}
                          className="w-7 h-6 rounded text-xs hover:bg-neutral-200 dark:hover:bg-neutral-800 disabled:opacity-25"
                          aria-label="往後"
                        >
                          ▼
                        </button>
                        {i > 0 && (
                          <button
                            type="button"
                            onClick={() => move(i, 0)}
                            className="w-7 h-6 rounded text-[10px] text-blue-600 hover:bg-neutral-200 dark:hover:bg-neutral-800"
                            title="設為封面"
                          >
                            封面
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </Section>

              <Section step="2" title="商品圖（放上重要資訊）">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <div className="flex rounded-md border border-neutral-300 dark:border-neutral-700 overflow-hidden">
                    {(
                      [
                        ["collage", "拼貼"],
                        ["single", "單張"],
                      ] as [ImageLayout, string][]
                    ).map(([v, t]) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => changeImgOpts({ layout: v })}
                        className={`px-3 py-1 ${
                          imgOpts.layout === v
                            ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                            : ""
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={imgOpts.showPrice}
                      onChange={(e) => changeImgOpts({ showPrice: e.target.checked })}
                    />
                    顯示價格
                  </label>
                  <div className="flex items-center gap-1.5">
                    {ACCENTS.map((a) => (
                      <button
                        key={a.value}
                        type="button"
                        onClick={() => changeImgOpts({ accent: a.value })}
                        className={`w-6 h-6 rounded-full ${
                          imgOpts.accent === a.value ? "ring-2 ring-offset-2 ring-neutral-500 dark:ring-offset-neutral-950" : ""
                        }`}
                        style={{ background: a.value }}
                        aria-label={`主色：${a.label}`}
                        title={a.label}
                      />
                    ))}
                  </div>
                </div>
                <p className="text-xs text-neutral-500">
                  圖上會放：封面照（拼貼時加上瑕疵、吊牌等特寫並標示第幾張）、品相、標題、品牌型號尺寸、附件與品相說明、售價。改左右的資料會自動更新。
                </p>
                <div className="aspect-square rounded-md overflow-hidden bg-neutral-100 dark:bg-neutral-900 flex items-center justify-center">
                  {imgUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={imgUrl} alt="商品圖預覽" className="w-full h-full object-contain" />
                  ) : (
                    <span className="text-xs text-neutral-400">{imgErr ? `產生失敗：${imgErr}` : "產生中…"}</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={downloadImage}
                  disabled={!imgUrl}
                  className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-sm font-medium disabled:opacity-50"
                >
                  ⬇️ 下載商品圖（1080×1080）
                </button>
              </Section>
            </div>

            {/* ================= 右欄：欄位 ================= */}
            <div className="space-y-4">
              <Section step="3" title="基本資料">
                <label className="block">
                  {label("上架標題", "title", `${listing.title.length} 字（建議 40 字內）`)}
                  <input
                    className={inputCls}
                    value={listing.title}
                    placeholder="品牌 + 型號/品名 + 規格 + 品相，例：大同電鍋 10人份 綠色 近全新"
                    onChange={(e) => onField("title", e.target.value)}
                  />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {text("name", "品名", { placeholder: "例：電鍋" })}
                  <label className="block">
                    {label("分類", "category")}
                    <select
                      className={inputCls}
                      value={listing.category}
                      onChange={(e) => onField("category", e.target.value)}
                    >
                      <option value="">請選擇</option>
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                  {text("brand", "品牌", { placeholder: "例：大同" })}
                  {text("model", "型號／系列", { placeholder: "例：TAC-10L" })}
                  {text("size", "尺寸／規格", { placeholder: "例：10人份、M、24吋" })}
                  {text("color", "顏色")}
                  {text("material", "材質")}
                  {text("quantity", "數量", { numeric: true })}
                </div>
              </Section>

              <Section step="4" title="品相">
                <div className="flex flex-wrap gap-1.5">
                  {CONDITIONS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      onClick={() => onField("condition", listing.condition === c.value ? "" : c.value)}
                      title={c.hint}
                      className={`rounded-full border px-3 py-1 text-sm ${
                        listing.condition === c.value
                          ? "bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-900 dark:border-white"
                          : "border-neutral-300 dark:border-neutral-700"
                      }`}
                    >
                      {c.value}
                    </button>
                  ))}
                  {aiTag("condition")}
                </div>
                {listing.condition && (
                  <p className="text-xs text-neutral-500">
                    {CONDITIONS.find((c) => c.value === listing.condition)?.hint}
                  </p>
                )}
                <label className="block">
                  {label("品相說明", "conditionNote")}
                  <textarea
                    className={`${inputCls} min-h-16`}
                    value={listing.conditionNote}
                    placeholder="使用痕跡、瑕疵位置，例：鍋蓋邊緣輕微刮痕，內鍋無損"
                    onChange={(e) => onField("conditionNote", e.target.value)}
                  />
                </label>
                <div className="text-xs rounded-md bg-neutral-50 dark:bg-neutral-900 px-2.5 py-2">
                  <span className="font-medium">對照照片：</span>
                  {defects.length > 0 ? (
                    <span className="text-red-700 dark:text-red-400">瑕疵請見 {defects.join("、")}</span>
                  ) : (
                    <span className="text-neutral-500">沒有標記為「瑕疵」的照片（在左邊「照片與品相對照」標記）</span>
                  )}
                </div>
                {text("accessories", "附件", { placeholder: "例：原廠盒、說明書、充電線" })}
              </Section>

              <Section step="5" title="價格與查價">
                <div className="grid grid-cols-3 gap-3">
                  {text("purchased", "購入時間", { placeholder: "例：2022 年" })}
                  {text("originalPrice", "原價", { numeric: true, placeholder: "$", hint: "刊登顯示" })}
                  <label className="block">
                    {label("售價", "price")}
                    <input
                      className={`${inputCls} font-semibold ${listing.price ? "" : "border-amber-400"}`}
                      value={listing.price}
                      inputMode="numeric"
                      placeholder="$"
                      onChange={(e) => onField("price", e.target.value)}
                    />
                  </label>
                </div>

                {/* 查到的參考價：每個價格都記年份／日期，才知道是不是舊資料 */}
                <div className="rounded-md bg-neutral-50 dark:bg-neutral-900 p-3 space-y-2.5">
                  <div className="text-xs font-medium">📌 查到的參考價（記下年份，才知道是不是舊價格）</div>
                  <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-x-3 gap-y-2.5">
                    {text("officialPrice", "官方原定價", { numeric: true, placeholder: "$", hint: "上市時的建議售價" })}
                    <label className="block">
                      {label("定價年份")}
                      <input
                        className={inputCls}
                        value={listing.officialPriceYear}
                        inputMode="numeric"
                        placeholder="例：2021"
                        onChange={(e) => onField("officialPriceYear", e.target.value)}
                      />
                    </label>
                    <label className="block">
                      {label("目前新品價", undefined, "現在通路賣多少")}
                      <input
                        className={`${inputCls} ${listing.discontinued ? "opacity-50" : ""}`}
                        value={listing.newPrice}
                        inputMode="numeric"
                        placeholder={listing.discontinued ? "已停產" : "$"}
                        onChange={(e) => onField("newPrice", e.target.value)}
                      />
                    </label>
                    <label className="block">
                      {label("查詢日期")}
                      <input
                        className={inputCls}
                        type="date"
                        value={listing.newPriceDate}
                        onChange={(e) => onField("newPriceDate", e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={listing.discontinued}
                        onChange={(e) => onField("discontinued", e.target.checked)}
                      />
                      已停產（買不到全新品）
                    </label>
                    {(() => {
                      const y = Number(listing.officialPriceYear);
                      const age = y >= 1950 ? new Date().getFullYear() - y : NaN;
                      return age >= 2 ? (
                        <span className="text-amber-700 dark:text-amber-400">
                          原定價是 {age} 年前的價格，買家可能會拿現在的新品價比較
                        </span>
                      ) : null;
                    })()}
                  </div>
                  {(formatPrice(listing.officialPrice) || formatPrice(listing.newPrice)) && (
                    <div className="flex flex-wrap gap-2 text-xs">
                      <span className="text-neutral-500 self-center">刊登的「原價」要用：</span>
                      {formatPrice(listing.officialPrice) && (
                        <button
                          type="button"
                          onClick={() => onField("originalPrice", listing.officialPrice)}
                          className={`rounded border px-2 py-0.5 ${
                            listing.originalPrice === listing.officialPrice
                              ? "bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-900"
                              : "border-neutral-300 dark:border-neutral-700"
                          }`}
                        >
                          官方原定價 {formatPrice(listing.officialPrice)}
                          {listing.officialPriceYear && `（${listing.officialPriceYear}）`}
                        </button>
                      )}
                      {formatPrice(listing.newPrice) && (
                        <button
                          type="button"
                          onClick={() => onField("originalPrice", listing.newPrice)}
                          className={`rounded border px-2 py-0.5 ${
                            listing.originalPrice === listing.newPrice
                              ? "bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-900"
                              : "border-neutral-300 dark:border-neutral-700"
                          }`}
                        >
                          目前新品價 {formatPrice(listing.newPrice)}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="rounded-md border border-dashed border-neutral-300 dark:border-neutral-700 p-3 space-y-2">
                  <div className="text-xs font-medium">🔍 到各平台搜尋行情（開新分頁）</div>
                  <div className="flex gap-2 items-center">
                    <input
                      className={inputCls}
                      value={query ?? defaultQuery}
                      placeholder="搜尋字：品牌 + 型號／品名"
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                      <input type="checkbox" checked={addUsed} onChange={(e) => setAddUsed(e.target.checked)} />
                      加「二手」
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {PLATFORMS.map((p) => {
                      const qq = addUsed && p.kind !== "new" ? `${q} 二手` : q;
                      return (
                        <a
                          key={p.id}
                          href={q ? p.url(qq) : undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-disabled={!q}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium border ${
                            p.kind === "new"
                              ? "border-sky-300 text-sky-700 dark:border-sky-800 dark:text-sky-300"
                              : p.kind === "web"
                              ? "border-neutral-300 dark:border-neutral-700"
                              : "border-orange-300 text-orange-700 dark:border-orange-800 dark:text-orange-300"
                          } ${q ? "hover:bg-neutral-50 dark:hover:bg-neutral-900" : "pointer-events-none opacity-40"}`}
                        >
                          {p.label} ↗
                        </a>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-neutral-500">
                    橘色是二手行情、藍色是新品價（不加「二手」）。各找 5 個最像的，把價格記在下面。
                  </p>

                  <button
                    type="button"
                    onClick={askAiPrice}
                    disabled={!q || aiPriceBusy}
                    className="w-full rounded-md bg-amber-500 text-white px-3 py-2 text-sm font-semibold disabled:opacity-50 hover:bg-amber-600"
                  >
                    {aiPriceBusy ? "AI 搜尋行情中…（約 10–20 秒）" : "🤖 AI 上網查行情"}
                  </button>
                  {aiPriceErr && <p className="text-xs text-red-600">查行情失敗：{aiPriceErr}</p>}
                  {aiPrice && (
                    <div className="rounded-md bg-amber-50 dark:bg-amber-950/30 p-2.5 space-y-1.5 text-sm">
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                        <span>
                          官方原定價：
                          <b>{aiPrice.officialPrice ? `$${aiPrice.officialPrice}` : "查不到"}</b>
                          {aiPrice.officialPriceYear && `（${aiPrice.officialPriceYear} 年）`}
                        </span>
                        <span>
                          目前新品價：
                          <b>{aiPrice.newPrice ? `$${aiPrice.newPrice}` : aiPrice.discontinued ? "已停產" : "查不到"}</b>
                        </span>
                        {(aiPrice.low || aiPrice.high) && (
                          <span>
                            二手：<b>{aiPrice.low ? `$${aiPrice.low}` : "?"}–{aiPrice.high ? `$${aiPrice.high}` : "?"}</b>
                          </span>
                        )}
                        {aiPrice.suggested && (
                          <span>
                            建議上架：<b className="text-amber-700 dark:text-amber-300">${aiPrice.suggested}</b>
                          </span>
                        )}
                      </div>
                      <p className="text-xs leading-relaxed">{aiPrice.summary}</p>
                      {aiPrice.sources.length > 0 && (
                        <ul className="text-[11px] space-y-0.5">
                          {aiPrice.sources.map((s) => (
                            <li key={s.uri} className="truncate">
                              <a href={s.uri} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">
                                {s.title || s.uri}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        {aiPrice.suggested && (
                          <button
                            type="button"
                            onClick={() => onField("price", String(aiPrice.suggested))}
                            className="rounded bg-amber-600 text-white px-2 py-1 text-xs"
                          >
                            套用建議價 ${aiPrice.suggested}
                          </button>
                        )}
                        {(aiPrice.officialPrice || aiPrice.newPrice || aiPrice.discontinued) && (
                          <button
                            type="button"
                            onClick={applyAiRefs}
                            className="rounded border border-amber-400 px-2 py-1 text-xs"
                          >
                            填入參考價（原定價＋年份、新品價＋日期）
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={saveAiPriceNote}
                          className="rounded border border-amber-400 px-2 py-1 text-xs"
                        >
                          存到查價筆記
                        </button>
                      </div>
                      <p className="text-[10px] text-neutral-500">
                        {aiPrice.checkedAt} 查詢。AI 整理的行情僅供參考，請點來源或上面的平台按鈕確認。
                      </p>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
                  <label className="block">
                    {label("查到的二手價", "priceRefs", "空格或逗號分隔")}
                    <input
                      className={inputCls}
                      value={listing.priceRefs}
                      placeholder="例：600 750 800 650 1200"
                      onChange={(e) => {
                        onField("priceRefs", e.target.value);
                        if (!listing.priceRefsDate && e.target.value.trim()) onField("priceRefsDate", today());
                      }}
                    />
                  </label>
                  <label className="block">
                    {label("查詢日期")}
                    <input
                      className={inputCls}
                      type="date"
                      value={listing.priceRefsDate}
                      onChange={(e) => onField("priceRefsDate", e.target.value)}
                    />
                  </label>
                </div>
                {stats && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs rounded-md bg-neutral-50 dark:bg-neutral-900 px-2.5 py-2">
                    <span>{stats.count} 筆 · ${stats.min}–${stats.max}</span>
                    <span>
                      中間價{stats.count >= 3 ? "（去掉最貴）" : ""}：<b>${Math.round(stats.median)}</b>
                    </span>
                    <span>
                      建議（+10% 留殺價空間）：<b className="text-emerald-700 dark:text-emerald-400">${stats.suggested}</b>
                    </span>
                    <button
                      type="button"
                      onClick={() => onField("price", String(stats.suggested))}
                      className="rounded bg-emerald-600 text-white px-2 py-0.5"
                    >
                      套用為售價
                    </button>
                  </div>
                )}
                <label className="block">
                  {label("查價筆記", "priceNote")}
                  <textarea
                    className={`${inputCls} min-h-14 text-xs`}
                    value={listing.priceNote}
                    placeholder="例：蝦皮同款含盒 $800 左右；新品 $2,490"
                    onChange={(e) => onField("priceNote", e.target.value)}
                  />
                </label>
              </Section>

              <Section step="6" title="交易方式">
                <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                  {SHIPPING_OPTIONS.map((s) => (
                    <label key={s} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={listing.shipping.includes(s)}
                        onChange={(e) =>
                          onField(
                            "shipping",
                            e.target.checked
                              ? SHIPPING_OPTIONS.filter((o) => o === s || listing.shipping.includes(o))
                              : listing.shipping.filter((o) => o !== s)
                          )
                        }
                      />
                      {s}
                    </label>
                  ))}
                </div>
                {listing.shipping.includes("面交") && text("meetup", "面交地點", { placeholder: "例：捷運古亭站、平日晚上" })}
                <button
                  type="button"
                  onClick={() => saveSellerDefaults(listing)}
                  className="text-xs text-blue-600 underline"
                  title="之後新的商品會預設帶入這組交易方式與面交地點"
                >
                  記住為預設（新商品自動帶入）
                </button>
              </Section>

              <Section step="7" title="描述與標籤">
                <label className="block">
                  {label("商品描述", "description")}
                  <textarea
                    className={`${inputCls} min-h-24`}
                    value={listing.description}
                    placeholder="特色、使用狀況、適合誰"
                    onChange={(e) => onField("description", e.target.value)}
                  />
                </label>
                <label className="block">
                  {label("標籤 hashtag", "hashtags", "空格分隔")}
                  <input
                    className={inputCls}
                    value={tagText}
                    placeholder="#大同電鍋 #二手家電"
                    onChange={(e) => setTagDraft(e.target.value)}
                    onBlur={commitTags}
                  />
                </label>
              </Section>

              <Section step="8" title="上架">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => copy("title", listing.title)}
                    disabled={!listing.title.trim()}
                    className="rounded-md border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-sm disabled:opacity-50"
                  >
                    {copied === "title" ? "✓ 已複製" : "📋 複製標題"}
                  </button>
                  <button
                    type="button"
                    onClick={() => copy("text", fullText)}
                    className="rounded-md border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-sm"
                  >
                    {copied === "text" ? "✓ 已複製" : "📋 複製描述全文"}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={downloadPackage}
                  disabled={zipping}
                  className="w-full rounded-md bg-emerald-600 text-white px-3 py-2.5 text-sm font-semibold disabled:opacity-50 hover:bg-emerald-700"
                >
                  {zipping ? "打包中…" : "📦 下載上架包（商品圖 + 依序命名的照片 + 上架資料.txt）"}
                </button>
                <details className="text-xs">
                  <summary className="cursor-pointer text-neutral-500">預覽描述全文</summary>
                  <pre className="mt-2 whitespace-pre-wrap rounded-md bg-neutral-50 dark:bg-neutral-900 p-2.5 font-sans leading-relaxed">
                    {fullText || "（還沒有內容）"}
                  </pre>
                </details>
              </Section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
