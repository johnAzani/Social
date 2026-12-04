# Kora — Project Progress & TODO Tracker

## Phase 1 & 2: Product Intelligence & Architecture
- [x] Evaluate specification & identify architectural risks
- [x] Research & document zero-cost infrastructure (Cloudflare Workers/Pages + D1 + R2 + optional Telegram archive)
- [x] Design relational SQLite/D1 schema & indexes
- [x] Design REST API & security model
- [x] Document competitive advantage & growth strategy (`docs/ARCHITECTURE.md`)

## Phase 3: Foundation
- [x] Initialize Next.js 15 (App Router) + TypeScript + Tailwind CSS + PWA manifest
- [x] Build SQLite database layer (`src/lib/db.ts`) with full schema, indexes & seed data
- [x] Build Auth system (`scrypt` hashing, `HttpOnly` cookie sessions, rate limiting)
- [x] Build Auth UI (Login, Register)
- [x] Build Responsive Mobile + Desktop App Shell (Dark/Light mode, Data-Saver toggle)
- [x] Build User Profiles (view, edit, follow, block, message)

## Phase 4: Core Social Features
- [x] Post creation (text, images, video, voice audio, polls, hashtags)
- [x] Media upload pipeline with magic-byte validation & safe serving (`/api/media/upload`, `/api/media/[id]`)
- [x] Home Feed (For You ranking algorithm, Following, Trending, Bookmarks)
- [x] Interactions (Like, Comment, Repost, Bookmark, Poll Vote, Share)
- [x] Follow / Unfollow / Block
- [x] Search (Users, Posts, Hashtags, Communities)

## Phase 5: Advanced Features
- [x] Stories (create, view, 24h backend expiration, viewer tracking)
- [x] Shorts / Video Feed (data-saver aware)
- [x] Private Messaging (conversations, messages, smart polling)
- [x] Notifications (in-app feed, unread badge, mark all read)
- [x] Communities / Circles (create, join/leave, community feed)

## Phase 6: Administration, Moderation & Backup
- [x] Report system (posts, users, comments)
- [x] Admin Dashboard (platform stats, reports queue, suspend/unsuspend users, audit logs)
- [x] Telegram optional backup & alerting service (`src/lib/telegram.ts`)

## Phase 7 & 8: Testing, Optimization & Launch Audit
- [x] Automated end-to-end API workflow test suite (`tests/api-e2e.mjs` — 13/13 passed)
- [x] Production build & TypeScript check (`npm run build` — 0 errors, 119 kB First Load JS)
- [x] Live preview server running and verified

## Mobile UX Polish (July 2026)
- [x] Android hardware **Back** button is deactivated at Home while signed in — a `koraGuard` history entry is parked above the login/redirect page and re-armed on every `popstate`, so the user can never be bounced back to the Google login screen (Back closes an open chat first, then walks back through in-app pages).
- [x] **Log out** removed from the Profile page and moved to the **last item in Settings** (`Data & Account`), with a **"Log out of Kora?"** confirmation dialog (Cancel keeps the user signed in) so accidental taps can be cancelled.

## Stories / Status (December 2026)
- [x] **My Status merged into the upload circle** — my own active 24h status no longer appears as a separate item in the status list. The first circle is now "My Status" (green gradient ring around my avatar + a small **+** badge to post another) and it opens my own status; with no status it stays the dashed "Add Story" button.
- [x] **One circle per author** — stories are grouped per person (latest avatar, chronological playback) instead of one circle per story.
- [x] **Full-screen story viewer** — progress segments, tap left third = previous / right two-thirds = next, image & video support, author header, 24h expiry.
- [x] **"Seen by" list for my own status** — new `GET /api/stories/[id]/views` (author-only, 403 for anyone else) returns `viewers[]` with name, `@username`, avatar and `viewed_at`. My status footer shows `👁 N views · See who viewed`, opening a bottom sheet listing every viewer in reverse-chronological order; tapping a viewer opens their profile.
- [x] Own views are never recorded for my own status (view POST is skipped for the author).

## Status management (December 2026)
- [x] **Edit my status** — `PATCH /api/stories/[id]` (author only, 403 for others, 410 once expired). The story designer doubles as the editor: it opens prefilled with the existing text, background colour and photo, and saves with "Save Changes".
- [x] **Delete my status** — `DELETE /api/stories/[id]` (author only), removes the status and its view records instantly, behind a "Delete this status?" confirmation dialog ("Keep it" is the default). Deleting one of several statuses keeps you browsing the rest; the last one closes the viewer.
- [x] **Manage menu** — my own status now has a `⋯` button in the viewer header: Edit status · See who viewed · Delete status.
- [x] Inline error text in the editor for failed saves (no silent failures).

## Status navigation (December 2026)
- [x] **Move between statuses**: tap the **right side** of the screen (or the **›** chevron) for the next status, the **left side** (or **‹**) to go back.
- [x] **Continuous playback** — reaching the end of one person's statuses flows straight into the next person's in the status bar, and only closes after the last one (WhatsApp behaviour). Opening "My Status" plays only your own statuses.
- [x] Progress segments are now per person, and the header shows `2/3` position within that person's statuses.

## Chat picker fix (December 2026)
- [x] **"You're not following anyone yet" was wrong** — `GET /api/users/me/following` selected `u.verified`, but the schema column is `is_verified`, so the query threw and returned **500**. The Chat picker swallowed the error and rendered the empty-following message. Fixed to `u.is_verified AS verified`; the endpoint now returns `200` with your followed people, so New Chat / New Group list them.
- [x] The picker no longer hides failures: it shows a loading state, and on a real error shows the message with a **Try again** button instead of claiming you follow nobody.
- [x] Regression test added to `tests/api-e2e.mjs` (step 4b) asserting the followed user appears in `/api/users/me/following`.

## Comments rework — Instagram-style (December 2026)
- [x] **Feed no longer renders comment threads.** A post shows at most **one** preview line — *“View all N comments”* (when N > 1) plus the **latest** comment (`@username text`, 2-line clamp). The inline *“Add a comment…”* box was removed: comments open from the comment icon or the preview line. The preview is always the newest comment, so it changes as people comment.
- [x] **Dedicated comments sheet** (`src/components/CommentsSheet.tsx`, full-screen on mobile): read, **like/unlike** (heart + count, optimistic), **reply** (one level of nesting, “Replying to @user” composer state), **edit** own comment (`PATCH`, shows an “edited” marker), **delete** own comment behind a *“Delete this comment?”* confirm — post authors and admins may also delete. Loading, error + retry and empty states included.
- [x] **API**: `GET /api/posts/[id]/comments` now returns `like_count`, `liked_by_me`, `edited_at` and `parent_id`; `POST` validates `parent_id` belongs to the post and notifies both the post author and the parent-comment author; new `PATCH/DELETE /api/comments/[id]` and `POST /api/comments/[id]/like`; new `comment_likes` table + `comments.edited_at` migration.
- [x] **Feed API** returns `latest_comment`, `latest_comment_username`, `latest_comment_name` for the single preview.
- [x] E2E suite extended (step 5b): comment create → reply → like/unlike → edit → feed preview → delete.

## Group profile (December 2026)
- [x] **Tapping a group header opens the group profile** (WhatsApp behaviour) — previously only 1-on-1 headers were tappable. A `›` on the group title hints that it opens.
- [x] New `GroupInfoSheet` (`src/components/GroupInfoSheet.tsx`): group avatar, name (rename inline, admins), participant count, description, participant list with **admin** badges and last seen, **Add participants** (search people you follow, multi-select), **Remove** (admins, confirm), **Exit group** (confirm, logs “X left the group”).
- [x] **API**: `GET/POST /api/conversations/[id]/members`, `DELETE /api/conversations/[id]/members/[userId]`, `PATCH /api/conversations/[id]` (rename/description, admins only).
- [x] **Schema**: `conversation_members.is_admin`, `conversations.description`, `conversations.created_by`; group creators become admin and existing groups auto-promote a member if they have none; if an admin leaves, the next member is promoted.
- [x] Removing the last member deletes the group and its messages. E2E step 11b covers group info, rename and leave.
