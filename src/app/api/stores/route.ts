import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { logEvent } from "@/lib/analytics";

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 30);
  return base || "store";
}

// POST /api/stores — create the signed-in user's store (one per user)
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });
  const storeLimit = await rateLimit(`store_create:${user.id}`, 5, 60 * 60 * 1000);
  if (!storeLimit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts — try again later", retry_after: storeLimit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(storeLimit.retryAfterSeconds) } }
    );
  }

  const body = await req.json().catch(() => ({}));
  const name = String(body.name || "").trim().slice(0, 60);
  const description = String(body.description || "").trim().slice(0, 280);
  if (name.length < 2) {
    return NextResponse.json({ error: "Store name must be at least 2 characters" }, { status: 400 });
  }

  const db = await getDb();
  const existing = await db.get<{ id: string }>("SELECT id FROM stores WHERE owner_id = ?", user.id);
  if (existing) {
    return NextResponse.json({ error: "You already have a store" }, { status: 409 });
  }

  const base = slugify(name);
  let handle = base;
  for (let i = 0; i < 8; i++) {
    const clash = await db.get<{ id: string }>("SELECT id FROM stores WHERE handle = ?", handle);
    if (!clash) break;
    handle = `${base}-${Math.random().toString(36).slice(2, 6)}`;
  }

  const id = newId("str");
  const now = Date.now();
  await db.run(
    "INSERT INTO stores (id, owner_id, handle, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    id,
    user.id,
    handle,
    name,
    description,
    now,
    now
  );

  void logEvent(user.id, "store_created");
  return NextResponse.json({ store: { id, handle, name, description, created_at: now } }, { status: 201 });
}
