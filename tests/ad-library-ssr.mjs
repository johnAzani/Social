/**
 * The ad-transparency page must arrive with actual disclosure content in its
 * first HTML response. A client-only shell that says "Loading…" is not a
 * useful landing page for crawlers, link previews, or people on slow networks.
 *
 * Layers: render the empty and unavailable states with the real component,
 * exercise the actual SSR page and JSON API against campaign fixtures, verify
 * the sitemap sees eligible campaigns, and pin the noindex/empty-sitemap gates.
 * Run against the built server: npm run test:ad-library-ssr
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

register("./lib/tsx-loader.mjs", import.meta.url);

const { default: AdLibraryClient } = await import("../src/app/ads/library/AdLibraryClient.tsx");
const { withDb } = await import("./lib/testdb.mjs");
const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const activeId = `adc_adlib_active_${suffix}`;
const endedId = `adc_adlib_ended_${suffix}`;
const advertiser = `SSR-ADLIB-${suffix}`;
const activeHeadline = `Server rendered disclosure ${suffix}`;
const endedHeadline = `Recently ended disclosure ${suffix}`;
const now = Date.now();
let passed = 0;
let failed = 0;

async function check(label, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${label}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL  ${label}\n        ${String(error?.message || error).split("\n")[0]}`);
  }
}

const live = await fetch(`${BASE}/api/health`);
assert.equal(live.status, 200, `no healthy server at ${BASE}; start the built app first`);

withDb((db) => {
  const insert = db.prepare(
    `INSERT INTO ad_campaigns
       (id, advertiser_name, format, status, creative_type, headline, starts_at, ends_at,
        created_at, updated_at, target_gender, target_age_min, target_age_max,
        target_locations, target_interests, target_audience)
     VALUES (?, ?, 'image_banner', ?, 'image', ?, ?, ?, ?, ?, '', 0, 0, '', '', 'all')`
  );
  insert.run(activeId, advertiser, "active", activeHeadline, now, 0, now, now);
  // Legacy/unscheduled campaigns use ends_at=0. The public "last 30 days"
  // predicate must fall back to when the row was ended/updated, not treat 0 as
  // an old timestamp and silently omit the disclosure.
  insert.run(endedId, `${advertiser}-ENDED`, "ended", endedHeadline, now - 60 * 24 * 60 * 60 * 1000, 0, now - 60 * 24 * 60 * 60 * 1000, now);
});

try {
  const emptyMarkup = renderToStaticMarkup(
    React.createElement(AdLibraryClient, { initialAds: [], dataAvailable: true })
  );
  await check("an empty library explains why there are no cards instead of rendering a loading shell", () => {
    assert.match(emptyMarkup, /No active or recently ended campaigns right now/);
    assert.match(emptyMarkup, /Every eligible campaign is listed here/);
    assert.doesNotMatch(emptyMarkup, /Loading…/);
  });

  const unavailableMarkup = renderToStaticMarkup(
    React.createElement(AdLibraryClient, { initialAds: [], dataAvailable: false })
  );
  await check("database failure has a distinct, substantive unavailable state", () => {
    assert.match(unavailableMarkup, /Campaign data is temporarily unavailable/);
    assert.match(unavailableMarkup, /active campaigns and campaigns that ended in the last 30 days/);
  });

  const pageResponse = await fetch(`${BASE}/ads/library`);
  const pageHtml = await pageResponse.text();
  await check("the real page returns campaign disclosures in initial server-rendered HTML", () => {
    assert.equal(pageResponse.status, 200);
    assert.match(pageHtml, /Ad Transparency Library/);
    assert.ok(pageHtml.includes(advertiser), "active advertiser was not server-rendered");
    assert.ok(pageHtml.includes(activeHeadline), "active campaign headline was not server-rendered");
    assert.doesNotMatch(pageHtml, /Loading…/);
    assert.match(pageHtml, /name="robots" content="index, follow"/i);
  });

  const apiResponse = await fetch(`${BASE}/api/public/ad-library?q=${encodeURIComponent(endedHeadline)}`);
  const apiBody = await apiResponse.json();
  await check("the shared public eligibility rule includes a recent ended campaign with ends_at=0", () => {
    assert.equal(apiResponse.status, 200);
    const found = apiBody.ads.find((ad) => ad.id === endedId);
    assert.ok(found, JSON.stringify(apiBody.ads));
    assert.equal(found.status, "ended");
    assert.equal(found.headline, endedHeadline);
  });

  const sitemapResponse = await fetch(`${BASE}/sitemap.xml`);
  const sitemap = await sitemapResponse.text();
  await check("the sitemap lists the library while an eligible campaign exists", () => {
    assert.equal(sitemapResponse.status, 200);
    assert.match(sitemap, /https:\/\/elsku\.com\/ads\/library/);
  });

  const pageSrc = readFileSync(new URL("../src/app/ads/library/page.tsx", import.meta.url), "utf8");
  const librarySrc = readFileSync(new URL("../src/lib/public-ad-library.ts", import.meta.url), "utf8");
  const sitemapSrc = readFileSync(new URL("../src/app/sitemap.ts", import.meta.url), "utf8");
  await check("empty and failed data are noindexed and the sitemap shares the eligible-campaign gate", () => {
    assert.match(pageSrc, /index: false/);
    assert.match(pageSrc, /snapshot\.ads\.length > 0/);
    assert.match(librarySrc, /NULLIF\([^,]+ends_at[^,]+, 0\)/);
    assert.match(sitemapSrc, /hasPublicAdLibraryAds/);
  });
} finally {
  withDb((db) => {
    db.prepare("DELETE FROM ad_campaigns WHERE id IN (?, ?)").run(activeId, endedId);
  });
}

const remainingResponse = await fetch(`${BASE}/api/public/ad-library`);
const remainingBody = await remainingResponse.json();
const finalPageResponse = await fetch(`${BASE}/ads/library`);
const finalPageHtml = await finalPageResponse.text();
const finalSitemapResponse = await fetch(`${BASE}/sitemap.xml`);
const finalSitemap = await finalSitemapResponse.text();
await check("an empty library is substantive, noindexed, and omitted from the sitemap", () => {
  assert.equal(remainingResponse.status, 200);
  assert.equal(finalPageResponse.status, 200);
  assert.equal(finalSitemapResponse.status, 200);
  if (remainingBody.ads.length === 0) {
    assert.match(finalPageHtml, /No active or recently ended campaigns right now/);
    assert.match(finalPageHtml, /name="robots" content="noindex, follow"/i);
    assert.doesNotMatch(finalSitemap, /https:\/\/elsku\.com\/ads\/library/);
  } else {
    assert.match(finalPageHtml, /name="robots" content="index, follow"/i);
    assert.match(finalSitemap, /https:\/\/elsku\.com\/ads\/library/);
  }
});

console.log(`\n  ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
console.log("AD LIBRARY SSR CONTRACT VERIFIED");
