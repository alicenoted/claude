"use client";

import type { Photo } from "@/lib/types";

export function PhotoTile({
  photo,
  selected,
  busy,
  error,
  onToggle,
  onRemove,
  removeLabel,
  onZoom,
  badge,
}: {
  photo: Photo;
  selected: boolean;
  /** AI 分類進行中：暫時不能勾選 */
  busy: boolean;
  error?: string;
  onToggle: () => void;
  onRemove: () => void;
  removeLabel: string;
  onZoom: () => void;
  /** 商品裡的照片：上架順序與角色（照片與品相對照） */
  badge?: { n: number; role?: string; defect?: boolean };
}) {
  return (
    <div
      role="checkbox"
      aria-checked={selected}
      aria-disabled={busy}
      tabIndex={busy ? -1 : 0}
      title={photo.folder ? `${photo.folder}/${photo.name}` : photo.name}
      onClick={() => !busy && onToggle()}
      onKeyDown={(e) => {
        if (busy) return;
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          onToggle();
        }
      }}
      className={`relative aspect-square rounded-md overflow-hidden bg-neutral-100 dark:bg-neutral-900 group select-none ${
        busy ? "cursor-wait" : "cursor-pointer"
      } ${
        selected
          ? "ring-3 ring-blue-600 ring-offset-1 ring-offset-white dark:ring-offset-neutral-950"
          : ""
      }`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photo.previewUrl}
        alt={photo.name}
        loading="lazy"
        draggable={false}
        className={`absolute inset-0 w-full h-full object-cover transition-opacity ${
          selected ? "opacity-80" : ""
        }`}
      />

      <span
        className={`absolute top-1 left-1 w-5 h-5 rounded-full border-2 flex items-center justify-center text-[11px] font-bold ${
          selected
            ? "bg-blue-600 border-blue-600 text-white"
            : "bg-black/30 border-white/90 text-transparent"
        }`}
        aria-hidden
      >
        ✓
      </span>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/60 text-white text-xs flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity"
        aria-label={removeLabel}
        title={removeLabel}
      >
        ✕
      </button>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onZoom();
        }}
        className="absolute bottom-1 right-1 w-6 h-6 rounded-full bg-black/60 text-white text-[11px] flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity"
        aria-label="放大檢視"
        title="放大檢視"
      >
        🔍
      </button>

      {badge && !error && (
        <span
          className={`absolute bottom-1 left-1 max-w-[calc(100%-2.25rem)] truncate rounded px-1 py-px text-[10px] font-medium text-white ${
            badge.defect ? "bg-red-600/90" : "bg-black/60"
          }`}
        >
          {badge.n}
          {badge.role ? ` ${badge.role}` : ""}
        </span>
      )}

      {busy && (
        <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
          <span className="px-1.5 py-0.5 rounded bg-blue-600/90 text-white text-[10px] animate-pulse">
            AI 分類中
          </span>
        </div>
      )}

      {error && (
        <div
          className="absolute inset-x-0 bottom-0 px-1 py-0.5 text-[9px] bg-red-600/90 text-white truncate"
          title={error}
        >
          {error}
        </div>
      )}
    </div>
  );
}
