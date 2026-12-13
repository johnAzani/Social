import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { vapidStatus } from "@/lib/webpush";
import { fcmStatus } from "@/lib/fcm";
import { getPushSelfDiagnostics } from "@/lib/pushLog";

/**
 * Self-diagnostic for push delivery. Returns what the SERVER can see for the
 * logged-in user: whether the VAPID/FCM secrets parse, how many subscriptions
 * this account has, and the most recent delivery attempts with HTTP statuses.
 * Open /api/push/status in the same browser you expect notifications from.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [vapid, fcm, diag] = await Promise.all([vapidStatus(), fcmStatus(), getPushSelfDiagnostics(user.id)]);

  const host = (endpoint: string) => {
    try {
      return new URL(endpoint).host;
    } catch {
      return "unknown";
    }
  };

  const hint =
    vapid !== "configured"
      ? "Server-side VAPID keys are not valid — no browser notification can ever be delivered. Check VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY on the Worker (VAPID_PRIVATE_KEY must be the full JSON JWK)."
      : diag.webSubs.length === 0
        ? "Server keys are fine but this browser never subscribed — grant notification permission and reload Elsku, then check this endpoint again."
        : diag.attempts.length === 0
          ? "Subscribed, but no push has been attempted for this account yet. Send yourself a chat message from a second account."
          : "Check lastAttempts: status 201 = accepted by the push service; 404/410 = stale subscription (auto-deleted, re-subscribe by reloading Elsku); 0 = server-side failure (see detail).";

  return NextResponse.json({
    ok: vapid === "configured",
    vapid, // configured | missing | invalid
    fcm, // configured | missing | invalid
    webPushSubscriptions: diag.webSubs.length,
    fcmTokens: diag.fcmTokens.length,
    subscriptions: diag.webSubs.map((s) => ({ host: host(s.endpoint), tail: s.endpoint.slice(-18) })),
    lastAttempts: diag.attempts,
    hint,
  });
}
