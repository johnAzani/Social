/**
 * The comment headcount a person sees must equal the thread a person can read.
 *
 * WHERE THE LIE CAME FROM. Two places, one screenshot: a comments sheet titled
 * "Comments (5)" over three visible rows.
 *
 * 1. ORPHANS. Deleting a comment deletes its replies with it — the DELETE
 *    route says so, and it is the only sane policy: a reply to a removed
 *    comment is a sentence in a conversation that no longer exists. Account
 *    deletion disagreed: it removed the leaver's comments but NOT the replies
 *    other people had written under them, leaving rows whose parent_id points
 *    at nothing. An orphan is neither a root (it has a parent_id) nor a reply
 *    to any rendered root (its parent is gone), so the sheet never draws it —
 *    while every `COUNT(*) FROM comments` counts it. A headcount that includes
 *    rows no reader can ever see is a count of nothing (§28.5: a number on a
 *    page is a report).
 *
 * 2. A STALE NUMBER RESURRECTED. The sheet's header read
 *    `Math.max(post.comment_count, comments.length)` — the post object arrives
 *    from the feed, and the feed arrives from cache, so a count fetched
 *    minutes ago outranked the thread on screen. max() was meant as a
 *    safety net ("never show fewer than the post claims"); it was a machine
 *    for printing stale numbers over fresh ones.
 *
 * THE POLICY, in one clause: a comment is renderable — and countable — if it
 * is a root or its parent still exists. Orphans become invisible and
 * uncounted everywhere at once, so the header, the feed bubble, "View all N
 * comments", the author's insights and the ranking signal all agree with the
 * thread a reader actually gets. Account deletion now cascades replies so no
 * new orphans are born; the clause heals the old ones by silence. The admin
 * activity meter keeps the raw count on purpose: it counts work that
 * happened, not a thread a person can read.
 */

/**
 * SQL predicate: `alias` is a comment row a reader can actually be shown.
 * Shared by every per-post comment count and by the thread query itself, so
 * the headcount and the thread cannot drift apart again (§29.5: one truth,
 * one place).
 */
export function renderableCommentClause(alias: string): string {
  return `(COALESCE(${alias}.circle_hidden_at, 0) = 0 AND (
    ${alias}.parent_id IS NULL OR EXISTS (
      SELECT 1 FROM comments AS p WHERE p.id = ${alias}.parent_id AND COALESCE(p.circle_hidden_at, 0) = 0
    )
  ))`;
}
