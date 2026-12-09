import { getDb } from "./db";
import { createNotification } from "./auth";

export interface GroupPollRow {
  id: string;
  conversation_id: string;
  created_by: string;
  title: string;
  options: string;
  allow_multiple: number;
  start_time: number;
  end_time: number;
  status: string; // 'scheduled' | 'live' | 'closed' | 'cancelled'
  announced_at: number;
  created_at: number;
}

export function parsePollOptions(raw: string): string[] {
  try {
    const arr = JSON.parse(raw || "[]");
    if (!Array.isArray(arr)) return [];
    return arr.map((o) => String(o));
  } catch {
    return [];
  }
}

type Db = Awaited<ReturnType<typeof getDb>>;

/** Per-option vote counts plus the distinct number of members who voted. */
export async function pollTally(
  db: Db,
  pollId: string,
  optionCount: number
): Promise<{ counts: number[]; voter_count: number }> {
  const rows = await db.all<{ option_index: number; c: number }>(
    "SELECT option_index, COUNT(*) as c FROM group_poll_votes WHERE poll_id = ? GROUP BY option_index",
    pollId
  );
  const counts = new Array<number>(Math.max(0, optionCount)).fill(0);
  for (const r of rows) {
    const idx = Number(r.option_index);
    if (idx >= 0 && idx < counts.length) counts[idx] = Number(r.c);
  }
  const voters = await db.get<{ n: number }>(
    "SELECT COUNT(DISTINCT user_id) as n FROM group_poll_votes WHERE poll_id = ?",
    pollId
  );
  return { counts, voter_count: Number(voters?.n || 0) };
}

/**
 * Advances polls through their lifecycle: scheduled → live at start_time
 * (with a go-live notification for the whole group) and live → closed once a
 * set end_time passes. Called best-effort from every poll endpoint, the same
 * way quiz games are swept.
 */
export async function sweepGroupPolls(): Promise<void> {
  const db = await getDb();
  const now = Date.now();

  const dueStarts = await db.all<GroupPollRow & { conv_title: string }>(
    `SELECT p.*, COALESCE(c.title, '') as conv_title
     FROM group_polls p JOIN conversations c ON c.id = p.conversation_id
     WHERE p.status = 'scheduled' AND p.start_time <= ?`,
    now
  );
  for (const p of dueStarts) {
    await db.run(
      "UPDATE group_polls SET status = 'live', announced_at = ? WHERE id = ? AND status = 'scheduled'",
      now,
      p.id
    );
    const members = await db.all<{ user_id: string }>(
      "SELECT user_id FROM conversation_members WHERE conversation_id = ?",
      p.conversation_id
    );
    const where = p.conv_title || "your group";
    for (const m of members) {
      await createNotification({
        userId: m.user_id,
        type: "group_poll_start",
        entityId: p.id,
        message: `📊 Poll “${p.title}” is LIVE in “${where}” — open the group and vote!`,
      });
    }
  }

  const dueCloses = await db.all<GroupPollRow & { conv_title: string }>(
    `SELECT p.*, COALESCE(c.title, '') as conv_title
     FROM group_polls p JOIN conversations c ON c.id = p.conversation_id
     WHERE p.status = 'live' AND p.end_time > 0 AND p.end_time <= ?`,
    now
  );
  for (const p of dueCloses) {
    await db.run("UPDATE group_polls SET status = 'closed' WHERE id = ? AND status = 'live'", p.id);
    const options = parsePollOptions(p.options);
    const { counts, voter_count } = await pollTally(db, p.id, options.length);
    let topText = "no votes were cast";
    if (voter_count > 0) {
      let best = 0;
      for (let i = 1; i < counts.length; i++) if (counts[i] > counts[best]) best = i;
      topText = `“${options[best] || `Option ${best + 1}`}” leads with ${counts[best]} vote${counts[best] === 1 ? "" : "s"}`;
    }
    const members = await db.all<{ user_id: string }>(
      "SELECT user_id FROM conversation_members WHERE conversation_id = ?",
      p.conversation_id
    );
    const where = p.conv_title || "your group";
    for (const m of members) {
      await createNotification({
        userId: m.user_id,
        type: "group_poll_closed",
        entityId: p.id,
        message: `📊 Poll “${p.title}” closed in “${where}” — ${topText}.`,
      });
    }
  }
}
