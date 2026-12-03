import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

const PLATFORM_FEE_RATE = 0.1; // 10% platform commission on creator tips

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });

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

  const body = await req.json().catch(() => ({}));
  const type = String(body.type || "");
  if (!["pro_subscription", "tip", "boost", "wallet_fund"].includes(type)) {
    return NextResponse.json({ error: "Invalid payment type" }, { status: 400 });
  }

  let amountNgn = 2500;
  let description = "Kora Pro Verified Badge (Monthly)";
  const recipientId: string | null = body.recipientId ? String(body.recipientId) : null;
  const postId: string | null = body.postId ? String(body.postId) : null;

  if (type === "wallet_fund") {
    amountNgn = Math.max(500, Math.min(1000000, Math.round(Number(body.amount) || 2000)));
    description = `Fund Kora Wallet (₦${amountNgn.toLocaleString()})`;
  } else if (type === "pro_subscription") {
    amountNgn = 2500;
    description = "Kora Pro Verified Badge (₦2,500)";
  } else if (type === "boost") {
    amountNgn = 1500;
    description = "Boost Post on Kora Feed (₦1,500)";
    if (!postId) return NextResponse.json({ error: "postId required" }, { status: 400 });
  } else if (type === "tip") {
    amountNgn = Math.max(200, Math.min(500000, Math.round(Number(body.amount) || 500)));
    description = `Tip Creator on Kora (₦${amountNgn.toLocaleString()})`;
    if (!recipientId) return NextResponse.json({ error: "recipientId required" }, { status: 400 });
  }

  const platformFee =
    type === "wallet_fund" ? 0 : type === "tip" ? Math.round(amountNgn * PLATFORM_FEE_RATE) : amountNgn;
  const creatorEarning = type === "tip" ? amountNgn - platformFee : 0;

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
