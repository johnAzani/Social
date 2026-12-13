import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { settleCharge, closeIfProviderAgreesFailed } from "@/lib/payments/settle";

/**
 * Where the customer's browser comes back after checkout.
 *
 * Everything here arrives in a query string, which means a stranger can write it.
 * So nothing in it is believed:
 *
 *  - `status` and `tx_ref` are only used to decide which row to *look at*. The
 *    charge itself is re-read from Flutterwave, and the amount compared against
 *    what we asked for, by settleCharge().
 *  - a `status` of "cancelled" is not taken at its word either: the row is only
 *    closed after Flutterwave agrees the charge did not succeed.
 *
 * This is one of three ways a payment gets noticed (see src/lib/payments/settle.ts)
 * and the only one that needs the customer to come back. If they close the tab, the
 * webhook or the reconciliation sweep settles it instead — which is the point of
 * routing all three through the same function.
 */
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const status = req.nextUrl.searchParams.get("status");
  const txRef = String(req.nextUrl.searchParams.get("tx_ref") || "").trim();
  const transactionId = req.nextUrl.searchParams.get("transaction_id");

  if (!txRef) {
    return NextResponse.redirect(`${origin}/?payment=cancelled`);
  }

  const db = await getDb();
  const tx = await db.get<{ id: string; status: string; type: string }>(
    "SELECT id, status, type FROM transactions WHERE tx_ref = ?",
    txRef
  );
  if (!tx) {
    return NextResponse.redirect(`${origin}/?payment=not_found`);
  }

  // Already settled (by the webhook or the sweep while this tab was in the
  // background) — report it as the success or failure it is, not as a new attempt.
  if (tx.status === "completed") {
    return NextResponse.redirect(`${origin}/?payment=success&type=${tx.type}`);
  }
  if (tx.status === "processing") {
    return NextResponse.redirect(`${origin}/?payment=processing&type=${tx.type}`);
  }

  if (status !== "successful" && status !== "completed") {
    // The customer says they cancelled — but the charge is the authority. If
    // Flutterwave has a successful charge anyway (a payment completed and then the
    // tab was closed and reopened), settle it rather than telling the user it
    // failed and stranding their money.
    const settled = await settleCharge(txRef, { transactionId });
    if (settled.outcome === "credited" || settled.outcome === "already_settled") {
      return NextResponse.redirect(`${origin}/?payment=success&type=${tx.type}`);
    }
    await closeIfProviderAgreesFailed(txRef);
    return NextResponse.redirect(`${origin}/?payment=cancelled&type=${tx.type}`);
  }

  if (!process.env.FLUTTERWAVE_SECRET_KEY) {
    return NextResponse.redirect(`${origin}/?payment=error&type=${tx.type}`);
  }

  try {
    const result = await settleCharge(txRef, { transactionId });
    if (result.outcome === "credited" || result.outcome === "already_settled") {
      return NextResponse.redirect(`${origin}/?payment=success&type=${tx.type}`);
    }
    if (result.outcome === "processing") {
      return NextResponse.redirect(`${origin}/?payment=processing&type=${tx.type}`);
    }
    if (result.outcome === "mismatch") {
      // Paid, but not for the amount we asked. Deliberately not called "failed":
      // the money did arrive, and support needs to see it.
      return NextResponse.redirect(`${origin}/?payment=review&type=${tx.type}`);
    }
    if (result.outcome === "failed") {
      return NextResponse.redirect(`${origin}/?payment=failed&type=${tx.type}`);
    }
    // Could not find out. The row is still pending, and the sweep will keep asking.
    return NextResponse.redirect(`${origin}/?payment=processing&type=${tx.type}`);
  } catch (err) {
    console.error("[elsku] flutterwave callback: settle threw, row left pending for the sweep", err);
    return NextResponse.redirect(`${origin}/?payment=processing&type=${tx.type}`);
  }
}
