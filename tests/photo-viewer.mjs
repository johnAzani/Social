// The full-screen photo viewer, and the 96px avatar behind it.
//
// Reported from a phone: tapping a profile photo opened a viewer showing a
// ~96px square marooned in a black screen. Two separate defects, one symptom:
//
//  1. Google sign-in stored `picture` verbatim, and Google serves that as a
//     96px square — so every Google avatar in the database has been 96px since
//     the day the account was created, softly upscaled by every surface that
//     draws it larger.
//  2. The viewer sized its <img> with `max-*` only. Max-width/max-height CAP a
//     image; they never scale one UP. A small source therefore rendered at its
//     intrinsic size: a stamp in a void.
//
// This suite pins all three layers: the URL normaliser as a unit (real import,
// no mocks), the stored-row migration end to end against a live server (the
// tracked migration row is deleted so it re-runs over the fixture), and the
// viewer's markup — an explicit phone-filling width on a bounded stage, which
// is the difference between "fills the screen" and "postage stamp".
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { hiResAvatar } = await import("../src/lib/avatar.ts");

const BASE = "http://127.0.0.1:3000";
const sfx = Date.now().toString().slice(-6);
const { openTestDb: open } = await import("./lib/testdb.mjs");

const appSource = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const callbackSource = await readFile(
  new URL("../src/app/api/auth/google/callback/route.ts", import.meta.url),
  "utf8"
);
const dbSource = await readFile(new URL("../src/lib/db.ts", import.meta.url), "utf8");
const avatarSource = await readFile(new URL("../src/lib/avatar.ts", import.meta.url), "utf8");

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

const api = async (p, o = {}, c = "") => {
  const h = { ...(o.headers || {}), ...(c ? { cookie: c } : {}) };
  const r = await fetch(`${BASE}${p}`, { ...o, headers: h });
  const t = await r.text();
  let d = {};
  try {
    d = JSON.parse(t);
  } catch {}
  return { status: r.status, data: d };
};

console.log("\n== the URL normaliser ==");
check("a Google 96px picture URL is asked for the large square", () => {
  assert.equal(
    hiResAvatar("https://lh3.googleusercontent.com/a/ACg8ocKx=s96-c"),
    "https://lh3.googleusercontent.com/a/ACg8ocKx=s1024-c"
  );
});
check("a Google URL with no suffix gets one, rather than staying size-less", () => {
  assert.equal(
    hiResAvatar("https://lh3.googleusercontent.com/a/ACg8ocKx"),
    "https://lh3.googleusercontent.com/a/ACg8ocKx=s1024-c"
  );
});
check("our own media URLs are untouched — a rewrite on the wrong host corrupts them", () => {
  assert.equal(hiResAvatar("/api/media/med_123"), "/api/media/med_123");
  assert.equal(hiResAvatar(""), "");
});
check("a non-Google external URL is untouched", () => {
  assert.equal(hiResAvatar("https://example.com/a=s5"), "https://example.com/a=s5");
});

console.log("\n== the viewer's markup ==");
check("the photo fills a phone: explicit width, not max-only sizing", () => {
  const i = appSource.indexOf("data-avatar-lightbox");
  assert.ok(i >= 0, "the lightbox lost its test hook");
  const box = appSource.slice(i, i + 1400);
  assert.match(
    box,
    /w-\[min\(92vw,30rem\)\]/,
    "the image must carry an explicit phone-filling width; max-* only caps and never scales up"
  );
  assert.match(box, /flex-1 min-h-0/, "the stage must bound the height so max-h-full can resolve");
  assert.match(box, /max-h-full object-contain/, "a tall image must letterbox inside the screen, not run under the caption");
});
check("the viewer closes from anywhere and names its subject", () => {
  const i = appSource.indexOf("data-avatar-lightbox");
  const box = appSource.slice(i, i + 1400);
  assert.match(box, /onClick=\{\(\) => setAvatarLightbox\(null\)\}/, "the backdrop must close on tap");
  assert.match(box, /truncate">\{avatarLightbox\.name\}<\/span>/, "the caption must truncate, not wrap over the photo");
  assert.match(box, /aria-label="Close photo"/, "the close control needs a name");
});
check("sign-in stores the large rendition, and stored rows are migrated once", () => {
  assert.match(
    callbackSource,
    /hiResAvatar\(profile\.picture \|\| ""\)/,
    "Google sign-in must normalise the picture URL before storing it"
  );
  // The migration body lives in lib/avatar so it can be run from a test; the
  // boot path must actually call it, and the tracked id + Google-only WHERE
  // must live with the body.
  assert.match(
    dbSource,
    /await migrateGoogleAvatars\(db\)/,
    "the boot path must run the avatar migration, or old accounts stay 96px forever"
  );
  assert.match(avatarSource, /2026_12_google_avatar_hires/, "the migration must be tracked, exactly once");
  assert.match(
    avatarSource,
    /WHERE avatar_url LIKE '%lh3\.googleusercontent\.com%'/,
    "the migration must only touch Google photo URLs"
  );
});

console.log("\n== stored rows, end to end ==");
{
  const db = open();
  const now = Date.now();
  const mk = (name, avatar) => {
    const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
    const salt = crypto.randomBytes(16).toString("hex");
    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, avatar_url, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(id, name, `${name}_${sfx}@kora.social`, `${salt}:${crypto.scryptSync("x", salt, 64).toString("hex")}`, name, "user", avatar, now, now);
    return id;
  };
  const googleUser = mk(`gavatar_${sfx}`, "https://lh3.googleusercontent.com/a/ACg8ocFixture=s96-c");
  const mediaUser = mk(`mavatar_${sfx}`, "/api/media/med_fixture");
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();

  // Run the REAL migration — the same function the boot path calls — against
  // the same sqlite file the server reads. A boot-only migration cannot be
  // proven from a suite that runs against an already-booted server, which is
  // exactly why the migration is a callable rather than an inline block.
  const { migrateGoogleAvatars } = await import("../src/lib/avatar.ts");
  const adapter = (sync) => ({
    get: async (sql, ...p) => sync.prepare(sql).get(...p) || undefined,
    all: async (sql, ...p) => sync.prepare(sql).all(...p),
    run: async (sql, ...p) => {
      const r = sync.prepare(sql).run(...p);
      return { changes: Number(r.changes ?? 0) };
    },
    exec: async (sql) => {
      sync.exec(sql);
    },
  });

  let upgraded = -1;
  let secondRun = -1;
  {
    const sync = open();
    // The server booted before these fixtures existed, so its boot run of the
    // migration already left the bookkeeping row. Clearing it puts the
    // database back in "never migrated" state, which is the state the real
    // migration has to handle on a legacy production database.
    sync.prepare("DELETE FROM elsku_migrations WHERE id = '2026_12_google_avatar_hires'").run();
    upgraded = await migrateGoogleAvatars(adapter(sync));
    secondRun = await migrateGoogleAvatars(adapter(sync));
    sync.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    sync.close();
  }
  check("the migration upgrades exactly the Google rows, once", () => {
    assert.equal(upgraded, 1, `expected one upgraded row, got ${upgraded}`);
    assert.equal(secondRun, 0, "the tracked migration must not run twice");
  });

  const g = await api(`/api/users/gavatar_${sfx}`);
  const m = await api(`/api/users/mavatar_${sfx}`);
  check("a stored 96px Google avatar is served at the large rendition", () => {
    assert.equal(g.status, 200);
    assert.equal(
      String(g.data.profile?.avatar_url ?? g.data.avatar_url ?? ""),
      "https://lh3.googleusercontent.com/a/ACg8ocFixture=s1024-c",
      `got ${g.data.profile?.avatar_url ?? g.data.avatar_url}`
    );
  });
  check("our own media avatar URLs pass through the migration untouched", () => {
    assert.equal(m.status, 200);
    assert.equal(String(m.data.profile?.avatar_url ?? m.data.avatar_url ?? ""), "/api/media/med_fixture");
  });

  const db2 = open();
  db2.prepare("DELETE FROM users WHERE id IN (?,?)").run(googleUser, mediaUser);
  db2.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db2.close();
}

console.log(`\n${checks - failures}/${checks} photo-viewer checks passed`);
if (failures > 0) process.exit(1);
console.log("\nPHOTO VIEWER VERIFIED");
