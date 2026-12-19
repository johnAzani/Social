/**
 * The feed's poll payloads, loaded in three queries per page instead of three
 * per poll post.
 *
 * WHY THIS FILE EXISTS. The home feed's enrichment ran, for every served row
 * whose type is `poll`, three queries inside `Promise.all(rows.map(enrichRow))`:
 * the poll row, its options (with per-option vote counts), and the reader's
 * own vote. Against local SQLite that is microseconds per row and nothing ever
 * flinched; in production each is a D1 network hop, so a For You page carrying
 * four polls paid twelve extra hops per load — and the home page prefetches
 * BOTH ranked tabs shortly after paint, doubling it. Same family as the chat
 * list's 1+2N defect (§35): a latency cost that lives entirely in the database
 * that runs it, which is exactly the cost a local clock cannot show and a
 * counting querier can (§28.4).
 *
 * The batched shape: one query for every poll row under the page's poll posts,
 * one for every option of those polls (the per-option vote count stays a
 * correlated subquery INSIDE that one statement, where the database can answer
 * it without a hop), one for the reader's votes across those polls. Three,
 * whatever P is; zero when the page carries no poll, two when nobody is signed
 * in. The mapping afterwards is arithmetic in memory.
 *
 * Takes the same counting-friendly querier as the chat list's rows, so the
 * round trips are pinned constant in P by tests/feed-polls.mjs.
 */
import type { RowQuerier } from "./conversationRows";

export interface FeedPollOption {
  id: string;
  label: string;
  position: number;
  votes: number;
}

export interface FeedPoll {
  id: string;
  question: string;
  expires_at: number;
  options: FeedPollOption[];
  my_vote: string | null;
  total_votes: number;
}

interface PollRow {
  id: string;
  post_id: string;
  question: string;
  expires_at: number;
}
interface OptionRow {
  poll_id: string;
  id: string;
  label: string;
  position: number;
  votes: number | string;
}
interface VoteRow {
  poll_id: string;
  option_id: string;
}

/** Anything with an id and a type is enough to know what to ask for. */
export interface PollBearing {
  id?: unknown;
  post_type?: unknown;
}

function marks(n: number): string {
  return Array.from({ length: n }, () => "?").join(", ");
}

/**
 * postId → its poll payload, for every poll post in `posts` that still has a
 * poll row. A poll post whose poll row is gone (deleted out from under a
 * cached page) is simply absent, and the caller renders `poll: null` — the
 * same answer the old per-row `get` gave when it came back empty.
 */
export async function loadPollsForPosts(
  db: RowQuerier,
  posts: PollBearing[],
  meId: string | null | undefined
): Promise<Map<string, FeedPoll>> {
  const out = new Map<string, FeedPoll>();
  const postIds = (Array.isArray(posts) ? posts : [])
    .filter((r) => String(r?.post_type || "") === "poll")
    .map((r) => String(r?.id || ""))
    .filter(Boolean);
  if (postIds.length === 0) return out;

  const pollRows = await db.all<PollRow>(
    `SELECT id, post_id, question, expires_at FROM polls WHERE post_id IN (${marks(postIds.length)})`,
    ...postIds
  );
  if (pollRows.length === 0) return out;
  const pollIds = pollRows.map((p) => p.id);

  const optRows = await db.all<OptionRow>(
    `SELECT po.poll_id, po.id, po.label, po.position,
            (SELECT COUNT(*) FROM poll_votes pv WHERE pv.option_id = po.id) as votes
     FROM poll_options po WHERE po.poll_id IN (${marks(pollIds.length)})
     ORDER BY po.poll_id ASC, po.position ASC`,
    ...pollIds
  );

  // The reader's own vote across every poll on the page, in one hop. A reader
  // who is not signed in has no vote to fetch, so the query is not made.
  const voteRows = meId
    ? await db.all<VoteRow>(
        `SELECT poll_id, option_id FROM poll_votes WHERE poll_id IN (${marks(pollIds.length)}) AND user_id = ?`,
        ...pollIds,
        meId
      )
    : [];

  const optionsByPoll = new Map<string, FeedPollOption[]>();
  for (const o of optRows) {
    const list = optionsByPoll.get(o.poll_id) || [];
    list.push({
      id: String(o.id),
      label: String(o.label),
      position: Number(o.position),
      votes: Number(o.votes || 0),
    });
    optionsByPoll.set(o.poll_id, list);
  }
  const myVoteByPoll = new Map<string, string>();
  for (const v of voteRows) {
    // One vote per poll per reader is the publishing rule; if a legacy row
    // ever carries two, the first one in the batch wins, matching the old
    // per-poll `get` which could only ever return one row.
    if (!myVoteByPoll.has(v.poll_id)) myVoteByPoll.set(v.poll_id, String(v.option_id));
  }

  for (const p of pollRows) {
    const options = optionsByPoll.get(p.id) || [];
    const myVote = myVoteByPoll.get(p.id) || null;
    out.set(String(p.post_id), {
      id: String(p.id),
      question: String(p.question),
      expires_at: Number(p.expires_at),
      options,
      my_vote: myVote,
      total_votes: options.reduce((acc, o) => acc + o.votes, 0),
    });
  }
  return out;
}
