import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { currentPolicyVersion } from "@/lib/legal";

/**
 * POST /api/legal/accept — record that the signed-in account accepted the
 * current Terms + Privacy pair.
 *
 * This is the difference between having policy pages and having a consent
 * record: without this there is no proof anyone ever agreed. The version string
 * is server-generated (never taken from the client), so a client cannot claim to
 * have accepted a version that does not exist.
 */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const version = currentPolicyVersion();
  const now = Date.now();
  const db = await getDb();

  await db.run(
    "UPDATE users SET policy_accepted_version = ?, policy_accepted_at = ?, updated_at = ? WHERE id = ?",
    version,
    now,
    now,
    user.id
  );

  // Audit trail, so staff can answer "when did this account accept /terms?"
  await logAudit(user.id, "legal.accept", "user", user.id, version);

  return NextResponse.json({ ok: true, version, accepted_at: now });
}
