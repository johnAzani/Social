/**
 * Locates the database the dev server is actually using, so test fixtures are
 * written where the app will read them.
 *
 * There are two legitimate backends:
 *   - `KORA_DB_PATH` / `./data/kora.db` — the plain Node SQLite client, used by
 *     any run without a Cloudflare binding (this is what CI uses).
 *   - `.wrangler/state/v3/d1/...` — miniflare's D1 file, used by `npm run dev`
 *     in this repo, which boots workerd.
 *
 * Hard-coding the second one is why the suites could only ever run on one
 * machine shape. Both now resolve through here.
 */
import { readdirSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const WRANGLER_D1_DIR = ".wrangler/state/v3/d1/miniflare-D1DatabaseObject";

/** The SQLite file the running app is using. */
export function resolveDbPath() {
  const explicit = process.env.KORA_DB_PATH;
  if (explicit) {
    if (!existsSync(explicit)) {
      throw new Error(`KORA_DB_PATH is set to ${explicit} but that file does not exist yet`);
    }
    return explicit;
  }

  // A local file created by the Node SQLite client (creates the dir on first use).
  const local = "./data/kora.db";
  if (existsSync(local)) {
    // Prefer the wrangler D1 file when it exists too: if someone ran `npm run dev`
    // with the Cloudflare binding, that is the one the app is reading.
    if (!existsSync(WRANGLER_D1_DIR)) return local;
  }

  if (existsSync(WRANGLER_D1_DIR)) {
    const file = readdirSync(WRANGLER_D1_DIR).find(
      (f) => f.endsWith(".sqlite") && f !== "metadata.sqlite"
    );
    if (file) return `${WRANGLER_D1_DIR}/${file}`;
  }

  if (existsSync(local)) return local;

  throw new Error(
    "No test database found. Start the dev server once (it initialises the schema) " +
      "or set KORA_DB_PATH."
  );
}

/**
 * Open the app's database for writing fixtures.
 *
 * Open immediately before use and close straight after: miniflare holds the file,
 * so a connection left open across a request can see a stale snapshot. Callers
 * should run `PRAGMA wal_checkpoint(TRUNCATE)` before closing — `withDb` does it.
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
