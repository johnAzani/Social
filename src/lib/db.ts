import { ringPush } from "@/lib/serverRing";
import crypto from "node:crypto";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { migrateGoogleAvatars } from "./avatar";

export type SqlParam = string | number | null;

export interface DbClient {
  get<T = Record<string, unknown>>(sql: string, ...params: SqlParam[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, ...params: SqlParam[]): Promise<T[]>;
  run(sql: string, ...params: SqlParam[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
  /**
   * Run statements atomically: all of them land, or none do.
   *
   * D1 has no interactive transactions, so this is the only way to make money
   * move as one unit on the Workers runtime (it maps to D1's batch). Local SQLite
   * gets an explicit BEGIN/COMMIT around the same statements.
   *
   * Values are positional params for `sql`; an entry without params is plain SQL.
   * One `changes` count comes back per statement, in order, so a caller can tell
   * whether a guarded UPDATE actually claimed the row it was aiming at.
   */
  batch(statements: Array<{ sql: string; params?: SqlParam[] }>): Promise<{ changes: number }[]>;
}

interface D1PreparedStatement {
  bind(...values: SqlParam[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { changes?: number } } | unknown>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  exec(query: string): Promise<unknown>;
  batch(statements: D1PreparedStatement[]): Promise<unknown>;
}

export interface R2ObjectBody {
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
}

export interface R2Bucket {
  put(key: string, value: ArrayBuffer | Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
}

export function newId(prefix = ""): string {
  const raw = crypto.randomBytes(10).toString("hex");
  return prefix ? `${prefix}_${raw}` : raw;
}

/**
 * Normalizes phone numbers to E.164-like format.
 * Supports Nigerian local numbers (e.g. 08012345678 -> +2348012345678)
 * and international numbers (+...). Returns "" if invalid.
 */
export function normalizePhone(input: string): string {
  const cleaned = input.replace(/[\s\-().]/g, "");
  if (!cleaned) return "";
  if (/^0[789][01]\d{8}$/.test(cleaned)) {
    return `+234${cleaned.slice(1)}`;
  }
  if (/^\+?\d{7,15}$/.test(cleaned)) {
    return cleaned.startsWith("+") ? cleaned : `+${cleaned}`;
  }
  return "";
}

export function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPasswordSync(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, key] = parts;
  const keyBuf = Buffer.from(key, "hex");
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export async function getCloudflareBindings(): Promise<{ DB?: D1Database; MEDIA_BUCKET?: R2Bucket }> {
  try {
    const ctx = await getCloudflareContext({ async: true });
    return (ctx?.env || {}) as { DB?: D1Database; MEDIA_BUCKET?: R2Bucket };
  } catch {
    return {};
  }
}

let initializedD1 = false;
let localDbClient: DbClient | null = null;
/**
 * Single-flight slots for schema init (§38). The stamped 500-clusters — every
 * route refusing in one six-second burst, minutes after a deploy or a wake,
 * the server mute because logError writes through this same file — are the
 * shape of a wake burst: a dozen routes call getDb() at once, each sees
 * `initializedD1` still false (it flips only AFTER a dozens-of-hops init
 * chain), and each starts its OWN stream of DDL against the same database.
 * N concurrent ALTER streams is lock contention wearing a route handler.
 * One flight, N-1 waiters, one stream.
 */
let d1InitFlight: Promise<void> | null = null;
let localFlight: Promise<DbClient> | null = null;
let initRuns = 0;
let flightsCollapsed = 0;
let lastInitMs = 0;

/** How many init streams actually ran, and how many concurrent callers rode
 *  someone else's. The door carries it, so a burst that ever doubles again
 *  names itself in the diary (§38). */
export function dbInitStats(): { initRuns: number; flightsCollapsed: number; lastInitMs: number } {
  return { initRuns, flightsCollapsed, lastInitMs };
}

/** Test seam: forgets clients and flights so a suite can re-run the first
 *  call. Production never calls this; the name says so. */
export function resetDbClientForTest(): void {
  localDbClient = null;
  initializedD1 = false;
  d1InitFlight = null;
  localFlight = null;
}

function wrapD1(d1: D1Database): DbClient {
  return {
    async get<T>(sql: string, ...params: SqlParam[]): Promise<T | undefined> {
      const row = await d1.prepare(sql).bind(...params).first<T>();
      return row ?? undefined;
    },
    async all<T>(sql: string, ...params: SqlParam[]): Promise<T[]> {
      const res = await d1.prepare(sql).bind(...params).all<T>();
      return res.results || [];
    },
    async run(sql: string, ...params: SqlParam[]): Promise<{ changes: number }> {
      const res: unknown = await d1.prepare(sql).bind(...params).run();
      const meta = (res as { meta?: { changes?: number } } | null | undefined)?.meta;
      return { changes: Number(meta?.changes ?? 0) };
    },
    async exec(sql: string): Promise<void> {
      await d1.exec(sql);
    },
    async batch(statements) {
      // D1's batch is itself a transaction: if one statement fails, the rest are
      // rolled back. That is exactly the guarantee callers need here.
      const prepared = statements.map((s) =>
        s.params && s.params.length > 0 ? d1.prepare(s.sql).bind(...s.params) : d1.prepare(s.sql)
      );
      const results = (await d1.batch(prepared)) as Array<{ meta?: { changes?: number } } | null>;
      return (results || []).map((r) => ({ changes: Number(r?.meta?.changes ?? 0) }));
    },
  };
}

async function getLocalSqliteClient(): Promise<DbClient> {
  if (localDbClient) return localDbClient;
  if (localFlight) {
    flightsCollapsed += 1;
    return localFlight;
  }
  const started = Date.now();
  localFlight = (async () => {
    try {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");

  const dbPath = process.env.KORA_DB_PATH || path.join(process.cwd(), "data", "kora.db");
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("PRAGMA journal_mode = WAL;");
  rawDb.exec("PRAGMA foreign_keys = ON;");

  const client: DbClient = {
    async get<T>(sql: string, ...params: SqlParam[]): Promise<T | undefined> {
      return rawDb.prepare(sql).get(...params) as T | undefined;
    },
    async all<T>(sql: string, ...params: SqlParam[]): Promise<T[]> {
      return rawDb.prepare(sql).all(...params) as T[];
    },
    async run(sql: string, ...params: SqlParam[]): Promise<{ changes: number }> {
      const info = rawDb.prepare(sql).run(...params) as { changes?: number | bigint };
      return { changes: Number(info?.changes ?? 0) };
    },
    async exec(sql: string): Promise<void> {
      rawDb.exec(sql);
    },
    async batch(statements) {
      rawDb.exec("BEGIN");
      try {
        const changes: number[] = [];
        for (const s of statements) {
          const stmt = rawDb.prepare(s.sql);
          const info =
            s.params && s.params.length > 0
              ? stmt.run(...s.params)
              : stmt.run();
          changes.push(Number((info as { changes?: number | bigint })?.changes ?? 0));
        }
        rawDb.exec("COMMIT");
        return changes.map((n) => ({ changes: n }));
      } catch (err) {
        rawDb.exec("ROLLBACK");
        throw err;
      }
    },
  };

      await initSchema(client);
      await seedIfEmpty(client);
      initRuns += 1;
      lastInitMs = Date.now() - started;
      localDbClient = client;
      return client;
    } catch (err) {
      // ANY failure inside the flight — the schema chain OR opening the file
      // itself — must clear the slot: a cached rejection would poison every
      // later caller, which is the very incident this flight exists to end.
      ringPush("db-init-failed", String((err as Error)?.message || err));
      localFlight = null;
      throw err;
    }
  })();
  return localFlight;
}

export async function getDb(): Promise<DbClient> {
  const { DB } = await getCloudflareBindings();
  if (DB) {
    const client = wrapD1(DB);
    if (!initializedD1) {
      if (d1InitFlight) {
        flightsCollapsed += 1;
      } else {
        const started = Date.now();
        d1InitFlight = (async () => {
          try {
            await initSchema(client);
            await seedIfEmpty(client);
          } catch (err) {
            // A failed flight must not poison the slot: the next caller gets
            // a fresh attempt, not a cached refusal. The ring keeps the
            // sentence the database log would have lost (§38).
            ringPush("db-init-failed", String((err as Error)?.message || err));
            d1InitFlight = null;
            throw err;
          }
          initRuns += 1;
          lastInitMs = Date.now() - started;
          initializedD1 = true;
        })();
      }
      await d1InitFlight;
    }
    return client;
  }
  return getLocalSqliteClient();
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    bio TEXT DEFAULT '',
    location TEXT DEFAULT '',
    website TEXT DEFAULT '',
    avatar_url TEXT DEFAULT '',
    cover_url TEXT DEFAULT '',
    role TEXT NOT NULL DEFAULT 'user',
    is_verified INTEGER NOT NULL DEFAULT 0,
    -- Paid "Elsku Pro" badge expiry (ms). 0 = never bought. Independent of
    -- is_verified, which only staff can grant for real identity checks.
    pro_until INTEGER NOT NULL DEFAULT 0,
    -- Which version of terms+privacy this account accepted, and when. Empty = never.
    policy_accepted_version TEXT NOT NULL DEFAULT '',
    policy_accepted_at INTEGER NOT NULL DEFAULT 0,
    is_private INTEGER NOT NULL DEFAULT 0,
    is_suspended INTEGER NOT NULL DEFAULT 0,
    data_saver INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    user_agent TEXT DEFAULT '',
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS follows (
    follower_id TEXT NOT NULL,
    following_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (follower_id, following_id),
    FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS blocked_users (
    blocker_id TEXT NOT NULL,
    blocked_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id),
    FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS muted_users (
    muter_id TEXT NOT NULL,
    muted_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (muter_id, muted_id),
    FOREIGN KEY (muter_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (muted_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS communities (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    category TEXT DEFAULT 'General',
    avatar_url TEXT DEFAULT '',
    cover_url TEXT DEFAULT '',
    rules TEXT DEFAULT '',
    owner_id TEXT NOT NULL,
    is_private INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS community_members (
    community_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (community_id, user_id),
    FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL,
    community_id TEXT,
    content TEXT NOT NULL DEFAULT '',
    post_type TEXT NOT NULL DEFAULT 'text',
    media_url TEXT DEFAULT '',
    media_mime TEXT DEFAULT '',
    media_alt TEXT DEFAULT '',
    quoted_post_id TEXT,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    comments_disabled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE SET NULL
  )`,
  `CREATE TABLE IF NOT EXISTS hashtags (
    id TEXT PRIMARY KEY,
    tag TEXT NOT NULL UNIQUE COLLATE NOCASE,
    post_count INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS post_hashtags (
    post_id TEXT NOT NULL,
    hashtag_id TEXT NOT NULL,
    PRIMARY KEY (post_id, hashtag_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (hashtag_id) REFERENCES hashtags(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS likes (
    user_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, post_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS reposts (
    user_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, post_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS bookmarks (
    user_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, post_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    parent_id TEXT,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS polls (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL UNIQUE,
    question TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS poll_options (
    id TEXT PRIMARY KEY,
    poll_id TEXT NOT NULL,
    label TEXT NOT NULL,
    position INTEGER NOT NULL,
    FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS poll_votes (
    poll_id TEXT NOT NULL,
    option_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (poll_id, user_id),
    FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE,
    FOREIGN KEY (option_id) REFERENCES poll_options(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL,
    content TEXT DEFAULT '',
    media_url TEXT DEFAULT '',
    media_mime TEXT DEFAULT '',
    bg_color TEXT DEFAULT '#6366f1',
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS story_views (
    story_id TEXT NOT NULL,
    viewer_id TEXT NOT NULL,
    viewed_at INTEGER NOT NULL,
    PRIMARY KEY (story_id, viewer_id),
    FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
    FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  // Who may see a status marked `audience = 'close'`: the author's own list,
  // WhatsApp Close-Friends style. Membership is per owner (user_id), so two
  // people's lists never touch; the reader must still follow the author —
  // the list narrows the feed, it never widens it.
  `CREATE TABLE IF NOT EXISTS close_friends (
    user_id TEXT NOT NULL,
    friend_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, friend_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (friend_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS conversation_members (
    conversation_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    last_read_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (conversation_id, user_id),
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    media_url TEXT DEFAULT '',
    media_mime TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  // Carousel slides, in the author's order. posts.media_url keeps the FIRST
  // slide so every reader that predates carousels (moderation, the cascade,
  // the share page, old clients) keeps working untouched: a legacy post is a
  // one-slide carousel, never a special case.
  `CREATE TABLE IF NOT EXISTS post_media (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    media_url TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT '',
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    bg_color TEXT NOT NULL DEFAULT '',
    lqip TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  )`,
  "CREATE INDEX IF NOT EXISTS idx_post_media_post ON post_media(post_id, position)",
  `CREATE TABLE IF NOT EXISTS typing_state (
    conversation_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    -- 'text' while the composer holds words, 'recording' while the mic is held.
    mode TEXT NOT NULL DEFAULT 'text',
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (conversation_id, user_id),
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    actor_id TEXT,
    type TEXT NOT NULL,
    entity_id TEXT DEFAULT '',
    message TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    uploader_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_path TEXT NOT NULL,
    -- Declared upload surface (post/story/avatar/cover/chat/voice/store/ad).
    -- 'store' assets are paid deliverables and are never publicly readable, and
    -- neither are 'chat' ones; every other surface, including 'ad', is public —
    -- which is what makes an uploaded creative loadable by the people shown it.
    purpose TEXT NOT NULL DEFAULT '',
    -- SHA-256 of the bytes, computed once at upload. Used as a strong ETag, which
    -- is what makes gated media revalidatable instead of re-downloaded.
    content_hash TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (uploader_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    reporter_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS error_events (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    message TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT '',
    path TEXT NOT NULL DEFAULT '',
    user_id TEXT NOT NULL DEFAULT '',
    -- How many identical events were collapsed into this row.
    hits INTEGER NOT NULL DEFAULT 1,
    -- Fingerprint (hash of source+message+path) so identical errors group even
    -- when a stack head or number inside the message differs.
    fingerprint TEXT NOT NULL DEFAULT '',
    -- Open until somebody marks it resolved; a resolved error that happens
    -- again is reopened by the logger.
    status TEXT NOT NULL DEFAULT 'open',
    last_seen_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS idx_error_events_created ON error_events(created_at DESC)",
  `CREATE TABLE IF NOT EXISTS analytics_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    event TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS idx_analytics_event ON analytics_events(event, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_analytics_user ON analytics_events(user_id, event)",
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    window_start INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start)",
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT,
    action TEXT NOT NULL,
    target_type TEXT DEFAULT '',
    target_id TEXT DEFAULT '',
    details TEXT DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS backup_records (
    id TEXT PRIMARY KEY,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    telegram_message_id TEXT DEFAULT '',
    summary TEXT DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS group_games (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    created_by TEXT NOT NULL,
    title TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'live',
    questions TEXT NOT NULL DEFAULT '[]',
    start_time INTEGER NOT NULL,
    per_question_seconds INTEGER NOT NULL DEFAULT 15,
    duration_seconds INTEGER NOT NULL DEFAULT 600,
    reminder_minutes INTEGER NOT NULL DEFAULT 10,
    status TEXT NOT NULL DEFAULT 'scheduled',
    reminded_at INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL DEFAULT 0,
    ended_at INTEGER NOT NULL DEFAULT 0,
    winner_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS group_game_players (
    game_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    score INTEGER NOT NULL DEFAULT 0,
    answers TEXT NOT NULL DEFAULT '{}',
    finished_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (game_id, user_id),
    FOREIGN KEY (game_id) REFERENCES group_games(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_group_games_conv ON group_games(conversation_id, start_time DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_group_game_players_game ON group_game_players(game_id, score DESC)`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT '',
    updated_by TEXT DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS push_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    platform TEXT NOT NULL DEFAULT 'android',
    created_at INTEGER NOT NULL
  )`,
  // Browser Web Push subscriptions. This table used to be created lazily, inside
  // /api/push/subscribe, which meant it did not EXIST until somebody subscribed
  // — and every other reader of it was one fresh database away from "no such
  // table": `sendWebPush` swallowed the error and silently delivered nothing,
  // `getPushSelfDiagnostics` had nothing to diagnose, and the re-engagement
  // candidate query (which asks "can this person even be reached?") would have
  // failed outright on a new deploy. A table any two modules read belongs in the
  // schema, not in whichever route happened to write it first.
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id)",
  `CREATE INDEX IF NOT EXISTS idx_posts_author ON posts(author_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_posts_community ON posts(community_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_stories_expires ON stories(expires_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash)`,
  // ── Hot-path indexes added by the 2026-12 performance pass ────────────────
  // Every one of these backs a query that runs on a poll or a feed page, and
  // every one was a full-table scan because the table's PRIMARY KEY is keyed
  // on the OTHER side of the lookup:
  //   likes / reposts   PK (user_id, post_id) — but the feed counts them per
  //                     post (`COUNT(*) WHERE post_id = p.id`, one correlated
  //                     subquery per row of every page);
  //   follows           PK (follower_id, following_id) — but a profile counts
  //                     followers by following_id;
  //   conversation_members / community_members  PK (x_id, user_id) — but "the
  //                     conversations I am in" joins on user_id alone, on
  //                     every 4s list poll;
  //   post_hashtags     PK (post_id, hashtag_id) — but tag feeds and search
  //                     match by hashtag_id;
  //   push_tokens       — push fanout selects tokens by user_id.
  // The second column on likes/reposts/follows/members makes the index
  // COVERING for the paired "did I?" probe, so those never touch the table.
  "CREATE INDEX IF NOT EXISTS idx_likes_post ON likes(post_id, user_id)",
  "CREATE INDEX IF NOT EXISTS idx_reposts_post ON reposts(post_id, user_id)",
  "CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id, follower_id)",
  // blocked_users PK is (blocker_id, blocked_id) — but discover also probes
  // the reverse direction ("who blocked them": blocker_id WHERE blocked_id = ?)
  // twice per request, which was a full scan of the table.
  "CREATE INDEX IF NOT EXISTS idx_blocked_blocked ON blocked_users(blocked_id, blocker_id)",
  "CREATE INDEX IF NOT EXISTS idx_conv_members_user ON conversation_members(user_id, conversation_id)",
  "CREATE INDEX IF NOT EXISTS idx_community_members_user ON community_members(user_id, community_id)",
  "CREATE INDEX IF NOT EXISTS idx_post_hashtags_tag ON post_hashtags(hashtag_id, post_id)",
  "CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id)",
  `CREATE TABLE IF NOT EXISTS ad_campaigns (
    id TEXT PRIMARY KEY,
    advertiser_name TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT '',
    format TEXT NOT NULL, -- 'video_preroll' | 'audio_preroll' | 'image_banner' | 'sponsored_poll'
    status TEXT NOT NULL DEFAULT 'draft', -- 'draft' | 'active' | 'paused' | 'ended'
    creative_type TEXT NOT NULL DEFAULT 'image', -- 'image' | 'video' | 'audio'
    creative_url TEXT NOT NULL DEFAULT '',
    headline TEXT NOT NULL DEFAULT '',
    brand_logo_url TEXT NOT NULL DEFAULT '',
    cta_text TEXT NOT NULL DEFAULT 'Visit',
    cta_url TEXT NOT NULL DEFAULT '',
    budget_cents INTEGER NOT NULL DEFAULT 0,
    spent_cents INTEGER NOT NULL DEFAULT 0,
    cpv_cents INTEGER NOT NULL DEFAULT 2, -- naira charged per monetized view
    creator_share_pct INTEGER NOT NULL DEFAULT 50,
    post_id TEXT,
    starts_at INTEGER NOT NULL DEFAULT 0,
    ends_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ad_impressions (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL,
    user_id TEXT,
    post_id TEXT,
    format TEXT NOT NULL,
    cost_cents INTEGER NOT NULL DEFAULT 0,
    creator_share_cents INTEGER NOT NULL DEFAULT 0,
    viewer_key TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS idx_ad_imp_campaign ON ad_impressions(campaign_id, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_ad_imp_recent ON ad_impressions(campaign_id, post_id, viewer_key, created_at DESC)",
  `CREATE TABLE IF NOT EXISTS ad_clicks (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL,
    user_id TEXT,
    post_id TEXT,
    created_at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS idx_ad_clicks_campaign ON ad_clicks(campaign_id, created_at DESC)",
  // ── Elsku Store: creator storefronts selling digital products (auto-delivered) ──
  `CREATE TABLE IF NOT EXISTS stores (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    handle TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS store_products (
    id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    seller_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
    delivery_type TEXT NOT NULL DEFAULT 'file' CHECK (delivery_type IN ('file', 'link')),
    file_media_id TEXT REFERENCES media_assets(id),
    delivery_link TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS idx_store_products_store ON store_products(store_id, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_store_products_active ON store_products(active, created_at DESC)",
  `CREATE TABLE IF NOT EXISTS store_orders (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES store_products(id),
    store_id TEXT NOT NULL REFERENCES stores(id),
    buyer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    seller_id TEXT NOT NULL REFERENCES users(id),
    amount_cents INTEGER NOT NULL,
    platform_fee_cents INTEGER NOT NULL DEFAULT 0,
    seller_earning_cents INTEGER NOT NULL DEFAULT 0,
    transaction_id TEXT,
    -- Vestigial, and deliberately unread. These three described an escrow that
    -- never existed: escrow_cents was written as 0 on every order and nothing ever
    -- released it. Kept only because dropping a column means rebuilding the table;
    -- no code reads them. The seller is paid on purchase and a dispute refunds the
    -- buyer from live balances (see the purchase route's header).
    escrow_cents INTEGER NOT NULL DEFAULT 0,
    released_at INTEGER,
    confirmed_at INTEGER,
    -- A dispute is an admin task: money is already reserved for the buyer.
    disputed_at INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE(product_id, buyer_id)
  )`,
  "CREATE INDEX IF NOT EXISTS idx_store_orders_buyer ON store_orders(buyer_id, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_store_orders_seller ON store_orders(seller_id, created_at DESC)",
];

async function initSchema(db: DbClient) {
  for (const stmt of SCHEMA_STATEMENTS) {
    await db.run(stmt);
  }
  const additiveMigrations = [
    "ALTER TABLE users ADD COLUMN phone TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone ON users(phone) WHERE phone IS NOT NULL",
    "ALTER TABLE users ADD COLUMN username_updated_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN country_code TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0",
    // Paid "Elsku Pro" badge expiry. Deliberately separate from is_verified,
    // which now means "identity confirmed" only.
    "ALTER TABLE users ADD COLUMN pro_until INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE error_events ADD COLUMN fingerprint TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE error_events ADD COLUMN status TEXT NOT NULL DEFAULT 'open'",
    "ALTER TABLE error_events ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN policy_accepted_version TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN policy_accepted_at INTEGER NOT NULL DEFAULT 0",
    // Denormalized follower count for discover's backfill ordering
    // (2027-01-01 audit). The UPDATE is the one-time backfill and a cheap
    // heal on later boots: it only touches rows still at the default 0
    // that actually have followers. Live writes maintain it via
    // syncFollowerCount (src/lib/followerCount.ts).
    "ALTER TABLE users ADD COLUMN follower_count INTEGER NOT NULL DEFAULT 0",
    "UPDATE users SET follower_count = (SELECT COUNT(*) FROM follows f WHERE f.following_id = users.id) WHERE follower_count = 0 AND EXISTS (SELECT 1 FROM follows f WHERE f.following_id = users.id)",
    "CREATE INDEX IF NOT EXISTS idx_users_follower_count ON users(follower_count DESC, created_at DESC)",
    // following_count is follower_count's mirror for profile loads
    // (2027-01-02 audit): two maintained columns replace two COUNT(*)
    // queries per profile view. Same heal discipline as above.
    "ALTER TABLE users ADD COLUMN following_count INTEGER NOT NULL DEFAULT 0",
    "UPDATE users SET following_count = (SELECT COUNT(*) FROM follows f WHERE f.follower_id = users.id) WHERE following_count = 0 AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = users.id)",
    "ALTER TABLE media_assets ADD COLUMN purpose TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE media_assets ADD COLUMN content_hash TEXT NOT NULL DEFAULT ''",
    // Vestigial — see the store_orders comment above. Old databases still get the
    // columns (a rebuild is worse than three unused integers), but nothing reads them.
    // When the reversal sweep last asked the provider about this charge. A column
    // rather than a key inside metadata_json because the sweep's fairness depends on
    // ORDER BY-ing it: without it, LIMIT 5 re-reads the five newest rows for ever and
    // an older charge is never checked (the starvation bug this fixes).
    "ALTER TABLE transactions ADD COLUMN reversal_checked_at INTEGER NOT NULL DEFAULT 0",
    "CREATE INDEX IF NOT EXISTS idx_tx_reversal_checked ON transactions(reversal_checked_at, created_at DESC)",
    "ALTER TABLE store_orders ADD COLUMN escrow_cents INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE store_orders ADD COLUMN released_at INTEGER",
    "ALTER TABLE store_orders ADD COLUMN confirmed_at INTEGER",
    "ALTER TABLE store_orders ADD COLUMN disputed_at INTEGER",
    "ALTER TABLE store_products ADD COLUMN file_locked INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN media_uploads_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE messages ADD COLUMN pinned_at INTEGER NOT NULL DEFAULT 0",
    // Idempotency for the offline outbox: a retry whose response died in
    // transit must not become a second message. The key is client-generated;
    // the partial index scopes it to (conversation, sender) and skips legacy
    // rows written before keys existed.
    "ALTER TABLE messages ADD COLUMN client_id TEXT NOT NULL DEFAULT ''",
    // AFTER the column, never before: initSchema runs SCHEMA_STATEMENTS
    // fail-fast, and an index on a column the ALTER has not added yet would
    // abort boot on every database, old and new alike.
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client_id ON messages(conversation_id, sender_id, client_id) WHERE client_id <> ''",
    // Incremental chat sync: bumped at every message mutation (edit, react,
    // pin/unpin, delete, view-once open) so a poll can ask "what changed
    // since my watermark" instead of re-downloading the newest 150 rows.
    // The backfill to created_at runs exactly once (elsku_migrations block
    // in initSchema); new inserts stamp it directly. Index AFTER the
    // column, same rule as the client_id index above.
    "ALTER TABLE messages ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0",
    "CREATE INDEX IF NOT EXISTS idx_messages_conv_updated ON messages(conversation_id, updated_at ASC)",
    // The same contract for posts, and for the same reason: a post queued
    // offline is retried until it holds an ack, and on a bad link the commonest
    // failure is a publish that SUCCEEDED while its response died. Without a key
    // that retry is the same photo published twice into everybody's feed.
    // Scoped to the author, after the column, never before it.
    "ALTER TABLE posts ADD COLUMN client_id TEXT NOT NULL DEFAULT ''",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_client_id ON posts(author_id, client_id) WHERE client_id <> ''",
    // The same retry contract for comments (2027-01-02 audit): posts and
    // chat messages already dedupe by client_id; a comment whose response
    // died in transit double-posted on the manual retry. Scoped to the
    // author, after the column, never before it.
    "ALTER TABLE comments ADD COLUMN client_id TEXT NOT NULL DEFAULT ''",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_comments_client_id ON comments(author_id, client_id) WHERE client_id <> ''",
    "ALTER TABLE messages ADD COLUMN pinned_by TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN upload_images_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN upload_videos_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN upload_audio_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN upload_posts_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN upload_stories_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN upload_avatars_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN upload_covers_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN upload_chat_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN upload_voice_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN upload_store_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE posts ADD COLUMN country_code TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE conversations ADD COLUMN is_group INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE conversations ADD COLUMN title TEXT DEFAULT ''",
    "ALTER TABLE messages ADD COLUMN reply_to_id TEXT",
    "ALTER TABLE messages ADD COLUMN reactions TEXT DEFAULT '{}'",
    "ALTER TABLE messages ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN is_forwarded INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN boosted_until INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN tip_amount_cents INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN pinned_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN is_ad INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN ad_campaign_id TEXT",
    "ALTER TABLE transactions ADD COLUMN metadata_json TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN withdraw_bank_code TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN withdraw_bank_name TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN withdraw_account_number TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN withdraw_account_name TEXT NOT NULL DEFAULT ''",
    `CREATE TABLE IF NOT EXISTS auth_exchanges (
      code_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )`,
    "ALTER TABLE ad_campaigns ADD COLUMN created_by_user_id TEXT",
    // Admin house campaigns distinguish no-payout Free, wallet-funded Paid, and existing advertiser-funded campaigns.
    "ALTER TABLE ad_campaigns ADD COLUMN payment_mode TEXT NOT NULL DEFAULT 'standard'",
    "ALTER TABLE ad_campaigns ADD COLUMN rejection_reason TEXT NOT NULL DEFAULT ''",
    `CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      tx_ref TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL,
      recipient_id TEXT,
      post_id TEXT,
      type TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      platform_fee_cents INTEGER NOT NULL DEFAULT 0,
      creator_earning_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      status TEXT NOT NULL DEFAULT 'pending',
      flw_tx_id TEXT,
      -- Client-supplied idempotency key. A retried request (double tap, flaky
      -- network, app resumed) carries the same key and must not charge twice;
      -- the UNIQUE index below is what actually enforces that, not the read.
      idempotency_key TEXT,
      created_at INTEGER NOT NULL
    )`,
    // Added after the table first shipped: ALTER for existing databases, index for
    // the guarantee. NULL keys never collide, so older rows and callers that send
    // no key keep working.
    "ALTER TABLE transactions ADD COLUMN idempotency_key TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_idempotency ON transactions(user_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_tx_user ON transactions(user_id, created_at DESC)",
    "CREATE INDEX IF NOT EXISTS idx_tx_recipient ON transactions(recipient_id, status)",
    // The settlement sweep looks for withdrawals it still owes, oldest first.
    "CREATE INDEX IF NOT EXISTS idx_tx_withdrawals ON transactions(type, status, created_at)",
    // Reversals (refunds / chargebacks). `verify` keeps reporting a refunded charge
    // as successful, so the amount reversed has to be recorded from the refund list
    // or it is lost. Default 0 + 'none' means "nothing recorded yet", which is also
    // the state of every row written before this existed.
    "ALTER TABLE transactions ADD COLUMN refund_cents INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE transactions ADD COLUMN reversal_state TEXT NOT NULL DEFAULT 'none'",
    "CREATE INDEX IF NOT EXISTS idx_tx_reversal ON transactions(status, reversal_state)",
    `CREATE TABLE IF NOT EXISTS comment_likes (
      comment_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (comment_id, user_id)
    )`,
    "CREATE INDEX IF NOT EXISTS idx_comment_likes_comment ON comment_likes(comment_id)",
    "ALTER TABLE comments ADD COLUMN edited_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE conversation_members ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0",
    // Chat-list controls are per member, never shared across a conversation.
    "ALTER TABLE conversation_members ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE conversation_members ADD COLUMN is_muted INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE conversation_members ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE conversation_members ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE conversation_members ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0",
    "CREATE INDEX IF NOT EXISTS idx_conv_members_list ON conversation_members(user_id, is_hidden, is_archived, is_pinned)",
    // When each member joined. Group read receipts ("seen by N of M") must not
    // count a link-joiner as having seen messages that predate their joining —
    // and their last_read_at starts at join time, so without this column every
    // older message would look read to them the moment they arrive. 0 = founder
    // (present from before the first message), which is what existing rows get.
    "ALTER TABLE conversation_members ADD COLUMN joined_at INTEGER NOT NULL DEFAULT 0",
    // ── Intelligence engine ──
    // Explicit negative feedback ("see less like this"): one row per
    // (reader, post); the feed score generalises it to author- and
    // hashtag-level penalties, and the post itself leaves the reader's feed.
    `CREATE TABLE IF NOT EXISTS feed_feedback (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      post_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(user_id, post_id)
    )`,
    "CREATE INDEX IF NOT EXISTS idx_feed_feedback_user ON feed_feedback(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_feed_feedback_post ON feed_feedback(post_id)",
    // Post reach: one row per (post, viewer) the first time a signed-in feed
    // shows it. Creator insights (views, follows-won, best hour) aggregate this,
    // and the feed ranks with it: impressions are the denominator of engagement
    // rate (the only signal that separates a post 40 people loved from a post
    // 40 people were shown) and a durable "you have already seen this" that
    // survives a cleared browser cache and works on a second device.
    // It never blocks a request.
    `CREATE TABLE IF NOT EXISTS post_views (
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      first_seen_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id)
    )`,
    "CREATE INDEX IF NOT EXISTS idx_post_views_post ON post_views(post_id)",
    "CREATE INDEX IF NOT EXISTS idx_post_views_user ON post_views(user_id)",
    // The feed's "what have I already seen" read is always THIS viewer's rows,
    // newest first, bounded. Without last_seen_at in the index SQLite satisfies
    // the filter and then builds a temp B-tree to sort it — measured in
    // `scripts/feed-bench.mjs --plan` as `USE TEMP B-TREE FOR ORDER BY`.
    "CREATE INDEX IF NOT EXISTS idx_post_views_user_seen ON post_views(user_id, last_seen_at DESC)",
    // Reach over a window is a scan of recent impressions grouped by the post's
    // author; this is the access path for the underexposed-creator budget.
    "CREATE INDEX IF NOT EXISTS idx_post_views_seen ON post_views(last_seen_at DESC)",
    // ── Reach snapshots: the ranking's denominator, precomputed ──────────────
    // `post_views` is one row per (post, viewer) and grows with every scroll, so
    // asking it "how many impressions has this post had" inside a ranking query
    // means counting a viral post's whole audience once per candidate row. Both
    // tables here are the answer to that, written by an hourly sweep
    // (src/lib/feed-reach.ts) and read by the feed with a primary-key seek.
    //
    // `hour_bucket` is what makes them safe to rank with. A keyset cursor
    // compares the score it was cut at against the score the row has NOW, so any
    // signal that moves while the reader scrolls can serve a post twice or skip
    // it — the same trap the hour-bucketed velocity and decay terms were built
    // to avoid. The sweep writes at most one snapshot per row per hour (the
    // ON CONFLICT guard refuses to overwrite the current hour), so the number
    // the feed reads cannot change mid-walk.
    `CREATE TABLE IF NOT EXISTS post_reach (
      post_id TEXT PRIMARY KEY,
      impressions INTEGER NOT NULL DEFAULT 0,
      hour_bucket INTEGER NOT NULL DEFAULT 0
    )`,
    // Per-creator reach over the last fortnight: the "underexposed" test for the
    // discovery budget. Reach, not follower count — a creator with 50,000
    // followers whose last ten posts nobody was shown is underexposed, and a
    // newcomer whose first post is being served to everybody is not.
    `CREATE TABLE IF NOT EXISTS creator_reach (
      author_id TEXT PRIMARY KEY,
      impressions INTEGER NOT NULL DEFAULT 0,
      hour_bucket INTEGER NOT NULL DEFAULT 0
    )`,
    // The feed's own baseline engagement rate, so "this post is doing well" is
    // measured against Elsku today rather than against a constant somebody
    // picked once. One row, key 'feed_baseline'.
    "CREATE INDEX IF NOT EXISTS idx_post_views_post_seen ON post_views(post_id, first_seen_at)",
    // comments.author_id had NO index at all, only (id) and (post_id,
    // created_at). The ranked feed asks "how many times has this viewer
    // commented on this author's posts" as a score component, which made every
    // candidate row pay a full scan of the comments table: EXPLAIN QUERY PLAN
    // read `SCAN c6`, and at 4,912 candidates over 9,000 comments that is ~44M
    // row visits for one component of one page — 1.4 s of median latency in the
    // benchmark above. This index is the single cheapest line in the repo.
    "CREATE INDEX IF NOT EXISTS idx_comments_author ON comments(author_id, post_id)",
    "ALTER TABLE conversations ADD COLUMN description TEXT DEFAULT ''",
    "ALTER TABLE conversations ADD COLUMN created_by TEXT DEFAULT ''",
    "ALTER TABLE conversations ADD COLUMN only_admins_send INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE conversations ADD COLUMN invite_code TEXT DEFAULT ''",
    // Group → creator-store link. Empty string = not connected. Groups are global;
    // the store join supplies handle/name at read time.
    "ALTER TABLE conversations ADD COLUMN store_id TEXT NOT NULL DEFAULT ''",
    // ── Requests that need an answer (group add, follow) ──
    //
    // Two tables rather than a generic "requests" table, because the two have
    // different payloads and different accept actions: a follow request, when accepted,
    // writes a `follows` row; a group add request, when accepted, writes a
    // `conversation_members` row. Collapsing them would mean a nullable conversation id
    // and a nullable requester, and every reader branching on which is set.
    //
    // The `status` column is the whole point: a request is a state, not an event. It
    // exists until somebody answers it, and the guard on the accept is
    // `WHERE status = 'pending'` so a double tap (or a retried request) cannot add
    // somebody twice or re-notify an admin who already said yes.
    `CREATE TABLE IF NOT EXISTS follow_requests (
      requester_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      decided_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (requester_id, target_id),
      FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (target_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    `CREATE INDEX IF NOT EXISTS idx_follow_requests_target
       ON follow_requests(target_id, status, created_at DESC)`,
    `CREATE TABLE IF NOT EXISTS group_add_requests (
      conversation_id TEXT NOT NULL,
      invitee_id TEXT NOT NULL,
      inviter_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      decided_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (conversation_id, invitee_id),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (invitee_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    `CREATE INDEX IF NOT EXISTS idx_group_add_requests_invitee
       ON group_add_requests(invitee_id, status, created_at DESC)`,
    // A pending group add must not double-notify: one notification per (invitee,
    // conversation), reused when the same person is invited again after declining.
    "ALTER TABLE notifications ADD COLUMN request_status TEXT NOT NULL DEFAULT ''",
    // ── Per-category notification preferences (Settings → Notifications) ──
    //
    // One column per group the settings screen actually offers, each defaulting to 1
    // ("on"), because a preference matrix that defaults to silence would quietly stop
    // notifications for every existing account the moment it shipped.
    //
    // `notify_enabled` is the account-level kill switch for the groups below; the
    // per-group columns are the granular choice. Both are read in one place
    // (`pushAllowedFor`) so there is exactly one definition of "off".
    //
    // INTEGER, not TEXT: the first cut of this shipped `TEXT NOT NULL DEFAULT ''` and
    // every existing row read as disabled — a column type decided in passing muted the
    // whole product for its existing accounts. The suite below pins the default.
    "ALTER TABLE users ADD COLUMN notify_enabled INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN notify_social INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN notify_messages INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN notify_money INTEGER NOT NULL DEFAULT 1",
    // Marketing is opt-in, not opt-out: email/push promotion is a different legal
    // standard from transactional notices (GDPR/PECR, NDPR), so it starts at 0 and
    // nothing in the app currently sends it. The row exists so the Settings switch
    // records a real preference instead of pretending to.
    "ALTER TABLE users ADD COLUMN notify_marketing INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN require_group_approval INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN tips_enabled INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN deleted_for_everyone INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN view_once INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN view_once_opened_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN view_once_opened_by TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ad_campaigns ADD COLUMN target_locations TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ad_campaigns ADD COLUMN target_interests TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ad_campaigns ADD COLUMN target_audience TEXT NOT NULL DEFAULT 'all'",
    "ALTER TABLE posts ADD COLUMN boost_tier TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE posts ADD COLUMN boost_target_locations TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE posts ADD COLUMN boost_target_interests TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE posts ADD COLUMN boost_target_audience TEXT NOT NULL DEFAULT 'all'",
    "ALTER TABLE posts ADD COLUMN boost_impressions INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN system_type TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE messages ADD COLUMN edited_at INTEGER NOT NULL DEFAULT 0",
    `CREATE TABLE IF NOT EXISTS message_edits (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL,
      editor_id TEXT NOT NULL,
      content_before TEXT NOT NULL DEFAULT '',
      content_after TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS group_polls (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      title TEXT NOT NULL,
      options TEXT NOT NULL DEFAULT '[]',
      allow_multiple INTEGER NOT NULL DEFAULT 0,
      start_time INTEGER NOT NULL DEFAULT 0,
      end_time INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'scheduled',
      announced_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS group_poll_votes (
      poll_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      voted_at INTEGER NOT NULL,
      PRIMARY KEY (poll_id, user_id, option_index)
    )`,
    `CREATE TABLE IF NOT EXISTS group_events (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      start_time INTEGER NOT NULL,
      end_time INTEGER NOT NULL DEFAULT 0,
      price_cents INTEGER NOT NULL DEFAULT 0,
      total_tickets INTEGER NOT NULL DEFAULT 0,
      tickets_sold INTEGER NOT NULL DEFAULT 0,
      sales_open_at INTEGER NOT NULL DEFAULT 0,
      sales_close_at INTEGER NOT NULL DEFAULT 0,
      revenue_held_cents INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'scheduled',
      created_at INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS group_event_tickets (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      buyer_id TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price_cents INTEGER NOT NULL,
      total_paid_cents INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'valid',
      tx_id TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_group_event_tickets_buyer
     ON group_event_tickets (event_id, buyer_id)`,
    `CREATE TABLE IF NOT EXISTS message_deletions (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      deleted_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id)
    )`,
    // Conditional list polls stamp MAX(deleted_at) per reader (the
    // conversations ETag); without a user-leading index that is a table scan
    // on every 4s poll. Boot-idempotent like every statement here.
    "CREATE INDEX IF NOT EXISTS idx_message_deletions_user ON message_deletions(user_id, deleted_at)",
    "ALTER TABLE users ADD COLUMN social_links TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE users ADD COLUMN gender TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN birth_year INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ad_campaigns ADD COLUMN target_gender TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ad_campaigns ADD COLUMN target_age_min INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ad_campaigns ADD COLUMN target_age_max INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN boost_target_gender TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE posts ADD COLUMN boost_target_age_min INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN boost_target_age_max INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN birth_date TEXT NOT NULL DEFAULT ''",
    "UPDATE users SET birth_date = printf('%04d-01-01', birth_year) WHERE birth_year > 0 AND birth_date = ''",
    "ALTER TABLE ad_impressions ADD COLUMN charged INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN personalized_ads INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN ad_consent_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN ad_consent_version TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ad_impressions ADD COLUMN price_cents INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ad_campaigns ADD COLUMN landing_scan TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ad_clicks ADD COLUMN serve_id TEXT NOT NULL DEFAULT ''",
    `CREATE TABLE IF NOT EXISTS ad_conversions (
      id TEXT PRIMARY KEY,
      click_id TEXT NOT NULL,
      campaign_id TEXT NOT NULL,
      event TEXT NOT NULL DEFAULT 'conversion',
      created_at INTEGER NOT NULL
    )`,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_ad_conversions_click_event ON ad_conversions(click_id, event)",
    "ALTER TABLE ad_campaigns ADD COLUMN target_segment TEXT NOT NULL DEFAULT ''",
    `CREATE TABLE IF NOT EXISTS ad_invoices (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      fx_rate REAL NOT NULL DEFAULT 1,
      business_name TEXT NOT NULL DEFAULT '',
      tax_id TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      issued_at INTEGER NOT NULL
    )`,
    "ALTER TABLE users ADD COLUMN billing_currency TEXT NOT NULL DEFAULT 'USD'",
    "ALTER TABLE users ADD COLUMN business_name TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN tax_id TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN billing_country TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN kyb_status TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN kyb_business TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN kyb_registration TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN kyb_submitted_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ad_campaigns ADD COLUMN active_hours TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ad_campaigns ADD COLUMN creative_scan TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN ads_on_my_content INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN ad_blocked_categories TEXT NOT NULL DEFAULT ''",
    `CREATE TABLE IF NOT EXISTS ad_creatives (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      creative_type TEXT NOT NULL DEFAULT 'image',
      creative_url TEXT NOT NULL,
      headline TEXT NOT NULL DEFAULT '',
      cta_text TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      base INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT 0
    )`,
    "CREATE INDEX IF NOT EXISTS idx_ad_creatives_campaign ON ad_creatives(campaign_id, created_at)",
    "ALTER TABLE ad_impressions ADD COLUMN creative_id TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ad_clicks ADD COLUMN creative_id TEXT NOT NULL DEFAULT ''",
    "CREATE INDEX IF NOT EXISTS idx_ad_imp_creative ON ad_impressions(creative_id)",
    "CREATE INDEX IF NOT EXISTS idx_ad_clicks_creative ON ad_clicks(creative_id)",
    "ALTER TABLE ad_impressions ADD COLUMN rewarded INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ad_impressions ADD COLUMN reward_cents INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN ad_rewards_total_cents INTEGER NOT NULL DEFAULT 0",
    "CREATE INDEX IF NOT EXISTS idx_ad_imp_reward ON ad_impressions(viewer_key, rewarded, created_at)",
    // ── Staff access control (RBAC) ─────────────────────────────────────────────
    // One row per employee who has been granted console access. `users.role`
    // stays untouched: 'admin' remains the owner and always resolves to every
    // permission, so this table can never lock the owner out. A preset supplies
    // the base set; perms_add / perms_remove are comma-separated per-person
    // overrides on top of it (see src/lib/staff.ts). Deleting the row revokes
    // everything at once.
    `CREATE TABLE IF NOT EXISTS staff_access (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      preset TEXT NOT NULL DEFAULT '',
      perms_add TEXT NOT NULL DEFAULT '',
      perms_remove TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      granted_by TEXT NOT NULL DEFAULT '',
      granted_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0
    )`,
    "CREATE INDEX IF NOT EXISTS idx_staff_access_preset ON staff_access(preset)",
    // ── Ad creative duration caps ───────────────────────────────────────────────
    // Measured from the file's own container by src/lib/media-duration.ts and
    // never taken from the client: a duration the uploader declares is a duration
    // the uploader can lie about. 0 means "not measured".
    "ALTER TABLE media_assets ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ad_campaigns ADD COLUMN creative_duration_ms INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ad_creatives ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0",
    // Ad creatives are an upload surface of their own, beside posts/stories/chat,
    // so they can be switched off platform-wide or per user like any other.
    "ALTER TABLE users ADD COLUMN upload_ads_enabled INTEGER NOT NULL DEFAULT 1",
    // ── Profile media gallery ─────────────────────────────────────────────────
    // "Everything I have uploaded" is a per-owner, newest-first, cursor-paged
    // scan of media_assets. Without this index every page walks the whole table
    // (every user's uploads) to find one person's rows, and the totals row walks
    // it again.
    "CREATE INDEX IF NOT EXISTS idx_media_assets_uploader ON media_assets(uploader_id, created_at DESC)",
    // Upload-retry dedupe (saveUploadedMedia): one indexed lookup by the bytes'
    // owner + hash instead of a scan of everything a member ever uploaded.
    "CREATE INDEX IF NOT EXISTS idx_media_assets_uploader_hash ON media_assets(uploader_id, content_hash)",
    // ── Admin telemetry ledger ──────────────────────────────────────────────
    // One row per user: latest device/geography plus a raw JSON snapshot of all
    // serializable request.cf properties Cloudflare supplies. That snapshot can
    // include IP-derived coordinates and connection/security fingerprints; the
    // separate browser-GPS columns below remain opt-in and deletable.
    `CREATE TABLE IF NOT EXISTS user_telemetry (
      user_id TEXT PRIMARY KEY,
      country TEXT NOT NULL DEFAULT '',
      region TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      cf_properties_json TEXT NOT NULL DEFAULT '{}',
      platform TEXT NOT NULL DEFAULT '',
      os_version TEXT NOT NULL DEFAULT '',
      browser TEXT NOT NULL DEFAULT '',
      device_kind TEXT NOT NULL DEFAULT '',
      app_mode TEXT NOT NULL DEFAULT '',
      screen TEXT NOT NULL DEFAULT '',
      dpr REAL NOT NULL DEFAULT 0,
      lang TEXT NOT NULL DEFAULT '',
      tz TEXT NOT NULL DEFAULT '',
      conn TEXT NOT NULL DEFAULT '',
      lat REAL,
      lng REAL,
      loc_accuracy REAL,
      loc_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0
    )`,
    "ALTER TABLE user_telemetry ADD COLUMN cf_properties_json TEXT NOT NULL DEFAULT '{}'",
    "CREATE INDEX IF NOT EXISTS idx_user_telemetry_updated ON user_telemetry(updated_at DESC, user_id)",
    // Browser GPS opt-in, checked SERVER-SIDE before a precise position is
    // stored. Turning it off deletes GPS columns; IP-derived request.cf fields
    // are separate Cloudflare telemetry.
    "ALTER TABLE users ADD COLUMN share_precise_location INTEGER NOT NULL DEFAULT 0",
    // ── Reserved media geometry ────────────────────────────────────────────
    // Pixel dimensions stored at upload so every feed can reserve the media's
    // box BEFORE a byte arrives. Without them an <img> is zero pixels tall
    // until it decodes: the card renders as text-only, then grows under the
    // reader's thumb. Layout shift, landing exactly where the finger was.
    "ALTER TABLE media_assets ADD COLUMN width INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE media_assets ADD COLUMN height INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN media_width INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN media_height INTEGER NOT NULL DEFAULT 0",
    // The photo's own dominant colour, measured on the phone at pick time and
    // validated as a hex on the way in. Painted behind the reserved skeleton so
    // the placeholder wears the palette of what is about to appear.
    "ALTER TABLE media_assets ADD COLUMN bg_color TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE posts ADD COLUMN media_bg_color TEXT NOT NULL DEFAULT ''",
    // Chat bubbles and statuses reserve their boxes from the same ledger, so
    // they inherit the same three hints when the row is written.
    "ALTER TABLE messages ADD COLUMN media_width INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN media_height INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE messages ADD COLUMN media_bg_color TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE stories ADD COLUMN media_width INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE stories ADD COLUMN media_height INTEGER NOT NULL DEFAULT 0",
    // The blur-up: a ~1 KB thumbnail of the photo, made on the phone at pick
    // time and validated as a raster data URL on the way in. Inherited onto the
    // row that displays it, like the geometry and the wash, so every surface
    // that reads the row can paint a preview of THIS photo on first paint.
    "ALTER TABLE media_assets ADD COLUMN lqip TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE posts ADD COLUMN media_lqip TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE messages ADD COLUMN media_lqip TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE stories ADD COLUMN media_lqip TEXT NOT NULL DEFAULT ''",
    // Who the status is for: everyone who follows the author ('all', the
    // default this migration gives every existing row) or only the author's
    // close-friends list ('close'). The reader-facing filters — the feed, the
    // chat-row rings, the view recorder — all read this column; a status the
    // reader may not see must not exist for them anywhere.
    "ALTER TABLE stories ADD COLUMN audience TEXT NOT NULL DEFAULT 'all'",
    // Text-only status typography: normalized canvas coordinates and a bounded
    // size multiplier. New and legacy rows without an explicit layout default
    // to a centered text anchor on the status canvas.
    "ALTER TABLE stories ADD COLUMN text_x REAL NOT NULL DEFAULT 50",
    "ALTER TABLE stories ADD COLUMN text_y REAL NOT NULL DEFAULT 50",
    "ALTER TABLE stories ADD COLUMN text_scale REAL NOT NULL DEFAULT 1",
    // Optional text painted over a selected story photo or video. The existing
    // content field remains the separate below-media caption.
    "ALTER TABLE stories ADD COLUMN overlay_text TEXT NOT NULL DEFAULT ''",
    // Canvas text and media overlays can set a safe, persisted color and font;
    // the defaults preserve the existing white, system-sans appearance.
    "ALTER TABLE stories ADD COLUMN text_color TEXT NOT NULL DEFAULT '#ffffff'",
    "ALTER TABLE stories ADD COLUMN text_font TEXT NOT NULL DEFAULT 'classic'",
    // Status-editor formatting. Boolean controls are stored as 0/1 and the
    // alignment is an allowlisted word; old stories remain centered and plain.
    "ALTER TABLE stories ADD COLUMN text_italic INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE stories ADD COLUMN text_outline INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE stories ADD COLUMN text_align TEXT NOT NULL DEFAULT 'center'",
    "ALTER TABLE stories ADD COLUMN text_background INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE stories ADD COLUMN text_background_color TEXT NOT NULL DEFAULT '#000000'",
    "ALTER TABLE stories ADD COLUMN text_glow INTEGER NOT NULL DEFAULT 0",
    // Independent canvas rotations, bounded to half-turns on both sides.
    "ALTER TABLE stories ADD COLUMN text_rotation REAL NOT NULL DEFAULT 0",
    "ALTER TABLE stories ADD COLUMN media_rotation REAL NOT NULL DEFAULT 0",
    // Photo/video statuses can be freely positioned and zoomed on the canvas. Offsets
    // are percentages from center; the scale defaults to the original fit size.
    "ALTER TABLE stories ADD COLUMN media_x REAL NOT NULL DEFAULT 0",
    "ALTER TABLE stories ADD COLUMN media_y REAL NOT NULL DEFAULT 0",
    "ALTER TABLE stories ADD COLUMN media_scale REAL NOT NULL DEFAULT 1",
    // ── Device autopsies ──────────────────────────────────────────────────
    // The stage reports its own video failures (stall, error, tap that never
    // becomes playback) so nobody has to tap a probe link or photograph a page
    // again. A scheduled workflow lifts these rows from production into the
    // repo's inbox issue — the one channel the sandbox can read. Payloads are
    // capped at 8 KB and carry no credentials, only the device's own words.
    `CREATE TABLE IF NOT EXISTS device_reports (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`,
    // ── The cure, not the witness ─────────────────────────────────────────
    // Five rounds of black covers ended at one wall: HEVC from a phone
    // recorder decodes for the canvas and the ears, and the WebView's
    // hardware paint path refuses it. The codec is named at upload so the
    // ledger knows what it holds, and a scheduled workflow converts every
    // untrusted clip to H.264 in place.
    "ALTER TABLE media_assets ADD COLUMN codec TEXT NOT NULL DEFAULT ''",
    // The deed record: no clip is converted twice, and the original's codec
    // is never forgotten (the backup lives at <key>.orig in the bucket).
    `CREATE TABLE IF NOT EXISTS media_transcoded (
      key TEXT PRIMARY KEY,
      codec_before TEXT NOT NULL DEFAULT '',
      codec_after TEXT NOT NULL DEFAULT '',
      at INTEGER NOT NULL DEFAULT 0
    )`,
    // ── The pulse: probes in every part of the app ────────────────────────
    // "Add probe on every part of the app to the thinnest details so that you
    // literally live in the app." The client ring buffer ships batches here;
    // the ledger keeps 48 hours of them and the courier lifts a digest into a
    // diary issue. Kinds and clipped details only — never bodies, never
    // tokens, never query strings.
    `CREATE TABLE IF NOT EXISTS pulse_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      ua TEXT NOT NULL DEFAULT '',
      at INTEGER NOT NULL
    )`,
    "CREATE INDEX IF NOT EXISTS idx_pulse_at ON pulse_events(at)",
    // ── Views: a video seen is a video counted ────────────────────────────
    // One row per viewer per clip per day (anonymous viewers share the empty
    // viewer id, so a signed-out phone counts once a day too); the counters on
    // media_assets and posts are the cheap read the feed wears.
    `CREATE TABLE IF NOT EXISTS media_views (
      id TEXT PRIMARY KEY,
      media_id TEXT NOT NULL,
      post_id TEXT NOT NULL DEFAULT '',
      viewer_id TEXT NOT NULL DEFAULT '',
      day INTEGER NOT NULL,
      at INTEGER NOT NULL
    )`,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_media_views_once ON media_views(media_id, viewer_id, day)",
    // r226 addendum: the build that saw the event. The digest's own header used
    // to print the SERVER's build over events from phones running something
    // else, which makes a new deploy look guilty of an old phone's failures.
    "ALTER TABLE pulse_events ADD COLUMN build TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE posts ADD COLUMN video_views INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE media_assets ADD COLUMN views INTEGER NOT NULL DEFAULT 0",
    // ── Moderation by quarantine, not by deletion ───────────────────────────
    // A moderator flags a post instead of removing it: the post leaves every
    // audience surface at once but stays visible to its author on their own
    // profile, where they are asked to delete it. flagged_at is the start of
    // that week — 0 means "not flagged", and src/lib/moderation-flags.ts owns
    // the deadline and the sweep that enforces it.
    "ALTER TABLE posts ADD COLUMN flagged_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN flag_reason TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE posts ADD COLUMN flagged_by TEXT NOT NULL DEFAULT ''",
    // The sweep's whole job is "which flags are past their week", on the
    // hottest read path in the app, so it gets an index rather than a scan.
    "CREATE INDEX IF NOT EXISTS idx_posts_flagged_at ON posts(flagged_at)",
    // Circles preserve the old is_private switch for older clients, while the
    // new visibility policy distinguishes discoverable public, hidden private,
    // and hybrid (public directory + explicitly public posts) circles.
    "ALTER TABLE communities ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'",
    "ALTER TABLE communities ADD COLUMN join_policy TEXT NOT NULL DEFAULT 'open'",
    "ALTER TABLE communities ADD COLUMN archived_at INTEGER NOT NULL DEFAULT 0",
    // Denormalized member count for directory ordering/display
    // (2027-01-02 audit), maintained by syncCommunityMemberCount at
    // every membership write; heal only rows still at the default.
    "ALTER TABLE communities ADD COLUMN member_count INTEGER NOT NULL DEFAULT 0",
    "UPDATE communities SET member_count = (SELECT COUNT(*) FROM community_members cm WHERE cm.community_id = communities.id) WHERE member_count = 0 AND EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = communities.id)",
    "CREATE INDEX IF NOT EXISTS idx_communities_member_count ON communities(member_count DESC, created_at DESC)",
    "UPDATE communities SET visibility = 'private', join_policy = 'approval' WHERE COALESCE(is_private, 0) = 1 AND visibility = 'public'",
    "UPDATE communities SET join_policy = 'approval' WHERE visibility IN ('private', 'hybrid') AND join_policy = 'open'",
    "ALTER TABLE posts ADD COLUMN community_visibility TEXT NOT NULL DEFAULT 'public'",
    "ALTER TABLE posts ADD COLUMN circle_hidden_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE posts ADD COLUMN circle_hidden_by TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE posts ADD COLUMN circle_hidden_reason TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE comments ADD COLUMN circle_hidden_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE comments ADD COLUMN circle_hidden_by TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE comments ADD COLUMN circle_hidden_reason TEXT NOT NULL DEFAULT ''",
    "CREATE INDEX IF NOT EXISTS idx_posts_circle_scope ON posts(community_id, community_visibility, created_at DESC)",
    "CREATE INDEX IF NOT EXISTS idx_posts_circle_hidden ON posts(community_id, circle_hidden_at, created_at DESC)",
    "CREATE INDEX IF NOT EXISTS idx_comments_circle_hidden ON comments(post_id, circle_hidden_at, created_at)",
    `CREATE TABLE IF NOT EXISTS community_requests (
      id TEXT PRIMARY KEY,
      community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request_type TEXT NOT NULL CHECK (request_type IN ('join', 'invite')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      acted_by TEXT NOT NULL DEFAULT '',
      decision_token TEXT NOT NULL DEFAULT ''
    )`,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_community_requests_pending ON community_requests(community_id, user_id, request_type) WHERE status = 'pending'",
    "CREATE INDEX IF NOT EXISTS idx_community_requests_circle ON community_requests(community_id, request_type, status, created_at DESC)",
    `CREATE TABLE IF NOT EXISTS community_bans (
      community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_id TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (community_id, user_id)
    )`,
  ];
  // Two passes, because this list is not in dependency order: statements were
  // appended as features landed, so an ALTER can precede the CREATE TABLE it
  // belongs to (transactions.metadata_json did exactly that). On a long-lived
  // database the table already existed and the ALTER worked; on a brand-new one
  // it failed with "no such table", the catch below swallowed it, and the table
  // shipped missing that column. CI — and any fresh deployment — builds the
  // database from empty, so that is not a hypothetical.
  //
  // Anything that cannot run *yet* is retried once after the rest has applied.
  // Everything else is logged: a migration that silently does nothing is worse
  // than a noisy one.
  const deferred: string[] = [];
  const runMigrations = async (statements: string[], isRetry: boolean) => {
    for (const sql of statements) {
      try {
        await db.run(sql);
      } catch (err) {
        const msg = String((err as Error)?.message || err);
        if (/duplicate column name/i.test(msg)) continue; // already applied
        if (!isRetry && /no such (table|column)/i.test(msg)) {
          deferred.push(sql); // depends on something later in the list
          continue;
        }
        console.error(`[elsku] migration FAILED: ${sql} :: ${msg}`);
      }
    }
  };
  await runMigrations(additiveMigrations, false);
  if (deferred.length > 0) await runMigrations(deferred, true);
  // ── One-off data migration: NGN integer naira → USD cents (wallet in $) ──
  // Runs exactly once (tracked in elsku_migrations). Legacy databases still have
  // the naira columns, so we RENAME them to cents columns and then divide by 15
  // (₦1,500 = $1) in-place — every row converts, and new inserts then validate
  // against NOT NULL constraints correctly. Fresh databases create the cents
  // columns directly, renames no-op via catch, backfill no-ops likewise.
  try {
    await db.run(
      "CREATE TABLE IF NOT EXISTS elsku_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)"
    );
    const done = await db.get<{ id: string }>(
      "SELECT id FROM elsku_migrations WHERE id = '2026_12_usd_wallet'"
    );
    if (!done) {
      // One-time conversion rate. Boot-time network calls are unsafe, so this is
      // deliberately NOT a live quote — set KORA_MIGRATION_NGN_PER_USD at deploy
      // to whatever the deploy-day rate is (default 1500). Everything after this
      // moment settles at Flutterwave's live rate; this only rescales legacy rows.
      const migrationNgnPerUsd = Number(process.env.KORA_MIGRATION_NGN_PER_USD || "1500");
      const rateOk = Number.isFinite(migrationNgnPerUsd) && migrationNgnPerUsd > 0;
      const effRate = rateOk ? migrationNgnPerUsd : 1500;
      if (!rateOk) {
        console.error(`[elsku] KORA_MIGRATION_NGN_PER_USD invalid ("${process.env.KORA_MIGRATION_NGN_PER_USD}") — falling back to 1500`);
      }
      console.warn(`[elsku] one-off USD migration: converting legacy naira balances at ₦${effRate} per $1 (set KORA_MIGRATION_NGN_PER_USD to change for this deploy)`);
      const renameOrAdd: Array<[string, string, string, string]> = [
        ["users", "wallet_balance_ngn", "wallet_balance_cents", "INTEGER NOT NULL DEFAULT 0"],
        ["transactions", "amount_ngn", "amount_cents", "INTEGER NOT NULL DEFAULT 0"],
        ["transactions", "platform_fee_ngn", "platform_fee_cents", "INTEGER NOT NULL DEFAULT 0"],
        ["transactions", "creator_earning_ngn", "creator_earning_cents", "INTEGER NOT NULL DEFAULT 0"],
        ["ad_campaigns", "budget_ngn", "budget_cents", "INTEGER NOT NULL DEFAULT 0"],
        ["ad_campaigns", "spent_ngn", "spent_cents", "INTEGER NOT NULL DEFAULT 0"],
        ["ad_campaigns", "cpv_ngn", "cpv_cents", "INTEGER NOT NULL DEFAULT 2"],
        ["ad_campaigns", "refunded_ngn", "refunded_cents", "INTEGER NOT NULL DEFAULT 0"],
        ["ad_impressions", "cost_ngn", "cost_cents", "INTEGER NOT NULL DEFAULT 0"],
        ["ad_impressions", "creator_share_ngn", "creator_share_cents", "INTEGER NOT NULL DEFAULT 0"],
      ];
      const renamed: Array<[string, string]> = [];
      for (const [table, oldCol, newCol, type] of renameOrAdd) {
        try {
          await db.run(`ALTER TABLE ${table} RENAME COLUMN ${oldCol} TO ${newCol}`);
          renamed.push([table, newCol]);
        } catch {
          // Legacy column missing (fresh database already creates cents columns)
          try {
            await db.run(`ALTER TABLE ${table} ADD COLUMN ${newCol} ${type}`);
          } catch {
            // Column already exists too — nothing to do
          }
        }
      }
      // Convert naira → cents on the renamed columns (in-place, idempotent per row
      // because it derives from the renamed column and then marks the migration done).
      const conversions: Array<[string, string]> = [
        ["users", "wallet_balance_cents"],
        ["transactions", "amount_cents"],
        ["transactions", "platform_fee_cents"],
        ["transactions", "creator_earning_cents"],
        ["ad_campaigns", "budget_cents"],
        ["ad_campaigns", "spent_cents"],
        ["ad_campaigns", "cpv_cents"],
        ["ad_campaigns", "refunded_cents"],
        ["ad_impressions", "cost_cents"],
        ["ad_impressions", "creator_share_cents"],
      ];
      for (const [table, col] of conversions) {
        // Only convert rows that were renamed from naira. On fresh databases this
        // would rescale real cents, so gate on the rename list we just did.
        if (!renamed.some(([t, c]) => t === table && c === col)) continue;
        try {
          // naira major units → USD cents: cents = ngn * 100 / rate
          await db.run(`UPDATE ${table} SET ${col} = CAST(${col} * 100.0 / ? AS INTEGER)`, effRate);
        } catch {
          // no-op
        }
      }
      try {
        await db.run("UPDATE transactions SET currency = 'USD' WHERE currency = 'NGN'");
      } catch {
        // no-op
      }
      await db.run(
        "INSERT INTO elsku_migrations (id, applied_at) VALUES ('2026_12_usd_wallet', ?)",
        Date.now()
      );
    }
  } catch {
    // Migration bookkeeping unavailable right now; retried next cold start
  }

  // ── One-off backfill: messages.updated_at for incremental sync ──
  // Rows written before the column existed read as updated_at = 0; stamping
  // them to created_at puts every never-mutated row exactly at its creation
  // position, so a client's first incremental poll sees an empty changed
  // set instead of the whole history. Runs exactly once (tracked in
  // elsku_migrations); the marker is written only after the UPDATE lands,
  // so a failure retries on the next cold start.
  try {
    const syncDone = await db.get<{ id: string }>(
      "SELECT id FROM elsku_migrations WHERE id = '2027_01_messages_updated_at'"
    );
    if (!syncDone) {
      await db.run("UPDATE messages SET updated_at = created_at WHERE updated_at = 0");
      await db.run(
        "INSERT INTO elsku_migrations (id, applied_at) VALUES ('2027_01_messages_updated_at', ?)",
        Date.now()
      );
    }
  } catch {
    // Migration bookkeeping unavailable right now; retried next cold start
  }

  // ── One-off data migration: Google avatars stored at 96px → 1024px URL ──
  // Sign-in used to store Google's `picture` verbatim, and Google serves that
  // as a 96px square. Every surface that draws an avatar above ~48 CSS px has
  // been upscaling it since the day the account was created, and the
  // full-screen photo viewer showed the 96px file at its intrinsic size — a
  // stamp in a black void. The URL suffix is the only thing that changes; the
  // bytes come from Google at the best resolution the source holds. The body
  // of the migration lives in lib/avatar so a test can run it against a real
  // database: boot-only migrations cannot be proven by a suite that runs
  // against an already-booted server.
  try {
    await migrateGoogleAvatars(db);
  } catch {
    // Migration bookkeeping unavailable right now; retried next cold start
  }

  // Every existing group needs at least one admin: promote its longest-standing member
  try {
    const groupsWithoutAdmin = await db.all<{ conversation_id: string }>(
      `SELECT c.id as conversation_id
       FROM conversations c
       WHERE COALESCE(c.is_group, 0) = 1
         AND NOT EXISTS (
           SELECT 1 FROM conversation_members cm
           WHERE cm.conversation_id = c.id AND cm.is_admin = 1
         )`
    );
    for (const g of groupsWithoutAdmin) {
      const first = await db.get<{ user_id: string }>(
        "SELECT user_id FROM conversation_members WHERE conversation_id = ? ORDER BY user_id ASC LIMIT 1",
        g.conversation_id
      );
      if (first) {
        await db.run(
          "UPDATE conversation_members SET is_admin = 1 WHERE conversation_id = ? AND user_id = ?",
          g.conversation_id,
          first.user_id
        );
      }
    }
  } catch {
    // Column not available yet on this deploy
  }
  // Clean up legacy demo seed accounts in production (keeps all real users intact)
  if (process.env.KORA_SEED_DEMO !== "1") {
    try {
      await db.run(
        "DELETE FROM users WHERE id IN ('usr_admin', 'usr_amara', 'usr_tunde', 'usr_zara')"
      );
      await db.run(
        "DELETE FROM communities WHERE id IN ('com_tech', 'com_creators', 'com_sports')"
      );
      const hasAdmin = await db.get<{ c: number }>(
        "SELECT COUNT(*) as c FROM users WHERE role = 'admin'"
      );
      if (!hasAdmin || Number(hasAdmin.c) === 0) {
        const firstReal = await db.get<{ id: string }>(
          "SELECT id FROM users ORDER BY created_at ASC LIMIT 1"
        );
        if (firstReal?.id) {
          await db.run("UPDATE users SET role = 'admin' WHERE id = ?", firstReal.id);
        }
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function seedIfEmpty(db: DbClient) {
  if (process.env.KORA_SEED_DEMO !== "1") return;
  const row = await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users");
  if (row && Number(row.c) > 0) return;

  const now = Date.now();
  const demoPass = hashPasswordSync("ElskuDemo123!");

  const users = [
    {
      id: "usr_admin",
      username: "elsku",
      email: "admin@elsku.com",
      display_name: "Elsku Official",
      bio: "Your voice, your circle, zero noise. Built for speed, low data, and real communities.",
      location: "Lagos & Global",
      website: "https://elsku.com",
      role: "admin",
      is_verified: 1,
    },
    {
      id: "usr_amara",
      username: "amara_dev",
      email: "amara@elsku.com",
      display_name: "Amara Okafor",
      bio: "Full-stack engineer & indie founder building for mobile-first Africa. Coffee + TypeScript.",
      location: "Kano, Nigeria",
      website: "https://amara.dev",
      role: "user",
      is_verified: 1,
    },
    {
      id: "usr_tunde",
      username: "tunde_creates",
      email: "tunde@elsku.com",
      display_name: "Tunde Adeyemi",
      bio: "Visual storyteller, Afrobeats producer & short-film creator. Sharing daily behind-the-scenes.",
      location: "Lagos, Nigeria",
      website: "",
      role: "user",
      is_verified: 0,
    },
    {
      id: "usr_zara",
      username: "zara_ai",
      email: "zara@elsku.com",
      display_name: "Zara Mensah",
      bio: "Product designer obsessed with accessible, fast web apps that work on 3G networks.",
      location: "Accra, Ghana",
      website: "",
      role: "user",
      is_verified: 1,
    },
  ];

  for (const u of users) {
    await db.run(
      `INSERT OR IGNORE INTO users (id, username, email, password_hash, display_name, bio, location, website, role, is_verified, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      u.id,
      u.username,
      u.email,
      demoPass,
      u.display_name,
      u.bio,
      u.location,
      u.website,
      u.role,
      u.is_verified,
      now - 86400000 * 7,
      now
    );
  }

  await db.run("INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)", "usr_amara", "usr_admin", now - 500000);
  await db.run("INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)", "usr_tunde", "usr_admin", now - 400000);
  await db.run("INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)", "usr_zara", "usr_amara", now - 300000);
  await db.run("INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)", "usr_amara", "usr_zara", now - 200000);
  // Seed rows bypass the API sync hooks; price the denormalized counts.
  await db.run("UPDATE users SET follower_count = (SELECT COUNT(*) FROM follows WHERE following_id = ?) WHERE id = ?", "usr_admin", "usr_admin");
  await db.run("UPDATE users SET follower_count = (SELECT COUNT(*) FROM follows WHERE following_id = ?) WHERE id = ?", "usr_amara", "usr_amara");
  await db.run("UPDATE users SET follower_count = (SELECT COUNT(*) FROM follows WHERE following_id = ?) WHERE id = ?", "usr_zara", "usr_zara");
  await db.run("UPDATE users SET following_count = (SELECT COUNT(*) FROM follows WHERE follower_id = ?) WHERE id = ?", "usr_amara", "usr_amara");
  await db.run("UPDATE users SET following_count = (SELECT COUNT(*) FROM follows WHERE follower_id = ?) WHERE id = ?", "usr_tunde", "usr_tunde");
  await db.run("UPDATE users SET following_count = (SELECT COUNT(*) FROM follows WHERE follower_id = ?) WHERE id = ?", "usr_zara", "usr_zara");

  const circles = [
    {
      id: "cir_tech",
      slug: "naija-builders",
      name: "Naija Tech & Builders",
      description: "Founders, engineers, and designers shipping real products from Nigeria and across Africa.",
      category: "Technology",
      rules: "1. Share what you are building. 2. Be constructive. 3. No spam or crypto scams.",
      owner_id: "usr_amara",
    },
    {
      id: "cir_creators",
      slug: "creators-hub",
      name: "Creators & Filmmakers",
      description: "Short videos, photography, Afrobeats, and storytelling tips for independent creators.",
      category: "Creative",
      rules: "1. Credit original artists. 2. Share gear/process tips. 3. Respect everyone.",
      owner_id: "usr_tunde",
    },
    {
      id: "cir_design",
      slug: "mobile-ux",
      name: "Mobile-First UX",
      description: "Designing fast, accessible apps that shine on everyday Android phones and 3G/4G networks.",
      category: "Design",
      rules: "1. Share real usability wins. 2. Keep feedback actionable.",
      owner_id: "usr_zara",
    },
  ];

  for (const c of circles) {
    await db.run(
      `INSERT OR IGNORE INTO communities (id, slug, name, description, category, rules, owner_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      c.id,
      c.slug,
      c.name,
      c.description,
      c.category,
      c.rules,
      c.owner_id,
      now - 86400000 * 5
    );
    await db.run("INSERT OR IGNORE INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)", c.id, c.owner_id, now - 86400000 * 5);
    await db.run("INSERT OR IGNORE INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)", c.id, "usr_admin", now - 86400000 * 4);
    await db.run("UPDATE communities SET member_count = (SELECT COUNT(*) FROM community_members WHERE community_id = ?) WHERE id = ?", c.id, c.id);
  }

  await db.run(
    `INSERT OR IGNORE INTO posts (id, author_id, community_id, content, post_type, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    "pst_welcome",
    "usr_admin",
    null,
    "Welcome to Elsku! 🚀 A fast, zero-noise social platform built for mobile-first communities. Turn on Data Saver in the header anytime to cut bandwidth, explore Circles, post polls, or share 24h Stories. #Elsku #Welcome #BuildInPublic",
    "text",
    now - 3600000 * 6,
    now - 3600000 * 6
  );

  await db.run(
    `INSERT OR IGNORE INTO posts (id, author_id, community_id, content, post_type, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    "pst_amara_1",
    "usr_amara",
    "cir_tech",
    "Just tested Elsku on a 3G connection in Kano — the feed loaded in under a second with Data Saver on. Lightweight web apps + edge SQLite is the future for emerging markets! #NaijaTech #WebPerf #Elsku",
    "text",
    now - 3600000 * 4,
    now - 3600000 * 4
  );

  await db.run(
    `INSERT OR IGNORE INTO posts (id, author_id, community_id, content, post_type, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    "pst_poll_1",
    "usr_zara",
    "cir_design",
    "Quick community poll: What matters most to you in a daily social app? #UX #ProductDesign",
    "poll",
    now - 3600000 * 2,
    now - 3600000 * 2
  );

  await db.run(
    `INSERT OR IGNORE INTO posts (id, author_id, community_id, content, post_type, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    "pst_tunde_1",
    "usr_tunde",
    "cir_creators",
    "Dropping a new behind-the-scenes breakdown tonight on how we shoot crisp vertical shorts on a mid-range Android phone with natural window light. Who wants the checklist? 🎬✨ #Creators #Filmmaking",
    "text",
    now - 3600000 * 1,
    now - 3600000 * 1
  );

  await db.run("INSERT OR IGNORE INTO polls (id, post_id, question, expires_at) VALUES (?, ?, ?, ?)", "pol_1", "pst_poll_1", "What matters most to you in a daily social app?", now + 86400000 * 7);
  await db.run("INSERT OR IGNORE INTO poll_options (id, poll_id, label, position) VALUES (?, ?, ?, ?)", "opt_1", "pol_1", "Fast & low mobile data usage", 0);
  await db.run("INSERT OR IGNORE INTO poll_options (id, poll_id, label, position) VALUES (?, ?, ?, ?)", "opt_2", "pol_1", "Chronological / transparent feed", 1);
  await db.run("INSERT OR IGNORE INTO poll_options (id, poll_id, label, position) VALUES (?, ?, ?, ?)", "opt_3", "pol_1", "Tight-knit Communities (Circles)", 2);
  await db.run("INSERT OR IGNORE INTO poll_options (id, poll_id, label, position) VALUES (?, ?, ?, ?)", "opt_4", "pol_1", "Short videos & Stories", 3);
  await db.run("INSERT OR IGNORE INTO poll_votes (poll_id, option_id, user_id, created_at) VALUES (?, ?, ?, ?)", "pol_1", "opt_1", "usr_amara", now - 1800000);

  const tags = ["elsku", "welcome", "buildinpublic", "naijatech", "webperf", "ux", "productdesign", "creators", "filmmaking"];
  for (let i = 0; i < tags.length; i++) {
    const hid = `tag_${i + 1}`;
    await db.run("INSERT OR IGNORE INTO hashtags (id, tag, post_count) VALUES (?, ?, 1)", hid, tags[i]);
    const pid = i < 3 ? "pst_welcome" : i < 5 ? "pst_amara_1" : i < 7 ? "pst_poll_1" : "pst_tunde_1";
    await db.run("INSERT OR IGNORE INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)", pid, hid);
  }

  await db.run("INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)", "usr_amara", "pst_welcome", now - 3000000);
  await db.run("INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)", "usr_zara", "pst_welcome", now - 2500000);
  await db.run("INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)", "usr_tunde", "pst_amara_1", now - 2000000);

  await db.run(
    "INSERT OR IGNORE INTO comments (id, post_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)",
    "cmt_1",
    "pst_amara_1",
    "usr_zara",
    "Love this! Sub-second loads on 3G make such a huge difference for everyday users.",
    now - 1500000
  );

  await db.run(
    "INSERT OR IGNORE INTO stories (id, author_id, content, bg_color, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    "sty_1",
    "usr_admin",
    "Welcome to Elsku Stories! Tap to view, post yours, and they auto-expire in 24 hours.",
    "#4f46e5",
    now + 86400000,
    now - 1800000
  );
  await db.run(
    "INSERT OR IGNORE INTO stories (id, author_id, content, bg_color, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    "sty_2",
    "usr_amara",
    "Shipping v1 of our zero-cost social stack today from Kano 🚀",
    "#0d9488",
    now + 86400000,
    now - 900000
  );
}
