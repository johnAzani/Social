import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

// DELETE /api/stores/me/products/:id — soft-remove from my store.
//
// Delivery is permanent: once a product has been sold, delisting it must never
// break buyers' access. The row and its file stay in place; only the listing
// (active) is switched off.
export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

  const { id } = await context.params;
  const productId = String(id);
  const db = await getDb();

  const product = await db.get<{ id: string; file_media_id: string | null }>(
    "SELECT id, file_media_id FROM store_products WHERE id = ? AND seller_id = ?",
    productId,
    user.id
  );
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });

  const sold = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM store_orders WHERE product_id = ?",
    productId
  );

  await db.run(
    "UPDATE store_products SET active = 0, updated_at = ? WHERE id = ? AND seller_id = ?",
    Date.now(),
    productId,
    user.id
  );

  // The file itself is never deleted while anyone owns it — that would strand
  // buyers who already paid.
  return NextResponse.json({
    ok: true,
    delisted: true,
    kept_for_buyers: Number(sold?.c || 0),
    file_retained: Boolean(product.file_media_id) && Number(sold?.c || 0) > 0,
  });
}
