// 所有「用 Gemini 看照片」的邏輯都在這裡，網頁版與 LINE Bot 共用，改 prompt/schema 只需要改一個地方。
//
// - recognizeProduct：同一件商品的多張照片 → 一筆商品資訊（網頁版 /photo 用，app/api/recognize）
// - recognizeImage：一張照片 → 畫面裡所有可販售物品的清單（LINE Bot 用，app/api/line/webhook）

import { GoogleGenAI, Type } from "@google/genai";
import type { ApiImage, ProductInfo } from "@/lib/types";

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
// 同一件商品的多張照片 → 商品資訊
// ---------------------------------------------------------------------------

export const MAX_PRODUCT_IMAGES = 6;

export const PRODUCT_PROMPT = `你是「二手商品上架助理」。以下幾張照片拍的是「同一件商品」（不同角度、細節、吊牌、標籤、包裝）。請綜合所有照片，判斷這件商品是什麼。

【命名原則】
- name：繁體中文，具體到可以直接當上架標題的程度（例如「無線藍牙耳機」優於「耳機」、「皮革托特包」優於「包包」）。取主體內容物而不是容器（「乳液」優於「乳液罐」）。
- brand：從吊牌、標籤、Logo、序號等找品牌或型號（例如「Apple AirPods Pro 2」「UNIQLO」）。看不出來就回傳空字串 ""。

【category 必須從以下選一個】
電子產品、家電、服飾、鞋包配件、美妝保養、廚房用品、家具寢具、書籍文具、玩具運動、食品飲料、其他

【confidence】
0 到 1 之間的小數，代表你對 name + brand 的整體把握度。`;

export const PRODUCT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    name: { type: Type.STRING },
    category: { type: Type.STRING },
    brand: { type: Type.STRING },
    confidence: { type: Type.NUMBER },
  },
  required: ["name", "category", "brand", "confidence"],
  propertyOrdering: ["name", "category", "brand", "confidence"],
};

export async function recognizeProduct(images: ApiImage[]): Promise<ProductInfo> {
  const ai = client();
  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [
      {
        role: "user",
        parts: [
          { text: PRODUCT_PROMPT },
          ...images.slice(0, MAX_PRODUCT_IMAGES).map((img) => ({
            inlineData: { mimeType: img.mimeType, data: img.data },
          })),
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
  return JSON.parse(text) as ProductInfo;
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
