import fs from "node:fs";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const db = getDb();
  const asset = db
    .prepare("SELECT mime_type, storage_path FROM media_assets WHERE id = ?")
    .get(id) as { mime_type: string; storage_path: string } | undefined;

  if (!asset || !fs.existsSync(asset.storage_path)) {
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
