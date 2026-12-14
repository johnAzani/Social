# Elsku — domain, deployment & index status

Living status doc for the 2026-12-13 cutover. Update it when any line stops
being true; delete nothing until the item is verifiably closed.

## Ownership

- `elsku.com` registered 2026-12-13T09:21:35Z via WhoGoHost/GO54 (registrar of
  record Gransy s.r.o., IANA 1505). Verisign handle
  `3181149972_DOMAIN_COM-VRSN`. Expires 2027-12-13; auto-renew enabled at the
  registrar (invoice ~₦24,000 + 7.5% VAT, bank transfer = owner-initiated).
- Paid ₦14,999 + VAT = ₦16,123.92 by Nigerian bank transfer. ID Protection
  deliberately declined (₦9,000/yr there; public RDDS already redacts the
  natural-person registrant: only "FCT, NG" + a contact-form URL show).
- Sibling domain in the same panel: `docoga.com.ng`, renews 2027-09-18 ₦7,200.
- ICANN registrant-verification email: 15-day clock from registration —
  CLICK IT. Check spam.

## DNS & hosting

- Nameservers: `kiki.ns.cloudflare.com` / `noel.ns.cloudflare.com` (zone on the
  same Cloudflare account as the Worker; registrar delegation flipped
  2026-12-13T14:19:37Z, verified via Verisign RDAP + Google DNS).
- Worker custom domains: `elsku.com` + `www.elsku.com` → `kora-social`
  (Production). Certificates issued by Cloudflare.
- `kora-social.tagme-int.workers.dev` remains live as the fallback hostname.
- `kora.social` still serves the same Worker until the env flip below lands.

## Search & discovery

- See `SEO-STATUS.md` for the full search-engine board (GSC verified +
  sitemap + priority crawl queue; Bing verified via GSC import + sitemap;
  IndexNow key + first submission). Update that doc, not this line.

## Dashboard actions (owner-only) — status 2026-12-14

1. **DONE (targeted).** Edge freshness confirmed by live probes after the
   2026-12-14 deploys; a custom purge of
   `/.well-known/assetlinks.json` cleared the one poisoned 404 entry.
   A blanket Purge Everything is no longer required.
2. **DONE.** Worker `kora-social` → Variables → `KORA_PUBLIC_HOST` =
   `elsku.com` (bare host, as `PUBLIC_ORIGIN` and the store self-link guard
   compare hostnames). Screenshot-verified 2026-12-14.
3. **DONE.** Zone → Rules → Redirect Rules: "www to apex", wildcard
   `https://www.elsku.com/*` → `https://elsku.com/${1}`, query preserved,
   301. Verified live: a www navigation settles on the apex.
4. **DONE (except optional extras).** Search Console Domain property
   `elsku.com` verified 2026-12-14 via `google-site-verification` TXT record
   in the zone (keep that record forever); `https://elsku.com/sitemap.xml`
   submitted, status Success. Optional, not done: Request Indexing on `/`,
   Bing Webmaster Tools.
5. **OPEN.** Handles: `@elsku` on X, LinkedIn company page, TikTok (in-app);
   `@elskuapp` on Telegram, Instagram, YouTube (exact `@elsku` squatted on
   those three: a personal Telegram account, an empty YouTube channel, a
   private 0/0 Instagram).

## App Links — VERIFIED LIVE 2026-12-14

`https://elsku.com/.well-known/assetlinks.json` serves the statement for
package `social.kora.app` with the release signing SHA-256 (sourced from the
step summary of Build Android APK #13). Served via a next.config rewrite to
`/api/assetlinks` because OpenNext's asset layer skips dot-directories.
APK 1.4.0 (`Elsku-Android.apk`, release android-v1.4.0) carries the
autoVerify filter, the elsku.com origin and the new mark as launcher icon.

## Search-index posture (repo-side, shipped)

- `src/app/robots.ts`: allow `/`; disallow `/api/`, `/u/`, `/post/`,
  `/invite/`, `/event/`, `/poll/`, `/quiz/`, `/ads/invoice/` — share-link
  surfaces are their own access control in a private-messaging product and
  must not become search entries.
- `src/app/sitemap.xml` source `src/app/sitemap.ts`: the five stranger-safe
  pages only (`/`, `/download`, `/ads/library`, `/legal/terms`,
  `/legal/privacy`).
- `metadataBase` + OpenGraph in `src/app/layout.tsx` resolve to
  `https://elsku.com`.
- Day-zero state observed 2026-12-13: Google autocorrects `www.elsku.com` to
  `elsk.com` and reports the site unindexed — normal for hour six; expect
  days to weeks after Search Console submission.

## Trademark clearance — INCOMPLETE

TMview (EUIPO), eSearch plus and the Icelandic Hugverkastofan were never
successfully queried from the build environment. Before any filing money is
spent: run TMview fuzzy over territories EU/IS/UK/US, Nice 9/38/42, plus
manual phonetic passes on ELSKA / ELSKE / ELSKUR. Known live neighbours:
ELSKE USPTO Reg. 5177229 (Cl. 43, incontestable), Elska Magazine (publishing,
Nice 16/41), ELSK clothing (elsk.com). None in messaging/social classes.

Neighbours added 2026-12-13 from a Google SERP audit of the string "elsku":

- **"Elska" on Google Play (listed 23 Nov 2026): an AI companion app for
  personalized conversations, custom characters, chat and image generation.**
  One letter from ELSKU and conversational in posture — the highest-priority
  addition to the fuzzy pass; check its developer's mark filings and classes.
- **"ELSKU VINUR (feat. KUSK)"** — a song title meaning exactly "dear friend"
  in Icelandic. A work title, not a class-9/38/42 mark; cultural evidence that
  the word reads affectionate, not romantic-only.
- **"Elsku stelpur"** — Icelandic poem/short film ("dear girls"). Same status:
  title use, harmless, corroborates the register of the word.
- **Elsku Rut Productions** (Reykjavík film company, Facebook @elskurut) —
  corporate prefix use of `elsku-` in an unrelated industry; note for
  completeness, low risk.
