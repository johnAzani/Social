# Kora — Zero-Cost, Mobile-First Social Media Platform

> **Your voice, your circle, zero noise.**

Kora is a full-stack, zero-cost-to-launch social media platform engineered for speed, low mobile data usage (including 3G/Android devices), and sustainable scaling on free-tier edge infrastructure.

## Key Features Implemented
- **Accounts & Security**: One-tap **Google Sign-In (OAuth 2.0)**, email/password register & login, `scrypt` salted password hashing, SHA-256 `HttpOnly` sessions, sliding-window rate limiting, password change, data export, and account deletion.
- **Content & Media**: Text posts, image/video/voice uploads with magic-byte validation, interactive polls, `#hashtags`, and Circle-targeted posts.
- **Transparent Multi-Tab Feed**: *For You* (zero-AI-cost weighted ranking algorithm), *Following*, *Trending*, *Shorts & Video*, and *Bookmarks*.
- **24-Hour Stories**: Create and view temporary stories with automatic backend expiration cleanup and viewer tracking.
- **Communities (Circles)**: Create, join/leave, and filter feeds by topic-based communities.
- **Private Messaging**: 1-on-1 conversations with smart polling (battery & data friendly) and block protection.
- **Notifications & Search**: In-app notifications with unread badge, real-time search across users, posts, communities, and trending hashtags.
- **Data-Saver Mode & Dark/Light Theme**: Built-in Data Saver toggle in the header & user settings.
- **Admin & Moderation Console**: Server-enforced admin role, platform stats, report queue, user suspend/unsuspend, audit logs, and optional Telegram backup archive.

## Live Production
- Deployed on **Cloudflare Workers + D1 SQLite**: [https://kora-social.tagme-int.workers.dev](https://kora-social.tagme-int.workers.dev)

## Quick Start (₦0 Local / Self-Hosted)
```bash
npm install
npm run build
npm run start
```
Open `http://localhost:3000`.

### Demo Accounts (Seeded in SQLite)
- **Regular user**: `amara_dev` / `KoraDemo123!`
- **Admin user**: `kora` / `KoraDemo123!`

## Run End-to-End API Tests
```bash
npm run test:api
```

## Documentation
- Architecture, Free-Tier Limits, ER Diagram, Security & Growth Strategy: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Development Progress & Roadmap: [`docs/PROGRESS.md`](docs/PROGRESS.md)
