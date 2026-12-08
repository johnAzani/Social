import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { acceptGroupAdd, declineGroupAdd } from "@/lib/requests";
import { logEvent } from "@/lib/analytics";

/**
 * Answer a group invitation: POST accept (join), DELETE decline.
 *
 * Accepting is the only path that writes a `conversation_members` row from an invite,
 * so there is exactly one place that can put somebody into a group they did not create
 * — and it is guarded by `WHERE status = 'pending'` in `acceptGroupAdd`, which makes a
 * double tap a no-op rather than a duplicate membership.
 *
 * The answer is about the *current user* only. The conversation id comes from the URL,
 * but nothing trusts it: a request row that does not name this user finds no pending
 * row and returns `ok: false`.
 */
export async function POST(_req: Request, context: { params: Promise<{ conversationId: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { conversationId } = await context.params;
  const id = decodeURIComponent(conversationId);
  const ok = await acceptGroupAdd(me.id, id);
  if (ok) void logEvent(me.id, "group_invite_accepted");
  return NextResponse.json({ ok, conversation_id: id, joined: ok });
}

export async function DELETE(_req: Request, context: { params: Promise<{ conversationId: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { conversationId } = await context.params;
  const id = decodeURIComponent(conversationId);
  const ok = await declineGroupAdd(me.id, id);
  if (ok) void logEvent(me.id, "group_invite_declined");
  return NextResponse.json({ ok });
}
