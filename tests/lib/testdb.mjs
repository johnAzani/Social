/**
 * Locates the database the dev/prod server is *actually* using, so test fixtures
 * are written where the app will read them.
 *
 * This is less obvious than it looks, and getting it wrong fails confusingly:
 * setting `KORA_DB_PATH` does NOT make the app use that file. `src/lib/db.ts`
 * asks for the Cloudflare binding first, and in this repo that always resolves —
 * `next dev` and `next start` both boot miniflare under `@opennextjs/cloudflare`,
 * so the D1 file is what the app reads even though `KORA_DB_PATH` is set.
 *
 * Resolution order therefore mirrors `getDb()`:
 *   1. the miniflare D1 file, if one exists  (app is bound to D1)
 *   2. `KORA_DB_PATH`, if set                (plain Node SQLite deployment)
 *   3. `./data/kora.db`                      (the local default)
 */
import { readdirSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const WRANGLER_D1_DIR = ".wrangler/state/v3/d1/miniflare-D1DatabaseObject";

function wranglerDbPath() {
  if (!existsSync(WRANGLER_D1_DIR)) return null;
  const file = readdirSync(WRANGLER_D1_DIR).find(
    (f) => f.endsWith(".sqlite") && f !== "metadata.sqlite"
  );
  return file ? `${WRANGLER_D1_DIR}/${file}` : null;
}

/** The SQLite file the running app is using. */
export function resolveDbPath() {
  // The app prefers the Cloudflare binding, so do the same. Checked before
  // KORA_DB_PATH on purpose — see the note above.
  const bound = wranglerDbPath();
  if (bound) return bound;

  const explicit = process.env.KORA_DB_PATH;
  if (explicit) {
    if (!existsSync(explicit)) {
      throw new Error(
        `KORA_DB_PATH is set to ${explicit} but that file does not exist yet. ` +
          `It is created on the first request the app serves.`
      );
    }
    return explicit;
  }

  const local = "./data/kora.db";
  if (existsSync(local)) return local;

  throw new Error(
    "No test database found. Start the server once (it initialises the schema on " +
      "its first request) or set KORA_DB_PATH."
  );
}

/**
 * Open the app's database for writing fixtures.
 *
 * Open immediately before use and close straight after: miniflare holds the file,
 * so a connection left open across a request can see a stale snapshot. Callers
 * should checkpoint the WAL before closing — `withDb` does it.
 */
export function openTestDb() {
  return new DatabaseSync(resolveDbPath());
}

/** Run `fn` with the database, checkpointing WAL and closing afterwards. */
export function withDb(fn) {
  const db = openTestDb();
  try {
    return fn(db);
  } finally {
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {
      // best effort — workerd may be holding the WAL
    }
    db.close();
  }
}
