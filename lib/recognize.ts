// 所有「用 Gemini 看照片」的邏輯都在這裡，網頁版與 LINE Bot 共用，改 prompt/schema 只需要改一個地方。
//
// - recognizeProduct：同一件商品的多張照片 → 商品資訊、上架欄位、每張照片的角色（網頁版 /photo 用，app/api/recognize）
// - recognizeImage：一張照片 → 畫面裡所有可販售物品的清單（LINE Bot 用，app/api/line/webhook）

import { GoogleGenAI, Type } from "@google/genai";
import { sanitizeAiListing, sanitizeRole } from "@/lib/listing";
import type { AiPhotoLabel, ApiImage, Listing, ProductInfo } from "@/lib/types";

const MODEL = "gemini-2.5-flash";

export class MissingApiKeyError extends Error {}
export class EmptyModelResponseError extends Error {}

function client(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new MissingApiKeyError("GEMINI_API_KEY is not configured on the server");
  }
  return new GoogleGenAI({ apiKey });
}

// ---------------------------------------------------------------------------
// 同一件商品的多張照片 → 商品資訊 + 上架欄位 + 每張照片的角色
// ---------------------------------------------------------------------------

export const MAX_PRODUCT_IMAGES = 10;

export const PRODUCT_PROMPT = (n: number) => `你是台灣「二手拍賣上架助理」（蝦皮、旋轉拍賣、FB 社團）。以下 ${n} 張照片（編號 0 到 ${n - 1}）拍的是「同一件商品」的不同角度、細節、吊牌、標籤、包裝或瑕疵。請綜合所有照片，幫賣家填好上架資料。

【只寫照片看得到、或可以合理確定的資訊】看不出來的欄位回傳空字串 ""，不要編造（特別是型號、尺寸、材質）。

【欄位】
- name：繁體中文短品名，具體（「無線藍牙耳機」優於「耳機」、「皮革托特包」優於「包包」）。取主體內容物而不是容器（「乳液」優於「乳液罐」）。
- brand：從吊牌、標籤、Logo 找品牌（例如「UNIQLO」「Apple」「大同」）。
- model：型號、系列或款式名（例如「AirPods Pro 2」「TAC-10L」）。
- title：上架標題，40 字以內，格式「品牌 + 型號/品名 + 關鍵規格 + 品相」，例如「大同電鍋 10人份 綠色 近全新」「UNIQLO 輕羽絨外套 M 黑色 二手」。
- category：從「電子產品、家電、服飾、鞋包配件、美妝保養、廚房用品、家具寢具、書籍文具、玩具運動、食品飲料、其他」選一個。
- color、material：顏色、材質。
- size：尺寸／規格／容量（衣服尺碼、鞋碼、公升、吋、容量 ml…），看尺寸標或吊牌。
- condition：品相，從「全新未拆、全新已拆、近全新、良好、尚可、有瑕疵」選一個。有包裝未拆＝全新未拆；看得到明顯刮痕、污漬、破損＝有瑕疵；正常使用痕跡＝良好。
- conditionNote：品相說明，具體寫出使用痕跡與瑕疵位置（例如「鍋蓋邊緣輕微刮痕，內鍋無損」）。沒有就 ""。
- accessories：照片中看得到的附件（盒子、說明書、充電線、防塵袋…）。
- description：商品描述 2–4 句，口語、誠實，寫特色與適合誰用；不要寫價格與交易方式。
- hashtags：3–6 個搜尋關鍵字，不含 #（例如「大同電鍋」「二手家電」）。
- confidence：0 到 1，你對 name + brand 的整體把握度。

【photos：每張照片一筆】
- index：照片編號（0 到 ${n - 1}），每張都要有。
- role：這張照片拍的是什麼，從「正面、背面、側面、細節、標籤吊牌、尺寸標、型號序號、配件包裝、瑕疵、使用情境、其他」選一個。拍到刮痕、污漬、破損、掉漆、起毛球的特寫一律選「瑕疵」。
- note：10 字內補充，瑕疵照寫位置與狀況（例如「左下角刮痕」），其他照片可空白。`;

const S = { type: Type.STRING };

export const PRODUCT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    name: S,
    brand: S,
    model: S,
    title: S,
    category: S,
    color: S,
    material: S,
    size: S,
    condition: S,
    conditionNote: S,
    accessories: S,
    description: S,
    hashtags: { type: Type.ARRAY, items: S },
    confidence: { type: Type.NUMBER },
    photos: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          index: { type: Type.INTEGER },
          role: S,
          note: S,
        },
        required: ["index", "role", "note"],
        propertyOrdering: ["index", "role", "note"],
      },
    },
  },
  required: [
    "name", "brand", "model", "title", "category", "color", "material", "size",
    "condition", "conditionNote", "accessories", "description", "hashtags", "confidence", "photos",
  ],
  propertyOrdering: [
    "photos", "name", "brand", "model", "category", "color", "material", "size",
    "condition", "conditionNote", "accessories", "title", "description", "hashtags", "confidence",
  ],
};

export interface ProductRecognition {
  product: ProductInfo;
  listing: Partial<Listing>;
  photos: AiPhotoLabel[];
}

export async function recognizeProduct(images: ApiImage[]): Promise<ProductRecognition> {
  const ai = client();
  const sent = images.slice(0, MAX_PRODUCT_IMAGES);
  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [
      {
        role: "user",
        parts: [
          { text: PRODUCT_PROMPT(sent.length) },
          ...sent.flatMap((img, i) => [
            { text: `照片 ${i}：` },
            { inlineData: { mimeType: img.mimeType, data: img.data } },
          ]),
        ],
      },
    ],
    config: {
      responseMimeType: "application/json",
      responseSchema: PRODUCT_RESPONSE_SCHEMA,
      temperature: 0.2,
    },
  });

  const text = response.text;
  if (!text) throw new EmptyModelResponseError("Empty response from model");
  const raw = JSON.parse(text) as Record<string, unknown>;
  const listing = sanitizeAiListing(raw);

  const seen = new Set<number>();
  const photos: AiPhotoLabel[] = [];
  for (const p of Array.isArray(raw.photos) ? raw.photos : []) {
    const idx = Number((p as { index?: unknown }).index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= sent.length || seen.has(idx)) continue;
    seen.add(idx);
    const note = (p as { note?: unknown }).note;
    photos.push({
      index: idx,
      role: sanitizeRole((p as { role?: unknown }).role),
      note: typeof note === "string" ? note.trim() : "",
    });
  }
  photos.sort((a, b) => a.index - b.index);

  return {
    product: {
      name: listing.name || "",
      category: listing.category || "其他",
      brand: listing.brand || "",
      confidence: typeof raw.confidence === "number" ? raw.confidence : 0,
    },
    listing,
    photos,
  };
}

// ---------------------------------------------------------------------------
// 一張照片 → 畫面裡所有可販售物品（LINE Bot）
// ---------------------------------------------------------------------------

export interface RecognizedItem {
  name: string;
  category: string;
  brand: string;
  confidence: number;
}

export interface ItemsInPhoto {
  items: RecognizedItem[];
}

export const RECOGNIZE_PROMPT = `你是「家用品盤點助理」。使用者要盤點家裡的東西、然後挑出可以二手販售的物品。請仔細看這張照片，列出畫面中所有「具體、可獨立販售」的物品。

【一定要列】
- 3C / 家電（手機、筆電、相機、藍牙耳機、吹風機、小家電…）
- 服飾鞋包配件（衣服、鞋、包、帽、飾品、手錶）
- 美妝保養（化妝品、保養品、香水、護膚工具）
- 廚房用品（鍋具、餐具、小家電、保鮮盒）
- 家具寢具（如果是要盤點的家具本身）
- 書籍文具、玩具、運動器材、收藏品
- 食品飲料（未開封、有保存期限的）

【不要列】
- 商品標籤、價格貼紙、條碼、品牌貼紙等「附屬元素」（它是物品的一部分，不是獨立物品）
- 牆壁、地板、窗戶、桌面、櫃子背景（除非家具本身要販售）
- 空塑膠袋、垃圾、衛生紙
- 太籠統的描述（「東西」「物品」「容器」「瓶子」）

【命名原則】
- name：用繁體中文，**取主體內容物**而不是容器（例如「乳液」優於「乳液罐」、「精華液」優於「保養品瓶」）。盡量具體（「拖鞋」優於「鞋類」）。
- 如果同類有多個不同款式（不同顏色/容量/口味），請分開列出。
- 如果一個物品在畫面中真的出現多份，依實際數量分別列出。
- brand：如果看得到品牌或型號就填上（例如「Apple」「SK-II」「無印良品」）。看不清楚就回傳空字串 ""。

【category 必須從以下選一個】
電子產品、家電、服飾、鞋包配件、美妝保養、廚房用品、家具寢具、書籍文具、玩具運動、食品飲料、其他

【confidence】
0 到 1 之間的小數，代表你對這次辨識（name + brand）整體把握度。低於 0.5 的不要列。

若畫面沒有任何可賣的物品，回傳空陣列。`;

export const RECOGNIZE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          category: { type: Type.STRING },
          brand: { type: Type.STRING },
          confidence: { type: Type.NUMBER },
        },
        required: ["name", "category", "brand", "confidence"],
        propertyOrdering: ["name", "category", "brand", "confidence"],
      },
    },
  },
  required: ["items"],
  propertyOrdering: ["items"],
};

/** 一張照片裡所有「具體、可獨立販售」的物品 */
export async function recognizeImage(
  imageBase64: string,
  mimeType: string
): Promise<ItemsInPhoto> {
  const ai = client();
  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [
      {
        role: "user",
        parts: [
          { text: RECOGNIZE_PROMPT },
          { inlineData: { mimeType, data: imageBase64 } },
        ],
      },
    ],
    config: {
      responseMimeType: "application/json",
      responseSchema: RECOGNIZE_RESPONSE_SCHEMA,
      temperature: 0.2,
    },
  });

  const text = response.text;
  if (!text) throw new EmptyModelResponseError("Empty response from model");
  return JSON.parse(text) as ItemsInPhoto;
}

// ---------------------------------------------------------------------------
// 二手行情查詢（Google 搜尋 grounding）
// ---------------------------------------------------------------------------

export const PRICE_PROMPT = (query: string, condition?: string, date?: string) => `今天是 ${date ?? "今天"}。請用 Google 搜尋查「${query}」在台灣的價格${condition ? `（賣家的品相：${condition}）` : ""}，三種價格要分開查、不要混在一起：

1. 官方原定價：這個型號「上市時」的官方建議售價（品牌官網、新聞稿、上市報導、評測文章），以及上市／定價的年份。如果是舊款，要找舊款當年的定價，不要拿新款的價格代替。
2. 目前新品價：現在 PChome、momo、官網等通路「全新品」的實際售價。已停產、買不到全新品就用 null，並把 discontinued 設為 true。
3. 二手行情：蝦皮、旋轉拍賣、露天、Yahoo 拍賣、FB 二手社團的二手售價區間，並依品相給建議上架價。

只回傳一個 JSON 物件（不要 markdown、不要其他文字）：
{"summary": "2–4 句繁體中文：原定價是哪一年多少、現在新品多少（或已停產）、二手大約落在哪裡、影響價格的因素", "officialPrice": 數字或 null, "officialPriceYear": "西元年份，例如 2021；不確定就空字串", "newPrice": 數字或 null, "discontinued": true 或 false, "low": 二手低價數字或 null, "high": 二手高價數字或 null, "suggested": 建議上架價數字或 null}

價格一律用新台幣整數，查不到就用 null，不要編造。`;

export interface PriceLookup {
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

const toPrice = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

/** 只接受合理的西元年份（1950 到今年） */
const toYear = (v: unknown): string => {
  const m = String(v ?? "").match(/(19|20)\d{2}/);
  if (!m) return "";
  const y = Number(m[0]);
  return y >= 1950 && y <= new Date().getFullYear() ? m[0] : "";
};

/** 台灣時間的今天 YYYY-MM-DD（server 在 UTC） */
function todayTaipei(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
}

export async function lookupPrice(query: string, condition?: string): Promise<PriceLookup> {
  const ai = client();
  const checkedAt = todayTaipei();
  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [{ role: "user", parts: [{ text: PRICE_PROMPT(query, condition, checkedAt) }] }],
    // Google 搜尋 grounding 不能和 responseSchema 一起用，所以請模型自己輸出 JSON 再解析
    config: { tools: [{ googleSearch: {} }], temperature: 0.2 },
  });

  const text = response.text?.trim();
  if (!text) throw new EmptyModelResponseError("Empty response from model");

  let parsed: Record<string, unknown> | null = null;
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (json) {
    try {
      parsed = JSON.parse(json) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seen = new Set<string>();
  const sources = chunks
    .map((c) => ({ title: c.web?.title ?? "", uri: c.web?.uri ?? "" }))
    .filter((s) => s.uri && !seen.has(s.uri) && seen.add(s.uri))
    .slice(0, 8);

  return {
    summary:
      typeof parsed?.summary === "string" ? parsed.summary : text.replace(/```(json)?/g, "").trim(),
    low: toPrice(parsed?.low),
    high: toPrice(parsed?.high),
    suggested: toPrice(parsed?.suggested),
    officialPrice: toPrice(parsed?.officialPrice),
    officialPriceYear: toYear(parsed?.officialPriceYear),
    newPrice: toPrice(parsed?.newPrice),
    discontinued: parsed?.discontinued === true,
    checkedAt,
    sources,
  };
}
