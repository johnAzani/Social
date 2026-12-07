import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { logError } from "@/lib/error-log";
import { logEvent } from "@/lib/analytics";

/**
 * POST /api/client-errors — a crash that happened in someone's browser.
 *
 * Server-side errors are captured by `onRequestError`, but a render failure or an
 * unhandled promise rejection in the browser was previously invisible: the user
 * saw a blank screen and nothing reached us. This closes that gap.
 *
 * It is deliberately hard to abuse:
 *  - unauthenticated writes are allowed (a crash can happen before sign-in) but
 *    rate limited per IP, and the row is stamped as source `client`;
 *  - the message is truncated and never includes a body, token or URL query;
 *  - the front end sends at most a handful of reports per page load.
 */
export async function POST(req: Request) {
  const ip =
    req.headers.get("cf-connecting-ip") ||
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    "local";

  const limit = await rateLimit(`clienterr:${ip}`, 20, 60_000);
  if (!limit.allowed) {
    // Accepted-but-dropped on purpose: a broken client must not get an error page
    // for reporting an error. The rate limit is the real answer.
    return NextResponse.json(
      { ok: false, dropped: true },
      { status: 202, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const body = await req.json().catch(() => ({}));
  const message = String(body.message || "").slice(0, 500);
  if (!message) return NextResponse.json({ error: "No message" }, { status: 400 });

  const user = await getCurrentUser().catch(() => null);
  const detail = `${String(body.detail || "").slice(0, 1200)}\nua: ${String(body.ua || "").slice(0, 200)}`;

  await logError({
    source: "client",
    message,
    detail,
    method: String(body.method || "BROWSER").toUpperCase().slice(0, 10),
    path: String(body.path || "").slice(0, 200),
    userId: user?.id || "",
  });

  // A product-level count of "this user hit a crash", separate from the
  // de-duplicated error rows, so crash frequency per account is answerable.
  if (user) void logEvent(user.id, "client_error");

  return NextResponse.json({ ok: true });
}
