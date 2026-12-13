# Known issues

Pre-existing failures and deferred bugs, recorded so they are tracked in the
repository history instead of living in conversation lore. Add new entries at
the top; delete an entry only when the fix lands.

## Web push delivery suite: no VAPID keys in CI — OPEN (environmental)

`test:push` fails with "The app has no usable VAPID keys (status: missing)".
Standing CI baseline failure; needs a VAPID public/private pair provisioned
into the CI environment, not a code change. Locally it passes once
`npx wrangler d1 ...`-free key generation has populated the config.

## Wallet suite: seeded user has tips disabled — OPEN (seed state)

`test:wallet` fails on `tip failed: {"error":"This user has tips disabled."}`.
Seed-data expectation drift in `src/lib/db.ts`, not a product regression.

## back-navigation legacy guard: 22/26 by design — NOT A BUG

`test:back-navigation:legacy` runs with
`KORA_GUARD_IMPL=../tests/lib/legacy-back-guard.mjs` and is *expected* to fail
the modern-guard assertions; it documents what the legacy implementation
cannot do.

## Fixed: chat list day-stamp (was 33/36 at base 4fa8655)

The three failing row checks were mutually inverted — a one-hour-old row
stamped "Yesterday" while a day-old row stamped a weekday — because the
rendered row called `fmtListStamp(c.last_message_at)` with the default
`nowMs = Date.now()`, i.e. the real today, while the suite pins a fixed
`NOW` so day boundaries are deterministic. The stamp maths was never wrong;
the component simply could not be told what "now" is. Fixed by an optional
`nowMs` prop on `WhatsAppChat` (default `Date.now()`, production unchanged)
threaded into `fmtListStamp` and `fmtDateLabel`, with the suite passing its
pinned `NOW`. Not timezone-dependent, and reproduced identically in a clean
worktree at base — it predated the Elsku rebrand and was deliberately split
out of PR #225.
