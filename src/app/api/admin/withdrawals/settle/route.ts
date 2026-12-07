import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { settleWithdrawals } from "@/lib/withdrawals";

/**
 * Resolve pending withdrawals now.
 *
 * The settlement sweep also runs on ordinary requests, so this endpoint is not
 * what makes payouts safe — it is what makes them *actionable*: an admin looking
 * at a stuck payout needs a button that says "find out what happened at
 * Flutterwave", not "wait for the next page load". Every step it triggers is the
 * same guarded logic the sweep uses, so pressing it twice cannot pay twice.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const id = String(body.id || "").trim();
  if (id && !/^wd_[A-Za-z0-9]+$/.test(id)) {
    return NextResponse.json({ error: "Invalid withdrawal id" }, { status: 400 });
  }

  const result = await settleWithdrawals({ force: true, ...(id ? { ids: [id] } : {}) });
  await logAudit(user.id, "withdrawal_settle", "transaction", id || "", JSON.stringify(result));
  return NextResponse.json({ ok: true, ...result });
}
