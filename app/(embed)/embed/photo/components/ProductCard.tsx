"use client";

import { defectPhotos, formatPrice, missingFields } from "@/lib/listing";
import type { Photo, Product } from "@/lib/types";
import { PhotoTile } from "./PhotoTile";

export function ProductCard({
  product,
  index,
  photos,
  selectedPhotos,
  movableCount,
  checked,
  photoErrors,
  onToggleChecked,
  onMoveSelectedHere,
  onDissolve,
  onRemovePhoto,
  onTogglePhoto,
  onZoom,
  onEdit,
}: {
  product: Product;
  index: number;
  photos: Photo[];
  selectedPhotos: Set<string>;
  /** 已勾選、且不在這個商品裡的照片數 */
  movableCount: number;
  checked: boolean;
  photoErrors: Record<string, string>;
  onToggleChecked: () => void;
  onMoveSelectedHere: () => void;
  onDissolve: () => void;
  onRemovePhoto: (photoId: string) => void;
  onTogglePhoto: (photoId: string) => void;
  onZoom: (photoId: string) => void;
  /** 打開上架資料編輯 */
  onEdit: () => void;
}) {
  const { info, infoStatus, listing } = product;
  const missing = missingFields(listing);
  const defects = defectPhotos(photos);
  const title = listing?.title.trim() || info?.name || "";
  const price = formatPrice(listing?.price ?? "");

  return (
    <div
      className={`rounded-lg border overflow-hidden ${
        checked
          ? "border-emerald-500 dark:border-emerald-600"
          : "border-neutral-200 dark:border-neutral-800"
      }`}
    >
      <div className="bg-neutral-50 dark:bg-neutral-900 px-3 py-2 flex items-center gap-2 text-sm">
        <span className="font-medium">商品 {index + 1}</span>
        <span
          className={`text-[10px] px-1.5 py-0.5 rounded ${
            product.source === "ai"
              ? "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300"
              : "bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
          }`}
        >
          {product.source === "ai" ? "AI 分類" : "手動"}
        </span>
        <span className="text-neutral-500 text-xs">{photos.length} 張</span>
        <span className="flex-1" />
        {movableCount > 0 && (
          <button
            type="button"
            onClick={onMoveSelectedHere}
            className="text-xs rounded bg-blue-600 text-white px-2 py-1 hover:bg-blue-700"
          >
            ＋ 移入已選 ({movableCount})
          </button>
        )}
        <button
          type="button"
          onClick={onEdit}
          className="text-xs rounded bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 px-2 py-1 font-medium"
        >
          📝 上架資料
        </button>
        <button
          type="button"
          onClick={onDissolve}
          className="text-xs text-neutral-500 underline"
          title="照片放回未分類"
        >
          拆散
        </button>
      </div>

      <div className="px-3 py-2 text-sm border-b border-neutral-100 dark:border-neutral-800 min-h-10 flex items-center">
        {infoStatus === "done" && info ? (
          <label className="flex items-center gap-3 w-full cursor-pointer">
            <input
              type="checkbox"
              checked={checked}
              onChange={onToggleChecked}
              className="w-4 h-4 accent-emerald-600 flex-shrink-0"
              aria-label={`選 ${title}`}
            />
            <span className="flex-1 min-w-0">
              <span className="font-medium">{title}</span>
              {!listing?.title.trim() && info.brand?.trim() && (
                <span className="text-neutral-500">（{info.brand.trim()}）</span>
              )}
            </span>
            {listing?.condition && (
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 flex-shrink-0">
                {listing.condition}
              </span>
            )}
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 flex-shrink-0">
              {listing?.category || info.category || "其他"}
            </span>
            {price ? (
              <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums flex-shrink-0">
                {price}
              </span>
            ) : (
              <span className="text-xs text-neutral-500 tabular-nums flex-shrink-0">
                {(info.confidence * 100).toFixed(0)}%
              </span>
            )}
          </label>
        ) : infoStatus === "running" ? (
          <span className="text-blue-600 animate-pulse">AI 看照片填上架資料中…</span>
        ) : infoStatus === "error" ? (
          <span className="text-red-600 text-xs truncate" title={product.infoError}>
            AI 填寫失敗：{product.infoError}
          </span>
        ) : (
          <span className="text-neutral-400 text-xs">尚未填寫上架資料（按上方 AI 按鈕或「📝 上架資料」）</span>
        )}
      </div>

      {(listing || infoStatus === "done") && (
        <button
          type="button"
          onClick={onEdit}
          className={`w-full text-left px-3 py-1.5 text-xs border-b border-neutral-100 dark:border-neutral-800 ${
            missing.length === 0
              ? "text-emerald-700 dark:text-emerald-400"
              : "text-amber-700 dark:text-amber-400"
          }`}
        >
          {missing.length === 0 ? "✓ 上架資料齊全" : `還缺：${missing.join("、")}`}
          {defects.length > 0 && (
            <span className="text-red-600 dark:text-red-400"> · 瑕疵見{defects.map((d) => d.replace(/（.*）/, "")).join("、")}</span>
          )}
          <span className="text-neutral-400"> · 點這裡編輯 ›</span>
        </button>
      )}

      <div className="p-2 grid grid-cols-4 sm:grid-cols-6 gap-2">
        {photos.map((photo, i) => (
          <PhotoTile
            key={photo.id}
            photo={photo}
            selected={selectedPhotos.has(photo.id)}
            busy={false}
            error={photoErrors[photo.id]}
            onToggle={() => onTogglePhoto(photo.id)}
            onRemove={() => onRemovePhoto(photo.id)}
            removeLabel="移出此商品"
            onZoom={() => onZoom(photo.id)}
            badge={{ n: i + 1, role: photo.role, defect: photo.role === "瑕疵" }}
          />
        ))}
      </div>
    </div>
  );
}
