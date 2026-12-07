import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

// GET /api/stores/products — browse active digital products across stores
export async function GET(req: Request) {
  const user = await getCurrentUser();
  const db = await getDb();
  const storeHandle = String(new URL(req.url).searchParams.get("store") || "").toLowerCase().trim().replace(/^@/, "");

  const products = await db.all<Record<string, unknown>>(
    `SELECT sp.id, sp.title, sp.description, sp.price_cents, sp.delivery_type, sp.created_at,
            sp.seller_id,
            st.name as store_name, st.handle as store_handle,
            u.username as seller_username, u.display_name as seller_name, u.is_verified as seller_verified,
            (SELECT COUNT(*) FROM store_orders o WHERE o.product_id = sp.id) as sale_count,
            ${user ? "(SELECT COUNT(*) FROM store_orders o WHERE o.product_id = sp.id AND o.buyer_id = ?) > 0" : "0"} as owned
     FROM store_products sp
     JOIN stores st ON st.id = sp.store_id
     JOIN users u ON u.id = sp.seller_id
     WHERE sp.active = 1 AND u.is_suspended = 0${storeHandle ? " AND st.handle = ?" : ""}
     ORDER BY sp.created_at DESC
     LIMIT 50`,
    ...(user ? [user.id] : []),
    ...(storeHandle ? [storeHandle] : [])
  );

  return NextResponse.json({
    products: products.map((p) => ({ ...p, owned: Boolean(Number(p.owned || 0)) })),
  });
}
