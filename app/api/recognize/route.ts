import { NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import type { RecognizeRequestBody, RecognizeResponseBody } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_IMAGES = 6;

const PROMPT = `你是「二手商品上架助理」。以下幾張照片拍的是「同一件商品」（不同角度、細節、吊牌、標籤、包裝）。請綜合所有照片，判斷這件商品是什麼。

【命名原則】
- name：繁體中文，具體到可以直接當上架標題的程度（例如「無線藍牙耳機」優於「耳機」、「皮革托特包」優於「包包」）。取主體內容物而不是容器（「乳液」優於「乳液罐」）。
- brand：從吊牌、標籤、Logo、序號等找品牌或型號（例如「Apple AirPods Pro 2」「UNIQLO」）。看不出來就回傳空字串 ""。

【category 必須從以下選一個】
電子產品、家電、服飾、鞋包配件、美妝保養、廚房用品、家具寢具、書籍文具、玩具運動、食品飲料、其他

【confidence】
0 到 1 之間的小數，代表你對 name + brand 的整體把握度。`;

const responseSchema = {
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

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "GEMINI_API_KEY is not configured on the server" },
      { status: 500 }
    );
  }

  let body: RecognizeRequestBody;
  try {
    body = (await request.json()) as RecognizeRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const images = Array.isArray(body.images)
    ? body.images.slice(0, MAX_IMAGES)
    : [];
  if (images.length === 0) {
    return NextResponse.json({ error: "Missing images" }, { status: 400 });
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            { text: PROMPT },
            ...images.map((img) => ({
              inlineData: { mimeType: img.mimeType, data: img.data },
            })),
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema,
        temperature: 0.2,
      },
    });

    const text = response.text;
    if (!text) {
      return NextResponse.json(
        { error: "Empty response from model" },
        { status: 502 }
      );
    }

    const product = JSON.parse(text) as RecognizeResponseBody["product"];
    return NextResponse.json({ product } satisfies RecognizeResponseBody);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: `Recognition failed: ${message}` },
      { status: 502 }
    );
  }
}
