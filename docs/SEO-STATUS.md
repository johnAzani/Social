# Elsku — search engine (SEO) status

Living record of everything that makes elsku.com discoverable worldwide.
Started 2026-12-14. Update a line when it stops being true; delete nothing
until verifiably closed.

## Search engines — status 2026-12-14

- **Google (GSC)**: Domain property `elsku.com` verified via DNS TXT (never
  delete that record). Sitemap `https://elsku.com/sitemap.xml` submitted,
  Success. Homepage `/` **Request Indexing** tapped by owner 2026-12-14 →
  "URL was added to a priority crawl queue" (screenshot). Status at request
  time: "Discovered – currently not indexed" — normal for a new domain;
  expect the flip to indexed within days, not minutes. Do NOT re-request
  (queue position does not change).
- **Bing (Webmaster Tools)**: site imported & verified via **GSC import**
  (owner signed in with the Google account; no manual verification).
  Sitemap submitted 2026-12-14 — "successfully submitted for processing",
  1 known sitemap, 0 errors/warnings.
- **IndexNow** (Bing · Yandex · Naver · Seznam): key
  `59ab6382d6df14312be2ecdc40c98ae2`, hosted at `public/<key>.txt` →
  `https://elsku.com/<key>.txt`. First submission (core pages + every live
  sitemap URL) ran green via Actions run 49248648052 on 2026-12-14.
  Re-run after newsworthy deploys: `gh workflow run indexnow.yml` (or push a
  change to `scripts/indexnow.mjs` / the workflow — the integration token
  gets 403 on workflow_dispatch, hence the push trigger).

## Crawler contract (origin layer)

- `src/app/robots.ts`: `/` allowed; `/api/ /u/ /invite/ /event/ /poll/ /quiz/
  /ads/invoice/` disallowed. **`/post/` is crawlable** — public posts are the
  discovery engine.
- `src/app/sitemap.ts`: force-dynamic; static pages + newest 5,000 *public*
  posts (no community, author not private/suspended). Degrades to
  static-only if D1 fails — a 500 sitemap helps nobody.
- `src/app/post/[id]/page.tsx`: canonical + `SocialMediaPosting` JSON-LD for
  indexable posts; `meta robots noindex` for community-scoped posts,
  private/suspended authors and missing posts. Crawling allowed broadly,
  indexing gated precisely — the privacy line moved from "no post is
  indexed" to "only genuinely public posts are indexed".
- Structured data elsewhere: home page = Organization + WebSite +
  SoftwareApplication; `/download` layout = SoftwareApplication (client page
  cannot export metadata, so the server layout carries it); root layout OG/
  Twitter includes the 512 icon.
- When the post catalogue outgrows 5,000 URLs, graduate to a sitemap index
  (`generateSitemaps`) instead of growing one file.

## Landmines found while building this (do not regress)

- **The posts table has no `is_deleted` column** (hard deletes) **and no
  `media_type` column** (it is `media_mime`). The public post page used to
  SELECT both phantoms → every query threw → the silent catch rendered
  "Post not found" for EVERY share link ever. Fixed in #247/#248. Any new
  query against `posts` must be checked against `src/lib/db.ts` schema.
- The sandbox cannot reach `api.indexnow.org` (egress allowlist) — submissions
  must run from a GitHub runner (`.github/workflows/indexnow.yml`).
- Plain `/sitemap.xml` can serve an ISR-stale copy for a few minutes after a
  deploy; probe with `?cb=<n>` when verifying.

## Known external signal

- Google discovered `https://elsku.com/` partly via a referring page on
  `whatif-youknew.com` (owner-related site). Backlinks like this raise the
  rank ceiling — keep that link alive and add more where honest.

## The favicon in search results: the offer is ours, the clock is Google's

The full favicon contract (root `.ico`, stable `link rel="icon"` URLs at
96/192/512, apple-touch-icon, manifest, crawlable robots, Organization JSON-LD
with the logo) went live with the deploy of 2026-12-17. Before that, root
probes 404'd and Google had nothing to show but its generic globe.

What the globe in a screenshot does **not** mean, after that date: it does not
mean the offer is broken. Google refreshes the favicon beside a result only
when Googlebot re-crawls *both* the home page and the favicon URL, and for a
site of this size that cycle is days to weeks. There is no favicon-refresh
API, and the owner's own visits ("You visit often") do not hurry the crawler.

Operational checklist when someone reports "the logo is not set":

1. `npm start`, then `npm run test:favicon` — 11 checks, five of them against
   the served app over HTTP (status, content type, byte-identity with disk,
   the links actually present in the served head, robots, JSON-LD logo). If
   those pass, the offer is correct and the remaining wait is Google's.
2. Search Console → URL Inspection → `https://elsku.com/` → **Request
   indexing**. That triggers a home-page re-crawl; the favicon refresh rides
   along with it. This is the only legitimate nudge.
3. Cloudflare dashboard → Security → Bots: confirm verified bots are not being
   challenged. Googlebot-Image is the agent that fetches favicons; if the edge
   challenges it, the crawl never succeeds and the globe is permanent. The
   sandbox cannot probe the edge (egress allowlist), so this one is a
   dashboard check, not a code check.
4. **Never** "fix" a lingering globe by changing the icon URL. A new URL joins
   the back of the same crawl queue and discards whatever progress the old one
   had made. Stable URLs are the entire point of the contract.
