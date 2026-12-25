import { renderableCommentClause } from "@/lib/commentThreads";
import { getDb, newId } from "./db";
import { computeFeedScore } from "./ranking";
import { createNotification } from "./auth";

/**
 * "Send a notification to inactive users — maybe a post that is trending, or one
 * they might like. You know, now big brands do it."
 *
 * They do, and most of it is a dark pattern: a push that implies somebody is
 * talking to you ("X mentioned you", "someone liked your post") when what
 * actually happened is a growth team needed a reason to interrupt you. This is
 * the version that can be defended out loud, and every rule below is one of the
 * ways the dark version gets caught.
 *
 *  1. **Inactive means measured, not assumed.** A person counts as away only
 *     when every signal the app has is old: the chat poll's `last_seen_at`, the
 *     newest session, the newest feed view, and the newest analytics event. The
 *     `MAX` over four tables is deliberately conservative — believing somebody
 *     left when they did not is the failure mode that ends in an uninstall, and
 *     it is invisible from the server. (Note `users.last_seen_at` is bumped by
 *     the conversations poll only, which is exactly why it cannot be trusted
 *     alone: a person who reads the feed every day and never opens chat would
 *     look gone.)
 *  2. **The nudge is capped per person, and the cap is a record they can see.**
 *     One nudge per `COOLDOWN_MS`, proved by the bell row this very nudge wrote.
 *     No hidden counter, no new table: the person can open their notifications
 *     and see the one we sent, which is the whole difference between a reminder
 *     and a drip campaign.
 *  3. **Two kinds, two permissions, and neither lies about which it is.**
 *     A post from somebody they FOLLOW is content they asked for, so it rides
 *     the `social` switch (on by default) and says who posted. A post from a
 *     stranger that happens to be doing well is marketing, so it rides the
 *     `marketing` switch — off by default — and says "trending". Big brands blur
 *     that line because blurring it is the growth.
 *  4. **Never about somebody they blocked or muted**, never about a private
 *     account's post, never about a post they already saw, never their own.
 *  5. **Bounded per run.** A daily job that can message the whole user base in
 *     one pass is one bad query away from a mass-send. `MAX_PER_RUN` is the
 *     fuse, and the ranking is the app's own transparent `computeFeedScore`, so
 *     "trending" here means the same thing it means in the feed.
 *
 * Delivery goes through `createNotification`, so the preference check, the bell
 * row, the deep link, the sender's face and the post's picture all behave exactly
 * as they do for a like or a message. This file decides *who* and *what*, never
 * *how*.
 */

/** A week without the app talking to us counts as away. */
export const INACTIVE_MS = 7 * 86_400_000;
/** At most one nudge a fortnight, per person, whichever kind it was. */
export const COOLDOWN_MS = 14 * 86_400_000;
/** The fuse: how many people one run may nudge. */
export const MAX_PER_RUN = 50;
/** How fresh a post has to be to be worth interrupting somebody for. */
export const POST_MAX_AGE_MS = 7 * 86_400_000;
/** Candidates scored per person before one is picked. Bounded, not "the feed". */
const CANDIDATES_PER_PERSON = 12;

/** The two kinds, and the notification type each writes. */
export const COMEBACK_TYPES = ["comeback_follow", "comeback_trending"] as const;
export type ComebackType = (typeof COMEBACK_TYPES)[number];

export type ReengageRow = {
  id: string;
  username: string;
  display_name: string;
  last_activity: number;
  /**
   * Both category switches, carried on the row rather than read again per person.
   * They decide WHICH nudge is allowed, not only whether one is: a follow-post
   * nudge rides `social`, a stranger's trending post rides `marketing`.
   */
  notify_social: number;
  notify_marketing: number;
};

export type ReengageChoice = {
  kind: ComebackType;
  postId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  score: number;
};

export type ReengageReport = {
  dry: boolean;
  inactiveMs: number;
  cooldownMs: number;
  limit: number;
  /** People the query considered away, eligible and not recently nudged. */
  candidates: number;
  /** Of those, how many had something worth saying. */
  withPost: number;
  sent: number;
  byKind: Record<string, number>;
  /** Which post each person was told about, so a run can be audited. */
  picks: { user: string; kind: ComebackType; post: string; score: number }[];
  skipped: { noPushChannel: number; nudgedRecently: number; marketingOff: number; nothingToSay: number };
};

/**
 * The newest moment this person's app talked to us, across every signal there
 * is. Zero means "never seen", which counts as away — a signed-up account that
 * never opened the app is the person most worth one honest nudge.
 */
export async function lastActivityFor(userId: string): Promise<number> {
  const db = await getDb();
  const row = await db.get<{ last_activity?: number }>(
    `SELECT MAX(
       COALESCE(u.last_seen_at, 0),
       (SELECT COALESCE(MAX(s.created_at), 0) FROM sessions s WHERE s.user_id = u.id),
       (SELECT COALESCE(MAX(pv.last_seen_at), 0) FROM post_views pv WHERE pv.user_id = u.id),
       (SELECT COALESCE(MAX(ae.created_at), 0) FROM analytics_events ae WHERE ae.user_id = u.id)
     ) AS last_activity
     FROM users u WHERE u.id = ?`,
    userId
  );
  return Number(row?.last_activity || 0);
}

/**
 * Who is away, reachable, allows this, and has not been nudged recently.
 *
 * One query, bounded, ordered by the longest absence first: the person who has
 * been gone the longest is the one a nudge is most likely to be the difference
 * for, and if a run is cut short by the fuse it cuts the recently-away.
 */
export async function reengageCandidates(opts: { now?: number; limit?: number } = {}): Promise<ReengageRow[]> {
  const now = Number(opts.now || Date.now());
  const limit = Math.max(1, Math.min(Number(opts.limit) || MAX_PER_RUN, MAX_PER_RUN));
  const db = await getDb();
  return (
    (await db.all<ReengageRow>(
      `SELECT id, username, display_name, last_activity, notify_social, notify_marketing FROM (
         SELECT u.id, u.username, u.display_name,
           COALESCE(u.notify_social, 1) AS notify_social,
           COALESCE(u.notify_marketing, 0) AS notify_marketing,
           MAX(
             COALESCE(u.last_seen_at, 0),
             (SELECT COALESCE(MAX(s.created_at), 0) FROM sessions s WHERE s.user_id = u.id),
             (SELECT COALESCE(MAX(pv.last_seen_at), 0) FROM post_views pv WHERE pv.user_id = u.id),
             (SELECT COALESCE(MAX(ae.created_at), 0) FROM analytics_events ae WHERE ae.user_id = u.id)
           ) AS last_activity
         FROM users u
         WHERE COALESCE(u.is_suspended, 0) = 0
           -- The account-level kill switch and the category switches are read
           -- here so the query never hands createNotification somebody it will
           -- refuse: counting them as candidates and dropping them later would
           -- make the report numbers a lie.
           AND COALESCE(u.notify_enabled, 1) = 1
           AND (COALESCE(u.notify_social, 1) = 1 OR COALESCE(u.notify_marketing, 0) = 1)
           -- No channel, no nudge: a person with neither a web subscription nor
           -- a device token cannot be reached, and pretending otherwise would
           -- inflate every report of "how many we woke".
           AND (EXISTS (SELECT 1 FROM push_subscriptions ps WHERE ps.user_id = u.id)
             OR EXISTS (SELECT 1 FROM push_tokens pt WHERE pt.user_id = u.id))
           -- The cap, proved by the bell rows this job itself wrote.
           AND NOT EXISTS (
             SELECT 1 FROM notifications n
              WHERE n.user_id = u.id
                AND n.type IN ('comeback_follow', 'comeback_trending')
                AND n.created_at > ?
           )
       ) WHERE last_activity < ?
       ORDER BY last_activity ASC
       LIMIT ${Math.round(limit)}`,
      now - COOLDOWN_MS,
      now - INACTIVE_MS
    )) || []
  );
}

type ScoredPost = {
  id: string;
  author_id: string;
  author_name: string;
  author_username: string;
  created_at: number;
  like_count: number;
  comment_count: number;
  repost_count: number;
  post_type: string;
  is_following_author: number;
};

const POST_SQL = `SELECT p.id, p.author_id, p.created_at, p.post_type,
       au.display_name AS author_name, au.username AS author_username,
       (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS like_count,
       (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.id AND ${renderableCommentClause("cm")}) AS comment_count,
       (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) AS repost_count,
       EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = p.author_id) AS is_following_author
  FROM posts p
  JOIN users au ON au.id = p.author_id
 WHERE p.created_at > ?
   -- A private account's post is not ours to broadcast, and a suspended
   -- author's is not worth interrupting anybody for.
   AND COALESCE(au.is_private, 0) = 0
   AND COALESCE(au.is_suspended, 0) = 0
   AND COALESCE(p.flagged_at, 0) = 0
   AND COALESCE(p.circle_hidden_at, 0) = 0
   AND (
     p.community_id IS NULL OR EXISTS (
       SELECT 1 FROM communities circle_scope
       WHERE circle_scope.id = p.community_id AND COALESCE(circle_scope.archived_at, 0) = 0
         AND (
           COALESCE(circle_scope.visibility, CASE WHEN COALESCE(circle_scope.is_private, 0) = 1 THEN 'private' ELSE 'public' END) = 'public'
           OR circle_scope.owner_id = ?
           OR EXISTS (SELECT 1 FROM community_members cm_scope WHERE cm_scope.community_id = circle_scope.id AND cm_scope.user_id = ?)
           OR (COALESCE(circle_scope.visibility, 'public') = 'hybrid' AND COALESCE(p.community_visibility, 'public') = 'public')
         )
     )
   )
   AND p.author_id <> ?
   -- They already saw it: a nudge about a post you read is the fastest way to
   -- teach somebody that these pushes are noise.
   AND NOT EXISTS (SELECT 1 FROM post_views pv WHERE pv.post_id = p.id AND pv.user_id = ?)
   -- Never about somebody they blocked, never about somebody they muted.
   AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE b.blocker_id = ? AND b.blocked_id = p.author_id)
   AND NOT EXISTS (SELECT 1 FROM muted_users m WHERE m.muter_id = ? AND m.muted_id = p.author_id)`;

/** The best post from somebody they follow that they have not seen. */
export async function comebackFollowPost(userId: string, now = Date.now()): Promise<ReengageChoice | null> {
  const db = await getDb();
  const rows =
    (await db.all<ScoredPost>(
      `${POST_SQL}
     AND EXISTS (SELECT 1 FROM follows f2 WHERE f2.follower_id = ? AND f2.following_id = p.author_id)
     ORDER BY p.created_at DESC
     LIMIT ${CANDIDATES_PER_PERSON}`,
      userId, // SELECT: whether the target follows this author
      now - POST_MAX_AGE_MS,
      userId, // Circle owner visibility
      userId, // Circle membership
      userId, // never the target's own post
      userId, // unseen by this target
      userId, // not blocked by this target
      userId, // not muted by this target
      userId  // follow-post path only
    )) || [];
  return bestOf(rows, "comeback_follow");
}

/** The best-scoring recent public post they have not seen, from anybody. */
export async function comebackTrendingPost(userId: string, now = Date.now()): Promise<ReengageChoice | null> {
  const db = await getDb();
  const rows =
    (await db.all<ScoredPost>(
      `${POST_SQL}
     ORDER BY p.created_at DESC
     LIMIT ${CANDIDATES_PER_PERSON}`,
      userId, // SELECT: whether the target follows this author
      now - POST_MAX_AGE_MS,
      userId, // Circle owner visibility
      userId, // Circle membership
      userId, // never the target's own post
      userId, // unseen by this target
      userId, // not blocked by this target
      userId  // not muted by this target
    )) || [];
  return bestOf(rows, "comeback_trending");
}

/** Scored with the feed's own transparent ranking, so "trending" means one thing. */
function bestOf(rows: ScoredPost[], kind: ComebackType): ReengageChoice | null {
  if (!rows.length) return null;
  const now = Date.now();
  const scored = rows
    .map((r) => ({
      row: r,
      score: computeFeedScore(
        {
          created_at: Number(r.created_at),
          like_count: Number(r.like_count),
          comment_count: Number(r.comment_count),
          repost_count: Number(r.repost_count),
          is_following_author: Number(r.is_following_author),
          post_type: String(r.post_type),
        },
        now
      ),
    }))
    .sort((a, b) => b.score - a.score);
  const top = scored[0];
  return {
    kind,
    postId: String(top.row.id),
    authorId: String(top.row.author_id),
    authorName: String(top.row.author_name || top.row.author_username || ""),
    authorUsername: String(top.row.author_username || ""),
    score: top.score,
  };
}

/** Plain sentences. Device-facing prose says what happened and nothing more. */
export function comebackCopy(choice: ReengageChoice): { title: string; body: string; message: string } {
  const who = choice.authorName || (choice.authorUsername ? `@${choice.authorUsername}` : "Somebody");
  if (choice.kind === "comeback_follow") {
    return {
      title: `Elsku · @${choice.authorUsername}`,
      body: `${who} posted something new`,
      message: `${who} posted something new`,
    };
  }
  return {
    title: "Trending on Elsku",
    body: `${who}'s post is getting a lot of attention`,
    message: `Trending: ${who}'s post is getting a lot of attention`,
  };
}

/**
 * Run one pass. Idempotent by construction: the cooldown cap lives in the
 * candidate query, so running twice in a day sends nothing the second time, and
 * a run that a cron skip delays by a day simply picks the same people up next
 * time. `dry` computes and reports without writing or sending.
 */
export async function runReengagement(opts: { dry?: boolean; limit?: number; now?: number } = {}): Promise<ReengageReport> {
  const now = Number(opts.now || Date.now());
  const dry = Boolean(opts.dry);
  const report: ReengageReport = {
    dry,
    inactiveMs: INACTIVE_MS,
    cooldownMs: COOLDOWN_MS,
    limit: Math.max(1, Math.min(Number(opts.limit) || MAX_PER_RUN, MAX_PER_RUN)),
    candidates: 0,
    withPost: 0,
    sent: 0,
    byKind: {},
    picks: [],
    skipped: { noPushChannel: 0, nudgedRecently: 0, marketingOff: 0, nothingToSay: 0 },
  };

  const rows = await reengageCandidates({ now, limit: report.limit });
  report.candidates = rows.length;

  for (const u of rows) {
    const socialOn = Number(u.notify_social ?? 1) === 1;
    const marketingOn = Number(u.notify_marketing ?? 0) === 1;
    // Followed first: content from somebody they chose is the nudge that is
    // hardest to call spam — but ONLY if they left the switch on that covers it.
    // Picking a nudge a person has switched off is the worst of the three
    // outcomes: createNotification writes the bell row, so the fortnight cooldown
    // is spent, shouldPush then refuses the push, and this report would have
    // counted the person as told. Choosing by what they allowed costs nothing.
    let choice = socialOn ? await comebackFollowPost(u.id, now) : null;
    if (!choice) {
      // A stranger's trending post is marketing, and marketing is OFF unless this
      // person turned it on. Skipping is counted, so a report can say how many
      // people were away with nothing we were allowed to tell them.
      if (!marketingOn) {
        report.skipped.marketingOff += 1;
        continue;
      }
      choice = await comebackTrendingPost(u.id, now);
    }
    if (!choice) {
      report.skipped.nothingToSay += 1;
      continue;
    }
    report.withPost += 1;
    report.byKind[choice.kind] = (report.byKind[choice.kind] || 0) + 1;
    report.picks.push({ user: u.username, kind: choice.kind, post: choice.postId, score: Math.round(choice.score * 1000) / 1000 });
    if (dry) continue;

    const copy = comebackCopy(choice);
    // Through the one funnel every notification uses, so the switch is checked
    // again there, the bell row is written (which is also the cooldown record),
    // the deep link lands on the post, and the push wears the author's face and
    // the post's picture like any other.
    await createNotification({
      userId: u.id,
      actorId: choice.authorId,
      type: choice.kind,
      entityId: choice.postId,
      message: copy.message,
      pushTitle: copy.title,
      pushBody: copy.body,
      pushUrl: `/?post=${choice.postId}`,
    });
    report.sent += 1;
  }

  return report;
}

/** Only used by tests and by the door's own diagnostics: a fresh id for a probe row. */
export function reengageProbeId(): string {
  return newId("reeng");
}
