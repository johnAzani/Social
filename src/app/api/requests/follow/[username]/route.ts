import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { acceptFollowRequest, declineFollowRequest } from "@/lib/requests";
import { logEvent } from "@/lib/analytics";

/**
 * Answer a follow request: POST accept, DELETE decline.
 *
 * The requester is named by username because that is what the notification already
 * carries (`entity_id`), and it keeps the URL the same shape as the follow route it
 * resolves. `getCurrentUser` is the only authority here — the notification's id is
 * never taken from the client, so one person cannot accept a request addressed to
 * somebody else.
 *
 * Both responses report `ok: false` when nothing was pending rather than pretending to
 * succeed: two devices tapping the same button, or a request already withdrawn by the
 * asker, must not look like a fresh approval.
 */
export async function POST(_req: Request, context: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { username } = await context.params;
  const ok = await acceptFollowRequest(me.id, decodeURIComponent(username));
  if (ok) void logEvent(me.id, "follow_request_accepted");
  return NextResponse.json({ ok, following: ok });
}

export async function DELETE(_req: Request, context: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { username } = await context.params;
  const ok = await declineFollowRequest(me.id, decodeURIComponent(username));
  if (ok) void logEvent(me.id, "follow_request_declined");
  return NextResponse.json({ ok });
}
