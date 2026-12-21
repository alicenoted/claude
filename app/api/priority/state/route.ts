// 專案優先順序（/priority）的雲端同步 API。
//
//   GET  /api/priority/state  -> { state, rev }
//   POST /api/priority/state  -> body { state, baseRev }，成功回 { ok, rev }
//
// rev 每存一次加 1。POST 帶的 baseRev 跟雲端不同（別台裝置已經改過）時回 409
// 和雲端最新的 { state, rev }，避免舊分頁把新資料蓋掉。
//
// 跟離職 Checklist 共用同一個 Vercel KV / Upstash Redis。
// 內容不需要保密，所以不用密語：知道網址的人都能讀和改。

export const dynamic = "force-dynamic";

const DATA_KEY = "priority:state";

interface Stored {
  state: unknown;
  rev: number;
}

function env() {
  return {
    kvUrl: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL,
    kvToken: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
  };
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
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

function storage(): { url: string; token: string } | Response {
  const { kvUrl, kvToken } = env();
  if (!kvUrl || !kvToken) return json({ error: "storage_not_configured" }, 500);
  return { url: kvUrl, token: kvToken };
}

async function read(url: string, token: string): Promise<Stored> {
  const out = await kv(url, token, ["GET", DATA_KEY]);
  if (!out.result) return { state: null, rev: 0 };
  const parsed = JSON.parse(out.result) as Partial<Stored>;
  return { state: parsed.state ?? null, rev: Number(parsed.rev) || 0 };
}

export async function GET() {
  const auth = storage();
  if (auth instanceof Response) return auth;
  try {
    return json(await read(auth.url, auth.token));
  } catch (e) {
    console.error(e);
    return json({ error: "server_error" }, 500);
  }
}

export async function POST(req: Request) {
  const auth = storage();
  if (auth instanceof Response) return auth;
  let state: unknown;
  let baseRev: number;
  try {
    const body = (await req.json()) as { state?: unknown; baseRev?: unknown };
    state = body?.state;
    baseRev = Number(body?.baseRev);
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  if (!state || typeof state !== "object" || !Number.isFinite(baseRev)) {
    return json({ error: "bad_request" }, 400);
  }
  // 沒有密語，任何人都能寫，所以限制大小，免得資料庫被塞爆（幾千個專案也遠低於這個量）
  if (JSON.stringify(state).length > 200_000) return json({ error: "too_large" }, 413);
  try {
    const current = await read(auth.url, auth.token);
    if (current.rev !== baseRev) return json({ error: "conflict", ...current }, 409);
    const rev = current.rev + 1;
    await kv(auth.url, auth.token, ["SET", DATA_KEY, JSON.stringify({ state, rev })]);
    return json({ ok: true, rev });
  } catch (e) {
    console.error(e);
    return json({ error: "server_error" }, 500);
  }
}
