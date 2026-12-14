import { NextResponse } from "next/server";
import { APK_UPDATE } from "@/lib/appConfig";

/**
 * Public, non-personal app configuration. The Android WebView APK reads this
 * to decide whether to show the "update available" dialog.
 *
 * `available` is true ONLY when the tagged APK asset for the latest version
 * actually exists on GitHub Releases — checked server-side against the
 * Releases API (plain JSON: no redirect chain, no blob-CDN egress, which the
 * old 1-byte range probe against the download URL turned out to depend on),
 * memoized for 5 minutes. Until the build workflow publishes the asset, the
 * dialog stays hidden (users never get offered a stale APK).
 */

let memo: { at: number; available: boolean } | null = null;
const TTL_MS = 5 * 60 * 1000;

async function apkAssetReady(): Promise<boolean> {
  const now = Date.now();
  if (memo && now - memo.at < TTL_MS) return memo.available;

  const want = APK_UPDATE.downloadUrl.split("/").pop() || "";
  const api = `https://api.github.com/repos/johnAzani/Social/releases/tags/${APK_UPDATE.tag}`;
  let available = false;
  try {
    const res = await fetch(api, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "kora-social-worker" },
    });
    if (res.ok) {
      const rel = (await res.json()) as {
        assets?: { name: string; state: string }[];
      };
      available = !!rel.assets?.some((a) => a.name === want && a.state === "uploaded");
    }
  } catch {
    available = false;
  }

  memo = { at: now, available };
  return available;
}

export async function GET() {
  const available = await apkAssetReady();
  return NextResponse.json(
    { update: { ...APK_UPDATE, available } },
    {
      headers: {
        // Clients may cache briefly; the Worker memo already rate-limits GitHub.
        "Cache-Control": "public, max-age=120",
      },
    }
  );
}
