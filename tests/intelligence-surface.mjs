// The intelligence engine's SURFACES, pinned in actual source — not in prose.
//
// tests/intelligence.mjs proves the four endpoints behave (scores, cursors,
// penalties, reach, reasons, priority). This suite proves the phone can see
// and use them, and that the two halves cannot drift apart:
//
//   * a ranked post explains itself in the card, printing the server's reason
//     verbatim — an explanation the UI paraphrases is a different claim;
//   * "see less like this" is a real button, never on your own post, and the
//     tap is never silent: the row goes, the server is told, the reader is
//     answered (standing rule — a control that appears to do nothing is a bug
//     report, not a design);
//   * creator insights sit on YOUR profile only, and the sheet is the shell's
//     phone surface: bottom-docked, internally scrolled, backdrop never the
//     scroller (that is the clipped-top trap);
//   * every insights state says something human — loading, offline, no reach,
//     no posts. A blank sheet reads as "your numbers are zero";
//   * the P1/P2/P3 bands in the admin UI are tied to the priority formula the
//     server actually computes, and the queue is genuinely sorted by it;
//   * the reach ping is telemetry: signed-in only, once per post per viewer per session,
//     keepalive, and swallowed on failure;
//   * discovery is members-only, hides while a query is typed, and cannot
//     return a person without a reason.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const appSource = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const sheetSource = await readFile(new URL("../src/components/ActionSheet.tsx", import.meta.url), "utf8");
const feedSource = await readFile(new URL("../src/app/api/feed/route.ts", import.meta.url), "utf8");
const adminSource = await readFile(new URL("../src/app/api/admin/route.ts", import.meta.url), "utf8");
const discoverSource = await readFile(new URL("../src/app/api/discover/route.ts", import.meta.url), "utf8");

let checks = 0;
let failures = 0;
const check = (label, fn) => {
  checks += 1;
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

/** A window of source around the first occurrence of `needle`. */
const around = (src, needle, before = 1500, after = 900) => {
  const i = src.indexOf(needle);
  assert.ok(i >= 0, `expected to find ${JSON.stringify(needle)} in the source`);
  return src.slice(Math.max(0, i - before), i + after);
};

check("a ranked post explains itself in the card, in the server's own words", () => {
  const block = around(appSource, "data-post-why", 200, 500);
  assert.match(block, /\{post\.why \? \(/, "the chip must render only when the server sent a reason");
  assert.match(block, /<span>\{post\.why\}<\/span>/, "the chip must print the reason verbatim, not a paraphrase");
  assert.match(block, /Sparkles/, "the chip must read as an explanation, not as post metadata");
});

check("'see less like this' is a real button, and never offered on your own post", () => {
  // The window spans the whole not-your-post menu branch, which grew a
  // nested Circle-tip gate (Circle posts tip from the card chip instead) —
  // the assertion is about the branch, not the distance to it.
  const block = around(appSource, "data-see-less", 2000, 700);
  assert.match(block, /me\?\.id !== post\.author_id/, "see-less must stay inside the not-your-post branch");
  assert.match(block, /See less like this/, "the control must say what it does");
  assert.match(block, /EyeOff/, "and show it");
  // 2026-12: the options menus became bottom sheets, so the row is declared in
  // ElskuApp as an ActionSheet item and RENDERED as a button by the sheet. The
  // button-ness is asserted where the rows render — the gate stays here, where
  // the branch lives.
  const rows = around(sheetSource, "data-sheet-item", 400, 200);
  assert.match(rows, /<button/, "sheet rows must be buttons, not divs wearing click handlers");
  assert.match(rows, /role="menuitem"/, "and menu items, so assistive tech can walk them");
});

check("the tap is never silent: the row goes, the server is told, the reader is answered", () => {
  // Window widened from 1000: the callback now also carries the Undo path, so
  // the POST sits further in. The behaviour this pins is unchanged.
  const body = around(appSource, "const seeLessLikeThis", 0, 3000);
  assert.match(
    body,
    /setPosts\(\(prev\) => prev\.filter\(\(p\) => p\.id !== postId\)\)/,
    "the post must leave the feed the moment it is tapped"
  );
  assert.match(body, /showToast\(/, "the reader must be told what the tap did");
  assert.match(body, /authorName/, "and told whose posts will thin out");
  assert.match(body, /\/api\/feed\/feedback/, "the preference must reach the server, or it is not a preference");
  assert.match(body, /method: "POST"/);
});

check("and the tap can be taken back: a ranking signal must not be a trap door", () => {
  const body = around(appSource, "const seeLessLikeThis", 0, 3000);
  // One row costs -5.0 against its author, the largest single term in the score,
  // so a mistap used to quietly re-rank the whole feed with no way back.
  assert.match(body, /label: "Undo"/, "the reader must be offered a way back in the toast");
  assert.match(body, /method: "DELETE"/, "Undo must clear the ledger row, not just repaint the feed");
  assert.match(body, /\/api\/feed\/feedback/, "against the same endpoint that recorded it");
  assert.match(
    body,
    /next\.splice\(/,
    "Undo must put the post back where it was, not jump it to the top of the feed"
  );
});

check("creator insights live on your own profile, and opening them fetches", () => {
  const block = around(appSource, "data-open-insights", 1600, 500);
  assert.match(block, /me\?\.id === profileData\.id/, "insights must appear only on your own profile");
  assert.match(block, /setInsightsOpen\(true\)/, "the button must open the sheet");
  assert.match(block, /loadInsights\(\)/, "and load the numbers — an empty sheet is not an insight");
  assert.match(block, /BarChart3/);
});

check("the insights sheet is the shell's phone surface, not a desktop card on a phone", () => {
  const backdrop = around(appSource, "data-insights-sheet", 0, 300);
  assert.match(
    backdrop,
    /items-end sm:items-center justify-center p-0 sm:p-4/,
    "phones must get the bottom sheet the rest of the app uses"
  );
  const beforeClick = backdrop.split("onClick")[0];
  assert.ok(
    !/overflow-y-auto/.test(beforeClick),
    "the backdrop must not be the scroller — that is the clipped-top trap"
  );
  const panel = around(appSource, "data-insights-sheet", 0, 800);
  assert.match(panel, /max-h-full sm:max-h-\[90vh\] overflow-y-auto/, "the sheet itself must scroll internally");
  assert.match(panel, /rounded-t-3xl sm:rounded-2xl/, "rounded top on phones, full corners from sm up");
});

check("insights never shows a blank sheet: loading, offline and empty all say something", () => {
  const sheet = around(appSource, "data-insights-sheet", 0, 6000);
  assert.match(sheet, /Loading your last 7 days/, "the first open must say it is working");
  assert.match(sheet, /Insights need a connection/, "a failed fetch must say so, not show nothing");
  assert.match(sheet, /No reach recorded yet this week/, "zero reach must be explained, not implied");
  assert.match(sheet, /No posts in the last 7 days/, "an empty week must be distinguishable from a broken one");
  assert.match(sheet, /Reach counts distinct signed-in members/, "the sheet must say what 'reached' means");
});

check("the admin P1/P2/P3 bands are tied to the priority the server computes", () => {
  const badges = around(appSource, "data-mod-priority", 300, 2600);
  assert.match(badges, /Number\(r\.priority \|\| 0\) >= 6/, "P1 must start at 6");
  assert.match(badges, /Number\(r\.priority \|\| 0\) >= 3/, "P2 must start at 3");
  assert.match(badges, /Multiple open reports or very fresh/, "the badge must explain itself on hover");
  // The formula the bands are read against. If this changes, the bands above
  // are wrong and this pin is what says so.
  assert.match(
    adminSource,
    /q\.target_open_count \* 2 \+ q\.recency_bonus/,
    "priority must stay 2x open-reports-on-target + recency bonus"
  );
  assert.match(adminSource, /THEN 3/, "a report under 24h old must earn the top recency bonus");
  assert.match(adminSource, /ORDER BY priority DESC/, "the queue must actually be sorted by priority, not just badged");
  // Sanity on the bands themselves: twice-reported + fresh = 2*2+3 = 7 → P1.
  assert.ok(2 * 2 + 3 >= 6, "a repeated fresh report must land in the P1 band");
  // A lone report older than a week = 2*1+0 = 2 → P3.
  assert.ok(2 * 1 + 0 < 3, "a lone old report must land in the P3 band");
});

check("the reach ping is telemetry: signed-in only, once per post and viewer, never user-facing", () => {
  const body = around(appSource, "const pingReach", 0, 1000);
  assert.match(body, /if \(!meRef\.current\) return/, "an anonymous view has no viewer identity to record");
  assert.match(body, /reachPingedRef\.current\.has\(`\$\{viewerId\}:\$\{id\}`\)/, "a post is pinged once per viewer per session");
  assert.match(body, /keepalive: true/, "the ping must survive the navigation it is fired during");
  assert.match(body, /} catch \{/, "a failed ping must never surface in the UI");
  assert.match(body, /slice\(0, 50\)/, "and it must stay bounded to one feed page");
});

check("discovery is members-only, hides while searching, and always gives a reason", () => {
  const block = around(appSource, "data-discover-suggestions", 400, 2800);
  assert.match(block, /!searchQuery/, "suggestions must not compete with results once a query is typed");
  assert.match(block, /data-discover-reason/, "the reason needs its own hook");
  assert.match(block, /\{p\.reason\}/, "every suggested person must show their reason");
  assert.match(block, /Topics near your likes/, "topic suggestions must say they are personal, not trending");
  assert.match(
    appSource,
    /if \(view === "discover" && me && !discoverLoaded\)/,
    "suggestions load only for a signed-in member who actually opened Search"
  );
  // The server side of the same promise: nobody is suggested without a
  // connection, and nobody is returned without words explaining it.
  assert.match(
    discoverSource,
    /WHERE q\.shared_follows \+ q\.tag_affinity > 0/,
    "only people with a real connection to the member are suggested"
  );
  assert.match(
    discoverSource,
    /`Posts about #\$\{tag\.tag\}, which you like`[\s\S]*`Followed by \$\{followers\} people`[\s\S]*"Active on Elsku"/,
    "every suggestion must leave the server with a reason"
  );
  assert.match(discoverSource, /Followed by \$\{mutuals/, "a graph suggestion must name the mutual connection");
});

check("ranking stays out of every timeline the reader navigated to on purpose", () => {
  // One definition, used twice: it keeps the affinity score off a scoped
  // timeline AND keeps that timeline out of the page-local re-rank below (which
  // carries the jitter). Splitting the condition is how a profile grid starts
  // reshuffling itself between visits.
  assert.match(
    feedSource,
    /const scopedTimeline = !!authorUsername \|\| !!communityId \|\| !!hashtag;/,
    "profile, Circle-id scoped and hashtag timelines must share one definition of 'scoped'"
  );
  assert.match(
    feedSource,
    /const ranked = tab === "foryou" && !!me && !scopedTimeline;/,
    "a scoped timeline must never be reordered by the visitor's affinity"
  );
  assert.match(
    feedSource,
    /const rankTab = !scopedTimeline && tab !== "bookmarks" && tab !== "trending";/,
    "a scoped timeline must also skip the page-local re-rank — its jitter would reshuffle a profile grid between visits"
  );
  assert.match(
    feedSource,
    /if \(cursor && !ranked\)/,
    "the chronological keyset must stay untouched for scoped timelines"
  );
  assert.match(
    feedSource,
    /ORDER BY q2\.score DESC, q2\.id DESC/,
    "the ranked feed must order by score with an id tie-break, or the walk repeats rows"
  );
  assert.match(
    feedSource,
    /CAST\(\(\? - p\.created_at\) \/ 3600000 AS INTEGER\)/,
    "velocity and decay must be hour-bucketed, or the score moves under a cursor mid-scroll"
  );
});

check("the feed never explains you to yourself", () => {
  // Own posts lead the why chain: ownership and repost attribution, before any
  // affinity claim that would name the reader to themselves.
  const why = around(feedSource, "why: ranked", 0, 1400);
  assert.match(
    why,
    /String\(row\.author_id \|\| ""\) === me\?\.id/,
    "the why chain must test for your own post before any affinity branch"
  );
  assert.match(why, /reposted your post/, "an own post resurfaced by a followee must say who reposted it");
  assert.match(why, /Reposted by @\$\{String\(row\.repost_by_username\)\}, whom you follow/,
    "a followee's repost of someone else's post must be named as the reason");
  // The repost citation is only honest while attribution is limited to
  // followees. Widen that filter and every "whom you follow" becomes a lie.
  assert.match(
    feedSource,
    /r\.user_id IN \(SELECT following_id FROM follows WHERE follower_id = \?\)/,
    "repost attribution must stay limited to people the viewer follows, or c_rep stops meaning endorsement"
  );
  assert.match(feedSource, /2\.0 \* q1\.c_rep/, "the endorsement weight the chip cites must exist in the score");
  // Your own actions on your own posts are not affinity.
  assert.match(
    feedSource,
    /CASE WHEN p\.author_id = \? THEN 0 ELSE/,
    "self-interaction must be zeroed before it can boost your own post"
  );
});

check("the likers line says You, and says it first", () => {
  const block = around(appSource, "const rawLikers = post.recent_likers", 200, 500);
  assert.match(block, /\["You"\]/, "your own like must render as You, not as your display name");
  assert.match(
    block,
    /rawLikers\.filter\(\(n\) => !\(me && n === me\.display_name\)\)/,
    "and your name must not also appear in third person further along the line"
  );
  // "You" is spread first, so a two-like post reads "You and X liked this post".
  const youFirst = block.indexOf('["You"]') < block.indexOf("rawLikers.filter");
  assert.ok(youFirst, "You must lead the likers line");
});

console.log(`\n${checks - failures}/${checks} intelligence-surface checks passed`);
if (failures > 0) process.exit(1);
console.log("\nINTELLIGENCE SURFACES VERIFIED");
