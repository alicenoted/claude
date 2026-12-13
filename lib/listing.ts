// 上架資料的共用邏輯：欄位選項、AI 結果合併、上架文字、查價網址、價格計算。
// 網頁（client）與 API（server）都會用到，這裡不能 import 只在瀏覽器存在的東西。

import type {
  Listing,
  ListingCondition,
  Photo,
  PhotoRole,
} from "@/lib/types";

export const CATEGORIES = [
  "電子產品",
  "家電",
  "服飾",
  "鞋包配件",
  "美妝保養",
  "廚房用品",
  "家具寢具",
  "書籍文具",
  "玩具運動",
  "食品飲料",
  "其他",
] as const;

export const PHOTO_ROLES: PhotoRole[] = [
  "正面",
  "背面",
  "側面",
  "細節",
  "標籤吊牌",
  "尺寸標",
  "型號序號",
  "配件包裝",
  "瑕疵",
  "使用情境",
  "其他",
];

export const CONDITIONS: { value: ListingCondition; hint: string }[] = [
  { value: "全新未拆", hint: "未拆封、附原包裝" },
  { value: "全新已拆", hint: "拆封未使用" },
  { value: "近全新", hint: "使用次數少、幾乎無痕跡" },
  { value: "良好", hint: "正常使用痕跡，功能正常" },
  { value: "尚可", hint: "明顯使用痕跡，功能正常" },
  { value: "有瑕疵", hint: "有損傷／故障，照片標示" },
];

export const SHIPPING_OPTIONS = [
  "面交",
  "7-11 交貨便",
  "全家店到店",
  "萊爾富",
  "宅配",
  "郵寄",
] as const;

/** 只有賣家知道、AI 不會填的欄位 */
export const SELLER_ONLY_FIELDS: (keyof Listing)[] = [
  "purchased",
  "originalPrice",
  "officialPrice",
  "officialPriceYear",
  "newPrice",
  "newPriceDate",
  "discontinued",
  "priceRefsDate",
  "price",
  "quantity",
  "shipping",
  "meetup",
  "priceRefs",
  "priceNote",
];

export function emptyListing(defaults?: Partial<Listing>): Listing {
  return {
    title: "",
    name: "",
    category: "",
    brand: "",
    model: "",
    color: "",
    material: "",
    size: "",
    condition: "",
    conditionNote: "",
    accessories: "",
    purchased: "",
    originalPrice: "",
    officialPrice: "",
    officialPriceYear: "",
    newPrice: "",
    newPriceDate: "",
    discontinued: false,
    price: "",
    quantity: "1",
    shipping: [],
    meetup: "",
    description: "",
    hashtags: [],
    priceRefs: "",
    priceRefsDate: "",
    priceNote: "",
    ...defaults,
  };
}

/** 舊版存下來的上架資料缺新欄位時補上預設值 */
export function normalizeListing(l: Partial<Listing> | undefined): Listing | undefined {
  return l ? { ...emptyListing(), ...l } : undefined;
}

/** 今天（本地時間）YYYY-MM-DD */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isBlank(v: unknown): boolean {
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "boolean") return !v;
  return typeof v !== "string" || v.trim() === "";
}

/**
 * 把 AI 的結果合併進上架資料。
 * 使用者改過的欄位（edited）一律保留；其他欄位 overwrite=true 時用 AI 的新值，否則只填空白欄位。
 */
export function mergeAiListing(
  current: Listing,
  ai: Partial<Listing>,
  edited: (keyof Listing)[] = [],
  overwrite = false
): Listing {
  const next = { ...current } as Record<keyof Listing, unknown>;
  const keep = new Set(edited);
  for (const [k, v] of Object.entries(ai) as [keyof Listing, unknown][]) {
    if (SELLER_ONLY_FIELDS.includes(k) || keep.has(k) || isBlank(v)) continue;
    if (overwrite || isBlank(current[k])) next[k] = v;
  }
  return next as unknown as Listing;
}

const STRING_FIELDS: (keyof Listing)[] = [
  "title",
  "name",
  "category",
  "brand",
  "model",
  "color",
  "material",
  "size",
  "conditionNote",
  "accessories",
  "description",
];

/** 清理 AI 回傳的上架欄位（型別、分類、品相、hashtag） */
export function sanitizeAiListing(raw: Record<string, unknown>): Partial<Listing> {
  const out: Partial<Listing> = {};
  for (const k of STRING_FIELDS) {
    const v = raw[k];
    if (typeof v === "string") (out as Record<string, string>)[k] = v.trim();
  }
  if (out.category && !(CATEGORIES as readonly string[]).includes(out.category)) {
    out.category = "其他";
  }
  const cond = raw.condition;
  if (typeof cond === "string" && CONDITIONS.some((c) => c.value === cond)) {
    out.condition = cond as ListingCondition;
  }
  if (Array.isArray(raw.hashtags)) {
    out.hashtags = raw.hashtags
      .filter((t): t is string => typeof t === "string")
      .map((t) => t.replace(/^#+/, "").replace(/\s+/g, "").trim())
      .filter(Boolean)
      .slice(0, 10);
  }
  return out;
}

export function sanitizeRole(role: unknown): PhotoRole {
  return PHOTO_ROLES.includes(role as PhotoRole) ? (role as PhotoRole) : "其他";
}

// ---------------------------------------------------------------------------
// 完成度
// ---------------------------------------------------------------------------

/** 上架前一定要有的欄位 */
export const REQUIRED_FIELDS: { key: keyof Listing; label: string }[] = [
  { key: "title", label: "標題" },
  { key: "category", label: "分類" },
  { key: "condition", label: "品相" },
  { key: "price", label: "售價" },
  { key: "shipping", label: "交易方式" },
  { key: "description", label: "描述" },
];

export function missingFields(l: Listing | undefined): string[] {
  if (!l) return REQUIRED_FIELDS.map((f) => f.label);
  return REQUIRED_FIELDS.filter((f) => isBlank(l[f.key])).map((f) => f.label);
}

// ---------------------------------------------------------------------------
// 照片對照
// ---------------------------------------------------------------------------

/** 「第 n 張：角色（說明）」；上架時照片依這個順序上傳 */
export function photoLabel(p: Pick<Photo, "role" | "note">, n: number): string {
  const role = p.role ?? "未標記";
  const note = p.note?.trim();
  return `${n}. ${role}${note ? `：${note}` : ""}`;
}

/** 有瑕疵的照片編號與說明，用在品相說明 */
export function defectPhotos(photos: Pick<Photo, "role" | "note">[]): string[] {
  const out: string[] = [];
  photos.forEach((p, i) => {
    if (p.role === "瑕疵") out.push(`第 ${i + 1} 張${p.note?.trim() ? `（${p.note.trim()}）` : ""}`);
  });
  return out;
}

/** 下載用檔名：01_正面.jpg */
export function photoFileName(p: Pick<Photo, "role" | "name">, n: number): string {
  const ext = (p.name.match(/\.[a-z0-9]+$/i)?.[0] ?? ".jpg").toLowerCase();
  return `${String(n).padStart(2, "0")}_${p.role ?? "照片"}${ext}`;
}

// ---------------------------------------------------------------------------
// 上架文字
// ---------------------------------------------------------------------------

const money = (s: string) => {
  const n = Number(String(s).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? `$${n.toLocaleString("zh-TW")}` : "";
};

export function formatPrice(s: string): string {
  return money(s);
}

/** 貼到蝦皮／旋轉拍賣／FB 的商品描述全文 */
export function listingText(l: Listing, photos: Pick<Photo, "role" | "note">[]): string {
  const lines: string[] = [];
  const add = (label: string, v: string) => v.trim() && lines.push(`${label}：${v.trim()}`);

  if (l.description.trim()) lines.push(l.description.trim(), "");

  add("品牌", l.brand);
  add("型號", l.model);
  add("尺寸／規格", l.size);
  add("顏色", l.color);
  add("材質", l.material);

  const defects = defectPhotos(photos);
  const cond = [l.condition, l.conditionNote.trim()].filter(Boolean).join("，");
  if (cond) lines.push(`品相：${cond}`);
  if (defects.length > 0) lines.push(`瑕疵請見照片：${defects.join("、")}`);
  add("附件", l.accessories);
  add("購入時間", l.purchased);
  if (money(l.originalPrice)) {
    // 原價就是查到的官方原定價時，標上定價年份，買家才知道是哪一年的價格
    const sameAsOfficial =
      l.officialPriceYear.trim() && money(l.originalPrice) === money(l.officialPrice);
    lines.push(
      `原價：${money(l.originalPrice)}${sameAsOfficial ? `（${l.officialPriceYear.trim()} 年定價）` : ""}`
    );
  }
  if (money(l.price)) lines.push(`售價：${money(l.price)}`);
  if (l.quantity.trim() && l.quantity.trim() !== "1") add("數量", l.quantity);

  if (l.shipping.length > 0) {
    const ship = l.shipping
      .map((s) => (s === "面交" && l.meetup.trim() ? `面交（${l.meetup.trim()}）` : s))
      .join("、");
    lines.push(`交易方式：${ship}`);
  }

  if (photos.length > 0) {
    lines.push("", "【照片說明】", ...photos.map((p, i) => photoLabel(p, i + 1)));
  }
  if (l.hashtags.length > 0) {
    lines.push("", l.hashtags.map((t) => `#${t}`).join(" "));
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------------------------------------------------------------------------
// 查價
// ---------------------------------------------------------------------------

export interface Platform {
  id: string;
  label: string;
  /** 二手行情 or 新品價 */
  kind: "used" | "new" | "web";
  url: (q: string) => string;
}

const enc = encodeURIComponent;

export const PLATFORMS: Platform[] = [
  { id: "shopee", label: "蝦皮", kind: "used", url: (q) => `https://shopee.tw/search?keyword=${enc(q)}` },
  { id: "carousell", label: "旋轉拍賣", kind: "used", url: (q) => `https://tw.carousell.com/search/${enc(q)}` },
  { id: "ruten", label: "露天", kind: "used", url: (q) => `https://www.ruten.com.tw/find/?q=${enc(q)}` },
  { id: "yahoo", label: "Yahoo 拍賣", kind: "used", url: (q) => `https://tw.bid.yahoo.com/search/auction/product?p=${enc(q)}` },
  { id: "fb", label: "FB Marketplace", kind: "used", url: (q) => `https://www.facebook.com/marketplace/search/?query=${enc(q)}` },
  { id: "pchome", label: "PChome（新品）", kind: "new", url: (q) => `https://24h.pchome.com.tw/search/?q=${enc(q)}` },
  { id: "momo", label: "momo（新品）", kind: "new", url: (q) => `https://www.momoshop.com.tw/search/searchShop.jsp?keyword=${enc(q)}` },
  { id: "google", label: "Google", kind: "web", url: (q) => `https://www.google.com/search?q=${enc(q)}` },
];

/** 預設搜尋字：品牌 + 型號（沒有型號用品名） */
export function searchQuery(l: Listing): string {
  const parts = [l.brand, l.model || l.name || l.title].map((s) => s.trim()).filter(Boolean);
  // 品牌已包含在型號裡（例如 brand=Apple, model=Apple AirPods Pro 2）就不重複
  if (parts.length === 2 && parts[1].toLowerCase().includes(parts[0].toLowerCase())) {
    return parts[1];
  }
  return parts.join(" ");
}

/** 從「600, 750 800 / 1200」這種文字抓出價格 */
export function parsePrices(text: string): number[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [])
    .map((s) => Number(s.replace(/,/g, "")))
    .filter((n) => Number.isFinite(n) && n > 0);
}

/**
 * 依儲藏室清空計畫的定價規則：去掉最貴的一個，取中位數，再加 10% 留給買家殺價。
 */
export function priceStats(prices: number[]): {
  count: number;
  min: number;
  max: number;
  median: number;
  suggested: number;
} | null {
  if (prices.length === 0) return null;
  const sorted = [...prices].sort((a, b) => a - b);
  const trimmed = sorted.length >= 3 ? sorted.slice(0, -1) : sorted;
  const mid = Math.floor(trimmed.length / 2);
  const median =
    trimmed.length % 2 === 1 ? trimmed[mid] : (trimmed[mid - 1] + trimmed[mid]) / 2;
  const suggested = Math.round((median * 1.1) / 10) * 10;
  return { count: prices.length, min: sorted[0], max: sorted[sorted.length - 1], median, suggested };
}

// ---------------------------------------------------------------------------
// 賣家預設（交易方式、面交地點），記在瀏覽器
// ---------------------------------------------------------------------------

const SELLER_DEFAULTS_KEY = "photo-demo:sellerDefaults";

export function loadSellerDefaults(): Partial<Listing> {
  try {
    const raw = window.localStorage.getItem(SELLER_DEFAULTS_KEY);
    if (!raw) return {};
    const v = JSON.parse(raw) as { shipping?: unknown; meetup?: unknown };
    return {
      shipping: Array.isArray(v.shipping) ? v.shipping.filter((s): s is string => typeof s === "string") : [],
      meetup: typeof v.meetup === "string" ? v.meetup : "",
    };
  } catch {
    return {};
  }
}

export function saveSellerDefaults(l: Pick<Listing, "shipping" | "meetup">): void {
  try {
    window.localStorage.setItem(
      SELLER_DEFAULTS_KEY,
      JSON.stringify({ shipping: l.shipping, meetup: l.meetup })
    );
  } catch {
    // 無痕模式等存不了就算了
  }
}

// ---------------------------------------------------------------------------
// CSV 匯出（一個商品一列，方便貼進試算表追蹤）
// ---------------------------------------------------------------------------

const CSV_COLUMNS: { label: string; get: (l: Listing, photos: Pick<Photo, "role" | "note">[]) => string }[] = [
  { label: "標題", get: (l) => l.title },
  { label: "品名", get: (l) => l.name },
  { label: "分類", get: (l) => l.category },
  { label: "品牌", get: (l) => l.brand },
  { label: "型號", get: (l) => l.model },
  { label: "顏色", get: (l) => l.color },
  { label: "材質", get: (l) => l.material },
  { label: "尺寸規格", get: (l) => l.size },
  { label: "品相", get: (l) => l.condition },
  { label: "品相說明", get: (l) => l.conditionNote },
  { label: "瑕疵照片", get: (_l, p) => defectPhotos(p).join("、") },
  { label: "附件", get: (l) => l.accessories },
  { label: "購入時間", get: (l) => l.purchased },
  { label: "原價", get: (l) => l.originalPrice },
  { label: "官方原定價", get: (l) => l.officialPrice },
  { label: "定價年份", get: (l) => l.officialPriceYear },
  { label: "目前新品價", get: (l) => l.newPrice },
  { label: "新品價查詢日期", get: (l) => l.newPriceDate },
  { label: "已停產", get: (l) => (l.discontinued ? "是" : "") },
  { label: "售價", get: (l) => l.price },
  { label: "數量", get: (l) => l.quantity },
  { label: "交易方式", get: (l) => l.shipping.join("、") },
  { label: "面交地點", get: (l) => l.meetup },
  { label: "描述", get: (l) => l.description },
  { label: "標籤", get: (l) => l.hashtags.map((t) => `#${t}`).join(" ") },
  { label: "照片說明", get: (_l, p) => p.map((x, i) => photoLabel(x, i + 1)).join("\n") },
  { label: "查到的二手價", get: (l) => l.priceRefs },
  { label: "二手價查詢日期", get: (l) => l.priceRefsDate },
  { label: "查價筆記", get: (l) => l.priceNote },
];

export function listingsCsv(
  rows: { listing: Listing; photos: Pick<Photo, "role" | "note">[] }[]
): string {
  const cell = (s: string) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const header = ["#", ...CSV_COLUMNS.map((c) => c.label)].map(cell).join(",");
  const body = rows.map((r, i) =>
    [String(i + 1), ...CSV_COLUMNS.map((c) => c.get(r.listing, r.photos))].map(cell).join(",")
  );
  // BOM 讓 Excel 正確顯示中文
  return "﻿" + [header, ...body].join("\r\n");
}

// ---------------------------------------------------------------------------
// AI 查行情結果 → 參考價欄位、查價筆記
// ---------------------------------------------------------------------------

export interface PriceLookupResult {
  summary: string;
  low: number | null;
  high: number | null;
  suggested: number | null;
  officialPrice: number | null;
  officialPriceYear: string;
  newPrice: number | null;
  discontinued: boolean;
  checkedAt: string;
  sources: { title: string; uri: string }[];
}

/** 查價筆記的一段：日期、搜尋字、各種價格、摘要、來源 */
export function priceNoteText(r: PriceLookupResult, query: string): string {
  const range =
    r.low || r.high ? `二手 ${r.low ? `$${r.low}` : "?"}–${r.high ? `$${r.high}` : "?"}` : "";
  const official = r.officialPrice
    ? `原定價 $${r.officialPrice}${r.officialPriceYear ? `（${r.officialPriceYear} 年）` : ""}`
    : "";
  const newer = r.newPrice ? `目前新品 $${r.newPrice}` : r.discontinued ? "已停產" : "";
  return [
    `【AI 行情 ${r.checkedAt}｜${query}】`,
    [official, newer, range, r.suggested ? `建議 $${r.suggested}` : ""].filter(Boolean).join("，"),
    r.summary,
    ...r.sources.map((s) => `- ${s.title} ${s.uri}`),
  ]
    .filter(Boolean)
    .join("\n");
}

/** 參考價欄位的新值（官方原定價＋年份、目前新品價＋查詢日期、停產） */
export function priceRefFields(r: PriceLookupResult): Partial<Listing> {
  const out: Partial<Listing> = {};
  if (r.officialPrice) {
    out.officialPrice = String(r.officialPrice);
    out.officialPriceYear = r.officialPriceYear;
  }
  if (r.newPrice || r.discontinued) {
    out.newPrice = r.newPrice ? String(r.newPrice) : "";
    out.newPriceDate = r.checkedAt;
    out.discontinued = r.discontinued;
  }
  return out;
}

/**
 * 「填完順便查行情」的結果寫回上架資料：
 * 參考價只填空白、你沒改過的欄位；查價筆記附加在後面。售價不動，留給你決定。
 */
export function applyAutoPrice(
  l: Listing,
  r: PriceLookupResult,
  query: string,
  edited: (keyof Listing)[] = []
): Listing {
  const next = { ...l };
  const f = priceRefFields(r);
  if (f.officialPrice && !edited.includes("officialPrice") && isBlank(l.officialPrice)) {
    next.officialPrice = f.officialPrice;
    if (isBlank(l.officialPriceYear)) next.officialPriceYear = f.officialPriceYear ?? "";
  }
  if (f.newPriceDate && !edited.includes("newPrice") && isBlank(l.newPrice) && !l.discontinued) {
    next.newPrice = f.newPrice ?? "";
    next.newPriceDate = f.newPriceDate;
    next.discontinued = f.discontinued ?? false;
  }
  next.priceNote = [l.priceNote.trim(), priceNoteText(r, query)].filter(Boolean).join("\n\n");
  return next;
}
