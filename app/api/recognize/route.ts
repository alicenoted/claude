import { NextResponse } from "next/server";
import {
  recognizeProduct,
  MissingApiKeyError,
  EmptyModelResponseError,
} from "@/lib/recognize";
import type { RecognizeRequestBody, RecognizeResponseBody } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

/** 同一件商品的多張照片 → 商品資訊 + 上架欄位 + 每張照片的角色。辨識邏輯在 lib/recognize.ts（與 LINE Bot 共用）。 */
export async function POST(request: Request) {
  let body: RecognizeRequestBody;
  try {
    body = (await request.json()) as RecognizeRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const images = Array.isArray(body.images) ? body.images : [];
  if (images.length === 0) {
    return NextResponse.json({ error: "Missing images" }, { status: 400 });
  }

  try {
    const result = await recognizeProduct(images);
    return NextResponse.json(result satisfies RecognizeResponseBody);
  } catch (error) {
    if (error instanceof MissingApiKeyError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (error instanceof EmptyModelResponseError) {
      return NextResponse.json({ error: error.message }, { status: 502 });
    }
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: `Recognition failed: ${message}` },
      { status: 502 }
    );
  }
}
