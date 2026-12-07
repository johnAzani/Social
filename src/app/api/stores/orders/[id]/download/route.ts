import { NextResponse } from "next/server";
import { getCloudflareBindings, getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

const MIME_EXT: Record<string, string> = {
  "application/pdf": ".pdf",
  "application/zip": ".zip",
  "application/x-zip-compressed": ".zip",
  "application/epub+zip": ".epub",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "audio/mpeg": ".mp3",
  "audio/webm": ".webm",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
};

function slugifyTitle(t: string): string {
  const s = t
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return s || "download";
}

// GET /api/stores/orders/:id/download — buyer (or seller) fetches the purchased file.
// Unlike /api/media/[id] (public), this is gated on ownership of the order.
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const order = await db.get<{ product_id: string; buyer_id: string; seller_id: string }>(
    "SELECT product_id, buyer_id, seller_id FROM store_orders WHERE id = ?",
    String(id)
  );
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  const isBuyer = order.buyer_id === user.id;
  const isSeller = order.seller_id === user.id;
  if (!isBuyer && !isSeller) {
    // Platform role grants no access to paid deliverables
    return NextResponse.json({ error: "This order isn't yours" }, { status: 403 });
  }

  const product = await db.get<{ title: string; delivery_type: string; file_media_id: string | null }>(
    "SELECT title, delivery_type, file_media_id FROM store_products WHERE id = ?",
    order.product_id
  );
  if (!product || product.delivery_type !== "file" || !product.file_media_id) {
    return NextResponse.json({ error: "This order has no file to download" }, { status: 404 });
  }

  const asset = await db.get<{ mime_type: string; storage_path: string }>(
    "SELECT mime_type, storage_path FROM media_assets WHERE id = ?",
    product.file_media_id
  );
  if (!asset) return NextResponse.json({ error: "File no longer exists" }, { status: 404 });

  const ext = MIME_EXT[asset.mime_type] || "";
  const filename = `${slugifyTitle(product.title)}${ext}`;
  const headers = {
    "Content-Type": asset.mime_type,
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };

  if (asset.storage_path.startsWith("r2://")) {
    const { MEDIA_BUCKET } = await getCloudflareBindings();
    if (!MEDIA_BUCKET) return NextResponse.json({ error: "R2 storage unavailable" }, { status: 500 });
    const obj = await MEDIA_BUCKET.get(asset.storage_path.slice("r2://".length));
    if (!obj) return NextResponse.json({ error: "File not found" }, { status: 404 });
    const data = await obj.arrayBuffer();
    return new NextResponse(data, { status: 200, headers });
  }

  const fs = await import("node:fs");
  if (!fs.existsSync(asset.storage_path)) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }
  const data = fs.readFileSync(asset.storage_path);
  return new NextResponse(new Uint8Array(data), { status: 200, headers });
}
