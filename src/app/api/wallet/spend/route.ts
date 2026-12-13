import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { logEvent } from "@/lib/analytics";

const PLATFORM_FEE_RATE = 0.1; // 10% platform commission on creator tips

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const type = String(body.type || "");
  if (!["pro_subscription", "tip", "boost"].includes(type)) {
    return NextResponse.json({ error: "Invalid spend type" }, { status: 400 });
  }

  // Idempotency: a double tap, a retry after a flaky response, or an app resumed
  // from background must not charge twice. The client sends a key; a repeat of the
  // same key for the same account returns the original transaction instead of
  // spending again. Optional, so older clients keep working.
  const idempotencyKey = String(body.idempotency_key || "").trim().slice(0, 100) || null;

  let amountCents = 200; // $2.00 — Elsku Verified badge
  const recipientId: string | null = body.recipientId ? String(body.recipientId) : null;
  const postId: string | null = body.postId ? String(body.postId) : null;

  if (type === "pro_subscription") {
    amountCents = 200; // $2.00 — 30 days of the Elsku Pro badge
  } else if (type === "boost") {
    const tier = String(body.boost_tier || "72h");
    if (tier === "24h") amountCents = 100;
    else if (tier === "7d") amountCents = 700;
    else amountCents = 300; // 72h default
    if (!postId) return NextResponse.json({ error: "postId required" }, { status: 400 });
  } else if (type === "tip") {
    amountCents = Math.max(100, Math.min(50000000, Math.round(Number(body.amount) || 100)));
    if (!recipientId) return NextResponse.json({ error: "recipientId required" }, { status: 400 });
    if (recipientId === user.id) return NextResponse.json({ error: "You cannot tip yourself" }, { status: 400 });
    const recipient = await getDb().then((d) =>
      d.get<{ id: string; tips_enabled: number }>(
        "SELECT id, COALESCE(tips_enabled, 0) as tips_enabled FROM users WHERE id = ? AND is_suspended = 0",
        recipientId
      )
    );
    if (!recipient) return NextResponse.json({ error: "That creator no longer exists." }, { status: 404 });
    if (!Number(recipient.tips_enabled)) {
      return NextResponse.json({ error: "This user has tips disabled." }, { status: 403 });
    }
  }

  const db = await getDb();

  if (idempotencyKey) {
    const prior = await db.get<{ id: string; amount_cents: number }>(
      "SELECT id, amount_cents FROM transactions WHERE user_id = ? AND idempotency_key = ?",
      user.id,
      idempotencyKey
    );
    if (prior) {
      // Already charged. Report success with the balance as it stands now, so a
      // retried request is indistinguishable from the original from the client's
      // point of view — and costs nothing.
      const row = await db.get<{ wallet_balance_cents?: number }>(
        "SELECT wallet_balance_cents FROM users WHERE id = ?",
        user.id
      );
      return NextResponse.json({
        ok: true,
        replayed: true,
        transaction_id: prior.id,
        new_balance_cents: Number(row?.wallet_balance_cents || 0),
      });
    }
  }

  const uRow = await db.get<{ wallet_balance_cents?: number }>(
    "SELECT wallet_balance_cents FROM users WHERE id = ?",
    user.id
  );
  const balance = Number(uRow?.wallet_balance_cents || 0);
  if (balance < amountCents) {
    return NextResponse.json(
      { error: `Insufficient wallet balance ($${(balance / 100).toFixed(2)}). Please fund your wallet first.` },
      { status: 402 }
    );
  }

  const platformFee = type === "tip" ? Math.round(amountCents * PLATFORM_FEE_RATE) : amountCents;
  const creatorEarning = type === "tip" ? amountCents - platformFee : 0;
  const now = Date.now();
  const txId = newId("tx");
  const txRef = `wallet_${type}_${now}_${Math.random().toString(36).slice(2, 7)}`;

  // Atomically deduct — the WHERE guard is the source of truth, not the balance read above.
  // If a concurrent spend already drained the wallet, bail out before crediting anyone.
  const refund = async () => {
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
      amountCents,
      Date.now(),
      user.id
    );
  };

  const deduction = await db.run(
    "UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ? WHERE id = ? AND wallet_balance_cents >= ?",
    amountCents,
    now,
    user.id,
    amountCents
  );
  if (deduction.changes < 1) {
    return NextResponse.json(
      { error: "Insufficient wallet balance. Please fund your wallet first." },
      { status: 402 }
    );
  }

  // The ledger row comes first, and its UNIQUE(user_id, idempotency_key) is the
  // real idempotency guard: two requests carrying the same key can both pass the
  // replay check above, but only one can insert. The loser must be told "already
  // charged" — not "something went wrong" — because from the client's point of
  // view nothing did.
  try {
    await db.run(
    `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents, platform_fee_cents, creator_earning_cents, currency, status, flw_tx_id, idempotency_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', 'completed', 'wallet', ?, ?)`,
    txId,
    txRef,
    user.id,
    recipientId,
    postId,
    type,
    amountCents,
    platformFee,
    creatorEarning,
    idempotencyKey,
    now
  );
  } catch (insertErr) {
    await refund();
    const duplicate = idempotencyKey
      ? await db.get<{ id: string }>(
          "SELECT id FROM transactions WHERE user_id = ? AND idempotency_key = ?",
          user.id,
          idempotencyKey
        )
      : undefined;
    if (duplicate) {
      const row = await db.get<{ wallet_balance_cents?: number }>(
        "SELECT wallet_balance_cents FROM users WHERE id = ?",
        user.id
      );
      return NextResponse.json({
        ok: true,
        replayed: true,
        transaction_id: duplicate.id,
        new_balance_cents: Number(row?.wallet_balance_cents || 0),
      });
    }
    console.error("wallet/spend ledger insert failed — refunding deduction", insertErr);
    return NextResponse.json(
      { error: "Something went wrong — your wallet was refunded. Please try again." },
      { status: 500 }
    );
  }

  // Fulfilment runs only once the charge is recorded, so a collision can never
  // pay the creator twice.
  try {

  // Fulfill immediately
  if (type === "pro_subscription") {
    // Pro is a paid badge that EXPIRES — it must never be confused with real
    // verification (is_verified), which only Elsku staff can grant. Buying it
    // extends the current period rather than resetting it.
    const PRO_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;
    const row = await db.get<{ pro_until: number }>("SELECT COALESCE(pro_until, 0) as pro_until FROM users WHERE id = ?", user.id);
    const base = Math.max(now, Number(row?.pro_until || 0));
    await db.run("UPDATE users SET pro_until = ?, updated_at = ? WHERE id = ?", base + PRO_PERIOD_MS, now, user.id);
  } else if (type === "boost" && postId) {
    const tier = String(body.boost_tier || "72h");
    const storedTier = tier === "custom" ? `custom:${amountCents}` : tier;
    const durationMs =
      tier === "custom"
        ? Math.min(30, Math.max(1, Math.round(amountCents / 100))) * 24 * 60 * 60 * 1000
        : tier === "24h"
        ? 24 * 60 * 60 * 1000
        : tier === "7d"
        ? 7 * 24 * 60 * 60 * 1000
        : 72 * 60 * 60 * 1000;
    const targetLocations = String(body.target_locations || "").trim().slice(0, 300);
    const targetInterests = String(body.target_interests || "").trim().slice(0, 300);
    const rawAud = String(body.target_audience || "all").trim().toLowerCase();
    const targetAudience = rawAud === "verified" || rawAud === "pro" ? rawAud : "all";
    const rawBoostGender = String(body.target_gender || "").trim().toLowerCase();
    const boostGender = rawBoostGender === "female" || rawBoostGender === "male" || rawBoostGender === "other" ? rawBoostGender : "";
    const boostAgeMin = Math.max(0, Math.min(120, Math.floor(Number(body.target_age_min || 0))));
    const boostAgeMax = Math.max(0, Math.min(120, Math.floor(Number(body.target_age_max || 0))));
    await db.run(
      `UPDATE posts
       SET boosted_until = ?, boost_tier = ?, boost_target_locations = ?, boost_target_interests = ?, boost_target_audience = ?,
           boost_target_gender = ?, boost_target_age_min = ?, boost_target_age_max = ?
       WHERE id = ?`,
      now + durationMs,
      storedTier,
      targetLocations,
      targetInterests,
      targetAudience,
      boostGender,
      boostAgeMin,
      boostAgeMax,
      postId
    );
  } else if (type === "tip" && recipientId) {
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
      creatorEarning,
      now,
      recipientId
    );
    try {
      await db.run(
        `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
         VALUES (?, ?, ?, 'tip', ?, ?, ?)`,
        newId("ntf"),
        recipientId,
        user.id,
        postId || txId,
        `@${user.username} tipped you $${(amountCents / 100).toFixed(2)}! $${(creatorEarning / 100).toFixed(2)} added to your Elsku Wallet.`,
        now
      );
    } catch (notifyErr) {
      console.error("tip notification failed (non-fatal)", notifyErr);
    }
  }

  } catch (err) {
    console.error("wallet/spend fulfillment failed — refunding deduction", err);
    await refund();
    return NextResponse.json(
      { error: "Something went wrong — your wallet was refunded. Please try again." },
      { status: 500 }
    );
  }

  // Funnel markers, recorded server-side at the point money actually moved.
  if (type === "pro_subscription") void logEvent(user.id, "pro_purchased");
  else if (type === "tip") void logEvent(user.id, "tip_sent");

  const after = await db.get<{ wallet_balance_cents?: number }>(
    "SELECT wallet_balance_cents FROM users WHERE id = ?",
    user.id
  );

  return NextResponse.json({
    ok: true,
    new_balance_cents: Number(after?.wallet_balance_cents ?? balance - amountCents),
  });
}
