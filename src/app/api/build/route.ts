import { NextResponse } from "next/server";
import { BUILD_ID } from "@/generated/build-id";

// The id of the build THIS worker is serving. The module is inlined by the
// compiler into both the client chunk and the server bundle in the same build,
// so within one deploy the two always agree and across deploys they never do.
// The client compares its baked id with this endpoint to detect "I am a stale
// tab": a page opened before the deploy keeps running the old bundle (mobile
// browsers never drop the JS heap of an open tab, and bfcache restores it with
// no document load) — the only way a user can still hit a bug that was fixed
// and deployed hours ago.
//
// Never cache: a cached answer would tell every stale tab it is current
// forever. The service worker already bypasses /api/* entirely.
export async function GET() {
  return NextResponse.json(
    { id: BUILD_ID },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
