// 產生上架用的商品圖（1080×1080 正方形，蝦皮／旋轉拍賣的縮圖都是正方形）：
// 上方是照片（單張或拼貼），下方資訊欄放標題、品相、規格、售價等重要資訊。
// 全部在瀏覽器用 canvas 畫，不需要上傳。

import { formatPrice } from "@/lib/listing";
import type { Listing, Photo } from "@/lib/types";

export type ImageLayout = "single" | "collage";

export interface ProductImageOptions {
  layout: ImageLayout;
  showPrice: boolean;
  /** 主色（品相標籤、價格） */
  accent: string;
}

export const ACCENTS = [
  { label: "橘", value: "#ea580c" },
  { label: "紅", value: "#dc2626" },
  { label: "綠", value: "#059669" },
  { label: "藍", value: "#2563eb" },
  { label: "黑", value: "#171717" },
];

const SIZE = 1080;
const PHOTO_H = 740;
const PAD = 44;
const FONT = `"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", "Heiti TC", system-ui, sans-serif`;

/** 拼貼的小圖優先放這些角色（買家最想看的） */
const THUMB_PRIORITY = ["瑕疵", "標籤吊牌", "型號序號", "尺寸標", "背面", "細節", "配件包裝", "側面"];

async function loadBitmap(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file);
}

/** 等比裁切填滿（object-fit: cover） */
function drawCover(
  ctx: CanvasRenderingContext2D,
  img: ImageBitmap,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (img.width - sw) / 2;
  const sy = (img.height - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

/** 中英混排的換行：逐字量寬度，英數單字盡量不拆 */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const tokens = text.match(/[A-Za-z0-9.\-+/']+|\s+|./gu) ?? [];
  const lines: string[] = [];
  let line = "";
  for (const t of tokens) {
    const tryLine = line + t;
    if (ctx.measureText(tryLine).width <= maxWidth || line === "") {
      line = tryLine;
      continue;
    }
    lines.push(line.trimEnd());
    line = t.trimStart();
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && line) lines.push(line.trimEnd());
  // 超過行數：最後一行加刪節號
  const used = lines.join("").replace(/\s/g, "").length;
  if (used < text.replace(/\s/g, "").length && lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last && ctx.measureText(last + "…").width > maxWidth) last = last.slice(0, -1);
    lines[lines.length - 1] = last + "…";
  }
  return lines;
}

function ellipsis(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t && ctx.measureText(t + "…").width > maxWidth) t = t.slice(0, -1);
  return t + "…";
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 圖上的小標籤（拼貼小圖的角色、品相） */
function pill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  opts: { bg: string; fg: string; size: number; padX?: number; h?: number }
): number {
  ctx.font = `700 ${opts.size}px ${FONT}`;
  const padX = opts.padX ?? Math.round(opts.size * 0.6);
  const h = opts.h ?? Math.round(opts.size * 1.7);
  const w = ctx.measureText(text).width + padX * 2;
  ctx.fillStyle = opts.bg;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = opts.fg;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + padX, y + h / 2 + 1);
  ctx.textBaseline = "alphabetic";
  return w;
}

function pickThumbs(photos: Photo[], count: number): Photo[] {
  const rest = photos.slice(1);
  const ranked = [...rest].sort((a, b) => {
    const ra = THUMB_PRIORITY.indexOf(a.role ?? "");
    const rb = THUMB_PRIORITY.indexOf(b.role ?? "");
    return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
  });
  // 維持上架順序，讓圖上的「第 n 張」和實際上傳順序一致
  return ranked.slice(0, count).sort((a, b) => rest.indexOf(a) - rest.indexOf(b));
}

/**
 * 畫商品圖。photos 是依上架順序排好的照片（第 1 張是封面）。
 */
export async function renderProductImage(
  photos: Photo[],
  listing: Listing,
  opts: ProductImageOptions
): Promise<Blob> {
  if (photos.length === 0) throw new Error("沒有照片");
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("瀏覽器不支援 canvas");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, SIZE, SIZE);

  // ---------- 照片區 ----------
  const thumbs = opts.layout === "collage" ? pickThumbs(photos, 3) : [];
  const cover = await loadBitmap(photos[0].file);
  try {
    if (thumbs.length === 0) {
      drawCover(ctx, cover, 0, 0, SIZE, PHOTO_H);
    } else {
      const gap = 6;
      const thumbW = 340;
      const mainW = SIZE - thumbW - gap;
      drawCover(ctx, cover, 0, 0, mainW, PHOTO_H);
      const th = (PHOTO_H - gap * (thumbs.length - 1)) / thumbs.length;
      for (let i = 0; i < thumbs.length; i++) {
        const p = thumbs[i];
        const y = i * (th + gap);
        const bmp = await loadBitmap(p.file);
        try {
          drawCover(ctx, bmp, mainW + gap, y, thumbW, th);
        } finally {
          bmp.close();
        }
        const n = photos.indexOf(p) + 1;
        const tag = `${n}｜${p.role ?? "照片"}${p.role === "瑕疵" && p.note?.trim() ? `：${p.note.trim()}` : ""}`;
        ctx.font = `700 24px ${FONT}`;
        pill(ctx, ellipsis(ctx, tag, thumbW - 50), mainW + gap + 10, y + th - 52, {
          bg: p.role === "瑕疵" ? "rgba(220,38,38,0.92)" : "rgba(0,0,0,0.62)",
          fg: "#fff",
          size: 24,
        });
      }
    }
  } finally {
    cover.close();
  }

  // 照片區左上角：品相
  if (listing.condition) {
    pill(ctx, listing.condition, PAD - 16, 28, { bg: opts.accent, fg: "#fff", size: 34 });
  }

  // ---------- 資訊欄 ----------
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, PHOTO_H, SIZE, SIZE - PHOTO_H);
  ctx.fillStyle = opts.accent;
  ctx.fillRect(0, PHOTO_H, SIZE, 8);

  let y = PHOTO_H + 8 + 34;
  const right = SIZE - PAD;

  // 價格（右上）
  let priceW = 0;
  const price = opts.showPrice ? formatPrice(listing.price) : "";
  if (price) {
    ctx.font = `800 84px ${FONT}`;
    priceW = ctx.measureText(price).width;
    ctx.fillStyle = opts.accent;
    ctx.textAlign = "right";
    ctx.fillText(price, right, y + 72);
    const orig = formatPrice(listing.originalPrice);
    if (orig) {
      ctx.font = `500 28px ${FONT}`;
      ctx.fillStyle = "#737373";
      const t = `原價 ${orig}`;
      ctx.fillText(t, right, y + 112);
      const tw = ctx.measureText(t).width;
      ctx.strokeStyle = "#a3a3a3";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(right - tw + 70, y + 102);
      ctx.lineTo(right, y + 102);
      ctx.stroke();
    }
    ctx.textAlign = "left";
  }
  const textW = SIZE - PAD * 2 - (priceW > 0 ? priceW + 32 : 0);

  // 標題（最多 2 行）
  const title = (listing.title || [listing.brand, listing.name].filter(Boolean).join(" ")).trim() || "二手商品";
  ctx.font = `800 52px ${FONT}`;
  ctx.fillStyle = "#171717";
  const titleLines = wrapText(ctx, title, textW, 2);
  for (const line of titleLines) {
    y += 60;
    ctx.fillText(line, PAD, y);
  }

  // 規格：品牌・型號・尺寸・顏色
  const spec = [listing.brand, listing.model, listing.size, listing.color]
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s, i, a) => a.indexOf(s) === i)
    .join("・");
  if (spec) {
    ctx.font = `500 32px ${FONT}`;
    ctx.fillStyle = "#525252";
    y += 50;
    ctx.fillText(ellipsis(ctx, spec, textW), PAD, y);
  }

  // 重點：附件、品相說明（剩多少空間放多少）
  const notes = [
    listing.accessories.trim() && `附件：${listing.accessories.trim()}`,
    listing.conditionNote.trim() && listing.conditionNote.trim(),
  ].filter(Boolean) as string[];
  ctx.font = `500 28px ${FONT}`;
  ctx.fillStyle = "#404040";
  for (const n of notes) {
    if (y + 46 > SIZE - 24) break;
    y += 44;
    ctx.fillText(ellipsis(ctx, `✓ ${n}`, SIZE - PAD * 2), PAD, y);
  }

  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/jpeg", 0.92)
  );
}
