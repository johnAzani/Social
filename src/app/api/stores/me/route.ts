import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

// GET /api/stores/me — my store, products and sales stats (seller view)
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ store: null }, { status: 200 });

  const db = await getDb();
  const store = await db.get<{
    id: string;
    handle: string;
    name: string;
    description: string;
    created_at: number;
  }>("SELECT id, handle, name, description, created_at FROM stores WHERE owner_id = ?", user.id);

  if (!store) return NextResponse.json({ store: null });

  const products = await db.all<{
    id: string;
    title: string;
    description: string;
    price_cents: number;
    delivery_type: string;
    delivery_link: string;
    active: number;
    file_media_id: string | null;
    created_at: number;
  }>(
    `SELECT id, title, description, price_cents, delivery_type, delivery_link, active, file_media_id, created_at
     FROM store_products WHERE store_id = ? AND active = 1 ORDER BY created_at DESC`,
    store.id
  );

  const stats = await db.get<{ orders: number; earned: number }>(
    `SELECT COUNT(*) as orders, COALESCE(SUM(seller_earning_cents), 0) as earned
     FROM store_orders WHERE seller_id = ?`,
    user.id
  );

  return NextResponse.json({
    store,
    products,
    stats: { orders: Number(stats?.orders || 0), earned_cents: Number(stats?.earned || 0) },
  });
}

// PATCH /api/stores/me — update store name / description
export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const name = String(body.name || "").trim().slice(0, 60);
  const description = String(body.description || "").trim().slice(0, 280);
  if (name.length < 2) return NextResponse.json({ error: "Store name must be at least 2 characters" }, { status: 400 });

  const db = await getDb();
  const res = await db.run(
    "UPDATE stores SET name = ?, description = ?, updated_at = ? WHERE owner_id = ?",
    name,
    description,
    Date.now(),
    user.id
  );
  if (res.changes < 1) return NextResponse.json({ error: "You don't have a store yet" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
