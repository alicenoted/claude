/**
 * POST JSON，遇到 429（免費額度限流）或 5xx 時指數退避重試。
 */
export async function postJsonWithRetry<T>(
  url: string,
  body: unknown,
  maxAttempts = 4
): Promise<T> {
  let lastError = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (res.ok) return (await res.json()) as T;

    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    lastError = errBody.error ?? `HTTP ${res.status}`;

    const isRateLimit = res.status === 429 || /\b429\b/.test(lastError);
    const isServerErr = res.status >= 500 || /\b5\d\d\b/.test(lastError);
    if ((!isRateLimit && !isServerErr) || attempt === maxAttempts) break;

    const baseMs = isRateLimit ? 7000 : 1500;
    const backoffMs = baseMs * 2 ** (attempt - 1) + Math.random() * 1000;
    await new Promise((r) => setTimeout(r, backoffMs));
  }
  throw new Error(lastError || "Unknown error");
}
