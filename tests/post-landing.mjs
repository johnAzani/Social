// Reported from a phone: "After successfully uploading the post it is supposed
// to take me to home page to see the successfully upload post."
//
// It didn't. On a successful publish the Create Post sheet emptied and STAYED
// OPEN over whatever view the person had posted from; the feed reloaded in the
// background, wherever that was. Nothing carried the eye to the post that had
// just been published — on a ranked For You feed a brand-new own post scores
// around 102 while a hot post can score near 120, so even a home feed reload
// could bury it below the fold.
//
// The contract pinned here:
//
//   1. Publishing CLOSES the sheet (one door out, same as cancel).
//   2. Publishing carries the person HOME — setView("home") — the view whose
//      whole job is showing posts.
//   3. The just-published post is what the eye lands on: the client fetches
//      its card (GET /api/posts/:id, the same shape the feed returns) and
//      hands it to loadFeed as a seed; loadFeed — the only writer of the feed
//      list — prepends it if the ranked page did not include it, then scrolls
//      to the top. Server ranking is untouched: the seed is a client-side
//      landing guarantee that expires with the next refresh.
//   4. The seed is scoped (a community post lands in its community feed, a
//      hashtag-scoped feed is never seeded), consumed once, and time-boxed so
//      a stranded seed can never pin an old post to somebody's top later.
//
// Run: npm run test:post-landing   (needs a server on :3000 for layer 1)

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { openTestDb } = await import("./lib/testdb.mjs");

const BASE = "http://127.0.0.1:3000";
const appSource = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");

let passed = 0;
let failed = 0;
const check = async (label, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${err.message.split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const db = () => openTestDb();

function makeUser(prefix) {
  const handle = db();
  try {
    const id = `usr_${prefix}_${Math.random().toString(36).slice(2, 8)}`;
    const username = `${prefix}_${Math.random().toString(36).slice(2, 6)}`;
    handle.exec(
      `INSERT INTO users (id, username, display_name, email, password_hash, role, created_at, updated_at)
       VALUES ('${id}', '${username}', '${prefix} Tester', '${username}@example.com', 'x', 'user', ${Date.now()}, ${Date.now()})`
    );
    const raw = `tok_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    const hash = createHash("sha256").update(raw).digest("hex");
    handle.exec(
      `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at)
       VALUES ('ses_${prefix}_${Math.random().toString(36).slice(2, 8)}', '${id}', '${hash}', ${Date.now()}, ${Date.now() + 86400000})`
    );
    return { id, username, cookie: `kora_session=${raw}` };
  } finally {
    handle.close();
  }
}

const api = async (path, opts = {}, cookie) => {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
};

// ── Layer 1: the two endpoints the landing stands on, against the live app ──
await check("publishing answers with an id the landing can fetch", async () => {
  const me = makeUser("lander");
  const created = await api("/api/posts", { method: "POST", body: JSON.stringify({ content: "Landing check #elsku" }) }, me.cookie);
  assert.equal(created.status, 201, `POST /api/posts said ${created.status}`);
  assert.ok(created.data?.id, "the publish response must carry the new post's id");

  const card = await api(`/api/posts/${encodeURIComponent(created.data.id)}`, {}, me.cookie);
  assert.equal(card.status, 200, "the published post must be fetchable as a feed-shaped card");
  assert.equal(card.data?.post?.author_username, me.username, "the card must carry its author");
  assert.match(String(card.data?.post?.content || ""), /Landing check/, "the card must carry the text that was published");
});

await check("a stranger cannot fetch the card of a private author's new post", async () => {
  const author = makeUser("shy");
  const stranger = makeUser("nosy");
  const h = db();
  try {
    h.exec(`UPDATE users SET is_private = 1 WHERE id = '${author.id}'`);
  } finally {
    h.close();
  }
  const created = await api("/api/posts", { method: "POST", body: JSON.stringify({ content: "private landing" }) }, author.cookie);
  assert.equal(created.status, 201);
  const peek = await api(`/api/posts/${encodeURIComponent(created.data.id)}`, {}, stranger.cookie);
  assert.equal(peek.status, 404, "a private author's post must 404 for strangers, or the landing card would leak");
});

await check("a community post still belongs to the global home feed", async () => {
  const me = makeUser("comml");
  const comId = `com_${Math.random().toString(36).slice(2, 8)}`;
  const h = db();
  try {
    h.exec(
      `INSERT INTO communities (id, slug, name, owner_id, created_at)
       VALUES ('${comId}', 'landing-${comId}', 'Landing Test', '${me.id}', ${Date.now()})`
    );
  } finally {
    h.close();
  }
  const created = await api(
    "/api/posts",
    { method: "POST", body: JSON.stringify({ content: "community landing check", community_id: comId }) },
    me.cookie
  );
  assert.equal(created.status, 201);
  // MEMBERSHIP, not rank.
  //
  // This check used to fetch page 1 at the default limit and assert the new post
  // was in it — which conflates two different claims. The one it means to make is
  // "the unscoped home feed does not filter community posts out". The one it
  // actually made is "this post outranks 25 others", and that second claim is
  // false by design: a brand-new post from a brand-new member has no follows, no
  // engagement and no hashtag affinity behind it, so the score puts it wherever
  // the score puts it. Measured against the local fixture DB (112 posts, all
  // inside the ranking's 30-day candidate window) it lands at position ~32-35 —
  // absent from a 25-post page, present in a 50-post one. It passed for as long
  // as it did only because the fixture DB was smaller than the page; every post
  // any suite ever created pushed it further down, and the ±15% score jitter
  // decided on the day whether page 1 reached it.
  //
  // So walk the app's own cursor. If community posts really were excluded from
  // the unscoped feed, no page would ever carry this post and the assertion
  // still fails — the walk removes the false alarms without weakening the pin.
  let found = false;
  let cursor = null;
  for (let page = 0; page < 8 && !found; page++) {
    const qs = new URLSearchParams({ tab: "foryou", limit: "50" });
    if (cursor) qs.set("cursor", cursor);
    const feed = await api(`/api/feed?${qs}`, {}, me.cookie);
    found = (feed.data?.posts || []).some((post) => post.id === created.data.id);
    cursor = feed.data?.cursor;
    if (!cursor || !feed.data?.has_more) break;
  }
  assert.ok(found, "the unscoped home feed must carry community posts, or landing there would hide them");
});

await check("the cursor walk is sensitive: a post the feed excludes never appears on any page", async () => {
  // The negative control for the check above. Walking every page instead of
  // asserting page 1 would be worthless if the walk found posts regardless of
  // whether the feed actually carries them — so exclude one on purpose, using a
  // real mechanism (the reader's own "see less like this" ledger, which the feed
  // filters with `p.id NOT IN (SELECT post_id FROM feed_feedback ...)`), and
  // prove the walk no longer reaches it.
  const me = makeUser("sens");
  const comId = `com_${Math.random().toString(36).slice(2, 8)}`;
  const h = db();
  try {
    h.exec(
      `INSERT INTO communities (id, slug, name, owner_id, created_at)
       VALUES ('${comId}', 'sens-${comId}', 'Sensitivity Test', '${me.id}', ${Date.now()})`
    );
  } finally {
    h.close();
  }
  const created = await api(
    "/api/posts",
    { method: "POST", body: JSON.stringify({ content: "sensitivity walk check", community_id: comId }) },
    me.cookie
  );
  assert.equal(created.status, 201);

  const walk = async () => {
    let cursor = null;
    for (let page = 0; page < 8; page++) {
      const qs = new URLSearchParams({ tab: "foryou", limit: "50" });
      if (cursor) qs.set("cursor", cursor);
      const feed = await api(`/api/feed?${qs}`, {}, me.cookie);
      if ((feed.data?.posts || []).some((post) => post.id === created.data.id)) return true;
      cursor = feed.data?.cursor;
      if (!cursor || !feed.data?.has_more) return false;
    }
    return false;
  };

  assert.ok(await walk(), "sanity: before the exclusion the walk must reach the post, or this control proves nothing");

  const marked = await api(
    "/api/feed/feedback",
    { method: "POST", body: JSON.stringify({ post_id: created.data.id }) },
    me.cookie
  );
  assert.equal(marked.status, 201);
  assert.equal(await walk(), false, "an excluded post must not turn up on ANY page — the walk has to be able to fail");

  // And undoing the mark brings it back: the same round trip the Settings
  // ledger offers, exercised from the feed side.
  await api(
    "/api/feed/feedback",
    { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ post_id: created.data.id }) },
    me.cookie
  );
  assert.ok(await walk(), "once the mark is undone the post is reachable again");
});

// ── Layer 2: the wiring the thumb actually meets ────────────────────────────
const sliceOf = (src, marker) => {
  const at = src.indexOf(marker);
  assert.ok(at !== -1, `marker not found: ${marker}`);
  const end = src.indexOf("\n  };", at);
  assert.ok(end !== -1, `no close for ${marker}`);
  return src.slice(at, end);
};

await check("a successful publish closes the sheet and carries the person home", () => {
  const submit = sliceOf(appSource, "const handleCreatePost");
  const success = submit.slice(submit.indexOf("showToast(savedKb"));
  assert.match(success, /closeComposer\(\)/, "the sheet must close on success — an emptied sheet over the old view is the report");
  assert.match(success, /setView\("home"\)/, "publishing must carry the person to the view whose job is showing posts");
});

await check("landing takes the person to the feed the post was published into", () => {
  // The international standard is context-preserving: Facebook and Discord
  // keep you in the group or channel you posted to, Reddit carries you to the
  // post itself, X keeps you in context with a View link. A post into a
  // community lands in that community's feed; a global post lands on the
  // global home. A hashtag scope survives only if the post carries that tag.
  const submit = sliceOf(appSource, "const handleCreatePost");
  const success = submit.slice(submit.indexOf("showToast(savedKb"));
  assert.match(success, /setActiveCommunityId\(postedCommunity\)/, "the landing must follow the post into its community, not away from it");
  assert.match(success, /tagStillTrue/, "a hashtag scope that the post does not carry would filter the post out of its own landing");
  assert.ok(!/setActiveCommunityId\(null\)/.test(success), "blanking the scope would strand a community post outside its own landing");
});

await check("a community post is the FIRST row of its community feed", async () => {
  const me = makeUser("toprow");
  const comId = `com_${Math.random().toString(36).slice(2, 8)}`;
  const h = db();
  try {
    h.exec(
      `INSERT INTO communities (id, slug, name, owner_id, created_at)
       VALUES ('${comId}', 'toprow-${comId}', 'Top Row', '${me.id}', ${Date.now()})`
    );
  } finally {
    h.close();
  }
  const created = await api(
    "/api/posts",
    { method: "POST", body: JSON.stringify({ content: "first row check", community_id: comId }) },
    me.cookie
  );
  assert.equal(created.status, 201);
  const feed = await api(`/api/feed?tab=foryou&communityId=${comId}`, {}, me.cookie);
  const ids = (feed.data?.posts || []).map((post) => post.id);
  assert.equal(ids[0], created.data.id, "a scoped community feed is chronological: the new post must be its first row");
});

await check("the published post is fetched as a card and seeded into the feed", () => {
  const submit = sliceOf(appSource, "const handleCreatePost");
  assert.match(submit, /landOnPublishedPost\(/, "the publish must hand the landing a seed");
  const lander = sliceOf(appSource, "const landOnPublishedPost");
  assert.match(lander, /\/api\/posts\//, "the landing must fetch the published card in the feed's own shape");
  assert.match(lander, /publishedSeedRef\.current =/, "the fetched card becomes the seed");
});

await check("loadFeed is the only writer, and it lands the seed at the top", () => {
  const loader = sliceOf(appSource, "const loadFeed = useCallback");
  assert.match(loader, /publishedSeedRef/, "loadFeed must consume the seed — two writers of the feed list would race");
  assert.match(
    loader,
    /\[seed, \.\.\.(?:fresh|page)(?:\.filter\(\(p\) => p\.id !== seed\.id\))?\]/,
    "the seed goes ABOVE the ranked page, not into it"
  );
  assert.match(loader, /scrollTo/, "landing on a post below the fold is not landing on it");
});

await check("the seed respects scope, expires, and is consumed once", () => {
  const loader = sliceOf(appSource, "const loadFeed = useCallback");
  assert.match(loader, /activeHashtag/, "a hashtag-scoped feed must never be seeded");
  assert.match(
    loader,
    /!activeCommunityId \|\| seedCommunity === activeCommunityId/,
    "once landed, the scope is global: the guard must let a community post seed the unscoped feed"
  );
  const seed = appSource.slice(appSource.indexOf("publishedSeedRef = useRef"), appSource.indexOf("publishedSeedRef = useRef") + 900);
  assert.match(seed, /ttl|expires|born|at:|ts:/i, "a stranded seed must expire, not pin an old post later");
  const consumers = (loader.match(/publishedSeedRef\.current = null/g) || []).length;
  assert.ok(consumers >= 1, "the seed must be consumed, never replayed on every refresh");
});

console.log(`\n${passed}/${passed + failed} post-landing checks passed`);
process.exit(failed ? 1 : 0);
