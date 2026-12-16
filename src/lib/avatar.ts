import type { DbClient } from "./db";

/**
 * Google hands sign-in a 96px profile picture (`...=s96-c`). Stored verbatim,
 * that is a 96-pixel avatar: soft anywhere it renders above ~48 CSS px on a
 * retina phone, and a postage stamp marooned in a black screen when somebody
 * taps it to view full size.
 *
 * Google's lh3 URLs take a size suffix, and asking for more than the source
 * holds returns the source — never an upscale — so requesting a large square
 * is safe and simply gets the best rendition that exists. Anything that is not
 * a Google photo URL is returned untouched: our own /api/media assets carry no
 * suffix to rewrite, and a rewrite rule that fires on the wrong host would
 * corrupt working URLs.
 */
export function hiResAvatar(url: string, size = 1024): string {
  const u = String(url || "").trim();
  if (!u.includes("lh3.googleusercontent.com")) return u;
  const base = u.split("=")[0];
  return `${base}=s${size}-c`;
}

/**
 * Upgrade stored Google avatar URLs past the 96px rendition, once, tracked in
 * `elsku_migrations` like every other one-off data migration.
 *
 * Lives here rather than inline in the boot path so it can be run against a
 * real database from a test: a migration that only executes at process start
 * cannot be proven by a suite that runs against an already-booted server, and
 * an unproven migration is a rumour. Returns how many rows changed.
 */
export async function migrateGoogleAvatars(db: DbClient): Promise<number> {
  await db.run(
    "CREATE TABLE IF NOT EXISTS elsku_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)"
  );
  const done = await db.get<{ id: string }>(
    "SELECT id FROM elsku_migrations WHERE id = '2026_12_google_avatar_hires'"
  );
  if (done) return 0;

  const rows = await db.all<{ id: string; avatar_url: string }>(
    "SELECT id, avatar_url FROM users WHERE avatar_url LIKE '%lh3.googleusercontent.com%'"
  );
  let upgraded = 0;
  for (const row of rows) {
    const next = hiResAvatar(row.avatar_url);
    if (next !== row.avatar_url) {
      await db.run("UPDATE users SET avatar_url = ? WHERE id = ?", next, row.id);
      upgraded += 1;
    }
  }
  if (upgraded > 0) {
    console.warn(
      `[elsku] avatar migration: upgraded ${upgraded} stored Google avatar URL(s) past the 96px rendition`
    );
  }
  await db.run(
    "INSERT INTO elsku_migrations (id, applied_at) VALUES ('2026_12_google_avatar_hires', ?)",
    Date.now()
  );
  return upgraded;
}
