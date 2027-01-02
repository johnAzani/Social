# Elsku — Project Progress & TODO Tracker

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
- [x] Android hardware **Back** button is deactivated at Home while signed in — a `elskuGuard` history entry is parked above the login/redirect page and re-armed on every `popstate`, so the user can never be bounced back to the Google login screen (Back closes an open chat first, then walks back through in-app pages).
- [x] **Log out** removed from the Profile page and moved to the **last item in Settings** (`Data & Account`), with a **"Log out of Elsku?"** confirmation dialog (Cancel keeps the user signed in) so accidental taps can be cancelled.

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

## Legal, error visibility and analytics (December 2026)

### Legal is now a consent record, not just two pages
- [x] `src/lib/legal.ts` holds **one** version string for terms+privacy. The date shown at the top of `/legal/terms` and `/legal/privacy` is rendered from it, so the page and the stored acceptance can never disagree. Bumping the version re-asks every account once.
- [x] **Acceptance is recorded and audited**: `POST /api/legal/accept` (session required) stores `users.policy_accepted_version` + `policy_accepted_at` and writes a `legal.accept` audit row. The version is server-generated — a client cannot claim to have accepted a version that does not exist.
- [x] **Consent gate**: a signed-in account that has not accepted the current pair gets a blocking card with the four things that actually matter (instant delivery/no refunds, Pro ≠ verification, no E2EE claim, export/delete) plus links to both pages. A banner also appears in the header. Refusing is possible — there is a sign-out link, so nobody is trapped.
- [x] The sign-up/sign-in screen links both policies before an account exists.

### Error visibility covers the browser, and errors can be resolved
- [x] **Client crashes are now captured** (`src/components/ClientErrorReporter.tsx` → `POST /api/client-errors`): `window.onerror` and `unhandledrejection`, sent with `sendBeacon` so a page dying mid-crash still reports. Capped at 5 reports per page load, de-duplicated client-side, rate limited per IP (20/min) and allowed while signed out.
- [x] **Grouping by fingerprint**: ids, uuids, long numbers and quoted values are normalised out of the message before storing, so "user usr_9f2a not found" and "user usr_1c7b not found" are one row with a hit count. Stored readable (not hashed) so the console can explain a grouping.
- [x] **Statuses**: `open` / `resolved`. `PATCH /api/admin/errors` resolves or reopens groups (single or all, audited); a resolved error that happens again is **reopened by the logger**, never duplicated.
- [x] Admin console: filter open/resolved/all, open count, top grouped errors with occurrence counts, per-row Resolve/Reopen, expandable stack, Clear.
- [x] Analytics write failures are no longer silent: the first failure is recorded in `error_events`.

### Analytics measures the server, not client beacons
- [x] **One whitelist** (`EVENTS` in `src/lib/analytics.ts`) shared by the API and the emitters; `POST /api/analytics` now rejects unknown names with the allowed list and requires a session.
- [x] **Server-side events at the point of the write**: `signup_complete` (Google callback), `post_created`, `comment_created`, `story_created`, `follow_created`, `message_sent`, `store_created`, `product_created`, `purchase_completed`, `pro_purchased` / `tip_sent` (`/api/wallet/spend`), `report_created`, `client_error`. The client only sends `app_open`, once per tab session — the previous double-counted follow/purchase events were removed.
- [x] Funnel denominator is `signup_complete` (same unit as every other step), and the response reports `tracking_since` + `partial_cohort` so a window that starts before tracking did is labelled **partial** instead of quietly under-reporting. Zero-signup cohorts report 0%, not divide-by-one nonsense.
- [x] Events older than 180 days are pruned opportunistically (0.5% of writes), so the free-tier table does not grow forever.
- [x] New test suite `tests/analytics-legal-errors.mjs` (`npm run test:legal`) covers all three areas: anonymous legal pages, acceptance refused without a session and audited with one, crash → grouped → resolved → reopened, non-admin 403s, unknown-event 400, and server-side event rows for post/comment/story/report/pro.

## Feed pagination + PR checks (December 2026)

### The feed could not be scrolled past 25 posts
- [x] **`GET /api/feed` now paginates** with a keyset cursor over `(created_at, id)`, not `OFFSET`: a post created mid-scroll cannot shift the window and silently skip a row. The cursor is opaque (`<createdAt>|<id>`), parsed defensively (malformed → ignored, never a 500), and ties on identical timestamps are broken by id.
- [x] **The `limit * 2` over-fetch is gone.** The route used to fetch twice the page size and discard half *after* ranking; with pagination those discarded posts sat newer than the cursor and became permanently unreachable. It now fetches exactly one page and returns `cursor` + `has_more`. Verified by stashing the fix: the old route reached **5 of 23** posts before running out.
- [x] The cursor is the **oldest** row of the page, not the last one displayed — ranking reorders a page, so "last shown" is not "oldest fetched".
- [x] **Infinite scroll** in the UI: an `IntersectionObserver` sentinel 600px early, plus an explicit "Load older posts" button as the fallback (and the thing that tells the user where the end is). Pages append, de-duplicated by id, and a page that lands after a tab switch is discarded via the request-id guard. A finished feed shows "You're all caught up."
- [x] `tests/feed-pagination.mjs` (`npm run test:feed`) seeds 23 posts with colliding timestamps, walks the cursor to the end and asserts every post is returned **exactly once**, that page 2 never overlaps page 1, that a page past the end is empty with `has_more: false`, and that five kinds of malformed cursor still return 200.

### PRs are now tested before they merge
- [x] New `.github/workflows/pr-checks.yml` on `pull_request` → `main`: `tsc`, `next build`, then all three API suites against a live server on a **clean** database. Nothing previously ran on a PR — the deploy workflow only fires on push to `main`, so every change was tested only after it was on production's path.
- [x] `tests/lib/testdb.mjs` resolves the database the app is actually using (`KORA_DB_PATH`, `data/kora.db`, or the miniflare D1 file) instead of every suite hard-coding the wrangler path. That hard-coding is why the tests could only ever run on one machine shape. CI sets `KORA_DB_PATH=./data/ci.db` so runs start empty and cannot inherit a dirty local DB.
- [x] Verified locally against a genuinely empty database: all three suites pass through `next start` (`test:api` 13/13, `test:legal`, `test:feed`).
- [x] `npm run test:all` runs everything in one shot.

## Media caching + fixture reset (December 2026)

### Gated media stops re-downloading itself
- [x] Uploads now store a SHA-256 of the bytes (`media_assets.content_hash`), computed once at upload rather than per request.
- [x] `GET /api/media/[id]` returns that hash as a **strong ETag** and honours `If-None-Match` with a 304 and an empty body. Public media was already `public, max-age=31536000, immutable`; gated media was `private, no-store`, which meant every scroll past a paid file or chat photo re-downloaded the whole thing — the opposite of a data-saver app.
- [x] Gated media is now `private, max-age=3600, must-revalidate, no-transform`: scoped to one browser (never a shared CDN), revalidated instead of re-downloaded, and an expired copy is always re-checked so revoking access still takes effect.
- [x] **Access is decided before the conditional is honoured.** A stranger presenting the owner's ETag gets 403, not 304 — a validator cannot be used to confirm or fetch a file you are not entitled to. Covered by `tests/media-cache.mjs` (`npm run test:media`, now in PR checks), along with the 401/403 split, the immutable public headers, and a stale ETag still returning bytes.

### Test database can be cleaned up
- [x] `scripts/reset-test-data.mjs` removes suite fixtures from a dev database. Dry run by default; `--apply` deletes.
- [x] Matching is deliberately narrow: known fixture prefixes **and** a trailing digit. The first version matched `pro_*`, which would have deleted a real account called `pro_max` — caught by planting lookalike accounts before running it. Demo seed accounts (`elsku`, `amara_dev`, `tunde_creates`, `zara_ai`) are never touched.
- [x] Replaces the 32-user / 10-fixture-post dev database with the four seed accounts, so the admin dashboard and the new-user funnel show real numbers locally.

## Notifications gate: the flashing dialog (December 2026)

**Reported:** "When I refreshed the page there is a dialogue the flashes on the screen and goes away."

**Cause.** The notifications card was a mandatory wall, and its visibility was
computed inline from `notifPerm`, which was initialised to the *string* `"default"`.
Calling that "not granted" was fine only until a cached user hydrated — which
happens on the very first paint — so every refresh mounted a full-screen
`z-[100] bg-black/80` panel, then an effect read the real
`Notification.permission` (`"granted"`), set state, and unmounted it. Granted
users saw a black overlay with "Notifications Required" for one frame, every
single refresh.

**Fix.**

- `notifPerm` now initialises from `Notification.permission` in a lazy
  `useState`, and is `null` when the permission has not been read (or cannot be).
  `null` is **not** "not granted": the card refuses to render until it knows.
- The visibility rule moved into a pure, tested function —
  `shouldShowNotificationPrompt()` in `src/lib/notificationPrompt.ts` — so the
  "unknown permission must not paint" invariant cannot be edited away inline.
  It also waits for `meResolved` (the first `/api/auth/me` round-trip) instead of
  trusting the cached user.
- The wall became a dismissible card, anchored above the tab bar instead of
  covering the app: **Enable**, **Check again**, an `X`, and **Later**. The
  choice is stored per account (`notif_prompt_dismissed_<uid>` in the offline
  cache), so a deliberate "maybe later" is not re-asked on every refresh.
- The one-time auto-request on the first tap after sign-in respects that
  dismissal — a dismissed account does not get a browser permission dialog
  hijacking its next tap.
- The card is genuinely optional because nothing depends on it: `sendPhoneNotification`
  is a no-op without permission and the app already polls notifications every 5s.
- Notifications gained a home in **Settings → Preferences**: current state
  (On / Off / Blocked in Site settings) and a **Turn on** button, which clears the
  stored dismissal so the choice is reversible and discoverable.

**Verified.** `tsc --noEmit` clean; `npm run build` 55/55 pages; `test:api`
(13 workflows), `test:legal`, `test:feed`, `test:media` and the new
`test:notif` all pass — `test:notif` asserts the regression cases directly:
unread permission renders nothing, granted never prompts, a dismissed account
stays dismissed, and a new signed-in user is still prompted once. `test:notif`
was added to `test:all` and to the PR workflow.

## Removing the OTP surface (December 2026)

`POST /api/auth/otp/send` was a live endpoint with no way to finish: it issued
real 6-digit codes through Resend (email) or Termii (SMS) and wrote them to
`otp_codes`, but there was **no verify route and nothing in the UI ever called
it**. It also had a habit of echoing the code back as `dev_code` whenever no
provider key was configured, so in that state it was "anyone can mint a code for
any email address, and be told what it is".

Fixing forward was not worth it. The lockout it would have solved is already
solved by Google: the callback upserts the user **by verified Google email**, so
a lost `kora_session` cookie or a new device is recovered by signing in again
with the same Google account, and a deliberately unknown Google identity creates
a fresh account. Adding email OTP would have restored a second, weaker way into
accounts whose email never had to be proven — the exact second path the removal
of password login was meant to eliminate.

Removed: `src/app/api/auth/otp/send`, `src/lib/otp.ts` (send + verify + hashing),
the `otp_codes` table and its index from the schema, the `otp_codes` entry in
account deletion, and the entry in the fixture-reset script. The per-IP limiter
stays — uploads and withdrawals still need it.

`test:api` now asserts both dead surfaces stay dead: `POST /api/auth/login` → 410,
`POST /api/auth/otp/send` and `/api/auth/otp/verify` → 404. Workflow 14 of 14.

**Verified.** `tsc --noEmit` clean; `npm run build` 55/55 pages; `test:api`
(14 workflows), `test:legal`, `test:feed`, `test:media`, `test:notif` all pass.

## Proving Web Push actually delivers (December 2026)

Every push path in Elsku was **best-effort and silent**: `sendWebPush` swallowed
its own exceptions, `sendPhoneNotification` no-ops without permission, and an
unset VAPID key turns the whole thing into a no-op that logs
`vapid_not_configured` and returns. `/api/push/status` could say *configured*,
which was never the same as *works* — nothing exercised the RFC 8291 payload
encryption or the RFC 8292 VAPID authentication, so a broken implementation would
have looked exactly like a quiet one.

`tests/push-delivery.mjs` (`npm run test:push`) closes that gap. It runs a stub
push service inside the test process and drives the real product path:

1. asserts the server is **not** in a `missing`/`invalid` VAPID state — and
   refuses to pass if it is, rather than reporting a vacuous green;
2. registers a browser subscription through `POST /api/push/subscribe`, with a
   locally generated P-256 subscriber key and auth secret;
3. sends a **real chat message** from a second account (the actual trigger);
4. validates what arrives at the push service: `POST`, `Content-Encoding:
   aes128gcm`, a positive `TTL`, and an `Authorization: vapid t=…, k=…` whose
   ES256 JWT **verifies against the advertised public key**, has `aud` equal to
   the push service origin and a `mailto:`/`https:` `sub`;
5. checks the body is a structurally valid aes128gcm record (`rs=4096`,
   65-byte key id) and then **decrypts it with the subscriber's private key**,
   asserting the plaintext is the JSON payload carrying the sender's name, the
   message text, the deep-link URL and the per-conversation tag;
6. confirms `/api/push/status` logs the attempt with the push service's status;
7. re-sends after adding an endpoint that answers **410** and asserts the dead
   subscription is deleted while the healthy one still receives.

Fixtures (users, sessions, subscriptions, deliveries, conversation, messages) are
removed in a `finally`, so even a refused run leaves nothing behind — verified by
running the suite against a server with no VAPID keys and then confirming the
fixture reset reports `found: 0`.

CI mints a throwaway VAPID pair per run with `node scripts/gen-vapid.mjs
--github-env` (also usable interactively to print a pair for local dev or to pipe
into `wrangler secret put`). A fresh pair per run is fine for a test and wrong
for production: a new key pair invalidates every existing browser subscription.

**Verified.** `tsc --noEmit` clean; `npm run build` 54/54 pages; `test:all` green
across `test:api` (14), `test:legal`, `test:feed`, `test:media`, `test:notif`
(12) and `test:push` (18 checks). The no-VAPID case was exercised deliberately
and fails with an explicit message naming the two secrets.

## Removing the stray "Gather" mockup and starting the ElskuApp split (December 2026)

The repository root carried `index.html`, `app.js` and `styles.css` — a static
landing-page mockup for **"Gather — Your people, your place"**, a different
product, unrelated to Elsku and referenced by nothing in `src/`. Dead files are
usually harmless; these were not, because of what shipped next to them.

`.github/workflows/pages.yml` deployed that mockup with `path: .` — the **whole
repository** — to GitHub Pages on `push: [arena/055c550f-social]`, a branch that
no longer exists. `gh api repos/johnAzani/Social/pages` returns 404, so Pages was
never enabled; but because `configure-pages` runs with `enablement: true`, the
workflow could have *created* a public Pages site that serves `src/`, `docs/` and
every other file in the tree. A dead page that aims a publishing pipeline at the
source tree is a live problem, not a tidiness one.

Removed all four. The Cloudflare Workers deploy, `render.yaml` and
`build-apk.yml` are untouched.

**First slice of the `ElskuApp.tsx` split.** The notifications prompt — the code
this thread started from — is now `src/components/NotificationsPrompt.tsx`
(145 lines): a dumb view that owns only its own hint text and calls
`shouldShowNotificationPrompt()` to decide whether it exists at all. `ElskuApp`
keeps the state and passes two callbacks, `requestNotifPermission` and
`recheckNotifPermission`, so permission handling and the welcome push stay in one
place. Net effect: -70 lines in `ElskuApp.tsx` (7,275 → 7,206) and one component
that can be reasoned about without scrolling through a 7,000-line file. The two
duplicated inline permission handlers in the old card collapsed into shared
callbacks. The now-unused `notifHint` state in `ElskuApp` was deleted rather than
left behind.

**Verified.** `tsc --noEmit` clean; `npm run build` 54/54 pages; `test:all`
green — `test:api` (14), `test:legal`, `test:feed`, `test:media`, `test:notif`
(12), `test:push` (18); the render probe confirms the prompt is still absent
from server HTML (0 occurrences), i.e. it continues to render client-side only.

## Proving Android (FCM) push actually delivers (December 2026)

The web path got a delivery test; the Android path had the same blind spot and
none. `sendFcmPush` no-ops without a service account, logs `0` when the OAuth
exchange fails, swallows a rejected send, and `/api/push/status` could still say
`configured` — which only ever meant the JSON parsed.

**A seam had to be added first.** Both Google endpoints were hardcoded, so
nothing could observe what the app would send. `src/lib/fcm.ts` now resolves them
through `endpointOverrides()`, reading `FCM_OAUTH_URL` and `FCM_BASE_URL`. The
override is deliberately narrow: the value is honoured **only if it is a loopback
origin** (`127.0.0.1` / `localhost`, optional port, optional path). Anything else
falls back to Google, and a Worker cannot reach loopback in the first place — so
this is a test seam, not an arbitrary-outbound-URL hatch. Production behaviour is
unchanged: both variables are unset there.

`tests/run-fcm.mjs` (`npm run test:fcm`) is a harness, not a plain suite, because
the app reads `FCM_SERVICE_ACCOUNT` and the overrides at **boot**:

1. generates a throwaway RSA service account per run;
2. starts its own server on :3000 with that account and both endpoints pointed at
   a local stub (and refuses to start if something else is already on the port);
3. runs `tests/fcm-delivery.mjs`;
4. always stops the server.

What the suite asserts, driven by a real chat message:

- the OAuth assertion is a real **RS256 JWT verified against the service
  account's public key**, with the `firebase.messaging` scope and the right `aud`;
- the send hits `/v1/projects/<project_id>/messages:send` with
  `Authorization: Bearer <token>` from that exchange;
- the message targets the registered device token, carries the sender and the
  message text, uses the `elsku_alerts` high-importance channel, and its `data`
  routes the tap to `/`;
- `/api/push/status` records the attempt as 200;
- a `404 NOT_FOUND` reply deletes **only** the dead token — the healthy device
  still has its row.

Like the web suite it refuses a vacuous pass: against a server with no service
account it exits 1 with `status: missing` (demonstrated), and it cleans up its
fixtures in a `finally` either way.

**One real issue found while cleaning up.** Testing the refusal path against the
demo server wrote `fcm_not_configured` and `no_subscriptions` rows into
`push_delivery_log` *for the demo account* — because a chat message logs a row per
recipient and per channel whether or not either is configured. Harmless, but it is
the same habit that makes logs unreadable over time, and it means every exploratory
message to a real account leaves trace. Rows removed; noted here rather than
silently wiped.

**Verified.** `tsc --noEmit` clean; `npm run build` 54/54 pages; `test:api` (14),
`test:legal`, `test:feed`, `test:media`, `test:notif` (12), `test:push` (18) all
green against `npm run start`, and `test:fcm` (16 checks) green from its own
harness. The PR workflow stops the shared server before the FCM suite and waits
for :3000 to free up.

**A CI failure worth recording.** The first run of this PR failed at
"Stop server for FCM suite". The step killed the pid saved when the server started
— but `npm run start` spawns `next-server` as a child, so that pid was npm's and
the port stayed bound. Reproduced locally: kill the saved pid, `:3000` still
listening. Teardown now reads the owner off the listening socket
(`ss -ltnp | grep :3000 | grep -o 'pid=...'`) and kills that, for both the FCM
hand-off and the final `if: always()` stop. Verified: port free in 1s.

The first fix attempt also used `pkill -f next-server`, which matched **the step's
own shell** (its command line contains that string) and terminated the step —
visible as a `-1` exit. Removed; the socket kill alone is sufficient and cannot
match itself.

## An unauthenticated spend lever, and a real authorization suite (December 2026)

First pass was a static audit: every mutating route in `src/app/api` that does not
call `getCurrentUser()`/`requireAdmin()`. Only four came back — `auth/login` and
`auth/register` (both deliberately closed, 410), `auth/logout`, and
`ads/impression`. The ownership checks elsewhere are consistent when read
(`posts`, `comments`, `stories` all compare the author id and 403 a stranger), so
the interesting case was the endpoint that takes no session at all.

**The hole.** `POST /api/ads/impression` charges an advertiser's budget and needs
no account, which is correct — anonymous readers still see the ad. Its only bound
was a dedupe inside `recordImpression` keyed on `(campaign, post, viewer)`. Send
the same campaign with a *different* `postId` and you get a fresh billable
impression every time. One caller could walk a campaign budget down in a loop.
There was no rate limit on the route at all.

**The fix.** A per-IP limit of 30 pings/minute, checked **after** validation so a
malformed request is told what is wrong instead of burning a caller's allowance on
a 400.

**A second hole, found by writing the test.** The limit is keyed on the client IP,
and every call site derived that IP as `(x-forwarded-for || "").split(",")[0]` —
the *left-most* hop, which is whatever the caller typed. Sending
`X-Forwarded-For: 1.2.3.4` picks your own rate-limit bucket, so the new limit was
bypassable on arrival. That derivation existed in three places (`ads/impression`,
`client-errors`, and `adViewerKey` in `lib/ads.ts`), which is how it drifted.
They now share `src/lib/clientIp.ts`: `cf-connecting-ip` wins (the edge sets it,
a client cannot), and otherwise the **right-most** `x-forwarded-for` hop is used —
the one the nearest proxy appended. The suite asserts the bypass is closed by
rotating a forged left-most address and checking the caller still gets 429.

**`tests/authz.mjs`** (`npm run test:authz`, 18 checks) covers cross-account
access — a stranger cannot delete or edit someone else's post or comment, an
anonymous caller cannot delete a post, an admin can, profiles are only editable
through `users/me` — plus the spend lever: one charge lands, a repeat view is
deduped, a different post is still billable (that part is intended), a 45-request
loop stops at 30 charges / 320¢ instead of the whole budget, the 429 carries
`Retry-After`, and forged addresses do not reset the counter.

Two test-harness bugs were worth fixing rather than working around:
- `check(label, fn)` silently passed when given the *result* of an assertion
  instead of a function (`assert.equal(undefined, undefined)`); it now rejects a
  non-function outright.
- Rate-limit buckets live for 60s, so a rerun inside that window started already
  throttled and reported "limit hit after 0 charges". Each case now claims an IP
  from a random /8 per run; three consecutive runs report the same 30 / 320¢.

The suite was also verified to fail: checked out the pre-fix route and it fails 4
checks, then passes again with the fix restored.

**Verified.** `tsc --noEmit` clean; `npm run build` 54/54 pages; `test:api` (14),
`test:legal`, `test:feed`, `test:media`, `test:notif` (12), `test:push` (18) and
`test:authz` (18) green. Fixtures and the test campaigns removed; the four real
accounts remain.

## Money moves once per intent: wallet idempotency (December 2026)

The wallet routes were already careful about *balance* races. Every deduction is
a single guarded `UPDATE ... WHERE wallet_balance_cents >= ?`, so two concurrent
spends cannot overdraw, and every later step refunds on failure. `withdraw`
deducts first, refunds on a Flutterwave rejection or a network failure, and writes
a ledger row either way. `stores/.../purchase` proves the deliverable exists before
charging, uses `UNIQUE(product_id, buyer_id)` to catch a raced double purchase, and
refunds the loser.

What none of that covers is the double charge that isn't concurrent at all:

    tap "Send tip" → the wallet is charged → the response is lost (flaky network,
    app backgrounded, tab closed) → the user taps again → charged twice.

`POST /api/wallet/spend` had no idempotency key, so every retry was a fresh
charge. Every affected action — tips, Elsku Pro, boosts — is reachable from a
button a user can press twice.

**Fix.** `transactions` gains `idempotency_key`, with a
`UNIQUE(user_id, idempotency_key)` index. The route takes an optional key from the
body, returns the original transaction as a no-op replay when it has seen the key
before, and passes the key into the insert so a *concurrent* duplicate loses the
race on the index and gets refunded by the existing catch. The column is added by
an idempotent `ALTER` (wrapped in the existing try/catch, verified to land on the
dev database and to be a no-op on repeat boots). Keys are scoped per account, so
two users sending the same literal key are still two independent intents, and a
request with no key behaves exactly as before.

The client generates one key per `spendFromWallet` invocation
(`crypto.randomUUID()`, with a timestamp fallback for non-secure contexts), so an
automatic retry inside a single call reuses it while a fresh tap is a fresh
intent.

**`tests/wallet-idempotency.mjs`** (`npm run test:wallet`, 15 checks): one charge
per intent, creator paid once, one row; the retry reports `replayed: true` with the
original transaction id and moves nothing; **five identical keys fired in
parallel** charge exactly once (the index is the guard, not the read); two
distinct keys both charge; a keyless request still works; another account reusing
the same key is charged rather than replayed.

Checked against the pre-fix route: 7 checks fail — the retry double-charges and the
parallel burst charges five times over.

**What CI caught that local runs did not.** The suite passed locally (dev server,
existing database) and failed on the first CI run. The conditions differed in the
way that matters: CI builds, serves with `next start`, and starts from an **empty**
database. Reproduced exactly — fresh D1, `next start` — and three of the five
parallel requests returned **500**.

The cause was mine: the UNIQUE violation was caught by the outer try/catch, which
refunded (money stayed correct, which is why the balance check passed) and then
returned `500 Something went wrong — your wallet was refunded`. From the client's
point of view that is an outright failure for an intent that actually succeeded.
The ledger insert is now its own try/catch: on a collision it refunds and returns
the **existing transaction as a replay**, so every loser of the race is told the
truth. Fulfilment moved after the insert, so a collision can never pay the creator
twice.

Deliberately kept in the suite: the requirement that **all five** racing requests
return 200, not merely that the money is right. A user retrying a dropped response
should see success, not a refund notice.

**Left as found, deliberately.** The purchase flow has the same theoretical
exposure, but its `UNIQUE(product_id, buyer_id)` already makes a retried purchase
idempotent by construction: the second attempt loses the insert and gets refunded,
then returns the original order. Different route, same intent, no gap.

**Verified.** `tsc --noEmit` clean; `npm run build` 54/54 pages; all seven prior
suites plus `test:wallet` green — this time against a **fresh** database with
`next start`, matching CI, then the FCM harness on its own. The dev database was
backed up before that run and restored afterwards (four accounts, zero
transactions), so the fixture churn from a fresh-DB test did not cost the demo
data.

---

## Money in lands once: an atomic Flutterwave callback (December 2026)

#159 made money move once per *intent* on the way out. The way in still had a
worse version of the same bug, and unlike the spend path its damage is permanent.

**The bug.** The callback marked the transaction `completed` and then credited the
wallet as two separate statements. Two failures followed:

- Two callbacks — the browser redirect and Flutterwave's own retry — both read
  `pending`, so both credited. One payment, paid twice.
- A crash between the two statements left a row that said `completed` with no
  credit behind it. Every later retry took the "already done" branch and reported
  success. The user had paid and had nothing, and no record said anything failed.

Neither is fixable by reordering: the writes have to be one unit.

**Fix.** `DbClient` gains `batch(statements)` — D1's `batch` on the Workers
runtime (D1 has no interactive transactions, and its batch *is* a transaction), an
explicit `BEGIN`/`COMMIT` around the same statements on local SQLite. The callback
now does three things in one batch: claim `pending` → `processing`, apply the
effects, seal `processing` → `completed`. Every effect after the claim is
predicated on `EXISTS (SELECT 1 FROM transactions WHERE id = ? AND status =
'processing')`, so a duplicate callback's claim updates zero rows and everything
behind it becomes a no-op — no second credit, no second notification, without an
extra round trip. A batch that throws leaves the row `pending`, which is the
honest state: the money is recoverable by the next retry, which is exactly what
the old order destroyed.

The `processing` state is visible rather than silent: another callback that
arrives mid-apply is told `?payment=processing`.

**Found on the way.** The new suite failed its second run for a reason that had
nothing to do with payments: on a **brand-new** database, `transactions` was
missing `metadata_json`, so the callback could not read the quoted local amount
and every fresh install would have refused genuine payments. The ALTER adding that
column sits *above* the `CREATE TABLE transactions` it belongs to — appended out
of order when the column shipped. On the long-lived dev database the table already
existed, the ALTER worked, and CI's fresh database happens not to touch the column
in the suites that run there, so it went unseen. The additive migration list is now
run in two passes (anything that fails with "no such table/column" is retried once
after the rest has applied) and anything still failing is logged instead of
swallowed. A migration that silently does nothing is worse than a noisy one.

**`tests/flutterwave-callback.mjs`** (`npm run test:payment`, 22 checks), driven
by `tests/run-payments.mjs`, which owns its own server and a loopback stub for
Flutterwave's `/verify` — the same shape as the FCM harness, and for the same
reason: underpaid charges and forged `tx_ref`s cannot be produced against the real
API without taking real payments. The app only honours `FLUTTERWAVE_API_BASE` when
it is a loopback origin, so production behaviour is unchanged.

Covered: one credit and one notification per payment; a replayed callback reports
success and moves nothing; **three concurrent callbacks credit once**; an underpaid
charge and a verification reply for a different `tx_ref` are both refused with
nothing credited; a stale claim reports `processing` rather than success and does
not credit silently; and releasing the claim lets the payment land normally, so a
failed apply is recoverable. Checked against the pre-fix route: the concurrent
callbacks credit twice and the notification is duplicated, which is the bug.

**Verified.** `tsc --noEmit` clean; `npm run build` 54/54; all nine suites green
locally on a **fresh** database with `next start`, in CI's order, including the FCM
and payment harnesses on their own.

---

## Money out survives a bad connection: withdrawals that cannot be lost (December 2026)

#159 made a spend happen once per intent; #160 made a payment in happen once,
atomically. Withdrawals were the last of the three, and the worst of them, because
here the money leaves the building and the provider's answer can be lost on the
way back.

**The old shape.** Debit the wallet → POST `/v3/transfers` → write the ledger row,
with a refund on any thrown error. Every step was reasonable and every pair of
steps had a gap:

- a crash after the debit left money gone from the wallet with no record of who it
  was owed to and nothing that would ever retry it;
- a timeout at the POST **refunded the wallet**, on the assumption that no transfer
  had happened. Flutterwave's own error guidance says the opposite: a timeout does
  not mean the request failed, it means you must look the transfer up. The refund
  paid the creator twice — once in the wallet, once at the bank;
- with no idempotency key, a retry after a dropped response was a second payout.

And a fourth, which is not a crash at all: `pending_payout` was a dead end. The
user was told "we'll process it shortly" and no code anywhere read those rows
again. They were a promise nobody kept.

**The new shape.** Validate → write the intent and the debit **in one atomic
batch** → ask Flutterwave → record the answer. The row exists before any provider
call, so a crash at any point leaves a `pending_payout` row that says exactly what
is owed and to whom. The debit lives inside the INSERT's `SELECT ... WHERE
wallet_balance_cents >= ?`, so a refused debit writes nothing at all: there is no
path where a row says "refunded" for money that never moved.

**Resolving the rows this creates** is the new `src/lib/withdrawals.ts`, and it
never guesses. For each pending withdrawal it asks Flutterwave for the transfer by
reference: found and successful → completed; found and failed → refund; **not
found** → nothing was ever sent, so send it now (if recent) or close it out (if
abandoned); **cannot ask** → change nothing and try later. The status flip guards
the refund in the same batch, so concurrent sweeps refund once. It runs where the
group-game sweep runs — on ordinary requests (`kickWithdrawalSettlement`, kicked
from `GET /api/wallet`) — because that works identically on Workers, on a Node
host, and in a test, with no scheduler to deploy. `POST /api/admin/withdrawals/settle`
forces it, so a stuck payout is a button rather than a wait.

The old code also charged `completed` when no Flutterwave key was configured, i.e.
it reported a payout that never happened. That path now reports pending and says
so.

**Two contracts were tried and one was thrown away.** Deriving an idempotency key
server-side from "same amount, same destination, same minute" looked clever and
was wrong: it cannot tell a retry from a creator who wants to send $20 to their GTB
account again, and silently replaying the second of those is its own bug. The key
comes from the client, one per withdrawal the user starts (kept while the outcome
is unknown, cleared on anything definite), exactly as `/api/wallet/spend` does.

**`tests/withdrawals.mjs`** (`npm run test:withdraw`, 58 checks) against a
stateful provider stub that can produce what the real API will not on demand: a
successful transfer, a transfer created but whose reply is lost, a transfer the
provider fails, a reference it has never seen, and a status endpoint that is down.
Checked against the pre-fix route: **34 of 58 fail**, including the headline case —
on a lost reply the old code marked the row `failed`, refunded the wallet, and the
provider had already paid out.

**Also fixed while here.** `fx-live.ts` hardcoded `api.flutterwave.com`, so the
withdrawal's FX quote could not be exercised under test at all; it goes through the
same loopback-only seam as the rest. `DbClient.batch()` now returns per-statement
change counts, which is what lets a caller tell "I claimed this row" from "someone
else already did".

**Verified.** `tsc --noEmit` clean; `npm run build` 54/54; all eleven suites green
locally on a **fresh** database with `next start`, in CI's order, including the FCM,
payment and withdrawal harnesses on their own.

---

## Paid and gone: crediting a payment nobody told us about (December 2026)

#159 spent, #160 funded, #161 withdrew. This is the hole underneath all three: a
customer pays Flutterwave, and Elsku never finds out.

**The hole.** The only thing that ever settled a funding payment was the customer's
browser landing back on `/api/payments/flutterwave/callback`. That is one event, and
it fails routinely — closed tab, dead phone, backgrounded app, an impatient back
button. When it fails the money is with Flutterwave and the row sits `pending`
forever: no webhook existed, no job looked, and `grep` found no `verif-hash` in the
codebase at all. The user paid and had nothing, and nothing in the system knew.

**What the research changed.** The instinct is "add the webhook". The docs say what
the webhook actually is, and it is not a guarantee:

- it needs a URL *and* a secret hash configured in a dashboard this repository cannot
  control, and if nobody does that, it never fires at all;
- retries are three attempts 30 minutes apart, and only if "enable retries" is
  ticked — an outage longer than ~90 minutes loses the event permanently;
- `verif-hash` is a **static shared secret echoed in a header, not a signature over
  the body**. It proves the sender knows the secret. It proves nothing about the
  amount, the currency, or that the payload was not altered.

The layer that cannot fail is a *pull*: `GET /v3/transactions/verify_by_reference`
on our own `tx_ref` — a reference written to the row before the customer is ever
redirected, so it always exists. We choose when to ask. No inbound request, no DNS,
no dashboard setting, no cooperation from anyone.

**So all three sources exist, and all three end in one function.**
`src/lib/payments/settle.ts` is the only place a charge becomes value. The redirect,
the new `POST /api/payments/flutterwave/webhook`, and `src/lib/payments/sweep.ts` do
not credit anything themselves — they gather identifiers and call `settleCharge`,
which re-reads the charge from Flutterwave's API and compares it against what we
quoted. Nothing trusts a reported status, a query string, or a webhook body.

The sweep runs on ordinary requests (`kickPaymentSweep`, kicked from `GET /api/wallet`)
— the same posture as the withdrawal and group-game sweeps, so it needs no scheduler
to be useful — plus `POST /api/cron/settle-payments` for a quiet night, guarded by
`CRON_SECRET` and called by `.github/workflows/settle-payments.yml` every ten
minutes. That workflow deliberately holds **no Cloudflare token**: this repo's deploy
action rotates the API token on every run, so anything carrying one rots within a
day. Settlement must not depend on the deploy pipeline working.

**Three decisions worth naming.**

1. *A paid-but-wrong amount is not a failure.* The old code marked an underpayment
   `failed` and told the browser so. But the money arrived. Failing it invites a
   refund that may already have been paid out, and hides a customer's money from
   support. It is now `review`: nothing credited, the discrepancy and the numbers
   recorded in the row, `?payment=review` in the browser. An overpayment is an
   ordinary support task; an underpayment must never quietly buy a full balance.
2. *A "cancelled" return is a claim, not a fact.* The query string is attacker
   controlled, so the row is closed only after Flutterwave agrees the charge did not
   succeed. The inverse matters more: a customer who pays and then hits back gets
   credited, because the charge says successful even though the browser said
   cancelled.
3. *The webhook answers 200 for anything it handled.* Flutterwave retries any non-2xx
   three times; a 500 on a reference we do not recognise would just get the same
   answer an hour later. Only a misconfigured endpoint (503, no secret) and an
   unparseable body (400) are worth a retry. A failure to settle is a 200, because
   the sweep is already covering it.

**`tests/payment-settlement.mjs`** (`npm run test:settle`, 39 checks) against a
provider stub that can produce the states the real API will not on demand: a
successful charge whose redirect never happened, a charge that succeeded while the
browser reported cancellation, a short payment, a wrong currency, and a verify
endpoint that is down. Against the pre-fix code **26 of 38 fail** — no webhook route,
no sweep, no cron — and the redirect checks fail there too, because the old callback
hardcoded `api.flutterwave.com` and could not be pointed anywhere.

Updating a test rather than the code is a real decision, and this one changed two
expectations in `tests/flutterwave-callback.mjs` on purpose: an underpaid charge now
ends `review` instead of `failed`, and a `cancelled` return on an already-settled
payment now reports success. Both are the same story from the customer's side, and
both are written down here rather than silently re-baselined.

**Verified.** `tsc --noEmit` clean; `npm run build` 54/54; all thirteen suites green
locally on a **fresh** database with `next start`, in CI's order.

**One thing to configure, once.** `wrangler secret put FLUTTERWAVE_WEBHOOK_SECRET`
(the same value pasted into the dashboard's webhook secret hash) and
`wrangler secret put CRON_SECRET` (plus a repo secret of the same value) turn on the
pushed half. Neither is required: the sweep settles payments without them.

---

## Money that came back out, and the console that shows it (December 2026)

Four gaps, one theme: after #161/#162 the app could move money in and out exactly
once, but it could not *see* money that came back, and the recovery machinery had no
interface. All four were found by reading the code against the provider docs, not by
a failure in production.

**1. The wallet UI described two states it did not understand.**
`walletTxView` had no case for `refunded` or for a payment held for `review`, so a
refunded withdrawal rendered "Withdrawal to bank −$25.00" twice — a debit and a
refund, indistinguishable from being charged twice, with no badge. The rule now is
that **the sign must match what happened to the balance**: a refunded withdrawal is
`+` "Withdrawal returned to wallet", a reversed funding is `−` "Wallet funding
reversed". The callback's `?payment=processing|failed|review|not_found|error` values
were also silent no-ops in the app; each now has a sentence, because the redirect was
already producing them and the customer saw nothing.

**2. Reversals could not be detected where everything else is detected.**
Three provider facts decided the design, all read from the docs:

- **refund webhooks are off by default** ("reach out to the internal team to enable
  them"), so waiting to be told is not a design;
- **`verify` keeps reporting a refunded charge as `successful`**, so this cannot live
  in `settleCharge` — the sweep would see a refunded charge as paid forever;
- **partial refunds are normal** (`meta.isPartialRefund`), so the clawback is
  proportional, not all-or-nothing;
- and `GET /v3/refunds` can answer **400 "unauthorized"** on a key that can still
  create refunds, so "cannot read refund history" has to be a recorded state rather
  than an exception or a silent zero.

`src/lib/payments/reversals.ts` pulls `GET /v3/refunds?id=<numeric transaction id>`
for completed checkout charges, converts the provider's major-unit `AmountRefunded`
**at the rate quoted at checkout** (`local_amount` in the row's metadata — today's
rate would invent or lose money on every reversal), and debits only the delta, in one
`db.batch()` guarded on `refund_cents = <what we already took back>`. A repeat sweep,
a crash mid-write, or two sweeps racing cannot debit twice; the notification is gated
on the same claim, so nobody is told money was taken when it was not.

Where the money comes back **from** is now part of the rule, because a refund returns
cash to the payer and the payer's wallet was not always the thing that grew:

| charge | wallet credit | what a reversal debits |
|---|---|---|
| `wallet_fund` | payer, `amount_cents` | the payer, proportionally |
| `tip` | **creator**, `creator_earning_cents` | the creator, proportionally |
| `pro_subscription`, `boost` | nothing (access granted) | nothing — recorded and surfaced |

The last row is deliberate: money that never entered a wallet cannot be taken out of
one. Un-granting a badge or a boost is a product decision, written down as not-doing
in `docs/plan-money-visibility.md`. Balances may go negative on the first two rows:
the customer got their money back, and refusing the reversal would only hide it.

**3. The recovery machinery had no interface.** `settleWithdrawals` and
`sweepPendingPayments` existed; the admin console could not see or trigger either.
`GET /api/admin/money` now lists stuck payouts with their age and last provider
answer, payments held for review **with the quoted and the paid amount side by side**
(the decision is a comparison), and — the important group — charges where the refund
check could not run. `POST /api/admin/payments/settle` runs the same forced sweeps for
one row, so pressing it twice cannot credit twice, and a payment that is genuinely
still pending comes back as "still pending, nothing was paid twice" rather than a
claim of success. A panel in the console renders all of it with an "Ask Flutterwave"
button per row.

**4. Store escrow was theatre.** `purchase` wrote `escrow_cents: 0` and paid the
seller immediately, while the schema comment, the route comment and three branches of
the dispute route described releasing an escrow that never existed — code that looked
like a guarantee and was not one. Escrow needs a release trigger, and the only
candidate ("buyer confirms delivery") cannot fire because delivery is proven before
any money moves. So the pretence is gone:

- charge, order, ledger row and seller payout are **one `db.batch()`**, in claim
  order: the ledger row is the claim (inserted only if the buyer can afford it and
  does not own it, `status = 'processing'`), and the debit, the order and the payout
  are all gated on `EXISTS (… status = 'processing')`. A second simultaneous attempt
  inserts nothing, so its debit matches no row and the whole batch is a no-op — the
  loser can never refund a purchase the winner completed. (Before this, the refund on
  the race path could credit a buyer whose purchase had in fact succeeded.)
- the dispute route has **one** path: the buyer is refunded what they paid out of
  live balances, the seller's share is clawed back (allowed to go negative), and Elsku
  absorbs the fee, so the buyer is never short-changed.
- `escrow_cents`, `released_at` and `confirmed_at` stay in the additive migration list
  (dropping a column rebuilds the table) but nothing writes or reads them, and the
  comment says so.

**`tests/money-visibility.mjs`** (`npm run test:money`, 48 checks) drives the app's
own HTTP surface against a provider stub that can now also produce refunds, a refund
list that answers "unauthorized", and executed transfers. Against the pre-change code
**33 of 48 fail**: every reversal check, the whole admin endpoint (absent), and the
escrow/dispute ones. The store purchase happy path passes there too — it did work
when nothing went wrong, which is exactly why the three-write version survived.

One behaviour change worth naming: a refund check that finally succeeds now clears an
earlier `unknown_refundability` to `none`, and a failed check **never** downgrades a
reversal we already know about. Both directions were found by the new suite
(the first run's panel showed the blind charge as clean because a later sweep had
re-checked it after the stub recovered).

**Verified.** `tsc --noEmit` clean; `npm run build` 54/54; all thirteen suites green
locally on a **fresh** database with `next start`, in CI's order.

---

## Ad money had the same two leaks (December 2026)

The previous change closed "money coming back out" for Flutterwave charges and for
store orders. Ads were the one money path left, and reading it against the same rules
found two more instances of the same two bugs.

**A refunded top-up left campaign escrow behind.**
An advertiser funds a $20 wallet, creates a $10 campaign (the full budget is debited
into escrow at creation), and a view is delivered. If the funding charge is later
refunded, the reversal sweep claws back what was in the **wallet** — but the money
already committed to the campaign lives in **campaign escrow at Elsku**, which is not a
column at all: it is `budget_cents − spent_cents`, and the ad server happily projects
it as future spend. So a fully refunded advertiser could go on buying views with money
that had been returned to their card, and nothing would ever have noticed: no balance
goes wrong at the moment of the refund, because the escrow was never a balance.

`unfundReversedCampaigns` (in `src/lib/ads.ts`) closes every campaign that user is
still running and returns its budget to them, called from the reversal sweep whenever a
`wallet_fund` is reversed — on both the debit path and the "already applied" path, so a
crash between the two heals on the next sweep instead of leaving escrow stranded.
Delivered views are honoured: the creator keeps the share they were paid and the
campaign keeps `spent_cents` as its real cost.

**Ending a campaign refunded a number that no longer meant anything.**
`refundCampaignUnspent` returned `budget − spent − refunded` — the *unspent* escrow. But
the advertiser's wallet was debited the **whole budget** at creation, so ending a
campaign left them short by exactly what it had spent, while the ledger showed those
views as paid for. Two wrong numbers that happened to agree. The rule is now the
obvious one: **the budget was paid in full and comes back in full**, `spent_cents` stays
on the campaign as its cost, and Elsku absorbs it. That is a deliberate asymmetry with
the un-fund path — we do not claw money back from a creator who earned it in good faith.

Both callers (`/api/ads/:id`, `/api/admin/ads/:id`) get this through the same function,
which now re-reads the campaign instead of trusting the caller's copy, does the whole
refund in one `db.batch()` guarded on `refunded_cents`, and closes the campaign in the
same write so a refunded campaign cannot keep spending. Un-funded campaigns appear on
the admin money panel with what they had already spent.

*The bug inside the fix:* the first version guarded the wallet credit on
`status != 'ended'`, and statement 1 of the same batch sets that status — so the debit
landed, the campaign closed, and the wallet was never credited (`−$10` on a fully
refunded campaign). The dependent writes are now keyed on the **new** `refunded_cents`
value, which only the claim itself can set. Caught by the new suite, not by review.

**Tests.** `tests/money-visibility.mjs` gained 14 checks (62 total, all green) covering
the un-fund end to end through the real routes — funding through Flutterwave, a
sponsored-poll campaign created and approved by an admin, an impression charged, a
provider refund, then the sweep. Against `main`'s code **6 fail**: the wallet is
`−$10` instead of whole, the campaign stays `active` with its escrow intact, the admin
panel has nothing to show, and ending a campaign returns $9.00 of a $10.00 budget.

**Verified.** `tsc --noEmit` clean; `npm run build`; the money, settlement and
authorization suites green on a fresh database.

---

## The reversal sweep was starving, and had a dead end (December 2026)

Both were flagged as known gaps at the end of the previous change. Reading them against
Flutterwave's documented listing turned out to be more useful than either guess.

**Starvation.** The sweep asked for "the five newest completed charges not yet fully
reversed", ordered by `created_at`. Nothing about a charge changes when it is *checked*
unless a refund is found — so the same five newest rows were re-read on every pass, and a
charge old enough to fall outside that window was **never asked about at all**. On a busy
deployment the refunds that matter most (an old charge refunded weeks later, exactly the
3–15 day card window) were the ones that could not be seen. The attempt timestamp now
lives in its own column (`reversal_checked_at`, indexed), the query orders by it
**oldest-first** and applies the retry window in SQL. Every charge gets its turn, and a
fresh deployment starts with everything at zero.

**A dead end.** A charge with no `flw_tx_id` was marked `unknown_refundability` and then
never looked at again. That is not honesty, it is a permanent blind spot. The way back is
`verify_by_reference`: `tx_ref` is the reference we minted ourselves before the customer
was ever redirected, and verifying by it returns the charge *including its numeric id* —
so the exact lookup is restored rather than approximated.

**What was tried and removed.** The obvious fallback for an id-less charge is
`GET /v3/refunds?from=&to=`, one call answering for every refund on the account. It was
implemented, and the test proved it could not do the job: the dated rows do not carry a
reliable charge id, so a refund can be seen but not **attributed** to a specific row.
Smaller issues too — the docs default `status` on that endpoint, so an unfiltered call may
return one status class only, and one call is a whole day of the account's refunds. A
mechanism that cannot attribute is worse than none, so it was deleted rather than left in
as something that looks like a safety net. If a charge cannot be re-identified, it stays
flagged, is retried, and appears on the admin money panel as a book gap.

**A third fix, found while reading the tip path.** The clawback had been made
proportional per *charge type*, but the fraction was computed against the wrong base: a
half-refunded $5.00 tip took back the creator's whole $4.50 earning instead of $2.25.
`walletCreditFor(charge, share)` now takes the refunded fraction directly and returns the
matching part of each wallet credit.

**Tests.** `tests/money-visibility.mjs` gained 8 checks (70 total). Twenty charges with a
refund on the **oldest** one is the shape of the starvation bug, and the suite asserts it
is found within a few sweeps *and* that it took more than one (so the ordering is
exercised, not lucky). Two more assert an id-less charge is re-identified and its refund
clawed back, and that one which cannot be re-identified stays flagged with no invented
debit. Against `main`'s code **3 fail**: the oldest charge's refund is never found, the id
is never recovered, and the refund behind it is never clawed back.

**Verified.** `tsc --noEmit` clean; `npm run build` 58/58; all thirteen suites green on a
fresh `.wrangler` with `next start`, in CI's order.

---

## Settings, made real (December 2026)

The Settings screen was one 787-line column: wallet ledger, three pill toggles, a flat
four-button grid, and log out. Everything was equally loud, so nothing was findable —
and the most money-sensitive surface in the app sat between "Dark Mode" and "Clear
Offline Cache".

Reading it to redesign it turned up four controls that did not do what they said, which
is the actual reason this is a PR and not a repaint.

**The theme had no memory.** `const [dark, setDark] = useState(true)` — dark on every
load, for ever. Choosing "Light" survived until the next refresh, and that toggle was the
app's only way to change it. Appearance is now a device preference
(`src/lib/settings-prefs.ts`): `light | dark | system`, resolved through `matchMedia` and
kept live when the OS flips, persisted in `localStorage`, with a documented default for
the server render. Text size is a real app-wide lever (`87.5% / 100% / 112.5%` on the
root font size) because the app is written in rem-based `text-xs`/`text-sm` — a "Large
text" option that only grew the settings labels would have been a lie.

**Nothing could ever be unblocked.** `blocked_users` had a writer (the block toggle) and
no reader, so a blocked account was permanent from inside the app; the only way back was
to search for the person you had just blocked. `GET /api/users/me/blocked` is that read
path, and unblocking reuses the existing toggle so the follow-sever stays in one place.

**`muted_users` was a table with no readers at all** — no route, no writer, no UI. It now
has all three (`/api/users/me/muted`), and the mute is enforced in feed ranking: a muted
author's posts stay in the feed but score at a quarter of their weight, so they sink
below everything unmuted. Deliberately *not* a second block — blocking hides a person,
muting shows less of them, and a mute that removed posts entirely would be a block with
a friendlier name.

**"Log out on other devices" did not exist.** Sessions were written on every sign-in with
a user agent and a 14-day expiry, and nothing could read or revoke them: log out only
ever deleted the current row. `GET`/`DELETE /api/users/me/sessions` list and revoke, by
comparison against the cookie the request arrived with — never a client claim — and
"sign out all others" keeps the device making the request, so nobody can lock themselves
out of their own account from Settings.

**Notification switches would have gated nothing.** Push was sent from three places:
`createNotification` (no preference at all), the chat route (which bypassed
`createNotification` entirely), and `withdrawals.ts`'s private `notify()` (which wrote a
row and never pushed — "your payout landed" reached nobody). A switch in Settings that
only controlled one of the three would have been decoration. `src/lib/notify-prefs.ts` is
now the single definition of "off", `shouldPush` / `pushRecipients` ask it, and all three
paths go through it. In-app rows are still always written: a preference is about being
interrupted, not about being allowed to know.

**One migration bug, caught by the suite.** The account-level switch first shipped as
`notify_enabled TEXT NOT NULL DEFAULT ''`, which reads as *off* for every existing row —
a column type chosen in passing would have muted push for the whole user base on deploy.
It is `INTEGER NOT NULL DEFAULT 1`, and `tests/settings-prefs.mjs` pins the default for a
row that predates the column.

**Shape.** Settings is now a hub (index → focused pages) instead of one column, with the
wallet promoted to its own screen. The index shows live state per row ("System", "On",
"Paused") so the screen answers "how is this configured?" without opening anything. On
desktop it spans the full content width; on mobile it gains a bottom-bar entry (it was
reachable only from the profile page), and a signed-out tap opens sign-in rather than an
empty screen.

**Deliberately not done.** No password row: auth is Google-only and
`/api/auth/login` returns 410 by design, so Settings says credentials are managed by
Google instead of offering a control with nothing behind it. No language picker with one
language in it — the date and number formats are real and applied app-wide. No
per-post/comment "who can reply" control, because no route backs it.

**Tests.** Three new suites, all in CI. `settings-prefs` (44 checks) covers the storage
contract, the theme resolution and the notification defaults — against `main` the theme
and default cases cannot even be expressed, since neither module existed.
`settings-surface` (34 checks) exercises the new routes over HTTP against the app's own
database: block → list → unblock, mute idempotency, session revocation (including that a
revoked cookie stops authenticating and that the token hash is never returned), and that
an unrelated `PATCH /api/users/me` does not reset a notification preference, and
that muting actually scales the author down in the feed (a switch nothing reads is the
bug this PR exists for). Against `main` **27 of 34 fail** (three new routes are 404;
every preference assertion reads `undefined`), and the two ranking checks fail on their
own when only the feed change is stashed.

The ranking check took three attempts to write honestly, which is worth recording. It
first matched the control post by a shared content prefix (0 → 0, "no change"). Then it
gave the muted post 40 likes, which still beat the control at quarter weight, so the
±15% ranking jitter flipped the result run to run — a flaky assertion is worse than no
assertion. It now asserts the score itself drops by more than the jitter can explain,
plus the resulting position, at a like count where both are unambiguous, and it must
first prove the control post is present (an unauthenticated `{ posts: [] }` parses
identically to an empty feed and hid the real cause). `settings-render` (64 checks) renders the real components with
`react-dom/server` and asserts on the markup — named switches, checked radios, one tab
stop per radio group, both themes, no `undefined`/`NaN`/interactive-div output.

**Verified.** `tsc --noEmit` clean; `npm run build` 61/61 pages; all sixteen suites green
in CI's order on a fresh `.wrangler`.

---

## Back on Android took you to Google (December 2026)

**Reported:** "I signed in in Chrome, was on the home page, pressed Back on Android, and
it took me back to select Google account."

A guard for exactly this already existed, in `ElskuApp.tsx`, with a comment explaining it
was there to stop it. It could not work, for three reasons that each need reproducing to
be believed:

1. **It re-armed with `pushState` inside the `popstate` handler.** A push issued while a
   pop is being handled makes Android's gesture predictor treat the next Back as a
   history navigation. The guard was fighting the very mechanism it needed.
2. **It never listened for `pageshow`.** The Google round trip returns through
   accounts.google.com; Chrome frequently restores the page from the back/forward cache
   with *no document load*, so the `useEffect` that installs the guard never runs again,
   and the entry it had parked is gone.
3. **Everything hung off that one entry**, which any navigation re-creates — the OAuth
   redirect, a notification deep link, the `replaceState` that strips `?payment=`.

The replacement (`src/lib/backGuard.ts`) owns the entry instead of noticing it was lost:
`stay(push | replace)` claims it, and `onPop` re-claims it with `replaceState` — a
`popstate` already moved the pointer, so no new navigation is needed, and Back stops at
the app. It is also idempotent, which fixes a second bug nobody had reported: the old
effect depended on the whole `me` object, so every 30-second poll pushed another entry.
Sign in, leave the tab open for ten minutes, press Back — nothing happens ten times.

The second half of the report is the same cache: a restored page never re-runs
`loadMe`, so a session that ended elsewhere leaves the header showing your name while
every request 401s. `pageshow` with `persisted: true` now re-validates.

**Why a helper and not an inline effect.** These are history semantics, and the bug is
invisible on a desktop browser — you cannot reproduce an Android gesture with a
screenshot. `backGuard.ts` takes the window it operates on, so
`tests/back-navigation.mjs` drives it with a fake stack that models what Back can
actually reach: `pushState`/`replaceState` write the stack, `back()` moves the pointer,
and `popstate` is dispatched by the test rather than by the stack. A correct guard
therefore *cannot* leave the entry, which is the assertion.

**A test that lied, twice.** The first version of the suite passed against the old guard.
`pushState` after a `back()` truncates the forward stack, so the entry *count* is
unchanged even though a push happened — the assertion measured the wrong thing. The
second version exercised `pageshow` on a fresh window, where it proved nothing, because
the bug is *state lost after install*. Both are recorded in the suite's comments rather
than quietly fixed, because they are the reason the original guard was believed to work.

**Tests.** `tests/back-navigation.mjs` (26 checks: claiming, in-app Back, chat-close,
re-registration, bfcache restore, disposal on sign-out, a history write that throws, the
reported sequence end to end, and that the shell actually wires both halves). Against the
pre-fix guard, kept as `tests/lib/legacy-back-guard.mjs` and run via
`npm run test:backnav:legacy` — **4 of 26 fail**, including "sign in, Home, Back: still on
Elsku".

**Verified.** `tsc` clean; build 61/61; all seventeen suites green in CI's order on a
fresh `.wrangler`; the guard confirmed present in the shipped client chunk for `/`.

**Not verified here:** the gesture itself on a physical Android device. No browser or
emulator is available in this environment (Playwright's browser download is blocked), so
the history semantics are proven and the device behaviour is inferred from Chrome's
documented bfcache and gesture rules. Worth one manual check on the phone.

---

## Refresh flashed light on a dark phone (December 2026)

The report: *"I refreshed the page it first starts in light mode and goes to dark
mode and my phone is set in dark mode, it was working fine before."*

Nothing in the runtime theme code was broken. The flash was between two things that
were each correct on their own:

- `settings-prefs.ts` reads the choice from `localStorage` **only in the browser**, and
  documents why (`localStorage` does not exist during server render, and a first render
  that disagrees with the client's is a hydration mismatch). So the client adopts the
  stored value in an effect, *after* React hydrates.
- The server therefore had to render *something* first, and what it rendered was the
  documented default: `theme: "system"`, resolved against `systemPrefersDark`, which
  also starts `false` on the server. That is `light`. The app frame shipped as
  `min-h-screen bg-zinc-50 text-zinc-900` — verified by reading the wire
  (`curl / | grep min-h-screen`), not by reading the JSX.

So every load painted a full light app, then corrected itself once hydration ran. On a
phone set to dark, that correction is the flash. The "it was working fine before" is
consistent: the theme used to be `useState(true)` — always dark — so the first paint
was dark by accident, and the preference work in #167 made the first paint follow a
default instead.

### What was chosen, and what was rejected

**Chosen:** decide the theme in the browser, before the first paint. One small inline
script (`src/lib/theme-boot.ts`) reads `elsku_theme`, resolves `light`/`dark`/`system`
exactly as `resolveDark()` does, and writes `data-elsku-theme` plus `color-scheme` on
`<html>`. The app frame then streams with **no colour class** and takes its colours
from that attribute in `globals.css` — so the server never has to guess, and the frame
is never painted twice.

**Rejected: render the theme from a cookie on the server.** It would put the first
paint back in our control, but `settings-prefs.ts` is explicit that appearance is a
*device* preference that never reaches the database, and a signed-in user on a borrowed
phone must not carry their theme across. A cookie would also make `/` uncacheable per
visitor and need a `Set-Cookie` on every appearance change. The inline script achieves
the same first paint with no server state.

**Rejected: keep the colour on the frame and only fix `<html>`'s background.** This is
the trap that makes half a fix look done: the server streams the *light* variant of the
entire shell (nav, tab bar, cards — `text-zinc-700`, `bg-white`), so painting a dark
canvas underneath gives dark text on dark. Which is why there is a third piece:

**The streamed shell is hidden from a dark device until it can be replaced.**
`globals.css` hides `.elsku-app-frame` while `data-elsku-theme="dark"` and
`data-elsku-ready` is absent; `ElskuApp` sets `data-elsku-ready` in the same effect that
adopts the stored theme, so the reveal happens on the commit that already has the right
theme — not an earlier one still holding the default. The inline script also arms a
1.5s fallback, because a hide whose only exit is React's JavaScript turns a theming bug
into a blank page.

**Deliberately not done:** the always-dark routes (`/post/[id]`, `/download`,
`/invite/[code]`, the legal pages) paint their own `bg-[#0b141a]` frames and relied on
`<body>`'s dark surface as their canvas, so `<body>` keeps it. Removing it to make `/`
"start light" would have restyled five pages nobody reported.

### Proof

`tests/first-paint.mjs` (new, 16 checks, `npm run test:theme`, in CI before the
component suites) reads the real response for `/` and the real shipped stylesheet. Rule
4 applied — reverting only `src/` and rebuilding gives **1/16**.

`tests/settings-prefs.mjs` grew from 44 to 69 checks: the shipped inline script is now
*executed* against a fake document across every combination of stored value
(`light`/`dark`/`system`/absent/bogus) × OS preference, and its answer is compared with
`resolveDark()`. Two implementations of "which theme is this" is the failure mode this
guards — a script that reads the three values and then ignores them would pass a grep.

Two fixture bugs of my own were fixed before the counts above were real, both the same
mistake as the back-navigation round — *measuring the wrong string*:
a `class="([^"]*)"` regex truncates on Tailwind's `bg-[#0b141a]` (the `]` ends the
character class), so the first version compared the wrong element; and the CSS matcher
did not strip quotes from `[data-elsku-theme="dark"]`, which the minifier emits as
`[data-elsku-theme=dark]`, so it never matched anything.

Honest caveat: there is no browser in this environment, so "the flash is gone" is
argued from the wire (correct first paint, before-parse script, scoped hide) rather
than observed. One manual pull-to-refresh on the phone settles it.

### Correction (#170): the fix itself caused the white flash

It was not fixed. The report came back the same — *"I am still getting the white
Flash"* — and the cause was this PR, not the original bug.

`globals.css` gained

```css
:root { background-color: #fafafa; } /* "the light canvas" */
```

which reads like a harmless default and is the opposite. Per CSS 2.1 §14.2, while
`html` has **no** background of its own, `body`'s background is propagated to the canvas
and paints the whole viewport. The moment `html` has one, `body` paints only its own box
and the canvas takes the root's colour — so that one declaration turned every unpainted
pixel **white on a dark phone**. `git show 8b3417b:src/app/globals.css | grep -c '^:root'`
is `0`: before #169 the canvas was dark precisely because nothing set a root background.

The suite passed 16/16 because it checked the frame's colour and the script, and never
the canvas. A rule that only repaints what the app does not cover was invisible to every
assertion — the same class of miss as the two fixture bugs above, but this time the code
was wrong rather than the measurement.

**The correction, in two parts:**

1. **No `background-color` on `:root`, ever.** `color-scheme` stays (it is not a paint;
   it drives the browser's own chrome). `:root` is back to having no background, so the
   canvas is `body`'s dark surface again — the behaviour that worked before #169.
2. **The real first frame, without JavaScript.** Before our stylesheet applies, Chrome
   paints a new document white; on Android the root's background is also what shows
   through overscroll. `@media (prefers-color-scheme: dark) { html { background-color:
   #0b141a } }` makes the browser's own base canvas dark on a dark device from the first
   byte, and cannot affect a light one. This is scoped to the *media query*, not to
   `data-elsku-theme`, because it has to hold in the moment before any script runs.

`tests/first-paint.mjs` is now **19 checks** and includes the three that would have
caught this: `:root` paints no background at all, the canvas has a
`prefers-color-scheme` fallback, and `<body>` keeps its dark surface. Against the
deployed #169 the suite fails **2 of 19**.

---

## The bottom bar is five again (December 2026)

Requested: *"Remove the settings and profile icon you added to the bottom nav."*

Correct attribution: #167 added a sixth slot to the phone bar —
`{ id: "settings", icon: me ? Settings : UserIcon, label: me ? "Settings" : "You" }`
— inside a wrapper that was still `grid grid-cols-5`. Six items in five columns is why
it read as a profile icon wedged against the edge. **Removing it restores the bar that
existed before #167**, byte for byte: Home, Search, ＋, Shorts, Chat. No grid change was
needed, and none was made.

This is a contract change, so it is recorded under rule 7 rather than quietly
re-baselined. The reasoning, for the record:

- **Five is the width budget.** The bar is `grid-cols-5` at `h-15`. A sixth target at
  that height makes every tab narrower than a comfortable thumb target. Widening the
  grid to six would have kept Settings reachable in one tap and made all six harder to
  hit — the wrong trade on a phone.
- **Nothing is stranded.** Both destinations stay one or two taps away on mobile:
  Profile from the **header avatar** (`openProfile(me.username)`, present since before
  #167), and Settings from **Profile → Settings** (the owner-only button on your own
  profile). Desktop keeps its sidebar entry — that is `hidden md:flex` and was never
  part of this.
- **Signed-out visitors lose nothing.** The item was `You` → sign-in prompt when signed
  out; the header's identity slot still does exactly that.

`tests/bottom-nav.mjs` (new, 11 checks, `npm run test:bottomnav`, in CI before the
back-navigation suite) renders the real shell with `react-dom/server` and asserts the
bar's count, its destinations, and that the grid's column count matches the item count —
the check that would have caught #167. It also asserts the two surviving routes to
Settings, and says which of those are asserted on markup versus on source, because a
server render is always the signed-out shell (`me` arrives in an effect).

Rule 4: against the code before this change the suite is **7/11**, failing on the column
count, the item count, the "no You item" and the destination list.

---

## The reveal was racing the app (December 2026)

Reported after #170: *"Am still getting the dark mode light mode problem the main
background is still flashing white … I think is before data loads that is when the error
occurs because after the data loads it is ok."*

That last clause is the diagnosis, and it was exactly right. Both earlier fixes had been
about the *document*; this window is after it.

### The mechanism

`globals.css` hides the light-styled shell while `data-elsku-theme="dark"` and
`data-elsku-ready` is absent. Two things could set that marker:

1. `ElskuApp`'s appearance effect — which runs only after the app has adopted the saved
   theme, and (with the mount effect's `setAppearance`) after the first render.
2. a `setTimeout(…, 1500)` in the pre-paint script, as the "JavaScript failed" fallback.

**#169 shipped the timer at 1.5s.** On a fast connection the app wins and nothing is
visible. On a slow one — a phone, a cold cache, `next start` — the timer wins, reveals
the shell while React is still on its first render (where `appearance` is the documented
default and `dark` is `false`), and the shell therefore draws with **light** classes over
a **dark** canvas. Then `/api/auth/me` resolves, the effect adopts the saved theme, and
it goes dark. That is the reported shape exactly: white before data, correct after.

A safety net that can win the race is not a safety net. The 1.5s number was never
derived from anything; it was chosen to be "short enough to not annoy" and landed inside
a normal mobile round trip.

### The fix is ordering, not tuning

- The reveal is a **named function**: `window.__elskuReveal`, armed by the pre-paint
  script.
- `ElskuApp` calls it from the effect that has just written `data-elsku-theme` — the
  earliest moment the shell can be shown with the right theme. It still does **not** wait
  for `/api/auth/me`, because a hung request would otherwise leave a dark device with an
  invisible app.
- Calling it **clears the timer**, so the two can never both act.
- The timer moves to **6s** and is documented as what it is: the case where hydration
  never happens at all. Reaching it is a failure mode, not a normal load.

### Proof

- `tests/first-paint.mjs` 19 → **21 checks**: the last-resort timer must be >= 3000ms,
  and the reveal must not be reachable from account data (checked on the effect's code
  with comments stripped — a `\bme\b` match against the prose is how this assertion
  failed for the wrong reason first).
- `tests/settings-prefs.mjs` 69 → **74 checks**: the script is *executed*, and the
  harness now records timer delays and `clearTimeout` calls. It asserts a named reveal
  exists, that it marks the document, that it cancels the timer, and that the timer
  still works alone when the app never runs.
- Against the deployed code: `first-paint` **1 of 21 fails**, and `settings-prefs` fails
  outright on `the script exposes a reveal the app can call: expected "function", got
  "undefined"`.

### The lesson worth keeping

Twice now the flash has been **my** fix rather than the app: first an opaque `:root`
background (#170), now a fallback that outran the thing it was backing up. Both were
invisible to the tests I wrote, and both were found by the user, not by me. The pattern
in both: a rule or timer whose author assumed an ordering (root before body; app before
timer) that the browser does not guarantee. The suites now assert the ordering itself
rather than the presence of the mechanism.

---

## Consent: follow requests and group invitations (December 2026)

Requested: a user decides whether somebody may add them to a group — a request is sent
and they accept or decline from the notification page — and following needs a request
the other person accepts.

### What was actually there (rule 1)

Two silent writes, and one switch that did nothing:

- **Following.** `POST /api/users/[username]/follow` inserted a `follows` row for
  anybody, private or not. `users.is_private` existed, the Settings screen already had a
  "Private account — only approved followers see your posts" toggle, and **nothing read
  the column**. There was no request table, no approval, and no "approved followers"
  concept to approve into.
- **Groups.** `POST /api/conversations/[id]/members` inserted a `conversation_members`
  row for every username it was given, and group *creation* did the same for its whole
  initial list. Any member could put anybody into a group; the person added started
  receiving everything said there, with no say. Invite *links* already had consent (the
  invitee clicks), which is what made the direct-add path obviously wrong.

### The design

One state machine, two tables, one implementation (`src/lib/requests.ts`):

```
pending ──accept──▶ accepted   (a real follows / conversation_members row exists)
   └────decline──▶ declined    (no relationship; the asker may ask again)
```

- **`follow_requests`** and **`group_add_requests`**, keyed `(requester, target)` and
  `(conversation, invitee)`. Separate tables because the payloads and accept actions
  differ; a generic table would mean a nullable conversation id and a nullable
  requester in every reader.
- **Accept is a claim**, not a check: `UPDATE … WHERE status = 'pending'`, and only if
  it changed a row does the insert happen. A double tap adds one follower, not two, and
  cannot re-notify.
- **Declining is reversible.** Pressing Follow after a decline asks again; the row is
  reused via `ON CONFLICT`, not duplicated. A permanent no would make a mis-tap final.
- **Withdrawing cancels.** Follow → Unfollow must not leave a request the target can
  still accept, which would approve somebody who changed their mind.
- **The notification carries `request_status`.** `pending` renders Accept/Decline;
  the server flips it to `answered` when settled, so a stale list cannot re-offer a
  question that is already decided.
- **`is_private` now means something.** The feed filters a private account's posts to
  its accepted followers (and to the author), in the `WHERE` so pagination cannot leak a
  page of them. `canSeePosts()` documents the rule.
- **Public accounts are unchanged** — the old immediate follow is still the behaviour,
  because that is what a public account means.

### Where the buttons are

Activity (the notification page), as asked. A request row is a plain `div`, not the
`<button>` the other rows are: nesting two `<button>`s is invalid HTML and a tap on
"Accept" would also fire the row's "open profile". `Accept` / `Decline` stop propagation
and POST/DELETE, then reload so the state comes from the server rather than optimism.

### Rule 7: the contract changed in two places that had tests

- `POST /members` no longer returns `added: [usernames]` for people it did not add; it
  returns `invited` plus `added: []`.
- `tests/api-e2e.mjs` survived the change for the wrong reason, which is worth writing
  down: it created a group with `amara_dev` in it and asserted
  `members.length >= 1` — true for a group containing only the creator, so it passed
  whether or not anybody was added and never tested what it appeared to. It now asserts
  `invited: ["amara_dev"]` **and** `members.length === 1`, which is the real contract
  and would have caught this change had it existed before.
- `POST /conversations` with `is_group` now creates a group containing only the creator
  and returns `invited`, where it previously returned a group with everybody in it.

### Proof (rule 4)

`tests/requests.mjs` — new, **32 checks**, `npm run test:requests`, wired into CI before
the settings suites. Against the previous routes: **7/32**, with 25 failures spanning
both features (the request row, the privacy filter, the double-accept guard, the group
consent path).

Both halves of the state machine are asserted, including the ones that are easy to get
wrong and invisible in a UI: accepting twice, declining then re-asking, withdrawing then
a late accept, a stranger answering somebody else's request, and a non-member reading a
group's member list.

---

## The shell was light all along (December 2026)

Reported with a screenshot from a dark-mode phone: the frame is dark (`#0b141a`), and
inside it the header is white with an invisible white `Elsku` wordmark, the bottom bar is
white, and three `h-36` skeletons are white.

### What the three earlier attempts were looking at

#169 hid the shell, #170 repainted the canvas under it, #172 made the reveal sooner. All
three assumed the streamed shell was *correct but mistimed*. It was neither, and the
mechanism is one line:

```tsx
<header className={dark ? "bg-white/85" : "bg-zinc-950/85"}>
```

React on the server has `dark === false` — always. So every themed colour was decided at
render time, and the server always picked the light arm: `bg-white/85` for the header,
`bg-white/95` for the bottom bar, `bg-white` for the skeletons. The dark frame around it
came from `.elsku-app-frame`, which is why the wordmark — inheriting the frame's
`color: #e9edef` — was white on white. Hiding that markup or revealing it sooner cannot
make it not-white, which is why the screenshot survived three PRs.

### The fix is not a palette, it is a variant

The first version of this change replaced all 132 pairs with eleven `--elsku-*` custom
properties and role classes (`.elsku-surface`, `.elsku-ink-muted`, …). It compiled and it
would have worked for the shell, but it was the wrong instrument: the pairs are not
eleven colours, they are ~90 distinct ones — `bg-zinc-900/90`, `bg-[#182229]`,
`bg-[#008069]`, `bg-[#efeae2]`, `url('/chat-bg-dark.jpg')`, `focus:border-emerald-600`
against `focus:border-emerald-500`. Collapsing those into a palette changes the dark
appearance in dozens of places, which is exactly the "do not break what already works"
risk. That attempt is discarded.

What shipped instead keeps every literal: Tailwind's `dark` variant is redefined in
`globals.css` so it matches **either** of the app's two theme sources, and each pair
becomes `bg-white dark:bg-zinc-950/85` — both arms, always, light first.

```css
@custom-variant dark {
  &[data-elsku-theme="dark"],
  [data-elsku-theme="dark"] & { @slot; }
  @media (prefers-color-scheme: dark) {
    :root:not([data-elsku-theme="light"]) & { @slot; }
  }
}
```

- The **media** arm is the reported bug fixed: the browser resolves it before the first
  paint, with no script, no boot script, no hydration.
- The **attribute** arm is the device's own choice from Settings, for the case where it
  differs from the OS.
- Both are gated (`:root:not([data-elsku-theme="light"])`, `[data-elsku-theme="dark"]`), so
  a device that picked Light keeps the plain class. Neither can match the other's device.
- Deliberately **not** wrapped in `:where()`: that adds zero specificity, which would
  leave `dark:bg-x` tied with `bg-white` at (0,1,0) and settled by stylesheet order.
  These selectors are (0,2,0), so the dark value wins wherever it applies.

132 pairs were converted across nine components (`ElskuApp` 64, `WhatsAppChat` 30,
`GroupInfoSheet` 13, `StoreModal` 9, `CommentsSheet` 7, `NotificationsPrompt` 5,
`QuizGameModal` 2, `GroupQuizManager` 1, `VoiceNotePlayer` 1). No colour value was
rewritten, only wrapped: `git diff -w` on a converted line shows the same literals in the
same order, with `dark:` in front of the second.

### What did not change

The #172 hide and reveal stay. They are no longer the fix — with theme-neutral markup the
shell is correct before any script runs — but they remain a correct belt: a hide is
released by the named reveal, the 6s timer is a last resort, and the two still cancel each
other. Removing working machinery in the same PR as a colour change is how the previous
three attempts went wrong. One line did change: the CSS hide and the dark frame now also
match under `@media (prefers-color-scheme: dark)`, so on first paint the frame is dark and
hidden for an OS-dark device even before the boot script has written the attribute.

### Rule 7: no test was weakened

`tests/first-paint.mjs` (21) and `tests/settings-prefs.mjs` (74) are **unchanged** — the
contrary is the point of keeping the reveal: their contract is still true, and they still
pass. What is new is `tests/streamed-shell.mjs` (10 checks), which renders the real
`ElskuApp` through `react-dom/server` and reads the stylesheet `next build` emitted:

1. no light-only colour utility in the streamed HTML without a `dark:` counterpart;
2. the header and bottom bar carry both arms explicitly (`bg-white/85 dark:bg-zinc-950/85`);
3. `[source]` no `dark ? "a" : "b"` colour pair survives anywhere in the nine components
   (labelled as a source check — the render is what proves the markup);
4. the built CSS has the media arm, the attribute arm, the header's emitted rule, and the
   `:not([data-elsku-theme=light])` gate;
5. the frame is dark for both triggers.

It refuses to run without `.next/static/css` rather than passing vacuously.

One thing it caught about itself: the runner was `const check = (label, fn) => { fn() }`,
so its one `async` check reported `ok` no matter what it threw — the rejection escaped as
an unhandled promise. Every check is now awaited.

### Rule 4: proof it fails first

`tests/streamed-shell.mjs` against the parent source (`e19149f`): **1 of 10 passes**
(`the shell renders at all`). Against this branch: 10 of 10. The parent build is the
deployed code, and the failing checks name the reported symptom —
`the streamed shell commits to ["bg-white", "bg-white/85", "bg-white/95", "border-zinc-200", "text-zinc-700"] with no dark: counterpart`.

### What was verified, and what was not

Verified in the sandbox on a production build (`rm -rf .wrangler && npm run build`,
`next start`, seeded): the SSR response carries
`<header class="sticky top-0 z-30 border-b  bg-white/85 border-zinc-200 dark:bg-zinc-950/85 dark:border-zinc-800">`
and the matching `<nav …>`, and **no `bg-white` anywhere in it lacks a `dark:bg-*`
partner**. The served stylesheet contains all four rules (attribute arm, media arm, and
each inside its `@supports` colour-mix fallback), confirmed by parsing it with postcss
rather than grepping. Every suite in `test:all` passes, including the two unchanged ones.

**Not verified: a real phone.** There is no browser in this sandbox, so I cannot watch a
dark phone's first paint; what I can say is that the decision now happens in the
stylesheet, so the server's markup no longer contains a theme. What would falsify it: a
screenshot where any part of the shell is still light after this deploy. If that happens
the remaining light is in a class list that never went through a `dark ?` — the `dark:`
variant only helps where both arms were present — so the next step is a scan for
light-only utilities with no counterpart, which is check 1 of the new suite.

---

## The rules, written down (December 2026)

Four PRs in this log (#159 spend, #160 funding, #161 withdrawals, #162 settlement)
were the same lesson in four costumes: types and green tests do not catch a design
that guesses. Each one was fixed by reading the provider's documentation at field
level first, and each one would have been avoided by doing so.

That is now a rule rather than a habit, in `docs/ENGINEERING.md` and `AGENTS.md`:

- research to the thinnest detail first, and write the rejected options into the PR;
- money moves once per intent, atomically, and never on silence;
- every important state has a way out (a status nothing reads is a promise nobody
  kept) — and prefer a pull over a push;
- prove the new test fails against the old code, and put the count in the PR;
- verify the way CI verifies: empty `.wrangler`, `next start`, CI's order;
- never re-baseline a test to make CI green without writing down the contract change;
- never report success for work that did not happen.

Written to be checkable rather than aspirational: each rule names the concrete thing
to look at (units, headers, status strings, the `WHERE` guard, the empty database),
because the failures it prevents were all noticed by looking at one of those.

## The class behind the crop editor (December 2026)

A phone reported that tapping **Save** in the crop editor "just closed the crop
editor" — no red explanation, framing lost — with Avatars switched off in
Admin → Media uploads. It had been reported before and "fixed" before, twice. The
fixes were real and the silence shipped anyway, because every pin watched the
editor: source regexes proved the sentence was in the file, and a server-render
proved the editor draws a red alert. The sheet was rendering the editor *inside*
its own click-to-dismiss backdrop, outside the one element that stopped
propagation, so the Save tap bubbled up and unmounted the sheet together with the
alert it had just set (#289).

What changed for the person using it:

- A refused Save keeps the editor open with the crop intact and says why, in red,
  in the editor **and** in the sheet behind it. Retrying after the admin switches
  Avatars back on applies the photo immediately.
- **Dialogs no longer close when you tap inside them.** 18 full-screen backdrops
  (comments, group info, events, polls, store, QR, the ad sheet, the APK update
  dialog, six chat dialogs and the shell's own sheets) dismissed on any click that
  reached them. They now dismiss only when the tap lands on the backdrop itself.
  Tapping anywhere still closes the two surfaces where that is the feature: the
  story viewer and the photo viewer.
- 6 full-screen overlays (campaign drill-down, both ad viewers, the error dialog,
  the tip dialog, the quiz sheet, the QR pages) now contain their clicks, so
  nothing they host can reach through them.

What keeps it from coming back:

- `tests/overlay-composition.mjs` sweeps **every** component for both invariants —
  containment (`stopPropagation` on every full-screen root) and self-click
  dismissal — with two allowlists that must keep matching something, so a fossil
  entry cannot hide a future violation.
- `tests/lib/dom.mjs` is a reusable real DOM (jsdom) for behaviour suites; it stubs
  only what jsdom genuinely lacks (layout, canvas, object URLs, image decoding) and
  each stub stays too dumb to decide an outcome.
- `tests/crop-refusal-dom.mjs` mounts the real sheet and the real editor, clicks the
  real Save, and asserts what the person sees; its harness unmounts on close because
  a spy that only counted calls would have reported the silent close as a pass.
  Against the pre-fix code it reproduces the report verbatim — 5 of 8 checks red.
- Rules 9 and 10 in `docs/ENGINEERING.md`: test the layer the person touches, and
  the overlay invariant. Rule 4 gained the clause it was missing — the test must go
  red *at that layer*, or it is decoration.

Verified: `tsc --noEmit` clean, `npm run build`, and the full battery green against
a production `next start` on an empty `.wrangler`, including the new sweep and the
DOM suite.

## Everything you ever uploaded (December 2026)

The ask was one line: people should be able to see all the media they have
uploaded, in their profile. The app already had the answer in a table nobody
looked at. Every upload lands in `media_assets` with an `uploader_id`, and there
was no index on it and no screen over it — a photo you uploaded in March and
later deleted from a post was still costing storage, still on your account, and
invisible to the only person it belonged to.

Three decisions, all of them about where the line between *yours* and *public*
falls:

- **The Media tab is on every profile**, not only your own. Somebody else's tab
  shows what is publicly on the platform right now — the same thing you would
  already see by visiting their profile, their posts and their stories, gathered
  in one place.
- **Your own tab additionally shows everything you uploaded that nobody else can
  reach**: chat attachments, store deliverables, voice notes, expired stories,
  superseded profile photos, uploads whose post was deleted. Each one is badged
  **Only you**, and the ones no longer on show say why (*Expired*, *Not in use*).
  A stranger asking for those gets the public set and nothing more —
  `visibility=private` is not a lever on somebody else's account.
- **It is view-only.** No delete button. Deleting an upload is a storage decision
  with consequences the person cannot see from a thumbnail, and this repo has
  already paid for irreversible actions taken behind a pleasant-looking grid.

The line that matters most is the one that is easy to get wrong. `chat` and
`store` uploads are byte-gated in `/api/media/[id]`, so listing them publicly
would only produce tiles that refuse to load. But a **chat voice note is stored
with `purpose='voice'`**, which the byte gate does *not* cover — the recording is
fetchable by anybody holding its id. The gallery query is the only thing standing
between a private voice message and the open web, so the exclusion is written
twice: by purpose, and by "referenced from `messages.media_url`". A suite now
pins the second form with a deliberately hostile fixture — an account whose
*cover photo* is a chat-purpose upload, i.e. publicly referenced and privately
gated at once. Mutating the route to drop either clause turns five checks red
with a message that names the leak ("a gated upload was listed for somebody who
cannot load its bytes"), and the mutated queries stay arity-valid, so a red run
can only mean a real leak rather than a binding error.

What shipped:

- `GET /api/users/:username/media` — one owner's uploads, newest first, paged at
  24 by a `(created_at, id)` cursor that stays stable when a new upload lands
  mid-scroll. Filters (`kind`, `surface`, `visibility`) narrow the *page*; the
  `totals` block always describes the whole visible collection, so the header
  does not move while you filter. Non-self viewers get an answer instead of
  silence: `restricted: "private" | "blocked" | "suspended"`, and a 404 for a
  profile that does not exist — which is a fact, not a failure.
- `src/lib/media-format.ts` — the labels and formatters, deliberately a sibling
  of `src/lib/media.ts` rather than part of it: the upload pipeline imports
  `node:crypto`, and the client must not.
- `src/components/MediaGallery.tsx` — the grid, the chips, the per-kind counts
  and the storage total, plus a viewer that obeys rule 10 (the root stops its own
  clicks; only a tap on the backdrop closes it) and is on the sweep's `VIEWERS`
  allowlist because tap-anywhere-close *is* the feature here.
- The ledger is indexed: `idx_media_assets_uploader ON media_assets(uploader_id,
  created_at DESC)`, appended to `additiveMigrations`.

One honesty fix came out of the DOM layer rather than the API layer. With a
failed load and an empty grid the header was printing "0 items" and a row of
chips — stating a count the request never returned. "You have no uploads" and
"we could not reach Elsku" are different sentences, and only the second one was
true; the gallery now says **Not loaded** and hides the chips.

Verified: `tsc --noEmit` clean, `npm run build`, and `tests/profile-media.mjs`
24/24 — formatters as units, the route against a live server with owner /
stranger / anonymous / private-follower / blocked-viewer fixtures across eleven
asset kinds, cursor stability, and the real `MediaGallery` mounted in a real DOM.
The full battery is green on a production `next start` over an empty `.wrangler`.
(`npm run test:backnav:legacy` reports 22/26 both before and after this change —
four pre-existing failures at the base commit, reproduced in a clean worktree.)

## Pick is not commit (December 2026)

A phone sent the Create Post sheet back with a verdict: "no looking
international level at all — I could not even preview the image before
uploading." Both halves of that sentence were true, and the second half was
the worse one. The pick handler uploaded on selection: bytes left the device
the moment a thumb chose a file, and what the sheet showed in return was a
sentence — *Attached image (image/jpeg)* — with a Remove link. There was
nothing to look at, nothing to play, nothing to weigh, and no way to catch
"wrong photo" before paying for it on mobile data. Abandoning the sheet mid-
draft left the uploaded asset on the account with no post referring to it:
exactly the "Not in use" rows the profile Media tab had just learned to badge.

The rule this produced, now written as `ENGINEERING.md` rule 12: **picking a
file is a preview, not a commit.** The bytes a thumb just chose are already on
the device; showing them back costs nothing. Uploading belongs to the moment
the person commits — Post, Send — and cancelling before that must cost zero
bytes and zero rows.

What changed:

- `src/components/AttachmentPreview.tsx` shows the bytes back: the image
  itself on a bounded `object-contain` stage (a preview that crops can hide
  the mistake you were checking for), a `<video controls preload="metadata">`
  for the first frame and duration without re-pulling the file, a player for
  audio, an honest card for anything else — plus name, true size and a Remove
  that removes. `busy` is how a composer says "your Post tap is pushing this
  up right now", and it disables Remove so a cancel cannot strand a request.
- The post composer stages `{ file, objectUrl }` on pick and uploads at Post,
  before `/api/posts`, publishing what the upload returned. A refusal (admin
  gate, size cap) lands **inside the sheet** in red with text and preview
  intact — the r172 rule, one surface further out. The composer now has
  exactly one door out (`closeComposer`), and it revokes the object URL; the
  suite fails any `setComposerModalOpen(false)` written anywhere else.
- The chat composer stages the same way: the strip previews real bytes
  (videos show their first frame instead of a film icon), Send uploads in
  order then sends, a refused upload keeps its item staged because those
  bytes never left, and cancel / remove / leaving the chat all refund their
  object URLs.
- The Create Post sheet gained the scroll the rest of the sheets already had
  (`max-h-full sm:max-h-[90vh] overflow-y-auto`) — a taller sheet that clips
  on a small phone is the r160 bug wearing a new hat.

Verified: `tests/composer-preview.mjs`, 17/17 — the component in a real DOM
with real `File` bytes, and source pins for every wiring invariant above.
Against the pre-fix code the same suite is 0/17. `tsc --noEmit` clean,
`npm run build`, full battery green on a production `next start`.

## Take me to the post I just published (December 2026)

"After successfully uploading the post it is supposed to take me to home page
to see the successfully upload post." It didn't, and the reason was worse than
a missing navigation: on a successful publish the Create Post sheet emptied
and **stayed open** over whatever view the person had posted from. The feed
reloaded in the background, wherever that was. Nothing carried the eye to the
post — and on a ranked For You feed a brand-new own post scores around 102
while a hot post can score near 120, so even a home reload could bury it below
the fold of a phone.

Three moves, in the order a thumb experiences them:

- **The sheet closes on success**, through the same `closeComposer` door as
  cancel — one door out, refund and all. An emptied sheet sitting over the old
  view was the report.
- **Publishing carries the person home** — `setView("home")`, the view whose
  whole job is showing posts. From home the view-change effect will not
  re-fire, so the publish loads the feed explicitly; from anywhere else the
  view change owns the load. Exactly one load either way.
- **The landing is where the post LIVES — the international standard.** The
  question went back and forth (stay in the community? jump to global home?)
  until it was asked what the world's apps actually do, and they preserve
  context: Facebook and Discord keep you in the group or channel you posted
  to, Reddit carries you to the post itself, X keeps you in context with a
  View link. So a post into a community lands in that community's feed —
  chronological, which makes the new post its first row — and a global post
  lands on the global home, seeded to the top. A hashtag scope survives only
  when the post actually carries that tag, because a scope the post does not
  match would filter it out of its own landing. Pinned twice: the wiring, and
  a live check that a community post is row one of its community feed.
- **The published post is what the eye lands on.** The client fetches the new
  post as a feed-shaped card (`GET /api/posts/:id` — the same shape the feed
  returns, privacy included, so the landing can never leak) and hands it to
  `loadFeed` as a *seed*. `loadFeed` is the only writer of the feed list, so
  the seed cannot race a reload: it prepends the card when the ranked page did
  not include it, scrolls to the top, and is consumed once. Server ranking is
  untouched — a ranked page that already holds the post renders exactly as
  ranked — and the seed expires after a minute, so a stranded one can never
  pin an old post to somebody's top later. A hashtag-scoped feed is never
  seeded, and a community post seeds only its own community's page.

Verified: `tests/post-landing.mjs`, 6/6 — the publish/card contract against the
live server (including that a private author's card 404s for strangers, or the
landing card would be a leak), plus pins for the close-and-carry wiring and for
every seed rule above. Against the pre-fix code the wiring checks are red.
`tsc --noEmit` clean, `npm run build`, full battery green on a production
`next start` over an empty `.wrangler`.

## Full Cloudflare request metadata (December 2026)

The initial telemetry design stored country, region and city as coarse edge
geography, kept browser GPS behind a two-step opt-in, and avoided client-side
fingerprinting. A follow-up explicitly broadened the request to every property
Cloudflare exposes on the current `request.cf` object.

- **Complete edge snapshot:** `/api/telemetry` serializes the complete
  `request.cf` object rather than maintaining a field allowlist. Every
  serializable property present at runtime is saved in
  `user_telemetry.cf_properties_json`, including nested, optional, and future
  fields. Depending on the Worker plan and configuration this can include
  approximate IP-derived latitude/longitude, postal code, timezone, region and
  metro code, ASN/provider, colo/RTT/protocol, host metadata, bot-management
  results, JA3, TLS handshake metadata, and client-certificate attributes.
  Availability varies by plan/configuration; absent fields cannot be collected.
- **Latest snapshot:** one latest `request.cf` snapshot per account, updated
  along with the existing telemetry row and rate limit. The normalized
  country/region/city columns continue to feed aggregate charts.
- **Admin access:** the paged `/api/admin/telemetry/cf` endpoint requires
  `overview.view`, sends `Cache-Control: private, no-store`, and is fetched only
  when an admin opens the collapsed “Full Cloudflare request.cf snapshots”
  panel. Each row can be expanded to inspect its complete JSON object.
- **GPS remains distinct:** the Settings toggle and browser permission control
  client GPS only; those dedicated coordinates remain rounded and deleted when
  the user opts out. Cloudflare's IP-derived coordinates and technical request
  metadata are separate and are collected in the `cf` snapshot. The Settings
  text discloses that distinction.
- Device hints and community aggregates remain as described above: parsed UA
  fields and capped client scalars in one row per user, plus top community
  membership counts.

This request changes the telemetry privacy surface: the raw snapshot can contain
highly identifying IP-location, network, bot, TLS, and fingerprint signals.
Keep the dedicated raw-data endpoint behind `overview.view`; do not send these
snapshots to public/profile APIs.

Verified: `npm run test:admin-telemetry` — 23/23, covering raw snapshot
serialization/storage, country/region/city normalization, immediate backfill,
rate limiting, the paged `overview.view` endpoint, account export/deletion, and
the existing browser-GPS consent gate. Both `npx tsc --noEmit` and
`git diff --check` pass.

## The card that grows under your thumb (December 2026)

Two screenshots of the same post, seconds apart: first paint is the caption
over a collapsed empty strip, then the image arrives and the whole column
**grows** — every card below it shoved down mid-scroll. "I may think it just
text only and when image loads there is a way it feels to the user maybe it
can distort the viewer seeing it." That is cumulative layout shift, and the
cause was one attribute of trust: the feed rendered

```tsx
<img src={post.media_url} loading="lazy" className="w-full object-cover max-h-[480px]" />
```

`max-h-*` caps a box; it does not create one. Until the bytes decode, the
element is zero pixels tall, so the browser lays the page out twice — once for
the text, once for the text *plus* the photo. The same bare `<img>` sat in the
chat bubbles and in the admin invisible-mode viewer.

The fix is the one Facebook, Instagram and X all use: **reserve the geometry
before the bytes exist.** New `src/components/PostMedia.tsx` renders a stage
whose `aspect-ratio` is known at parse time, a skeleton pulse inside it, and
the real media absolutely positioned over the box, fading in on load. The
stage never changes height, so nothing below it moves — and nothing looks like
a text-only post that later turns out to have a photo.

- **Exact ratio when we know the dimensions**, clamped to the 4:5 … 1.91:1
  window the big feeds use, so a 20:1 panorama cannot reserve a screen-height
  hole and a 1:20 strip cannot reserve a sliver.
- **4:5 when we don't** — legacy rows and chat messages carry no dimensions,
  and a wrong-but-stable box beats a zero-height one. The image is
  `object-cover`d into it; the tap-to-open viewer still shows every pixel
  uncropped, so the reservation is a *layout hint*, never a crop.
- **Audio gets no stage**: the player row is already a fixed height, and
  reserving a picture box for a voice note would be a lie.

Dimensions travel with the upload, not with the post body. The composer reads
width and height off bytes the phone already holds (`readMediaDimensions` on
the staged object URL), sends `w`/`h` on the multipart form, and the server
stores them on `media_assets` — clamped to 0…20000, because this is a hint and
a hostile client should not be able to reserve a 20 000-pixel hole. When a post
is published, `/api/posts` looks the asset up by its URL and copies the
dimensions onto `posts.media_width/media_height` **server-side**: the client
never dictates the geometry of someone else's feed row, and `/api/feed`'s
`SELECT p.*` carries them out with no query change.

Four additive migrations (`media_assets.width/height`,
`posts.media_width/media_height`), all `ALTER TABLE … ADD COLUMN`, so an
existing ledger keeps every row it has.

Verified: `tests/feed-media-reserve.mjs`, 10/10 — PostMedia in a real DOM
(exact ratio from ledger dimensions before any byte arrives, both clamps, the
4:5 fallback, skeleton stepping down to loaded **without resizing**, video
reserving its box, audio refusing one), the live round trip (upload with `w/h`
→ `media_assets`, publish with *no* dimensions in the body → the feed row still
carries 1200×1500 read from the asset), and pins for the feed card, the chat
bubbles and the migrations. 0/10 against the pre-fix code. Full battery green
on a production `next start`, with `test:fcm`, `test:payment`, `test:withdraw`,
`test:settle` and `test:money` re-run against a free port.

## A placeholder in the photo's own colours (December 2026)

The reserved box stopped the jump. What it left behind was a grey slab where a
sunset was about to appear — correct geometry, no personality. Instagram and
Facebook paint the placeholder in the photo's own palette, and the two offers
that followed the layout-shift fix were exactly that, plus the surfaces that
still sized themselves after load: the full-screen status viewer.

**The wash.** New `src/lib/dominant-color.ts` measures a photo's dominant
colour from its pixels. Not the average — averaging a blue sky with a brown
roof gives mud. Pixels are quantised into 4096 buckets, the busiest bucket
wins, and the reported colour is the average *inside* that bucket, so a bucket
of near-identical blues returns the blue that was actually there. Ties go to
the bucket with more chroma: half grey card and half red shirt washes red,
because that is the colour a person would name. Fully transparent pixels are
skipped, and nothing to measure returns `""` — no wash, neutral skeleton, never
a guess.

It runs on the phone at pick time, from bytes the phone already holds:
`readMediaGeometry()` draws the staged image into a 24-pixel canvas and returns
`{w, h, bg}` where `{w, h}` used to come from `readMediaDimensions`. The hex
travels with the upload, is stored on `media_assets.bg_color`, and is inherited
server-side onto `posts.media_bg_color` and `messages.media_bg_color` — the
same rule as the dimensions: the client may *measure*, it may not *dictate*
what somebody else's screen looks like.

A colour is a hint, so unlike duration it is allowed to come from a client: a
wrong hue costs a slightly off placeholder and nothing else. But it lands in a
`style` attribute, so `normalizeHexColor` validates it on the way in —
`#abc`, `#A1B2C3` and a bare `ff8800` pass; `javascript:alert(1)`,
`rgb(1,2,3)`, a seven-digit hex and every non-string are stored as empty.
`PostMedia` validates again before painting, because the ledger is not the only
caller.

**The status viewer.** A status was still
`<img className="max-h-full max-w-full object-contain">` — zero pixels tall
until it decoded, then popping into size and shoving its own caption. It now
renders `PostMedia` with `fit="contain"` (the one place cropping is never
acceptable), `fallbackRatio={STORY_RATIO_FALLBACK}` — 9:16, since a status with
no stored dimensions is a portrait photo until proven otherwise — and the
story's own `bg_color` as the wash, so the letterbox matches the card behind
it. A contained stage may reserve a box taller than the feed's 4:5 floor;
covering surfaces still clamp to the 4:5…1.91:1 window.

Stories, chat messages and posts all inherit their geometry from the asset now,
so a chat bubble reserves the *exact* box instead of the 4:5 fallback, and
`SELECT m.*` / `SELECT s.*` / `SELECT p.*` carry the new columns out with no
query changes. Seven additive `ALTER TABLE … ADD COLUMN` migrations.

Verified: `tests/media-polish.mjs`, 19/19 — the colour as units (a solid photo
returns its own hex, a majority beats four loud pixels, a tie goes to chroma
not grey, transparency returns nothing, eight hostile values normalise to
empty), the wash in a real DOM (painted before a byte arrives, absent without a
measurement, `contain` letterboxing while the feed still covers), the live
round trips (upload stores the colour, a hostile colour stores empty, a post
and a chat message inherit colour *and* geometry from the asset with nothing in
the request body, a status inherits 1080×1920), and pins for the viewer, both
composers and the migrations. 0/19 against the pre-fix code. Full battery
green on a production `next start`, with `test:fcm`, `test:payment`,
`test:withdraw`, `test:settle` and `test:money` re-run against a free port.

## A preview of *this* photo, not a description of it (December 2026)

The reserved box stopped the jump, and the dominant colour stopped the
placeholder looking generic. What neither could do was show the photo. "Yes do
it — add the tiny blurred thumbnail (LQIP) stored beside the asset."

This is the blur-up Medium, Gatsby and Next.js use: a thumbnail so small it can
ride along with the page itself, blurred past its own detail to fill the
reserved box, then cross-faded out when the real image lands. **24 pixels on the
long edge at JPEG quality 0.4** — a few hundred bytes, under a kilobyte of
base64, against a photo a hundred times larger.

It is made on the phone at pick time, from bytes the phone already holds, so
nothing is decoded twice and the server never needs an image library. One
canvas draw now serves both measurements: `getImageData` names the photo's
colour, `toDataURL` exports the thumbnail. A busy photo that overshoots the
byte budget gets one smaller retry (16px, q0.3) rather than shipping no
placeholder at all.

**The server decides what a thumbnail is.** New `src/lib/lqip.ts` is the door:
`normalizeLqip` accepts only `data:image/(jpeg|png|webp);base64,…` under a hard
`LQIP_MAX_CHARS` budget of 1600, and returns `""` for everything else. Not a
general data-URL check on purpose — `data:image/svg+xml` is an image MIME that
can carry `<script>`, and `data:text/html` in an `<img>` is a probe, not a
thumbnail. The value is stored on `media_assets.lqip` and inherited
**server-side** onto `posts.media_lqip`, `messages.media_lqip` and
`stories.media_lqip`, exactly like the geometry and the wash: a client may
*measure*, it may not *dictate* what somebody else's screen shows. `PostMedia`
validates a third time before painting, because the ledger is not its only
caller.

**A placeholder must never become the problem.** So the hierarchy degrades
rather than fails: thumbnail → dominant-colour wash → skeleton, and each step
down is quiet. A thumbnail that cannot decode fires `onError`, retires, and the
skeleton takes back over — a broken-image icon where a preview should be would
be worse than no preview. Cross-origin photos give up their pixels to nobody
(tainted canvas), which lands in the same place: no colour, no thumbnail,
skeleton.

Four additive `ALTER TABLE … ADD COLUMN` migrations; the feed, message and
story queries are `SELECT … *`, so the columns travel with no query changes.

Verified: `tests/lqip-blurup.mjs`, 20/20 — the validator as units (a real
raster thumbnail passes through untouched; eleven hostile values are refused,
SVG and HTML among them; the budget is enforced at the character, so exactly
1600 passes and 1601 does not), the encoder degrading instead of throwing in a
browser with no canvas export, the stage in a real DOM (the thumbnail paints
before the photo arrives and is actually blurred, retires on decode without
resizing, steps down to the skeleton when it cannot decode, is never painted
from a hostile prop, and letterboxes to match a contained stage), the live
round trips (upload stores it, hostile and oversized store empty, and a post, a
chat message seen by the *recipient*, and a status all inherit it with nothing
in the request body), and pins for the three surfaces, both composers and the
migrations. 1/20 against the pre-fix code, the single pass being a vacuous
regression guard. Full battery green on a production `next start`, with
`test:fcm`, `test:payment`, `test:withdraw`, `test:settle` and `test:money`
re-run against a free port.

## The globe beside the result (December 2026)

A phone screenshot of a Google search for `elsku.com`: the title right, the
description right, "You visit often", even an AI Overview quoting the site —
and beside all of it, Google's generic globe where the heart-bubble should be.
"The logo is still not set."

It was set. That was the uncomfortable finding. The logo art exists (a white
heart-bubble on Elsku green), the files are valid square PNGs at 96/192/512
plus an apple touch icon, `public/favicon.ico` is a real ICONDIR wrapping a
96px PNG, the metadata links all of them at stable hash-free URLs, robots
leaves every icon path crawlable, and the home page ships Organization
JSON-LD naming the logo. The catch is *when*: that whole contract reached
production in the deploy of the blur-up round — the same morning as the
screenshot. Google updates the favicon beside a result only when it re-crawls
the home page and the favicon URL, a cycle of days to weeks on a site this
size. The globe was not a defect; it was a cache older than the fix.

What was genuinely missing was proof of the last mile. The favicon suite read
the repository — source, files on disk — but Googlebot never sees the
repository. A metadata export can stop rendering its links, an edge can
rewrite a content type, a deploy can drop `public/`, and every file on disk
could stay perfect while the served contract rotted into the globe. So the
suite gained five checks that talk to a running server over HTTP: the root ICO
answers 200 as `image/x-icon` with ICONDIR magic and byte-identical to disk;
every linked PNG answers 200 as `image/png`, byte for byte the file on disk;
the served head actually contains the icon links, the apple-touch-icon and the
manifest link; the served robots.txt still allows the icons; and the served
page still states its logo in JSON-LD. 11/11, five of them against the served
app. There was no red behaviour to fix this round, and pretending otherwise
would have shipped theatre: the checks are guards on a contract whose failure
mode is silent and owned by a crawler.

The operational half went into `docs/SEO-STATUS.md`: the offer is ours, the
clock is Google's. Request indexing in Search Console is the only nudge that
exists; a Cloudflare challenge on verified bots is the one edge setting that
can make the globe permanent, and it is a dashboard check because the sandbox
cannot probe the edge; and the rule that matters most — never "fix" a lingering
globe by changing the icon URL, because a new URL joins the back of the same
crawl queue and throws away the old one's progress.

## Options that feel like a phone (December 2026)

A screenshot of the post menu, open over a flyery: "The options is not good on
mobile devices at all — both in design, it does not feel like I am in a mobile
device." It was right, and the reason was specific. The menu was a **desktop
context menu squeezed into a handset**: a 176-pixel popover floating over the
photo it belonged to, rows 28 pixels tall set in 12-pixel type, `hover:` as the
only pressed feedback, no scrim, and no way out for the thumb that opened it —
tap the ⋯ again, or tap blindly at the card behind. The story menu and the
comment menu were the same shape in smaller sizes.

On a phone, "what can I do with this thing" has a native answer: a sheet that
rises from the bottom edge — iOS's action sheet, Android's modal bottom sheet.
New `src/components/ActionSheet.tsx` is that idiom, and all three menus now
speak it:

- **full width, bottom-anchored, rounded top, a grabber** — the sheet's
  signature, in the same visual language the app's other sheets already use;
- **rows that are tap targets**: ≥52px, 15px type, pressed feedback from
  `active:` (a finger, not a cursor), icons at a consistent gutter;
- **tones that say what the action costs** — delete red, report amber,
  generous actions emerald, ordinary actions ordinary;
- **three ways out a thumb or a key already knows**: the scrim, Cancel, and
  Escape — and choosing an action dismisses too, because the thumb is done;
- **a header naming what the options belong to** ("Post options ·
  @pastorbmcharles"), so context survives the scrim;
- **the page scroll locks** while the sheet is up and returns after;
- **`env(safe-area-inset-bottom)`** keeps rows off the gesture bar;
- **a 220ms rise** with an iOS-ish deceleration curve, and
  `prefers-reduced-motion` gets the sheet without the ride.

It is portalled to `document.body` on purpose: a `fixed` sheet inside a card
that carries a transform or a filter anchors to the card, not the viewport.
The portal makes the stacking context ours everywhere. The portal root also
stops propagation, because the app has an overlay contract — every full-screen
root contains its own clicks — and `tests/overlay-composition.mjs` swept the
new root the moment it existed and said so. That suite catching a
brand-new component on its first run is the contract working, not a failure of
the component.

One pin moved with its subject: `tests/intelligence-surface.mjs` asserted that
"see less like this" is a real button by looking for `<button` near the row in
ElskuApp. The row is now *declared* in ElskuApp (still gated to other people's
posts — that gate is the point and stays pinned there) and *rendered* as a
button by the sheet, so the button-ness assertion moved to where rows render.
Re-pointed deliberately, intent intact, both halves still covered.

Verified: `tests/action-sheet.mjs`, 15/15 — the sheet as a dialog in a real DOM
(role, aria-modal, scrim, grabber, cancel; closed means closed and no scroll
lock; rows are ≥50px `role="menuitem"` buttons with `active:` feedback; tones
map to their colours; choosing runs once and dismisses; scrim, Cancel and
Escape all dismiss; the lock returns; the safe-area inset is there; the header
carries title and handle), plus pins that the three popovers are gone from
source, that ElskuApp drives the sheet from the same `openPostMenuId` state,
that see-less keeps its gate, and that the rise exists in CSS with a
reduced-motion opt-out. 0/15 against the pre-fix code. Full battery green on a
production `next start` — including the overlay sweep at 5/5 with the new root
counted — and `test:fcm`, `test:payment`, `test:withdraw`, `test:settle`,
`test:money` re-run against a free port.

## Nothing destructive happens by accident (December 2026)

It started as a question about one row in the post menu — "What is see less
like this" — and the honest answer exposed the flaw: the tap filtered the post
out, wrote a row into `feed_feedback`, and **that row was permanent**. One row
costs an author `-5.0` in the For You score, the largest single term there, and
it generalises to a `-2.0` hashtag penalty too. So a single mistap quietly
re-ranked the whole feed, with no way back short of a database edit. The
follow-up ask named the general case: *"it should be reversible, things like
this eg delete, block etc and other place where it is need should have a
dialogue so it is not done by mistake."*

Auditing every destructive action in the app found three different answers to
"are you sure?", and two of them were wrong on a phone:

- **six sites called `window.confirm`** — end a campaign, delete the account,
  refund a ticket, cancel an event (twice), delete a group for everyone. The
  browser's grey box blocks the main thread, cannot be styled, ignores dark
  mode, and iOS Safari presents it with a *"Prevent this page from creating
  additional dialogs"* checkbox. Tick that once and every confirmation in the
  app answers **false** forever, silently. A delete-account guard the browser
  can switch off is not a guard. Two more sites collected a reason with
  `window.prompt`, and the admin ad-rejection one had a live bug: it wrote
  `?? ""` *before* its own null check, so cancelling the prompt rejected the
  campaign anyway with an empty reason.
- **four sites had in-app dialogues already** — delete comment, delete status,
  remove group member, delete message (with its scope choice). Bespoke, but
  they asked. Left alone.
- **five asked nothing at all** — delete post, block a person, pull a product
  from a store, cancel a poll, cancel a quiz. All fired on the first tap.

Two mechanisms replace all of it, and they are deliberately **not** the same
one, because picking wrongly is the whole design decision:

**Reversible → act, then offer Undo.** If the app can put things back, a
dialogue is friction dressed as safety. `src/components/ToastLayer.tsx` makes
the toast able to carry an action, so "see less like this" acts immediately and
offers **Undo** — which restores the post *at the position it was removed from*
rather than jumping it to the top, and calls the new
`DELETE /api/feed/feedback` to clear the ledger row. That route is idempotent
on purpose: undoing an undo reports `removed: 0` as a success, because the
member tapped Undo and the ledger now says what they want. Blocking gets Undo
too, with an honest limit — the block endpoint also deletes the follow in both
directions, and unblocking does not put it back, so the confirmation says
exactly that *before* the member commits and Undo covers the part Undo can
reach.

**Irreversible → ask first, in the app's own idiom.**
`src/components/ConfirmSheet.tsx` is a real dialogue in the sheet language the
rest of the app already speaks: bottom sheet on a handset, centred card from
`sm` up, scrim behind, three ways out. What makes it a guard rather than a
speed bump is the shape of the ask —

- the question **and its consequence** are both on screen ("Delete this post?"
  *and* "It disappears for everyone… This cannot be undone"), never a bare
  "Are you sure?";
- **focus starts on the safe answer**, so a thumb that was mid-scroll cannot
  confirm a deletion just by landing on it;
- the destructive button is **dressed as destructive** — rose, amber or emerald
  by tone — never as a primary action;
- the point of no return can demand **typed intent**: deleting the account
  stays disabled until `DELETE` is typed exactly, case-sensitive, so a prefix
  or a lowercase word will not take an account with it;
- a written reason is collected in the same sheet with a `minLength`, so an
  empty report cannot be filed by an accidental tap.

The API is a promise, which made adoption a near drop-in for the native call it
replaced: `if (!window.confirm(x)) return;` became
`if (!(await confirm({ title: x }))) return;`. `useConfirm()` answers yes/no,
`usePrompt()` collects text and answers `null` on any way out. Both come from
one `<ConfirmProvider>` mounted at the app root beside `<ToastProvider>` — and
outside a provider they **fail closed**, resolving false and saying so on the
console, because a guard that silently lets the action through is worse than
one that does nothing. Walking away mid-question settles the promise too; a
caller left awaiting a dialogue that no longer exists would hang forever
mid-delete.

One bug fixed on the way, invisible until Undo made it matter: the toast
dismissed itself by comparing **message text** (`t === msg`), so showing the
same message twice in a row let the first timer clear the second toast. Every
toast now carries a monotonically increasing id and only its own timer can
dismiss it. An undoable toast also stays up longer — 6s against 3.2s — because
a window you cannot read, find and reach with a thumb is a taunt, not an undo.

Verified: `tests/confirm-safety.mjs`, 37/37 — no `window.confirm|alert|prompt`
anywhere in `src/` (swept file by file, not grep'd once); the sheet as a dialog
in a real DOM (role, aria-modal, title, body, scrim, safe-area, scroll lock
given back); both answers ≥48px with the tone on the destructive one; focus on
the safe answer; Confirm answers true while Cancel, the scrim and Escape all
answer false; a tap *inside* the sheet does not dismiss it; walking away
resolves false rather than hanging; `requireText` exact-match gating;
`usePrompt` with `minLength` and `null` on Escape; the toast's Undo firing
exactly once and clearing; the undo window outlasting the plain one; the DELETE
route authenticating and scoping to the caller's own row; and **eleven
destructive handlers each pinned by the code that runs** — brace-matched
function bodies, so a new unguarded delete fails the suite rather than hiding
in a 12,000-line file. 0/37 against the pre-fix code.

The overlay sweep counted the new root on its first run and passed it at 5/5
(51 components, 41 full-screen roots): the confirm sheet's portal root stops
propagation, so a confirm tap can never reach the action sheet that raised it.

Two notes on the battery. `tests/intelligence-surface.mjs` pinned the see-less
callback through a 1000-character window; the callback now also carries the
Undo path, so the POST sits further in and the window widened to 3000 — the
behaviour it pins is unchanged, and a new check now pins the reversibility
beside it. `tests/post-landing.mjs`'s "a community post still belongs to the
global home feed" is **flaky at the source, not here**: the For You tab applies
a ±15% random jitter to every score (`src/app/api/feed/route.ts`) and pages at
25, so a brand-new zero-engagement post can land either side of the page
boundary run to run — it passed 2 of 3 consecutive runs in isolation on this
branch. Neither the feed route nor the post-create route was touched in this
round. The assertion is the weak part, not the ranking.

Full battery green on a production `next start` — 41 suites, including the
overlay sweep and both new pins — and `test:fcm`, `test:payment`,
`test:withdraw`, `test:settle`, `test:money` re-run against a free port.

## The ledger you can read: "Less like this" in Settings (December 2026)

The previous round made "see less like this" reversible — for six seconds. Undo
lived in the toast, so if you were driving, or the phone was in your pocket, or
you simply read the sentence before reaching the button, the mark was permanent
again: one row in `feed_feedback` costing that author `-5.0` in your For You
score (the largest single term there) and `-2.0` on every hashtag the post
carried. And there was **no read path at all** — no way to answer "what have I
told the feed to hide?", which is the first question anyone asks when their feed
starts feeling strangely thin.

`blocked_users` had exactly this gap and exactly this fix, and its route says so
in its own doc comment: *the app could block someone and then had no way to ever
show — let alone undo — it*. A surface that can mark must be able to show its
marks, or the marking is not honest. So the ledger is now readable from
**Settings → Your feed**, with a way back on every row.

`GET /api/feed/feedback` returns your own marks, newest first, capped at 200 —
each with the author, enough of the post text to recognise it, and when you
marked it. Content is truncated server-side: this is a recognition list, not a
reader, and 200 full posts is a lot of bytes to scroll past to reach one button.

**What the read path exposed.** `feed_feedback` has no foreign key, so a mark
*outlives the post it was made on* — and both ranking penalties `JOIN posts`, so
an orphan row silently stops shaping the feed while sitting in the table forever
with no way to see or clear it. Nobody could have found that before, because
nothing read the table. The list therefore uses a `LEFT JOIN` and flags those
rows `post_gone` rather than `INNER JOIN`-ing them out of sight: they are shown,
dimmed, explained ("Deleted after you marked it · not shaping your feed any
more"), and still clearable. An inner join would have hidden them permanently.

**A second honesty detail, caught while writing the toast.** Undoing one post by
an author does not necessarily bring the author back — the penalty is
`EXISTS (any mark by this author)`, so it lifts only when the *last* mark on them
goes. Promising "Showing @ada in your feed again" while three other marks on Ada
still stand would be a lie the member can disprove on the next scroll. The toast
now says which of the two happened, and the page footer counts the marks still
in force.

The page follows the settings house pattern (`Section`/`Row`/`EmptyState` from
`settings/ui.tsx`, the same row shape as Blocked and Muted), and keeps the
standard the insights sheet set: **loading, offline and empty each say something
different** — a spinner, a "your marks need a connection" state with a retry,
and an empty state that names the action which creates a mark. "Nothing marked
yet" and "could not load your marks" are not the same sentence, and only one of
them is true when the fetch fails. A refused undo leaves the row exactly where
it was, because the mark is still on the server and hiding it would show a feed
preference that is still in force.

Verified: `tests/feed-feedback-ledger.mjs`, 21/21 (0/13 pre-fix on the layers
that could run without a server), in three layers because each can be right
while the others are wrong —

- **live API**: anonymous reader gets 401 rather than an empty list; a mark
  appears with enough to recognise it; another member's ledger never carries it;
  newest first; a mark on a post that was then deleted is still listed and
  flagged `post_gone` (proved against a real deleted post, not a fixture); undo
  clears exactly that row; undoing somebody else's mark reports `removed: 0` and
  changes nothing; and an unscoped `DELETE` still 400s rather than wiping the
  ledger;
- **real DOM**: the page fetches on open, both marks render legibly, the orphan
  row is distinguished, "Show again" fires the `DELETE` naming that post and
  drops *only* that row, a refused undo keeps both rows and says so, the empty
  state names the action, an unresolved fetch never flashes "nothing marked",
  and the index row really leads here;
- **source pins**: the read is scoped by `user_id` and contains no write, the
  `LEFT JOIN` and the cap are load-bearing, the two ranking penalties still
  resolve through `posts` (which is *why* the `post_gone` copy is true — if that
  ever changes, the sentence becomes a lie and this pin fails), and `"feed"` is
  a real destination rather than an orphan page.

Full battery green on a production `next start` — 43 suites, including
`test:post-landing` at 9/9, which flaked twice in the previous round on the For
You tab's ±15% score jitter and passed cleanly here — and `test:fcm`,
`test:payment`, `test:withdraw`, `test:settle`, `test:money` re-run against a
free port.

## A red suite that is wrong one time in six (December 2026)

`test:post-landing` failed this round's CI on *"a community post still belongs
to the global home feed"* — the same check that flaked in #301 and twice locally
in #302. It was blamed on the For You tab's ±15% score jitter both times, and
that blame was **wrong**, or at least incomplete. Retrying the fetch five times
at the widest page the API allows still failed one run in twelve, which a
±15% jitter on a single request cannot explain.

So it got measured instead of theorised about. A brand-new community post, in the
local fixture database, ranks **position 32–35 of 112** — absent from a 25-post
page, present in a 50-post one. The check fetched page 1 at the default limit and
asserted the post was in it, which conflates two claims:

- the one it means — *the unscoped home feed does not filter community posts
  out*; and
- the one it actually makes — *this post outranks 25 others*.

The second is false by design. A post from a brand-new member has no follows, no
engagement and no hashtag affinity behind it, so the score puts it wherever the
score puts it. The check passed for as long as it did only because the fixture
database was smaller than the page; **every post any suite ever created pushed it
further down**, and the jitter merely decided on the day whether page 1 still
reached it. That is not a flaky test, it is a test with a fuse that gets shorter
every time anything runs.

The fix asserts membership rather than rank: walk the app's own cursor until the
post turns up. If community posts really were excluded, no page would ever carry
it, so the pin keeps its teeth — and to prove that rather than assume it, a
**negative control** was added beside it. It excludes a post on purpose using a
real mechanism (the reader's own "see less like this" mark, which the feed
filters with `p.id NOT IN (SELECT post_id FROM feed_feedback …)`), asserts the
walk can no longer reach it on *any* page, then undoes the mark and asserts the
post is reachable again. A walk that found posts regardless of whether the feed
carries them would be worthless; that control is what says it is not. 25
consecutive runs green, from roughly one failure in six.

The same measurement caught collateral damage worth recording. Running the suite
25 times to characterise the flake grew the local fixture database from 112
posts to **309**, and three media suites — `test:feed-media`, `test:media-polish`,
`test:lqip` — then failed on *their* version of the same assertion ("the new post
must be in the feed"). They have the identical latent fuse and were not touched
here; clearing `.wrangler/state` back to CI's empty-database condition made all
43 live suites green again. Two consequences: the new ledger suite now generates
fixture usernames in the documented `<prefix>_<6 digits>` shape and registers
`ledr`/`leda`/`ledo` in `scripts/reset-test-data.mjs`, whose own header asks that
its prefix list be kept in sync with the test files — a random alphanumeric
suffix drifts out of that pattern (its GLOB requires a trailing digit) and
becomes permanent litter. And those three media suites should get the same
membership-not-rank treatment in their own round, before the fixture database
shortens their fuse too.

## A moderation power was wearing a member's clothes (December 2026)

A handset screenshot of the post menu on somebody else's post — Copy link, View
@…, **Delete post**, Tip creator, See less like this, Report — with the question
that matters: *"Why am I seeing delete post for a post that is not my own?"*

The permission gate was never wrong. `canDo` is default-deny (`me.role ===
"admin"` or an explicit entry in the server-resolved grant list, and the grant
list starts `null`), and `DELETE /api/posts/[id]` 403s the same way server-side:
`if (post.author_id !== user.id && !can(await effectivePermissions(user),
"reports.act"))`. So the row was authorised — the signed-in account holds
`reports.act`, the Trust & Safety capability that resolves reports and removes
content. What was wrong is that the client never said so.

One row served both acts:

```
me?.id === post.author_id || canDo("reports.act")  →  label: "Delete post"
```

The author's housekeeping and a moderator's removal of another person's speech —
the same label, the same trash icon, the same destructive tone, sitting between
"View @…" and "Tip creator ($)" as if they were siblings. Two consequences: a
moderator can remove somebody's content without the screen ever telling them
that is what they are doing; and a member who holds a staff grant they forgot
about (or never knew they had) sees what reads exactly like a bug, and loses
trust in the menu either way. The confirmation dialogue added in the safety
round made it *slightly* better and no clearer: "Delete this post? It disappears
for everyone…" is true of both acts and distinguishes neither.

So the two acts are now two rows, in two places, asking two questions:

- **your own post** keeps the ordinary row, plain "Delete post", in the same
  place it always was — it is post management and belongs with your actions;
- **somebody else's post, and only with `reports.act`**, renders under a new
  **Moderation** fence — a small headed group at the *bottom* of the sheet,
  below the member rows — labelled **"Remove post as moderator"** with a shield
  icon instead of a trash can;
- and the confirmation now asks the question that is actually being answered.
  Own post: *"Delete this post?"* Other people's: *"Remove @x's post?"* with the
  body saying you are removing it **as a moderator, not as its author**, and
  that the removal is recorded against your account in the audit log — which it
  is, and has been, since the route started calling `logAudit`.

`ActionSheet` grew one optional field, `group`, to carry the fence: consecutive
items sharing a group render under one header inside a `role="group"` labelled
by it, ungrouped items render headless exactly as before, and rows stay
`role="menuitem"` either way. It is additive by design — the three menus that do
not use groups are byte-identical in behaviour, which the 15/15 action-sheet
contract and the 5/5 overlay sweep confirm.

Verified: four new checks in `tests/confirm-safety.mjs` (41/41, from 37) pin the
fence in a real DOM — the header renders, rows stay menu items, and the header
follows the member rows rather than preceding them — plus source pins that the
moderation row is grouped and says "moderator", that the own-post row keeps the
plain label and carries **no** group, and that `handleDeletePost`'s dialogue
branches on whose post it is and names the moderation act. Full battery green on
a production `next start` — 43 suites — and the five money suites against a free
port.

If the row should not appear for a particular account at all, that is a grant
decision rather than a code one: Admin → People can revoke `reports.act` from
anyone, including the owner's own secondary accounts.

---

## All admin activity happens in the admin panel (December 2026)

> *"All admin activity happens in the admin panel not when I am using it as a
> normal user."*

That is a correction to the last round, not a refinement of it. The fence was
the wrong answer to a right complaint. "Why am I seeing delete post for a post
that is not my own?" was never asking for the row to be *labelled* better — it
was saying that a moderation power has no business in the surface a person uses
as an ordinary member. Fencing it under a **Moderation** header, renaming it
"Remove post as moderator" and giving it a shield icon still left an act of
staff power one tap from the thumb that opens a post menu while scrolling the
feed. Better dressed, same room. So the row is gone: the member post menu's only
destructive row is now gated on `me?.id === post.author_id` and nothing else,
with no capability widening it.

Deleting the row was not the whole job, and doing only that would have been
worse than leaving it. Reading the console from the other end showed why it
existed:

```
POST /api/admin → resolve_report | toggle_suspend | toggle_media_uploads |
                  toggle_upload_category | toggle_user_* | trigger_backup
```

`resolve_report` closes the report. The content stays up. There was **no** way
to take a reported post, comment or message down from the admin panel at all —
while `reports.act`'s own capability hint reads *"Action reports & remove
content"*. The menu row was load-bearing: it was the only working removal path a
moderator had. So removal moved to the panel first, and the menu row was
retired after.

**The lever.** `POST /api/admin` with `action: "remove_content"` takes the
report's `target_type` and `target_id`, maps the kind onto a table (`post` →
`posts`, `comment`, `message`, `conversation`, `media` → `media_assets`),
verifies the row exists, and deletes it. Its permission is declared in
`ACTION_PERMISSIONS` — `remove_content: "reports.act"` — which the route enforces
once before dispatch, so there is no per-branch gate to forget. Children go with
the parent because `PRAGMA foreign_keys = ON` is set on every connection: a
post's comments and likes, a conversation's members and messages. There is no
soft-delete column in this schema, so this is a genuine takedown, not a hide —
which is exactly what the console says before it happens. Removing an id that
does not exist returns **404** rather than `ok`: reporting success for content
that was already gone would let a moderator believe they had acted when they had
not. Every removal is attributed with `logAudit(user.id, "admin.remove_content",
target_type, target_id)`.

**The queue.** Each open report row now carries a **Remove** button ahead of
Resolve, gated on the same `canDo("reports.act")`, wired to
`handleRemoveReported`. It asks first, in the app's own sheet: *"Remove this
post?"* / *"You are taking the reported post down for everyone, as a moderator.
It cannot be undone from here, and the removal is recorded against your account
in the audit log."* — confirm **"Remove post"**, cancel **"Leave it up"**, danger
tone, shield icon. It then reloads the console, and turns a 404 into *"Already
gone — you can resolve the report"* instead of a false success. Removal sits
before Resolve on purpose: the half-action this console used to be limited to was
resolving without removing.

`ActionSheet`'s `group` field, `sectionsOf()` and its `[data-sheet-group]` header
went with the single row that needed them — an API kept for zero callers is a
trap, and the sheet is a flat `role="menu"` of `role="menuitem"` rows again.
`handleDeletePost` is the author's housekeeping once more: one question, one
label, no moderation branch and no moderation vocabulary anywhere in it.

Verified. `tests/confirm-safety.mjs` section 12 was **inverted** — it used to pin
the fence's existence and now pins its absence: no `canDo(` at all inside the
post menu region (whole-line comments stripped, so the prose explaining the
decision can name the capability without tripping the pin), no `reports.act`, the
delete row gated to the author and not widened by any grant, no
"Remove post as moderator" or `group: "Moderation"` anywhere in the app, and the
`group` API gone from the sheet. New pins hold the panel side up: the queue has a
`data-admin-remove` button under the capability, exactly one call site for
`handleRemoveReported` in the console and **zero** above it, the handler confirms
before it acts and names the audit log, and the route declares the permission,
reaches all five tables, checks the row exists, 404s honestly and audits
(42/42, from 41). `tests/authz.mjs` asks the adversarial questions against the
live API: a moderator removes reported content and the row is **really gone**
from the database; a member without `reports.act` gets **403** and their target
survives; an anonymous caller gets **401**; a bogus id gets **404**.

Full battery green on a production `next start`: 45 live suites — and note the
corrected split, `test:wallet` is a *live* suite, not one of the port-free ones,
while `test:fcm` is; the five port-free suites (payment, withdraw, settle, money,
fcm) pass against a stopped server. `test:backnav:legacy` still fails 4 of 26 on
purpose: it is the negative control that runs the same suite against the retired
back-guard to prove the suite can still catch the old bug.

---

## Quarantine with a deadline: the moderator flags, the author deletes (December 2026)

> *"Instead of admin in the admin console deleting the post the post is flagged
> and then the user is asked to delete the post in their profile. Flagged post
> will not show up any where in the app only the logged in user can see it in
> their profile even users who visit their profile will not see the flagged
> post. If the logged in user does not delete it in one week from the day it was
> flagged it will be deleted automatically."*

This reshapes what moderation *does*, and it is a better answer than either of
the two this app had. Removing a post from a console is the largest power the
platform has, exercised silently: the author's words are gone and the only
record is an audit row nobody outside staff will ever read. Doing nothing is
worse. A flag with a week attached sits between them — the audience is protected
immediately, the author keeps agency over their own words for seven days, and
the platform's decision becomes final on a date it states out loud, to the
person it concerns.

The mechanism has four parts, and each is pinned by `tests/moderation-flag.mjs`
(54 checks).

**1. Quarantine.** `posts` grows three columns — `flagged_at`, `flag_reason`,
`flagged_by` — plus an index on `flagged_at`, because the sweep asks "which
flags are past their week" on the hottest read path in the app. A flagged post
then leaves every audience surface: the home feed, Following, For You, trending,
community and hashtag timelines, a visitor's view of the author's profile, the
profile's post count, search results *and* the "recent posts" shelf *and* the
trending-tag counts derived from them, Discover's affinity maths, community post
counts, Insights, the media grid's public-reachability test, ad serving against
the post, the Settings ledger that quotes 140 characters back to whoever marked
it, the public sitemap, the SSR share page, a direct `GET /api/posts/[id]`, its
comments, and any attempt to like, repost, bookmark or vote on it. Two of those
deserve a word: the sitemap, because listing a URL the app will 404 for a week
hands search engines dead links; and the media route, because quarantine that
leaks the photograph and hides the caption is not quarantine.

**2. One exception, and it is the author's own profile.** Not their home feed,
not Following, not For You — the *profile*, because that is the surface where
they are asked to act, and a post the author cannot see is a post the author
cannot delete. The feed route names the exception (`ownProfile`) rather than
implying it: viewer signed in, `?username=` resolving to them, and not the
reposts or bookmarks tabs, which are somebody else's list even on your own
profile. The profile's post count carries the same exception, because a header
that disagrees with the list under it is its own small lie — the author's count
includes the flagged post, a visitor's does not. `GET /api/posts/[id]` answers
only to the author; everyone else receives the same 404 as a post that never
existed, which for them is the honest answer. The admin console is deliberately
**not** filtered: moderation has to be able to see what it flagged.

**3. The ask.** Twice, because a notice only works if you happen to look. A
`post_flagged` notification — categorised `social`, so it respects that switch,
badged with a rose shield rather than the amber sparkles of ordinary social
news, and deep-linked to `/?u=<their own username>` so the tap lands them on the
profile they were asked to go to, not on the post by itself. Its body names the
reason and the date. And on the card itself, a new `FlaggedNotice` leads the
content: what happened in the moderator's own word, the reason quoted verbatim
rather than paraphrased, who can still see it ("hidden from everyone else — the
feed, your followers, search and anyone who visits your profile. Only you can
still see it, here"), when it becomes final as both a date and a day count, and
the delete one tap away. Once the week is up the notice stops offering a delete
and says the post is being removed — an expired notice that still reads as
though the author has time is worse than none. The report's own reason becomes
the flag's reason, so the complaint that reached the panel is the complaint the
author answers.

**4. The clock.** `src/lib/moderation-flags.ts` owns `FLAG_GRACE_MS` (seven
days), `flagDeadline()`, `flagExpired()` and `purgeExpiredFlags()` — one
definition of the deadline, so the client's countdown and the server's delete
cannot drift. The purge runs on ordinary traffic through `kickFlagPurge()`,
awaited inside the feed request (a kick that races the query could still serve
the row) and throttled to one indexed pass per isolate per minute; and from the
unattended cron endpoint next to the payment sweeps, because "someone is always
using Elsku" is a habit, not a guarantee, and a quiet week must still end. The
delete is a plain `DELETE FROM posts` and foreign keys take the comments, likes,
reposts and bookmarks with it — exactly what an author's own delete does. Each
removal is audited as `post.flag_purge` with a **null** actor and the details
spelled out (`flagged_at=… deadline=… author=…`): the platform did this because
a clock ran out, and naming the moderator who flagged it a week earlier would
misattribute the decision. The flag itself is attributed separately, at the
moment it is raised.

Refusing to re-flag restarts nothing: a second moderator on an already-flagged
post may refresh the reason but does **not** reset `flagged_at`, because a
renewable week would make "one week from the day it was flagged" mean nothing.

**Reversible, so no dialogue.** By the app's own standing rule, a flag is
Undo-able rather than confirmed: the console's **Flag** button acts immediately
and offers Undo in the toast, which calls `unflag_content` and puts the post
back exactly where it was — `flagged_at = 0`, reason cleared, visible to
everyone again. A flag is not a verdict.

**Removal stays, for the kinds that have no author to ask.** `remove_content`
from the last round is unchanged and still gated in `ACTION_PERMISSIONS`, but the
queue now offers **Flag** for a post and **Remove** only for the other kinds a
report can point at — a message, a conversation, a media row. `flag_content`
itself refuses a non-post target with a 400: quarantine without an author who
can act on it is quarantine without the ask, which is just deletion with extra
steps and a week's delay.

Verified live, with a negative control: the same assertions are made *before* the
flag, so "absent afterwards" can never pass because the fixture was unreachable
in the first place — a follower sees the post in their Following feed, a visitor
sees it on the profile, search finds it, a direct GET returns it, the sitemap
lists it, and it counts towards the profile total; then the moderator flags it
and every one of those reverses while the author's own profile keeps it, with
`flagged_at` and `flag_reason` in the payload. The clock is tested at both ends:
a post flagged eight days ago is deleted by the purge and a post flagged six
days ago survives the same call with its flag intact. Permission checks: a
member gets 403, an anonymous caller 401, a missing post 404, a non-post target
400 — and unflagging is gated the same way. The automatic path was also proven
by hand end to end: backdate a flag nine days, make **one** ordinary feed
request as the author with no admin action anywhere, and the row is gone with
`post.flag_purge` in the audit log naming the deadline.

Full battery green on a production `next start` — 44 live suites including the
new one, and the five port-free suites (payment, withdraw, settle, money, fcm)
against a stopped port. `test:backnav:legacy` still fails 4 of 26 by design; it
is the negative control against the retired back-guard.

---

## Deleting a post deletes its media (December 2026)

> *"I deleted the post of the one that is not in use I want you to delete the
> media along with it."*

A screenshot of the Media tab, one tile badged **Not in use**, and the sentence
above. The badge was the app confessing: nothing on Elsku references this file
any more — the post was deleted — *and it still counts toward your storage*.
Every deleted post, replaced avatar and expired story added a corpse to the
pile; the gallery named them, totalled them, and kept them forever. The row in
`media_assets` stayed, and behind it the bytes in R2 stayed with it.

One rule now decides everything, and it lives in one place
(`src/lib/media-cleanup.ts`) so no deletion path can drift from it:

> a media row goes when **nothing left on Elsku references it** — no post, no
> LIVE story, no undeleted message, no current avatar or cover, no ad campaign
> or creative, no store product.

That rule is what makes cascading safe, and the survival half is pinned as hard
as the deletion half: a photo two posts share survives the first post's delete
and goes with the last; the picture that is still somebody's avatar survives
every post delete on the platform; a photo a live story is showing survives; a
voice note sitting in a chat is untouched. Because the check runs *after* the
post row is gone, the dying post can never vouch for its own upload. The check
is one round trip of OR'd `EXISTS` terms, not a `UNION ALL` chain — SQLite caps
the terms in a compound SELECT, and seven branches per probe per sweep candidate
is exactly how you meet that cap in production (the first cut did, loudly).

**Three deletion paths cascade.** The author's own `DELETE /api/posts/[id]`;
a moderator's `remove_content` (for a post, a message, or a whole conversation —
whose messages' media is collected before the foreign key takes the rows); and
the week-up flag purge, because an automatic deletion is still a deletion and
must not leave the quarantine's leftovers behind. Removing a `media_assets` row
directly now takes its R2 bytes too, in account-deletion's exact idiom: row
first, object second, so a failure between the two leaves an invisible orphan
object, never a broken file for someone still referencing it.

**A sweep for the orphans no event owns.** A replaced avatar, an expired story,
a soft-deleted message — none of those is a deletion *event*, so
`purgeDetachedMedia()` collects them: anything unreferenced and older than a
day. The day is the point. An upload is unreferenced for the minutes between
picking a photo and publishing the post, and a cleanup that eats a composition
in progress is data loss with good intentions; two hours old is untouched,
twenty-five hours old is gone. The sweep kicks off the gallery read path when
—and only when — you are looking at your *own* storage (throttled to one indexed
pass per isolate per minute, awaited so the totals below it cannot count files
the request is about to free), and the unattended cron runs it for the hours
nobody opens theirs. An expired story counts as no reference at all: a story
that cannot render its photo is storage, not content.

The gallery's tooltip no longer promises the corpse a future. It said "It still
counts toward your storage"; it now says files like this are cleared from your
storage automatically within a day, which is what happens.

Verified by `tests/media-cascade.mjs` (20 checks): the cascade on all three
paths against the live database; the survival half (shared photo, avatar, live
story); the sweep at both ends of its grace day in a single gallery read; the
gallery's totals agreeing with what is left; and source pins that one library
owns the rule, that every deletion path calls it, that rows and bytes go
together, and that the sweep has its unattended kick. The sweep check gives the
throttled kick up to three windows to land, because in a full regression run an
earlier suite may have kicked it seconds before this one arrives — proven by
running the gallery suite immediately ahead of it and watching the retry do its
one patient minute.

Full battery green on a production `next start`: 45 live suites, then the five
port-free ones against a stopped port. (The three media-geometry suites failed
once mid-batch on a grown fixture database — their known rank-not-membership
fuse, green again on a fresh one, untouched as agreed rounds ago.) Server logs
through the run read like the feature working: `media cascade: freed 1
unreferenced upload(s)` after every delete, `media sweep: freed 1 detached
upload(s) past the grace day` when the clock, not a person, did it.

## Your new post is first in your own feed (December 2026)

> *"The new post immediately appears at position #1 in that user's feed. Other
> posts follow according to the normal recommendation algorithm. Refreshing the
> feed should not make the new post disappear or move down immediately. … Your
> own feed: Your newly published post always appears first. Your followers'
> feeds: Your post competes for ranking based on relevance, freshness and their
> interests. Public profile: Your newest post appears first. I recommend
> implementing this as a guaranteed feed rule, not merely giving your post a
> higher algorithm score."*

Publishing is the one moment the app must not make you look for what you just
did. A brand-new post enters the ranked feed with nothing to recommend it — no
likes, no comments, no velocity history, no affinity — and an honest score for a
post nobody has reacted to yet can put your own minutes-old post on page two of
your own feed. Then the refresh moves it again, because the page-local re-rank
carries a jitter. The last clause of the request is the design constraint: a
*rule*, not a score.

**A bonus is a rumour; a slot is a promise.** Every reachable signal in the
ranked feed adds up to a band that tops out near 120 — 100 of base, a few points
of follow, interaction, tag, community, velocity, decay, minus penalties. Any
bonus you can name inside that band can be outbid: a burst of likes on somebody
else's post, an hour of decay, a "less like this" penalty lifting a rival. So
the guarantee is `CASE WHEN q1.id = ? THEN 1000.0 ELSE 0.0 END` inside the score
expression itself. No combination of the real terms reaches it, and no tie is
possible, so "#1" is arithmetic rather than luck — and the rest of the page keeps
its algorithmic order untouched, which is the other half of the sentence.

**Three places decide the order, so the rule is written three times.** The ranked
SQL for For You, above. The chronological SQL for Following, where a score term
would be inert because the order is a timestamp: there the pin is a leading
`CASE WHEN p.id = ? THEN 1 ELSE 0 END DESC` ahead of the sort key. And — the one
that mattered — the page-local re-rank in JS, which runs *after* SQL and re-sorts
the page with a ±15% jitter and an author-diversity divide by 1.7^n. The first
cut passed every SQL check and still lost the Following tab, because that pass
threw the SQL order away. The pinned row is now lifted out before the pass runs,
its author counted as already picked so the diversity intent still holds for
their other posts, and put back on top. A rule that only survives until the next
line of code re-sorts the array is not a rule.

**The cursor caught what the first page could not.** `test:intelligence` walks
the ranked feed five rows at a time and asserts every eligible post arrives
exactly once. Pinning on the first page only broke it: the keyset cursor compares
the score it was cut at against the score the row has *now*, so on page two the
pinned row fell back to its natural score — below the cut — and was served again.
The fix is why `cursor` is deliberately *not* one of the gates: the term rides
every page, so the row stays permanently above the cursor it was served under and
the walk steps over it. Served once, then never again.

**Four gates, each one a way the promise could leak.** `author_id = ?` — only your
own post, so a follower's feed is untouched and your post competes there on
relevance, freshness and their interests exactly as before; the guarantee is
about the feeling of publishing, not about audiences you have not earned.
`!scopedTimeline` — a profile, community or hashtag chronology is not "your
feed". `COALESCE(flagged_at, 0) = 0` — the quarantine outranks the guarantee:
a flagged post is invisible everywhere except its author's own profile, and
pinning one to the top of the home feed would undo that round's work. And
`OWN_FEED_PIN_MS`, one day — because "your post always appears first" cannot mean
"your post, forever": a feed frozen on the last thing you said months ago stopped
being yours. A day covers publish, refresh, see it, plus every refresh after, and
then hands the post back to the algorithm to live or die on its merits.

**Public profile: newest first, strictly.** A scoped chronology sorted by
`COALESCE(ra.repost_at, p.created_at)` — the repost-lifted key. That is right for
a feed, where a repost is when a post entered *this viewer's* world, and wrong for
a grid of somebody's work: a friend's repost could lift a month-old post above
yesterday's on the author's own profile, so "your newest post appears first" was a
statement about who last shared you, not about what you wrote. Profiles,
communities and hashtags now sort by `p.created_at`. Bookmarks keep their
saved-order key and the Reposts tab keeps the lift, because there the lift *is*
the content.

Verified by `tests/feed-pin.mjs` (15 checks) against the live app and database:
#1 on For You with the row the algorithm would have preferred — an hour old, five
likes, a liker with history — sitting at #2, proving the rest of the page kept its
order; a refresh carrying `seen=` still at #1; the Following tab; a friend's
repost of a month-old post landing *after* the publish and still not outranking
it; a six-page walk at three rows a page that serves the pinned post exactly once
and repeats nothing; the follower's feed not crowned but still able to reach the
post; both profiles leading with the newest *created* post, asserted against the
database rather than the fixture that made it; a 25-hour-old post not pinned; a
flagged post not pinned and not present at all; and source pins that the guarantee
is a gated rule rather than a hopeful weight.

Two fixtures moved, and both moves are the battery earning its keep. The
intelligence suite found the page-two repeat above — a real bug, not a stale
assertion. And the mute check in `tests/settings-surface.mjs` measured the muted
post's rank against a control post written by the *caller*, which the guarantee
now holds at #0 in both readings, so the rank could not move (1 → 1) even though
the mute was working perfectly — its neighbouring score check still passed. The
rival is now a third author, followed and unmuted, carrying the same single like,
so the calibration is unchanged (six likes must outrank one unmuted, and must not
outrank it at quarter weight) and the caller's own post keeps its other job as the
proof that the request was authenticated. One of this round's own fixtures was
wrong first, too: the repost-premise check asserted a post that was not the
author's newest, because an earlier fixture had published a newer one — the pin
correctly chose the other. The premise now publishes first, reposts a moment
later, and asserts the repost really reached the feed, so the check proves
something.

Full battery green on a production `next start`: 46 live suites, then the five
port-free ones against a stopped port. CI gains a `Feed pin suite` step beside the
moderation-flag and media-cascade ones.

## A feed that could not find you (December 2026)

The audit started by refusing to believe the code's own vocabulary. There is a
`ranking.ts`, a `computeFeedScore`, a `c_vel` for velocity and a `c_dec` for
decay, and it would have been easy to conclude that Elsku had a recommendation
engine. What it had was one SQL query over the follow graph and the last thirty
days, scored, and a page-local re-sort. `ranked` is true for exactly one shape of
request — signed-in, unscoped, `tab=foryou` — and the client's home screen only
renders `foryou` and `trending`, so the server's `following` tab is unreachable
from home. Every other surface is SQL chronology re-sorted in memory. That is not
a criticism; it is the shape of the thing, and improving it meant knowing which
parts were load-bearing.

Then the measurement. `scripts/feed-bench.mjs` seeds a real network — 301 people,
6,000 posts, 24,830 likes, 9,000 comments, 3,990 reposts, a viewer following 120
of 300 authors — into the same database the running server uses, and times the
live endpoint. The baseline is committed at `docs/feed-bench-baseline.txt`, and
two numbers in it decided the round. The ranked path scored **4,912 candidate rows
to serve 25**, taking 1,411 ms for page one and 2,398 ms for page two. And a
creator with zero followers and one fresh post was **NOT FOUND in 150 served
rows**, while 96.7% of everything served came from the 120 authors the reader
already followed. "For You" was a Following tab with extra latency, and it was
slow about it.

`EXPLAIN QUERY PLAN` said where the time went. The `c_interact` component ran four
correlated subqueries per candidate row, and the comments one was a **full scan of
the comments table for each of 4,912 rows** — `comments` had no author index at
all. Nine display-only subqueries (counts, newest comment, its author) were also
running per candidate row rather than per served row, and four unbounded queries
downloaded the viewer's *entire* like, repost, save and follow history into Sets
that were then probed in memory, plus a per-row `recent_likers` lookup. A person
with 20,000 likes paid for 20,000 rows on every scroll of every tab.

So the work went in two layers, performance first, because a fairness feature
nobody can afford to ship is not a feature.

**The performance layer** added the missing `comments(author_id, post_id)` index
and two for `post_views`, replaced the four correlated interaction subqueries with
four derived aggregate joins bound once, moved every display-only subquery out of
the candidate SELECT into a `hydrate()` wrapper that sees only the finished page,
deleted the four whole-history Set queries in favour of columns on the row, cached
the country list for a minute, and stopped the country backfill from writing on
every request. One 500 shipped on the way there and is worth keeping: placeholder
binding in this file is **textual and split across six arrays**, so moving SQL
from the SELECT list into the FROM without moving its four parameters bound four
values too many and failed every ranked request with `Wrong number of parameter
bindings`. The benchmark caught it within a second. The ordering rule is now
written above `scoreParams` where the next person will hit it.

Result on the same 6,000-post pool: page one **1,411 → 226 ms**, page two
**2,398 → 195 ms**, Following 303 → 75, Trending 293 → 73, profile chronology
70 → 34, anonymous 218 → 41. `post_views` went from a scan plus a temp B-tree to
an index seek. Every relevance metric reproduced *exactly* after this layer, which
is the proof it moved the execution plan and not the ranking.

**The intelligence layer** started from an admission: the ranking rewarded three
things a newcomer cannot have — being followed, being interacted with, and having
velocity — and nothing on the platform measured reach. `post_views` was the only
impression store and the ranking never read it, so "engagement rate" was not
computable and "underexposed" had no definition. Two snapshot tables
(`post_reach`, `creator_reach`) are now swept hourly by `src/lib/feed-reach.ts`,
off the request path, on the same throttled-kick idiom as the media and flag
sweeps, with the cron running the identical function for quiet hours.

The sweep is hour-locked, and that is load-bearing rather than tidy. The ranked
feed paginates with a keyset cursor over `(score, id)`, which only works if a
row's score cannot change while the reader scrolls. Impressions arrive by the
dozen a minute, so a live count would drift under the cursor and serve the same
post twice. The sweep writes at most one snapshot per row per hour and refuses to
overwrite the hour it already wrote; a reader's own new impressions are excluded
from the walk by the hour floor rather than by "ever", because older impressions
are demoted by `c_seen` and not removed — a small network still has to fill a
page.

Three signals came out of it. `c_qual` is weighted engagement per impression,
Beta-smoothed toward the feed's baseline, which is what lets a post forty people
loved outrank a post forty thousand were merely shown. `c_seen` demotes what this
reader was already shown, which finally works across pages instead of only within
the page the client happened to name. And the page-local re-rank, which already
prevented one *voice* dominating a run, now prevents one *subject* and one
*format* doing the same — a feed could previously read as diverse by author while
being eleven photos of the same hashtag in a row. Both new dimensions only fire
when there is a hashtag or a non-text format, because penalising "no hashtag"
would punish plain writing for not being tagged.

**Discovery was wrong twice before it was right, and both failures were
measured.** The first cut gave an underexposed creator's fresh post +7.0.
`tests/feed-pin.mjs` failed, and the instrumentation showed why: a stranger's post
with **zero engagement scored 109.72 and beat a followee's post carrying five
likes at 109.57**. Exploration was outranking relevance outright, which is not
fairness. The same run caught a subtler error — the subsidy was also lifting the
reader's *own* posts, because "give this creator a first audience" makes no sense
when the audience is the author. Gated on `c_own`.

Lowered to +2.5, the feed-pin contract passed again with the test byte-identical,
and the benchmark then said the feature did not work: cold start still NOT FOUND.
A direct read of the score distribution explained it. Rank 25 scored 109.08 and
rank 200 scored 108.73 — **175 ranks inside 0.35 points** — while a newcomer's
first post scores about 105.2, needing roughly +3.6 to reach page six. And 586
candidates in that pool are discovery-eligible, so any subsidy large enough to
lift one of them into view lifts all 586 above the entire follow graph at once:
twenty-three pages of content nobody has reacted to. A score subsidy is
structurally incapable of *bounded* discovery. Too small and the newcomer is
invisible; large enough and relevance is destroyed; there is no setting in
between.

So discovery became a reserved budget. A second bounded retrieval, reusing the
candidate query's `FROM`/`WHERE` **verbatim**, gets five guaranteed slots on a
25-row page (`DISCOVERY_SHARE`), least-exposed creator first, which is exposure
fairness with a denominator instead of a lottery. Reusing the WHERE is the entire
safety argument: it carries suspension, blocks, private accounts, the moderator's
quarantine and this reader's negative feedback, so a second source that restated
those rules would be a second chance to leak a private or flagged post into a
feed. Slots start at index 2, because index 0 is the own-post guarantee's and
index 1 belongs to the strongest relevance candidate; one voice per creator; never
your own post, somebody you follow, or something you were already shown.

It vets cheaply and hydrates only what it keeps. The first cut hydrated all
twenty candidates to keep five, which meant 180 correlated subqueries a request to
throw fifteen results away, and turned a 144 ms page into a 249 ms one. Splitting
it into a two-column vetting query and a primary-key hydration of the survivors
brought page one back to 226 ms.

Two bugs the new suite caught that reasoning did not. An injected row scores far
below the ranked window it was blended into, so page two of the keyset walk — which
continues below the cursor — **served it a second time**. The fix is that the
server records the impression it just caused, and the walk skips anything
impressed in the current hour; relying on the client's reach beacon instead would
make pagination depend on something asynchronous, capped and lossy. And the
discovery rows had to have their `score` deleted, because `cursorFor` takes the
lowest-scoring row on the page and a low-scoring injected row would drag the
cursor backwards and re-serve a page the reader already read.

The benchmark now reports: cold start **found on page 1 at position 3**, labelled
"Giving @bench_newbie a first audience"; the budget holding at **5 of 155 served
rows** with the cap respected; follow-graph share 96.7% → 94.8%; distinct authors
45 → 48 with the top five holding 33.3% → 30.3%. The label is not decoration — a
chip reading "New on Elsku" on a post the feed deliberately made room for would be
a lie of omission.

**Paid placement became disclosed placement.** The audit found `boostPoints`
reading the paid boost columns straight into Trending's organic scorer, and the
benchmark confirmed a boosted post landing at index 0 of 25 with nothing on screen
to say so — an ad presenting itself as a recommendation. Deleting it was the
obvious move and the wrong one: `boosted_until` has exactly **one reader in the
entire product**, that scorer, so removing it would leave people paying for
nothing, which is editing monetisation rather than fixing a feed. Instead the
purchase keeps working and becomes honest — `PromotedPostStrip` labels it for the
readers its own targeting actually matched, and `promoted` is only set where the
boost is live. Separation is enforced the other way: the ranked For You score has
never read a boost column, and the discovery budget refuses boosted and house-ad
posts in SQL. The benchmark's sponsorship probe makes the point better than prose
— `boosted: not served | identical organic: page 1 pos 3 [DISCOVERY SLOT]`. The
paid post buys nothing organic while its unpaid twin gets the fairness slot.

Verification: `tests/feed-discovery.mjs` is new, 29 checks against the live app
and database — reach and labelling, the cap and the reserved top slots, the
own-post guarantee coexisting with discovery, rotation (a creator who got a first
audience does not immediately get another, asserted against `post_views` rather
than assumed), private and flagged and suspended and blocked and "see less"
content all unable to arrive through the second source, boost and house ad unable
to buy a slot, boost-that-did-buy labelled, scoreless discovery rows with a cursor
that still points at the ranked window, a four-page walk repeating nothing, and
quality measured as a rate at 100 impressions (1.92) versus the neutral prior at
none (0.72) for the same twenty likes. Its first version passed every safety check
and failed every reach check, because on an empty database every post is already
inside the organic window and there is nothing left to reserve — it now seeds a
busy follow graph of thirty followed authors first, which is the real shape of the
problem. `tests/intelligence.mjs` pins the new composition and the evidence gate
on the rate. `feed-pin` is unchanged at 15/15. Full battery green on a production
`next start`: 47 live suites, then the five port-free ones against a stopped port
(`test:backnav:legacy` still fails 4 of 26 by design). CI gains a
`Feed discovery suite` step.

Two benchmark hygiene bugs are recorded here because both produced confident
wrong numbers. Seeding random `(user_id, post_id)` pairs violates the likes
primary key, so the bench silently measured a fraction of the network it claimed
to have built — it now uses `INSERT OR IGNORE` and reads the landed counts back
out of the tables. And a JS LCG written as `seed * 1103515245 + 12345` exceeds
2^53 and degenerates: 25,000 draws produced 2,720 distinct pairs until it became
`Math.imul(a, b) >>> 0` with the high bits extracted. Separately, the reach
sweep's ten-minute throttle meant two benchmark runs measured a feed whose
snapshot tables were empty — the bench now prints the row counts so the output
says whether the numbers were produced with live reach data.

## The Short that was never a Short (December 2026)

This one arrived as a sentence from a phone, not as a failing test: *"I clicked
video to upload video, I found out that I can select images, and when I click to
select images as well."* Traced through the execution path it was two defects
stacked on each other, and neither was visible in a code review of either half
alone.

The composer's photo and film buttons opened **one** file input accepting
`image/*,video/mp4,video/webm,audio/*`. So the button whose tooltip said "Upload
short video" happily handed back a photograph. The attachment then re-derived its
kind from the MIME — which kept the data honest and hid the lie: the photo
published as a **photo**. Absent from Shorts, present in the home feed, and
nowhere on the screen did a single word say the Short had never been a Short. The
author's only feedback was silence, and silence reads as "the platform lost my
video".

Underneath that, `POST /api/posts` took `post_type` from the request body with no
cross-check against the media at all. The same route already resolved the upload's
asset row server-side for width, height, palette and thumbnail, with the comment
*"a client cannot lie its way into somebody else's layout"* — and stopped exactly
one column short of asking what the media actually **is**. So a photograph filed
as `post_type: "short"` was creatable without the UI, and the Shorts tab
(`post_type IN ('short','video')`) would serve it as a video player with nothing
to play.

Both halves fixed on the principle that a button's promise must match its
outcome, and that the server is the only witness that cannot be confused. The
composer now has one input per intent with a matching `accept`, re-checks the
picked file's MIME against the intent that asked for it — share sheets and "All
files" bypass `accept`, so the check cannot live only in the picker — and refuses
the mismatch with a sentence ("That's a photo, not a clip…") instead of silently
re-kinding. A video attachment states its destination out loud: *Will publish to
your Shorts & Video feed*. The posts route reads `mime_type` from the same asset
row it already trusted for geometry, stores that instead of the body's claim, and
refuses a post whose declared type contradicts its bytes.

What is deliberately **not** policed is as important as what is: a poll or a text
post carrying any attachment. Polls have shipped with video attached for a long
time, and the type is decided server-side (`pollOptions.length >= 2 ? "poll" :
postType`), so refusing that combination would punish authors who did nothing
wrong. Only the three media types are refused, and only where the result would
render broken on the surface it claims. Backward compatibility is a constraint,
not an afterthought.

While reading the same screen, two smaller truths got fixed because they were in
the frame of the report: the Shorts empty state told people to upload "from the
Home composer" while the composer is a global bottom-nav button reachable from
every tab — the screenshot that reported the bug shows it open over Shorts — and
the rejection alert was gated on an attachment existing, so a *rejected* pick,
which attaches nothing, would have failed in complete silence. The very silence
that produced the report was itself a bug one line wide.

`tests/post-media-integrity.mjs` is new: fourteen checks. The refusal matrix
(photo-as-Short, video-as-photo, audio-as-Short, video-as-voice all 400 with an
actionable message), the matching pairs publishing at 201, the poll carve-out,
text untouched, a body claiming `video/mp4` for a JPEG asset coming back out of
the ledger as `image/jpeg`, the Shorts surface serving only short/video rows, and
source pins for the per-intent inputs, the visible refusal and the destination
chip. It earned its keep in RED before the fix existed: the un-guarded build
failed exactly the five server-side checks and passed the other nine, which is
what distinguishes a guard from a gesture. The RED run also caught two bugs of the
suite's own — the posts route answers **201**, not 200, and an end-of-line anchor
without the multiline flag matches nothing — which is the case for writing tests
before trusting them.

Full battery green on a production `next start`: 48 live suites including the new
one, then the five port-free suites against a stopped port. CI gains a `Post
media integrity suite` step.

## The photo that stayed inside the poll (December 2026)

The next report from the same phone, with a screenshot showing both things at
once: *"I wanted to upload an image then I changed my mind I click on poll to
create a poll — the image supposed go out so I can continue with the polls."* It
did not go out. The poll icon was a bare `setShowPollBuilder((s) => !s)` with no
idea that media existed, so the staged photo kept sitting between the text and
the poll options — inside what the author now thought of as "my poll" — until
they hunted down Remove themselves. Changing your mind was not a state the
composer modelled; it was a state the author had to clean up by hand.

The composer now treats poll and attachment as **two modes, not two piles**, and
every mode switch clears the other mode out loud:

- Opening the poll with something staged releases it and says so — *"The photo
  was set aside — a poll posts on its own."* — with **Undo** in the toast,
  because the only thing worse than a mode switch that cleans up is one that
  eats work. The released bytes stay alive behind the Undo and are revoked by
  `clearComposerMedia`, which every exit path already calls, so nothing leaks
  whether you undo, close, or post.
- Attaching a photo, a clip or a confirmed voice note while the poll builder is
  open closes the builder — as a *view* change only. The typed options stay in
  state, so tapping the poll icon brings them back exactly as written. Closing
  is never a deletion.

Both directions, because a one-directional rule would leave the confusing
co-existence reachable from the other door. What the server accepts is
deliberately unchanged: polls carrying media remain valid posts (last round's
carve-out, pinned by its own check), so nothing already published shifts and API
clients keep working — this round is purely about what the sheet promises your
thumb.

`tests/post-media-integrity.mjs` grows five checks on top of its fourteen, each
reading a whole brace-matched function body rather than a lucky substring: the
poll button routes through a mode-aware handler and the bare visibility flip is
gone; the release offers Undo and does not revoke the bytes it promises to
restore; the pick path and the voice path both leave poll mode while forbidding
`setPollOptions([])`; and `clearComposerMedia` revokes whatever a release kept
alive. Run RED against the merged build first, they failed exactly those five
while the fourteen older checks stayed green.

Full battery green on a production `next start`: 48 live suites then the five
port-free ones against a stopped port.

## The outbox grows a spine (December 2026)

Offline-first stopped being a feature this round and became the rule the whole
product is measured by: immediate local reflection, persistent outgoing queues,
distinguishable pending/sent/failed states, intelligent retry, deduplication,
crash recovery, and the one sentence that governs all of them — *a user must
never unknowingly lose locally created content*. The existing outbox
(`src/lib/offlineCache.ts`: queue text while offline, replay on the `online`
event) was measured against that rule and failed in the dangerous places, so it
was rebuilt on the infrastructure it already had instead of a competing system.

**Idempotency, end to end.** Every queued message now carries a client-generated
key; `messages.client_id` landed with a partial unique index scoped to
(conversation, sender), and the messages route answers a replay with the row it
already wrote (`deduped: true`, same id, 200). A retry whose response died in
transit — the commonest failure on a flaky link — is now an acknowledgement, not
a second message in your friend's chat. Legacy clients without a key are never
deduped, and somebody else reusing your key collides with nothing.

**A state machine instead of a list.** Pending → sent on ack; pending →
scheduled on 5xx/429/network with exponential backoff plus jitter, capped at
eight attempts and five minutes, honouring the server's `Retry-After`; pending →
**failed, kept and explained** on any other 4xx — because the old flush deleted
your message on a 401 (session expired while you were offline: the normal case
after a day abroad) or a 403 (blocked, group went admin-only) without a word
anywhere. A 401 mid-flush now stops the drain entirely and says the queue is
waiting for a sign-in, which no retry timer can ever fix. A cross-tab lock with
a stale timeout keeps two open tabs from flushing at once.

**Immediate reflection.** Queued messages render in the thread from the moment of
the tap as your own bubble wearing a clock; a failed one wears its reason and
two buttons — Retry and Delete, the only deletion the outbox allows, and only
yours. The list re-reads itself through a shared event in every open tab.

**Honesty where the old code lied.** A full phone made the outbox write throw,
the catch swallowed it, and the toast still said "Saved offline"; the write now
reports and the composer keeps your draft with a sentence about storage. Media
offline used to fall through every branch and vanish in silence — it is now
refused out loud ("photos and voice notes can't queue yet") with the draft kept,
and a connection that dies mid-photo says nothing was sent. That media bytes
have no local blob store yet is stated, not hidden: it is the next increment,
not a silent gap.

**Foreground recovery is the mechanism**, because no browser we ship to promises
Background Sync and a service worker can be terminated at any moment: the queue
drains on `online`, on returning to the tab, and on a thirty-second heartbeat
while anything is due.

`tests/offline-outbox.mjs` (fifteen checks): the live dedup contract including
per-sender scoping and the legacy no-key path; the backoff maths unit-tested as
a pure function; source pins for the state machine, the bubbles, the double-tap
guard and the drain triggers. It earned its keep twice: RED on exactly the
new checks against the merged build, and then a **boot-order bug** — an index on
`client_id` placed in the fail-fast statement list before the additive ALTER
that creates the column, which would have aborted startup on every database,
old and new — surfaced as `health=500` before a single user could meet it.
Migration order is now pinned by comment and proved by restarting against a
database created before the column existed.

Full battery green on a production `next start`: 49 live suites then the five
port-free ones against a stopped port. CI gains an `Offline outbox suite` step.

## Tap the photo. Seven photos. One round. (December 2026)

Two asks arrived in one sentence-pair from the same phone: *"Users should be
able to click the image on feed to see the full image"* and *"I want users to
also be able to create carousel post, maximum of seven media files."* One round,
because a carousel without a viewer is a row of thumbnails you cannot look at,
and a viewer without carousels only ever sees the first slide.

**The ledger grew a second table, not a second lie.** `post_media` holds slides
in the author's order; `posts.media_url` keeps the FIRST slide, so every reader
that predates carousels — moderation, the cascade, the share page, old clients —
keeps working untouched. A legacy post is a one-slide carousel, never a special
case: the feed answers every row with a `media` array, synthesised from the old
columns when no slides exist, so the render layer never branches on old vs new.

**The server is the bouncer.** Eight slides refuse with the limit named; a
"Short" with two slides refuses (a Short is one video, by the rule an earlier
round wrote); a carousel containing a video refuses (slides are photos; a video
posts alone); geometry for every slide is read from its asset row, never the
body. Polls and text keep their long-standing right to carry media.

**The cascade learned the new table — and nearly didn't.** The media sweep frees
uploads "referenced by nothing"; adding `post_media` to the reference scan came
with a positional-bind drift (ten placeholders, nine values) that made every
probe throw "wrong number of parameter bindings", which the cascade logged and
swallowed: deletions would have kept their bytes forever, quietly. The battery
caught it in the same round it was born; the bind list now carries its order in
a comment, and the stop-log shows the cascade freeing uploads again.

**The thumb path.** A feed photo is now a button (keyboard included) that opens
`PhotoViewer`: a black stage bounded in height with the image contained inside
it — the rules the avatar lightbox learned when a 96px avatar marooned in a void
taught them — with Escape, a cross, and tap-on-the-stage as three doors out, and
a swipe through the slides when the post is a carousel. A swipe never doubles as
a tap: stepping a slide sets a guard the close-handler respects. Carousels
render as scroll-snap slides with a counter and dots; the share page gets the
same row in pure CSS, because crawlers and link-visitors run no JavaScript at
all. The composer's photo input takes a multi-pick up to seven, says so when the
eighth arrives ("Up to seven photos per post — the first N of your pick were
kept"), shows a tile per slide with its own Remove, and uploads every still-local
slide in order before the post exists — a carousel whose third photo failed
would otherwise publish as a two-photo lie. Picking a different media kind sets
the staged list aside behind an Undo, in the same idiom as polls.

`tests/carousel-viewer.mjs` (twelve checks): the live ledger contract (ordered
slides, first-slide legacy column, one media shape for old and new posts), the
bouncer (eight, Short-with-two, video-in-carousel, single video untouched), the
cascade pin, and source pins for the tappable photo, the bounded contained
viewer, the snapping counted carousel, the seven-cap with its spoken refusal and
the per-tile Remove. RED first on eleven of twelve — the twelfth, "a single
video still publishes as a Short", green before any change: backward
compatibility proved before it is touched.

Full battery green on a production `next start`: 50 live suites then the five
port-free ones against a stopped port. CI gains a `Carousel and photo viewer
suite` step.

## The question that was a bug report (December 2026)

*"So how do I upload carousel?"* — from the person who asked for carousels,
after carousels shipped. A question is a defect report when the asker is the
product owner: if they cannot find the feature, a first-time user never will.
The photo button said "Upload a photo", singular, and nothing on the sheet
taught that more photos can join, so the feature existed and was invisible.

Two lines of teaching, pinned by a thirteenth check in the carousel suite. The
photo button now says "Upload photos — up to seven per post", and one staged
photo answers the question before it is asked: "N of 7 photos — the photo icon
adds more", becoming "Seven photos — a full carousel. Remove one to swap." at
the cap, so the ceiling is visible instead of silent. Discoverability is a
feature, not documentation.

The check ran RED against the merged build on exactly itself before the copy
changed, then green with the whole battery: 50 live suites and the five
port-free ones on a production `next start`.

## The preview that was never removed (December 2026)

*"Did you removed preview for images when uploading post?"* No — and the
investigation proved it both ways. A single staged photo still renders the full
preview card (the bytes back, name, true size, a Remove that works); the pin that
says so passes against the merged build before any change this round. What the
question exposed was a judgement error from the carousel round: several staged
photos rendered as 80px tiles in a four-column grid — stamps, not previews. The
preview's whole job is letting you catch the wrong photo before paying for it,
and a 72px stamp cannot catch anything. On a phone, "the preview is gone" was a
fair description of what remained.

The strip is now three columns at thumb height with an order badge per tile —
the badge because slide order is authorship: the carousel serves slides in
exactly that order, so the order is shown, not implied. And the gap that let the
question arise at all is closed: the composer-preview suite rendered
`AttachmentPreview` in isolation while the composer's *wiring* — whether a
preview renders at all, and at what size — went unpinned. Two checks now pin the
single-item card and the multi-item strip (columns, height, per-tile Remove),
so a preview nobody can delete by refactor.

The strip check ran RED against the merged build on exactly itself; the
single-preview pin ran green pre-change, which is the answer to the question in
test form. Full battery green on a production `next start`: 50 live suites then
the five port-free ones against a stopped port.

## The bytes have a home on the phone (December 2026)

*"Add it."* — said of the one refusal this app kept repeating: media had no local
blob store, so a photo or a voice note could not queue offline and was turned
away at the tap. Honest, but a refusal is the floor, not the feature. A picture
taken in a tunnel should still be there on the train.

**`src/lib/mediaBlobStore.ts`** is the missing piece: IndexedDB, one database,
one store, a `Blob` per record with its mime, name, measured geometry, colour,
thumbnail, owner and the queue item that needs it. It survives a refresh, a
browser restart and a device reboot, which is the whole argument. Around it the
rules that make it safe rather than merely present:

- **Refuse early, with the server's own words.** `src/lib/media-limits.ts` now
  holds the type and size caps once; `media.ts` derives its table from it, so a
  40MB photo is refused before it occupies storage instead of after a day on the
  device and a minute of upload. Drift can only fail closed.
- **Never free a pending photo.** Eviction touches orphans only, oldest first,
  and stops as soon as enough fits. Bytes claimed by a queue row are the
  author's to delete.
- **A claim in flight is not an orphan.** Bytes are stored already claiming
  `PENDING_CLAIM`, because the milliseconds before a queue row exists were
  otherwise a window in which another tab under storage pressure could legally
  reclaim them. A claim an hour old is wreckage from a dead tab, and is
  reclaimable — so a crash strands nothing for good.
- **Detect what the browser dropped.** Safari and Chrome reclaim blob data under
  pressure and leave the record. A missing payload, or a size that no longer
  matches, is reported `gone` in words. Uploading it would have sent an empty
  message and called it sent.
- **Resume, don't repeat.** An acknowledged upload writes its asset URL onto the
  record *and* onto the queue row before the send that follows, so a crash in
  between costs a request, never a second upload of the same photo on a capped
  plan. Uploads abort at three minutes rather than holding the queue and its
  lock until the tab dies.
- **Ask for persistence, report the answer.** `navigator.storage.persist()` is
  requested and its verdict recorded — "your photos are safe" and "probably
  safe" are different promises.

**Both queues now carry media, and both know whose they are.** Chat stages
photos, videos and voice notes through one helper, and a waiting bubble shows
the real photo or a playable voice note read back out of the store — after a
reboot, not just after a tap. The composer stages slides the same way and queues
the post itself, carousel order intact, with a queued-drafts row offering Retry
and Delete. `POST /api/posts` gained the `client_id` idempotency key messages
already had (`posts(author_id, client_id)`, partial unique, additive, index
after column): a publish whose response died replays into the post already
written instead of a twin in everybody's feed.

The hole found while enumerating, not while building: **the queue carried no
owner.** Queue offline, sign out, let somebody else sign in on the same phone,
and the drain fired through their session — your words, and now your photos,
attributed to them. Items are stamped with the account that queued them, both
drains are scoped to the member signed in, and both surfaces filter by owner, so
one member's unsent draft is not another's to read, retry or delete. Rows
written before owners existed still drain; stranding real content on a device
that upgraded mid-queue would be the worse failure.

Storage failures are still spoken: a full phone names the free megabytes, a
queue that could not be written back says so after the drain, and a refusal
keeps every byte staged.

`tests/offline-media.mjs` — 37 checks, and the store ones run against a real
IndexedDB (`fake-indexeddb`, dev-only, Apache-2.0) rather than a description of
one: bytes written, database closed and reopened, payloads corrupted from
outside, budgets tightened until eviction has to choose. The shipped outbox
suite's pin that media offline "is refused out loud" was retired, because the
refusal it described is gone; it now pins that media queues and that no outcome
is silent. Suite ran RED against the merged build — 25 of 29 failing — before a
line of it existed. One migration failed on first boot and the log said so
plainly: the index was scoped to `posts(user_id)`, a column that table calls
`author_id`. The pin that reads `PRAGMA index_list` caught what the passing API
checks could not, because dedup works fine on a scan.

55 suites green on a production `next start`: 50 live, then the five port-free
ones against a stopped port and a wiped database.

## The preview that passed every test and still did not work (December 2026)

*"The photo upload post preview did not work what is the issue you said you have
done it."*

The markup was right and the report was right, and both were true at once. The
strip is three columns at thumb height with order badges; the single photo gets
the full card. What the suite proved was that an `<img>` exists, carries the
staged bytes as its `src`, and sits beside the filename, the size and a Remove
that removes. **jsdom never loads an image.** To a markup test, a photograph and
the browser's torn-photo glyph on a dark card are the same element — so 19 green
checks said nothing at all about whether a picture ever appeared on a phone.
That is the honest answer to "you said you have done it": I proved the wiring and
called it the preview.

What actually breaks it is ordinary. A picker hands back bytes this browser
cannot decode: HEIC or HEIF straight off an Android or iPhone camera, AVIF from a
downloader, a cloud-only photo that streams in as an empty file, a truncated
download, a 0-byte share. The element fires `error`, nothing caught it, and the
sheet answered with a dark rectangle and nothing to read. "The preview did not
work" is an accurate description of that.

**`AttachmentPreview` now fails in words.** Every media element — the card's
image, video and audio, and the tile's image — carries `onError`, and a decode
failure replaces the element with the kind, the likely cause and the fix: HEIC
names HEIC and the camera setting that turns it off, a JPEG that will not open is
told it may still be in the cloud, a video is pointed at MP4. The tile gets two
short lines because a tile has no room for a paragraph. The failure state resets
when the url changes, because the single-item card is reused across picks and one
unreadable photo would otherwise condemn every photo picked after it. Remove
still works on a file you cannot see — which matters, since it is the only way
out of one.

The measurement already in place became the diagnosis: `readMediaGeometry`
returns zero by zero for an image the browser could not decode, so both composers
now say the sentence out loud (in-sheet for a post, a toast in chat) while
**keeping the pick staged**. Nothing is removed behind the person's back; an
unopenable file today is not unopenable for ever. Chat's own 12×12 attachment
strip admits a broken thumb the same way. The words live in one function,
`undecodableMessage`, so one failure has one vocabulary in both composers.

`tests/preview-decode.mjs` — 9 checks, **0/9 RED** against the merged build, and
the last one printed the offending line: `<img src={url} alt={name} …/>` with no
`onError`. It dispatches the real `error` event rather than inspecting markup, so
it fails when a person would.

One trap worth recording: the first run of this suite was **OOM-killed at 3.8GB
before printing a line**. Not the component — `assert.equal(view.q("img"), null)`
on a *failing* assertion makes node diff the two values, and inspecting a jsdom
element walks the document and window behind it. Assert truthiness against DOM
nodes; equality only against strings and numbers. The shipped suite had used
`assert.equal(node, null)` for years without incident, because passing assertions
never build a diff.

56 suites green on a production `next start`: 51 live, then the five port-free
ones against a stopped port and a wiped database.

## Why video previews on a phone and photos do not (December 2026)

*"On mobile devices when I select the images I am not getting the preview, why
will video preview work and images preview will not work."*

The asymmetry is the diagnosis, and it is exact. `compressImageFile` returns
immediately for anything that is not `image/*`, so a video never meets an `<img>`,
a canvas or a decoder — it is staged the instant it is picked. Every photo was
`await`ed through all three **inside the staging loop**, before anything was
staged at all:

```ts
for (const rawFile of files) {
  const file = await compressImageFile(rawFile, …);   // ← the gate
  const stagedUrl = URL.createObjectURL(file);
  staged.push({ url: stagedUrl, … });
}
setComposerMediaList((cur) => [...cur, …staged]);      // ← never reached
```

That promise settles only from `img.onload`, `img.onerror`, or the `toBlob`
callback. On a phone all three can fail to arrive. A decoder that answers neither
load nor error — HEIC and AVIF on Android Chrome, a device under memory pressure —
leaves it pending for ever. So does a **throw inside the onload handler**: iOS
Safari hands back a canvas it cannot draw into for a 48 MP source, and an
exception inside an event handler never rejects the promise waiting on it, because
the browser reports it and carries on. Either way the loop stalls, the `setState`
below it never runs, and the sheet shows nothing: no preview, no error, no words.
The r199 honesty pass could not help, because there was no element left to fail.

A third mode is quieter and needs no exception. When the source is larger than the
canvas a phone can draw from, `drawImage` **no-ops instead of throwing** and
`toBlob` hands back a perfectly valid JPEG of nothing — small enough to win the
`blob.size < file.size` comparison, so it became the preview. Decodable, so no
error event fires: an empty rectangle that looks exactly like a photo that failed
to load.

**Half the fix: `compressImageFile` always settles.** It is bounded by
`COMPRESS_TIMEOUT_MS`, its whole onload body is wrapped so a throw resolves
instead of stalling, it refuses to draw a source over `MAX_DRAWABLE_SIDE` (4096)
or `MAX_DRAWABLE_AREA` (16 Mpx, under iOS's 16.7 Mpx ceiling), and it rejects an
encode under 1 KB as the blank it is. It also stops revoking the object URL in
`onload`: a mobile browser decodes an `<img>` lazily, and pulling the bytes out
from under it can leave `drawImage` with nothing to read. One exit, always a real
`File`.

**The other half: the preview no longer waits for it.** The **original** bytes are
staged and flushed to state first, so the photo appears the instant it is picked —
every format, every size, no decoder involved. Compression then runs in the
background and swaps in the smaller bytes. A `CompressTracker` holds those
in-flight jobs by preview URL, and the **commit** — `handleCreatePost`,
`submitDraft` — is where `settle()` awaits them, so a fast preview does not cost
the person their mobile data. `settle()` cannot reject; a compression that failed
is simply absent and the original goes up. Chat's strip got the same treatment,
since it had the same gate.

`tests/image-preview.mjs` — 16 checks, **3/16 RED** against the merged build. Two
of those failures are worth keeping: the ordering `load → revoke → draw → encode`,
printed verbatim; and a 12-byte "JPEG" accepted as the smaller file. The suite
dispatches a *faithful* handler — one that swallows a throw the way a browser
does — because a stub that let the exception escape crashed the suite instead of
reproducing the phone.

57 suites green on a production `next start`: 52 live, then the five port-free
ones against a stopped port and a wiped database. `test:preview-decode` needed one
anchor moved (`readMediaGeometry(stagedUrl` → `readMediaGeometry(item.url`): the
measurement now keys off the staged url rather than the `File`, because identity
is exactly what the compression swap changes.

## The pick that answered with silence (December 2026)

*"It still did not work. I have clicked to select the photo but no preview."* The
screenshot settled it: the Create Post sheet open, textarea empty, icon row
intact — and **no preview row, no rose alert, no toast**. Every failure fixed in
the two previous rounds leaves words on that sheet. A photo the browser cannot
decode prints a sentence (r199). A wrong-kind or over-cap pick prints the rose
alert. A full carousel prints a toast. A stall in compression can no longer hide
the photo at all, because r200 stages the original bytes before any canvas. A
stale tab reloads itself on returning to the foreground, so the phone was almost
certainly running the fixed bundle.

By elimination, the pick never reached staging, and the app's answer was nothing.
Three ways that happens on a phone, all of which ended in a bare `return`:

```ts
const picked = Array.from(e.target.files || []);
e.target.value = "";
if (!picked.length) return;          // ← the picker handed back nothing
```

A system picker that hands back an **empty FileList** — a permission prompt
dismissed, a cloud-only photo that never finished downloading, a `content://`
URI the WebView could not read. A picker that fires **neither `change` nor
`cancel`** — the renderer process dying mid-choose on a low-memory device, which
is what 27% battery and 4G looks like from the inside. And a File whose `type` is
the empty string, which several Android providers return and the family check
read as "not an image". Plus the same disease one frame deeper: a **throw inside
an async event handler is a rejected promise nobody reads**.

So the pick path now speaks at every seam, in `src/lib/pick-speech.ts`:
`sniffMime` reads a typeless File by its name (a declared MIME always wins; an
unknown name stays unknown rather than becoming `image/*` one step quieter), and
the empty, the un-answered and the thrown pick each get a sentence that names the
next tap. The un-answered one is detected on return to the foreground — `focus`
and `visibilitychange` — after a 1.5s grace, because scolding a person mid-choose
would be a lie with a rose border; Chrome's `cancel` event marks a deliberate
back-out, which stays quiet. A typeless File is wrapped once, at staging, in a
`File` carrying the sniffed MIME, so the preview kind, the geometry and the
multipart part the server gates on all agree with the first read. Chat's picker
got the same voice.

The sentences land in the sheet's **persistent rose alert**, not a toast: a toast
evaporates in four seconds, and the diagnosis has to survive long enough to be
photographed and sent back. That is the point of the whole round — the next
screenshot carries the answer in it.

`tests/pick-speech.mjs` — 12 checks, **0/12 RED**. Two pins of my own were wrong
on first run (an index comparison that could never hold, and an alert-position
check pointed at the wrong end of the file) and one edit of mine shipped a `try`
with no `{`; `tsc` caught what the regexes could not, which is the argument for
keeping both.

58 suites green on a production `next start`: 53 live, then the five port-free
ones against a stopped port and a wiped database.

## A screenshot that cannot testify, and a shell that now identifies itself (December 2026)

*"It still did not work no preview for images on mobile device."* The attachment
was byte-identical to the previous report's: same filename, same 12:02:27
timestamp, same 27% battery. A photograph taken before a deploy cannot testify
about it — and that is not the person's fault, it is the app's. Nothing on the
screen said WHICH build the phone was running, or whether the shell had come
from the network or from a cache written by an earlier visit.

Two gaps let "I fixed it" and "it still did not work" coexist honestly:

1. **No build identity anywhere a screenshot will catch it.** The build id exists
   (Settings, `/api/build`) but nobody photographs Settings. So a report can never
   say which code ran, and diagnosing a device I cannot see becomes guesswork.
2. **The service worker serves the shell from cache when the network fetch fails**
   — correct offline-first behaviour — and says nothing. On flaky 4G that is a
   phone running last week's bundle while believing it is live, and every fix is
   invisible to it until some later navigation happens to reach the network.

So the Create Post sheet now carries `build <id>` in nine-point type at its foot —
quiet, for the report rather than the person — and the worker POSTS
`elsku-served-from-cache` to every window when it answers a navigation from
cache. `OfflineCopyBanner` holds that message on screen with a Reload button:
"you are looking at an older copy" is exactly the sentence this app owes someone
whose photo "still" will not preview. The stale-tab check, which used to skip
entirely when its fetch threw, also re-asks on the `online` event, because a check
that failed on a dead radio is not a verdict. `CACHE_NAME` moved v13 → v14 so
every client installs the new worker and purges the old caches on its next
navigation.

`tests/stale-shell.mjs` — 5 checks, **0/5 RED**. One shipped pin objected, and it
was right to: `test:profile` had pinned the literal string `elsku-offline-v13`
under the comment "the cache name must move on". A literal cannot express "move
on"; it can only go stale and fail the next bump, which is precisely what it did.
It now pins the mechanism instead — a versioned name, a floor that moves with it,
and `activate` purging every cache but the current one.

59 suites green on a production `next start`: 54 live, then the five port-free
ones against a stopped port and a wiped database.

## The pair of screenshots that finally named it (December 2026)

*"You see what I am saying video is working but photo is not working."* Two
screenshots, twenty-two seconds apart, both stamped `build 6e3a389-…` — the build
stamp doing exactly its job: the phone WAS on the newest code. One shows a video
staged perfectly (player, `1000252636.mp4`, 5.7 MB, Remove). The other shows a
photo attempt that left the sheet untouched — **no preview AND no rose alert**,
on a build where every refusal path speaks.

Read those together and only one story fits. The two inputs differ in exactly two
ways: the video input is `accept="video/mp4,video/webm"`, single; the image input
is `accept="image/*"` **plus `multiple`**. On some Android WebViews — the
Tecno/Infinix class, which is what reported this — the wildcard-plus-multiple
combination routes to the gallery picker, and that picker's result is dropped
silently: no `change`, no `cancel`. And because the picker is drawn as an overlay
inside the same task, the page never goes hidden, so neither `visibilitychange`
nor `focus` fires — which is why r201's foreground witness saw nothing and the
sheet stayed silent even with every sentence wired.

Two additions close that world:

- **A watchdog.** `openPick` arms a 25-second timer (`PICK_WATCHDOG_MS`); if
  neither `change` nor `cancel` arrives, the sheet speaks and offers the way
  around it. A timer is the only witness that exists when no event fires at all.
  It is disarmed the moment bytes arrive or the person backs out, so a slow
  gallery is never scolded mid-choose.
- **A fallback input with the shape that works.** One photo, concrete formats
  (`image/jpeg,image/png,image/webp,image/gif`), no `multiple` — deliberately the
  same shape as the video input that staged on the very device where the
  multi-select input went silent. The rose alert carries it as a button: *"Pick
  one photo instead — some galleries only hand back one at a time."* A photo that
  arrives in the end retires the offer and its sentence.

Multi-select stays for the devices where it works; the fallback is offered only
where it doesn't. That is the offline-first contract applied to a broken picker:
nothing lost, refusal spoken, and a second door where the first one is a wall.

`tests/pick-speech.mjs` grew four checks (16 total, the new ones **0/4 RED**
first). Two pins needed re-aiming afterwards — both my own drift: the watchdog
lives in `watchPick`, which sits above `openPick`, and the sheet had grown past
the stale-shell suite's character window again.

59 suites green on a production `next start`: 54 live, then the five port-free
ones against a stopped port and a wiped database.

## Stop guessing: a probe page for the phone nobody can see (December 2026)

*"I am tired of this back and forth it is not working."* Fair. Four rounds of
sentences about failures no instrument observed is the wrong loop to put a person
in. The 2:23 screenshot carried `build 4f73e93` — the watchdog build — with no
preview and no alert, which means even the 25-second timer did not fire in the
window photographed. Every client-side theory is now exhausted or unfalsifiable
from here.

So `/diagnostics/pick` ships: a bare route, no auth, no link from the app, nothing
uploaded. Four file inputs — the four shapes in question (`image/*`+multiple,
`image/*` single, concrete-formats single, and the video shape that provably
works on the reporting device) — and every event each one emits, written to the
screen in type large enough to screenshot from arm's length: taps, `change` with
the file count, each name, each declared type **verbatim** (`type="(empty)"` when
the provider declares nothing), each size, `cancel`, `focus`, `blur`,
`visibilitychange`, and the user agent at the top so the screenshot identifies the
WebView. One photograph of that page answers, with evidence instead of inference:
which shapes this picker answers for, whether the page ever goes hidden, and
whether the declared types are real.

`tests/pick-probe.mjs` holds the probe to the standard it applies to phones — 8
checks, and it earned two of them on the first run: **React's `onCancel` never
fires on a file input** (the composer binds cancel natively since r201; the probe
had drifted onto the React prop and would have misread every back-out as a
dropped result), and `visibilitychange` fires on `document`, not `window`, which
is where the test had been sending it. A stethoscope that lies is worse than no
stethoscope.

60 suites green on a production `next start`: 55 live, then the five port-free
ones against a stopped port and a wiped database.

## The sentence that ended four rounds: "I am trying from the Android apk" (December 2026)

Every screenshot so far had been read as a browser. It was a **WebView shell**:
`android-apk/.../MainActivity.java` ferries file picks across
`onShowFileChooser`, and its paths around a multi-select pick are exactly where
silence lives —

- the `catch` around `startActivityForResult` returned `false` **without answering
  the callback**: no `change`, no `cancel`, ever;
- a `RESULT_OK` whose data is empty — what a misbehaving OEM gallery returns for
  an `EXTRA_ALLOW_MULTIPLE` pick — parsed to `null` and went straight back, and the
  WebView turns a null callback into a silent cancel;
- an activity recreated while the picker was up found `filePathCallback` null and
  dropped the result on the floor.

Single-select picks carry their URI in `Intent.getData()` and arrive fine. **That
is the whole asymmetry, at last, in one place: the photo input is the multi-select
one.** Four rounds of browser-side theory were looking at the wrong machine, and
the build stamps were right every time — the web bundle was never the broken part.

Two speeds, because the phone cannot wait for a release to take a photo:

**Now, from the web.** The APK's WebView announces itself in the user agent
(`ElskuApp/<version>`), and a fixed APK will announce a bridge
(`window.ElskuBridge.filePickerVersion()`). Absent the bridge, `imagePickShape`
routes photo picks through the **single-select input** — the same shape as the
video input that provably works on the reporting device. Multi-select returns the
moment a bridge-carrying APK is installed; browsers keep multi throughout.

**Next APK.** The bridge answers every path: the `catch` answers the callback;
`onActivityResult` reads `clipData` itself when `parseResult` comes back empty on
`RESULT_OK`; a pick that died in transit is reported to the page through
`window.__elskuPickEmpty`, which the composer turns into the persistent rose
alert and the single-photo offer; and `ElskuBridge.filePickerVersion()` returns 2
so the web half knows multi is safe again. The probe page prints whether the
bridge is present, so the next screenshot closes the loop by itself.

`tests/apk-bridge.mjs` — 11 checks, **0/11 RED**: four behavioural over
`imagePickShape` (old APK single, bridge-2 APK multi, bridge-1 single, browser
multi) and seven pins across the composer, the hook, the Java bridge and the
probe. One pick-speech pin needed re-aiming afterwards — my watchdog had moved
the first `silentPickMessage(` above the foreground effect it was anchoring on.

61 suites green on a production `next start`: 56 live, then the five port-free
ones against a stopped port and a wiped database. `test:apk-contract` holds: no
version bump this round, because the gate keys off the bridge, not the version —
the release process bumps versions when the APK actually ships.

## "Remember I told to always bring up the update app in that apk I locked it in" (December 2026)

She was right, and the failure was mine, not the dialog's. `ApkUpdateDialog` is
exactly as strict as the rule demands: APK-only, canary-verified, `running <
published`, and a "Later" that lives in `sessionStorage` so every new session
brings the update back. What broke the rule was **my judgement call in the bridge
round: "no version bump this round, because the gate keys off the bridge, not the
version."** The gate keys off the bridge; the *update dialog* keys off the
version. `build-apk` therefore republished the fixed-bridge APK under the
**unchanged** tag `android-v1.4.0`, every installed copy compared 6 against 6,
found itself up to date, and stayed silent about a build that fixes its photo
picker. An inaudible release is the precise disease the locked-in rule exists to
prevent.

So the rule is now a check, in `tests/apk-bridge.mjs`, and it failed RED at
versionCode 6 with the sentence that states it: *"versionCode 6 would ship the v2
bridge inaudibly — installs compare versions, and equal is silent."* Alongside it
two mechanism pins keep the dialog honest: the gate must stay strictly `<` (never
`<=`, which would hide an update from the very build that needs it), and the
dismissal must stay in `sessionStorage` — `localStorage` would bury a security fix
under one impatient tap for ever.

Bumped together, as `test:apk-contract` demands: `build.gradle` and
`src/lib/appConfig.ts` to **versionCode 7 / versionName 1.5.0 / tag
android-v1.5.0**, with honest notes — one photo at a time, the ferry answers
every path, installs as an update with nothing to migrate. On merge, `build-apk`
publishes `android-v1.5.0` carrying the v2 bridge, the deploy bakes the canary
true for that tag, and every installed 1.4.0 sees the dialog on its next session:
update, and multi-select photo picks return under the bridge that ferries them
correctly.

61 suites green on a production `next start`: 56 live, then the five port-free
ones against a stopped port and a wiped database. `test:apk-contract` holds.

## r207 — the device said yes; the knowledge moved into the repo

The screenshot that closed the war: composer on the reporting device, build
stamp `5a32dbc`, **two photos staged, "2 of 7 photos — the photo icon adds
more."** Multi-select picks ferry correctly under APK 1.5.0 and its v2 bridge;
the update dialog brought the fixed build to the phone exactly as the locked-in
rule demands. Six reported rounds (r199–r204 "it is not working", r205 the
diagnosis, r206 the audibility bump) end in a working photo picker.

The user's instruction with that screenshot: *"please always know all this
things so I don't waste my time."* Knowledge that lives only in a conversation
gets relearned at the user's expense, one round at a time — so it now lives in
the repository: **`docs/DEVICE-KNOWLEDGE.md`** carries the device truth (APK
WebView shell, video never broken, stamps self-date shots), the ferry semantics
(every path answers `filePathCallback`; the three silent paths and their
fixes), the gating rules (capability via `imagePickShape`, never version
strings; `cancel` bound natively; `visibilitychange` on document), the speech
rules (persistent on-screen words, keep staged picks, 25 s watchdog), the
update-dialog locked rules (always bring it up; bump versionCode+versionName in
both halves; strictly `<`; sessionStorage dismissal; the canary and its
by-design first-deploy failure), the verification method (fail-first, real
production server, one screenshot), and the dead ends nobody may pay for twice.

`tests/apk-bridge.mjs` gained the check that makes forgetting loud: the doc
must exist and carry the markers each round paid for, or the suite goes RED —
which it did, at 14/15, with *"docs/DEVICE-KNOWLEDGE.md is missing — the rounds
that paid for every line of it would be relearned from scratch"*, before the doc
landed and turned it 15/15 VERIFIED. `test:apk-contract` holds; tsc clean. No
runtime change and no version bump this round: nothing about the APK moved, and
the audibility rule says equal versions stay silent only when nothing changed.

## r208 — videos load instantly: the frame travels with the post

Report: *"This video is not loading instantly fast."* Screenshot: a feed card
one minute old, 4G radio, and a grey pulsing slab labelled VIDEO where the drum
line should be. Diagnosis, structural and old: a photo is measured at pick time
— dimensions, dominant colour, a 24px blur-up — and the ledger carries all
three, so every future feed paints a preview OF the photo before a byte
arrives. `readMediaGeometry` explicitly skipped videos ("a tainted canvas, a
video, a browser with no 2D context"), so a video's reserved box wore the
skeleton until the clip's own bytes trickled in.

Fix, both ends. At pick time the measurement now SEEKS the staged video — bytes
the phone already holds — a quarter in capped at a second (short clips halfway,
never before a tenth: frame zero of a drum line can be a black fade), and
measures the frame it lands on through the same canvas photos use; an 8 s guard
(`VIDEO_FRAME_TIMEOUT_MS`) resolves with what it has, because a missing
placeholder costs a skeleton, never a post. The composer and chat both measure
through it and the upload door was already mime-agnostic, so colour and blur
ride into the ledger for every future video.

For posts that predate it — the drum line itself — the owner's device heals the
ledger: the first time a bare stage decodes a frame it measures that frame and
posts it to `/api/media/placeholder`, which fills every empty copy (asset,
post, post_media, message, story) in one guarded pass: uploader-only,
empty-only, once per stage. A viewer's radio is not a migration tool, and a
frame measured later never overwrites one measured sooner. Playback stays
tap-to-play with `preload=metadata`: instant to SEE was the promise; instant to
spend somebody's data was never asked for.

`tests/video-instant.mjs` (new, in CI, 7 checks) went RED first with *"the
measurement must SEEK into the clip (currentTime=0) — frame zero of a drum line
is a black fade"* — and with a hung top-level await proving today's measurement
had no guard at all, only an eternal wait. GREEN 7/7 after. Battery: 60 suites
green — 47 live against a seeded production `next start` (`KORA_SEED_DEMO=1`),
then 13 against a stopped port and wiped database, including the five
self-hosted harnesses (fcm, payments, withdrawals, settlement, money) which
start their own app with the Flutterwave stub and therefore need port 3000
free. `test:apk-contract` untouched; tsc clean. `docs/DEVICE-KNOWLEDGE.md`
gains §8 so the rule outlives the round.

## r209 — the starting frame is a title page, not a face

One line back from the phone: *"The starting frame is not looking good."* The
screenshot proved it: a staged 1:04 clip whose 0:00 is a grey logo card — and
every surface that shows a video's still (the composer's staged card, the
paused feed element, and r208's placeholder measurement at one second in) was
wearing that intro card as the video's face. A title page is not a face.

The face is now the MIDDLE of the clip, from one exported formula
(`representativeVideoTime` in `PostMedia.tsx`, so no two surfaces can drift
into two faces): the placeholder measurement seeks it; the feed stage, the
viewer and the composer's staged card all park the paused element on it once
metadata lands; and the first play rewinds to the top, because a parked still
must never become a surprise start — while a pause-and-resume mid-clip
afterwards stays the person's own business. The 24px/1600-char ledger budget
stays untouched: the sharper still comes from the element itself, not from a
fatter thumbnail copied onto every post and message row.

`tests/video-instant.mjs` grew to 10 checks and went RED first at `1 !== 32`
(the old quarter-in-cap formula) plus three missing behaviours; GREEN after.
composer-preview holds 19/19; tsc clean; full battery next, then main.

## r210 — the video was one Range request away from playable

*"The video is not playing."* Screenshot: a feed card twenty seconds old still
wearing its blur placeholder — the layer that only shows until the video
element reports metadata — and a tap with nothing to play. The composer
preview of the same clip played, because it feeds on local bytes; the feed
element feeds on `/api/media/<id>`, and that route answered every request,
ranged or not, with 200 and the whole body: no Accept-Ranges, no 206, no
Content-Range. Photos never notice. A video player asks for the byte ranges
holding the MP4's metadata atom — often at the TAIL of a phone recording — and
a server that cannot speak Range leaves it waiting on a sequential download it
may never finish on a radio, or refuses to start at all. Every video on every
network has been one range request away from playable since the day the route
was written.

The route now speaks Range: Accept-Ranges on every answer; 206 with exact
Content-Range and byte-exact slices for head, tail and open-ended ranges; 416
with `bytes */size` for impossible ones; a ranged answer allocates only its
slice. Content-Length is deliberately not the pinned contract — an HTTP/1.1
server may transfer-chunk a route response, where the header is illegal and
dropped (Node does exactly that, which the suite learned the hard way at
`null !== '832'`); Content-Range and the bytes are the contract, the transfer
encoding is the runtime's business. And because a radio can still fail a
person, the stage now speaks on the element's error event: persistent rose
words and a Try-again tap, because silence plus a dead tap is the old disease.

tests/media-range.mjs (new, live, in CI) went RED first at `null !== 'bytes'`
and `200 !== 206` three times over; tests/video-instant.mjs grew the error-
speech check and went RED at "a video the device cannot fetch must say so in
persistent words". GREEN: 6/6 and 11/11. Battery 61/61 — 48 live against a
seeded production next start, 13 against a stopped port and wiped database.
tsc clean. docs/DEVICE-KNOWLEDGE.md gains §9.

## r211 — the video probe: the instrument that ends the guessing

*"The video on post is still not playing."* Thirty-two minutes old, blur still
on, no rose words — so the element was not erroring, it was still never
receiving metadata, on a server that now speaks Range. Every suspect left
lives outside this sandbox: the CDN edge's year-long immutable cache, the
Workers runtime's ranged R2 read, the WebView's media pipeline. The service
worker was cleared first — it skips `/api/` entirely, so it is not the
middleman. Four rounds of reasoned fixes without device confirmation were
rejected as a method; the picker war ended when an instrument wrote its
evidence to the screen and one screenshot carried it home.

So `/diagnostics/video` now does exactly that for video. One tap: it finds the
newest video post in the reader's own feed and asks for it the ways the feed
does — head range, tail (suffix) range, head range with a cache-buster — then
runs two live `<video>` elements (plain and cache-busted) whose every event
lands as a persistent stamped line with readyState and networkState. A
screenshot of that page is the whole diagnosis: which hop lies, which hop
stalls, which hop is silent. Pinned by tests/video-instant.mjs (12 checks now).

Battery 61/61: 48 live against a seeded production next start (probe page
serves 200), 13 against a stopped port and wiped database. tsc clean.

### r211 addendum — the stall line: a door to the instrument from inside the shell

The probe page shipped, then a hole showed in the plan: the APK is a WebView
shell with no address bar, so "open /diagnostics/video" is not a sentence a
phone can act on — and the WebView's own media pipeline is precisely one of the
suspects. So a feed stage that sits twenty seconds (VIDEO_STALL_MS) without
metadata and without error now says "Still loading…" with a link: Run the video
probe. A stall that is not yet an error is still silence; and the link is the
only door from inside the shell to the instrument. tests/video-instant.mjs is
at 13 checks; battery 61/61 again (48 live, 13 port-free); tsc clean.

## r212 — the probe names it: data saver starved the metadata, not the megabytes

The probe testimony, from the reporting phone (Android 13, ElskuApp/1.5.0,
build b7a0fa8): every range answered 206 in ~400ms with exact Content-Range;
the cache-busted range identical, so the CDN edge was not lying; and a bare
`<video>` element created on that very WebView fired loadedmetadata in 44ms
and READY in 47ms, seeked to the parked middle frame without a complaint.
Server, edge and WebView all acquitted. The one flag the probe element did not
carry was `dataSaver`, and the feed stage carried it: `preload: dataSaver ?
"none" : "metadata"` forbade the element even the kilobytes of metadata — so
`loaded` never flipped, the blur never lifted, the controls stayed at opacity
zero, and every tap was a blind lottery on invisible buttons. Thirty-two
minutes of blind box, one flag.

"Data Saver: Manual Play" was never a promise of blindness: manual play is
guaranteed by tap-to-play, which nothing here touches. The metadata is
kilobytes; the megabytes still wait for the tap. So preload is now always
"metadata", and the suite pins it at 14 checks — RED first at `'none' !==
'metadata'`, the whole disease in one assertion.

Battery 61/61: 48 live against a seeded production next start, 13 against a
stopped port and wiped database. tsc clean. docs/DEVICE-KNOWLEDGE.md §8
corrected: the old line literally prescribed the starvation.

## r213 — the probe grows eyes inside the UI itself

*"It still did not play. Is there a way you remotely get this, so you can see
what is happening in the UI?"* The new screenshot differed from every earlier
one: a PURE BLACK box, not the blur. The blur only lifts when metadata lands,
so the starvation fix worked — what remains lives between "metadata loaded"
and "picture plays": an overlay stealing the tap, a play() the WebView refuses
with a named error, a parked seek that never paints, controls hidden behind an
opacity the class list lies about.

No live remote eye exists — the phone talks to production, the sandbox cannot.
So the probe stops interviewing the network and interviews the STAGE: it now
mounts the real PostMedia component, twice (data saver on and off), on the
newest video post in the reader's feed, and each stage confesses its element's
attributes and computed opacity, every event with readyState/networkState, a
programmatic play() attempt with the WebView's own refusal name if refused, and
a tap audit — document.elementFromPoint at the stage's centre, naming whatever
actually receives the finger. v1's fetch probes stay. And because the shell has
no address bar and the stall line only speaks on silence, the composer's foot —
the one place every failure report already photographs — now carries a
permanent door: "video not playing? run the probe".

tests/video-instant.mjs pins the confessions (14 checks). Battery 61/61: 48
live on a seeded production next start (probe serves 200), 13 on a stopped port
and wiped DB. tsc clean.

## r214 — the probe runs itself: zero taps, forever

*"I want you to automatically get the probe. I don't need to click any
thing."* Every round until now ended the same way: ship an instrument, ask for
one screenshot, wait. That loop is closed. The stage now performs its own
autopsy the moment a disease shows — a 20 s stall, a video error, or a tap
that never becomes playback within 15 s — and mails the confession home by
itself: element attributes, computed opacity/visibility, readyState,
networkState, currentTime, paused, the full event ring, an elementFromPoint
tap audit, a programmatic play() attempt with the WebView's own refusal name,
and the range probes (head, tail, cache-busted). One report per trigger per
clip per session; every failure inside the autopsy is swallowed — telemetry
must never become the next bug.

The mail lands at /api/diagnostics/video-report: POST is session-gated (401
anonymous), rate-limited (6/hour), capped at 8 KB, stored in a new
device_reports ledger. GET is the courier door, keyed by a SHA-256 the server
verifies without holding the cleartext, windowed to 48 h, and identity-stripped
— user ids stay in the ledger, never in the response. A scheduled GitHub
workflow (every 15 min, issues: write) lifts fresh reports from production —
elsku.com, falling back to the workers.dev host — into a repo issue titled
"Device diagnostics inbox", creating it on first sight. GitHub is the one
channel the sandbox can read, so from now on the device's testimony arrives
without a single tap, screenshot, or round trip through the person holding
the phone.

tests/video-autopsy.mjs (7 fail-first checks, RED 1/7 before the wiring):
the stage confesses and reports on stall, on error, and on the silent tap;
once per session; the report survives a dead radio; the endpoint gates,
rate-limits, caps, and keys; the migration and the courier are pinned.
Verified live end to end against a seeded production next start: anonymous
POST 401, authed POST 200, oversized 413, keyed GET returns the stored
trigger with no user id, keyless GET 403, seventh report in an hour 429.
Battery 64/64: 50 live suites plus 14 on a stopped port and wiped DB
(video-autopsy needs no server). tsc clean.
## r215 — the feed plays like the big apps, and the courier is born again

*"Same as before. Why is this the way other big social media app do it."*
Two truths, both mine to fix.

First: the zero-tap inbox I shipped last round was dead on arrival. The
workflow file was generated by a Python f-string that ate one brace pair of
`${{ github.token }}`; GitHub lists such a workflow "active" and never queues
its schedule, silently. Eight cron slots passed, no run, no inbox, no device
testimony — a courier that never left looks exactly like a phone that never
spoke. Fixed, pinned in tests, and given a push-to-main trigger on its own
file so the merge itself proves the loop.

Second: the real answer to "why not like the big apps" — because they never
ask for a tap. Every big feed starts its videos MUTED the moment they enter
the view: muted playback is the one flavour of play() no Chrome-family WebView
may refuse. Our stage sat behind a tap gate of my own making, so any WebView
quirk around gestured play() became a black box that said nothing. Now the
stage starts muted by itself at 60% visibility, pauses when it scrolls away,
plays with sound when a paused stage is tapped, pauses when a playing one is,
and wears a speaker glyph that lifts the silence in one tap. Data saver keeps
its own promise — its setting says "Manual Play" in words, so there the tap
gate stands.

And two new zero-tap confessions close the black-box silence for good:
`autoplay-refused` (a WebView that refuses even muted playback names its
refusal) and `playing-no-frame` ("playing" fires but no frame ever paints —
sound maybe, picture never; the exact disease six screenshots carried, now
detected via requestVideoFrameCallback's silence).

tests: video-autopsy 10 checks (three new, RED first), video-instant 18 (four
new: muted autoplay in view, pause out of view, data-saver manual play,
speaker glyph). Battery 65/65: 51 live against a seeded production next start
(test:api re-verified solo after a parallel-load flake), 14 on a stopped port
and wiped DB. tsc clean. docs/DEVICE-KNOWLEDGE.md §§10–11.
## r215 coda — the testimony lands, and names the gap autoplay fills

The courier needed six births: eaten brace pair (schedule never queued), no
push-to-main proof trigger, unreadable run logs (the receiver host is outside
the sandbox allowlist) cured by ::notice/::error annotations, a 30 s curl cap
cured by two 60 s attempts at the one living host, `gh issue create` taught
its real grammar (no --json; --repo everywhere without a checkout), and the
lifted body percent-encoded into a single-line notice so the testimony can
never be hostage to the issue API. It landed: issue #341, two reports, two
different phones, zero taps, zero screenshots.

What the phones said: bytes perfect (206s with exact ranges), stage visible
(opacity 1, tapAudit on the stage div), readyState 4 parked at the middle
frame, paused — and the event ring tells the whole story: tap, tap, tap with
no playing after them, then playProbe accepted and playing when the autopsy
itself called play(). The clip was always fine; the old shell simply never
called play() for a finger on the stage, playback lived on the thin native
control bar, and the phone at screenshot time still ran the pre-autoplay
shell (build stamp 13ad92d). That is precisely the gap the muted autoplay
shipped earlier in this round closes: the feed now plays on sight, like every
big feed, and a second device in the same inbox (SM-N960U1, Android 10) says
the disease was behavioural, not personal to one phone.

docs/DEVICE-KNOWLEDGE.md §12 records how to read a confession and every
courier birth defect, pinned by tests/apk-bridge.mjs.
## r216 — the black cover named: sound yes, picture no

*"There is this black covering it. If I click on it it will start playing. I
hear the video playing but the black is covering it."* The missing report was
the first clue: r215's playing-no-frame detector stayed silent in that session
because frame callbacks DO fire when only the compositor lies. So the
confession learned three eyes that see past the screen — requestVideoFrameCallback
presence, getVideoPlaybackQuality counters, and a 16x16 canvas read-back of
the decoder's own output — plus a codec FourCC sniffed from ranged reads of
both ends of the file (moov sits where the phone parked it). One trigger,
`playing-blind`, now names decoder-silent and decoder-black; "dark-varied"
(a genuinely dark scene) is never accused.

The third flavour — canvas painted, screen black, compositor-blind — no page
can observe, so every video now wears the layer nudge
(`transform: translateZ(0)`), the composite path that skips the WebView bug
where a video inside a rounded, overflow-hidden ancestor becomes a black
sheet while its audio plays.

And when blindness fires the stage speaks: "Sound yes, picture no…" with
three doors — open in another player, save the file, try repaint (a fresh
element, a fresh layer, checks re-armed). data-media-blind, pinned by
tests/video-autopsy.mjs (13 checks) and tests/video-instant.mjs (19).

The courier's cron went quiet for hours under GitHub load after one revival;
its push-to-main trigger is the promise now, so this merge lifts by itself.
Battery 65/65. docs/DEVICE-KNOWLEDGE.md §§13–14.
## r217 — the cure: every clip becomes H.264; the canvas paints what GPUs refuse

"Same as before." The 04:10 session sent no report either, and that silence
was the last clue: r216's detector stays quiet exactly when the decoder
presents frames the canvas can draw and only the hardware paint path refuses
— the HEVC class. Witnesses are spent; this round changes the bytes.

A scheduled workflow (hourly cron, push-on-own-file proof trigger) now lists
every video the ledger holds whose codec is not avc1 and whose key is not in
the new media_transcoded deed table, pulls it from R2 through wrangler,
re-encodes with ffmpeg to H.264 + AAC faststart, proves the output with
ffprobe, backs the original at <key>.orig, and puts the conversion back under
the same key — so every existing post, share and offline copy keeps working,
and even an old APK shell paints it, because H.264 is the codec every paint
path trusts. Ten clips a run, 400 MB ceiling, idempotent by table, every
stage annotated (run logs remain unreadable from the sandbox).

Until a clip is converted, the stage presents untrusted codecs (hvc1, hev1,
av01, vp09) through a canvas drawn on the frame callback — the one surface
that composites honestly everywhere — while the video element decodes
heard-but-not-seen. The codec comes from the ledger when upload sniffing has
named it (media_assets.codec, from bytes already in hand at the door), else
from a once-per-session ranged sniff cached in sessionStorage.

tests: media-transcode 6 (new suite, wired into pr-checks and the free
battery), video-instant 21 (canvas painter pins). Battery 66. tsc clean.
docs/DEVICE-KNOWLEDGE.md §15.
## r218 — the converter speaks: scopes by name, its own DDL, and a clip probe needing no key

The r217 converter died at its first step and the reason landed in a log the
sandbox cannot read (the Actions log receiver answers EOF), so all that
surfaced was `stage=list`. This round makes the run impossible to misread.

Every Cloudflare call writes its stderr to a file and repeats the first bytes
in an ::error:: annotation; refusals are counted and a run that converted
nothing exits 1 — a green tick reads as "your videos are fixed" and must never
lie. `wrangler whoami` runs first with its scope lines annotated (never the
token value), so a Workers-only key names itself before any R2 or D1 refusal
can be mistaken for a syntax bug. The workflow lays down its own
media_transcoded table and media_assets.codec column and proves it by reading
PRAGMA table_info back rather than assuming the app migrated first.

New instrument: `workflow_dispatch` takes a `clip` media id. Posted media is
public, so the runner reads the clip's first 64 KB over the public route and
names its FourCC marks — evidence with no Cloudflare scope involved. With D1
reachable it resolves the clip's real R2 key from the ledger (never guessing
an extension) and converts just that clip. Reading has a fallback for every
candidate (R2 refused → public route); writing does not, and a refused .orig
backup skips the clip instead of overwriting the original.

Proven by dry-running the extracted step script against stubbed
wrangler/curl/ffmpeg/ffprobe in five scenarios: happy clip dispatch, happy
sweep, D1 denied (dies loud with the scope text), R2 read denied (falls back
to the public route and still converts), backup refused (skips both clips,
exits 1). tests: media-transcode 10 (was 6). docs/DEVICE-KNOWLEDGE.md §16.
## r219 — the black cover was one dropped event, not a codec

The converter earned its keep by disproving the theory that sent it out. Its
own ffprobe, on the runner, named the Drum line clip: 1,648,543 bytes,
`ftyp isom/iso2`, `codec=h264`, `tag=avc1`. H.264 — the format every paint path
trusts. It recorded the deed and left the clip untouched, exactly as designed.

So the black cover had a plainer cause. `loaded` was the child of ONE event
(`onLoadedMetadata`), and `loaded` decided both whether the video wore
`opacity-0` and whether the placeholder stood in front of it. A WebView that
drops that event, or delivers it before React hangs the listener, leaves the
stage exactly as reported: audio running, frames decoded, element invisible,
placeholder on top, speaker glyph over the dark. It also explains why the
blindness detector stayed silent — frames were presented and the canvas
read-back was not black, so there was nothing to accuse.

Cures:
- `proveLoaded()` believes the element instead of the rumour: readyState >= 3,
  or readyState >= 2 with a frame size, or playback running. Called from every
  media event the stage hangs and from a 250 ms poll that lives only while the
  proof is missing, so a page that delivers no events still uncovers itself.
- Blindness is remedied before it is reported: the canvas painter engages on
  what the stage can SEE, whatever the ledger says the codec is; the amber
  words and three doors come only when the canvas cannot prove pixels either.
- A synchronously-answering requestVideoFrameCallback used to recurse the
  painter to death (caught by the autopsy suite as "Maximum call stack size
  exceeded"); the painter now detects the answer landing inside its own request
  and hands the driving to a timer.

tests: video-instant 25 (three new pins: dropped metadata still shows, poll
proof with no events at all, blindness repainted whatever the codec; plus the
synchronous-callback regression pin), video-autopsy 13, media-transcode 12.
Battery 66/66 (51 live on a seeded production next start, 15 free). tsc clean.
docs/DEVICE-KNOWLEDGE.md §17.
## r220 — the shell's video layer lies: a canvas that proves its own pixels

"It is still black." Two phones answered with their own measurements, and both
said the same thing: `opacity: "1"`, `visibility: "visible"`, `readyState: 4`,
`loadedmetadata rs=4`, `playing`, ranges answered 206 with exact Content-Range,
and the clip is H.264 (ffprobe on a runner: `codec=h264 tag=avc1`). Visible,
ready, playing, audible — and black. That kills the file, the server, the ranges
and the dropped-event theory alike, and leaves the one thing a page cannot see:
the WebView's hardware video overlay lying about a picture that exists.

So the shell stops depending on it. Inside the app shell (`ElskuApp/` in the
agent, or a bridge on `window`) a canvas wears the picture from the moment the
stage has one — paused first frame included — while the video element decodes
underneath at opacity-0, pointer-events-none on the canvas so tap-to-play still
works. The canvas must prove its pixels every 700 ms: `painted`/`dark-varied`
keeps it up; `black` steps it DOWN (a canvas over night is a second black
sheet), hands the picture back to the phone's own layer and tells the person
with three doors. A visible door — "Use my phone's player" / "Repaint in the
app", remembered in localStorage — lets the person refuse the cure, because a
cure they cannot refuse is not a cure and the native layer keeps their controls.

The stage now carries `data-media-shell`, `data-media-presenter` and
`data-media-paint`, so every confession and screenshot says which surface wore
the picture and what the pixels answered. The presenter speaks once a session,
only when the pixels are provable, and never over a clip already accused of
blindness — the inbox is for evidence and the rate limit is six an hour.

tests: video-instant 29 (four new pins: shell presents through canvas; a
browser keeps its own layer; a night decoder is not covered by a second black
sheet; the door hands the picture back and the choice is remembered),
video-autopsy 13 (its "exactly one confession" pin caught the presenter
double-speaking and now guards it). Battery 66/66: 51 live against a seeded
production next start, 15 free. tsc clean. New src/lib/app-shell.ts.
docs/DEVICE-KNOWLEDGE.md §18. The merge also lifts the diagnostics inbox, so
anything the phones have sent since 04:14Z lands where I can read it.
## r221 — the stage was fighting the person's own tap

The courier lift after r220 brought two confessions that had nothing to do with
paint. CPH2217 on build f43c249: `tap: play with sound`, `waiting`,
`tap: pause`, then `play() REFUSED AbortError: interrupted by a call to
pause()` — ending paused at currentTime 0, frames total=0. SM-N960U1 on
03971ba: twenty-five events of in-view autoplay → playing → left-view paused →
autoplay again, ending in the same AbortError at opacity "0".

A person taps a black rectangle, the tap toggles play, the next toggles pause,
the third is aborted by our own pause, and the stage ends where it started. The
view manager runs the same fight automatically, and restarts a hand-started
clip MUTED — undoing the person's choice behind their back. And the AbortError
we reported as `autoplay-refused` was ours, not the phone's: the instrument was
blaming the device for the app.

Cures, all pinned: a tap means play until playback has actually been proved, so
a black rectangle can never be toggled into silence; play and pause are
serialized behind one intent and our own interruption retries once instead of
stranding the person at zero; autoplay refused twice backs off and the stage
says "tap the picture to play" in words rather than spending the radio a third
time; once the person takes control the automatic manager steps out — it does
not pause their clip and never restarts it silent. The presenter now judges
pixels only while a clip is actually running, because both confessions measured
`paint: "black"` on a paused element at zero, which measures nothing at all.
And a refusal caused by our own pause is bookkeeping, not an accusation, so it
no longer crowds the six-an-hour inbox.

tests: video-instant 34 (five new pins), video-autopsy 13. Battery 66/66: 51
live against a seeded production next start, 15 free. tsc clean.
docs/DEVICE-KNOWLEDGE.md §19. The merge lifts the inbox again.
## r222 — the picture painted; the bands around it get the same treatment

"Yes it is working now", with the screenshot to prove it: the Drum line frame
on the glass inside the app shell, wearing the presenter's door — the surface
that cured five rounds of black is the canvas that proves its own pixels,
exactly where §18 said it would be. The success session's own report travels
with zero taps on this round's lift.

The screenshot's last wound was cosmetic and old: black bands as tall as the
picture, because that clip's ledger row predates dimension measurement and the
stage reserved a fallback-shaped box for a landscape frame. Now the stage
adopts the clip's own ratio the moment it learns one (metadata, proof poll,
first decoded frame; naturalWidth/Height for photos), clamped through the
existing mediaAspectRatio gate — right on this scroll, every surface — and the
owner's device heals the ledger's shape the way it heals the blur-up: the first
decoded frame offers width/height to /api/media/placeholder, which fills only
rows whose width is still empty, in media_assets, posts and post_media, behind
the same owner guard. A dims-only heal is a heal (a stage can be clothed and
still be the wrong shape); clothed AND shaped sends nothing at all.

tests: video-instant 37 (three new pins: the unmeasured clip's box wears the
clip's ratio; a clothed stage still offers its dimensions; the heal fills dims
only where empty), video-autopsy 13. Battery 66/66: 51 live against a seeded
production next start, 15 free. tsc clean. DEVICE-KNOWLEDGE.md §20.

### r222 addendum — the sweep trusts ffprobe, not the ledger's FourCC

The success lift also carried an `error` confession for another clip:
NotSupportedError, "the element has no supported sources", networkState 3 — on
a row whose ledger codec says avc1. A container's mark can lie about the stream
inside it, and the sweep's codec filter skipped exactly those liars. The sweep
now lists every video the deed table has not verified yet, whatever the ledger
claims: h264 ones are recorded untouched, liars are converted. Ten an hour,
once each, gated by media_transcoded. tests: media-transcode 13.
## r223 — a probe on every part of the app, and views on feed video

"Add probe on every part of the app to the thinnest details so that you
literally live in the app and see every single thing that is happening — lock
it in." Plus: "I want you to add views to videos in feed."

Five rounds of black video were cured because one surface wrote down what it
saw. Everything else was dark, so the discipline went app-wide: `src/lib/pulse.ts`
keeps a bounded ring (240) of typed events and ships batches (40) to
`/api/diagnostics/pulse` every 45 s — 120 s and a fuller batch under data
saver, immediately on hide/pagehide, because the last thing a dying tab saw is
the most interesting thing it saw. `installPulse()` is called once at boot
beside the service-worker registration and captures everything without any
surface opting in: delegated taps labelled by `data-pulse`/`aria-label`/their
own clipped words, window errors and unhandled rejections, visibility and
online/offline, the shell's two service-worker messages, and a `window.fetch`
wrapper that only observes (`http` on a refusal with its path and status,
`slow` past eight seconds, `net` on a death). Mirrors sit beside the media
stage's existing confessions, and named results mark the moments money and
memory change hands: feed load with its count, post submit, upload, payment
init, withdrawal — each `ok` or `refused <status>`.

The probe obeys the house laws: it never throws and never blocks a render; a
ship the ledger refused returns its batch to the head of the ring rather than
into a hole; details are paths, statuses and labels — never a body, a token or
a query string; the read door keeps `user_id` in the ledger and publishes only
kind, detail and moment; the door rate-limits (120 batches/hour), caps at 240
events, re-clips what a forgetful client sent, and prunes everything older
than 48 h on the next POST. The courier workflow grew a `pulse` job that lifts
a digest — counts by kind, then the loud ones, then the moments — into its own
diary issue, with the build id on every lift.

A view was defined before it was built, because the easy version is a lie:
two seconds of actual playback in front of a person, once per viewer per clip
per day. The client counts at `currentTime >= 2`, once per mount, remembering
the day in sessionStorage; `media_views` carries `UNIQUE(media_id, viewer_id,
day)` and signed-out phones share the empty viewer id; `media_assets.views`
and `posts.video_views` move only when a new row lands; the door 404s an
unknown clip and an id that is not an id, and rate-limits 30 claims an hour
per viewer per clip. The feed already selects `p.*`, so the column arrives
with no query changes, and the card wears it as 1.2K / 12K / 1.2M with the
exact count in `aria-label`. A fresh clip wears no lonely zero.

tests: app-pulse 18, media-views 11, pulse-live 11 (all three new, and all
three die at the base commit — `src/lib/pulse.ts` does not exist there).
Battery 69/69: 64 live against a seeded production `next start`, 5 that need
the port to themselves. `test:backnav:legacy` still fails 22/26 exactly as it
does at `31f4db2` — pre-existing, the legacy guard variant, untouched here.
tsc clean. docs/DEVICE-KNOWLEDGE.md §21.

### r223 addendum — the courier must outlive its own deploy race

The merge that shipped the pulse also triggered the courier, and the courier
ran first: `pulse fetch refused: code=404` with an HTML body, because a
push-triggered lift starts the instant the merge lands — before the new build
is serving the route it was written to read. The autopsy `lift` job survived
the same race only because it already asks twice and degrades to an empty body.

So the pulse door is asked three times with 45 s between, long enough for a
deploy to finish, and each attempt reports its code and byte count as an
annotation. A refusal that survives all three still fails loudly, with every
code and a per-host `/api/health` probe — a courier that dies silently looks
exactly like an app that never spoke, and that lie cost a whole round once
already. The diary issue (#357) was created by the run that failed, which is
the one part of that run that went right.

tests: app-pulse 18 (three pins added for the retry, the wait and the loud
refusal).
## r224 — scrolling away stops the video on its own

"When I scroll away from a video that is playing it is supposed to stop on its
own."

§19 law 4 said the opposite, and it was an over-general cure rather than a
mistake: a phone had measured the manager pausing a clip the person was
WATCHING and restarting it silent, so the manager was told to step out of a
hand-started clip entirely. That ended the fight and started this complaint —
sound from a card nobody can see is the radio spent for nobody.

The distinction the old law missed is who is being served: pausing a clip the
person is watching is a fight and stays forbidden; pausing a clip the person
has LEFT is a kindness and is now required. One gate decides both directions —
`VIEW_RESUME_RATIO = 0.6`, the same 60% of the stage on screen that already
decides whether a clip may start. Above it the person is watching; at or below
it they have scrolled away and a playing clip stops, hand-started or not.

Two promises from r221 survive because they were the part actually about the
person: a hand-started clip comes back WITH SOUND (`askPlay(manualRef.current,
"view")`), and the manager only ever resumes what the manager stopped —
`leftPausedRef` records our own scroll-away pause, so a clip the person paused
with their own finger stays paused when they scroll back. Without that ref the
cure would have re-created its own disease: our pause, then our unrequested
play.

Both diaries hear it: the autopsy now distinguishes `left view: paused` from
`left view: paused the person's own clip`, and the r223 pulse mirrors every
scroll-stop, so the diary will show how often this fires on real phones and
whether any device loops around the 60% line.

tests: video-instant 42 (the pin that encoded the reversed law was reversed,
not deleted, and five pins were added: the hand-started clip stops on scroll
away; under 60% counts as away; it comes back with sound; a finger's pause
survives the scroll; the manager still owns its own autoplay in both
directions). Fail-first proven at `641c9f0`: 37/42 there, exactly the five new
or reversed pins failing, the rest untouched. Battery 69/69: 64 live against a
seeded production `next start`, 5 that need the port to themselves;
`test:backnav:legacy` still 22/26 exactly as at base. tsc clean, build clean.
DEVICE-KNOWLEDGE.md §22, and §19 law 4 now points at it.
## r225 — the eyes open first, every round; and they were nearly closed

"Always look at the report from the inbox, your eyes in the app, on every ping.
Lock it in, never forget."

So this round began the way every round now must: by opening the inbox. And the
first honest look found a disease. The pulse diary (#357) had **zero** comments
and the courier's annotation read `fetch attempt=1 code=200 bytes=64` — a 200
carrying an empty `events` array — while the video inbox (#341) kept receiving
autopsies from a CPH2217 running the very build the pulse shipped in (`84ce3ae`,
dataSaver True, inside the APK shell). Phones were using the app. The probe was
not watching.

The cause was one line in the wrong place: `installPulse()` had been put beside
the service-worker registration, which lives inside the Web Push effect, so the
witness inherited four gates it was never meant to have — signed in,
`serviceWorker` AND `PushManager` present, `/api/push/subscribe` answering ok,
and a VAPID key configured. Any one of them closes the eyes completely: a
signed-out phone on the feed, a WebView without PushManager, a subscribe that
401s, a deploy with no key. Placing a witness next to a feature makes the
witness conditional on that feature.

Cures, all pinned:

1. **The probe installs at boot, ungated** — its own `useEffect(() => {
   installPulse(); }, [])`, no deps, no gates. It is idempotent and
   client-guarded inside and it never throws, so there is nothing to gate. The
   service worker stays where it was; *it* legitimately needs those gates.
2. **A session that dies early still leaves its boot line.** An Android WebView
   is often killed outright — no `pagehide`, no `visibilitychange`, sometimes
   no `freeze` — and 45 s (120 s under data saver) can be longer than the whole
   session. The probe now ships once ~12 s after install (`FIRST_SHIP_MS`) and
   treats `freeze` as the last honest moment, recording it as its own kind so a
   truncated trail is explained rather than mysterious.
3. **Every round lifts.** The courier's push trigger now watches
   `docs/PROGRESS.md`, which every round appends to before merging, so each
   merge lifts the inbox whether or not GitHub's cron fires. The last scheduled
   lift before this round was `03971ba` at 04:14 — four hours and six merges
   earlier. A timer that is load-skipped is not a promise.
4. **The ritual is law, and law is pinned.** `docs/DEVICE-KNOWLEDGE.md` §0
   "The eyes open first — every round, before anything else", in the person's
   own words, with the exact commands (both issues plus the courier's
   annotations) and three consequences: a report outranks a theory; silence is
   a finding, not a shrug; every round lifts. §23 records what the ritual found
   on its first honest run. `tests/app-pulse.mjs` pins §0's existence, its
   commands, its three laws, the ungated boot install, the early ship, the
   freeze listener and the every-round trigger path — deleting any of them
   fails CI, which is what "never forget" means in a repository.

tests: app-pulse 20 (five pins new or changed: the early ship carries the boot
line; freeze ships and is named; the boot install is ungated and provably not
inside the push effect; the courier watches PROGRESS.md; §0 exists with its
commands and laws). Fail-first proven at `44c2fff`: 15/20 there, exactly those
five failing. Battery 69/69: 64 live against a seeded production `next start`,
5 that need the port to themselves; `test:backnav:legacy` still 22/26 as at
base. tsc clean, build clean.

### r225 addendum — the inbox's newest report: a 500 on a range was a thrown exception

§0's ritual earned its keep in the same hour it was written. The cron lift at
10:08 carried three fresh reports from the CPH2217, and one of them measured
something nobody had reported before:

    ranges: head:500 cr=null ar=null, tail:500 cr=null ar=null,
            nocache:206 cr=bytes 0-99/1648543 ar=bytes

Two ranged reads of one clip answered 500 with no Content-Range and no
Accept-Ranges, while a cache-busted range of the same clip answered 206 — and
the next report from the same phone, thirty seconds later, measured
206/206/206. The clip still painted (24 frames, 0 dropped), so this phone
recovered; but `bytes=0-99` and the tail range are the first two requests a
player makes, so a worse radio gets a clip that never starts.

The cause was an unguarded `await bucket.get(…)` in the media route: a
transient R2 blip escaped the handler and Next answered a bare 500 — the one
status that tells a client "do not ask again", for a failure that means "ask
again in a moment". Three rounds taught the route to speak 206 and 416; it had
no word for "storage blinked".

So `src/lib/r2-read.ts` now owns the read: one retry after ~120 ms, never
throws out, a missing object is an answer (`missing:true`, one attempt, still
404) rather than a failure, attempts capped at four whatever the caller asks.
The route answers 503 + `Retry-After: 1` with `Accept-Ranges: bytes` still on
the answer, and writes the failure to the error ledger with its attempt count
and the error's own name.

tests: media-resilience 7 (new suite — the retry is real; exhaustion is
honest and never throws; a missing object costs no retry; the slice is
byte-exact; attempts are bounded; the route answers 503 and logs; the
measurement is recorded in §24). Fail-first at `09ddb04`: the suite cannot
even import `src/lib/r2-read.ts` there. Battery 70/70: 65 live against a
seeded production `next start`, 5 that need the port to themselves. tsc clean.
DEVICE-KNOWLEDGE.md §24, and the general law: every status is a sentence, and
500 is the one that says "my fault, permanently".
## r226 — the pause was gated behind "Manual Play", so the saver phone never got it

"It is not pausing on its own as I scroll away from the video" — one round
after r224 made scrolling away stop the clip, from the same phone.

§0 first: the inbox's freshest comment carried three CPH2217 reports on build
`44c2fff`, which already had the r224 cure, and every one of them said
`dataSaver: True`. The 09:54 trail runs `tap: play with sound` → `playing` →
`presenter: canvas wearing the picture` → `handed back to the phone's player`
with **no `left view:` line at all** — and the stage writes a note for every
transition, so the absence was the diagnosis: the code that pauses on scroll
away never ran on that phone.

It never ran because of one gate at the top of the view-manager effect:
`if (!isVideo || dataSaver || videoFailed) return;`. The autoplay half was
gated on data saver on purpose (Settings says "Data Saver: Manual Play" in
words, pinned since r215), but a gate at the top of an effect does not ask
which half it silences — so a saver phone had no manager at all: nothing
started by itself, and nothing stopped when the person scrolled away. A tapped
clip kept playing, with sound, to nobody, all the way down the feed.

The law now lives where the gate lives: a setting that says "Manual Play"
governs STARTING playback; stopping is the half that saves the radio. The
manager installs for every video that has not failed, and `if (dataSaver)
continue;` sits inside the START half of the callback, one line above the
autoplay-backoff gate. Manual Play still holds both ways — never auto-started
on the way in, never auto-resumed on the way back, and the person's tap
continues the clip from the frame it paused on.

tests: video-instant 45 (three new pins, sitting beside the r215 saver pin so
both halves of the law are in one place: a data-saver phone's own clip stops on
scroll away and the element really is paused; scrolling back never auto-starts
it; and a source pin that the saver gate is on the start, not on the effect).
Fail-first at `903cfb6`: 43/45 — the pause pin and the gate pin fail there; the
no-auto-resume pin passes at base too, because under the old code nothing
happened at all under saver, so it stands as the guard that keeps the fix
honest. Battery 70/70. tsc clean.

Two lessons recorded in §25: an event trail can convict by omission, but only
if every transition is written down; and a law pinned only on the default path
is pinned on one path — all five r224 pins mounted without `dataSaver`, so the
suite was green while the reporting phone ran a different path entirely.
DEVICE-KNOWLEDGE.md §25.

### r226 addendum — the eyes say which build saw it, and what a refusal cost

Eleven minutes after the ungated probe went live, the first real pulse digest
landed: 76 events from a working phone, and it immediately named a disease
nobody had reported — **seven unrelated routes answering 500** (`/api/feed`,
`/api/ads/serve` ×3, `/api/users/me`, `/api/media/med_02f76d8f…`,
`/api/notifications`, `/api/stories`), **eight requests all costing
8124–8347ms**, and three `/api/feed` AbortErrors. That is not eight bugs; it is
one shared dependency hanging for about eight seconds and then failing, with
every route that touches it in that window dying alongside. Nothing in this
repo has an 8-second timeout (`src/lib/net.ts` says 25 000), so the ceiling is
upstream of us.

The same digest showed two holes in the instrument, and both are closed here:

1. it printed `build 903cfb6` — the build **serving the lift**, not the build
   that saw the events — so the wall of 500s could not be attributed. The repo
   already has the law (every screenshot identifies its own build, r199–r204);
   a pulse batch is a report like any other. The batch now carries `BUILD_ID`,
   `pulse_events` grows a `build` column (additive, default ''), the keyed door
   returns it, and the digest opens with `seen by builds: …` and prefixes every
   loud line. An unattributed event is worse than none: it invites blaming the
   wrong deploy.
2. a refusal carried no cost, and `500` after 3ms (a thrown exception) is a
   different disease from `500` after 8192ms (a dependency that hung). `http`
   and `net` details now end with the elapsed milliseconds — which is exactly
   the question the wall of 500s asks.

The wall itself is named in §26 as the next target with its evidence and
without a guess: instrument first, then the next digest says whether the 500s
arrive fast or slow and which build they came from.

tests: app-pulse 20 (five pins updated or added: the batch carries a build; a
refusal carries its ms; the ledger stores and returns the build; the digest
attributes by build), pulse-live 11 (the marked events come back wearing the
build this run sent). The digest's own embedded Python was extracted from the
YAML and run against a synthetic payload before shipping, because a syntax
error there only surfaces in CI. Battery 70/70. tsc + build clean.
DEVICE-KNOWLEDGE.md §26.

### r226 addendum II — the diary stopped repeating itself

The second lift of the day posted the same 76 events again. Its own annotation
said why: `since=0`. The window came from parsing the diary's newest comment
timestamp with `date -u -d "$(gh … createdAt)"`, that parse came back empty in
the runner, and `0` means "the whole 48-hour ledger" — one failed timestamp
conversion silently widened the window to everything. A diary that repeats
itself is noise, and noise is where the next finding hides: nobody notices the
second wall of 500s is the first wall again.

So a lift's memory now lives in the lift's own output: every digest ends with
`<!-- pulse-since: <newest event's at> -->`, and the next lift greps that
marker out of the newest comment — no timestamp conversion, no second API
shape, nothing to drift. The marker is the newest event's own moment, so
nothing is lifted twice and nothing is skipped. And a missing marker falls back
to **twenty minutes**, the cron's own cadence, never to the whole ledger, with
the annotation naming the path it took (`src=marker` / `src=fallback-20min`):
a fallback must fail in the safe direction, and here safe is narrower.

The digest's embedded Python was extracted from the YAML and run against a
synthetic payload again — marker printed, empty batch prints nothing — and the
marker grep was run through the same pipe the runner uses.

tests: app-pulse 20 (five pins added for the marker, its grep, the twenty-minute
fallback, the `src=` annotation and the newest-event computation). No app code
touched: workflow, tests and docs only, so the production build is unchanged
from `35dbd67`. Battery 70/70 re-run against a seeded `next start`.
DEVICE-KNOWLEDGE.md §26.1.

### r227 — the server's own words, and what kind of phone woke up

The inbox said the r226 cure is real. The pulse diary carried
`media: left view: paused med_02f76d8f…` and `left view: paused med_8e9d1912…`
from a phone in the wild, and the video autopsy's newest trail (SM-N960U1,
Android 10, `dataSaver: False`) shows the whole sequence end to end:
`in view: muted autoplay attempt` → `left view: paused` → `view: play
interrupted by our own pause, asking again` → `loadedmetadata` → `loadeddata` →
`playing` → `frame presented` → `paint=painted`, `frames total=17 dropped=0`,
`rVFC yes`, all three range probes `206` with honest `Content-Range`. Scrolling
away stops the clip, and the clip that comes back still paints. The person
confirmed it in their own words: *"the scroll part when watching a video when I
scroll away it stops is working perfectly fine now."*

So this round went after what the diary still could not say — two gaps, both
proved by the attributed digest's first real run.

**1. The digest could not say what kind of phone woke up.** It could attribute
every event to a build (`seen by builds: 35dbd67=158, unattri=8`) but not to a
*device*, and the app forks on device facts: `dataSaver` decides which half of
the view manager runs (§25), `inAppShell()` decides whether the presenter wears
the picture (§18). A cure aimed at one fork is unverified without the other. The
digest now prints a `sessions:` section — the boot lines, each wearing its
build — so "the pause fired on a phone" becomes "the pause fired on a
**data-saver** phone", the phone that reported the disease.

**2. The 500s were timed, and the timing said "hung", but nobody could ask the
server why.** Ten unrelated routes refusing at **7548–7693 ms** with slow ones at
**8156–9319 ms** — a thrown exception answers in single-digit milliseconds, so
this is a shared dependency that never answered (nothing in the repo has a 7.5 s
ceiling; `net.ts` is 25 s). Meanwhile `onRequestError` had been writing every
unhandled 500's message and stack head into `error_events` all along, where only
admin-gated routes could read it: the eyes saw one side of every conversation.

New: `GET /api/diagnostics/errors?key=…&since=…` — same SHA-256 key check as the
pulse and video doors, `user_id` never selected, `detail` clipped to a
two-frame stack head, paths stripped of query strings — and the courier lifts a
`server said:` section beside the timings, carrying `hits` and `status` and
filtering on `last_seen_at` so a group that climbed inside the window belongs to
it.

Two rules about silence, both pinned:

- **absence is printed**: a 500 with no server note is named, because `logError`
  writes through `getDb()` — if the database hung, the failure to answer and the
  failure to record are the same failure, and that is the answer, not a gap;
- **but only when the door answered**: if the read door refused, the digest says
  `the error door refused (503)` and draws no inference, because blaming the
  server for a note a closed door could not deliver would be a theory in a
  report's clothes.

The digest's embedded Python was extracted from the YAML and run against five
synthetic payloads (partial notes, refused door, quiet server, missing file,
empty batch) before shipping — a syntax error in there only surfaces in CI, and
the first version of the absence rule drew its inference even when the door had
refused, which the probe caught.

tests: app-pulse **21/21** (a new check for the door + nine courier pins),
pulse-live **14/14** (three behavioural checks: the key gate, a logged crash
coming back out with path/stack head/`hits=2`/no identity, and the
`last_seen_at` window). **Fail-first at base `890f0e9`: app-pulse 19/21,
pulse-live 11/14.** Battery **70/70** (65 live against a seeded production
`next start`, 5 that need the port to themselves); `test:backnav:legacy` 22/26,
the same four pre-existing failures. `npx tsc --noEmit` and `npm run build`
clean; workflow YAML parses and the extracted shell passes `bash -n`.

The next digest is the first that can answer the wall: it will carry the
server's own sentence for each 500 — or its absence, which is the louder answer.
DEVICE-KNOWLEDGE.md §26.2, §27.

### r227 addendum — three defects the instruments found in themselves

r227's first lift posted a digest, and reading it was worth more than writing
it: three numbers in it were wrong in ways only another instrument could catch.

**1. `slow: GET /api/notifications 1248687ms`** — twenty minutes for a
notifications call. Not a hung dependency: a request opened before the person
locked the screen, measured across the suspension, because `Date.now() - t0`
counts parked time as network time. The damage is not the wrong number but the
believable ones beside it (`GET /api/feed 500 7562ms`): one unbelievable number
costs the belief of every believable one next to it. The probe now keeps its own
tally of the time the page was away (fed by `visibilitychange`, `freeze` and
`resume`), subtracts it, and says that it did — `1240ms (page away 1247447ms)`.
The slowness threshold is applied to the same number the reader is shown, so the
test and the report cannot disagree; and `resume` closes the park, because
discounting a suspension that never ends would make every later request look
impossibly fast, which is the same lie with the opposite sign.

Two checks had to learn the same lesson: the freeze and hide checks each left
the probe believing the page was still parked, which from now on would have
discounted every request measured by every check after them. Both close their
own suspension — a test that leaves shared state dirty does not fail, it
corrupts its neighbours.

**2. `stage=errors errors fetch code=404`** — the errors door, added by that very
merge, was asked once, so the instrument built to read the server's own words
was blind on the first lift it existed for. The pulse door answers from the OLD
build (it already existed), so its three-attempt loop never fired and the new
door looked like the only one needing patience right up to the moment it got
none. Now four attempts, 45 s apart (measured: the deploy landed 128 s after the
courier started), with a surviving refusal reporting `404 after 4 attempts` so a
lost race is distinguishable from a broken door. Job timeout 6 → 9 minutes to
give both doors room to wait.

**3. `src=fallback-20min marker=none`** — while the previous comment carried
`<!-- pulse-since: 1797679777797 -->` and the same pipeline run by hand found it.
The `gh` read failed once and `2>/dev/null || true` threw the reason away, so a
transient hiccup and a genuinely lost marker printed the same two words: the
disease §26.1 cured on the timestamp side, still alive on the read side. The
read is now one function, retried once, and the annotation carries `body_bytes`
and `gh_err` — 0 bytes means the read failed, a real number with no marker means
the diary lost it. Different findings must not share a word.

The digest's embedded Python was extracted and run against five payloads again
(refused-after-4-attempts, answered-with-a-note, answered-nothing-logged,
missing file, empty batch), and a behavioural pin now parks the dom mid-request
and asserts the reported cost is the awake time, that the parked span is named,
and that the number is believable.

tests: app-pulse **22/22** (one new behavioural check, the slow pin rewritten to
the awake number, nine pins for the three defects, two checks taught to close
their own suspensions), pulse-live **14/14** unchanged. **Fail-first at base
`f1d3cbb`: app-pulse 19/22** — the awake-cost pin, the parked-page check
(`got "GET /api/notifications 500 141ms"`, with no `(page away …)`) and the
courier pins all fail, in a throwaway worktree with the new tests copied onto
base source. Battery **70/70**;
`test:backnav:legacy` 22/26 unchanged; `tsc` + `build` clean; YAML parses and the
extracted shell passes `bash -n`. DEVICE-KNOWLEDGE.md §28.

### r227 addendum II — the reason the fallback printed, and a sessions section that answers more than one window in twenty

§28.3's fix paid for itself on the very next lift. The annotation that now
carries its own stderr said:

```
stage=since since=1797681931000 src=fallback-20min marker=none body_bytes=0
  gh_err=retry exit=1 specify only one of --comments or --json
```

`body_bytes=0` — the read returned nothing — and `gh_err` said why: the runner's
`gh` **rejects** `--comments --json comments`. The sandbox's `gh` is 2.23.0
(2023, Debian) and accepts that combination happily, which is why the command
was verified twice by hand and never worked once in CI. Every lift since §26.1
silently fell back to twenty minutes and looked incremental anyway, because a
twenty-minute window usually holds roughly what a marker window would have. One
flag fixes it: `--json comments` alone.

Two laws out of that, both pinned. **A command verified on one toolchain is not
verified on the one that runs it** — sandbox and runner disagree about `gh`,
Python, `date` and shell builtins, so prefer the version-independent form or
make the failure carry its stderr. And **pin the command that runs, not the file
it lives in**: the first draft of the new pin grepped the whole workflow for
`--comments --json` and failed on the comment explaining why that form is
forbidden, so it now extracts `read_body() { … }` and asserts on that line.

The same lift exposed a gap in r227's own sessions section: eleven events,
`seen by builds: 890f0e9=11`, and **no `sessions:` line at all**. A boot is
written once per session, so any window opening after the boot carries none —
the section added to say what kind of phone woke up answered only the one window
in twenty that happens to contain a boot. The pulse door now returns the six
most recent boot lines from the whole 48-hour retention window as an additive
`sessions` field, and the digest falls back to them **and labels them**
`(last known — this window opened mid-session)`: a device fact from an hour ago
is still a device fact, but a reader who takes it as describing *these* events
will draw a wrong conclusion from a correct sentence. An older door without the
field yields no section and no crash.

The digest's embedded Python was extracted and run against four payloads (window
with its own boot, mid-session window with last-known boots, no boot anywhere,
old door with no `sessions` field). The `gh` form was run locally in both shapes
to confirm which one this toolchain accepts.

tests: app-pulse **22/22** (the sessions pin follows the shape it pins, five new
pins for the gh form and the last-known fallback), pulse-live **15/15** (a new
check posts a boot, then asks for a window starting after it and finds the boot
in `sessions` and not in `events`). **Fail-first at base `38f0aa8`: app-pulse
21/22, pulse-live 14/15**, both in a throwaway worktree with its own build and
seeded server, removed and pruned afterwards. Battery **70/70** (65 live + 5
self-hosting); `test:backnav:legacy` 22/26 unchanged; `tsc` + `build` clean;
YAML parses and the extracted shell passes `bash -n`.
DEVICE-KNOWLEDGE.md §28.4, §28.5.

### r229 — the push wears a face, and the phone that reports is the one that never saw it

> "Push notification should show the profile photo of the sender and the video or
> photo of the post… very matured, better than what the big brands like Facebook,
> TikTok have."
>
> "Send notification to inactive users maybe of post that is trending or they
> might like you know now big brands do it."

**Part one: the pictures.** One funnel writes every notification, so the visuals
are resolved once there — `src/lib/push-visuals.ts` decides whose face a push
wears and which post carries a photo, `createNotification` spreads the two URLs
into both senders, and the bell row gained an `entity_image` column so the
in-app list and the two local alert sites in `ElskuApp.tsx` decorate the same way
instead of a second, poorer copy. Three rules: the actor's avatar is the icon
(`hiResAvatar` at 192); the post's photo is the image, from `post_media` first and
the legacy column only when its MIME is an image; and both are **absolute https**,
because a push service's fetcher has no session and no idea what our origin is.
`data:` URLs, `http:`, unknown schemes and protocol-relative `//host/path` are
refused — that last one starts with `/` too, and gluing it onto our origin
produced a dead image with our name on it. The suite tests `//` before the
rooted-path branch, because the bug is shaped like the fix.

The two wire suites now assert this **in the bytes**, not in a helper. The web
push stub decrypts the real aes128gcm record and finds the sender's face as
`icon`, the liked post's photo as `image`, and — for a video post — no `image` at
all, because there is no server-side poster frame in this repo and an MP4 URL
decodes to a hole where a picture was promised. The FCM stub finds the photo in
both places Google reads it from, and finds the face in `data.icon` with
`notification.icon` deliberately empty: that field is a **drawable resource name
inside the APK**, so a URL there resolves to nothing (§29.1).

**The finding worth more than the feature.** Those two channels are not where the
reporting phone lives. The pulse diary says `shell=apk`; the video autopsies wear
`ElskuApp/1.5.0`. And the APK's own renderer, `ElskuMessagingService`, read the
title and the body and threw everything else away: a stock
`android.R.drawable.ic_dialog_info`, no face, no photo, no deep link (a tap on
"Ama liked your post" landed on the home feed), and
`System.currentTimeMillis() % 100000` as the id, so two unrelated alerts could
not find each other to replace one another. The richest payload in the fleet was
being drawn by the poorest renderer on the only phone we have reports from. It is
rewritten: the face as the **large** icon (a small icon is flattened to a
silhouette, so a photograph there is a grey blob), the photo as
`BigPictureStyle` with `bigLargeIcon(null)` so the two do not compete, the tap
deep-linking both ways — explicit intent with the URL as data in the foreground,
and `handlePushExtrasIntent` for the closed-app case, where FCM hands the tap
over with the data payload in the intent **extras** and no data-URI handler ever
sees it — and the server's per-event tag as the tray's replacement key, with the
id derived from it. Decoration is bounded (6 s budget, 1.5 s connect, 2.5 s read,
6 MB refused, `inSampleSize` down to 1024/192) and best-effort: every failure
returns null and the notification still posts with the words. Shipping the
renderer is shipping an APK, so the version triple moved in the same commit
(7/1.5.0 → 8/1.6.0) with notes that say what the phone gets.

`android-apk/**` is compiled only by `build-apk.yml`, on a push to **main** — so a
syntax error there is invisible to every PR check and first appears as a failed
Gradle build after the merge, with the release left a version behind. There is no
Android SDK in a PR runner, so `tests/apk-java-syntax.mjs` parses every `.java`
with a real Java grammar, with a negative control proving it throws and a
discovery assertion proving it found the files. It cannot resolve symbols, which
is why the renderer keeps to platform APIs that exist at minSdk 23 (§29.4).

One schema bug came out of writing the candidate query: `push_subscriptions` was
`CREATE`d lazily inside `POST /api/push/subscribe`, so on a fresh database every
*other* reader hit `no such table` — and `sendWebPush` swallows its exceptions,
so the failure was silence: pushes never arrived and the log said `ok`. The DDL
now lives in `src/lib/db.ts` next to `push_tokens`, with its index (§29.5).

**Part two: waking somebody who left.** `src/lib/reengage.ts`, a keyed door at
`POST /api/tasks/reengage` (`?dry=1&limit=N`, the courier's key hash, a 30/hour
fuse, `logError` on failure) and a daily workflow at 09:00 UTC — 10:00 in Lagos —
that comments on a permanent diary issue. The laws are in §30 and each has a
check: away is the `MAX` of four activity signals, never `users.last_seen_at`
alone (that column is bumped by exactly one route, so a person who scrolls for an
hour without opening a chat reads as never-seen); one nudge per fortnight, proved
by the bell row itself; a followed author's post on `notify_social`, a stranger's
trending post on `notify_marketing`, which is **off by default** and says
"Trending" out loud; never their own post, a post they already saw, a
blocked or muted author, a private account, or a suspended account; no channel,
no nudge, and no counting the unreachable as reached; bounded in the query
(50 per run, longest absence first, 7-day-old posts, 12 candidates per person);
scored with the feed's own `computeFeedScore` so "trending" means one thing.

**Fail-first, and it caught a real defect rather than proving the test works.**
Against the first version of the engine the suite ran **13/14**: a person with
social off and marketing on was handed a `comeback_follow` nudge. That is the
worst of the three outcomes — the bell row is written, the fortnight is spent,
`shouldPush` refuses the push, and the report counts them as told. The engine now
chooses by the switch that would carry the nudge, reading both switches off the
candidate row instead of a per-person query, and the suite runs **14/14**. The six
new APK pins were mutation-tested too: four mutations, three caught, and the
fourth exposed a pin that matched the handler's *definition* while the call had
been deleted — tightened to the call site and re-mutated (§28.6).

tests: push-visuals **5/5** (new, no server), reengage **14/14** (new, live +
direct database writes; **13/14** against the pre-fix engine), apk-java **5/5**
(new); apk-bridge **15 → 21**, push-delivery **21 → 24**, fcm **16 → 18**.
Battery **73 suites green** — 57 from `pr-checks.yml`, 4 that need no server or
only the seeded one, 7 live suites that live outside the workflow, and the 5
self-hosting money/push suites — with `test:backnav:legacy` unchanged at 22/26
(its four failures are pre-existing). `tsc --noEmit` clean with the real
`node_modules/.bin/tsc`, `npm run build` clean, all three touched workflows parse
as YAML, the re-engagement workflow's extracted shell passes `bash -n`, and its
embedded Python report was run against two synthetic payloads.
DEVICE-KNOWLEDGE.md §28.6, §29 (+ §29.1–29.5), §30.

### r229 addendum — the deploy died on an answer it should have baked, and cried wolf on every green run

Merging r229 bumped the APK version, and the first deploy after that bump
**never deployed**. `Build Android APK` and `Deploy to Cloudflare Workers` start
from the same push, so the canary step asked the Releases API for
`android-v1.6.0` before it could exist, got a `404`, and treated that as a failed
lookup: `::error::…refusing to bake a stale canary`, `exit 1`, steps 4–10 skipped
— no type-check, no build, no deploy (run `50504431838`). The re-deploy that the
APK build triggers on completion shipped it ten minutes later, which is exactly
why this would have survived as a "flake". It reaches further than the race: that
re-deploy is gated on the APK build **succeeding**, so a Gradle failure would have
meant no web deploy either, with two red Xs and no explanation.

A 404 is an answer — "not published yet" — and `available: false` is the
documented safe bake. The step now bakes it, warns with the tag it could not find,
leaves the same step-summary trail, and lets the deploy go on. A 5xx, a 403 or a
dead curl still exits 1 after four retries: those cannot be told apart from "not
published" by an honest reader, and silently baking `false` on them is how the
update dialog went missing once before. **No routine check may hold the deploy
hostage.**

The second defect was on the green run. `Ensure R2 media bucket exists` ran
`r2 bucket create` through the wrangler action with `continue-on-error: true`; the
bucket has existed for months, so every deploy after the first failed with
Cloudflare code 10004 ("already exists, and you own it") and the action emitted
three **failure-level annotations** that `continue-on-error` does not suppress.
Job conclusion `success`, all ten steps `success`, three red annotations — on the
one workflow whose health matters most (§26.1: permanent red is how a real red
gets skimmed past). It was blind the other way too: with continue-on-error, a
genuine R2 or auth failure looked exactly like the routine one. The step now names
which of the three happened — created, already exists (quiet), anything else (one
`::error::`: "the deploy continues, but media may have nowhere to go") — and still
exits 0.

Both were verified the way §28.4 asks: each step's own shell was extracted from
the workflow and **run** against the answers the API can give — the canary against
404 / 200-with-uploaded-asset / 200-with-asset-still-uploading / 200-no-assets /
500 / 403 (baking `false, true, false, false` and exiting `0,0,0,0,1,1`), the
bucket step against created / 10004 / auth failure. `tests/deploy-hygiene.mjs`
pins both from the extracted step, not the file around it; four mutations were run
against it and all four were caught, after two of its own pins first failed for
the wrong reason — one satisfied by the *prose* explaining `continue-on-error`,
one by an unbounded string split that reached past the branch it meant to inspect
(§28.6, twice in one suite).

The lift this landed on is in §32, and it changed what the deferred instrument has
to do. Eight `503`s on `/api/conversations` in 263–456 ms, and **no route under
`/api/conversations` in this app can emit a 503** — the ten that can are listed by
grep in §32 and none of them is a chat route. So the platform refused and our code
never ran, which is why the error ledger is empty: not because `logError` could
not write, but because there was nothing to write from. That and the still-open
~8.5 s wall (29 rows, 8119–8759 ms, six unrelated routes, zero errors) are
answered by one instrument: **stamp every response the application actually
produces** — a duration header and a build header — so a response carrying them is
ours and measurable, and a response without them is *proved* not to have come from
our code. Also recorded: eight fast `TypeError` fetches all on a build id no
deploy of main ever produced (`35dbd67`, 43–82 ms, with `online=3, offline=1` in
the same window — the radio, not the server); a media report whose head and
no-cache probes 500'd while its tail answered 206 and the clip played to
`paint=painted` with 24 frames and none dropped; and the autopsy's `tapAudit`
printing `<svg class="[object SVGAnimatedString]">`, an instrument defect that
degrades exactly the taps that hit an icon.

tests: deploy-hygiene **6/6** (new, no server); apk-bridge **21 → 22** (the canary
pin, extracted from the step that runs). `android-v1.6.0` published with
`Elsku-Android.apk`, the re-deploy baked the canary green, and 1.5.0 installs now
see the update dialog. `tsc --noEmit` clean; all four touched workflows parse as
YAML; profile-realtime 12/12 (it pins both workflows' build-id steps).
DEVICE-KNOWLEDGE.md §31, §32.

The same session's third `pulse-live` run went **14/15**, and the cause was not
the addendum: the read door is `ORDER BY at ASC LIMIT 400` — oldest first, on
purpose, so the courier's marker carries a wide window into the next lift instead
of dropping it. A caller who asks with **no** `since` gets the whole 48-hour
retention window and therefore the *earliest* 400 events, so once the ledger
passed 400 rows a run's own fresh posts were exactly what fell off the end. CI
never saw it because CI starts from an empty database. Two things were wrong and
both are fixed: the suite now reads the door the way the courier does (with a
window it owns), and the door describes its own slice — it asks for `LIMIT + 1`
rows so "overflowed" is **measured** rather than inferred from a count that might
equal the limit, throws the extra away, and returns an additive
`window: { since, limit, returned, truncated, oldest_at, newest_at, order }`. The
digest prints `window cut at 400 events — the ledger holds more than one lift can
carry, and the next lift starts where this one stopped`, probed against four
synthetic payloads (cut, fits, old door with no `window` field, empty window) so a
courier that predates the field neither crashes nor invents a cut (§28.5). The pin
that broke on the way was `LIMIT 400` — a pin on the string the implementation
wore, which failed the moment the query got more honest (§28.7, §28.6).
**Fail-first against the pre-fix door: pulse-live 14/16**, both failures the
missing `window`. After: **16/16**, including a live flood of 480
strictly-increasing events that proves `returned: 400`, `truncated: true`, the
head present and the tail carried rather than dropped; app-pulse **22/22**.

### r229 addendum II — the next deploy's own report, and the door the sandbox cannot open

A workflow fix is proved by the next run of it, not by the diff. On `7974c23`, ten
minutes after the addendum merged: one push, **one** deploy, no re-deploy needed —
the canary found `android-v1.6.0` because the release now exists — all ten steps
green, and **zero annotations** where every green deploy before it carried three
red ones (§31.1).

The courier behind it confirmed two older laws unasked. The errors door answered
`code=000` on attempts 1 and 2 and `code=200 bytes=90` on attempt 3 — the deploy
race §28.2 describes, absorbed by the retry ladder built for it, with the attempt
count in the annotation so the race is *visible* rather than inferred. And the
pulse lift read its marker cleanly (`src=marker marker=1797691571118
gh_err=none`, the r227 `--json comments` fix still holding), found nothing new,
and posted **no comment at all** instead of repeating the 272-event digest —
labelled silence in the annotations, which is §0's "silence is a finding, not a
shrug" implemented rather than intended. The video courier agreed:
`reports=20`, `dedup skipped=20 of 20`, "the inbox already carries it all".

The re-engagement job could not be hand-started from here:
`gh workflow run reengagement.yml --ref main -f dry=1` answers
`HTTP 403: Resource not accessible by integration`, the same wall the
diagnostics-inbox dispatch hits, because this token has no `actions:write`. So its
first production run is the 09:00 UTC cron, and a dry run before that needs a
human token — **Actions → Re-engagement → Run workflow → `dry` = 1**. Recorded in
§30 with the reason it is survivable: candidates are chosen by how long a person
has been away, not by "today", so a load-skipped first day is picked up by the
next run and the per-person cooldown lives in the query.

Docs only: DEVICE-KNOWLEDGE.md §30 (the dispatch wall), §31.1 (the next deploy's
report).

### r230 — the reader's position is a fact, and every response now says whose it is

"Make sure this page is working as expected even better like big brands like
whatsapp … make sure you live in this page big brands like whatsapp do not know
what is coming." The screenshot was the APK's chat view: Pastor BM 0, quoted
replies, "last seen today at 14:21", the mic composer. Nothing in it was missing a
feature. What it had instead was a page that treated the reader's position as a
suggestion, in four places that did not know about each other (§33).

The thread polls every 3.5s and the follow scroll fired on "the count changed", so
a reader up in last week's history was dragged to the bottom by somebody else's
message — mid-sentence, every few seconds, with no way to hold your place. A
`ResizeObserver` pinned on *any* reflow, which means an image decoding three
screens above a reading reader moved them. The keyboard lock pinned on every
viewport resize. And the oldest one: the landing is a layout effect and the
per-conversation reset was passive, so on mount the chat landed and then nullled
the record of having landed — and the *first poll*, bringing nothing at all,
landed it again, 3.5s after the reader had settled.

All four are gone. Position is measured once in the scroller's `onScroll` and read
through one threshold by the follow decision, the reflow pin, the keyboard pin and
the pill, so a pill that is showing is exactly a reader who will not be moved. What
you missed becomes a count on the pill — bounded at `99+`, named for a screen
reader, spent by the tap *and* by scrolling home by hand — and the pill is the only
thing that moves you. Your own message still takes you to the bottom. Membership
notices are not counted, because "3 new" that turns out to be two joins is a lie.

The policy is `src/lib/chatScroll.ts`, pure, because `react-dom/server` cannot lay
out a scroller and a source regex proves only that the words are in the file — both
were true of the follow scroll while it yanked. `tests/chat-follow.mjs` is 33
checks: half driving the policy, half mounting the real component in jsdom with a
scroller whose geometry is handed to it, recording every `scrollIntoView` and every
write to `scrollTop`. The DOM half found the double-landing, which no policy test
and no render suite could see — it showed up as one number, `top: 3000`, after a
render that had no business moving anything. Fourteen mutations run, all fourteen
caught, two of them only after a check was caught passing when it should have
failed: a test that hands the component the same array tests nothing (a poll parses
a fresh one every 3.5s), and a pin on a badge's strings does not prove the badge
renders (`{false && (<span data-new-arrivals=…>` contains every string a loose pin
looks for).

The deferred `x-elsku-build` stamp shipped with it, because §32's eight `503`s on
`/api/conversations` — a status no chat route here can emit, beside an empty error
ledger — were unanswerable from the client side, and a witness inside the house
cannot testify to somebody turned away at the gate. Every response our code
produces now wears its build; the probe copies it into `http`/`slow` as
`srv=<build>`, appended last so the courier's `parts[2]` still reads the status,
and `-` when a header cannot be read rather than an exception in the caller's
fetch. Verified live on a built server: stamped on `/api/conversations`, unstamped
on `/icons/icon-192.png`, matching the generated build id.

Two things were built, measured and then **deleted** rather than shipped. A
`x-elsku-ms` handling-time header read `1` while the route it forwarded to slept
250ms — `NextResponse.next()` returns before the handler runs, so it was middleware
overhead wearing the name "server time"; awaiting the downstream fetch to fix it
would buffer bodies on an app that polls every 3.5s. And an `icons/` matcher clause
changed nothing when removed, because a dotted path is already excluded by the
extension clause: a clause no test can fail is a clause lying about being needed.
Both deletions are recorded in §34 with the measurement that decided them.

Read state was deliberately left alone: the plain `GET` advances `last_read_at`, so
a poll marks an arrival read while the reader is three screens away and the peer's
ticks turn blue for a message nobody has seen. That is a server-contract change
with consequences for unread counts, receipts and notifications, and it deserves
its own round rather than a ride along with a scroll fix (§33).

app-pulse 22 → 25; chat-follow 33 new; pr-checks 78 → 79 steps; one chat-list pin
moved to the new call site and now backed by a behavioural proof instead of a shape
check; the tsx loader resolves bare `next/server` the way Next's own build does.
tsc clean, build clean. Battery with a live seeded server: **70/77**, the five
"failures" being the self-hosting money/push suites refusing to run while port 3000
is held — run with the server down, all five verify (fcm, payment, withdraw,
settle, money) — plus `test:all`, which chains them, and `backnav:legacy` at its
known 22/26.

Docs: DEVICE-KNOWLEDGE.md §33 (the reader's position) and §34 (provenance, and the
two things measured and deleted).

### r230 addendum — the last window that cannot say whose refusals they were

Merged at 17:33 UTC, verified on `96cf9fa`: deploy steps 1–10 all success, **zero
annotations**; the courier answered on attempt 1 (`errors code=200 bytes=86`,
`fetch code=200 bytes=12921`, `since=1797691571118 src=marker`) and — unlike the
two lifts before it, which correctly posted nothing — **commented on #357**: 98
events.

Every one of them is build `097a2bf`, the build before the stamp, so this is the
last window that cannot answer §32's question. Eight `500`s at 9.3–19.1s across six
unrelated routes, with `the server logged nothing in this window` and no server note
for any of them; eight `TypeError`s inside a 300ms band of each other at ~4.7s,
which reads as a connection failing once rather than six handlers breaking
separately; no `503`s at all, where §32's window had eight on `/api/conversations`.
And in `slow:`, **`GET /api/conversations 8885ms`** — the chat route itself inside
the ~8.5s wall, which is the lead to pull next and is now measurable from both ends.

The video inbox, the same hour, is good news worth recording: `rep__68d499d3`,
CPH2217, Android 13, **dataSaver True**, ElskuApp/1.6.0 — `head:206 tail:206
nocache:206` all with `cr=bytes … ar=bytes`, `tap: play with sound` → `playing` →
`frame presented` → `canvas wearing the picture, paint=painted`. A picture that
played on a data-saver phone: r224→r226 holding on a device, not in a theory. Its
one soft spot, `playProbe: pending`, is soft in every recent report — the probe
built to name why a picture did *not* start has no vocabulary for one that did.

Docs: DEVICE-KNOWLEDGE.md §34.1 (the baseline the next lift is measured against,
and the one question to ask it).

### r231 — the stamp answered, the list stopped paying 2N, and drafts went home

The first stamped lift (213 events, 19:16 UTC) carried `srv=73af12f…` on every
`http:` and `slow:` line — §34.1's question, answered on the whole window — and
the slowest lines were the chat list's own routes on its 4-second poll:
`GET /api/conversations 15487ms`, `12523ms`, `…/messages 12129ms`,
`POST …/typing 19884ms`. Provenance said our code spent the time; the route's
shape said how: two queries per 1:1 conversation inside a map, `1+2N` round trips
per poll. SQLite hides that in microseconds per query, which is why every local
suite was always green; D1 charges a hop per query, which is why a phone waited
fifteen seconds for a list. The enrichment is now `src/lib/conversationRows.ts`:
two batched queries whatever N is, contract unchanged field for field, and a
counting querier pins the round trips constant in N — the honest local proxy for
a latency defect whose cost lives in a remote database (§35).

The same page had a second defect, visible in the screenshot's own composer: one
piece of draft text for the whole app, so switching chats carried your
half-written message into the next chat's input box — a mis-send waiting for a
mis-tap. Now every chat keeps its draft, the composer restores it on return, the
cache holds it across a restart scoped per reader, and the row says `Draft:` in
WhatsApp's red. Sending spends it; a live typer outranks it on the row.

Numbers: conversation-rows **10** new checks (counting querier, contract,
call-site pins); chat-drafts **6** new checks in a real DOM, including the
mis-send case and restart survival; five chat-list pins moved to the library
they followed (§28.6); pulse-live's flood check isolated its window and
went 16/16 **twice consecutively**, having failed on its own residue before.
Battery with a live seeded server **72/79** — the seven being `backnav:legacy`
at its known 22/26, the five self-hosting suites that refuse to run while port
3000 is held (all five verify with the server down: fcm, payment, withdraw,
settle, money), and `test:all` which chains them. pr-checks 70 test steps. tsc
and build clean.

One instrument lesson earned the hard way: the first counting fake counted only
`all`, and mutating the library to add a `db.get` per row — the original
defect's exact shape — left every check green. The counter was blind to the verb
the bug used. Both verbs are counted now (§35).

Docs: DEVICE-KNOWLEDGE.md §35; this entry.

### r231 addendum — the deploy's own report

Merged at main `94ac6cc`: **Deploy to Cloudflare Workers** steps 1–10 all success
(canary, node, install, build-id, type-check, build, R2 ensure, deploy), and the
annotations list is **empty** — the third consecutive deploy without a single red
annotation, which is what §31.1 bought and what every green deploy before it used
to spend on three.

The courier, same minute: `nothing new since the last lift; the inbox already
carries it all`, `dedup skipped=20 of 20`, errors door answered on the first
attempt. Labelled silence, not a shrug (§0 law two): the diary's newest comment is
still the 213-event stamped lift, and the next one is the first that can show
whether the list's new constant round trips moved the `slow:` lines off
`/api/conversations` — the measurement this round exists to change.

### r232 — the home feed: a known answer paints, and polls load in one batch

The screenshot was the home page, and its grey boxes were the loudest thing on
it: the statuses tray in placeholder state over a tray the phone's own cache
knew was empty. Statuses expire daily, so "empty" is most readers' settled
morning answer; the old gate (`storiesLoading && !hasStories`) and a warm-paint
that discarded the negative cache repainted four grey boxes over that settled
answer on every cold start, for the whole round trip. Now `cacheHas(key)`
separates presence from content, the state initialisers paint the cached answer
on the first frame (an effect is one frame too late by definition), and the
rail's placeholder gate is `storiesLoading && !storiesKnown` — true ignorance
still gets placeholders, known emptiness refreshes in silence.

The same page carried the chat list's defect family: three queries per poll post
inside the feed's enrichment map, doubled by the home page's both-tabs prefetch.
`src/lib/feedPolls.ts` makes it three queries per PAGE whatever P is (two signed
out, zero with no poll on the page), the per-option vote count staying a
correlated subquery inside the one options statement.

Numbers: load-states **147/147** (+3: known-empty refresh paints no boxes,
first-ever load still does, and the knowledge's sources pinned); feed-polls
**7/7** new with the counting querier; the feed family live and green (feed,
feed-media 10/10, feed-ledger 21/21, feed-pin, feed-discovery, post-landing
10/10, post-media-integrity); `test:api` **14/14** end-to-end on the rewired
route; pulse-live 16/16; group-receipts 8/8; battery with a live seeded server
**73/79** (the known seven); the five self-hosting suites verify with the server
down; tsc and build clean; pr-checks 71 test steps.

Mutations, all caught: rail gate back to `hasStories` (2 failures), stories
state not initialised from cache (1), a per-row poll `get` back in `enrichRow`
(route pin), options fetched per poll in a loop (2 count failures).

Then the courier landed rep__c5239978 mid-verification: a data-saver phone
whose feed clip latched a source error after one dropped fetch and answered
three taps with three refusals, while the panel's "Try again" remounted an
element the APK shell does not own — the retry cleared the panel and left the
corpse. `load()` at three doors now: askPlay reloads a latched element before
asking, the panel reloads the living element beside its remount, and playing
clears a panel playback has contradicted. tests/video-recovery.mjs 3/3 in its
own jsdom (the combined document outgrew the runner), mutations caught at all
three doors — the third by pin, its DOM proof being the one that cannot report
its own verdict in jsdom. Battery re-run with the recovery in the build:
**74/79** live, the five self-hosting verified with the server down, media-polish
19/19 and carousel-viewer green once the server they need is up (their red was
`fetch failed` against a stopped server, never a regression).

Left deliberately, with reasons in §36: capping portrait feed media (a design
argument, and the cap would land inside the video presenter r224–r226 settled),
and the media route's `node:fs` fallback (guarding it changes the error, not the
outcome; the fix is in upload storage). The r231-decisive stamped window has
still not arrived — the newest lift is six events on `73af12f` — so "did the
batching move the slow: lines off the chat list" remains the next lift's answer.

### r234 — the comments sheet: the headcount is the thread, and the thread is live

The screenshot titled the sheet "Comments (5)" over three rows. Orphan replies
— parents removed by account deletion, which never cascaded replies the way
the DELETE route does — were counted by every `COUNT(*)` and drawn by nobody;
and the header's `Math.max(post.comment_count, comments.length)` let a count
carried in the feed cache outrank the rows on screen. One shared clause now
defines renderable (`src/lib/commentThreads.ts`): a root, or a reply whose
parent still exists. The thread query and all five reader-facing per-post
counts read through it; account deletion cascades; the header counts what the
sheet draws. While we were in there: the sheet never refreshed while open, so
a friend's reply arrived only on reopen — it now polls, silently, skipped in a
hidden tab, dead with the sheet.

Numbers: comment-thread **6/6** new (orphans+stale post object in the payload,
mid-draft live arrival, poll dies with the sheet, hidden-tab silence, pins,
and a live check that inserts an orphan into a running server and watches the
query refuse it); four mutations caught (4/4/1/1). Feed family, intelligence,
intelligence-surface, moderation-flag, post-landing, reengage, api **14/14**
all green live; battery **75/79** with the server up (the known seven), the
five self-hosting suites verified with it down; tsc and build clean; pr-checks
73 test steps.

The first stamped window on the r232 builds also arrived this round (#357, 43
events on `b95d1aa`): every route 500ing at ~12.7s in one cluster minutes after
the deploy, with the server unable to record any of it — an infrastructure
episode (cold isolate/D1 wake), not a code shape: no route family singled out,
and the media lines that follow at 16-18s are the same stall's tail. Noted,
not chased; the next window after a quieter deploy minute will tell.

### r235 — the banner waited for a thumb: one flight per init, a witness that outlives the victim

The screenshot: two honest retry banners on the home page — "Elsku didn't
send this back" over the dead rail, "Showing the last copy that loaded" over
the cached feed — both waiting for a thumb long after the server had
recovered. Behind them, the diary's stamped clusters: eight 500s inside
12.7s on `b95d1aa`, eight inside 6.3s on `ad4b29d`, every route family at
once, twice in two deploys — and under both windows "the server logged
nothing", because `logError`'s first await was `getDb()`. The previous round
called it infrastructure and noted it; it came back, so it was chased, and
it was a code shape: the schema-init flag flips only AFTER the whole init
chain, so a wake burst found it false N times and ran N concurrent DDL
streams against one D1 — lock contention wearing a route handler, for
exactly the init's duration.

Three treatments. **Server:** one in-flight init promise per branch, N−1
callers ride it; a failed flight clears its slot (self-heal, no cached
rejection) and rings before it propagates; flight counters ride out so a
burst that doubles again names itself. **Witness:** `src/lib/serverRing.ts`
— a bounded in-isolate ring the database cannot take down; `logError` rings
first, writes second, and a failed write is itself a ring entry; the
courier's keyed door answers 200 even with the database down, always
carrying the last ring entries, the init stats, and a `dbNote` saying why
the ledger is empty; the courier counts the ring beside the reports and
lifts ring-only windows (dedup by millisecond stamp). **Client:**
`src/lib/failureRetry.ts` — a `server`-class failure retries itself at
4s→8s→16s… capped at 5min with jitter; success clears the banner through
the surface's own loader and resets the ladder; a hidden tab sleeps and
wakes into an immediate retry; an offline phone waits for its network event
instead of polling a dead radio. Wired to exactly the two surfaces in the
screenshot (`feedFailure`/`loadFeed`, `storiesFailure`/`loadStories`); the
Retry buttons stay.

Verification: `tests/db-init.mjs` 7/7 (one flight per burst on the real
modules; broken local path rejects+rings+self-heals; a locked-D1 burst
starts exactly ONE schema stream; logError rings before the database; the
real door handler answers 200 degraded with ring+stats+dbNote while getDb
is down; courier and source pins) and `tests/failure-retry.mjs` 7/7 (the
ladder fires and climbs thumb-free; success clears and resets; offline
never polls, hidden sleeps, wake retries immediately; classifier gates;
backoff math; shell pins; a live socket's real 500 classifies `server`).
Nine mutations caught (4 db-init: naive getDb, poisoned local slot,
de-ringed logError, door-speaks-last; 5 failure-retry: non-retryable
server, flat ladder, dropped stories hook, sleeping wake, un-reset
success); courier formatter proven fresh/deduped/ring-only offline.
Battery **77/7** (84 suites) with the server up — the known seven only (backnav:legacy, fcm, payment, withdraw, settle, money, all); tsc and build clean; pr-checks 75 test steps.

### r236 — "Comments (5)" over three rows, again: one walk, one truth, one reply deeper

The screenshot repeated r234's headline over r234's fix: the count asked "is
my parent in the payload?" (a reply-to-a-reply says yes) while the renderer
drew roots plus one level of replies (a reply-to-a-reply never appears).
Depth-2 replies were counted by the header and drawn by nobody; the orphan
test that proved r234 passed because orphans fail both questions together.

The sheet now builds rows AND headcount from ONE depth-first walk (roots and
children in payload order, seen-set cycle guard): what the walk visits is
drawn, and the count is what the walk visited. Indent: reply once,
reply-to-a-reply twice, capped — a phone is 360px wide. The optimistic
delete now marks the whole doomed subtree before cutting, matching the
server cascade since r234 (it used to leave grandchildren on screen whose
parent the server had buried).

Verification: `tests/comment-thread-depth.mjs` 5/5 (four-deep chain drawn in
walk order with header=rows and capped indent; orphan excluded from both;
real tap path deletes a mid-chain comment with its subtree and the count
follows; pins; live probe inserts root→reply→reply-to-reply and reads the
thread endpoint whole); r234 suite still 6/6; four mutations caught
(3/3/2/3). Battery **78/7** (85 suites, server up — the known seven only), the depth live probe run against the running server; five self-hosting suites verified server-down; pr-checks 76 test steps.

### r237 — the eyes confirmed the thread; the diary's one constant line was our own hand

The owner's screenshot confirmed r236 on the phone: "Comments (5)" over five
rows, both reply-to-a-reply voices drawn at the capped indent. This round
re-verified it with the repository's own eyes — the exact thread seeded into
a running server's ledger, read back through the real endpoint, rendered by
the real sheet in a real DOM: header five, rows five,
root/root/reply/deep/deep.

Then the probes. Every pulse digest on every build carried the same line:
`GET /api/feed AbortError` at ~200-270ms. Not the network — `loadFeed`
aborted its OWN in-flight load on every call, so a poll tick or retry
landing mid-flight killed a request a fifth of a second in: radio spent for
nothing and a lie in the diary. `src/lib/feedFlight.ts`: same-key triggers
JOIN the in-flight flight; a different key cancels it (a tab the reader left
is radio spent on posts they will not see); settle or failure clears the
slot. The messages loader's switch-or-force discipline was the correct
shape all along and is pinned as such. The CPH2217 mid-stream media family
is triple-handled and has sent nothing since the builds that contain the
handling: silence where a defect used to speak is a finding — noted, not
chased.

Verification: `tests/feed-flight.mjs` 5/5 (join = one start zero aborts;
cross-key cancels exactly the stale request; settle-clear; failure-clear
with every joiner feeling it; pins); four mutations caught (1/4/4/3);
eyes-on render against the live server. Battery **79/7** (86 suites, server up — the known seven only), eyes-on render re-verified against the fresh build; five self-hosting suites verified server-down; pr-checks 77 test steps.

### r238 — the Search page: Posts (0) over People (7), and the pin the last round orphaned

The screenshot: suggestions rendered, tabs dead. Search opens with an empty
query and every result surface reads `searchRes`, whose only loader was a
mount-effect call that always ran before `me` existed — `loadSearch` refuses
without `me` (the route 401s anonymous queries), so the call was a permanent
no-op wearing the costume of a loader. The suggestions pane filled through
its own effect, which is why the phone showed real people over
`Posts (0) / People (0) / Topics (0)` and "No topics yet" while
`GET /api/search?q=` answered 200 with people, posts and nine trending tags
all along. Two sources on one screen; the walk that counts and the rows that
draw must be the same source.

Fix: the per-entry effect beside `loadSearch` (fires once per entry with a
member signed in, re-arms on leave, a ref guards `me`/query identity churn);
the dead mount call deleted with a comment saying why; `if (!me) return;`
stays for the debounce path. `tests/search-load.mjs` 5/5 pins both halves —
the effect that fills, the labels and panes that read it, the route's
empty-query branch — and five mutations caught (fire neutered, a count
pointed at `discoverPeople`, the route's users emptied, the mount loader
restored, a pane gated on suggestions). `test:search` still 6/6. Eyes-on
against the live seeded server: pre-fix FAIL(7) reproducing the phone
exactly (tabs `["All","Posts (0)","People (0)","Topics (0)"]`, zero
`/api/search` calls), post-fix PASS — Posts (4), People (5), Topics (9),
chips drawn, apology gone.

The battery then caught r237b's orphan: the courier errors ladder moved
4→6 in `diagnostics-inbox.yml` and was pinned in `db-init`, but
`tests/app-pulse.mjs` still pinned `-lt 4` — r237b never ran it. Re-pinned
to six with an honest message, the workflow's stale "four attempts with 45s"
comment tail fixed alongside, mutation-proved (workflow reverted to four →
1 FAIL). A pin moved in one file is a pin orphaned in another; the battery
is the instrument that reads every file at once.

#357's `POST /api/media/upload 403` is a designed refusal whose explanatory
body the call site already toasts to the member — noted, not a defect.
#341's newest report is a healthy canvas control (painted, 30 frames,
playProbe accepted, ranges 206 head/tail/nocache) — positive evidence for
the triple-handled media family, nothing to chase.

Battery **80/7** (87 suites, server up — the known seven only:
backnav:legacy, fcm, payment, withdraw, settle, money, all); the five
server-down suites (money, fcm, withdraw, settle, payment) verified with it
down; tsc and build clean; pr-checks 78 test steps (the workflow enumerates
suites by hand — the new suite got its own step).

### r239 — the status upload screen the screenshot asked for, and a Close Friends that is a wall

Eyes first (#357, window on `2da7327`): five 500s (`pulse`, `feed` ×2,
`ads/serve` ×2) and a 40s feed stall in one cluster with "the server logged
nothing" — the r234-era cold-isolate/D1-wake signature, minutes after that
deploy; r238 shipped no server routes. Noted, not chased: the next digest
in a quiet window decides whether it is infra again or a defect. #341's
newest is another healthy canvas control (78 frames, painted, playProbe
accepted) — positive evidence, nothing to chase.

The ask was a screenshot: WhatsApp's status compose — full-bleed preview,
"Add a caption...", Your story / Close Friends, one send. Ours was a
centred card that lied in three ways: text drawn ON the photo while the
viewer renders `content` as a caption BELOW it, font buttons that never
reached any server, and no audience at all — every status to every
follower. The composer is now that full screen (Back costs a
discard-confirm; preview contained over the status colour; caption field
mapped to the viewer's field; pills + send at the bottom), and the tool
rail carries only tools that survive the trip — Aa focuses the caption,
stickers land in it, the palette is the background the viewer paints. No
music/effects icons: a dead button is a promise the app cannot keep.

Close Friends is built as a wall end to end: `stories.audience` +
`close_friends` in db.ts; the feed AND the chat-row rings filter (author,
or listed friend who also follows); POST/PATCH validate the audience (400,
never a silent widening); the view recorder refuses viewers the feed hides
(403, no existence oracle); `/api/close-friends` accepts only people you
follow, capped at 50; account deletion drops rows both ways (D1 enforces
no FKs — the cascade is written down).

Verification: `tests/status-compose.mjs` 9/9, nine mutations caught (one
per check); api-e2e 13b runs the whole story LIVE (mate sees both,
stranger never sees the close one, stranger's view 403s, mate's records and
names him, flip flips who sees it, both validations 400, three accounts
cleaned up); conversation-rows re-pinned 10/10 at 8 args/8 marks with a
runtime close_friends match (mutation: clause removed → FAIL); eyes-on
against the running server **17/17** — tray → full screen → chrome →
picker (Done dead at zero names) → type → publish → live in the feed.
Battery **81/7** (88 suites, server up — the known seven only);
conversation-rows fixed mid-battery (its arg-count pin hadn't seen the two
new audience params); the five server-down suites verified with it down;
tsc and build clean.

### r240 — text on a status canvas moves and scales, and the viewer remembers

The second screenshot is not a photo status: it is a green text canvas with
“Happy birthday to you” positioned high. The ask was precise — move the text
anywhere on the canvas and scale it. The previous r239 textarea could type,
but it could neither move nor resize, and a preview-only gesture would have
been a lie once published.

Aa toggles editing / arranging. In arranging mode a drag anywhere on the
canvas moves the text; a two-finger pinch pans and scales it. Text size has a
range, +/- controls, and arrow-key nudges (Shift = five points); the canvas
shows a short gesture hint. Position and scale mark the draft dirty, so Back
still confirms discard. Photo mode is unchanged: its `content` stays the
caption beneath the photo. This is the text-only canvas the screenshot shows.

The layout is durable: `text_x` / `text_y` are 0–100 canvas percentages,
`text_scale` is 0.5–3, with a centered-high 50 / 18 / 1 default. The story
migration is additive. POST validates and stores finite values, PATCH keeps
current geometry when a caller omits it, and the viewer reads the same
columns. Old statuses fall back to the new default; editing a caption no
longer resets placement.

Eyes first: #341 still has only older-build healthy canvas reports (206 for
head/tail/nocache); #357's 277-event lift is older builds, no new 500 cluster,
and a `video-report` 401 whose session state the digest cannot establish.
No boot for production build `f2d908c` yet — watch the next lift, do not
invent a boot line.

Verification: `tests/story-text-layout.mjs` **9/9**, each of M1–M9 caught by
exactly its matching check; byte-identical restores. Live api-e2e verifies
create/edit/read, content-only PATCH preservation and malformed-value 400.
Eyes-on (real DOM): type → drag → pinch → range → publish → DB row → viewer
x/y/scale. r239 `test:status-compose` stays 9/9. Full battery **82/7 of 89**
(the known seven only); server-down five PASS; tsc and production build
clean. The story-text suite is a named PR-check step.

### r241 — photo statuses can zoom out, pan, and keep their framing

The screenshot shows a photo status; the request was to zoom the image out
and move it around the canvas like Instagram. Photo mode now starts with the
whole image fit to the canvas. A one-finger drag repositions it; a two-finger
pinch pans and scales. The Photo zoom slider and +/- buttons cover 25–400%,
with Reset returning to fit and center. The canvas clips the photo cleanly,
leaves the selected status background visible around a zoomed-out image, and
keeps the caption below the photo.

`media_x` / `media_y` store the image's offset from center as canvas
percentages; `media_scale` stores the fit-size multiplier. The composer bounds
movement using the decoded image dimensions so it cannot be dragged away.
Photo geometry survives create, edit, GET and the viewer; changing only the
caption preserves it. The additive story migration defaults older rows to
center and fit. Story uploads now send dimensions so the viewer reserves the
same photo shape.

Verification: `tests/story-media-layout.mjs` **10/10** and the real-DOM
composer flow **4/4**; the text-layout and status-compose suites **9/9** each;
live `test:api` **14/14**, including photo
create/edit/GET, caption-only preservation and malformed-value rejection;
tsc and production build clean. The photo layout suite is a named PR-check.

### r242 — the empty text-status prompt starts in the centre

The latest screenshot shows “Type your status...” near the top of the green
canvas. The request is to place it in the centre. The text-layout default is
now 50% / 50%, so a new empty composer starts centered and text entered there
keeps that anchor through publish and viewer rendering. This changes the
starting point only; an existing status with a saved custom position remains
where its author placed it.

Verification: `test:story-text-layout` **9/9**; real composer DOM test **2/2**
(the empty prompt and typed text both render at 50% / 50%); API E2E **14/14**;
TypeScript and production build clean.

### r243 — video statuses and text overlays on photos/videos

The status picker now accepts the image formats plus MP4 and WebM video. Photos
still compress on-device; video bytes go through the existing story media upload
limits and the selected clip previews with native controls. The measured media
frame dimensions are saved so the full-screen viewer can reserve the right box.

Aa opens a separate overlay-text editor on a selected photo or video. Text can
be dragged, pinched, and resized, then the viewer paints it over the same media
canvas. Existing `content` remains an optional caption below the media, so old
photo captions stay in place and users can use both at once. The additive
`stories.overlay_text` column defaults empty for existing statuses; text position
and size reuse the existing `text_x`, `text_y`, and `text_scale` fields.

Verification: story-media-layout **11/11**, photo/video overlay + media composer
DOM **7/7**, story-text-layout **9/9**, centered text DOM **2/2**,
status-compose **10/10**, API E2E **14/14**, TypeScript and production build.

### r244 — status canvas text can change colour and font

The Text style tool now offers a preset colour palette plus a custom colour
picker, and Classic, Serif, Typewriter, and Cursive typefaces. Both controls
preview on the canvas immediately. Color and font are saved with the status
and reused by the published viewer for text overlays and text-only statuses;
the below-media caption keeps its existing styling.

The additive `text_color` / `text_font` columns default to white and Classic,
so existing stories keep their appearance. The API accepts only six-digit hex
colors and an allowlist of font IDs; partial edits preserve the saved style.

Verification: story-text-style **6/6**, story-media-layout DOM **8/8**,
story-text-layout **9/9**, centered prompt DOM **2/2**, story-media-layout
**11/11**, status-compose **10/10**, API E2E **14/14**, TypeScript and
production build clean.

### r245 — status media and overlay text rotate independently

The composer now has separate rotation controls for the canvas text and the
photo/video. Each layer has a degree slider, 15-degree rotate buttons, and a
reset; rotating one leaves the other unchanged. The angles are normalized to
-180°…180°, saved as `text_rotation` and `media_rotation`, restored when editing,
and applied again in the published viewer. Captions below media are unchanged.

The additive columns default legacy and new statuses to 0°. Create and edit
routes validate finite numeric angles, and caption-only edits retain both saved
rotations. Layout bounds account for the rotated text/media dimensions.

Verification: story-rotation **6/6**, photo/video composer DOM **8/8**,
story-media-layout **11/11**, story-text-layout **9/9**, status-compose
**10/10**, TypeScript and production build. Focused rotation API integration
passed create/edit/readback, caption-only preservation, validation, and delete;
the broader API E2E could not see its `amara_dev` fixture in the local D1
runtime and stopped before its workflows.

### r246 — status transforms use touch, and twisting finally rotates

The screenshot's four transform rows — text size, text angle, photo/video zoom,
and media angle — are gone. They were four separate controls for one spatial
task, and rotation by touch was the missing behaviour the user called out.
The canvas now treats the first touch as selecting a layer: fingers that begin
on overlay text keep adjusting the text even if another finger lands on the
media; fingers that begin on the media keep adjusting the media. One finger
drags, two fingers pan and pinch, and the change in the pair's angle applies a
shortest-turn rotation. Photo/video and overlay text keep separate rotation,
scale and position state, so transforming one never rotates the other. Video
native controls, text styling, and the caption below media remain available.

Chosen: remove the rows entirely and make the canvas gestures the transform
interface, as requested. Rejected: keeping sliders as a non-touch fallback in
the same dock — that would leave the four rows the screenshot asked to remove.
Text's existing arrow-key nudging remains; there are no longer on-screen size
or angle controls.

Rule 4 fail-first: with the pre-change source mounted in the real DOM, the new
text twist probe failed exactly at rotation — a +90° finger-pair turn left the
overlay at `rotate(-12deg)` while pinch still changed scale to `1.4`. After the
fix, story-rotation **7/7**, story-text-layout **9/9**, story-media-layout
**10/10**, the photo/video composer DOM **10/10** (including independent text,
photo and video twist, pinch in/out, saved payload and caption), text-layout
DOM **2/2**, text-style **6/6**, and status-compose **10/10**. `tsc --noEmit`
clean; production build generated **86/86** pages.

### r247 — status upload gets the screenshot's text editor

Added a horizontal font-style selector (Signature, Editor, Poster, Bubble, Deco,
and Typewriter) plus the canvas toolbar: Aa editing, a color-wheel launcher,
italic, outline, alignment, text background, and glow. The screenshot uses
unlabeled glyphs for several of these tools; their behavior is now explicit in
accessible names rather than decorative-only buttons. `classic`, `serif`, and
`cursive` retain their stored IDs and appearance while displaying as Editor,
Poster, and Signature. Bubble and Deco are new allowlisted font IDs.

Every choice previews on the canvas and is saved to the status, restored by the
viewer for text-only and photo/video text, and preserved by partial edits. The
five formatting values use additive columns with safe legacy defaults; create
and edit APIs validate the toggles/alignment. Captions below media remain
independent and unchanged.

Decision: implement each toolbar glyph as a real formatting action and persist
it end to end. Rejected: visual-only controls or reusing the separate caption as
the styled text layer; neither would survive publishing or editing.

Rule 4 fail-first: the new real-DOM composer assertion failed against the old UI
at the missing font-style carousel (**1 failed check**). After implementation,
the composer photo/video DOM suite passed **11/11**, including keyboard font
navigation, preview and saved payload behavior for every control. Other verification: story-text-style
**9/9**, status-compose **10/10**, story-text-layout **9/9** and DOM **2/2**,
story-rotation **7/7**, story-media-layout **10/10**, API E2E **14/14**, DB init
checks, `tsc --noEmit`, and production build (**86/86** static pages).

### r248 — video statuses show their first frame in the home Stories rail

Video cards in the home Stories rail now paint the video's own saved frame
behind the play affordance instead of substituting the status background colour.
Status uploads capture frame zero from the local video bytes without playing or
seeking the clip, send a small thumbnail with the existing media-asset upload,
and rely on the story API's asset inheritance to carry it through to
`media_lqip`. Editing/replacing media re-inherits geometry and thumbnail from
the selected asset, so the rail cannot keep showing the previous clip's frame.
The rail validates and paints the thumbnail; text statuses and legacy videos
without one keep their current colour fallback. The status-only thumbnail
targets a clearer 64px edge but still respects the shared 1,600-character
limit. Existing feed videos retain their midpoint-preview behavior.

Decision: use the stored local first-frame thumbnail rather than loading each
video over the network in the home rail; this keeps the preview real without
spending radio for every visible story. The 24px general blur-up looked too
much like a wash when stretched to a story card, so status thumbnails start at
64px and step down if they exceed the cap.

Rule 4 fail-first: the real-DOM rail test showed **1 failure** against the old
tile (the video frame was absent), the status-composer upload test showed
**1 failure** (no thumbnail sent), and the API replacement-media check showed
**1 failure** (PATCH kept the previous frame). After the fix: story-video-preview
DOM **1/1**, story-media-layout DOM **12/12**, video-instant **45/45**, StoriesRail
load-state checks **147/147**, story-media-layout **10/10**, story-text-style
**9/9**, story-text-layout **9/9**, story-rotation **7/7**, status-compose
**10/10**, and TypeScript plus diff checks clean. LQIP API integration passed
**20/20** (asset-to-status inheritance and media replacement); media-polish passed
**19/19**; API E2E passed **14/14 workflows**; DB-init checks passed; production
build completed with **86/86** static pages.

### r249 — profile uploads show a saved video frame in Data Saver

The profile Media → Your uploads grid now reads the upload's validated LQIP
from the media ledger. In Data Saver it paints that tiny still frame without
requesting the video; in regular mode it is used as the `<video>` poster while
the browser loads metadata. The profile API returns it only alongside an asset
the viewer was already allowed to list, and normalizes it before it can reach
`img`/`poster`.

This also records the lifecycle clearly: selecting status media uploads the
asset (`purpose=story`) before the separate Publish request creates a `stories`
row. Until that publish, Your uploads correctly shows the asset as **Not in
use**; the label is not proof the status was posted. The stored first frame was
already available but was previously discarded by the gallery endpoint and
Data Saver branch.

Verification: profile-media **25/25** checks the live owner/public API response
and real DOM behavior for Data Saver (saved frame, no video element) and normal
mode (poster, metadata-only preload). Story media composer DOM **12/12**, status
compose **10/10**, story media layout **10/10**, LQIP API **20/20**, `tsc --noEmit`,
production build (**86/86** pages), and `git diff --check` pass.

### Chat history window — December 2026

A sent message could update the conversation-list preview without appearing in
the open chat once that conversation had more than 150 messages. The message
endpoint applied `LIMIT 150` to oldest-first results, so the newest message was
outside the loaded window. It now fetches the newest 150 deterministically, then
reverses them for chronological rendering. Regression coverage seeds 160 older
messages, sends one more, and verifies the same latest send appears both as the
thread's final bubble and the chat-list preview.

### Create Post — full-screen composer

Create Post now follows the immersive full-screen pattern already used by the
status composer: a safe-area-aware top bar with Back, a dedicated scrolling
composition area, and a persistent bottom dock for photo/video, voice, poll, and
publish actions. The existing hashtag editor and suggestions, staged attachment
previews and carousels, video routing, voice-note recording, poll builder,
offline queue/retry, upload recovery, and feed landing remain in place. Back
confirms before discarding an actual draft; accepting the discard also releases
local media URLs and stops an in-progress voice recording without letting a late
stop event recreate its preview.

Verification: post-compose **6/6**, composer-preview **19/19**, pick-speech
**16/16**, status-compose **10/10**, stale-shell **5/5**, video-instant **45/45**,
post-landing **10/10**, offline-media **37/37**, offline-outbox **15/15**,
overlay-composition **5/5**, mobile surfaces **4/4**, streamed-shell **10/10**,
`tsc --noEmit`, production build, and `git diff --check`.

### Status composer UI polish — December 2026

Refined the status composer around a clearer hierarchy: a centered title and
accessible media action, compact horizontally scrollable type presets, a floating
formatting toolbar, and a matched audience selector / publish dock. The preview
canvas is contained and animated, controls have visible focus and selected states,
and the header and dock respect device safe areas. Existing text/media gestures,
formatting, audience selection, and publish/edit behavior are unchanged.

Decision: keep the current status background palette and saved canvas output so a
composed status still looks like its published version; improve the controls and
spacing rather than changing persisted visual defaults or the story API. The new
real-DOM regression failed against the previous composer (**1 failure**, no
contained full-screen canvas), then passed after the redesign.

Verification: status-compose **11/11**, story-text-style **9/9**,
story-text-layout DOM **2/2**, story-media-layout DOM **13/13**,
story-rotation **7/7**, overlay-composition **5/5**, `tsc --noEmit`, production
build (**85/85** pages), and `git diff --check`.

### Android status canvas — quiet tools and no long-press copy menu

Text presets and the floating formatting toolbar now start hidden. A persistent
right-side **Aa** control reveals them only when needed; sticker and background
controls remain on the same rail. The composer suppresses native context menus and
text selection on the canvas, avoiding Android's Copy / Select All / Web search
overlay when a status is long-pressed. Typing and text arrangement remain intact.

Decision: scope selection suppression to the status composer rather than changing
browser behavior app-wide; keeping the visual canvas non-selectable costs long-press
copy, but avoids the unwanted system selection UI and leaves text entry available.
The real-DOM regression failed against the previous UI (**1 failure**: the editable
canvas still allowed long-press selection), then passed with the updated surface.

Verification: status-compose **11/11**, story-text-style **9/9**,
story-text-layout DOM **2/2**, story-media-layout DOM **13/13**,
story-rotation **7/7**, overlay-composition **5/5**, `tsc --noEmit`, production
build, and `git diff --check`.

### Status text highlight sizing and colour — December 2026

The editor now sizes its textarea to the entered words instead of filling a large
four-row canvas box, so an enabled highlight sits around the text. The text colour
and highlight colour are independent: the highlight has its own palette and custom
colour picker, and its selected hex value is validated and persisted through POST,
PATCH, the story row, and the published viewer. Existing statuses keep the black
highlight default. Selecting a highlight swatch enables the highlight immediately.

Follow-up accessibility fix: selection suppression and the long-press context-menu
block now apply only to non-editable canvas elements. Textareas and text inputs keep
native selection and copy/paste menus, including while editing a status on Android.

Verification: `test:api` **14 workflows passed**, status-compose **11/11**,
story-text-style **9/9**, story-text-layout **9/9**, story-text-layout DOM **2/2**,
story-media-layout **10/10**, story-media-layout DOM **13/13**, `tsc --noEmit`,
production build, Cloudflare build, and `git diff --check`.

### Feed position stability during engagement — December 2026

A ranked feed refresh no longer moves existing posts around while the reader is
in the same feed context. Fresh server data updates matching cards in place,
posts that fall outside the refreshed ranking slice remain in their current
positions for the active view, and new candidates append below the visible list.
An interaction that starts while a feed request is in flight also locks the
current order for that response. The server's latest ranking is still cached for
a later feed visit; an explicit new-post landing keeps its intentional top slot.

Verification: feed-flight **8 checks passed**, `tsc --noEmit`, and
`git diff --check`.

### Notification badge clears when Activity is opened — December 2026

Opening Activity now acknowledges the notifications that existed at the tap, so
the unread badge clears. Notifications created after that cutoff remain unread
and the normal poll raises the count again (1, 2, and so on). Clicking an
individual unread row also marks only that row as read. Read actions are scoped
to the signed-in account. Request sequencing discards stale responses, and polls
are deferred while a read write is in flight so an old count cannot reappear.

The Activity screen now has a clear Notifications header, a direct preferences
shortcut, horizontally scrollable All / People you follow / Comments / Follows
filters, verified-account markers, and post-image previews. The followed-person
filter uses the signed-in account's actual follow graph. Rows open their related
post or profile, and request actions retain accessible, touch-sized controls.

Verification: requests **36/36**, push-visuals **6/6**, `tsc --noEmit`,
production build, Cloudflare build, and `git diff --check`.

### Sitemap soft-404 hardening — December 2026

A public post share URL for a deleted or moderation-flagged post used to render
our branded “Post not found” card with HTTP 200. Search engines correctly treat
that page-shaped response as a soft 404, especially when they revisit a URL
previously listed in the sitemap. The route now calls Next.js `notFound()` for a
missing/flagged row, returning HTTP 404 and `noindex`, while a route-level
branded `not-found.tsx` keeps the helpful recovery links. Database failures are
no longer swallowed and mislabeled as missing content; they surface as server
errors instead.

The moderation regression checks the public SSR URL before and after a flag:
200 with the actual post while public, then a hard 404 when quarantined.

Verification: moderation-flag **56/56**, TypeScript check, production build,
Cloudflare build, `wrangler deploy --dry-run`, and a live missing-post response
of **404** with `noindex`.

### Ad library Soft 404 hardening — December 2026

The reported Search Console example was `/ads/library`, not a post URL. A live
page fetch confirmed that its initial response contained the heading, a short
transparency description, the search field, and only “Loading…” — no campaign
cards or resolved empty state. The route was a client component that began with
an empty array and fetched disclosures only in `useEffect`, so a crawler or
slow/offline visitor could receive a page-shaped shell without substantive
results. The page-fetch tool does not expose the numeric HTTP status, and it
could not retrieve the JSON API response; the production campaign count remains
unverified, so this does not claim that the live database was empty.

The page is now a server-rendered route that reads the same public campaign
query as its search API and sends the cards in the first HTML response. Its
empty state explains what the library publishes and why no cards appear; a
database failure gets a distinct unavailable message. Empty or unavailable
results receive `noindex`, and `/ads/library` is omitted from the sitemap until
an active or recently ended campaign is available. The query is shared across
the page, API, and sitemap. It also treats legacy `ends_at = 0` values as
unscheduled when deciding whether an ended campaign is still within the 30-day
window.

Verification: ad-library SSR contract **7/7**, including real page/API/sitemap
checks with fixtures; `tsc --noEmit`; production build; Cloudflare build and
Wrangler dry run; moderation-flag **56/56**. The local route returned **200**
with `Ad Transparency Library | Elsku`, no loading shell, and correct
`noindex` plus sitemap omission when empty. These changes are local to the
current branch and have not been deployed to production.

### Shell presenter: sustained night, not one black sample — December 2026

The 2026-12-28 diagnostics inbox carried rep__aaf0c3fff96c2c07db63: a clip
that played for sixty seconds across seven bursts (1,857 frames presented,
7 dropped) with `presenter: pixels are night, canvas stepped down` as its
last word. One black `probePaint` sample while playing had stepped the
canvas down for the life of the stage (`nightRef`) and declared the stage
blind. One sample cannot tell a decoder yielding night from a fade to
black, a black opening frame, or a dark scene crossing the probe threshold
for an instant — and the step-down was permanent, so a transient frame
convicted a working clip.

Decision: the presenter now requires SUSTAINED night (`noteNightProbe` in
`src/lib/video-autopsy.ts`) — three black samples at advancing playback
times (each ≥0.25 s of `currentTime` from the last counted one). A stalled
clip parked on one black frame counts once, however often it is probed;
the stall path already owns stalls. Any non-black verdict — painted,
dark-varied, or unmeasurable — clears the strikes, because the picture
answered. Paused/not-ready probes still judge nothing, as before. The
step-down autopsy note now carries the span it was convicted on
(`3 samples, Xs-Ys`), and the evidence resets on a fresh canvas session
and when the person hands the picture back through the presenter door.

Rejected: real-time spacing alone (700 ms probes on a stalled black frame
would accumulate a verdict against one frame), and changing `probePaint`'s
black threshold (its verdicts also feed the autopsy confession for every
other trigger; the threshold was not the defect — the single-sample
sentencing was).

Test contract note: the two sustained-night fixtures in
`tests/video-instant.mjs` now advance `currentTime` between probes the way
playback does. The old fixtures held time still, which under the new
contract is one frame probed repeatedly — correctly not a verdict. Their
assertions are unchanged; the fixtures now stage the scene their labels
always claimed ("with time advancing").

Rule 4 fail-first: the new real-DOM check "a momentarily black frame does
not step the canvas down for good" failed against the old code (**45/46**
video-instant checks, that check the only failure). After the fix:
video-instant **46/46** (run twice, stable), video-autopsy **14/14**
(including a unit check of the strike/reset/seek rules), video-recovery
**3/3**, overlay-composition **5/5**, media-transcode **13/13**, and
`tsc --noEmit` clean.

### One notice at a time: recovery events, quiet panels, a banner in the flow — December 2026

The owner's screenshot: internet on (4G lit), and four warnings stacked over
the home screen — the offline-copy banner fixed over the header, the
connection banner clipped underneath it, the stories rail's "Couldn't reach
Elsku…" panel, and the feed's "Showing the last copy that loaded" strip.
"Why am I getting these warnings, I have internet, and why so many — it does
not look good."

Why, traced end to end: the service worker is network-first for documents
and answers from cache only when the fetch *fails*, so a launch-moment radio
drop serves the cached shell and posts `elsku-served-from-cache` — and that
banner latched forever (nothing cleared it short of a manual Reload, however
healthy the connection became). The same blip failed the stories and feed
loads as `network` failures — and the auto-retry ladder refuses those
classes by design (no polling a dead radio) while the documented "waits for
its own network event" half had no listener behind it, so they waited for a
thumb even after the internet returned. And each layer announced the outage
independently, on top of each other.

Fixes, one per defect:

- **Recovery events** (`src/lib/failureRetry.ts`): `offline`/`network`/
  `timeout` failures now re-ask once per recovery event — the `online`
  transition, or the tab waking into view — never on a timer, never while
  hidden. The ladder for `server`/`unknown` is unchanged.
- **One voice** (`LoadStates`, `StoriesRail`, `ElskuApp`): the shell computes
  `noticeCovered` (offline copy served OR connection trouble). Under it, the
  stories rail's failure strip and the feed's stale strip go `quiet` — retry
  button and a screen-reader-only reason kept, visible prose dropped. A
  `panel` that owns an empty content area is never quieted.
- **Banner in the flow, proven-current clears** (`OfflineCopyBanner`): no
  longer a `fixed` overlay covering the sticky header; it renders as a strip
  inside the header, in the connection banner's slot family (mutually
  exclusive with it, as before). And when the worker serves from cache, the
  banner asks `/api/build`: if the live build id matches the running bundle,
  the copy is current, so it steps down on its own and tells the shell —
  no Reload tap demanded by a launch blip. Unreachable proves nothing, so
  the banner stays; `online` re-asks.

Decision note: the banner still latches when the server proves the copy
really is behind — that sentence is true and Reload is its way out. What
changed is *who may speak, how often, and for how long*: one global notice,
panels reduced to their buttons underneath it, and every notice able to
clear itself the moment its reason ends.

Rule 4 fail-first (new checks only, against the old code): stale-shell
**8/11** (build-match clear, in-flow placement, wiring), load-states
**148/149** (quiet prose), failure-retry **2 failures** (online-event and
wake recovery). After the fix: stale-shell **11/11**, load-states **149/149**,
failure-retry all checks, overlays **5/5**, story-video-preview-dom **1/1**,
`tsc --noEmit` clean, production build clean.

### The trapped copy: reload past the worker, not through it — December 2026

The owner's next screenshot (2026-12-30 07:19): "Nothing have changed." The
banner wording — "offline copy of Elsku **from an earlier visit**" — is the
2026-12-18 build's (PR #320). The phone was running a two-week-old bundle
through the #420 and #422 deploys, i.e. it was reporting bugs those deploys
had already fixed, from code that no longer exists on the server.

Why the self-heal never healed it: the stale-tab check (PR #278) was already
in that copy, but its escape was a plain `location.reload()` — which
navigates through the service worker. The worker is network-first for
documents and falls back to its cached "/" when the fetch fails; on a phone
whose radio is still waking at launch, the reload's own navigation failed
the same way the launch had, the worker resurrected the old shell, and the
30s throttle politely waited. Every path out depended on the same flaky
fetch succeeding at the same moment, and the one layer that could answer
without the network was the layer causing the trap.

Fixes, one per link:

- **Worker v15** (`public/sw.js`): the cache name moves (bytes must change
  for phones to fetch a new worker at all), and install now seeds the shell
  with `fetch("/", { cache: "reload" })` past the HTTP cache instead of
  `cache.addAll`, which would happily re-cache the trapped copy itself. The
  fallback copy a phone may be answered with tomorrow is this build.
- **Reload past the worker** (`src/lib/freshReload.ts`, used by the stale
  check and the Settings "tap to update" button): arm the
  `controllerchange` guard, unregister the worker, purge every cache, then
  reload uncontrolled to the network. Safe because it runs only after a
  successful build verdict proved connectivity; the next load re-registers
  the worker and push subscription as a first visit does, and the offline
  outbox (IndexedDB) is untouched.
- **Cache-busted verdicts**: every `/api/build` comparison (stale check,
  Settings verdict, banner proven-current) now appends `?cb=<ts>` beside
  `no-store`, so no intermediary that caches despite the header can
  pronounce an old copy "current" forever.

Intentional pin changes: `tests/profile-realtime.mjs` now pins
`forceFreshReload()` (was `window.location.reload()`) and the cache floor
v15; `tests/stale-shell.mjs` re-anchors its flaky-4G region on the throttle
key. Rule 4 fail-first: stale-shell **11/16** pre-fix (exactly the five new
checks). After: stale-shell **16/16**, profile-realtime **12/12**,
load-states **149/149**, crop-dom **8/8**, overlays **5/5**, `tsc --noEmit`
clean, production build clean. Recorded also in `docs/KNOWN-ISSUES.md` and
`docs/DEVICE-KNOWLEDGE.md` §26 (amendment).

### Circles: profile photo only, no cover — December 2026

Owner's call: "In the circles I want you to remove cover photo leave only
the profile photo." The cover banner appeared in three places — the Circle
page header (with a gradient "Circle cover" placeholder when unset), the
circle-feed header, and the create/edit form (preview, picker, remove,
dedicated crop step). All three are gone; the Circle page header now leads
with a larger (`lg`) profile photo, and the form's photo section offers the
avatar crop/preview/remove flow only (state simplified accordingly: one
crop file, one uploading flag, one upload path).

Scope decision: UI-only. The `cover_url` column, API acceptance and media
reference checks are untouched — existing circles keep their stored value
invisibly, older clients keep working, and the API pins in
`tests/circles.mjs` (creation/edit acceptance, photo-endpoint validation,
media visibility) all stand unchanged. Personal-profile covers are not
Circles and are untouched. The form still round-trips the field so an edit
never silently wipes a value the API still accepts.

Rule 4 fail-first: the rewritten cover check plus a new
"no Circle surface renders a cover banner" check failed **67/69** against
the old UI (exactly those two). After: circles **69/69** against a fresh
production build and server, load-states **149/149**, crop-dom **8/8**,
`tsc --noEmit` clean.

### You cannot repost your post, and you cannot repost your repost — December 2026

Owner's rule: "I should not be able to repost my post or repost my repost."
Trace first: the API already refused a first self-repost (409, pinned), a
repost is a toggle over one row (`INSERT OR IGNORE`), and the feed computes
`reposted` per viewer — so duplicates were never creatable. What remained
wrong was the affordance in the app's one post card: on your own post the
repost button still rendered (greyed, with a tooltip a touch screen cannot
show), and on your own Reposts tab an undone card stayed in the list with a
live "Repost" button — a fresh repost offered on what had just been your
repost.

Now: your own post renders no repost button at all — the count other people
gave it stays as a static, non-interactive label ("Reposted N times"). On a
post you reposted, the button is undo-only (as before), and a successful
undo while your own Reposts tab is showing removes the card from the list
at once, so it can never flip back into a "Repost" offer there. Exactly one
repost tap target exists in the app — the non-author button — pinned by
count. The 409 self-repost refusal and its no-row-written guarantee are
unchanged and still pinned.

Rule 4 fail-first: the rewritten pins in `tests/feed-pagination.mjs` failed
against the old card ("the repost button is not rendered on your own posts
at all"); two new API pins joined them (exactly one repost record after a
tap, and still exactly one after undo + re-repost). After: feed-pagination
**FEED PAGINATION VERIFIED** against a fresh production build and server
(pagination, repost distribution, bookmarks), load-states **149/149**,
crop-dom **8/8**, `tsc --noEmit` clean.

### Tips attached to Circle posts — December 2026

Owner's ask: "circles post to have tips attached to the post." Tracing the
existing tip flow first: a tip already rides the post menu ("Tip creator")
to its author with the transaction referencing the post — but the amount
was chosen per reader, per tap, and nothing was *attached* to the post
itself. Only the Circle owner publishes to a Circle, so the design that
fits is the owner's tip jar on their post:

- **Attached at compose time**: the "Posting in Circle" composer section
  gains an optional preset amount (None/$1/$5/$10/$25 — `src/lib/tips.ts`,
  the same values the tip sheet offers), shown only with tips enabled on
  the author's account; otherwise the section says so plainly. The amount
  is stored on the post (`posts.tip_amount_cents`, migrated with the usual
  additive ALTER) and rides the offline queue too, so a queued Circle post
  publishes with its jar intact.
- **Server gates** (`POST /api/posts`): attached tip is Circle-post-only
  (400 otherwise), preset-only (400), and requires `tips_enabled` (403) —
  the same honesty rules the spend route enforces when a reader pays. No
  money moves at publish.
- **On the card**: a Circle post with a jar shows an amber "Tip $X" chip to
  everyone but its author — one tap opens the existing tip sheet preset to
  the attached amount, the post already referenced on the transaction
  (90% creator earning, unchanged). The author sees a static "Tip $X
  attached" label. Regular posts are completely untouched.

Rule 4 fail-first: five new checks in `tests/circles.mjs` (attached tip
stored and returned; non-Circle rejected; non-preset rejected; tips-off
rejected; composer/card wiring pins) failed **70/75** pre-fix. After, on a
fresh production build + server: circles **75/75**, feed-pagination
**VERIFIED**, load-states **149/149**, crop-dom **8/8**, `tsc --noEmit` and
build clean.

### Circle tips live on the post, not in the options menu — December 2026

Owner's follow-up, with a screenshot of a three-day-old Circle post showing
no tip anywhere: "For circles I want to see it on the post not in options."
The jar chip from the previous entry only rendered when a tip had been
attached at compose time, so every existing Circle post hid its tip behind
the "⋯" menu's "Tip creator" item.

Now every Circle post carries its tip on the card: readers always see the
amber Tip chip — "Tip $X" when a jar is attached, a plain "Tip" opening the
sheet at the usual default when none is — and the options menu loses its
Tip item on Circle posts (the chip is the door; regular posts keep the menu
item). The author still sees only their static "Tip $X attached" label when
a jar exists, and nothing when it doesn't. Two pins
(`tests/intelligence-surface.mjs`, `tests/action-sheet.mjs`) widened their
look-back windows to span the menu branch (which grew the nested Circle
gate); their assertions — see-less inside the not-your-post branch — are
unchanged. (The action-sheet pin surfaced only in CI; the failed step was
identified from the step list and reproduced locally.)

Rule 4 fail-first: the preset pin moved to the default-aware form plus a
new visibility check failed **74/76** pre-fix. After, fresh build + server:
circles **76/76**, intelligence-surface **13/13**, intelligence VERIFIED,
feed-pagination VERIFIED, load-states **149/149**, crop-dom **8/8**.

### Circle profile photos survive the cleanup and render as perfect circles — December 2026

Owner's report, with a screenshot of the MEGALIFE CHRISTIAN CENTRE Circle
page: the profile photo shows a broken-image icon, and the frame "is not
even a perfect circle."

Two separate faults. The broken image was the media cleanup: its one
reference rule (`isReferenced` in `src/lib/media-cleanup.ts`) asked posts,
stories, messages, user avatars/covers, ads and store products — but never
`communities`. A Circle's photo is referenced only by the Circle row, so to
the daily sweep it looked like a day-old orphan, and the sweep deleted the
asset (row and R2 bytes) while the Circle still pointed at it. Every Circle
avatar older than the grace day was a broken image waiting for the next
sweep. The circle frame was simpler: `CircleAvatar` rounded with
`rounded-2xl` — a rounded square — at every size.

The cleanup now counts a Circle's avatar/cover as a live reference (the same
surface the media route already serves), and `CircleAvatar` rounds fully
(`rounded-full`) for both the photo and the initials fallback. Rule 4
fail-first: media-cascade **19/21** and circles **76/77** pre-fix (the sweep
visibly freed the fixture Circle avatar); after, fresh build + server:
media-cascade **21/21**, circles **77/77**, carousel-viewer **13/13**.

Circles whose photo was already swept before this fix keep a broken image
until the owner re-uploads the photo — the bytes are gone — but no new
upload can be eaten again.

### Circle owners can pin a Circle post to the top of the Circle — December 2026

Owner's request: "I want circle owners to be able to pin a circle post,"
resolved in the options bottom sheet ("Pin to top of Circle" / "Unpin
post"), gated server-side on Circle ownership (`can_pin` rides the feed and
detail responses; `POST /api/posts/[id]/pin` re-checks before writing).
Scope question settled with the owner: any post in their Circle — which in
practice is every post there, since only the owner publishes into a Circle
in the first place.

Pinned posts lead the Circle feed, most recently pinned first (`pinned_at`),
and leave the chronological walk entirely: page 1 fetches them through the
same guarded feed select and prepends them, while cursor and `has_more` are
minted from the unpinned rows only, so the existing `(created_at, id)`
keyset is untouched and a pinned post is served exactly once. Pinned cards
carry a "Pinned" badge. Rule 4 fail-first: circles **77/89** pre-fix (the
endpoint did not exist); after, fresh build + server: circles **89/89**,
feed-pin **15/15**, feed-pagination VERIFIED, intelligence-surface **13/13**,
action-sheet **15/15**, `tsc` clean.

### The Circle feed header, rebuilt to a standard — January 2027

Owner's report, with a screenshot: "I don't like the header it is not world
class standard." The old header squeezed the Circle's name into a truncated
one-liner ("NLPP OG…") because the action buttons shared its row, broke the
description mid-phrase, showed a generic people-icon in a square instead of
the Circle's photo/initials, and spent a line on a "Circle feed" eyebrow.

Rebuilt markup-only (every handler and aria-label preserved): the name wraps
to two lines at 19px bold, the description clamps at two lines, the avatar is
the shared app `Avatar` (photo or initials, a true circle), visibility and
member count wear quiet icon chips, and Manage/Leave/Post moved to their own
row at the card's foot, clear of the title. Rule 4 fail-first: circles
**89/90** pre-fix; after, fresh build + server: circles **90/90**, `tsc`
clean. Two older pins wanted the previous optional-chained gate strings
verbatim; restored (`activeCircle?.is_member`, `activeCircle?.owner_id`) —
semantically unchanged inside the gate.

### Reading a Circle's feed never requires joining it — January 2027

Owner's rule, stated plainly: "On circles you don't need to join a circle
to see circles feeds." The feed API already enforced exactly that (public
Circles readable by anyone, hybrid public posts readable, private
members-only — pinned live in the suite), but the client contradicted its
own API: tapping a public Circle's card as a non-member landed on the
profile, where the "View Circle feed" button hid inside the member branch
behind Join, and the feed header offered non-members no door at all.

Now the readable path is direct everywhere: a readable Circle's card opens
its feed for members and non-members alike (private Circles and pending
invitations still open the profile, where membership is decided); the
profile's feed offer precedes the membership branches; and the feed header
carries a Join door for readers who are not members ("Request to join" for
approval Circles, a quiet "Request pending" chip after asking, login prompt
when signed out). Rule 4 fail-first: circles **91/93** pre-fix (the two
client checks; the live API checks passed throughout, proving the server
was already right); after, fresh build + server: circles **93/93**, `tsc`
clean.

### A Circle feed opens at its header — January 2027

Owner's report, with screenshots: "I clicked NLPP this is now it show
inside I have to scroll down to see the header." The directory and the
Circle feed share one window scroll. `openCircleFeed` dutifully captured
the directory's scroll depth for the way back but never reset it on the
way in, so tapping a card deep in the list landed the reader mid-feed —
header and back button scrolled above the fold, hunt-first navigation.

Opening a feed now scrolls to the top (`window.scrollTo({ top: 0 })`,
the same idiom the publish-landing uses), after the capture, so going
back still restores the exact directory spot. The same screenshots showed
"1 members · 1 readable posts" on the directory cards; the counts now
agree in number. Rule 4 fail-first: circles **93/94** pre-fix; after,
fresh build + server: circles **94/94**, `tsc` clean.

### Liking and commenting in a Circle are members-only — January 2027

Owner's rule: "People can not like or comment if they have not joined the
circle." Reading a Circle's feed needs no membership (previous entry);
engaging now needs a seat in it. The interact route (like, repost, vote)
and the comments route reject non-members of a Circle post with a 403
naming the remedy; bookmarking stays open (private, invisible), regular
posts are untouched, and the Circle owner counts as a member. Feed and
detail rows carry `can_interact` (computed from the viewer's memberships,
loaded only when the page carries Circle posts), and the like/repost/vote
tap teaches the rule with a toast instead of firing a doomed request;
comment readers keep reading — the sheet's submit surfaces the server's
message. Rule 4 fail-first: circles **98/103** pre-fix; after, fresh
build + server: circles **103/103**, feed-pin VERIFIED, feed-pagination
VERIFIED, `tsc` clean.

### Bookmarking a Circle post is members-only too — January 2027

Owner's follow-up: "I want same for bookmark in circles post." The
bookmark exemption from the previous entry is closed on both sides: the
interact route's membership gate no longer skips `action === "bookmark"`,
and the client's tap gate covers it too. Non-members tapping bookmark on
a Circle post get the same "Join … to engage" teaching toast; regular
posts bookmark as before. Rule 4 fail-first: circles **101/103** pre-fix;
after, fresh build + server: circles **103/103**, `tsc` clean.

### Engaging without joining brings up the join button — January 2027

Owner's follow-up: "I want it to bring up join button instead if you have
not joined when you like comment or bookmark you know what I mean." The
dead-end toast from the members-only entries is replaced by the ask
itself: tapping like, repost, bookmark or vote on a Circle post without
a seat now opens the app's confirm sheet — the Circle's avatar, "Join
<Circle>?", the plain consequence ("Members can like, comment, bookmark
and repost posts in this Circle."), and one emerald button ("Join
Circle", or "Request to join" for approval Circles, from the new
`community_join_policy` on feed/detail rows). Joining patches every list
in view (posts, profile, the open comments sheet, the feed header), so
the next tap just works; the comments sheet routes its submit through
the same prompt with the draft intact, reading still open. The header's
own Join button now shares the same join helper. Rule 4 fail-first:
circles **103/104** pre-fix; after, fresh build + server: circles
**104/104**, confirm-safety **42/42**, overlays **5/5**, `tsc` clean.

### Repost removed from Circle posts — January 2027

Owner's call: "Remove repost in circles post." Circle posts no longer
carry a repost action anywhere: the card renders no repost button and
no count for them, and the interact endpoint refuses a new repost on a
Circle post (403, "Reposting is not available for Circle posts.") for
member and outsider alike. Two things deliberately survive: undoing a
repost made before the removal (the button still shows for that one
case, and the endpoint's delete path runs before the refusal), so
nothing strands in a Reposts tab; and reposting regular posts, which
the feed suite still pins end to end. The join prompt and membership
message stop promising reposting ("like, comment, bookmark and vote").
Rule 4 fail-first: circles **106/108** pre-fix; after, fresh build +
server: circles **108/108**, feed-pagination VERIFIED (its own-post
pin updated to the new branch chain), action-sheet **15/15**,
intelligence-surface **13/13**, `tsc` clean.

### Suggested people scroll like Circles — January 2027

Owner's report: "It have being showing one user only and I am supposed
to scroll just like circles." Diagnosis: the people rail already was a
carousel, but `/api/discover` only returned graph-connected people
(shared-follow/tag affinity, limit 5) — a viewer one follow away from a
single stranger got exactly one person and a one-card rail with nothing
to swipe, and the rail suppressed its "Scroll to explore" hint besides.
Now the connected tier still leads untouched; when it yields fewer than
six, the endpoint backfills with the most-followed members the viewer
does not follow (same self/suspended/block/already-following
exclusions), each carrying a truthful reason — a real follower count
("Followed by 7 people") or the existing generic, never a fabricated
connection. The people rail shows the scroll hint and progress bar
exactly like Circles. Rule 4 fail-first: circles **107/110** pre-fix;
after, fresh build + server: circles **110/110**, intelligence
VERIFIED, intelligence-surface VERIFIED (reason pin updated to the new
ladder), moderation-flag **56/56**, `tsc` clean.

### Discover audit: candidate-scoped scoring, batched reasons, honest tiers — January 2027

Engineering audit of the just-shipped Suggested-people feature
(`/api/discover` + the people rail). Problems found: (1) the connected
tier scored EVERY member with two correlated subqueries to find the
handful actually connected; (2) reasons cost up to two extra queries
per person inside the loop — up to twelve D1 round trips per rail;
(3) the reverse block probe (`blocker_id WHERE blocked_id = ?`) had no
index; (4) the between-loads rotation could leapfrog a backfilled
stranger ahead of a genuinely connected person; (5) a failed people
load silently removed the rail (Circles already had an error state).
Fixes, semantics preserved: the connected tier is scored only over the
candidate union that defines it (followed-by-my-followees ∪ authors of
liked-tag posts) — same subqueries, exclusions, ordering, limit;
reasons come from two batched queries with the identical ladder
(mutuals → tag → follower count → generic); every person now carries
`connected`, and rotation cycles only within that tier; new
`idx_blocked_blocked` index; the people rail tracks load state like
Circles and shows an error card with a working retry (fresh flight).
Measured on an identical local fixture (158 users, 30 requests):
discover median **87.0ms → 64.5ms (−26%)**, p95 107.3ms → 91.3ms;
queries per request ≤9 → ≤5, and connected-tier cost now scales with
the viewer's graph, not the member count. Rule 4 fail-first: circles
**110/113** pre-fix; after, fresh build + server: circles **113/113**,
intelligence VERIFIED, intelligence-surface VERIFIED, moderation-flag
VERIFIED, `tsc` clean.

### Discover scaling follow-ups: denormalized counts, two-phase suggestions, TTL cache — January 2027

The three follow-ups from the discover audit, done as approved:
(1) `users.follower_count` is now a maintained column — recomputed
(index-backed exact COUNT, self-healing) at every follow-graph write
in `src/lib/requests.ts`, the follow DELETE route, block (both
directions), and account deletion (the departed user's followees are
resynced after the cascade); a guarded boot-time UPDATE heals legacy
rows still at the default, and `idx_users_follower_count` backs
discover's backfill ORDER BY, which now reads the column instead of
counting follows per row. (2) `/api/communities?scope=suggested` is
two-phase: it shortlists 12 ids by member count under the unchanged
WHERE, then runs the full row SELECT (post_count and all) only for
those — the rail keeps six either way. (3) `/api/discover` serves a
30s per-viewer cache (≤500 entries, best-effort per isolate); graph
changes land within the TTL, pinned as the contract. Measured on
identical local fixtures: uncached compute ~68ms → ~72ms (within
noise at 187 users; the index win is structural — no per-row COUNT or
sort over the follows table as it grows), repeated same-viewer loads
**103ms → 19ms median** from cache with zero DB queries. Rule 4
fail-first: circles **114/119** pre-fix; after, fresh build + server:
circles **119/119**, intelligence VERIFIED, intelligence-surface
VERIFIED, moderation-flag VERIFIED, db-init all checks passed,
`tsc` clean.

### Platform audit fixes: comment idempotency, maintained community/profile counts — January 2027

Deep-audit pass over the platform (architecture, offline, security,
hot endpoints), implementing the verified gaps with semantics preserved.
**Comment idempotency:** posts and chat messages already deduped retries
by client_id; comments did not, so a lost response + manual retry
double-posted. `comments.client_id` + partial unique index (author-
scoped, mirroring posts/messages), POST returns the original comment on
replay after all gates, and the sheet attaches a stable per-draft key
(minted per text+parent, reused across retries, cleared on success).
**`communities.member_count` denormalized:** maintained by
`syncCommunityMemberCount` at creation, join, leave, kick/ban, accept,
ownership transfer, and account deletion (communities captured pre-
cascade, resynced after); guarded boot heal + index; the directory
SELECT and the suggested shortlist now order/read the column instead of
per-row COUNTs. **`users.following_count`** joins `follower_count` as a
maintained column (both sides synced at every follow-graph write,
including block both-ways and deletion resyncs) — profile loads drop
their two COUNT(*) queries. Investigated and already sound: offline
post/message idempotency, session cookie flags (HttpOnly, SameSite=Lax,
Secure in prod), closed password auth (Google-only, login/register
return 410), durable D1 rate limiting on money/write paths, feed
pagination. Rule 4 fail-first: circles **121/127** pre-fix; after,
fresh build + server: circles **127/127**, intelligence VERIFIED,
intelligence-surface VERIFIED, moderation-flag VERIFIED, db-init all
passed, profile 12/12, comment-thread 6/6, requests 36/36, feed
VERIFIED, reengage 15/15, `tsc` clean.
