import { NextResponse } from "next/server";
import { APK_UPDATE } from "@/lib/appConfig";

/**
 * Public, non-personal app configuration. The Android WebView APK reads this
 * to decide whether to show the "update available" dialog.
 *
 * `available` is true ONLY when the tagged APK asset for the latest version
 * is actually downloadable from GitHub Releases — checked server-side with a
 * 1-byte range request, memoized for 5 minutes. Until the build workflow
 * publishes it, the dialog stays hidden (users never get offered a stale APK).
 */

let memo: { at: number; available: boolean } | null = null;
const TTL_MS = 5 * 60 * 1000;

async function apkAssetReady(): Promise<boolean> {
  const now = Date.now();
  if (memo && now - memo.at < TTL_MS) return memo.available;

  let available = false;
  try {
    const res = await fetch(APK_UPDATE.downloadUrl, {
      method: "GET",
      headers: { Range: "bytes=0-0", "User-Agent": "kora-social-worker" },
      redirect: "follow",
    });
    available = res.status === 200 || res.status === 206;
    // Drain the tiny body so the connection can be reused / closed cleanly.
    await res.arrayBuffer().catch(() => new ArrayBuffer(0));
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
