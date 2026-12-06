import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";

// Verifies a Nigerian bank account number and returns the account holder's name,
// so withdrawals can't be sent to a mistyped account. Uses Flutterwave's
// /v3/accounts/resolve endpoint with the server-side secret key.
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const accountNumber = String(body.account_number || "").replace(/\D/g, "");
  const bankCode = String(body.bank_code || "").trim();

  if (accountNumber.length !== 10 || !bankCode) {
    return NextResponse.json({ error: "Enter a 10-digit account number and bank." }, { status: 400 });
  }

  const flwKey = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!flwKey) {
    return NextResponse.json(
      { error: "Bank verification is not configured on this server." },
      { status: 503 }
    );
  }

  try {
    const res = await fetch("https://api.flutterwave.com/v3/accounts/resolve", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${flwKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ account_number: accountNumber, account_bank: bankCode }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      status?: string;
      message?: string;
      data?: { account_name?: string; account_number?: string };
    };
    if (!res.ok || data.status !== "success" || !data.data?.account_name) {
      return NextResponse.json(
        { error: data.message || "Could not verify account. Check the number and bank." },
        { status: 422 }
      );
    }
    return NextResponse.json({ account_name: String(data.data.account_name).slice(0, 80) });
  } catch {
    return NextResponse.json({ error: "Could not reach Flutterwave to verify the account." }, { status: 502 });
  }
}
