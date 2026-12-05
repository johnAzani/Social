import { NextResponse } from "next/server";
import { checkRateLimit, getCurrentUser } from "@/lib/auth";
import { saveUploadedMedia } from "@/lib/media";
import { getDb } from "@/lib/db";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { getDb } = await import("@/lib/db");
  const db = await getDb();

  // Admin media-upload controls: global switch + per-user switch
  const globalFlag = await db.get<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = 'media_uploads_enabled'"
  );
  if (globalFlag && String(globalFlag.value) === "0") {
    return NextResponse.json(
      { error: "Media uploads are temporarily disabled platform-wide by the administrator." },
      { status: 403 }
    );
  }
  const userFlag = await db.get<{ media_uploads_enabled: number }>(
    "SELECT COALESCE(media_uploads_enabled, 1) as media_uploads_enabled FROM users WHERE id = ?",
    user.id
  );
  if (userFlag && Number(userFlag.media_uploads_enabled) === 0) {
    return NextResponse.json(
      { error: "Media upload is disabled for your account by the administrator." },
      { status: 403 }
    );
  }

  if (!checkRateLimit(`upload:${user.id}`, 20, 60_000)) {
    return NextResponse.json({ error: "Upload rate limit reached. Try again in a minute." }, { status: 429 });
  }

  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing file field" }, { status: 400 });
    }

    const asset = await saveUploadedMedia(user.id, file);
    return NextResponse.json({ asset }, { status: 201 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Upload failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
