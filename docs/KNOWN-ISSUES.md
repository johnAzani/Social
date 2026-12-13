# Known issues

Pre-existing failures and deferred bugs, recorded so they are tracked in the
repository history instead of living in conversation lore. Add new entries at
the top; delete an entry only when the fix lands.

## Fixed: web push + FCM payload title/tag (was the long-standing CI red)

For months this was mislabelled "environmental: no VAPID keys in CI". CI does
mint throwaway keys (`scripts/gen-vapid.mjs --github-env`) and the server does
read them from `process.env`; what actually failed were two payload
assertions. `createNotification` hardcoded `BRAND_NAME` as every push title
and tagged web pushes `${BRAND_SLUG}-act-<type>`, while a chat push must carry
the sender in the title, the preview as the body, and the
`elsku-chat-<conversation>` tag the client's tap handler routes on. At base
the same checks failed with "Kora" / `kora-act-message`, which is how the
misdiagnosis survived the rebrand. Fixed by optional `pushTitle` / `pushBody`
/ `pushTag` overrides on `createNotification`, supplied by the messages route;
FCM inherits them through its `data` spread. The genuinely environmental part
remains for LOCAL runs only: `test:push` and `test:fcm` refuse with
"status: missing" unless the server was started with `VAPID_PUBLIC_KEY` and
`VAPID_PRIVATE_KEY` (see `scripts/gen-vapid.mjs`).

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
