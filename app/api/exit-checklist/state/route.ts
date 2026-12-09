// 離職 Checklist 的雲端同步 API（由原本 exit-checklist/api/state.js 移植）。
//
//   GET  /api/exit-checklist/state  -> 讀取已存的清單狀態
//   POST /api/exit-checklist/state  -> 覆寫清單狀態（最後寫入者勝）
//
// 每個請求都要在 "x-passphrase" header 帶正確的通關密語（存在環境變數 APP_PASSPHRASE）。
// 資料存在 Vercel KV / Upstash Redis，透過 REST API 存取。

import { timingSafeEqual } from "node:crypto";

export const dynamic = "force-dynamic";

const DATA_KEY = "exit-checklist:state";

function env() {
  return {
    kvUrl: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL,
    kvToken: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
    passphrase: process.env.APP_PASSPHRASE,
  };
}

// 固定時間比較，避免從回應時間推測密語
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

async function kv(url: string, token: string, command: string[]) {
  const resp = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  if (!resp.ok) throw new Error("KV request failed: " + resp.status);
  return (await resp.json()) as { result?: string | null };
}

/** 檢查設定與密語；通過時回傳 KV 連線資訊，否則回傳錯誤 Response */
function authorize(req: Request): { url: string; token: string } | Response {
  const { kvUrl, kvToken, passphrase } = env();
  if (!kvUrl || !kvToken) return json({ error: "storage_not_configured" }, 500);
  if (!passphrase) return json({ error: "passphrase_not_configured" }, 500);
  const given = req.headers.get("x-passphrase");
  if (!given || !safeEqual(given, passphrase)) return json({ error: "unauthorized" }, 401);
  return { url: kvUrl, token: kvToken };
}

export async function GET(req: Request) {
  const auth = authorize(req);
  if (auth instanceof Response) return auth;
  try {
    const out = await kv(auth.url, auth.token, ["GET", DATA_KEY]);
    return json({ state: out.result ? JSON.parse(out.result) : null });
  } catch (e) {
    console.error(e);
    return json({ error: "server_error" }, 500);
  }
}

export async function POST(req: Request) {
  const auth = authorize(req);
  if (auth instanceof Response) return auth;
  let incoming: unknown;
  try {
    const body = (await req.json()) as { state?: unknown };
    incoming = body?.state;
  } catch {
    return json({ error: "missing_state" }, 400);
  }
  if (!incoming || typeof incoming !== "object") return json({ error: "missing_state" }, 400);
  try {
    await kv(auth.url, auth.token, ["SET", DATA_KEY, JSON.stringify(incoming)]);
    return json({ ok: true });
  } catch (e) {
    console.error(e);
    return json({ error: "server_error" }, 500);
  }
}
