import { NextResponse } from "next/server";
import { matchesDemographics } from "@/lib/ads";
import { interestMatch, tagsForText } from "@/lib/ad-taxonomy";
import { getDb, SqlParam } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { computeFeedScore } from "@/lib/ranking";
import { kickFlagPurge } from "@/lib/moderation-flags";

/**
 * How long your newest post is guaranteed the top of your own feed.
 *
 * "Your newly published post always appears first" cannot mean "your post,
 * forever" — a feed frozen on the last thing you said months ago is a feed that
 * stopped being yours. A day covers the feeling the rule exists for (publish,
 * refresh, see it) plus every refresh in the day after, and then hands the post
 * back to the algorithm to live or die on its merits.
 */
const OWN_FEED_PIN_MS = 24 * 60 * 60 * 1000;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const tab = url.searchParams.get("tab") || "foryou";
  const range = url.searchParams.get("range") || "week"; // today | week | month | all
  const countryParam = (url.searchParams.get("country") || "auto").toUpperCase();
  const detectedCountry = (req.headers.get("cf-ipcountry") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const authorUsername = url.searchParams.get("username") || "";
  const communityId = url.searchParams.get("communityId") || "";
  const hashtag = url.searchParams.get("hashtag") || "";
  const limit = Math.min(50, Math.max(5, Number(url.searchParams.get("limit") || 25)));
  // Keyset cursor for "load more". Opaque pair of the last row's (created_at, id):
  // keyset rather than OFFSET so a post being created mid-scroll cannot shift the
  // window and silently skip or repeat rows. Ids are [A-Za-z0-9_], so "|" is safe.
  const cursorRaw = (url.searchParams.get("cursor") || "").trim();
  const cursor = (() => {
    if (!cursorRaw || cursorRaw.length > 80) return null;
    const [ts, ...rest] = cursorRaw.split("|");
    const createdAt = Number(ts);
    const id = rest.join("|");
    if (!Number.isFinite(createdAt) || createdAt <= 0 || !id || id.length > 64) return null;
    return { createdAt, id };
  })();
  // Post ids the client has recently shown on its feed (this device). Used to
  // demote repeats so the front page isn't identical on every visit.
  const seenRaw = url.searchParams.get("seen") || "";
  const seenIds = new Set(
    seenRaw
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t.length > 0 && t.length <= 64)
      .slice(0, 300)
  );

  const me = await getCurrentUser();
  const db = await getDb();

  // A flagged post whose week has run out is deleted before this request
  // selects anything, so a read path can never serve content the deadline has
  // already claimed. Throttled to one indexed pass per isolate per minute, and
  // awaited on purpose: a kick that races the query could still return the row.
  // The unattended cron endpoint runs the same function for the quiet hours.
  await kickFlagPurge();

  let where = "u.is_suspended = 0";
  const params: SqlParam[] = [];

  // Blocked accounts are hidden outright; muted ones are demoted instead (below).
  // The two are deliberately different: blocking is "I do not want to see this
  // person", muting is "I want to see less of them", and a mute that hid someone
  // entirely would be indistinguishable from a block with a friendlier name.
  let mutedAuthorIds: string[] = [];
  if (me) {
    where += " AND p.author_id NOT IN (SELECT blocked_id FROM blocked_users WHERE blocker_id = ?)";
    params.push(me.id);
    mutedAuthorIds = (
      await db.all<{ muted_id: string }>("SELECT muted_id FROM muted_users WHERE muter_id = ?", me.id)
    ).map((r) => r.muted_id);
  }
  // A private account's posts are for its accepted followers only (`is_private` in
  // Settings, which until now gated nothing). Applied in the WHERE rather than after
  // the query so pagination cannot leak a page of them, and expressed for the anonymous
  // case too — `me` may be null, and then nothing private is visible at all.
  //
  // The author themself always sees their own: `p.author_id = ?` short-circuits the
  // follower check for the one case where "not a follower of yourself" would hide
  // somebody's own profile from them.
  where += ` AND (
    COALESCE(u.is_private, 0) = 0
    OR p.author_id = ?
    OR p.author_id IN (SELECT following_id FROM follows WHERE follower_id = ?)
  )`;
  params.push(me?.id || "", me?.id || "");

  // ── Flagged posts: quarantine with one exception ───────────────────────────
  // A moderator's flag takes a post off every audience surface at once. The one
  // place it survives is the author's OWN profile — not the home feed, not
  // Following, not For You, not anybody else's view of that profile — because
  // that is the surface where the author is asked to delete it, and a post the
  // author cannot see is a post the author cannot act on. Reposts and bookmarks
  // are somebody else's list even on your own profile, so they get no exception.
  const ownProfile =
    !!me &&
    !!authorUsername &&
    authorUsername.toLowerCase() === me.username.toLowerCase() &&
    tab !== "reposts" &&
    tab !== "bookmarks";
  if (!ownProfile) {
    where += " AND COALESCE(p.flagged_at, 0) = 0";
  }

  // Not applied on the "reposts" and "bookmarks" tabs: there the username
  // selects WHOSE list to show (resolved below), not who wrote the posts — a
  // reposted or saved post is by definition somebody else's, so an author
  // filter here would exclude every row the tab is supposed to show.
  if (authorUsername && tab !== "reposts" && tab !== "bookmarks") {
    where += " AND u.username = ?";
    params.push(authorUsername.toLowerCase());
  }
  if (communityId) {
    where += " AND p.community_id = ?";
    params.push(communityId);
  }
  if (hashtag) {
    const tag = hashtag.toLowerCase().replace(/^#/, "").replace(/[%_]/g, "").trim();
    // Match either the hashtag table or the raw words in the post content — this lets
    // keyword/phrase "topic" chips (which are not real hashtags) filter the feed too.
    const words = tag.split(/\s+/).filter(Boolean);
    where += ` AND (p.id IN (
      SELECT ph.post_id FROM post_hashtags ph
      JOIN hashtags h ON h.id = ph.hashtag_id
      WHERE h.tag = ?
    ) OR (${words.map(() => "lower(p.content) LIKE ?").join(" AND ") || "0=1"}))`;
    params.push(tag, ...words.map((w) => `%${w}%`));
  }
  if (tab === "shorts") {
    where += " AND p.post_type IN ('short', 'video')";
  }
  if (tab === "following") {
    if (!me) return NextResponse.json({ posts: [] });
    // A repost is a promise: "show this to the people who follow me". Until now
    // the toggle only bumped a counter — the post never left the author's own
    // audience, so reposting visibly did nothing. This widens the following
    // clause: a post also qualifies when somebody the viewer follows reposted
    // it. Every other guard still applies to the ORIGINAL post and its author
    // (suspension, blocks, mutes, and the privacy clause above), so a repost
    // can never smuggle a blocked, suspended, or private account's post into a
    // feed — if the viewer may not see the post itself, widening *how* it
    // qualified changes nothing.
    where += ` AND (
      p.author_id = ?
      OR p.author_id IN (SELECT following_id FROM follows WHERE follower_id = ?)
      OR p.id IN (
        SELECT r.post_id FROM reposts r
        JOIN follows f2 ON f2.follower_id = ? AND f2.following_id = r.user_id
        WHERE r.user_id != ?
      )
    )`;
    params.push(me.id, me.id, me.id, me.id);
  }
  // Bookmarks are private: the list is always the SIGNED-IN VIEWER's own, and
  // only ever served on their own profile (or with no username at all, which
  // older builds of the app use for the same list). Asking for somebody else's
  // profile with tab=bookmarks gets an empty page, never your saved posts
  // under their name.
  if (tab === "bookmarks") {
    if (!me) return NextResponse.json({ posts: [] });
    if (authorUsername && authorUsername.toLowerCase() !== me.username.toLowerCase()) {
      return NextResponse.json({ posts: [] });
    }
    where += " AND p.id IN (SELECT post_id FROM bookmarks WHERE user_id = ?)";
    params.push(me.id);
  }
  // Profile "Reposts" tab: everything the profile owner has reposted, newest
  // repost first. Reposts are public amplifications (like the counter under
  // every post), so the tab is readable by any visitor — but it is always the
  // OWNER's list, resolved from `username`, never the viewer's own history
  // shown under somebody else's name. Every row still passes the privacy,
  // block, and suspension guards below, so a repost of a private account's
  // post stays invisible to viewers who may not see that account.
  let repostTabOwnerId = "";
  if (tab === "reposts") {
    if (authorUsername && me && authorUsername.toLowerCase() === me.username.toLowerCase()) {
      repostTabOwnerId = me.id;
    } else if (authorUsername) {
      const owner = await db.get<{ id: string }>(
        "SELECT id FROM users WHERE lower(username) = ?",
        authorUsername.toLowerCase()
      );
      repostTabOwnerId = owner?.id || "";
    }
    if (!repostTabOwnerId) return NextResponse.json({ posts: [] });
    where += " AND p.id IN (SELECT post_id FROM reposts WHERE user_id = ?)";
    params.push(repostTabOwnerId);
  }

  // Whose repost surfaced this row (if any): on the profile "reposts" tab that
  // is the profile owner's repost; everywhere else it is the most recent repost
  // by somebody the viewer follows. Attribution never includes the viewer's own
  // repost on discovery tabs — "You reposted" on your own action adds nothing.
  //
  // Resolved in ONE derived table joined in the FROM, not in per-column
  // correlated subqueries. That is not just cheaper: it keeps the sort key
  // `COALESCE(ra.repost_at, p.created_at)` free of placeholders, so the keyset
  // cursor can reuse it in the WHERE without the binding list depending on how
  // many times the expression happens to appear in the SQL. (An earlier shape
  // inlined the filter into the key and silently bound two values too many —
  // D1 rejects that with "Wrong number of parameter bindings", which surfaces
  // as a 500 on every paginated request.)
  const repostFilter =
    tab === "reposts"
      ? "r.user_id = ?"
      : me
        ? `r.user_id != ? AND r.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)`
        : "0=1";
  const repostParams: SqlParam[] =
    tab === "reposts" ? [repostTabOwnerId] : me ? [me.id, me.id] : [];
  const repostJoin = `LEFT JOIN (
       SELECT post_id, repost_by_name, repost_by_username, repost_at FROM (
         SELECT r.post_id, u3.display_name AS repost_by_name, u3.username AS repost_by_username,
                r.created_at AS repost_at,
                ROW_NUMBER() OVER (PARTITION BY r.post_id ORDER BY r.created_at DESC) AS rn
         FROM reposts r JOIN users u3 ON u3.id = r.user_id
         WHERE ${repostFilter}
       ) WHERE rn = 1
     ) ra ON ra.post_id = p.id`;

  if (tab === "trending" && range !== "all") {
    const now = Date.now();
    const cutoff =
      range === "today"
        ? now - 24 * 60 * 60 * 1000
        : range === "week"
        ? now - 7 * 24 * 60 * 60 * 1000
        : now - 30 * 24 * 60 * 60 * 1000;
    where += " AND p.created_at >= ?";
    params.push(cutoff);
  }

  // One sort key for pagination: a reposted post travels at the time it was
  // reposted (that is when it entered this viewer's world), an original at its
  // creation time. The keyset cursor below, the SELECT's ORDER BY, and
  // `cursorFor` all use it, so the (key, id) walk stays strictly monotonic even
  // when a repost lifts an old post back into the feed. It reads the joined
  // `ra` table, so it contains no placeholders of its own.
  const scopedTimeline = !!authorUsername || !!communityId || !!hashtag;
  const sortKey =
    tab === "bookmarks"
      ? "COALESCE(bk.bookmarked_at, p.created_at)"
      : tab === "reposts" || !scopedTimeline
        ? "COALESCE(ra.repost_at, p.created_at)"
        : // A chronology the reader navigated to on purpose — a profile, a
          // community, a hashtag — means "newest first", and newest is when the
          // post was WRITTEN. The repost-lifted key is right for feeds (a repost
          // is when a post entered THIS viewer's world) and wrong for a grid of
          // somebody's work: a friend's repost must not lift a month-old post
          // above yesterday's on the author's own profile.
          "p.created_at";
  // The Bookmarks list reads in the order things were SAVED, newest bookmark
  // first — a saved-items shelf in post-creation order would put a post you
  // bookmarked today underneath one from months ago. Same shape as the repost
  // join: one derived table, so the sort key itself stays placeholder-free.
  const bookmarkJoin =
    tab === "bookmarks"
      ? `LEFT JOIN (
           SELECT post_id, MAX(created_at) AS bookmarked_at
           FROM bookmarks WHERE user_id = ?
           GROUP BY post_id
         ) bk ON bk.post_id = p.id`
      : "";
  const bookmarkParams: SqlParam[] = tab === "bookmarks" && me ? [me.id] : [];

  // ── Intelligence engine, phase 1: affinity-ranked For You ────────────────
  // For You stops being a clock and starts being a score, built only from
  // signals this server already stores: do I follow the author, have I
  // interacted with them before, does the post share hashtags with posts I
  // liked, is it from one of my communities, how fast is it earning
  // engagement, and how old is it (hour-bucketed, so a score is constant
  // within an hour and a cursor walk can never see it move mid-scroll).
  // "See less like this" feeds two penalties: author-level and hashtag-level,
  // so one tap generalises instead of hiding a single post.
  // Every term is returned as its own column (c_*) so the middle layer can
  // compose the score WITHOUT re-binding parameters, and so the response can
  // explain itself ("why this post") from the same numbers.
  // Ranking applies ONLY to the unscoped For You feed. The same endpoint also
  // serves scoped timelines — a profile (`?username=`, which arrives with no
  // tab and therefore defaults to "foryou"), a community (`?communityId=`) and
  // a hashtag (`?hashtag=`). Those are chronologies the reader navigated to on
  // purpose; reordering someone's profile by the visitor's affinity would be
  // wrong, and a "why this post" chip on a profile grid would be noise.
  const ranked = tab === "foryou" && !!me && !scopedTimeline;
  const nowMs = Date.now();

  // ── The guarantee: your newest post leads your own feed ───────────────────
  // Publishing must feel like something. A brand-new post enters the ranked
  // feed with zero signal — no likes, no comments, no velocity history — and an
  // honest score for a post nobody has reacted to yet can put your own
  // minutes-old post on page two of your own feed, or let a refresh shuffle it
  // down. So the feed carries a RULE, not a rumour: on your own unscoped home
  // feed, first page, your most recent post (under a day old, and not under a
  // moderator's flag — the quarantine outranks the guarantee) is position #1.
  //
  // It is implemented as a score term nothing can outbid rather than a tweak to
  // the algorithm's weights: the reachable score band tops out near 120, so
  // +1000 is a slot, not a nudge, and it cannot decay, be outweighed, or lose a
  // tie. Every other row keeps its algorithmic order, and the keyset cursor
  // walks the same scores as before with the pinned row above the walk — so
  // page two never repeats it. Followers' feeds are untouched: there your post
  // competes on follow, affinity, velocity and decay like everybody else's,
  // because the guarantee is about the feeling of publishing, not about
  // audiences you have not earned.
  // Note what is NOT a gate here: `cursor`. The term must ride along on every
  // page of the walk, not just the first. A keyset cursor compares the score it
  // was cut at against the score the row has NOW, so a pin applied only to page
  // one would leave the row's natural score sitting below that cut — and page
  // two would serve the same post again, the exact "walk must return every post
  // exactly once" contract the ranked feed is built on. Pinned on every page,
  // the row is always above the cursor it was served under, so it is served
  // once and then stepped over. The chronological tabs are safe for the same
  // reason from the other direction: their cursor is a timestamp, and the pinned
  // row's timestamp is newer than any cut taken from a page that contained it.
  const pinHome = !!me && !scopedTimeline && (tab === "foryou" || tab === "following");
  const pinned = pinHome
    ? await db.get<{ id: string }>(
        `SELECT id FROM posts
         WHERE author_id = ? AND COALESCE(flagged_at, 0) = 0 AND created_at >= ?
         ORDER BY created_at DESC LIMIT 1`,
        me.id,
        nowMs - OWN_FEED_PIN_MS
      )
    : null;
  const pinActive = pinHome && !!pinned;
  const pinId = pinned?.id || "";
  const scoreComponents = ranked
    ? `,
       (SELECT COUNT(*) FROM follows f WHERE f.follower_id = ? AND f.following_id = p.author_id) AS c_follow,
       CASE WHEN p.author_id = ? THEN 0 ELSE
       ((SELECT COUNT(*) FROM likes l6 JOIN posts pa ON pa.id = l6.post_id WHERE l6.user_id = ? AND pa.author_id = p.author_id)
        + (SELECT COUNT(*) FROM comments c6 JOIN posts pb2 ON pb2.id = c6.post_id WHERE c6.author_id = ? AND pb2.author_id = p.author_id)
        + (SELECT COUNT(*) FROM reposts r6 JOIN posts pc2 ON pc2.id = r6.post_id WHERE r6.user_id = ? AND pc2.author_id = p.author_id)
        + (SELECT COUNT(*) FROM bookmarks b3 JOIN posts pd2 ON pd2.id = b3.post_id WHERE b3.user_id = ? AND pd2.author_id = p.author_id))
       END AS c_interact,
       (SELECT COUNT(DISTINCT ph.hashtag_id) FROM post_hashtags ph WHERE ph.post_id = p.id AND ph.hashtag_id IN
          (SELECT DISTINCT ph2.hashtag_id FROM post_hashtags ph2 JOIN likes l7 ON l7.post_id = ph2.post_id WHERE l7.user_id = ?)) AS c_tag,
       (SELECT h.tag FROM post_hashtags ph3 JOIN hashtags h ON h.id = ph3.hashtag_id
         WHERE ph3.post_id = p.id AND ph3.hashtag_id IN
          (SELECT DISTINCT ph4.hashtag_id FROM post_hashtags ph4 JOIN likes l8 ON l8.post_id = ph4.post_id WHERE l8.user_id = ?)
         LIMIT 1) AS why_tag,
       CASE WHEN COALESCE(p.community_id, '') <> '' AND EXISTS
          (SELECT 1 FROM community_members cm4 WHERE cm4.user_id = ? AND cm4.community_id = p.community_id)
        THEN 1 ELSE 0 END AS c_comm,
       ((SELECT COUNT(*) FROM likes l9 WHERE l9.post_id = p.id)
        + (SELECT COUNT(*) FROM comments c7 WHERE c7.post_id = p.id)
        + (SELECT COUNT(*) FROM reposts r7 WHERE r7.post_id = p.id)) * 1.0
        / MAX(1, CAST((? - p.created_at) / 3600000 AS INTEGER)) AS c_vel,
       1.0 / (1 + CAST((? - p.created_at) / 3600000 AS INTEGER) / 12.0) AS c_dec,
       EXISTS (SELECT 1 FROM feed_feedback ff JOIN posts pf ON pf.id = ff.post_id
                WHERE ff.user_id = ? AND pf.author_id = p.author_id) AS c_penA,
       EXISTS (SELECT 1 FROM post_hashtags ph5 WHERE ph5.post_id = p.id AND ph5.hashtag_id IN
          (SELECT ph6.hashtag_id FROM feed_feedback ff2 JOIN post_hashtags ph6 ON ph6.post_id = ff2.post_id
            WHERE ff2.user_id = ?)) AS c_penT,
       CASE WHEN ra.repost_by_username IS NOT NULL THEN 1 ELSE 0 END AS c_rep`
    : "";
  // Textual order of the component placeholders — this must match the SQL above
  // exactly, or D1 fails the whole request with "Wrong number of parameter
  // bindings": follow(1), interact-self(1), interact(4), tag(1), why_tag(1),
  // community(1), velocity(now), decay(now), penA(1), penT(1) = 11× me.id +
  // 2× nowMs. c_rep binds nothing: it reads the attribution join, which on this
  // tab only ever carries reposts by people the viewer follows.
  const scoreParams: SqlParam[] = ranked && me
    ? [
        me.id, // follow
        me.id, // interact: zeroed for your own posts
        me.id, me.id, me.id, me.id, // interact×4
        me.id, me.id, // tag + why_tag
        me.id, // community
        nowMs, nowMs, // velocity + decay (hour-bucketed)
        me.id, me.id, // penA + penT
      ]
    : [];

  // Older than the last row the client has: strictly older timestamp, or the same
  // timestamp with a smaller id (ties are broken by id so no row is skipped).
  // The timestamp is the row's sort key (repost time when a followee's repost
  // surfaced it, else its creation time) so the walk stays monotonic.
  // "See less like this" removes the post itself from the viewer's feed
  // entirely; the author- and hashtag-level penalties live in the score.
  if (me) {
    where += " AND p.id NOT IN (SELECT post_id FROM feed_feedback WHERE user_id = ?)";
    params.push(me.id);
  }

  // Candidate window. The score costs ~10 correlated subqueries per row, so the
  // ranked path must never score the whole posts table on every request. Decay
  // already makes month-old posts negligible (c_dec ≈ 0.016 at 30 days), and
  // posts by authors you follow stay eligible at any age — following is the
  // heaviest signal in the score, so an old post from someone you follow is
  // exactly the row this feed exists to surface.
  if (ranked && me) {
    where +=
      " AND (p.created_at >= ? OR EXISTS (SELECT 1 FROM follows fw WHERE fw.follower_id = ? AND fw.following_id = p.author_id))";
    params.push(nowMs - 30 * 24 * 60 * 60 * 1000, me.id);
  }

  if (cursor && !ranked) {
    where += ` AND (${sortKey} < ? OR (${sortKey} = ? AND p.id < ?))`;
    params.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }

  // Backfill current signed-in user's real country if missing
  if (me && detectedCountry) {
    await db.run(
      "UPDATE users SET country_code = ? WHERE id = ? AND (country_code = '' OR country_code IS NULL)",
      detectedCountry,
      me.id
    );
    await db.run(
      "UPDATE posts SET country_code = ? WHERE author_id = ? AND (country_code = '' OR country_code IS NULL)",
      detectedCountry,
      me.id
    );
  }

  // Resolve the signed-in user's real country (the backfill above fills it from CF headers).
  // The trending default must be deterministic from the very first load — never "worldwide first,
  // then your country".
  const meCountry = me
    ? (((
        await db.get<{ country_code: string | null }>("SELECT country_code FROM users WHERE id = ?", me.id)
      )?.country_code || "")
        .toUpperCase()
        .replace(/[^A-Z]/g, "")
        .slice(0, 2))
    : "";
  const fallbackCountry = meCountry || detectedCountry;

  // Dynamically discover countries that have real posts on Elsku — always union in the
  // viewer's own/detected country so the dropdown and the default are always valid.
  let availableCountries: string[] = [];
  let activeCountry = countryParam === "AUTO" ? fallbackCountry || "GLOBAL" : countryParam;
  if (tab === "trending") {
    const cRows = await db.all<{ code: string }>(
      `SELECT DISTINCT COALESCE(NULLIF(p.country_code, ''), NULLIF(u.country_code, '')) as code
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE u.is_suspended = 0 AND COALESCE(NULLIF(p.country_code, ''), NULLIF(u.country_code, '')) IS NOT NULL`
    );
    const fromPosts = cRows.map((r) => String(r.code).toUpperCase()).filter((c) => c.length === 2);
    availableCountries = Array.from(new Set([...fromPosts, meCountry, detectedCountry].filter((c) => c.length === 2))).sort();
    if (activeCountry !== "GLOBAL") {
      where += " AND COALESCE(NULLIF(p.country_code, ''), NULLIF(u.country_code, '')) = ?";
      params.push(activeCountry);
    }
  }

  const selectBody = `SELECT p.*, u.username as author_username, u.display_name as author_name,
            u.avatar_url as author_avatar, u.is_verified as author_verified,
            COALESCE(u.tips_enabled, 0) as author_tips_enabled,
            u.location as author_location,
            c.name as community_name, c.slug as community_slug,
            (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) as like_count,
            (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.id) as comment_count,
            (SELECT cm.content FROM comments cm WHERE cm.post_id = p.id ORDER BY cm.created_at DESC LIMIT 1) as latest_comment,
            (SELECT u2.username FROM comments cm JOIN users u2 ON u2.id = cm.author_id
              WHERE cm.post_id = p.id ORDER BY cm.created_at DESC LIMIT 1) as latest_comment_username,
            (SELECT u2.display_name FROM comments cm JOIN users u2 ON u2.id = cm.author_id
              WHERE cm.post_id = p.id ORDER BY cm.created_at DESC LIMIT 1) as latest_comment_name,
            (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) as repost_count,
            ra.repost_by_name, ra.repost_by_username, ra.repost_at
            ${tab === "bookmarks" ? ", bk.bookmarked_at" : ""}
            ${scoreComponents}
     FROM posts p
     JOIN users u ON u.id = p.author_id
     LEFT JOIN communities c ON c.id = p.community_id
     ${repostJoin}
     ${bookmarkJoin}
     WHERE ${where}`;
  // Positional order matters: the score components sit in the SELECT list, so
  // their parameters bind FIRST, then the FROM derived tables (repost
  // attribution, bookmark time), then every WHERE parameter in append order.
  const baseParams: SqlParam[] = [...scoreParams, ...repostParams, ...bookmarkParams, ...params];
  let rows: Record<string, unknown>[];
  if (ranked) {
    // The score is a pure function of the components, composed one layer out
    // so the cursor can compare against it without re-binding a single
    // component parameter (the D1 binding-count bug this file already survived
    // once). +100 keeps every score positive so the cursor's >0 check holds
    // even under both penalties. Velocity and decay are hour-bucketed, so
    // within any hour the score is immutable and a keyset walk over
    // (score, id) returns every post exactly once.
    // The pin term sits in the SELECT list, so its placeholder binds FIRST —
    // before every component parameter inside the FROM subquery.
    const pinTerm = pinActive ? " + CASE WHEN q1.id = ? THEN 1000.0 ELSE 0.0 END" : "";
    const scored = `SELECT q1.*, 100.0 + 3.0 * q1.c_follow + 1.0 * MIN(5, q1.c_interact) + 1.0 * MIN(3, q1.c_tag) + 1.5 * q1.c_comm + 2.0 * q1.c_rep + 0.5 * MIN(10, q1.c_vel) + 2.0 * q1.c_dec - 5.0 * q1.c_penA - 2.0 * q1.c_penT${pinTerm} AS score FROM (${selectBody}) q1`;
    const cursorWhere = cursor ? " WHERE (q2.score < ? OR (q2.score = ? AND q2.id < ?))" : "";
    const cursorParams: SqlParam[] = cursor ? [cursor.createdAt, cursor.createdAt, cursor.id] : [];
    rows = await db.all<Record<string, unknown>>(
      `SELECT * FROM (${scored}) q2${cursorWhere} ORDER BY q2.score DESC, q2.id DESC LIMIT ?`,
      ...(pinActive ? [pinId] : []),
      ...baseParams,
      ...cursorParams,
      limit
    );
  } else {
    rows = await db.all<Record<string, unknown>>(
      `${selectBody} ORDER BY ${pinActive ? "CASE WHEN p.id = ? THEN 1 ELSE 0 END DESC, " : ""}${sortKey} DESC, p.id DESC LIMIT ?`,
      ...baseParams,
      ...(pinActive ? [pinId] : []),
      limit
    );
  }

  const followingSet = new Set<string>();
  const likedSet = new Set<string>();
  const repostedSet = new Set<string>();
  const bookmarkedSet = new Set<string>();

  if (me) {
    for (const r of await db.all<{ following_id: string }>("SELECT following_id FROM follows WHERE follower_id = ?", me.id)) {
      followingSet.add(r.following_id);
    }
    for (const r of await db.all<{ post_id: string }>("SELECT post_id FROM likes WHERE user_id = ?", me.id)) {
      likedSet.add(r.post_id);
    }
    for (const r of await db.all<{ post_id: string }>("SELECT post_id FROM reposts WHERE user_id = ?", me.id)) {
      repostedSet.add(r.post_id);
    }
    for (const r of await db.all<{ post_id: string }>("SELECT post_id FROM bookmarks WHERE user_id = ?", me.id)) {
      bookmarkedSet.add(r.post_id);
    }
  }

  const enriched = await Promise.all(
    rows.map(async (row) => {
      const postId = String(row.id);
      const authorId = String(row.author_id);
      let poll = null;

      if (row.post_type === "poll") {
        const pRow = await db.get<{ id: string; question: string; expires_at: number }>(
          "SELECT * FROM polls WHERE post_id = ?",
          postId
        );
        if (pRow) {
          const opts = await db.all<{ id: string; label: string; position: number; votes: number }>(
            `SELECT po.id, po.label, po.position,
                    (SELECT COUNT(*) FROM poll_votes pv WHERE pv.option_id = po.id) as votes
             FROM poll_options po WHERE po.poll_id = ? ORDER BY po.position ASC`,
            pRow.id
          );
          const myVote = me
            ? (await db.get<{ option_id: string }>("SELECT option_id FROM poll_votes WHERE poll_id = ? AND user_id = ?", pRow.id, me.id))
                ?.option_id || null
            : null;
          poll = {
            id: pRow.id,
            question: pRow.question,
            expires_at: pRow.expires_at,
            options: opts,
            my_vote: myVote,
            total_votes: opts.reduce((acc, o) => acc + Number(o.votes), 0),
          };
        }
      }

      const isFollowingAuthor = followingSet.has(authorId) ? 1 : 0;
      const seenPenalty = seenIds.has(postId) ? 0.12 : 1;
      // A muted author's posts stay in the feed but consistently rank below everything
      // unmuted. This is the only reader of `muted_users` in the ranking path; without
      // it the Settings switch would record a preference that changes nothing.
      const mutedPenalty = mutedAuthorIds.includes(String(authorId)) ? 0.25 : 1;
      // Phase 1 of the intelligence engine: on For You the ordering base is the
      // SQL affinity score — global (older high-affinity posts can finally
      // outrank newer noise), cursor-stable (hour-bucketed) and explainable
      // (the c_* columns become the "why" chip). The other ranked tabs keep
      // computeFeedScore's page-local engagement ordering, unchanged.
      const base = ranked
        ? Number(row.score || 0)
        : computeFeedScore({
            created_at: Number(row.created_at),
            like_count: Number(row.like_count),
            comment_count: Number(row.comment_count),
            repost_count: Number(row.repost_count),
            is_following_author: isFollowingAuthor,
            post_type: String(row.post_type),
          });
      const score = base * seenPenalty * mutedPenalty;

      const likerRows =
        Number(row.like_count || 0) > 0
          ? await db.all<{ display_name: string }>(
              `SELECT u.display_name FROM likes l JOIN users u ON u.id = l.user_id
               WHERE l.post_id = ? ORDER BY l.created_at DESC LIMIT 2`,
              postId
            )
          : [];

      return {
        ...row,
        liked: likedSet.has(postId),
        reposted: repostedSet.has(postId),
        bookmarked: bookmarkedSet.has(postId),
        recent_likers: likerRows.map((r) => r.display_name),
        is_following_author: Boolean(isFollowingAuthor),
        poll,
        // The explanation rides alongside the score it came from: the highest
        // positive contributor wins, so the chip never claims a signal that
        // did not fire.
        // The explanation names the strongest signal THAT ACTUALLY FIRED, and
        // it must never talk about you in the second person when the post is
        // yours: "You've interacted with @you" is not an explanation, it is a
        // mirror. Your own posts lead with ownership, and a row that is here
        // because somebody you follow reposted it says exactly that — the
        // attribution join only carries followees' reposts, so c_rep is an
        // honest citation, not a guess.
        why: ranked
          ? String(row.author_id || "") === me?.id
            ? row.repost_by_username
              ? `@${String(row.repost_by_username)} reposted your post`
              : "Your post"
            : Number(row.c_rep || 0) > 0 && row.repost_by_username
              ? `Reposted by @${String(row.repost_by_username)}, whom you follow`
              : Number(row.c_follow || 0) > 0
                ? `You follow @${String(row.author_username || "")}`
                : Number(row.c_interact || 0) > 0
                  ? `You've interacted with @${String(row.author_username || "")}`
                  : Number(row.c_tag || 0) > 0 && row.why_tag
                    ? `Because you liked #${String(row.why_tag)}`
                    : Number(row.c_comm || 0) > 0
                      ? `From your community ${String(row.community_name || "")}`.trimEnd()
                      : Number(row.c_vel || 0) >= 2
                        ? "Trending on Elsku"
                        : "New on Elsku"
          : undefined,
        _score: score,
      };
    })
  );

  // Ranked tabs: sort by score, then re-order greedily so no single author
  // dominates a run (divide by 1.7^timesAlreadyPicked). A slight random jitter
  // keeps consecutive visits from producing the identical front page.
  // Scoped timelines are excluded here too, and this is the part that matters
  // on a phone: the page-local re-rank below carries a ±15% jitter, so a
  // profile grid used to reshuffle itself between visits — the same class of
  // "why did this move?" as a screen that appears to reload. A chronology the
  // reader navigated to on purpose keeps the order SQL produced.
  const rankTab = !scopedTimeline && tab !== "bookmarks" && tab !== "trending";
  if (rankTab) {
    type Enriched = (Record<string, unknown> & { _score: number; author_id?: unknown; id?: unknown });
    const items = enriched as unknown as Enriched[];
    // The guarantee is a rule, not a weight — and this is the last place the
    // order is decided. Left to itself this re-rank would undo the SQL pin: the
    // jitter multiplies every score by 0.85..1.15 and the diversity pass divides
    // each author's later picks by 1.7^n, so the post you published ten seconds
    // ago could land anywhere on the page and land somewhere DIFFERENT on every
    // refresh. That is precisely the "where did my post go?" the rule exists to
    // prevent. So the pinned row is lifted out before the pass runs, its author
    // is counted as already picked (the diversity intent still holds for their
    // other posts), and it goes back on top.
    const pinIdx = pinActive ? items.findIndex((it) => String(it.id) === pinId) : -1;
    const pinnedItem = pinIdx >= 0 ? items.splice(pinIdx, 1)[0] : null;
    if (!ranked) {
      // A slight random jitter keeps consecutive visits from producing the
      // identical front page. For You skips it: a feed that explains itself
      // ("why this post") must be reproducible, and its page order already
      // varies through the diversity re-order below.
      for (const item of items) {
        item._score = item._score * (0.85 + Math.random() * 0.3);
      }
    }
    items.sort((a, b) => b._score - a._score);
    const remaining = [...items];
    const picked: Enriched[] = [];
    const authorPicks = new Map<string, number>();
    if (pinnedItem) authorPicks.set(String(pinnedItem.author_id), 1);
    while (remaining.length) {
      let bestIdx = 0;
      let bestVal = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const used = authorPicks.get(String(remaining[i].author_id)) || 0;
        const val = remaining[i]._score / Math.pow(1.7, used);
        if (val > bestVal) {
          bestVal = val;
          bestIdx = i;
        }
      }
      const [chosen] = remaining.splice(bestIdx, 1);
      authorPicks.set(String(chosen.author_id), (authorPicks.get(String(chosen.author_id)) || 0) + 1);
      picked.push(chosen);
    }
    if (pinnedItem) picked.unshift(pinnedItem);
    enriched.splice(0, enriched.length, ...(picked as unknown as typeof enriched));
  } else if (tab === "trending") {
    const COUNTRY_KEYWORDS: Record<string, string[]> = {
      NG: ["nigeria", "lagos", "abuja", "kano", "ibadan", "naija", "port harcourt"],
      GH: ["ghana", "accra", "kumasi"],
      KE: ["kenya", "nairobi", "mombasa"],
      ZA: ["south africa", "johannesburg", "cape town"],
      GB: ["uk", "london", "united kingdom", "manchester"],
      US: ["usa", "united states", "new york", "california", "texas"],
    };
    const keywords = activeCountry !== "GLOBAL" ? COUNTRY_KEYWORDS[activeCountry] || [] : [];
    const now = Date.now();
    const viewerLoc = String((me as { location?: string } | null)?.location || "").toLowerCase();
    const viewerBio = String((me as { bio?: string } | null)?.bio || "").toLowerCase();
    const viewerTags = tagsForText(viewerBio);
    const boostPoints = (rec: Record<string, unknown>) => {
      if (Number(rec.boosted_until || 0) <= now) return 0;
      const aud = String(rec.boost_target_audience || "all").toLowerCase();
      if (aud === "verified" && !Number((me as { is_verified?: number } | null)?.is_verified || 0)) return 0;
      if (aud === "pro" && Number((me as { pro_until?: number } | null)?.pro_until || 0) <= now) return 0;
      const locs = String(rec.boost_target_locations || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (locs.length > 0 && (!viewerLoc || !locs.some((l) => viewerLoc.includes(l)))) return 0;
      const hay = `${viewerBio} ${String(rec.content || "").toLowerCase()}`;
      if (!interestMatch(String(rec.boost_target_interests || ""), viewerTags, hay).matched) return 0;
      if (
        !matchesDemographics(
          {
            target_gender: String(rec.boost_target_gender || ""),
            target_age_min: Number(rec.boost_target_age_min || 0),
            target_age_max: Number(rec.boost_target_age_max || 0),
          },
          me || {}
        )
      )
        return 0;
      const tier = String(rec.boost_tier || "72h");
      if (tier.startsWith("custom:")) {
        const cents = Number(tier.slice(7)) || 300;
        return Math.min(250, Math.max(35, Math.round(cents / 10) + 25));
      }
      return tier === "24h" ? 35 : tier === "7d" ? 80 : 55;
    };
    const trendScore = (rec: Record<string, unknown>) => {
      const base =
        Number(rec.like_count || 0) * 1.5 +
        Number(rec.comment_count || 0) * 2.5 +
        Number(rec.repost_count || 0) * 3 +
        boostPoints(rec) +
        1;
      const hay = `${String(rec.author_location || "")} ${String(rec.content || "")}`.toLowerCase();
      const localBoost = keywords.length > 0 && keywords.some((k) => hay.includes(k)) ? 3 : 1;
      return base * localBoost * (seenIds.has(String(rec.id)) ? 0.3 : 1);
    };
    enriched.sort((a, b) => trendScore(b as Record<string, unknown>) - trendScore(a as Record<string, unknown>));

    // Compute trending topics from the exact filtered trending posts:
    //   - hashtags as written (#afrobeats)
    //   - recurring keywords & 2-word phrases (minus stopwords), requiring cross-post recurrence
    // (Heuristic on Elsku's own data — no external X/Google Trends feed is available from here.)
    const STOPWORDS = new Set([
      "the","and","for","that","this","with","you","your","are","was","were","been","have","has","had",
      "not","but","they","them","their","there","here","what","when","where","which","who","whom","how",
      "why","all","any","both","each","few","more","most","other","some","such","only","own","same","than",
      "too","very","just","about","into","onto","over","under","again","once","can","could","should","would",
      "will","shall","may","might","must","now","then","out","off","down","up","back","get","got","getting",
      "gotten","let","its","it's","i'm","you're","we're","they're","don't","didn't","isn't","aren't","won't",
      "can't","what's","there's","that's","going","gone","went","come","came","also","like","really","much",
      "many","even","still","way","thing","things","something","everything","nothing","people","one","two",
      "first","new","good","best","great","love","see","know","think","make","want","need","feel","look",
      "day","today","tonight","week","yeah","okay","sure","right","actually","pretty","quite","http","https",
    ]);
    const extractKeywords = (content: string): string[] => {
      const clean = content
        .toLowerCase()
        .replace(/https?:\/\/\S+/g, " ")
        .replace(/#[a-z0-9_]+/g, " ")
        .replace(/@[a-z0-9_]+/g, " ")
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const tokens = clean.split(" ").filter((t) => t.length >= 3 && !/^\d+$/.test(t) && !STOPWORDS.has(t));
      const unique = Array.from(new Set(tokens));
      const bigrams = new Set<string>();
      for (let i = 0; i + 1 < tokens.length; i++) {
        bigrams.add(`${tokens[i]} ${tokens[i + 1]}`);
      }
      return [...unique, ...bigrams];
    };

    const topicMap = new Map<string, { tag: string; post_count: number; score: number; kind: "hashtag" | "keyword" }>();
    for (const item of enriched) {
      const rec = item as Record<string, unknown>;
      const content = String(rec.content || "");
      const s = trendScore(rec);
      const tags = Array.from(new Set((content.match(/#[a-zA-Z0-9_]+/g) || []).map((t) => t.slice(1).toLowerCase())));
      for (const tag of tags) {
        const cur = topicMap.get(tag) || { tag, post_count: 0, score: 0, kind: "hashtag" as const };
        cur.post_count += 1;
        cur.score += s;
        topicMap.set(tag, cur);
      }
      for (const kw of new Set(extractKeywords(content))) {
        const isBigram = kw.includes(" ");
        const key = `kw:${kw}`;
        const cur = topicMap.get(key) || { tag: kw, post_count: 0, score: 0, kind: "keyword" as const };
        cur.post_count += 1;
        cur.score += s * (isBigram ? 1.5 : 1);
        topicMap.set(key, cur);
      }
    }
    // Hashtags stand alone; keyword topics must recur across at least 2 posts
    const candidates = Array.from(topicMap.values())
      .filter((t) => t.kind === "hashtag" || t.post_count >= 2)
      .sort((a, b) => b.score - a.score || b.post_count - a.post_count);
    // A single word already carried by a chosen phrase topic is dropped in favour of the phrase
    const chosen: typeof candidates = [];
    for (const c of candidates) {
      if (
        c.kind === "keyword" &&
        !c.tag.includes(" ") &&
        chosen.some((o) => o.kind === "keyword" && o.tag.includes(" ") && o.tag.split(" ").includes(c.tag))
      ) {
        continue;
      }
      chosen.push(c);
      if (chosen.length >= 10) break;
    }
    const trendingTopics = chosen;

    return NextResponse.json({
      posts: enriched,
      trendingTopics,
      cursor: cursorFor(enriched),
      // `has_more` is exact: the query asked for one page, so a full page means
      // there is probably more; an empty or short page is the end.
      has_more: enriched.length === limit,
      meta: { detectedCountry, activeCountry, availableCountries, range },
    });
  }

  return NextResponse.json({
    posts: enriched,
    cursor: cursorFor(enriched),
    has_more: enriched.length === limit,
    meta: { detectedCountry, activeCountry, range },
  });
}

/**
 * The cursor for the next page: the oldest post in the page just returned.
 *
 * Deliberately not `posts[posts.length - 1]`: ranking reorders a page, so "the
 * last item shown" is not "the oldest item fetched". Using the oldest row keeps
 * the window moving monotonically even though the visible order moved.
 */
function cursorFor(posts: Array<Record<string, unknown>>): string | null {
  // Ranked For You pages walk (score, id) instead of (time, id): the score is
  // hour-bucketed, so it cannot move under a cursor mid-scroll.
  const rankedRows = posts.filter((p) => typeof p.score === "number");
  if (rankedRows.length > 0) {
    let lowest: { score: number; id: string } | null = null;
    for (const p of rankedRows) {
      const score = Number(p.score);
      const id = String(p.id || "");
      if (!id || !Number.isFinite(score)) continue;
      if (!lowest || score < lowest.score || (score === lowest.score && id < lowest.id)) {
        lowest = { score, id };
      }
    }
    return lowest ? `${lowest.score}|${lowest.id}` : null;
  }
  let oldest: { createdAt: number; id: string } | null = null;
  for (const p of posts) {
    // The row's sort key, not its raw creation time: on the bookmarks tab a
    // row travels at the time it was saved, and a post surfaced by a
    // followee's repost at the repost time (see `sortKey` in GET) — the next
    // page must start strictly below the key this page ended on.
    const createdAt = Number(p.bookmarked_at || p.repost_at || p.created_at || 0);
    const id = String(p.id || "");
    if (!id || !createdAt) continue;
    if (!oldest || createdAt < oldest.createdAt || (createdAt === oldest.createdAt && id < oldest.id)) {
      oldest = { createdAt, id };
    }
  }
  return oldest ? `${oldest.createdAt}|${oldest.id}` : null;
}
