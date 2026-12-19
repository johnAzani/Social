import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { rateLimit } from "@/lib/rate-limit";
import { logError } from "@/lib/error-log";
import { runReengagement, MAX_PER_RUN, INACTIVE_MS, COOLDOWN_MS } from "@/lib/reengage";
import { BUILD_ID } from "@/generated/build-id";

/**
 * The door the re-engagement job walks through, and the only one.
 *
 * Keyed exactly like the courier's diagnostics doors: the hash lives here, the
 * cleartext only in the workflow. There is no admin session to forge and no
 * public surface — a growth job that can be triggered by anybody is a spam
 * cannon, and one that can only be triggered by a scheduled run with the key is
 * a job.
 *
 * `?dry=1` computes the whole report and writes nothing, which is how a first
 * look in production answers "who would this have interrupted, and about what?"
 * before anybody is interrupted.
 */
const READ_KEY_HASH = "7e094c3abbf8b68aea027ccaffd37908ad903939fc976b5a1bb506d6f79e0f6c";

export async function POST(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || "";
  if (!key || createHash("sha256").update(key).digest("hex") !== READ_KEY_HASH) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // A runaway retry loop or a leaked key must not become a mass-send. This is
  // the outer fuse only: the real protections are the per-person cooldown and
  // MAX_PER_RUN inside the query, so a repeated run finds fewer people each time
  // and eventually none. Thirty an hour is far more than a daily job needs and
  // leaves room for a suite to run twice against one server without tripping a
  // limit that was never about it.
  const limit = await rateLimit("reengage:door", 30, 3_600_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many runs this hour", retry_after: limit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const dry = url.searchParams.get("dry") === "1";
  const requested = Number(url.searchParams.get("limit") || MAX_PER_RUN);
  try {
    const report = await runReengagement({
      dry,
      limit: Number.isFinite(requested) && requested > 0 ? Math.min(Math.round(requested), MAX_PER_RUN) : MAX_PER_RUN,
    });
    return NextResponse.json({ ok: true, build: BUILD_ID, report, limits: { inactiveMs: INACTIVE_MS, cooldownMs: COOLDOWN_MS, maxPerRun: MAX_PER_RUN } });
  } catch (err) {
    // A growth job that dies silently looks identical to a week in which nobody
    // was away. Say so, in the ledger the courier reads.
    await logError({
      source: "request",
      message: err instanceof Error ? err.message : String(err),
      detail: "re-engagement run failed",
      method: "POST",
      path: "/api/tasks/reengage",
    });
    return NextResponse.json({ error: "The re-engagement run failed" }, { status: 500 });
  }
}
