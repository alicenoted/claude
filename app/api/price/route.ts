import { NextResponse } from "next/server";
import {
  lookupPrice,
  MissingApiKeyError,
  EmptyModelResponseError,
} from "@/lib/recognize";
import type { PriceRequestBody, PriceResponseBody } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

/** 用 Gemini + Google 搜尋查二手行情，回傳價格區間與來源連結。 */
export async function POST(request: Request) {
  let body: PriceRequestBody;
  try {
    body = (await request.json()) as PriceRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const query = typeof body.query === "string" ? body.query.trim().slice(0, 120) : "";
  if (!query) {
    return NextResponse.json({ error: "Missing query" }, { status: 400 });
  }
  const condition =
    typeof body.condition === "string" ? body.condition.trim().slice(0, 40) : undefined;

  try {
    const result = await lookupPrice(query, condition);
    return NextResponse.json(result satisfies PriceResponseBody);
  } catch (error) {
    if (error instanceof MissingApiKeyError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (error instanceof EmptyModelResponseError) {
      return NextResponse.json({ error: error.message }, { status: 502 });
    }
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: `Price lookup failed: ${message}` }, { status: 502 });
  }
}
