import { isValidId } from "@/lib/sync-doc";
import { checkAuth, storage, syncError } from "@/lib/sync-server";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

/** 照片最大 4MB（Vercel 請求上限約 4.5MB；照片上傳前已縮到 1600px） */
const MAX_BYTES = 4 * 1024 * 1024;

function photoId(request: Request): string | null {
  const id = new URL(request.url).searchParams.get("id");
  return isValidId(id) ? id : null;
}

/** 下載一張照片 */
export async function GET(request: Request) {
  try {
    checkAuth(request);
    const id = photoId(request);
    if (!id) return Response.json({ error: "Invalid id" }, { status: 400 });
    const stream = await storage()!.readPhoto(id);
    if (!stream) return Response.json({ error: "Not found" }, { status: 404 });
    return new Response(stream, {
      headers: {
        "Content-Type": "image/jpeg",
        // 照片 id 不會重複使用，內容不會變
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  } catch (e) {
    return syncError(e);
  }
}

/** 上傳一張照片（body 是 JPEG） */
export async function PUT(request: Request) {
  try {
    checkAuth(request);
    const id = photoId(request);
    if (!id) return Response.json({ error: "Invalid id" }, { status: 400 });
    const data = await request.arrayBuffer();
    if (data.byteLength === 0) return Response.json({ error: "Empty body" }, { status: 400 });
    if (data.byteLength > MAX_BYTES) return Response.json({ error: "Photo too large" }, { status: 413 });
    await storage()!.writePhoto(id, data);
    return Response.json({ ok: true });
  } catch (e) {
    return syncError(e);
  }
}
