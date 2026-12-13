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

## Open dashboard actions (owner-only)

1. Cloudflare → elsku.com zone → Caching → **Purge Everything** (edge cache
   still holds the pre-deploy Kora shell; first crawls would snapshot it).
2. Worker `kora-social` → Settings → Variables → `KORA_PUBLIC_HOST` =
   `https://elsku.com` (flips generated links + Flutterwave redirect/webhook
   construction; do it after the purge).
3. Zone → Rules → Redirect Rules: `www.elsku.com` → `https://elsku.com`
   preserving path+query, 301 (one canonical host for crawlers).
4. Google Search Console: Domain property `elsku.com`, verify via TXT record
   in the Cloudflare zone, Request Indexing on `/`, submit
   `https://elsku.com/sitemap.xml`. Bing Webmaster Tools optional.
5. Handles: `@elsku` on X, LinkedIn company page, TikTok (in-app);
   `@elskuapp` on Telegram, Instagram, YouTube (exact `@elsku` squatted on
   those three: a personal Telegram account, an empty YouTube channel, a
   private 0/0 Instagram).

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
