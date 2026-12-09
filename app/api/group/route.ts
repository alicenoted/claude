import { NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import type { GroupRequestBody, GroupResponseBody } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_IMAGES = 40;

const PROMPT = (n: number) => `你是「二手商品上架助理」。下面有 ${n} 張照片，編號 0 到 ${n - 1}，大致依拍攝順序（檔名順序）排列。
賣家通常會對「同一件商品」連續拍好幾張：正面、背面、側面、細節、吊牌/標籤、尺寸標、序號、盒子、瑕疵特寫。

你的任務：只做「照片配對」——把屬於「同一件實體商品」的照片分在同一組。不需要辨識或說明商品是什麼。

【規則】
1. 每張照片必須出現在、而且只能出現在一個組裡。
2. 只拍到吊牌、標籤、尺寸標、序號、局部細節或瑕疵的特寫照，請依顏色、材質、花紋、背景、拍攝順序，歸到最相符的那件商品。
3. 盒子/包裝/配件照，若與某件商品明顯成套，歸入該商品。
4. 款式相似但看得出是不同件（不同顏色、尺寸、花色、新舊程度），要分成不同組。
5. 相鄰順序是重要線索但不是絕對：不相鄰的照片也可以同組。
6. 無法判斷或明顯獨立的照片，自成一組。

回傳 groups：每組是一個照片編號陣列，例如 [[0,1,2],[3],[4,5]]。`;

const responseSchema = {
  type: Type.OBJECT,
  properties: {
    groups: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          photos: { type: Type.ARRAY, items: { type: Type.INTEGER } },
        },
        required: ["photos"],
      },
    },
  },
  required: ["groups"],
};

/** 確保每張照片恰好出現一次：去除越界/重複，遺漏的各自成組，依最小編號排序。 */
function normalizeGroups(raw: number[][], n: number): number[][] {
  const seen = new Set<number>();
  const groups: number[][] = [];
  for (const g of raw) {
    const clean = g
      .filter((i) => Number.isInteger(i) && i >= 0 && i < n && !seen.has(i))
      .filter((i, j, arr) => arr.indexOf(i) === j)
      .sort((a, b) => a - b);
    clean.forEach((i) => seen.add(i));
    if (clean.length > 0) groups.push(clean);
  }
  for (let i = 0; i < n; i++) if (!seen.has(i)) groups.push([i]);
  return groups.sort((a, b) => a[0] - b[0]);
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "GEMINI_API_KEY is not configured on the server" },
      { status: 500 }
    );
  }

  let body: GroupRequestBody;
  try {
    body = (await request.json()) as GroupRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const images = body.images;
  if (!Array.isArray(images) || images.length === 0) {
    return NextResponse.json({ error: "Missing images" }, { status: 400 });
  }
  if (images.length > MAX_IMAGES) {
    return NextResponse.json(
      { error: `Too many images (max ${MAX_IMAGES})` },
      { status: 400 }
    );
  }
  if (images.length === 1) {
    return NextResponse.json({ groups: [[0]] } satisfies GroupResponseBody);
  }

  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [{ text: PROMPT(images.length) }];
  images.forEach((img, i) => {
    parts.push({ text: `照片 ${i}${img.name ? `（${img.name}）` : ""}：` });
    parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
  });

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [{ role: "user", parts }],
      config: {
        responseMimeType: "application/json",
        responseSchema,
        temperature: 0.1,
      },
    });

    const text = response.text;
    if (!text) {
      return NextResponse.json(
        { error: "Empty response from model" },
        { status: 502 }
      );
    }

    const parsed = JSON.parse(text) as { groups: { photos: number[] }[] };
    const groups = normalizeGroups(
      (parsed.groups ?? []).map((g) => g.photos ?? []),
      images.length
    );
    return NextResponse.json({ groups } satisfies GroupResponseBody);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: `Grouping failed: ${message}` },
      { status: 502 }
    );
  }
}
