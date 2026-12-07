import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

// DELETE /api/stores/me/products/:id — soft-remove from my store (orders keep working)
export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const res = await db.run(
    "UPDATE store_products SET active = 0, updated_at = ? WHERE id = ? AND seller_id = ?",
    Date.now(),
    String(id),
    user.id
  );
  if (res.changes < 1) return NextResponse.json({ error: "Product not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
