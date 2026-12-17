// What the author is told when a moderator flags their post.
//
// The flag itself is invisible to everyone else — the post simply leaves every
// audience surface — so this notice is the entire mechanism from the author's
// side. It has three jobs, and a notice that fails any of them turns a
// quarantine into a mystery:
//
//   1. say WHAT happened, in the moderator's own word for it ("flagged"), with
//      the reason quoted back rather than paraphrased or omitted;
//   2. say WHO can still see it — only you, on your own profile — because the
//      natural assumption when a post looks normal to you is that it looks
//      normal to everyone, and that assumption is exactly what makes a silent
//      takedown feel like a lie later;
//   3. say WHEN it becomes final, and put the delete one tap away, so the week
//      is something the author can act on rather than a countdown they discover
//      too late.
//
// It is presentational on purpose: no provider, no fetch, no router. The card
// that renders it owns the delete (and the confirmation dialogue the app's
// safety contract requires), so this component only has to be honest and legible
// — which also makes it mountable in a test without an app around it.

import React from "react";
import { ShieldAlert, Trash2 } from "lucide-react";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Must agree with FLAG_GRACE_MS in src/lib/moderation-flags.ts. */
const GRACE_MS = 7 * DAY_MS;

export function FlaggedNotice({
  flaggedAt,
  reason,
  onDelete,
  now = Date.now(),
}: {
  /** Epoch ms the moderator raised the flag. The week is counted from here. */
  flaggedAt: number;
  /** The moderator's reason, quoted verbatim. May be empty. */
  reason?: string;
  /** Fires the card's own delete flow — which asks first, as it must. */
  onDelete: () => void;
  /** Injectable so the countdown can be pinned instead of racing the clock. */
  now?: number;
}) {
  const at = Number(flaggedAt || 0);
  const deadline = at + GRACE_MS;
  const expired = at > 0 && at <= now - GRACE_MS;
  const daysLeft = Math.max(0, Math.ceil((deadline - now) / DAY_MS));
  const dateText = new Date(deadline).toLocaleDateString(undefined, { day: "numeric", month: "short" });

  return (
    <section
      data-flagged-notice
      data-flag-expired={expired ? "1" : "0"}
      aria-label="This post was flagged by a moderator"
      className="mb-3 rounded-2xl border border-rose-300/70 dark:border-rose-500/30 bg-rose-50/90 dark:bg-rose-950/30 p-3"
    >
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold text-rose-800 dark:text-rose-200">
            Flagged by a moderator{reason ? <span className="font-semibold"> · “{reason}”</span> : null}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-rose-900/80 dark:text-rose-100/70">
            {expired ? (
              <>
                Your week to delete this post is up, so it is being removed automatically. It is already hidden from
                everyone else.
              </>
            ) : (
              <>
                It is hidden from everyone else — the feed, your followers, search and anyone who visits your profile.
                Only you can still see it, here. Delete it yourself by {dateText} ({daysLeft === 1 ? "1 day" : `${daysLeft} days`})
                , or it will be removed automatically.
              </>
            )}
          </p>
          {!expired ? (
            <button
              type="button"
              data-flag-delete
              onClick={onDelete}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-rose-500 active:bg-rose-700"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Delete post
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export default FlaggedNotice;
