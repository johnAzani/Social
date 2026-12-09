import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { sweepGroupPolls, parsePollOptions, pollTally, type GroupPollRow } from "@/lib/group-polls";

async function requireMembership(db: Awaited<ReturnType<typeof getDb>>, conversationId: string, userId: string) {
  return db.get<{ is_admin: number }>(
    "SELECT COALESCE(is_admin, 0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    conversationId,
    userId
  );
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const conversationId = url.searchParams.get("conversation_id") || "";
  if (!conversationId) return NextResponse.json({ error: "Missing conversation_id" }, { status: 400 });

  try {
    await sweepGroupPolls();
  } catch {
    // best-effort
  }

  const db = await getDb();
  const member = await requireMembership(db, conversationId, user.id);
  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const polls = await db.all<GroupPollRow & { creator_username: string }>(
    `SELECT p.*, COALESCE((SELECT username FROM users WHERE id = p.created_by), '') as creator_username
     FROM group_polls p
     WHERE p.conversation_id = ?
     ORDER BY CASE p.status WHEN 'live' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END,
              CASE WHEN p.status = 'scheduled' THEN p.start_time ELSE -p.start_time END ASC,
              p.created_at DESC
     LIMIT 20`,
    conversationId
  );

  const payload = [];
  for (const p of polls) {
    const options = parsePollOptions(p.options);
    const { counts, voter_count } = await pollTally(db, p.id, options.length);
    const mine = await db.all<{ option_index: number }>(
      "SELECT option_index FROM group_poll_votes WHERE poll_id = ? AND user_id = ? ORDER BY option_index ASC",
      p.id,
      user.id
    );
    payload.push({
      id: p.id,
      conversation_id: p.conversation_id,
      created_by: p.created_by,
      creator_username: p.creator_username,
      title: p.title,
      options,
      allow_multiple: Number(p.allow_multiple || 0),
      status: p.status,
      start_time: Number(p.start_time),
      end_time: Number(p.end_time || 0),
      created_at: Number(p.created_at),
      counts,
      voter_count,
      my_votes: mine.map((r) => Number(r.option_index)),
    });
  }

  return NextResponse.json({ polls: payload });
}

// POST — group admins create (and optionally schedule) a poll.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const conversationId = String(body.conversation_id || "");
  if (!conversationId) return NextResponse.json({ error: "Missing conversation_id" }, { status: 400 });

  const db = await getDb();
  const conv = await db.get<{ is_group: number; created_by: string }>(
    "SELECT COALESCE(is_group, 0) as is_group, COALESCE(created_by, '') as created_by FROM conversations WHERE id = ?",
    conversationId
  );
  if (!conv || Number(conv.is_group) !== 1) {
    return NextResponse.json({ error: "Polls can only be created in group chats" }, { status: 400 });
  }
  const member = await requireMembership(db, conversationId, user.id);
  const isGroupAdmin = Boolean(member && Number(member.is_admin) === 1) || conv.created_by === user.id;
  if (!isGroupAdmin) {
    return NextResponse.json({ error: "Only group admins can create polls" }, { status: 403 });
  }

  const title = String(body.title || "").trim().slice(0, 100);
  if (title.length < 3) return NextResponse.json({ error: "Poll question must be at least 3 characters" }, { status: 400 });

  const rawOptions = Array.isArray(body.options) ? body.options.map((o: unknown) => String(o || "").trim()).filter(Boolean) : [];
  if (rawOptions.length < 2) return NextResponse.json({ error: "A poll needs at least 2 options" }, { status: 400 });
  if (rawOptions.length > 12) return NextResponse.json({ error: "A poll can have at most 12 options" }, { status: 400 });
  if (rawOptions.some((o: string) => o.length > 120)) {
    return NextResponse.json({ error: "Keep every option under 120 characters" }, { status: 400 });
  }
  if (new Set(rawOptions.map((o: string) => o.toLowerCase())).size !== rawOptions.length) {
    return NextResponse.json({ error: "Poll options must be different" }, { status: 400 });
  }

  const allowMultiple = body.allow_multiple ? 1 : 0;
  const now = Date.now();
  const startTime = Number(body.start_time) || 0;
  const scheduled = startTime > now + 15_000;
  const startAt = scheduled ? startTime : now;

  const durationSeconds = Number(body.duration_seconds) || 0;
  let endTime = Number(body.end_time) || 0;
  if (!endTime && durationSeconds > 0) endTime = startAt + durationSeconds * 1000;
  if (endTime && endTime <= startAt) {
    return NextResponse.json({ error: "The poll must end after it starts" }, { status: 400 });
  }

  const id = newId("poll");
  await db.run(
    `INSERT INTO group_polls (id, conversation_id, created_by, title, options, allow_multiple, start_time, end_time, status, announced_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    id,
    conversationId,
    user.id,
    title,
    JSON.stringify(rawOptions.slice(0, 12)),
    allowMultiple,
    startAt,
    endTime,
    scheduled ? "scheduled" : "live",
    now
  );

  return NextResponse.json({ ok: true, poll_id: id, status: scheduled ? "scheduled" : "live" }, { status: 201 });
}
