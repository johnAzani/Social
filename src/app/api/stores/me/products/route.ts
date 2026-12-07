import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { checkRateLimit, getCurrentUser } from "@/lib/auth";

// POST /api/stores/me/products — list a digital product in my store
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });
  if (!checkRateLimit(`store_product:${user.id}`, 30, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many products created — try again later" }, { status: 429 });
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

  return NextResponse.json({ product: { id } }, { status: 201 });
}
