import { NextResponse } from "next/server";
import { normalizeLqip } from "@/lib/lqip";
import { getCurrentUser } from "@/lib/auth";
import { mediaKindForMime, saveUploadedMedia } from "@/lib/media";
import { normalizeHexColor } from "@/lib/dominant-color";
import { getDb } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import {
  UPLOAD_CATEGORY_KEYS,
  UPLOAD_CATEGORY_LABELS,
  UPLOAD_PURPOSES,
  uploadKeyForKind,
  uploadKeyForPurpose,
} from "@/lib/upload-categories";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();

  // Bound the request before its body is parsed: the limiter keys on the
  // member alone, and an unparsed flood of bodies should cost the sender a
  // rejected request, not the server a full buffer per attempt. Gate
  // decisions below still need the parsed form — this one does not.
  const uploadLimit = await rateLimit(`upload:${user.id}`, 20, 60_000);
  if (!uploadLimit.allowed) {
    return NextResponse.json(
      { error: "Upload rate limit reached. Try again in a minute.", retry_after: uploadLimit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(uploadLimit.retryAfterSeconds) } }
    );
  }

  // Parse the form next: gate decisions need the declared purpose and the MIME kind
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Invalid upload form" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Missing file field" }, { status: 400 });
  }
  const purpose = String(form.get("purpose") || "").trim().toLowerCase();
  if (purpose && !UPLOAD_PURPOSES.includes(purpose)) {
    return NextResponse.json({ error: `Unknown upload purpose: ${purpose}` }, { status: 400 });
  }

  // Admin media-upload controls: platform-wide switches + per-user switches
  // (master switch, per-type switch, per-surface switch — all must allow the upload)
  const inKeys = ["media_uploads_enabled", ...UPLOAD_CATEGORY_KEYS];
  const settingRows = await db.all<{ key: string; value: string }>(
    `SELECT key, value FROM app_settings WHERE key IN (${inKeys.map(() => "?").join(", ")})`,
    ...inKeys
  );
  const globalFlags = new Map(settingRows.map((r) => [r.key, String(r.value) !== "0"]));
  const globalOn = (key: string) => globalFlags.get(key) ?? true;

  const catCols = UPLOAD_CATEGORY_KEYS.map((k) => `COALESCE(${k}, 1) as ${k}`).join(", ");
  const userRow = await db.get<Record<string, number>>(
    `SELECT media_uploads_enabled, ${catCols} FROM users WHERE id = ?`,
    user.id
  );
  const userOn = (key: string) => (userRow ? Number(userRow[key] ?? 1) !== 0 : true);

  if (!globalOn("media_uploads_enabled")) {
    return NextResponse.json(
      { error: "Media uploads are temporarily disabled platform-wide by the administrator." },
      { status: 403 }
    );
  }
  if (userRow && Number(userRow.media_uploads_enabled) === 0) {
    return NextResponse.json(
      { error: "Media upload is disabled for your account by the administrator." },
      { status: 403 }
    );
  }

  // Type axis (derived from the file's MIME type, e.g. Photos / Videos / Audio)
  const checks: string[] = [];
  const kind = mediaKindForMime(file.type);
  const kindKey = kind ? uploadKeyForKind(kind) : null;
  if (kindKey) checks.push(kindKey);
  // 'file' deliverables (PDF/ZIP/EPUB) are gated solely by the upload_store_enabled surface switch below
  if (kind === "file" && purpose !== "store") {
    return NextResponse.json({ error: "Documents can only be uploaded as store products." }, { status: 403 });
  }
  // Surface axis (declared by the client, e.g. Posts / Stories / Avatars / …)
  if (purpose) {
    const purposeKey = uploadKeyForPurpose(purpose);
    if (purposeKey) checks.push(purposeKey);
  }

  for (const key of checks) {
    const label = UPLOAD_CATEGORY_LABELS[key] || key;
    if (!globalOn(key)) {
      return NextResponse.json(
        { error: `${label} uploads are temporarily disabled platform-wide by the administrator.` },
        { status: 403 }
      );
    }
    if (!userOn(key)) {
      return NextResponse.json(
        { error: `${label} uploads are disabled for your account by the administrator.` },
        { status: 403 }
      );
    }
  }
  try {
    const w = Math.min(20000, Math.max(0, Math.round(Number(form.get("w")) || 0)));
    const h = Math.min(20000, Math.max(0, Math.round(Number(form.get("h")) || 0)));
    // A hint the client measured from bytes it already holds. It lands in a
    // style attribute, so saveUploadedMedia validates it as a hex colour.
    const bg = normalizeHexColor(form.get("bg"));
    const lqip = normalizeLqip(form.get("lqip"));
    const asset = await saveUploadedMedia(user.id, file, purpose, { w, h, bg, lqip });
    return NextResponse.json({ asset }, { status: 201 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Upload failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
