import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

  // Flutterwave ONLY funds the Kora Wallet. Every other transaction
  // (tips, boosts, verified badge, ads, …) is settled in-app from the wallet.
  const body = await req.json().catch(() => ({}));
  const type = String(body.type || "");
  if (type !== "wallet_fund") {
    return NextResponse.json(
      { error: "Flutterwave is only used to fund your Kora Wallet. For other purchases, pay from your wallet." },
      { status: 400 }
    );
  }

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
  const amountNgn = Math.max(500, Math.min(1000000, Math.round(Number(body.amount) || 2000)));
  const description = `Fund Kora Wallet (₦${amountNgn.toLocaleString()})`;

  const platformFee = 0;
  const creatorEarning = 0;

  const db = await getDb();
  const id = newId("tx");
  const txRef = `kora_${type}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  await db.run(
    `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_ngn, platform_fee_ngn, creator_earning_ngn, currency, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NGN', 'pending', ?)`,
    id,
    txRef,
    user.id,
    recipientId,
    postId,
    type,
    amountNgn,
    platformFee,
    creatorEarning,
    Date.now()
  );

  const origin = req.nextUrl.origin;
  const redirectUrl = `${origin}/api/payments/flutterwave/callback`;

  const flwRes = await fetch("https://api.flutterwave.com/v3/payments", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tx_ref: txRef,
      amount: amountNgn,
      currency: "NGN",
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
      },
    }),
  });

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

  return NextResponse.json({ link: flwData.data.link, tx_ref: txRef });
}
