import { NextResponse } from "next/server";
import { getCloudflareBindings, getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * Serves an uploaded asset.
 *
 * Visibility rules:
 *  - Public surfaces (post, story, avatar, cover, voice notes, anything with no
 *    recorded purpose) are readable by anyone with the id — they're public
 *    content and are served straight from the CDN cache.
 *  - `store` assets are PAID deliverables. Only the seller who owns the file
 *    and buyers with an order for a product using it may read it. The bytes are
 *    never publicly cacheable, so the gate actually holds.
 *  - `chat` assets belong to a private conversation and require a signed-in
 *    member of a conversation where that file was actually sent.
 */
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const db = await getDb();
  const asset = await db.get<{
    uploader_id: string;
    mime_type: string;
    storage_path: string;
    purpose: string;
    filename: string;
  }>(
    "SELECT uploader_id, mime_type, storage_path, purpose, filename FROM media_assets WHERE id = ?",
    id
  );

  if (!asset) {
    return NextResponse.json({ error: "Media not found" }, { status: 404 });
  }

  const purpose = (asset.purpose || "").toLowerCase();
  const gated = purpose === "store" || purpose === "chat";

  if (gated) {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to view this file" }, { status: 401 });
    }

    let allowed = user.id === asset.uploader_id || user.role === "admin";

    if (!allowed && purpose === "store") {
      // Buyer of any product that delivers this very file. An order row only
      // exists once payment has settled, so its presence is the entitlement.
      const order = await db.get(
        `SELECT 1 FROM store_orders o
         JOIN store_products p ON p.id = o.product_id
         WHERE p.file_media_id = ? AND o.buyer_id = ?
         LIMIT 1`,
        id,
        user.id
      );
      allowed = Boolean(order);
    }

    if (!allowed && purpose === "chat") {
      // Member of a conversation where this file was actually sent.
      const member = await db.get(
        `SELECT 1 FROM messages m
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
         WHERE m.media_url = ? AND cm.user_id = ?
         LIMIT 1`,
        `/api/media/${id}`,
        user.id
      );
      allowed = Boolean(member);
    }

    if (!allowed) {
      return NextResponse.json(
        { error: purpose === "store" ? "Buy this product to download the file" : "You don't have access to this file" },
        { status: 403 }
      );
    }
  }

  const headers: Record<string, string> = {
    "Content-Type": asset.mime_type,
    // Gated files stay private; public content is immutable and CDN-cached.
    "Cache-Control": gated ? "private, no-store" : "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    // Stored files are attachments, never active content rendered on our origin.
    "Content-Disposition": `inline; filename="${asset.filename.replace(/[^\w.\-]/g, "_")}"`,
    "Cross-Origin-Resource-Policy": "same-site",
  };

  if (asset.storage_path.startsWith("r2://")) {
    const { MEDIA_BUCKET } = await getCloudflareBindings();
    if (!MEDIA_BUCKET) return NextResponse.json({ error: "R2 storage unavailable" }, { status: 500 });
    const key = asset.storage_path.slice("r2://".length);
    const obj = await MEDIA_BUCKET.get(key);
    if (!obj) return NextResponse.json({ error: "Media not found" }, { status: 404 });
    const data = await obj.arrayBuffer();
    return new NextResponse(data, { status: 200, headers });
  }

  const fs = await import("node:fs");
  if (!fs.existsSync(asset.storage_path)) {
    return NextResponse.json({ error: "Media not found" }, { status: 404 });
  }

  const data = fs.readFileSync(asset.storage_path);
  return new NextResponse(data, { status: 200, headers });
}
