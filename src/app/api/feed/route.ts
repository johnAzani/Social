import { NextResponse } from "next/server";
import { matchesDemographics } from "@/lib/ads";
import { interestMatch, tagsForText } from "@/lib/ad-taxonomy";
import { getDb, SqlParam } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { computeFeedScore } from "@/lib/ranking";
import { kickFlagPurge } from "@/lib/moderation-flags";
import { kickReachRefresh } from "@/lib/feed-reach";
import { attachMediaLists } from "@/lib/post-media";
import { loadPollsForPosts } from "@/lib/feedPolls";
import { renderableCommentClause } from "@/lib/commentThreads";
import { getCircleSnapshot } from "@/lib/circles";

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

// ── Ranking signals that need a name, not a magic number ────────────────────
// Every one of these is a knob on a measured behaviour, so each says what it is
// worth and why that is not arbitrary. `scripts/feed-bench.mjs` reports the
// effect (cold-start reach, follow-graph share, creator diversity) so a change
// here is a decision with a number attached, not a vibe.

/** Engagement rate, smoothed the way the ad engine already smooths its own
 * rates (Beta prior): a post shown to nobody yet sits at the feed's baseline
 * rather than at zero or at infinity, and the evidence needed to move it away
 * from the prior is `QUALITY_BETA` impressions. */
const QUALITY_PRIOR = 0.06;
const QUALITY_BETA = 40;
/** Score points per unit of engagement rate, and the cap: quality must be able
 * to lift a stranger's post above a followee's, not to buy the page outright. */
const QUALITY_SCALE = 12.0;
const QUALITY_CAP = 6.0;
/** Below this many measured impressions there is no rate to report, only a guess.
 * The term falls back to the bare prior — the same value for every unmeasured
 * post — rather than letting raw engagement leak through the Beta denominator.
 * Without this, a post with one like and no reach scored as if it had a measured
 * 2.5% engagement rate, which credited that single like a fourth time (after
 * c_interact, c_tag and c_vel) and read as popularity, not quality. */
const QUALITY_MIN_IMPRESSIONS = 10;

/** A creator under this many impressions across the last fortnight is
 * underexposed and eligible for the discovery budget. Reach, not followers: a
 * big account nobody is being shown is underexposed, and a newcomer being
 * served to everybody is not. */
const DISCOVERY_REACH_FLOOR = 250;
/** Discovery is a RESERVED BUDGET, not a score term, and the reason is measured
 * rather than aesthetic. `scripts/feed-bench.mjs --plan` over a 6,000-post pool
 * put the 25th-ranked candidate at 109.08 and the 200th at 108.73: 175 ranks
 * inside 0.35 points. A brand-new creator's first post scores about 105.2, so it
 * needs roughly +3.6 to reach page six — and 586 candidates in that pool are
 * discovery-eligible, which means any subsidy large enough to lift ONE of them
 * into view lifts all 586 above the entire follow graph at once. Twenty-three
 * pages of content nobody has reacted to is not fairness, it is a broken feed.
 *
 * A subsidy is therefore structurally incapable of *bounded* discovery: too small
 * and the newcomer is invisible, large enough and relevance is destroyed, with no
 * setting in between. Reserving slots is the mechanism that actually delivers
 * both — the newcomer is guaranteed an audience, and the cost to relevance is
 * exactly the budget and nothing more. (The +2.5 subsidy this replaces was
 * measured at "cold start NOT FOUND in 150 served rows".) */
const DISCOVERY_SHARE = 0.2;
/** Where the reserved slots sit. Never 0 — that is the own-post guarantee's slot
 * and nothing outranks it — and never 1, so the top of the page is still the two
 * strongest relevance candidates the algorithm chose on merit. */
const DISCOVERY_FIRST_SLOT = 2;
const DISCOVERY_SPACING = 5;
/** Candidates fetched per slot, so the filters (already on this page, same author
 * twice, already in the reader's `seen` list) have something to reject. Bounded:
 * this is a second query on the request path and it must stay a seek, not a scan. */
const DISCOVERY_OVERFETCH = 4;

/** Only work under seven days old is discovery material; older than that the
 * creator has had their first audience and the post stands on its record. */
const DISCOVERY_FRESH_MS = 7 * 24 * 60 * 60 * 1000;
/** Points off a post this viewer has already been shown. A demotion, not a
 * removal: a small network still has to fill a page, and a post you saw three
 * weeks ago is worth showing again before nothing is. */
const SEEN_PENALTY = 6.0;

/**
 * How long the "which countries have posts" list may be stale, per isolate.
 * It costs a full scan of `posts` to answer and changes at posting speed, not
 * at request speed.
 */
const COUNTRY_CACHE_MS = 60 * 1000;
let countryCache: { at: number; codes: string[] } | null = null;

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
  // A legacy unscoped Circles feed would combine posts from different Circles.
  // Circle posts are now read in their own communityId-scoped feed instead.
  if (tab === "circles" && !communityId) {
    return NextResponse.json({ posts: [], cursor: null, has_more: false });
  }
  const db = await getDb();

  if (communityId) {
    const circle = await getCircleSnapshot(db, communityId, me?.id);
    if (!circle || circle.archived_at > 0 || (circle.visibility === "private" && !circle.is_member)) {
      return NextResponse.json({ error: "Circle not found" }, { status: 404 });
    }
  }

  // A flagged post whose week has run out is deleted before this request
  // selects anything, so a read path can never serve content the deadline has
  // already claimed. Throttled to one indexed pass per isolate per minute, and
  // awaited on purpose: a kick that races the query could still return the row.
  // The unattended cron endpoint runs the same function for the quiet hours.
  await kickFlagPurge();
  // Reach snapshots, on the same throttled-kick idiom as the flag purge — but NOT
  // awaited, and that is deliberate. A missing snapshot reads as zero
  // impressions, which is the safe direction (the smoothing prior applies and the
  // discovery budget opens rather than closes), so no reader ever waits on
  // housekeeping. The cron runs the same sweep for the quiet hours.
  void kickReachRefresh();

  let where = "u.is_suspended = 0 AND COALESCE(p.circle_hidden_at, 0) = 0";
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

  // Circle visibility is enforced in SQL for every scoped Circle read. Public
  // Circles are readable to everyone, private posts require membership, and a
  // hybrid Circle exposes only explicitly public posts to non-members.
  where += ` AND (p.community_id IS NULL OR EXISTS (
    SELECT 1 FROM communities c_scope
    WHERE c_scope.id = p.community_id AND COALESCE(c_scope.archived_at, 0) = 0
      AND (
        COALESCE(c_scope.visibility, CASE WHEN COALESCE(c_scope.is_private, 0) = 1 THEN 'private' ELSE 'public' END) = 'public'
        OR c_scope.owner_id = ?
        OR EXISTS (SELECT 1 FROM community_members cm_scope WHERE cm_scope.community_id = c_scope.id AND cm_scope.user_id = ?)
        OR (COALESCE(c_scope.visibility, 'public') = 'hybrid' AND COALESCE(p.community_visibility, 'public') = 'public')
      )
  ))`;
  params.push(me?.id || "", me?.id || "");

  // Posts belong to their specific Circle. Keep them out of combined Home
  // feeds and Shorts; the Circle page still reads them using `communityId`.
  if (!communityId && !authorUsername && ["foryou", "following", "trending", "shorts"].includes(tab)) {
    where += " AND p.community_id IS NULL";
  }

  // Personal profile ≠ Circle shelf (owner directive, 2027-01-02): in
  // username (profile) mode every tab — Posts, Reposts, Bookmarks —
  // shows personal-platform posts only. Circle posts live on the Circle
  // page (communityId reads above); without this, every Circle post the
  // viewer could read also surfaced under its author's name here.
  if (authorUsername && !communityId) {
    where += " AND p.community_id IS NULL";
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
  // the algorithm's weights: every positive contribution together tops out near
  // 135, so +1000 is a slot, not a nudge, and it cannot decay, be outweighed, or
  // lose a tie. Every other row keeps its algorithmic order, and the keyset cursor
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
         WHERE author_id = ? AND COALESCE(flagged_at, 0) = 0 AND COALESCE(circle_hidden_at, 0) = 0 AND created_at >= ?
         ORDER BY created_at DESC LIMIT 1`,
        me.id,
        nowMs - OWN_FEED_PIN_MS
      )
    : null;
  const pinActive = pinHome && !!pinned;
  const pinId = pinned?.id || "";
  // ── Interaction history, counted once per request instead of once per row ──
  // "How much has this viewer interacted with this author" used to be four
  // correlated subqueries inside the SELECT list, so every CANDIDATE row paid
  // for all four — and the comments one had no index on comments.author_id, so
  // each of them was a full table scan. `scripts/feed-bench.mjs --plan` printed
  // the plan that proved it: `SCAN c6`, 4,912 candidates, ~44M row visits to
  // serve a 25-row page (1.4 s median).
  //
  // The four aggregates below are grouped ONCE per request (one index scan of
  // the viewer's own history each) and joined by author_id, so the per-row cost
  // is four hash probes instead of four scans. The values are identical — same
  // tables, same predicates, same sum — which is the point: this changes the
  // execution plan, not the ranking, so the cursor stays valid and no ordering
  // assertion moves.
  const interactJoins =
    ranked && me
      ? `LEFT JOIN (SELECT pa.author_id AS aid, COUNT(*) AS n FROM likes l6
                     JOIN posts pa ON pa.id = l6.post_id WHERE l6.user_id = ? GROUP BY pa.author_id) ia1
           ON ia1.aid = p.author_id
         LEFT JOIN (SELECT pb2.author_id AS aid, COUNT(*) AS n FROM comments c6
                     JOIN posts pb2 ON pb2.id = c6.post_id
                     WHERE c6.author_id = ? AND ${renderableCommentClause("c6")} GROUP BY pb2.author_id) ia2
           ON ia2.aid = p.author_id
         LEFT JOIN (SELECT pc2.author_id AS aid, COUNT(*) AS n FROM reposts r6
                     JOIN posts pc2 ON pc2.id = r6.post_id WHERE r6.user_id = ? GROUP BY pc2.author_id) ia3
           ON ia3.aid = p.author_id
         LEFT JOIN (SELECT pd2.author_id AS aid, COUNT(*) AS n FROM bookmarks b3
                     JOIN posts pd2 ON pd2.id = b3.post_id WHERE b3.user_id = ? GROUP BY pd2.author_id) ia4
           ON ia4.aid = p.author_id`
      : "";
  const interactParams: SqlParam[] = ranked && me ? [me.id, me.id, me.id, me.id] : [];

  // Impressions, precomputed. Both are primary-key seeks against tables an
  // hourly sweep writes (src/lib/feed-reach.ts), which is the difference between
  // "engagement per impression" costing one seek per candidate row and costing a
  // count of a viral post's entire audience per candidate row. A post or creator
  // with no snapshot reads as zero, which is the safe direction: no evidence yet
  // means the smoothing prior and the discovery budget apply, not that the row
  // is punished.
  const reachJoins = ranked
    ? `LEFT JOIN post_reach pr ON pr.post_id = p.id
       LEFT JOIN creator_reach cr ON cr.author_id = p.author_id`
    : "";

  const scoreComponents = ranked
    ? `,
       (SELECT COUNT(*) FROM follows f WHERE f.follower_id = ? AND f.following_id = p.author_id) AS c_follow,
       CASE WHEN p.author_id = ? THEN 0 ELSE
         COALESCE(ia1.n, 0) + COALESCE(ia2.n, 0) + COALESCE(ia3.n, 0) + COALESCE(ia4.n, 0)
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
       (SELECT COUNT(*) FROM likes l9 WHERE l9.post_id = p.id) AS c_like,
       (SELECT COUNT(*) FROM comments c7 WHERE c7.post_id = p.id AND ${renderableCommentClause("c7")}) AS c_cmt,
       (SELECT COUNT(*) FROM reposts r7 WHERE r7.post_id = p.id) AS c_reposts,
       COALESCE(pr.impressions, 0) AS c_imp,
       COALESCE(cr.impressions, 0) AS c_reach,
       EXISTS (SELECT 1 FROM post_views pv2
                WHERE pv2.post_id = p.id AND pv2.user_id = ? AND pv2.first_seen_at < ?) AS c_seen,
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
  // bindings": follow(1), interact-self(1), tag(1), why_tag(1), community(1),
  // seen(viewer, bucket), decay(now), penA(1), penT(1) = 7× me.id + 2 time
  // values, in exactly that order. Discovery is not in this list at all: it is a
  // separate retrieval with its own parameters, below.
  //
  // The engagement COUNTS (c_like, c_cmt, c_reposts) and the reach snapshots
  // (c_imp, c_reach) bind nothing: counts are unparameterised subqueries and
  // reach comes from joins. The four interaction-history aggregates are not here
  // either — they moved into `interactJoins` in the FROM, so their parameters
  // bind with the other derived tables (`interactParams`, below). Getting that
  // wrong binds four values too many, which is a 500 on every ranked request;
  // the benchmark caught exactly that within a second of it shipping.
  //
  // `bucketStart` is the hour floor, and it is why the durable seen signal is
  // safe to rank with: only impressions recorded BEFORE this hour count, so the
  // value cannot change while the reader scrolls and the keyset cursor stays
  // honest. Views arriving during this hour are picked up next hour — and the
  // client's own `seen` list already demotes what was shown seconds ago.
  const bucketStart = Math.floor(nowMs / (60 * 60 * 1000)) * (60 * 60 * 1000);
  const scoreParams: SqlParam[] = ranked && me
    ? [
        me.id, // follow
        me.id, // interact: zeroed for your own posts
        me.id, me.id, // tag + why_tag
        me.id, // community
        me.id, bucketStart, // durable seen: this viewer, before this hour
        nowMs, // decay (hour-bucketed by the integer division)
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

  // Resolve the signed-in user's real country. The trending default must be
  // deterministic from the very first load — never "worldwide first, then your
  // country" — so this read happens on every request either way.
  const meCountryRaw = me
    ? (await db.get<{ country_code: string | null }>("SELECT country_code FROM users WHERE id = ?", me.id))
        ?.country_code || ""
    : "";
  const meCountry = meCountryRaw.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);

  // Backfill the viewer's real country from the CF header — but only when the row
  // just read says it is missing. This used to fire two UPDATEs on EVERY
  // authenticated feed request that carried a country header, i.e. essentially
  // all of them, forever after the first: one PK write that changed nothing, and
  // one that walked every post the viewer has ever written through
  // `idx_posts_author` to change nothing. Two writes per request against D1's
  // write quota and a page of latency, to set a column that was already set.
  // Reading first is not extra work — the read was already here.
  if (me && detectedCountry && !meCountryRaw) {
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
  const fallbackCountry = meCountry || detectedCountry;

  // Dynamically discover countries that have real posts on Elsku — always union in the
  // viewer's own/detected country so the dropdown and the default are always valid.
  let availableCountries: string[] = [];
  let activeCountry = countryParam === "AUTO" ? fallbackCountry || "GLOBAL" : countryParam;
  if (tab === "trending") {
    // "Which countries have real posts on Elsku" is a DISTINCT over the whole
    // posts table joined to users — a full scan, on every trending request, to
    // answer a question whose answer changes when somebody posts from a new
    // country. Cached per isolate for a minute: bounded, invalidates itself, and
    // a country appearing sixty seconds late in a dropdown is not a bug anybody
    // can see. Deliberately NOT cached across isolates or persisted: this is a
    // read accelerator for one expensive query, not a second source of truth.
    const nowCache = Date.now();
    if (!countryCache || nowCache - countryCache.at > COUNTRY_CACHE_MS) {
      const cRows = await db.all<{ code: string }>(
        `SELECT DISTINCT COALESCE(NULLIF(p.country_code, ''), NULLIF(u.country_code, '')) as code
         FROM posts p
         JOIN users u ON u.id = p.author_id
         WHERE u.is_suspended = 0 AND COALESCE(NULLIF(p.country_code, ''), NULLIF(u.country_code, '')) IS NOT NULL`
      );
      countryCache = {
        at: nowCache,
        codes: cRows.map((r) => String(r.code).toUpperCase()).filter((c) => c.length === 2),
      };
    }
    const fromPosts = countryCache.codes;
    availableCountries = Array.from(new Set([...fromPosts, meCountry, detectedCountry].filter((c) => c.length === 2))).sort();
    if (activeCountry !== "GLOBAL") {
      where += " AND COALESCE(NULLIF(p.country_code, ''), NULLIF(u.country_code, '')) = ?";
      params.push(activeCountry);
    }
  }

  // ── Stage 1: candidates ──────────────────────────────────────────────────
  // Everything the guards, the score and the ORDER BY need — and nothing else.
  // The display-only subqueries (engagement counts, the latest comment, the two
  // most recent likers) are deliberately NOT here: they used to be, which meant
  // nine sorted correlated subqueries ran for every one of the ~4,900 candidate
  // rows to produce a page of 25. They live in stage 3 now, where they run at
  // most `limit` times. Scoring keeps its own counts (`c_vel`), so nothing that
  // orders the page depends on a column that moved.
  // The display columns and the FROM/WHERE are factored out of the candidate
  // SELECT so the discovery retrieval below can reuse them VERBATIM. That is the
  // point of the split: `where` carries every eligibility rule — suspension,
  // blocks, private accounts, the moderator's quarantine, per-reader negative
  // feedback — and a second source that re-implemented those rules would be a
  // second chance to leak a private or flagged post into a feed. It cannot,
  // because it does not have its own copy.
  const selectHead = `SELECT p.*, u.username as author_username, u.display_name as author_name,
            u.avatar_url as author_avatar, u.is_verified as author_verified,
            COALESCE(u.tips_enabled, 0) as author_tips_enabled,
            u.location as author_location,
            c.name as community_name, c.slug as community_slug, c.avatar_url as community_avatar,
            c.join_policy as community_join_policy,
            ra.repost_by_name, ra.repost_by_username, ra.repost_at
            ${tab === "bookmarks" ? ", bk.bookmarked_at" : ""}`;
  const fromWhere = `FROM posts p
     JOIN users u ON u.id = p.author_id
     LEFT JOIN communities c ON c.id = p.community_id
     ${repostJoin}
     ${bookmarkJoin}
     ${interactJoins}
     ${reachJoins}
     WHERE ${where}`;
  const selectBody = `${selectHead}
            ${scoreComponents}
     ${fromWhere}`;
  // Positional order matters, and this file has already shipped the 500 that
  // proves it: a placeholder binds by its TEXTUAL position in the statement, so
  // the score components (SELECT list) bind first, then the FROM derived tables
  // in emission order — repost attribution, bookmark time, interaction
  // aggregates — then every WHERE parameter in append order.
  const baseParams: SqlParam[] = [
    ...scoreParams,
    ...repostParams,
    ...bookmarkParams,
    ...interactParams,
    ...params,
  ];
  // ── Stage 3: hydrate the page, and only the page ─────────────────────────
  // Everything here is display, not ranking: engagement counts, the newest
  // comment, the two most recent likers, and the viewer's own relationship to
  // the row. They used to be split across two places — nine sorted correlated
  // subqueries in the candidate SELECT (so ~4,900 executions per request), and
  // four unbounded scans of the viewer's ENTIRE like, repost, save and follow
  // history to build Sets that were then probed per row. A person with 20,000
  // likes paid for 20,000 rows on every scroll of every tab.
  //
  // Both collapse into one layer wrapped around the finished page: at most
  // `limit` rows, each a primary-key seek. `following_author` is an EXISTS on
  // the follows primary key rather than a membership test against a Set built
  // from the viewer's whole follow graph.
  //
  // Binding is textual, not logical: these placeholders are written first and
  // evaluated last, so they bind BEFORE every parameter of the inner statement.
  const hydrateSelect = me
    ? `,
        EXISTS (SELECT 1 FROM likes ml WHERE ml.user_id = ? AND ml.post_id = h.id) AS liked,
        EXISTS (SELECT 1 FROM reposts mr WHERE mr.user_id = ? AND mr.post_id = h.id) AS reposted,
        EXISTS (SELECT 1 FROM bookmarks mb WHERE mb.user_id = ? AND mb.post_id = h.id) AS bookmarked,
        EXISTS (SELECT 1 FROM follows mf WHERE mf.follower_id = ? AND mf.following_id = h.author_id) AS following_author`
    : "";
  const hydrateParams: SqlParam[] = me ? [me.id, me.id, me.id, me.id] : [];
  const hydrate = (inner: string) => `SELECT h.*,
        (SELECT COUNT(*) FROM likes l WHERE l.post_id = h.id) AS like_count,
        (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = h.id AND ${renderableCommentClause("cm")}) AS comment_count,
        (SELECT COUNT(*) FROM reposts r WHERE r.post_id = h.id) AS repost_count,
        (SELECT cm.content FROM comments cm WHERE cm.post_id = h.id AND ${renderableCommentClause("cm")} ORDER BY cm.created_at DESC LIMIT 1) AS latest_comment,
        (SELECT u2.username FROM comments cm JOIN users u2 ON u2.id = cm.author_id
          WHERE cm.post_id = h.id AND ${renderableCommentClause("cm")} ORDER BY cm.created_at DESC LIMIT 1) AS latest_comment_username,
        (SELECT u2.display_name FROM comments cm JOIN users u2 ON u2.id = cm.author_id
          WHERE cm.post_id = h.id AND ${renderableCommentClause("cm")} ORDER BY cm.created_at DESC LIMIT 1) AS latest_comment_name,
        (SELECT u4.display_name FROM likes l4 JOIN users u4 ON u4.id = l4.user_id
          WHERE l4.post_id = h.id ORDER BY l4.created_at DESC LIMIT 1) AS liker_1,
        (SELECT u5.display_name FROM likes l5 JOIN users u5 ON u5.id = l5.user_id
          WHERE l5.post_id = h.id ORDER BY l5.created_at DESC LIMIT 1 OFFSET 1) AS liker_2${hydrateSelect}
     FROM (${inner}) h`;

  let rows: Record<string, unknown>[];
  // Circle pins prepended above the walk on page 1 (plain path below).
  let pinnedPrepended = 0;
  if (ranked) {
    // The score is a pure function of the components, composed one layer out
    // so the cursor can compare against it without re-binding a single
    // component parameter (the D1 binding-count bug this file already survived
    // once). +100 keeps every score positive so the cursor's >0 check holds
    // even under every penalty at once. Velocity and decay are hour-bucketed
    // and the reach snapshots are hour-locked, so within any hour the score is
    // immutable and a keyset walk over (score, id) returns every post exactly
    // once.
    //
    // Velocity, quality and the discovery budget are composed HERE rather than in
    // the candidate SELECT because they are functions of the primitives and a
    // SELECT list cannot reference its own aliases. Each is exposed as its own
    // c_* column, which is what keeps the score a plain sum of NAMED
    // contributions: the response can explain itself from the same numbers, and
    // the suite can pin the weights instead of my arithmetic.
    //
    // The velocity expression appears twice — once as the c_vel column, once
    // inside the score — because the score cannot read an alias defined beside
    // it. Same text, same placeholder, two bound values, one signal.
    const velExpr = `(q1.c_like + q1.c_cmt + q1.c_reposts) * 1.0
          / MAX(1, CAST((? - q1.created_at) / 3600000 AS INTEGER))`;
    // Weighted engagement per impression, Beta-smoothed toward the feed's
    // baseline: comments and shares count double because they cost more than a
    // tap. This is the signal that lets a post forty people loved outrank a post
    // forty thousand were merely shown — the difference between a recommendation
    // and a popularity contest, and the reason reach had to be precomputed.
    //
    // It is a RATE, so it is only computed where a rate exists. Under
    // QUALITY_MIN_IMPRESSIONS measured impressions the denominator is a guess,
    // and every unmeasured post gets the identical neutral prior — no
    // differentiation, no double-count of a like that c_interact already credited.
    // The hourly sweep is what moves posts out of that state, so quality arrives
    // with evidence rather than ahead of it.
    const qualExpr = `MIN(${QUALITY_CAP}, ${QUALITY_SCALE} * (CASE WHEN q1.c_imp >= ${QUALITY_MIN_IMPRESSIONS}
          THEN (1.0 * q1.c_like + 2.0 * q1.c_cmt + 2.0 * q1.c_reposts
                + ${QUALITY_BETA} * ${QUALITY_PRIOR}) / (q1.c_imp + ${QUALITY_BETA})
          ELSE ${QUALITY_PRIOR} END))`;
    // The pin term sits in the SELECT list, so its placeholder binds after the two
    // velocity placeholders and before every parameter inside the FROM subquery.
    // Discovery contributes nothing here — see `discoveryBody` below for why a
    // reserved slot beats a score term.
    const pinTerm = pinActive ? " + CASE WHEN q1.id = ? THEN 1000.0 ELSE 0.0 END" : "";
    const scored = `SELECT q1.*,
       ${velExpr} AS c_vel,
       ${qualExpr} AS c_qual,
       100.0
         + 3.0 * q1.c_follow
         + 1.0 * MIN(5, q1.c_interact)
         + 1.0 * MIN(3, q1.c_tag)
         + 1.5 * q1.c_comm
         + 2.0 * q1.c_rep
         + 0.5 * MIN(10, ${velExpr})
         + 2.0 * q1.c_dec
         + ${qualExpr}
         - ${SEEN_PENALTY} * q1.c_seen
         - 5.0 * q1.c_penA
         - 2.0 * q1.c_penT${pinTerm} AS score
     FROM (${selectBody}) q1`;
    const scoredParams: SqlParam[] = [nowMs, nowMs, ...(pinActive ? [pinId] : [])];
    // Mid-walk, skip anything already impressed in the CURRENT hour. This exists
    // because of the discovery budget: an injected row scores far below the
    // ranked window it was blended into, so the next page of the keyset walk —
    // which continues below the cursor — would serve it a second time. The
    // suite caught exactly that ("served twice during the walk, page 2").
    //
    // Current hour, and not "ever": older impressions are demoted by c_seen
    // rather than removed, on purpose — a small network still has to fill a page,
    // and a post you saw three weeks ago is worth showing again before nothing
    // is. An impression recorded in this hour means "served during this scroll",
    // which is the one case where skipping is unambiguously right. It is also
    // stable: the hour floor cannot move under a walk, so the exclusion cannot
    // change while the reader scrolls.
    //
    // Gated on `cursor` so a first page or a refresh is untouched — this is a
    // rule about continuing a walk, not about what a feed may contain.
    const cursorWhere = cursor
      ? ` WHERE (q2.score < ? OR (q2.score = ? AND q2.id < ?))
           AND NOT EXISTS (SELECT 1 FROM post_views pvw
                            WHERE pvw.post_id = q2.id AND pvw.user_id = ? AND pvw.first_seen_at >= ?)`
      : "";
    const cursorParams: SqlParam[] = cursor ? [cursor.createdAt, cursor.createdAt, cursor.id, me!.id, bucketStart] : [];
    rows = await db.all<Record<string, unknown>>(
      hydrate(`SELECT * FROM (${scored}) q2${cursorWhere} ORDER BY q2.score DESC, q2.id DESC LIMIT ?`),
      ...hydrateParams,
      ...scoredParams,
      ...baseParams,
      ...cursorParams,
      limit
    );
  } else {
    rows = await db.all<Record<string, unknown>>(
      hydrate(
        // A Circle feed's walk excludes pinned rows outright: they ride above
        // it (fetched just below on page 1), so the (created_at, id) keyset
        // never has to reason about two segments and paging serves every
        // post exactly once.
        `${selectBody}${communityId ? " AND COALESCE(p.is_pinned, 0) = 0" : ""} ORDER BY ${pinActive ? "CASE WHEN p.id = ? THEN 1 ELSE 0 END DESC, " : ""}${sortKey} DESC, p.id DESC LIMIT ?`
      ),
      ...hydrateParams,
      ...baseParams,
      ...(pinActive ? [pinId] : []),
      limit
    );
    if (communityId && !cursor) {
      // The Circle owner's pins, most recently pinned first, fetched through
      // the same guarded selectBody — a second query with its own eligibility
      // rules would be a second chance to leak a post this viewer cannot see.
      const pinnedRows = await db.all<Record<string, unknown>>(
        hydrate(
          `${selectBody} AND COALESCE(p.is_pinned, 0) = 1 ORDER BY p.pinned_at DESC, p.created_at DESC, p.id DESC`
        ),
        ...hydrateParams,
        ...baseParams
      );
      pinnedPrepended = pinnedRows.length;
      rows = [...pinnedRows, ...rows];
    }
  }

  // No viewer-history preload here any more: `liked`, `reposted`, `bookmarked`
  // and `following_author` arrive as columns from the stage-3 hydration, which
  // asks about the rows on THIS page instead of downloading the viewer's whole
  // history to ask about them in memory.
  const mutedSet = new Set(mutedAuthorIds.map(String));

  // The pin door, computed once per request: only this Circle's owner sees
  // `can_pin` (the feed reports it; POST /api/posts/[id]/pin enforces it).
  // One PK lookup, and only on Circle-feed requests.
  let canPinInCircle = false;
  if (communityId && me) {
    const circleRow = await db.get<{ owner_id: string; archived_at: number | null }>(
      "SELECT owner_id, archived_at FROM communities WHERE id = ?",
      communityId
    );
    canPinInCircle = Boolean(
      circleRow && circleRow.owner_id === me.id && !(Number(circleRow.archived_at || 0) > 0)
    );
  }

  // Memberships the viewer holds, for `can_interact`: reading a Circle is
  // open to everyone, engaging with its posts is members-only (2027-01-01).
  // The owner counts as a member (snapshot role), hence the owned union.
  // Loaded only when the page actually carries Circle posts, so the common
  // Home feed pays nothing for it.
  const viewerCircleIds = new Set<string>();
  if (me && rows.some((r) => r.community_id)) {
    const memberships = await db.all<{ community_id: string }>(
      "SELECT community_id FROM community_members WHERE user_id = ?",
      me.id
    );
    for (const row of memberships || []) viewerCircleIds.add(String(row.community_id));
    const owned = await db.all<{ id: string }>("SELECT id FROM communities WHERE owner_id = ?", me.id);
    for (const row of owned || []) viewerCircleIds.add(String(row.id));
  }

  // One row shape, one enrichment path. The discovery source below runs its rows
  // through this SAME function, so a post cannot reach the client half-described
  // depending on which retrieval found it.
  // Poll payloads arrive in ONE batched pre-pass per enriched page
  // (loadPollsForPosts: three queries whatever P is, zero when the page
  // carries no poll) instead of three round trips per poll row. The map is
  // the only poll reader left in this route; §36 records what the per-row
  // shape cost on a phone.
  const enrichRow = (row: Record<string, unknown>, pollsByPost: Map<string, import("@/lib/feedPolls").FeedPoll>) => {
      const postId = String(row.id);
      const authorId = String(row.author_id);
      const poll = row.post_type === "poll" ? pollsByPost.get(postId) ?? null : null;

      const isFollowingAuthor = Number(row.following_author || 0);
      const seenPenalty = seenIds.has(postId) ? 0.12 : 1;
      // A muted author's posts stay in the feed but consistently rank below everything
      // unmuted. This is the only reader of `muted_users` in the ranking path; without
      // it the Settings switch would record a preference that changes nothing.
      const mutedPenalty = mutedSet.has(String(authorId)) ? 0.25 : 1;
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

      return {
        ...row,
        liked: Boolean(row.liked),
        reposted: Boolean(row.reposted),
        bookmarked: Boolean(row.bookmarked),
        tip_amount_cents: Number(row.tip_amount_cents || 0),
        is_pinned: Number(row.is_pinned || 0),
        pinned_at: Number(row.pinned_at || 0),
        can_pin: Boolean(canPinInCircle && row.community_id),
        can_interact: !row.community_id || viewerCircleIds.has(String(row.community_id)),
        // The two most recent likers, as columns: this was one extra query per
        // served row (the classic N+1 — up to 25 round-trips for one page).
        recent_likers: [row.liker_1, row.liker_2].filter(
          (n): n is string => typeof n === "string" && n.length > 0
        ),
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
                      : Number(row.c_qual || 0) >= 3
                        ? // Quality is cited on its own evidence, and only when it
                          // is a real contribution: engagement rate above the
                          // baseline among the people actually shown it.
                          "Doing well with the people who saw it"
                        : Number(row.c_vel || 0) >= 2
                          ? "Trending on Elsku"
                          : "New on Elsku"
          : undefined,
        _score: score,
      };
  };
  // Typed as an index-signature record on purpose: the row shape is whatever the
  // candidate SELECT produced plus the enrichment fields, and both the trending
  // scorer and the discovery blend read and annotate it by name.
  const pollsByPost = await loadPollsForPosts(db, rows, me?.id);
  const enriched: Array<Record<string, unknown>> = rows.map((r) => enrichRow(r, pollsByPost));
  // The cursor and has_more describe the chronological WALK, so on a
  // Circle feed's first page they are minted from the unpinned rows only:
  // a cursor cut from a pinned row would re-serve the walk beneath it.
  const mainEnriched = pinnedPrepended > 0 ? enriched.slice(pinnedPrepended) : enriched;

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
    // A page can be repetitive three different ways at once: one voice, one
    // subject, one format. Only the first was enforced, so a feed could read as
    // diverse by author while being eleven photos of the same hashtag in a row.
    //
    // The two new dimensions are milder than the author rule (1.7 is load-bearing
    // and tested) and — the part that matters — they only fire when there IS a
    // topic or a non-text format. Penalising "no hashtag" would punish plain
    // writing for not being tagged, and penalising `text` would demote the
    // default format for being the default, which on a text-first network means
    // demoting almost everything.
    const topicOf = (it: Enriched) => {
      const m = String(it.content || "").match(/#[a-zA-Z0-9_]+/);
      return m ? m[0].toLowerCase() : "";
    };
    const formatOf = (it: Enriched) => {
      const t = String(it.post_type || "text");
      return t === "text" ? "" : t;
    };
    const bump = (map: Map<string, number>, key: string) => {
      if (key) map.set(key, (map.get(key) || 0) + 1);
    };
    const remaining = [...items];
    const picked: Enriched[] = [];
    const authorPicks = new Map<string, number>();
    const topicPicks = new Map<string, number>();
    const formatPicks = new Map<string, number>();
    if (pinnedItem) authorPicks.set(String(pinnedItem.author_id), 1);
    while (remaining.length) {
      let bestIdx = 0;
      let bestVal = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const it = remaining[i];
        const val =
          it._score /
          Math.pow(1.7, authorPicks.get(String(it.author_id)) || 0) /
          Math.pow(1.35, topicPicks.get(topicOf(it)) || 0) /
          Math.pow(1.15, formatPicks.get(formatOf(it)) || 0);
        if (val > bestVal) {
          bestVal = val;
          bestIdx = i;
        }
      }
      const [chosen] = remaining.splice(bestIdx, 1);
      authorPicks.set(String(chosen.author_id), (authorPicks.get(String(chosen.author_id)) || 0) + 1);
      bump(topicPicks, topicOf(chosen));
      bump(formatPicks, formatOf(chosen));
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

    // Labelling the placement the boost bought. `boostPoints` is the ONLY reader of
    // `boosted_until` anywhere in the product — the wallet charges for a boost and
    // this scorer is what delivers it — so removing it would leave people paying
    // for nothing. What was wrong is not that a boost buys reach, it that the
    // reach was invisible: a promoted post ranked above organic ones with nothing
    // on screen to say so, which is an ad pretending to be a recommendation.
    //
    // So the purchase keeps working and becomes disclosed, which is also what
    // keeps sponsored and organic ranking separate: the boost is honoured on this
    // explicitly-paid surface and nowhere else. The ranked For You score has never
    // read a boost column (the benchmark verifies it buys nothing there), and the
    // organic discovery budget refuses boosted posts outright.
    //
    // `boostPoints` returns 0 when the boost has expired or its own targeting does
    // not match this viewer, so the label appears exactly for the readers the
    // advertiser paid to reach — not as a stale badge on a finished campaign.
    for (const rec of enriched) {
      const row = rec as Record<string, unknown>;
      if (boostPoints(row) > 0) row.promoted = 1;
    }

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
      posts: await attachMediaLists(db, enriched as Array<Record<string, unknown> & { id: string }>),
      trendingTopics,
      cursor: cursorFor(mainEnriched),
      // `has_more` is exact: the query asked for one page, so a full page means
      // there is probably more; an empty or short page is the end.
      has_more: mainEnriched.length === limit,
      meta: { detectedCountry, activeCountry, availableCountries, range },
    });
  }

  let mainCursor = cursorFor(mainEnriched);
  let mainHasMore = mainEnriched.length === limit;

  // ── Stage 2b: the reserved discovery budget ──────────────────────────────
  // A second, bounded retrieval whose rows are guaranteed slots on the page,
  // because a score subsidy cannot deliver bounded discovery (see
  // DISCOVERY_SHARE for the measurement). Least-exposed first: this is exposure
  // fairness with a denominator, so the budget goes to whoever has been shown
  // least rather than to whoever shouted most recently, and a creator moves out
  // of eligibility as their reach is measured.
  //
  // It reuses `fromWhere` VERBATIM, which is the entire safety argument: every
  // eligibility rule — suspension, blocks, private accounts, the moderator's
  // quarantine, this reader's negative feedback — is inherited, not restated. A
  // second source with its own copy of those rules would be a second way to leak
  // a private or flagged post into a feed.
  //
  // Sponsored content is excluded explicitly — house ads by `is_ad` and
  // `ad_campaign_id`, and user boosts by `boosted_until`. Paid placement is the ad
  // engine's job and it is a good one; a paid post must never ALSO collect an
  // organic discovery slot, or the budget that exists for creators who cannot pay
  // becomes something money can buy. The benchmark caught this: its boosted probe
  // post started arriving through the discovery budget before the exclusion
  // landed.
  const discoverySlots = ranked && me ? Math.round(limit * DISCOVERY_SHARE) : 0;
  // Sustained injection needs a dedupe signal. The reader's `seen` list is what
  // lets the server know which discovery rows it already served, so without it a
  // keyset walk would repeat the same underexposed posts on every page — and
  // pagination reliability is not something a fairness feature gets to spend.
  // Page one needs no signal because nothing has been served yet.
  const discoveryAllowed = discoverySlots > 0 && (!cursor || seenRaw.length > 0);
  if (discoveryAllowed) {
    // Two queries, and the split is a performance decision, not a stylistic one.
    //
    // The hydration wrapper runs nine correlated subqueries per row (counts,
    // newest comment, the two latest likers, this reader's relationship to the
    // row). Vetting twenty candidates to keep five meant paying for 180 of those
    // subqueries per request to throw fifteen results away — which is how the
    // first cut of this feature turned a 144 ms page into a 249 ms one.
    //
    // So query one vets: it reuses `fromWhere` VERBATIM, which is the entire
    // safety argument, because `where` carries every eligibility rule —
    // suspension, blocks, private accounts, the moderator's quarantine, this
    // reader's negative feedback — and a second source that restated them would
    // be a second chance to leak a private or flagged post into a feed. It
    // selects two columns and nothing else. Query two then hydrates ONLY the rows
    // that survived, by primary key.
    //
    // Sponsored content is excluded explicitly — house ads by `is_ad` and
    // `ad_campaign_id`, and user boosts by `boosted_until`. Paid placement is the
    // ad engine's job and it is a good one; a paid post must never ALSO collect an
    // organic discovery slot, or the budget that exists for creators who cannot
    // pay becomes something money can buy. The benchmark caught this: its boosted
    // probe post arrived through the discovery budget before the exclusion landed.
    const discoveryFilters = `
         AND p.author_id <> ?
         AND NOT EXISTS (SELECT 1 FROM follows fd WHERE fd.follower_id = ? AND fd.following_id = p.author_id)
         AND p.created_at >= ?
         AND COALESCE(cr.impressions, 0) < ${DISCOVERY_REACH_FLOOR}
         AND NOT EXISTS (SELECT 1 FROM post_views pv3 WHERE pv3.post_id = p.id AND pv3.user_id = ?)
         AND COALESCE(p.is_ad, 0) = 0
         AND COALESCE(p.ad_campaign_id, '') = ''
         AND COALESCE(p.boosted_until, 0) < ?`;
    // Binding is textual: the FROM's derived tables come first (repost
    // attribution, bookmark time, the four interaction aggregates), then every
    // WHERE parameter, then this source's own five. The score components are not
    // part of this statement, so their parameters are correctly absent.
    const discoveryParams: SqlParam[] = [
      ...repostParams,
      ...bookmarkParams,
      ...interactParams,
      ...params,
      me!.id, // never your own post: you are not an audience
      me!.id, // never somebody you already follow: that is affinity, not discovery
      nowMs - DISCOVERY_FRESH_MS, // under a week old
      me!.id, // never something you have already been shown
      nowMs, // never something its author paid to promote
    ];
    const candidates = await db.all<{ id: string; author_id: string }>(
      `SELECT p.id AS id, p.author_id AS author_id
       ${fromWhere}${discoveryFilters}
       ORDER BY COALESCE(cr.impressions, 0) ASC, p.created_at DESC, p.id DESC
       LIMIT ?`,
      ...discoveryParams,
      Math.min(40, discoverySlots * DISCOVERY_OVERFETCH)
    );

    const onPage = new Set(enriched.map((r) => String(r.id)));
    const authorsOnPage = new Set(enriched.map((r) => String(r.author_id)));
    const pickedIds: string[] = [];
    const discoveryAuthors = new Set<string>();
    for (const cand of candidates) {
      if (pickedIds.length >= discoverySlots) break;
      const id = String(cand.id);
      const author = String(cand.author_id);
      if (onPage.has(id) || seenIds.has(id)) continue;
      // One voice per creator, and not a voice the page already carries: the slot
      // exists to widen the feed, so spending two of them on the same author — or
      // on an author already visible — would buy reach without buying diversity.
      if (authorsOnPage.has(author) || discoveryAuthors.has(author)) continue;
      discoveryAuthors.add(author);
      pickedIds.push(id);
    }

    const discoveryRows =
      pickedIds.length > 0
        ? await db.all<Record<string, unknown>>(
            hydrate(`${selectHead}
       ${fromWhere}
         AND p.id IN (${pickedIds.map(() => "?").join(", ")})`),
            ...hydrateParams,
            ...repostParams,
            ...bookmarkParams,
            ...interactParams,
            ...params,
            ...pickedIds
          )
        : [];
    // Query two has no ORDER BY, so restore the vetting order: least-exposed
    // creator first is the whole point of the budget, and a hydrate step must not
    // quietly decide who gets the better slot.
    const byId = new Map(discoveryRows.map((r) => [String(r.id), r]));
    const orderedRows = pickedIds.map((id) => byId.get(id)).filter((r): r is Record<string, unknown> => !!r);

    const discoveryPolls = await loadPollsForPosts(db, orderedRows, me?.id);
    const discoveryEnriched: Array<Record<string, unknown>> = orderedRows.map((r) => enrichRow(r, discoveryPolls));
    const chosen: typeof enriched = [];
    for (const row of discoveryEnriched) {
      // The chip tells the truth about why this row is here. "New on Elsku" on a
      // post the feed deliberately made room for would be a lie of omission.
      row.discovery = 1;
      row.why = `Giving @${String(row.author_username || "")} a first audience`;
      // Deleting the score is what keeps the keyset cursor honest: `cursorFor`
      // takes the lowest-scoring row on the page, and a discovery row scores far
      // below the ranked window it was blended into. Left in, it would drag the
      // cursor backwards and re-serve a page the reader already read.
      delete row.score;
      chosen.push(row);
    }

    if (chosen.length > 0) {
      // Record the impression the server itself just caused. Three reasons, and
      // the first is a correctness one: the walk above skips rows impressed in
      // this hour, so without this write an injected row would be served again on
      // the next page. Relying on the client's reach ping instead would make
      // pagination depend on a beacon that is asynchronous, capped and lossy.
      //
      // It is also simply true — the post is about to be on somebody's screen, so
      // its creator's reach should say so. And that closes the loop the budget
      // needs: reach accrues, the creator climbs out of the underexposed pool, and
      // the slot goes to whoever is still invisible. Expansion on evidence rather
      // than a permanent subsidy.
      //
      // Bounded by the budget (five rows), on a primary-key upsert, and it keeps
      // an existing `first_seen_at` so a repeat cannot rewrite history.
      await Promise.all(
        chosen.map((row) =>
          db.run(
            `INSERT INTO post_views (post_id, user_id, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(post_id, user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
            String(row.id),
            me!.id,
            nowMs,
            nowMs
          ).catch(() => null)
        )
      );

      // Cursor and `has_more` describe the RANKED window, and are captured before
      // the blend: the walk continues through the algorithm's own ordering, with
      // discovery riding along inside each page rather than moving the window.
      mainCursor = cursorFor(mainEnriched);
      mainHasMore = mainEnriched.length === limit;
      const blended = [...enriched];
      chosen.forEach((row, k) => {
        const at = Math.min(blended.length, DISCOVERY_FIRST_SLOT + k * DISCOVERY_SPACING);
        blended.splice(at, 0, row);
      });
      enriched.splice(0, enriched.length, ...blended);
    }
  }

  return NextResponse.json({
    posts: await attachMediaLists(db, enriched as Array<Record<string, unknown> & { id: string }>),
    cursor: mainCursor,
    has_more: mainHasMore,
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
