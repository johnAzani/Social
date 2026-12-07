import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * GET /api/admin/funnel — where new accounts stop.
 *
 * The funnel is derived from `analytics_events`, so it only counts people who
 * actually performed the action (a post row, a follow row, a settled purchase).
 * A user is counted once per step, on their first occurrence.
 *
 * `cohort_days` (default 30) limits to accounts created in that window, which is
 * what makes "how are *new* users doing" answerable rather than an all-time
 * average that barely moves.
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });

  const days = Math.min(365, Math.max(1, Number(new URL(req.url).searchParams.get("cohort_days") || 30)));
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  const db = await getDb();

  // Everyone who signed up in the window is the denominator.
  const signups = Number(
    (await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users WHERE created_at > ?", since))?.c || 0
  );

  const steps: Array<{ key: string; label: string }> = [
    { key: "signup", label: "Signed up" },
    { key: "first_post", label: "Posted once" },
    { key: "first_follow", label: "Followed someone" },
    { key: "first_message", label: "Sent a message" },
    { key: "first_purchase", label: "Bought something" },
  ];

  // One row per (step, user) — first occurrence only, and only for accounts
  // created inside the cohort window.
  const counts: Record<string, number> = { signup: signups };
  counts.first_post = Number(
    (
      await db.get<{ c: number }>(
        `SELECT COUNT(DISTINCT e.user_id) as c FROM analytics_events e
         JOIN users u ON u.id = e.user_id
         WHERE e.event = 'post_created' AND e.created_at > ? AND u.created_at > ?`,
        since,
        since
      )
    )?.c || 0
  );
  counts.first_follow = Number(
    (
      await db.get<{ c: number }>(
        `SELECT COUNT(DISTINCT e.user_id) as c FROM analytics_events e
         JOIN users u ON u.id = e.user_id
         WHERE e.event = 'follow_created' AND e.created_at > ? AND u.created_at > ?`,
        since,
        since
      )
    )?.c || 0
  );
  counts.first_message = Number(
    (
      await db.get<{ c: number }>(
        `SELECT COUNT(DISTINCT e.user_id) as c FROM analytics_events e
         JOIN users u ON u.id = e.user_id
         WHERE e.event = 'message_sent' AND e.created_at > ? AND u.created_at > ?`,
        since,
        since
      )
    )?.c || 0
  );
  counts.first_purchase = Number(
    (
      await db.get<{ c: number }>(
        `SELECT COUNT(DISTINCT e.user_id) as c FROM analytics_events e
         JOIN users u ON u.id = e.user_id
         WHERE e.event = 'purchase_completed' AND e.created_at > ? AND u.created_at > ?`,
        since,
        since
      )
    )?.c || 0
  );

  const total = Math.max(1, signups);
  const funnel = steps.map((s, i) => {
    const count = counts[s.key] || 0;
    const prev = i === 0 ? count : counts[steps[i - 1].key] || 0;
    return {
      step: s.key,
      label: s.label,
      count,
      pct_of_signups: Math.round((count / total) * 1000) / 10,
      // Drop-off against the previous step is the number worth acting on.
      pct_of_previous: prev === 0 ? 0 : Math.round((count / prev) * 1000) / 10,
    };
  });

  return NextResponse.json({ cohort_days: days, signups, funnel });
}
