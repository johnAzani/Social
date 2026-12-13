import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { logEvent } from "@/lib/analytics";

/**
 * Delivery-link sanity check at listing time.
 *
 * Once sold, delivery is final — so an obviously broken link must not reach the
 * store. But a link check can only ever be a *warning* system, never a gate:
 * serverless egress is restricted, hosts block bots, and slow sites time out.
 * A fail-closed check would block every legitimate listing whenever Elsku's own
 * egress hiccups. So we only reject links we can positively prove are unusable:
 *
 *   reject  non-http(s) schemes, links pointing back at Elsku itself
 *   accept  well-formed http(s) links (including plain "access key" strings,
 *           which have nothing to fetch)
 *
 * Reachability is deliberately NOT enforced. The purchase path re-validates the
 * link's shape, and a link that dies in the meantime is what the admin dispute
 * path is for — the buyer is made whole, never told "you should have checked".
 */
function checkDeliveryLink(raw: string): { ok: true } | { ok: false; error: string } {
  // Anything carrying a URI scheme must be http(s). A scheme-less string is a
  // plain access key / licence code, which is fine; "javascript:", "data:" and
  // friends are not — the link is rendered as an href in the buyer's Purchases
  // tab, so those are an injection vector, not a deliverable.
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw);
  if (scheme && !/^https?$/i.test(scheme[1])) {
    return { ok: false, error: "Delivery links must start with http:// or https:// (or be a plain access key)." };
  }
  if (!/^https?:\/\//i.test(raw)) return { ok: true }; // access key / licence code

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "That doesn't look like a valid link — check it and save again. Nothing was saved." };
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    return { ok: false, error: "Delivery links must start with http:// or https://" };
  }

  const host = url.hostname.toLowerCase();
  const selfHost = (process.env.KORA_PUBLIC_HOST || "").toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".workers.dev") || (selfHost && host === selfHost)) {
    return { ok: false, error: "That link points back at Elsku — buyers need a link to your actual product." };
  }
  return { ok: true };
}

// POST /api/stores/me/products — list a digital product in my store
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });
  const productLimit = await rateLimit(`store_product:${user.id}`, 30, 60 * 60 * 1000);
  if (!productLimit.allowed) {
    return NextResponse.json(
      { error: "Too many products created — try again later", retry_after: productLimit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(productLimit.retryAfterSeconds) } }
    );
  }

  const body = await req.json().catch(() => ({}));
  const title = String(body.title || "").trim().slice(0, 120);
  const description = String(body.description || "").trim().slice(0, 500);
  const priceCents = Math.round(Number(body.priceCents));
  const deliveryType = body.deliveryType === "link" ? "link" : "file";
  const fileMediaId = body.fileMediaId ? String(body.fileMediaId) : null;
  const deliveryLink = String(body.deliveryLink || "").trim().slice(0, 500);

  if (title.length < 2) return NextResponse.json({ error: "Title must be at least 2 characters" }, { status: 400 });
  if (!Number.isFinite(priceCents) || priceCents < 0 || priceCents > 50000000) {
    return NextResponse.json({ error: "Price must be between $0 and $500,000" }, { status: 400 });
  }

  const db = await getDb();
  const store = await db.get<{ id: string }>("SELECT id FROM stores WHERE owner_id = ?", user.id);
  if (!store) return NextResponse.json({ error: "Create your store first" }, { status: 409 });

  if (deliveryType === "file") {
    if (!fileMediaId) return NextResponse.json({ error: "Attach the file buyers will receive" }, { status: 400 });
    const asset = await db.get<{ id: string }>(
      "SELECT id FROM media_assets WHERE id = ? AND uploader_id = ?",
      fileMediaId,
      user.id
    );
    if (!asset) return NextResponse.json({ error: "Uploaded file not found — upload it as a store product file first" }, { status: 400 });
  } else if (deliveryLink.length < 3) {
    return NextResponse.json({ error: "Provide the link or access key buyers receive after purchase" }, { status: 400 });
  } else {
    // Delivery is guaranteed before money moves, so a broken link must be
    // caught here — once listed and sold, the sale is final.
    const check = checkDeliveryLink(deliveryLink);
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }
  }

  const id = newId("prd");
  const now = Date.now();
  await db.run(
    `INSERT INTO store_products (id, store_id, seller_id, title, description, price_cents, delivery_type, file_media_id, delivery_link, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    id,
    store.id,
    user.id,
    title,
    description,
    priceCents,
    deliveryType,
    deliveryType === "file" ? fileMediaId : null,
    deliveryType === "link" ? deliveryLink : "",
    now,
    now
  );

  void logEvent(user.id, "product_created");

  return NextResponse.json({ product: { id } }, { status: 201 });
}
