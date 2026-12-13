import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { FUND_CURRENCIES, isSupportedFundCurrency } from "@/lib/fx";
import { getFlutterwaveTransferRate } from "@/lib/fx-live";
import { flutterwaveApiBase } from "@/lib/flutterwave";

// Flutterwave ONLY funds the Elsku Wallet. Every other transaction
// (tips, boosts, verified badge, ads, …) is settled in-app from the wallet.
// Users pay in their LOCAL currency; the wallet credit is computed from Flutterwave's
// live transfers/rates quote at payment-start (see src/lib/fx-live.ts) — never from a static table.
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const type = String(body.type || "");
  if (type !== "wallet_fund") {
    return NextResponse.json(
      { error: "Flutterwave is only used to fund your Elsku Wallet. For other purchases, pay from your wallet." },
      { status: 400 }
    );
  }

  // Local-currency funding: { amount: <local major units>, currency: "GHS" }
  const currency = String(body.currency || "NGN").trim().toUpperCase();
  if (!isSupportedFundCurrency(currency)) {
    return NextResponse.json(
      { error: `Unsupported currency '${currency}'. Supported: ${FUND_CURRENCIES.map((c) => c.code).join(", ")}` },
      { status: 400 }
    );
  }
  const localAmount = Math.floor(Number(body.amount) || 0);
  if (!Number.isFinite(localAmount) || localAmount < 1) {
    return NextResponse.json({ error: "Enter an amount greater than zero." }, { status: 400 });
  }
  // FX is LIVE or nothing happens — there is deliberately no static rate. If
  // Flutterwave can't quote us right now, no payment is started and no money moves.
  // USD→USD is definitionally 1:1 (not a static "table", just the unit) and needs no quote.
  let rate = 1;
  let usdCents = localAmount * 100;
  if (currency !== "USD") {
    const live = await getFlutterwaveTransferRate({ sourceCurrency: "USD", destinationCurrency: currency, destinationAmount: localAmount });
    if (!live) {
      return NextResponse.json(
        { error: "Could not fetch today's exchange rate — no payment was started. Please try again in a moment." },
        { status: 503 }
      );
    }
    rate = live.rate;
    usdCents = Math.round(live.sourceAmount * 100);
  }
  if (!Number.isFinite(usdCents) || usdCents < 200) {
    return NextResponse.json({ error: "Amount must be worth at least $2.00 at today's rate." }, { status: 400 });
  }
  if (usdCents > 100000000) {
    return NextResponse.json({ error: "Amount cannot be worth more than $1,000,000.00." }, { status: 400 });
  }
  const rateSource = currency === "USD" ? "usd_fixed" : "flutterwave_live";

  const secretKey = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!secretKey) {
    return NextResponse.json(
      {
        error:
          "Flutterwave is not configured yet. Add FLUTTERWAVE_SECRET_KEY in Cloudflare Workers → Settings → Variables and Secrets.",
      },
      { status: 503 }
    );
  }

  const recipientId: string | null = null;
  const postId: string | null = null;
  const description = `Fund Elsku Wallet ($${(usdCents / 100).toFixed(2)} ≈ ${localAmount.toLocaleString()} ${currency})`;

  const db = await getDb();
  const id = newId("tx");
  const txRef = `elsku_${type}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  await db.run(
    `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents, platform_fee_cents, creator_earning_cents, currency, status, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'pending', ?, ?)`,
    id,
    txRef,
    user.id,
    recipientId,
    postId,
    type,
    usdCents,
    currency,
    JSON.stringify({ local_amount: localAmount, local_currency: currency, fx_rate: rate, usd_cents: usdCents, rate_source: rateSource }),
    Date.now()
  );

  const origin = req.nextUrl.origin;
  const redirectUrl = `${origin}/api/payments/flutterwave/callback`;
  // The webhook URL is registered in the Flutterwave dashboard, not here, but
  // sending it alongside the payment is harmless and removes one more thing that
  // has to be configured by hand. If it is never registered, the reconciliation
  // sweep still settles the payment — see src/lib/payments/sweep.ts.
  const webhookUrl = `${origin}/api/payments/flutterwave/webhook`;

  let flwRes: Response;
  try {
    flwRes = await fetch(`${flutterwaveApiBase()}/v3/payments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tx_ref: txRef,
      amount: localAmount,
      currency,
      redirect_url: redirectUrl,
      webhook_url: webhookUrl,
      customer: {
        email: user.email || `${user.username}@kora.social`,
        name: user.display_name || user.username,
      },
      customizations: {
        title: "Elsku Social",
        description,
      },
      meta: {
        type,
        user_id: user.id,
        recipient_id: recipientId || "",
        post_id: postId || "",
        usd_cents: String(usdCents),
      },
    }),
    });
  } catch {
    await db.run("UPDATE transactions SET status = 'failed' WHERE id = ?", id);
    return NextResponse.json(
      { error: "Could not reach Flutterwave. Your payment was not started — please try again." },
      { status: 502 }
    );
  }

  const flwData = (await flwRes.json().catch(() => ({}))) as {
    status?: string;
    message?: string;
    data?: { link?: string };
  };

  if (!flwRes.ok || flwData.status !== "success" || !flwData.data?.link) {
    await db.run("UPDATE transactions SET status = 'failed' WHERE id = ?", id);
    return NextResponse.json(
      { error: flwData.message || "Could not initialize Flutterwave payment" },
      { status: 502 }
    );
  }

  return NextResponse.json({ link: flwData.data.link, tx_ref: txRef, usd_cents: usdCents });
}
