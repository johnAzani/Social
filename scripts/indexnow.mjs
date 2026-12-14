#!/usr/bin/env node
/**
 * Submit URLs to IndexNow (Bing, Yandex, Naver, Seznam — one ping, all of
 * them). Free, no OAuth: the site proves ownership by hosting the key file at
 * https://elsku.com/<key>.txt (public/<key>.txt in this repo).
 *
 * Usage:
 *   node scripts/indexnow.mjs                        # homepage + download + sitemap posts
 *   node scripts/indexnow.mjs https://elsku.com/x    # explicit URLs (max 10k)
 *
 * A 200/202 response means accepted. Run it after deploying anything newsworthy;
 * Bing typically reflects submissions within hours, not weeks.
 */
const KEY = "59ab6382d6df14312be2ecdc40c98ae2";
const HOST = "https://elsku.com";
const ENDPOINT = "https://api.indexnow.org/indexnow";

async function collectUrls() {
  const args = process.argv.slice(2).filter((a) => a.startsWith("http"));
  if (args.length) return args.slice(0, 10000);
  const urls = [`${HOST}/`, `${HOST}/download`, `${HOST}/ads/library`];
  try {
    const xml = await fetch(`${HOST}/sitemap.xml`).then((r) => r.text());
    for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) urls.push(m[1]);
  } catch (e) {
    console.warn("sitemap fetch failed, submitting core URLs only:", e.message);
  }
  return [...new Set(urls)].slice(0, 10000);
}

const urls = await collectUrls();
console.log(`submitting ${urls.length} URLs to IndexNow`);
const res = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8", Host: "api.indexnow.org" },
  body: JSON.stringify({ host: "elsku.com", key: KEY, keyLocation: `${HOST}/${KEY}.txt`, urlList: urls }),
});
console.log("response:", res.status, res.statusText);
if (!res.ok && res.status !== 202) {
  console.error(await res.text().catch(() => ""));
  process.exit(1);
}
console.log("accepted — Bing/Yandex/Naver will re-crawl on their schedule (usually hours)");
