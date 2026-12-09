"use client";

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
}) {
  const { info, infoStatus } = product;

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
          onClick={onDissolve}
          className="text-xs text-neutral-500 underline"
          title="照片放回未分類"
        >
          拆散
        </button>
      </div>

      {/* 照片在左、商品資訊在右：辨識結果和照片可以一起對照 */}
      <div className="flex items-stretch">
        <div className="w-[55%] sm:w-80 flex-shrink-0 p-2 grid grid-cols-2 sm:grid-cols-3 gap-2 content-start border-r border-neutral-100 dark:border-neutral-800">
          {photos.map((photo) => (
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
            />
          ))}
        </div>

        <div className="flex-1 min-w-0 p-3 text-sm">
          {infoStatus === "done" && info ? (
            <div className="flex flex-col gap-2">
              <div className="font-medium text-base leading-snug break-words">
                {info.name}
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-neutral-500">品牌</dt>
                <dd className="break-words">{info.brand?.trim() || "—"}</dd>
                <dt className="text-neutral-500">分類</dt>
                <dd>{info.category || "其他"}</dd>
                <dt className="text-neutral-500">信心</dt>
                <dd className="flex items-center gap-2">
                  <span className="h-1.5 flex-1 max-w-24 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                    <span
                      className="block h-full bg-emerald-500"
                      style={{ width: `${Math.round(info.confidence * 100)}%` }}
                    />
                  </span>
                  <span className="tabular-nums text-neutral-500">
                    {(info.confidence * 100).toFixed(0)}%
                  </span>
                </dd>
              </dl>
              <label className="mt-1 inline-flex items-center gap-2 cursor-pointer self-start text-xs">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={onToggleChecked}
                  className="w-4 h-4 accent-emerald-600"
                  aria-label={`選 ${info.name}`}
                />
                {checked ? "已選" : "選取這個商品"}
              </label>
            </div>
          ) : infoStatus === "running" ? (
            <span className="text-blue-600 animate-pulse">辨識商品資訊中…</span>
          ) : infoStatus === "error" ? (
            <span className="text-red-600 text-xs break-words">
              辨識失敗：{product.infoError}
            </span>
          ) : (
            <span className="text-neutral-400 text-xs">尚未辨識商品資訊</span>
          )}
        </div>
      </div>
    </div>
  );
}
