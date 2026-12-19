/**
 * Which notification categories a person wants, and the single place that decides
 * whether a given event is allowed to reach them.
 *
 * Before this file, every delivery path made its own decision:
 *
 *  - `createNotification` wrote a row and pushed, with no preference at all;
 *  - chat push in `conversations/[id]/messages` did not go through
 *    `createNotification` at all, so it pushed regardless;
 *  - `withdrawals.ts` had a private `notify()` that also bypassed everything.
 *
 * Three writers, three behaviours, one switch that could only ever control one of them.
 * A settings screen offering "turn off messages" would have been a lie, so the switch
 * reads from here and every writer asks here.
 *
 * The mapping is by *event type*, not by caller, because that is what a person thinks
 * they are turning off: "likes and replies", not "the comment route".
 */

export type NotifyCategory = "social" | "messages" | "money" | "marketing";

export const NOTIFY_CATEGORIES: NotifyCategory[] = ["social", "messages", "money", "marketing"];

/** Column per category. Kept next to the list so the two cannot drift. */
const COLUMN: Record<NotifyCategory, string> = {
  social: "notify_social",
  messages: "notify_messages",
  money: "notify_money",
  marketing: "notify_marketing",
};

/**
 * Event type → category.
 *
 * Deliberately exhaustive over the types the app actually emits (grep for
 * `createNotification({ type:`), plus the status-suffixed ad types built at runtime
 * (`ad_${status}`). An unknown type falls to `social`, which is the safe default for
 * a transactional app: silently dropping an unrecognised notice is worse than one
 * extra alert, and `notify_social` is on by default.
 */
const TYPE_CATEGORY: Record<string, NotifyCategory> = {
  like: "social",
  repost: "social",
  comment: "social",
  follow: "social",
  // A moderator flagged your post and you have a week to delete it. Social
  // rather than money: it is about your content, not your balance — but it is
  // the one social notification that asks for action, so the client renders it
  // with a shield and a deadline instead of a heart.
  post_flagged: "social",
  message: "messages",
  group_game_start: "messages",
  group_game_reminder: "messages",
  group_game_end: "messages",
  group_game_cancelled: "messages",
  system: "money",
  store_sale: "money",
  store_purchase: "money",
  store_dispute: "money",
  ad_pending_review: "money",
  ad_active: "money",
  ad_paused: "money",
  ad_ended: "money",
  ad_rejected: "money",
  marketing: "marketing",
  // The two re-engagement nudges (src/lib/reengage.ts), and the reason they sit
  // in different categories: a post from somebody they FOLLOW is content they
  // asked for, so it rides the social switch like a like or a comment. A
  // stranger's post that happens to be doing well is marketing, and marketing is
  // OFF unless the person turned it on. Letting `comeback_trending` fall through
  // to the `social` default would be the exact lie this file exists to prevent —
  // a settings switch that says off while the phone still buzzes.
  comeback_follow: "social",
  comeback_trending: "marketing",
};

export function categoryForType(type: string): NotifyCategory {
  return TYPE_CATEGORY[type] || "social";
}

export interface NotifyPrefs {
  /** Account-level pause. False = nothing is pushed at all (rows still land in-app). */
  enabled: boolean;
  social: boolean;
  messages: boolean;
  money: boolean;
  marketing: boolean;
}

/**
 * Parse the stored preferences.
 *
 * A missing column (a database that has not run the migration yet, or a row written
 * before this existed) means "on", never "off". Reading absence as silence is how a
 * notifications feature turns itself off for everybody during a deploy.
 */
export function notifyPrefsFromRow(row: Record<string, unknown> | null | undefined): NotifyPrefs {
  const flag = (v: unknown, fallback: boolean) => (v === undefined || v === null ? fallback : Number(v) === 1);
  return {
    enabled: flag(row?.notify_enabled, true),
    social: flag(row?.notify_social, true),
    messages: flag(row?.notify_messages, true),
    money: flag(row?.notify_money, true),
    marketing: flag(row?.notify_marketing, false),
  };
}

/**
 * Should this event be pushed to this person?
 *
 * In-app rows are always written — the Bell is a record of what happened, and muting a
 * category should not rewrite history. Only the *interrupt* is gated.
 */
export function pushAllowedFor(prefs: NotifyPrefs, type: string): boolean {
  if (!prefs.enabled) return false;
  return prefs[categoryForType(type)];
}

export const PREF_COLUMNS = COLUMN;
