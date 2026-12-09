// 照片辨識結果的自動保存（localStorage）。
//
// 只保存「已辨識完成」的照片：辨識結果 + 小縮圖 + 勾選狀態。
// 原始照片太大不保存，所以還沒辨識的照片在重新整理後不會留下。

import type { PhotoState, RecognizedItem } from "@/lib/types";

const KEY = "photo-recognition:v1";

interface SavedPhoto {
  id: string;
  thumbnail?: string;
  items: RecognizedItem[];
}

interface SavedState {
  photos: SavedPhoto[];
  selected: string[];
}

export function loadPhotoState(): { photos: PhotoState[]; selected: Set<string> } {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { photos: [], selected: new Set() };
    const saved = JSON.parse(raw) as SavedState;
    const photos: PhotoState[] = (saved.photos ?? []).map((p) => ({
      id: p.id,
      previewUrl: p.thumbnail ?? "",
      thumbnail: p.thumbnail,
      status: "done",
      items: p.items,
    }));
    return { photos, selected: new Set(saved.selected ?? []) };
  } catch {
    return { photos: [], selected: new Set() };
  }
}

export function savePhotoState(photos: PhotoState[], selected: Set<string>): void {
  const done = photos.filter((p) => p.status === "done" && p.items);
  const doneIds = new Set(done.map((p) => p.id));
  const state: SavedState = {
    photos: done.map((p) => ({ id: p.id, thumbnail: p.thumbnail, items: p.items! })),
    selected: [...selected].filter((key) => doneIds.has(key.slice(0, key.lastIndexOf(":")))),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // 空間不足：改成不存縮圖，至少保住辨識結果
    try {
      state.photos = state.photos.map(({ id, items }) => ({ id, items }));
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      // 仍然失敗就放棄，不影響畫面操作
    }
  }
}
