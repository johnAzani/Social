import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

// GET /api/stores/orders — products I purchased, with auto-delivery details
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ orders: [] });

  const db = await getDb();

  // Opportunistic escrow sweep: this endpoint is polled by the Purchases tab,
  // so it doubles as the timer for auto-release (no cron needed).
  try {
    const { sweepAutoReleaseEscrow } = await import("@/lib/store-escrow");
    await sweepAutoReleaseEscrow();
  } catch {
    // never block the purchases list on escrow housekeeping
  }

  const orders = await db.all<Record<string, unknown>>(
    `SELECT o.id as order_id, o.amount_cents, o.created_at, o.confirmed_at, o.escrow_cents,
            sp.title, sp.description, sp.delivery_type, sp.delivery_link, sp.id as product_id,
            st.name as store_name, st.handle as store_handle,
            u.username as seller_username, u.display_name as seller_name
     FROM store_orders o
     JOIN store_products sp ON sp.id = o.product_id
     JOIN stores st ON st.id = o.store_id
     JOIN users u ON u.id = o.seller_id
     WHERE o.buyer_id = ?
     ORDER BY o.created_at DESC
     LIMIT 50`,
    user.id
  );

  return NextResponse.json({
    orders: orders.map((o) => ({
      order_id: o.order_id,
      amount_cents: o.amount_cents,
      created_at: o.created_at,
      title: o.title,
      description: o.description,
      delivery_type: o.delivery_type,
      // File products are delivered through the authorized download endpoint;
      // link products reveal their link/key only to the buyer.
      download_url: o.delivery_type === "file" ? `/api/stores/orders/${o.order_id}/download` : null,
      delivery_link: o.delivery_type === "link" ? o.delivery_link : null,
      confirmed_at: o.confirmed_at ?? null,
      escrow_cents: o.escrow_cents ?? 0,
      // Delivery stays available regardless of confirmation — a buyer can
      // always re-download what they own.
      store_name: o.store_name,
      store_handle: o.store_handle,
      seller_username: o.seller_username,
      seller_name: o.seller_name,
    })),
  });
}
