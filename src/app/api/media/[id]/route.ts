import { NextResponse } from "next/server";
import { getCloudflareBindings, getDb } from "@/lib/db";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const db = await getDb();
  const asset = await db.get<{ mime_type: string; storage_path: string }>(
    "SELECT mime_type, storage_path FROM media_assets WHERE id = ?",
    id
  );

  if (!asset) {
    return NextResponse.json({ error: "Media not found" }, { status: 404 });
  }

  if (asset.storage_path.startsWith("r2://")) {
    const { MEDIA_BUCKET } = await getCloudflareBindings();
    if (!MEDIA_BUCKET) return NextResponse.json({ error: "R2 storage unavailable" }, { status: 500 });
    const key = asset.storage_path.slice("r2://".length);
    const obj = await MEDIA_BUCKET.get(key);
    if (!obj) return NextResponse.json({ error: "Media not found" }, { status: 404 });
    const data = await obj.arrayBuffer();
    return new NextResponse(data, {
      status: 200,
      headers: {
        "Content-Type": asset.mime_type,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const fs = await import("node:fs");
  if (!fs.existsSync(asset.storage_path)) {
    return NextResponse.json({ error: "Media not found" }, { status: 404 });
  }

  const data = fs.readFileSync(asset.storage_path);
  return new NextResponse(data, {
    status: 200,
    headers: {
      "Content-Type": asset.mime_type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
