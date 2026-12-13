# Elsku — Architecture Decision Document & System Design

> **Platform Name:** Elsku  
> **Tagline:** *Your voice, your circle, zero noise.*  
> **Mission:** A fast, mobile-first, data-efficient, zero-cost-to-launch global social media platform engineered for low-end Android devices and inconsistent networks while delivering a world-class modern experience.

---

## 1. Specification Evaluation & Architectural Weaknesses Identified

Before writing code, we evaluated the full specification and identified 6 critical architectural risks:

1. **Free-Tier Exhaustion & Vendor Lock-In**: Relying on Firebase or Supabase risks sudden paywalls (connection limits, pause-on-inactivity, egress fees).
   - *Mitigation*: Standard SQLite schema running on **Cloudflare D1** in production and local SQLite in dev/self-hosted, with a thin DB adapter so migrating to Turso, LibSQL, or PostgreSQL later requires zero business-logic rewrites.
2. **Real-Time Messaging on Free Serverless**: Serverless HTTP functions cannot hold persistent WebSockets without paid tiers or Durable Objects limits.
   - *Mitigation*: Honest, reliable **smart polling (adaptive interval: 3s active chat, 15s background, paused when tab hidden)** + optimistic UI updates. Zero fake WebSocket claims; upgrades cleanly to Cloudflare Durable Objects WebSockets when revenue justifies it.
3. **Media Bandwidth & Storage Costs**: Uncompressed user uploads destroy free storage and user mobile data plans.
   - *Mitigation*: Client-side image compression (Canvas WebP/JPEG resize before upload), strict server-side MIME + magic-byte validation, file size caps (Images: 5MB, Audio/Voice: 5MB, Video: 25MB), and **Cloudflare R2** (0 egress fees!).
4. **Telegram Misuse Risk**: Using Telegram as a primary database or storing private DMs/passwords violates privacy and hits rate/file limits.
   - *Mitigation*: Telegram is strictly an **optional, asynchronous secondary archive & ops alerting layer** (system logs, security alerts, DB backup snapshots, anonymized moderation audit alerts). Disabling Telegram has zero impact on core platform operation.
5. **End-to-End Encryption (E2EE) Honesty**: Claiming E2EE without a full Signal-protocol key exchange is dishonest and dangerous.
   - *Mitigation*: Private messages are encrypted in transit (HTTPS/TLS) and access-controlled server-side by conversation membership. We explicitly document this as *server-side private messaging*, not E2EE.
6. **Feed Cold-Start & Spam**: A pure chronological feed feels empty to new users; a pure like-count feed gets gamed by spam.
   - *Mitigation*: Multi-tab feed (**For You**, **Following**, **Trending**, **Shorts**) powered by a transparent, zero-AI-cost weighted ranking formula combining freshness decay, engagement diversity (comments & reposts weighted higher than likes), follow affinity, and spam/duplicate dampening.

---

## 2. Zero-Cost Infrastructure & Free-Tier Limits (Verified)

| Layer | Service | Free Tier Allowance | Hard Limits / Upgrade Trigger |
|---|---|---|---|
| **Frontend & API** | **Cloudflare Pages / Workers** | 100,000 requests/day, unlimited bandwidth on Pages | $5/mo Workers Paid when >100k API req/day |
| **Database** | **Cloudflare D1 (SQLite)** | 5 GB storage, 5M rows read/day, 100k rows written/day | $5/mo Workers Paid includes 25B reads/mo |
| **Media Storage** | **Cloudflare R2** | 10 GB storage/mo, **0 egress fees**, 1M Class A ops, 10M Class B ops | $0.015/GB/mo beyond 10 GB |
| **Ops & Backup Archive** | **Telegram Bot API** (Private Channels) | Free, unlimited messages | 50 MB upload / 20 MB download via Bot API, ~30 req/sec global, ~20 msg/min per channel |
| **Local / Self-Hosted** | **Node.js + SQLite + Local Disk** | ₦0 (runs on any machine or free VPS) | Bounded only by local disk |

**Total Launch Operating Cost: ₦0 / $0 per month.**

---

## 3. Telegram Supplementary Archive Architecture

Telegram is integrated via `src/lib/telegram.ts` as a **pluggable, non-blocking ops & backup layer**:

| Channel | Env Variable | Purpose |
|---|---|---|
| System Logs | `TELEGRAM_LOG_CHANNEL_ID` | Critical server errors & startup events |
| DB Backups | `TELEGRAM_BACKUP_CHANNEL_ID` | Scheduled SQLite/JSON backup snapshots (<50MB) |
| Media Archive | `TELEGRAM_MEDIA_CHANNEL_ID` | Optional backup copy of public media assets |
| Security Alerts | `TELEGRAM_ALERT_CHANNEL_ID` | Brute-force spikes, admin actions, high-priority reports |

**Strict Safety Rules:**
- Never stores passwords, session tokens, or private DM contents.
- Bot token and channel IDs live exclusively in server environment variables.
- If `TELEGRAM_BOT_TOKEN` is unset, all archive calls become safe no-ops.
- Metadata (`telegram_message_id`, `telegram_channel_id`) is recorded in `backup_records`.

---

## 4. Database ER Diagram (SQLite / D1 Compatible)

```
users (1) ──────< (N) sessions
  │
  ├──< (N) posts ──────< (N) post_media
  │          │
  │          ├──< (N) comments
  │          ├──< (N) likes
  │          ├──< (N) reposts
  │          ├──< (N) bookmarks
  │          ├──< (N) post_hashtags >── (1) hashtags
  │          └──< (1) polls ──< (N) poll_options ──< (N) poll_votes
  │
  ├──< (N) follows (follower_id -> following_id)
  ├──< (N) stories ──< (N) story_views
  ├──< (N) notifications
  ├──< (N) conversation_members >── (1) conversations ──< (N) messages
  ├──< (N) community_members >── (1) communities ──< (N) posts
  ├──< (N) blocked_users / muted_users
  └──< (N) reports / audit_logs / backup_records
```

All tables use `TEXT` UUIDs/nanoids, `INTEGER` Unix timestamps (ms) for fast indexed range queries, `FOREIGN KEY ... ON DELETE CASCADE`, and composite unique indexes to prevent duplicate likes, follows, reposts, bookmarks, and poll votes.

---

## 5. Security Model

- **Password Hashing**: Node `crypto.scryptSync` with 16-byte random salt + timing-safe comparison (`crypto.timingSafeEqual`). Zero plaintext passwords.
- **Sessions**: Cryptographically random 32-byte hex tokens stored hashed (SHA-256) in `sessions` table, delivered via `HttpOnly`, `SameSite=Lax`, `Path=/` cookies.
- **Rate Limiting**: In-memory sliding-window rate limiter on auth, posting, uploads, and messaging endpoints.
- **Input Validation**: Strict server-side validation on all API routes (length limits, username regex, MIME + magic-byte checks for uploads).
- **Authorization**: Every mutating endpoint verifies session + resource ownership or `role === 'admin'`.
- **XSS / SQLi Protection**: 100% parameterized SQL queries; React auto-escaping; security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).

---

## 6. Competitive Advantage & Growth Strategy

1. **Data-Saver Mode First**: Explicit toggle in Settings & Header that disables video autoplay, loads compressed thumbnails, and shows estimated data saved — a killer feature for Nigerian & emerging-market Android users.
2. **Voice + Text + Shorts + Circles in One Lightweight PWA**: No need to install 4 heavy apps (200MB+ each); Elsku is an installable <2MB PWA.
3. **Transparent Feed Controls**: Users choose *For You*, *Following*, *Trending*, or *Shorts* without dark patterns.
4. **First 100 → 1,000 Users**:
   - Seed campus/tech/creator Circles (e.g., *Lagos Tech*, *Naija Creators*, *Campus Life*, *Global Builders*).
   - Shareable public post & profile links with OpenGraph previews so every shared post brings organic signups.
   - Invite-a-friend referral tracking in user profiles (non-spammy).

---

## 7. Phased Development Roadmap

- **Phase 1 & 2**: Architecture, DB schema, API design, security model (`docs/ARCHITECTURE.md`) ✅
- **Phase 3 (Foundation)**: Next.js + TypeScript + Tailwind PWA, SQLite DB + migrations, Auth (register/login/logout/me/settings), User profiles, Responsive Mobile + Desktop shell.
- **Phase 4 (Core Social)**: Posts (text, image, video, voice, polls), Feed ranking (For You / Following / Trending), Likes, Comments, Reposts, Bookmarks, Follows, Search & Hashtags.
- **Phase 5 (Advanced)**: 24h Expiring Stories, Vertical Shorts/Video Feed, Private Messaging, Notifications, Communities (Circles).
- **Phase 6 (Safety & Admin)**: Block/Mute/Report, Admin Dashboard (stats, user moderation, report queue, audit logs, Telegram backup trigger).
- **Phase 7 & 8 (Optimization & Audit)**: Data-saver mode, dark/light mode, automated end-to-end API & workflow tests, live preview verification.
