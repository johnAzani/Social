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

  // Minimum-interval guard: the honest client heartbeats at most every 2s
  // per mode (WhatsAppChat's signalTyping throttle), so a same-mode refresh
  // landing <1.5s after the last is a script hammering a write per call.
  // The row itself is the limiter — no counter table: a live row whose
  // expiry is still within 1.5s of a full TTL was refreshed just now.
  // Mode switches (text -> recording while composing) stay allowed, and a
  // lapsed row passes immediately. The client treats typing as fire-and-
  // forget, so a refusal here is invisible to honest users either way.
  const existing = await db.get<{ expires_at: number; mode: string }>(
    "SELECT expires_at, mode FROM typing_state WHERE conversation_id = ? AND user_id = ?",
    id,
    user.id
  );
  if (
    existing &&
    String(existing.mode || "text") === mode &&
    Number(existing.expires_at) > Date.now() + TYPING_TTL_MS - 1500
  ) {
    return NextResponse.json({ error: "Typing updates too frequent" }, { status: 429 });
  }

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
