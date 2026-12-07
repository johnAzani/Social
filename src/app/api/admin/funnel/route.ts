import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * GET /api/admin/funnel — where new accounts stop.
 *
 * The denominator is `signup_complete` events, not "rows in users": every step is
 * then measured the same way (an event the server wrote at the moment the action
 * happened), so a step can never be inflated by, say, accounts created before the
 * event existed.
 *
 * `cohort_days` (default 30) limits the window. Because events are only recorded
 * from the day the analytics table shipped, the response includes `tracking_since`
 * — a cohort that starts before that date has an artificially small denominator
 * and should be read accordingly rather than acted on.
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });

  const days = Math.min(365, Math.max(1, Number(new URL(req.url).searchParams.get("cohort_days") || 30)));
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  const db = await getDb();

  /** First time this event was ever recorded — anything before it is untracked. */
  const firstRow = await db.get<{ first: number | null }>("SELECT MIN(created_at) as first FROM analytics_events");
  const trackingSince = Number(firstRow?.first || 0);

  const steps: Array<{ key: string; event: string; label: string }> = [
    { key: "signup", event: "signup_complete", label: "Signed up" },
    { key: "first_post", event: "post_created", label: "Posted once" },
    { key: "first_follow", event: "follow_created", label: "Followed someone" },
    { key: "first_message", event: "message_sent", label: "Sent a message" },
    { key: "first_purchase", event: "purchase_completed", label: "Bought something" },
  ];

  const counts: Record<string, number> = {};
  for (const s of steps) {
    counts[s.key] = Number(
      (
        await db.get<{ c: number }>(
          "SELECT COUNT(DISTINCT user_id) as c FROM analytics_events WHERE event = ? AND created_at > ?",
          s.event,
          since
        )
      )?.c || 0
    );
  }

  // Percentages are only meaningful against a real denominator. With zero
  // recorded signups (e.g. a cohort that predates tracking) every share is
  // reported as 0 and `partial_cohort` explains why, instead of dividing by 1
  // and printing nonsense like "300% of signups".
  const total = counts.signup;
  const pct = (count: number, denom: number): number =>
    denom <= 0 ? 0 : Math.round((count / denom) * 1000) / 10;

  const funnel = steps.map((s, i) => {
    const count = counts[s.key] || 0;
    const prev = i === 0 ? count : counts[steps[i - 1].key] || 0;
    return {
      step: s.key,
      label: s.label,
      count,
      pct_of_signups: pct(count, total),
      // Drop-off against the previous step is the number worth acting on.
      pct_of_previous: i === 0 ? pct(count, total) : pct(count, prev),
    };
  });

  return NextResponse.json({
    cohort_days: days,
    signups: counts.signup,
    funnel,
    tracking_since: trackingSince,
    // True when the window starts before tracking did: the denominator is partial.
    partial_cohort: trackingSince === 0 || trackingSince > since,
  });
}
