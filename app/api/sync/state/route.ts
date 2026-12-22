import { mergeDocs, sanitizeDoc, stableJson } from "@/lib/sync-doc";
import { checkAuth, storage, syncError, SyncConflictError } from "@/lib/sync-server";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

/** 讀取雲端的同步資料（只讀，不寫；用來拉其他裝置的變更） */
export async function GET(request: Request) {
  try {
    checkAuth(request);
    const { doc } = await storage()!.readState();
    return Response.json({ doc }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return syncError(e);
  }
}

/** 裝置送上自己的資料 → 和雲端逐筆合併 → 存回去（有變才寫）→ 回傳合併後的資料 */
export async function POST(request: Request) {
  let incoming;
  try {
    checkAuth(request);
    incoming = sanitizeDoc(await request.json());
  } catch (e) {
    if (e instanceof SyntaxError) return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    return syncError(e);
  }

  try {
    const store = storage()!;
    // 兩台裝置同時寫入時，晚到的那次重新讀取再合併
    for (let attempt = 0; attempt < 4; attempt++) {
      const { doc: current, etag } = await store.readState();
      const merged = mergeDocs(current, incoming);
      if (stableJson(merged) === stableJson(current)) {
        return Response.json({ doc: merged, wrote: false });
      }
      try {
        await store.writeState(merged, etag);
      } catch (e) {
        if (e instanceof SyncConflictError) continue;
        throw e;
      }
      // 這次新刪掉的照片，雲端的檔案也刪掉（刪除不算用量）
      const gone = Object.keys(merged.deleted).filter((id) => id in current.photos);
      await store.deletePhotos(gone).catch(() => {});
      return Response.json({ doc: merged, wrote: true });
    }
    return Response.json({ error: "同步衝突，請稍後再試" }, { status: 409 });
  } catch (e) {
    return syncError(e);
  }
}
