import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { FUND_CURRENCIES, isSupportedFundCurrency, localPerUsd, usdCentsToLocal } from "@/lib/fx";
import { getFlutterwaveTransferRate } from "@/lib/fx-live";

// Flutterwave ONLY funds the Kora Wallet. Every other transaction
// (tips, boosts, verified badge, ads, …) is settled in-app from the wallet.
// Users pay in their LOCAL currency; we quote server-side from the static FX
// table and settle in USD — see src/lib/fx.ts.
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const type = String(body.type || "");
  if (type !== "wallet_fund") {
    return NextResponse.json(
      { error: "Flutterwave is only used to fund your Kora Wallet. For other purchases, pay from your wallet." },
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
  const minLocal = Math.max(1, usdCentsToLocal(200, currency)); // ≥ $2.00
  const maxLocal = usdCentsToLocal(100000000, currency); // ≤ $1,000,000.00
  if (!Number.isFinite(localAmount) || localAmount < minLocal || localAmount > maxLocal) {
    return NextResponse.json(
      { error: `Amount must be between ${minLocal.toLocaleString()} and ${maxLocal.toLocaleString()} ${currency} (about $2–$1,000,000).` },
      { status: 400 }
    );
  }
  // FX: prefer Flutterwave's live transfer rate (updated 3–4× daily) over the
  // static table so the wallet credit tracks what Flutterwave will actually settle.
  const live = await getFlutterwaveTransferRate({ sourceCurrency: "USD", destinationCurrency: currency, destinationAmount: localAmount });
  const rate = live ? live.rate : localPerUsd(currency);
  const usdCents = live ? Math.round(live.sourceAmount * 100) : Math.round((localAmount / rate) * 100);
  const rateSource = live ? "flutterwave_live" : "static_fallback";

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
  const description = `Fund Kora Wallet ($${(usdCents / 100).toFixed(2)} ≈ ${localAmount.toLocaleString()} ${currency})`;

  const db = await getDb();
  const id = newId("tx");
  const txRef = `kora_${type}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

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

  let flwRes: Response;
  try {
    flwRes = await fetch("https://api.flutterwave.com/v3/payments", {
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
      customer: {
        email: user.email || `${user.username}@kora.social`,
        name: user.display_name || user.username,
      },
      customizations: {
        title: "Kora Social",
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
