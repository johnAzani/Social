import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DB_PATH = process.env.KORA_DB_PATH || path.join(process.cwd(), "data", "kora.db");

let dbInstance: DatabaseSync | null = null;

export function newId(prefix = ""): string {
  const raw = crypto.randomBytes(10).toString("hex");
  return prefix ? `${prefix}_${raw}` : raw;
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

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  initSchema(db);
  seedIfEmpty(db);
  dbInstance = db;
  return db;
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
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
      role TEXT NOT NULL DEFAULT 'user', -- 'user' | 'moderator' | 'admin'
      is_verified INTEGER NOT NULL DEFAULT 0,
      is_private INTEGER NOT NULL DEFAULT 0,
      is_suspended INTEGER NOT NULL DEFAULT 0,
      data_saver INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      user_agent TEXT DEFAULT '',
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS follows (
      follower_id TEXT NOT NULL,
      following_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (follower_id, following_id),
      FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blocked_users (
      blocker_id TEXT NOT NULL,
      blocked_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id),
      FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS muted_users (
      muter_id TEXT NOT NULL,
      muted_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (muter_id, muted_id),
      FOREIGN KEY (muter_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (muted_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS communities (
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
    );

    CREATE TABLE IF NOT EXISTS community_members (
      community_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member', -- 'owner' | 'moderator' | 'member'
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (community_id, user_id),
      FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      community_id TEXT,
      content TEXT NOT NULL DEFAULT '',
      post_type TEXT NOT NULL DEFAULT 'text', -- 'text' | 'image' | 'video' | 'short' | 'voice' | 'poll'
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
    );

    CREATE TABLE IF NOT EXISTS hashtags (
      id TEXT PRIMARY KEY,
      tag TEXT NOT NULL UNIQUE COLLATE NOCASE,
      post_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS post_hashtags (
      post_id TEXT NOT NULL,
      hashtag_id TEXT NOT NULL,
      PRIMARY KEY (post_id, hashtag_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (hashtag_id) REFERENCES hashtags(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS likes (
      user_id TEXT NOT NULL,
      post_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reposts (
      user_id TEXT NOT NULL,
      post_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      user_id TEXT NOT NULL,
      post_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      parent_id TEXT,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS polls (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL UNIQUE,
      question TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS poll_options (
      id TEXT PRIMARY KEY,
      poll_id TEXT NOT NULL,
      label TEXT NOT NULL,
      position INTEGER NOT NULL,
      FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS poll_votes (
      poll_id TEXT NOT NULL,
      option_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (poll_id, user_id),
      FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE,
      FOREIGN KEY (option_id) REFERENCES poll_options(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stories (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      content TEXT DEFAULT '',
      media_url TEXT DEFAULT '',
      media_mime TEXT DEFAULT '',
      bg_color TEXT DEFAULT '#6366f1',
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS story_views (
      story_id TEXT NOT NULL,
      viewer_id TEXT NOT NULL,
      viewed_at INTEGER NOT NULL,
      PRIMARY KEY (story_id, viewer_id),
      FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
      FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversation_members (
      conversation_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      last_read_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (conversation_id, user_id),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      media_url TEXT DEFAULT '',
      media_mime TEXT DEFAULT '',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      actor_id TEXT,
      type TEXT NOT NULL, -- 'like' | 'comment' | 'follow' | 'repost' | 'mention' | 'message' | 'system'
      entity_id TEXT DEFAULT '',
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      uploader_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_path TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (uploader_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL,
      target_type TEXT NOT NULL, -- 'post' | 'user' | 'comment'
      target_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open', -- 'open' | 'resolved' | 'dismissed'
      created_at INTEGER NOT NULL,
      FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      action TEXT NOT NULL,
      target_type TEXT DEFAULT '',
      target_id TEXT DEFAULT '',
      details TEXT DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backup_records (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      status TEXT NOT NULL,
      telegram_message_id TEXT DEFAULT '',
      summary TEXT DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_posts_author ON posts(author_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_community ON posts(community_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_stories_expires ON stories(expires_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
  `);
}

function seedIfEmpty(db: DatabaseSync) {
  const row = db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number };
  if (row.c > 0) return;

  const now = Date.now();
  const demoPass = hashPasswordSync("KoraDemo123!");

  const users = [
    {
      id: "usr_admin",
      username: "kora",
      email: "admin@kora.social",
      display_name: "Kora Official",
      bio: "Your voice, your circle, zero noise. Built for speed, low data, and real communities.",
      location: "Lagos & Global",
      website: "https://kora.social",
      role: "admin",
      is_verified: 1,
    },
    {
      id: "usr_amara",
      username: "amara_dev",
      email: "amara@kora.social",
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
      email: "tunde@kora.social",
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
      email: "zara@kora.social",
      display_name: "Zara Mensah",
      bio: "Product designer obsessed with accessible, fast web apps that work on 3G networks.",
      location: "Accra, Ghana",
      website: "",
      role: "user",
      is_verified: 1,
    },
  ];

  const insertUser = db.prepare(`
    INSERT INTO users (id, username, email, password_hash, display_name, bio, location, website, role, is_verified, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const u of users) {
    insertUser.run(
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

  // Follows
  const insertFollow = db.prepare("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)");
  insertFollow.run("usr_amara", "usr_kora".replace("usr_kora", "usr_admin"), now - 500000);
  insertFollow.run("usr_tunde", "usr_admin", now - 400000);
  insertFollow.run("usr_zara", "usr_amara", now - 300000);
  insertFollow.run("usr_amara", "usr_zara", now - 200000);

  // Communities (Circles)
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

  const insertCircle = db.prepare(`
    INSERT INTO communities (id, slug, name, description, category, rules, owner_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertMember = db.prepare(`
    INSERT INTO community_members (community_id, user_id, role, joined_at)
    VALUES (?, ?, ?, ?)
  `);

  for (const c of circles) {
    insertCircle.run(c.id, c.slug, c.name, c.description, c.category, c.rules, c.owner_id, now - 86400000 * 5);
    insertMember.run(c.id, c.owner_id, "owner", now - 86400000 * 5);
    insertMember.run(c.id, "usr_admin", "member", now - 86400000 * 4);
  }

  // Posts
  const insertPost = db.prepare(`
    INSERT INTO posts (id, author_id, community_id, content, post_type, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  insertPost.run(
    "pst_welcome",
    "usr_admin",
    null,
    "Welcome to Kora! 🚀 A fast, zero-noise social platform built for mobile-first communities. Turn on Data Saver in the header anytime to cut bandwidth, explore Circles, post polls, or share 24h Stories. #Kora #Welcome #BuildInPublic",
    "text",
    now - 3600000 * 6,
    now - 3600000 * 6
  );

  insertPost.run(
    "pst_amara_1",
    "usr_amara",
    "cir_tech",
    "Just tested Kora on a 3G connection in Kano — the feed loaded in under a second with Data Saver on. Lightweight web apps + edge SQLite is the future for emerging markets! #NaijaTech #WebPerf #Kora",
    "text",
    now - 3600000 * 4,
    now - 3600000 * 4
  );

  insertPost.run(
    "pst_poll_1",
    "usr_zara",
    "cir_design",
    "Quick community poll: What matters most to you in a daily social app? #UX #ProductDesign",
    "poll",
    now - 3600000 * 2,
    now - 3600000 * 2
  );

  insertPost.run(
    "pst_tunde_1",
    "usr_tunde",
    "cir_creators",
    "Dropping a new behind-the-scenes breakdown tonight on how we shoot crisp vertical shorts on a mid-range Android phone with natural window light. Who wants the checklist? 🎬✨ #Creators #Filmmaking",
    "text",
    now - 3600000 * 1,
    now - 3600000 * 1
  );

  // Poll for pst_poll_1
  db.prepare("INSERT INTO polls (id, post_id, question, expires_at) VALUES (?, ?, ?, ?)").run(
    "pol_1",
    "pst_poll_1",
    "What matters most to you in a daily social app?",
    now + 86400000 * 7
  );
  const insertOpt = db.prepare("INSERT INTO poll_options (id, poll_id, label, position) VALUES (?, ?, ?, ?)");
  insertOpt.run("opt_1", "pol_1", "Fast & low mobile data usage", 0);
  insertOpt.run("opt_2", "pol_1", "Chronological / transparent feed", 1);
  insertOpt.run("opt_3", "pol_1", "Tight-knit Communities (Circles)", 2);
  insertOpt.run("opt_4", "pol_1", "Short videos & Stories", 3);

  db.prepare("INSERT INTO poll_votes (poll_id, option_id, user_id, created_at) VALUES (?, ?, ?, ?)").run(
    "pol_1",
    "opt_1",
    "usr_amara",
    now - 1800000
  );

  // Hashtags
  const tags = ["kora", "welcome", "buildinpublic", "naijatech", "webperf", "ux", "productdesign", "creators", "filmmaking"];
  const insTag = db.prepare("INSERT INTO hashtags (id, tag, post_count) VALUES (?, ?, 1)");
  const insPostTag = db.prepare("INSERT INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)");
  tags.forEach((t, i) => {
    const hid = `tag_${i + 1}`;
    insTag.run(hid, t);
    const pid = i < 3 ? "pst_welcome" : i < 5 ? "pst_amara_1" : i < 7 ? "pst_poll_1" : "pst_tunde_1";
    insPostTag.run(pid, hid);
  });

  // Likes & comments
  db.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)").run("usr_amara", "pst_welcome", now - 3000000);
  db.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)").run("usr_zara", "pst_welcome", now - 2500000);
  db.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)").run("usr_tunde", "pst_amara_1", now - 2000000);

  db.prepare("INSERT INTO comments (id, post_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)").run(
    "cmt_1",
    "pst_amara_1",
    "usr_zara",
    "Love this! Sub-second loads on 3G make such a huge difference for everyday users.",
    now - 1500000
  );

  // Active 24h Stories
  const insStory = db.prepare(`
    INSERT INTO stories (id, author_id, content, bg_color, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insStory.run(
    "sty_1",
    "usr_admin",
    "Welcome to Kora Stories! Tap to view, post yours, and they auto-expire in 24 hours.",
    "#4f46e5",
    now + 86400000,
    now - 1800000
  );
  insStory.run(
    "sty_2",
    "usr_amara",
    "Shipping v1 of our zero-cost social stack today from Kano 🚀",
    "#0d9488",
    now + 86400000,
    now - 900000
  );
}
