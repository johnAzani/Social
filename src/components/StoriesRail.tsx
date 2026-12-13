/**
 * The statuses rail at the top of the home feed: the reader's own circle, then one
 * circle per other author with a live status.
 *
 * Extracted from ElskuApp so the one rule this rail has can be tested directly:
 * **the reader's own circle is a fixed landmark, and the placeholders stand in the
 * slots the incoming rings will occupy — after it, never before it.** Rendered the
 * other way round, a cold load shows four placeholder rings and *then* the "Add
 * Story" circle at position five; when the load resolves the circle jumps back to
 * the front. That jump is the whole reported bug — "the upload status was at the
 * wrong place but went back to the correct place after refreshing" — and it is
 * invisible to any test that only looks at the settled rail, because both states
 * are individually correct. Only the order during the load gives it away.
 *
 * The rail is signed-in-only and `me` arrives from an effect, so ElskuApp's server
 * render never contains it; rendering this component is the only way to see the
 * load frame at all.
 */
import React from "react";
import { BRAND_NAME } from "@/lib/brand";
import { Plus } from "lucide-react";
import { LoadFailed, Skeleton } from "./LoadStates";
import type { NetFailure } from "@/lib/net";
import type { Story, User } from "./types";

function Avatar({ name, url, size = "md" }: { name: string; url?: string; size?: "sm" | "md" | "lg" }) {
  const sz = size === "sm" ? "w-8 h-8 text-xs" : size === "lg" ? "w-16 h-16 text-xl" : "w-10 h-10 text-sm";
  if (url) {
    return <img src={url} alt={name} loading="lazy" decoding="async" className={`${sz} rounded-full object-cover shrink-0 border border-white/10`} />;
  }
  const initials = (name || BRAND_NAME).slice(0, 2).toUpperCase();
  return (
    <div
      className={`${sz} rounded-full bg-gradient-to-br from-[#00a884] via-emerald-500 to-teal-600 text-white font-bold flex items-center justify-center shrink-0`}
    >
      {initials}
    </div>
  );
}

export default function StoriesRail({
  me,
  cardBg,
  storiesLoading,
  hasStories,
  storiesFailure,
  myStories,
  storyGroups,
  onRetry,
  onMyStatusClick,
  onOpenCreate,
  onOpenGroup,
}: {
  me: User;
  cardBg: string;
  storiesLoading: boolean;
  /** Whether any status has loaded. Gates the placeholders — see below. */
  hasStories: boolean;
  storiesFailure: NetFailure | null;
  /** The reader's own live statuses; they live inside their circle, never beside it. */
  myStories: Story[];
  /** Everyone else's statuses, grouped by author, in rail order. */
  storyGroups: Story[][];
  onRetry: () => void;
  onMyStatusClick: () => void;
  onOpenCreate: () => void;
  onOpenGroup: (groupIdx: number) => void;
}) {
  return (
    <div className={`rounded-2xl border p-3 ${cardBg} space-y-2`}>
      {storiesFailure && !hasStories ? (
        <LoadFailed variant="inline" reason={storiesFailure} onRetry={onRetry} retrying={storiesLoading} />
      ) : null}
      <div className="flex items-center gap-3 overflow-x-auto no-scrollbar pb-1">
        {/* My Status: my own 24h status lives inside this circle (never as a separate
            item). First in the rail and first in the markup, in every state: it is
            the one ring whose position never depends on a network round-trip, and
            it is the reader's way in to uploading. */}
        <div className="relative shrink-0">
          <button onClick={onMyStatusClick} className="flex flex-col items-center gap-1">
            <div
              className={
                myStories.length > 0
                  ? "p-0.5 rounded-full bg-gradient-to-tr from-emerald-500 via-teal-500 to-amber-400"
                  : "p-0.5 rounded-full border-2 border-dashed border-emerald-500"
              }
            >
              <div className={`p-0.5 rounded-full ${"bg-white dark:bg-zinc-950"}`}>
                {myStories.length > 0 && me ? (
                  <Avatar name={me.display_name} url={me.avatar_url} size="md" />
                ) : (
                  <div className="w-10 h-10 rounded-full flex items-center justify-center bg-emerald-500/10 text-emerald-400">
                    <Plus className="w-5 h-5" />
                  </div>
                )}
              </div>
            </div>
            <span className="text-[11px] font-medium">
              {myStories.length > 0 ? "My Status" : "Add Story"}
            </span>
          </button>
          {myStories.length > 0 && (
            <button
              type="button"
              onClick={onOpenCreate}
              aria-label="Add to my status"
              title="Add to my status"
              className="absolute bottom-4 -right-0.5 w-5 h-5 rounded-full bg-emerald-500 text-white ring-2 ring-[#111b21] flex items-center justify-center active:scale-95 transition"
            >
              <Plus className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Statuses still arriving: rings the shape of the ones that are coming, so
            the rail keeps its height instead of collapsing. They stand where the
            real rings will land — after the reader's own circle — because a
            placeholder in front of it moves the one thing the reader reaches for
            on every visit, and puts it back with a jump when the load resolves.
            Gated on `hasStories`, not on the groups: the groups exclude the
            reader's own statuses, so somebody whose only status is their own would
            watch placeholder rings appear on every load and resolve into nothing. */}
        {storiesLoading && !hasStories ? (
          <Skeleton rows={4} shape="avatar" label="Loading statuses" />
        ) : null}

        {/* Everyone else: one circle per author, tap opens that author's statuses in order */}
        {storyGroups.map((group, groupIdx) => {
          const st = group[group.length - 1];
          return (
            <button
              key={st.author_id}
              onClick={() => onOpenGroup(groupIdx)}
              className="flex flex-col items-center gap-1 shrink-0"
            >
              <div className="p-0.5 rounded-full bg-gradient-to-tr from-emerald-500 via-teal-500 to-amber-400">
                <div className={`p-0.5 rounded-full ${"bg-white dark:bg-zinc-950"}`}>
                  <Avatar name={st.author_name} url={st.author_avatar} size="md" />
                </div>
              </div>
              <span className="text-[11px] max-w-[60px] truncate">{st.author_username}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
