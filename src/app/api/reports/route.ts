import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { sendTelegramArchive } from "@/lib/telegram";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const targetType = String(body.target_type || "post");
  const targetId = String(body.target_id || "").trim();
  const reason = String(body.reason || "").trim().slice(0, 400);

  if (!targetId || !reason) {
    return NextResponse.json({ error: "Target and reason are required" }, { status: 400 });
  }

  const db = await getDb();
  const id = newId("rpt");
  await db.run(
    `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    user.id,
    targetType,
    targetId,
    reason,
    Date.now()
  );

  await logAudit(user.id, "report.create", targetType, targetId, reason);
  void sendTelegramArchive("alert", `[Kora Report] ${targetType}:${targetId} reported by @${user.username}: ${reason}`);

  return NextResponse.json({ id }, { status: 201 });
}
