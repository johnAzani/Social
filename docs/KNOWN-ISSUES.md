# Known issues

Pre-existing failures and deferred bugs, recorded so they are tracked in the
repository history instead of living in conversation lore. Add new entries at
the top; delete an entry only when the fix lands.

## Fixed: a trapped old copy could not update itself (owner's phone, 2026-12-30)

The phone ran the 2026-12-18 bundle on 2026-12-30 — banner wording in the
screenshot proves it — through two deploys that fixed the reported notices.
The stale-tab self-reload existed in that copy but navigated through the
service worker, whose cached "/" answered every reload whose navigation
fetch failed while the radio woke: the escape reproduced the trap. Fixed on
three links: worker v15 seeds its shell via a `cache: "reload"` fetch (not
`addAll`); stale reloads go past the worker (`forceFreshReload`:
unregister + purge caches + reload, armed by a proven-network verdict);
`/api/build` verdicts are cache-busted. Pinned in `tests/stale-shell.mjs`
(behavior test for the reload order) and `tests/profile-realtime.mjs`.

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

## Wallet suite: seeded user has tips disabled — FIXED (test fixture)

Was: `test:wallet` failed on `tip failed: {"error":"This user has tips disabled."}`.
Cause was **not** seed state: the tips opt-in policy (`users.tips_enabled`
`DEFAULT 0` + the 403 guard in `/api/wallet/spend`) landed in the #228 squash,
while `tests/wallet-idempotency.mjs` still created its tip recipient with a raw
INSERT that omitted the column — so the fixture creator defaulted to
tips-disabled and every tip 403'd. Because CI stops at the first red step, this
one line also masked the Flutterwave callback, withdrawals, payment settlement,
money visibility and Android FCM suites. Fix: the fixture opts the creator in
(`makeUser(prefix, balance, tipsEnabled)`), plus three new checks that pin the
opt-in policy itself (tip to a non-opted-in creator ⇒ 403, named reason, no
charge). All six suites verified green locally afterwards.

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

## App Links: assetlinks.json pending the signing fingerprint — FIXED

`public/.well-known/assetlinks.json` now carries package `social.kora.app`
with the release signing certificate SHA-256, taken from the step summary of
Build Android APK #13 (run 49206073015) — the workflow prints it on every
signed build via `keytool -list` against the CI-decoded keystore. Devices
verify the file at install time: installs of 1.4.0+ made after this deploys
get verified App Links (https://elsku.com/... opens in-app with no chooser);
already-installed builds re-verify on update or via
`adb shell pm verify-app-links --re-verify social.kora.app`.
