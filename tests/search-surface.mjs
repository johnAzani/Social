// The Search screen's Topics pane shows topics — it never sends you away.
//
// This suite exists because Search with nothing typed answered the Topics tab
// with a REDIRECT CARD — "Trending Topics now live in the Trending tab on
// Home." plus a Go to Home button — while `/api/search` was already returning
// the trending tags for an empty query (route: `matchedTags.length > 0 ?
// matchedTags : trendingTags`). The screen had the data in hand and sent
// people away from it, on the one surface whose job is to surface it. The
// contract now:
//
//   * no redirect card anywhere in the shell — neither its copy nor its button;
//   * exactly ONE Topics pane, titled "Matching Topics" with a query and
//     "Trending Topics" without, rendering the chips the API returned;
//   * a chip still opens the hashtag-filtered feed (setActiveHashtag + home);
//   * the empty-query pane is backed by the route: no matches means the
//     trending tags, so the pane is never an empty promo slot.
//
// The pane lives behind client-side view state, so server markup never
// contains it; like the load-states suite, this one pins the source that
// produces it, plus the route source that feeds it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const appSource = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const searchRoute = await readFile(new URL("../src/app/api/search/route.ts", import.meta.url), "utf8");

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

check("the redirect card is gone: no 'now live on Home' copy, no Go to Home button", () => {
  assert.ok(!/Trending Topics now live/.test(appSource), "the old redirect copy is back in the shell");
  assert.ok(!/Go to Home/.test(appSource), "the old redirect button is back in the shell");
});

check("exactly one Topics pane, titled by whether there is a query", () => {
  assert.match(
    appSource,
    /\{searchQuery \? "Matching Topics" : "Trending Topics"\}/,
    "the pane must title itself from the query, trending when empty"
  );
  const panes = (appSource.match(/searchRes\.hashtags\.map\(\(h\) => \(/g) || []).length;
  assert.equal(panes, 1, `expected exactly one topics pane, found ${panes}`);
});

check("a topic chip still opens the hashtag-filtered feed", () => {
  assert.match(appSource, /setActiveHashtag\(h\.tag\)/, "chips no longer filter the feed by hashtag");
});

check("search is members-only: the route refuses anonymous queries above every branch", () => {
  // Reported from a phone: the signed-out Search screen showed a full people
  // directory, fresh posts and topic chips. Even an EMPTY query leaked all
  // three, so the gate sits above every branch — and the 401 is the real
  // enforcement; the client wall is only courtesy.
  assert.match(searchRoute, /const user = await getCurrentUser\(\);/, "the route must resolve the caller first");
  assert.match(searchRoute, /if \(!user\) \{/, "anonymous callers must be refused");
  assert.match(searchRoute, /status: 401/, "the refusal must be a 401");
  assert.ok(
    searchRoute.indexOf("status: 401") < searchRoute.indexOf("trendingTags"),
    "the gate must sit above the trending/directory branch, not beside it"
  );
});

check("signed-out visitors get a sign-in wall, not a search box", () => {
  assert.match(appSource, /data-search-gate/, "the signed-out search surface must be a gate");
  assert.match(appSource, /\{view === "discover" && !me && \(/, "the gate must render for signed-out visitors");
  assert.match(appSource, /\{view === "discover" && me && \(/, "the real search UI must require a signed-in member");
  assert.match(appSource, /href="\/api\/auth\/google"/, "the wall must offer the same sign-in the header does");
  assert.match(
    appSource,
    /if \(!me\) return;\n\s*try \{\n\s*const res = await fetch\(`\/api\/search\?q=/,
    "a signed-out tab must never fire search queries"
  );
});

check("the route backs the empty-query pane: no matches means the trending tags", () => {
  assert.match(
    searchRoute,
    /matchedTags\.length > 0 \? matchedTags : trendingTags/,
    "an empty or unmatched query must still answer with trending tags"
  );
});

console.log(`\n${checks - failures}/${checks} search-surface checks passed`);
if (failures > 0) process.exit(1);
