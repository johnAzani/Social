import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { TYPING_TTL_MS } from "@/lib/presence";

/**
 * A typing heartbeat: "I am composing / recording right now". Ephemeral by
 * design — the row expires on its own (see TYPING_TTL_MS), so a client that dies
 * mid-sentence stops claiming the indicator without a goodbye call. The reader's
 * 3.5s poll picks the row up on its next pass; there is no socket to push it.
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  const mode = body.mode === "recording" ? "recording" : "text";

  const db = await getDb();
  const member = await db.get<{ n: number }>(
    "SELECT 1 as n FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    user.id
  );
  if (!member) return NextResponse.json({ error: "Not a member of this conversation" }, { status: 403 });

  await db.run(
    `INSERT INTO typing_state (conversation_id, user_id, mode, expires_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET mode = excluded.mode, expires_at = excluded.expires_at`,
    id,
    user.id,
    mode,
    Date.now() + TYPING_TTL_MS
  );
  return NextResponse.json({ ok: true });
}
