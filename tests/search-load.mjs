// The Search screen opens with an empty query and every pane below the input
// reads searchRes — so SOMETHING has to fill it once a member is actually
// signed in.
//
// This suite exists because the screen used to sit at Posts (0) / People (0) /
// Topics (0) with the "No topics yet" apology while /api/search was answering
// the empty query with 5 people, 4 posts and 9 tags. The only loader was a
// mount-effect call to loadSearch, and loadSearch refuses to run without `me`
// — which is always null at mount, so the call was a permanent no-op that made
// the code look loaded. The suggestions pane above the tabs filled in through
// its own effect, which is why the phone showed real suggestions over dead
// counts: two sources, one walk. See docs/DEVICE-KNOWLEDGE.md §41.
//
// The contract pinned here:
//   * an entry effect fills searchRes when a member opens Search (and re-arms
//     on leave so counts don't go stale between visits);
//   * the mount effect does not pretend to load search;
//   * the tab counts and the result panes read the SAME searchRes the effect
//     fills — never the suggestions state, which is a different source;
//   * the route's empty-query branch serves users, posts and hashtags, so the
//     client's one request is enough.
//
// Every check is source-pinned (the pane lives behind client view state, so
// server markup never contains it) and mutation-proved: neutering the effect,
// pointing a count at discoverPeople, or emptying the route's users each fail
// the check that names them.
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

check("opening Search as a member fires loadSearch for the current query", () => {
  // The whole effect, not a fragment: the re-arm on leave, the signed-in
  // gate, the fire, and the deps that let it run at all.
  assert.match(
    appSource,
    /const searchBootedRef = useRef\(false\);\s*useEffect\(\(\) => \{\s*if \(view !== "discover"\) \{\s*searchBootedRef\.current = false;\s*return;\s*\}\s*if \(me && !searchBootedRef\.current\) \{\s*searchBootedRef\.current = true;\s*void loadSearch\(searchQuery\);\s*\}\s*\}, \[view, me, loadSearch, searchQuery\]\);/,
    "the per-entry effect that fills searchRes is missing or altered"
  );
});

check("the mount effect does not pretend to load search", () => {
  // The old loader sat here: `void loadMe(); void loadStories(); void loadSearch("");`.
  // It could never fetch (me is null at mount) yet made every reader believe
  // the screen was loaded. The X-clear button still calls loadSearch("") —
  // that one is live and stays.
  const mountStart = appSource.indexOf("void loadMe();");
  assert.ok(mountStart > -1, "mount effect not found");
  const mountEnd = appSource.indexOf('if (typeof window !== "undefined")', mountStart);
  assert.ok(mountEnd > mountStart, "mount effect boundary not found");
  const mountBlock = appSource.slice(mountStart, mountEnd);
  assert.ok(
    !mountBlock.includes("void loadSearch("),
    "the mount effect calls loadSearch again — a no-op at mount that hides the real loader"
  );
  assert.match(
    appSource,
    /\/\/ Search is NOT loaded here/,
    "the mount effect must say why search is not loaded there, or the next reader will 'restore' it"
  );
});

check("the tab counts read the searchRes the effect fills", () => {
  for (const [tab, field] of [["Posts", "posts"], ["People", "users"], ["Topics", "hashtags"]]) {
    const needle = "label: `" + tab + " (${searchRes." + field + ".length})`";
    assert.ok(
      appSource.includes(needle),
      `${tab} count no longer reads searchRes.${field} — a count that reads a different source than the rows below it`
    );
  }
});

check("the result panes read the same searchRes, not the suggestions state", () => {
  assert.match(
    appSource,
    /\(searchTab === "all" \|\| searchTab === "people"\) && searchRes\.users\.length > 0/,
    "the People pane must be gated on searchRes.users (the effect's source)"
  );
  assert.match(
    appSource,
    /\(searchTab === "all" \|\| searchTab === "posts"\) && searchRes\.posts\.length > 0/,
    "the Posts pane must be gated on searchRes.posts (the effect's source)"
  );
  assert.match(
    appSource,
    /searchRes\.hashtags\.length === 0 \?/,
    "the Topics pane must count searchRes.hashtags (the effect's source)"
  );
});

check("the route's empty-query branch serves all three panes in one request", () => {
  const emptyStart = searchRoute.indexOf("if (!cleanQ) {");
  assert.ok(emptyStart > -1, "empty-query branch not found");
  const emptyBranch = searchRoute.slice(emptyStart, searchRoute.indexOf("return NextResponse.json({", emptyStart) + 200);
  assert.match(emptyBranch, /users: suggestedUsers/, "empty query must serve users");
  assert.match(emptyBranch, /posts: recentPosts/, "empty query must serve posts");
  assert.match(emptyBranch, /hashtags: trendingTags/, "empty query must serve hashtags");
});

console.log(`\n${checks - failures}/${checks} search-load checks passed`);
if (failures > 0) process.exit(1);
