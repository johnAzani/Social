import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

const PLATFORM_FEE_RATE = 0.1; // 10% platform commission on creator tips

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const type = String(body.type || "");
  if (!["pro_subscription", "tip", "boost"].includes(type)) {
    return NextResponse.json({ error: "Invalid spend type" }, { status: 400 });
  }

  let amountNgn = 2500;
  const recipientId: string | null = body.recipientId ? String(body.recipientId) : null;
  const postId: string | null = body.postId ? String(body.postId) : null;

  if (type === "pro_subscription") {
    amountNgn = 2500;
  } else if (type === "boost") {
    amountNgn = 1500;
    if (!postId) return NextResponse.json({ error: "postId required" }, { status: 400 });
  } else if (type === "tip") {
    amountNgn = Math.max(100, Math.min(500000, Math.round(Number(body.amount) || 500)));
    if (!recipientId) return NextResponse.json({ error: "recipientId required" }, { status: 400 });
    if (recipientId === user.id) return NextResponse.json({ error: "You cannot tip yourself" }, { status: 400 });
  }

  const db = await getDb();
  const uRow = await db.get<{ wallet_balance_ngn?: number }>(
    "SELECT wallet_balance_ngn FROM users WHERE id = ?",
    user.id
  );
  const balance = Number(uRow?.wallet_balance_ngn || 0);
  if (balance < amountNgn) {
    return NextResponse.json(
      { error: `Insufficient wallet balance (₦${balance.toLocaleString()}). Please fund your wallet first.` },
      { status: 402 }
    );
  }

  const platformFee = type === "tip" ? Math.round(amountNgn * PLATFORM_FEE_RATE) : amountNgn;
  const creatorEarning = type === "tip" ? amountNgn - platformFee : 0;
  const now = Date.now();
  const txId = newId("tx");
  const txRef = `wallet_${type}_${now}_${Math.random().toString(36).slice(2, 7)}`;

  // Deduct from sender's wallet
  await db.run(
    "UPDATE users SET wallet_balance_ngn = wallet_balance_ngn - ?, updated_at = ? WHERE id = ? AND wallet_balance_ngn >= ?",
    amountNgn,
    now,
    user.id,
    amountNgn
  );

  await db.run(
    `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_ngn, platform_fee_ngn, creator_earning_ngn, currency, status, flw_tx_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NGN', 'completed', 'wallet', ?)`,
    txId,
    txRef,
    user.id,
    recipientId,
    postId,
    type,
    amountNgn,
    platformFee,
    creatorEarning,
    now
  );

  // Fulfill immediately
  if (type === "pro_subscription") {
    await db.run("UPDATE users SET is_verified = 1, updated_at = ? WHERE id = ?", now, user.id);
  } else if (type === "boost" && postId) {
    await db.run("UPDATE posts SET boosted_until = ? WHERE id = ?", now + 72 * 60 * 60 * 1000, postId);
  } else if (type === "tip" && recipientId) {
    await db.run(
      "UPDATE users SET wallet_balance_ngn = wallet_balance_ngn + ?, updated_at = ? WHERE id = ?",
      creatorEarning,
      now,
      recipientId
    );
    await db.run(
      `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
       VALUES (?, ?, ?, 'tip', ?, ?, ?)`,
      newId("ntf"),
      recipientId,
      user.id,
      postId || txId,
      `@${user.username} tipped you ₦${amountNgn.toLocaleString()}! ₦${creatorEarning.toLocaleString()} added to your Kora Wallet.`,
      now
    );
  }

  return NextResponse.json({
    ok: true,
    new_balance_ngn: balance - amountNgn,
  });
}
