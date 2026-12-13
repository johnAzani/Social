import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { sendTelegramArchive } from "@/lib/telegram";
import { logEvent } from "@/lib/analytics";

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

  // Reporting a message or a group requires that the reporter could actually
  // see it — otherwise the endpoint becomes a way to fish for content in
  // conversations you were never part of.
  if (targetType === "message") {
    const msg = await db.get<{ conversation_id: string }>(
      "SELECT conversation_id FROM messages WHERE id = ?",
      targetId
    );
    if (!msg) return NextResponse.json({ error: "Message not found" }, { status: 404 });
    const member = await db.get(
      "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
      msg.conversation_id,
      user.id
    );
    if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  } else if (targetType === "conversation") {
    const member = await db.get(
      "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
      targetId,
      user.id
    );
    if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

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
  void sendTelegramArchive("alert", `[Elsku Report] ${targetType}:${targetId} reported by @${user.username}: ${reason}`);

  void logEvent(user.id, "report_created");

  return NextResponse.json({ id }, { status: 201 });
}
