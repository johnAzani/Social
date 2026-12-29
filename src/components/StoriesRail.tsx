/**
 * The statuses tray at the top of the home feed — WhatsApp-style preview
 * cards (2026-12-14 redesign, owner reference screenshot):
 *
 *   [ Add status ]  [ card ] [ card ] [ card ] …
 *
 * - The reader's own tile is a fixed landmark, first in every state: plain
 *   surface, avatar with a green "+" badge, "Add status" / "My Status" label.
 *   Its position never depends on a network round-trip (the old jump bug).
 * - Everyone else gets a vertical preview card: the latest status' photo or
 *   video-frame thumbnail as the card background (bg_color for text statuses
 *   or media without a thumbnail), the author's avatar top-centre inside a
 *   ring — emerald while any status in the group is unseen, grey once the
 *   reader has watched them all — and the author's display name over a bottom
 *   scrim.
 * - Seen/unseen is per-device (localStorage), matching how WhatsApp rings
 *   behave; the server only counts views.
 *
 * Placeholders during load are card-shaped and stand AFTER the reader's tile
 * for the same reason the old rail's did: a placeholder in front of the one
 * ring the reader reaches for on every visit makes it jump on resolve.
 *
 * And placeholders are for NOT KNOWING, not for waiting. `storiesKnown` says
 * this device already holds an answer — even an empty one — so a refresh over
 * a known-empty world paints the empty tray (own tile only) and never grey
 * boxes: the boxes promise rings this phone already knows are not coming.
 * Only a device that has never fetched shows them (§36).
 */
import React from "react";
import { BRAND_NAME } from "@/lib/brand";
import { normalizeLqip } from "@/lib/lqip";
import { Play, Plus } from "lucide-react";
import { LoadFailed } from "./LoadStates";
import type { NetFailure } from "@/lib/net";
import type { Story, User } from "./types";

const TILE = "w-[104px] h-[168px] shrink-0 rounded-2xl";

function Avatar({ name, url, size = "md" }: { name: string; url?: string; size?: "sm" | "md" | "lg" }) {
  const sz = size === "sm" ? "w-8 h-8 text-xs" : size === "lg" ? "w-14 h-14 text-lg" : "w-10 h-10 text-sm";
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
  storiesKnown,
  storiesFailure,
  myStories,
  storyGroups,
  seenMap,
  noticeCovered = false,
  onRetry,
  onMyStatusClick,
  onOpenCreate,
  onOpenGroup,
}: {
  me: User;
  cardBg: string;
  storiesLoading: boolean;
  /** Whether any status has loaded. Gates the failure note — see header. */
  hasStories: boolean;
  /**
   * Whether this device already holds an answer for the tray, empty or not
   * (a cache entry existed at first paint, or a fetch has since resolved).
   * Gates the placeholders: a known-empty tray refreshes silently, because
   * grey boxes over a settled empty answer are a promise the phone knows is
   * false. Only true ignorance gets placeholders.
   */
  storiesKnown: boolean;
  storiesFailure: NetFailure | null;
  /** The reader's own live statuses; they live inside their tile, never beside it. */
  myStories: Story[];
  /** Everyone else's statuses, grouped by author, in tray order. */
  storyGroups: Story[][];
  /** storyId → truthy for statuses this device has already watched (ring goes grey). */
  seenMap: Record<string, number>;
  /**
   * The shell's global notice is already on screen explaining the outage.
   * The rail's failure strip then keeps only its retry (quiet) instead of
   * announcing the same dropped connection a second time.
   */
  noticeCovered?: boolean;
  onRetry: () => void;
  onMyStatusClick: () => void;
  onOpenCreate: () => void;
  onOpenGroup: (groupIdx: number) => void;
}) {
  return (
    <div className="space-y-2">
      {storiesFailure && !hasStories ? (
        <LoadFailed variant="inline" quiet={noticeCovered} reason={storiesFailure} onRetry={onRetry} retrying={storiesLoading} />
      ) : null}
      <div className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-1 pt-0.5 px-0.5">
        {/* My Status tile: first in the tray and first in the markup, in every
            state — the one tile whose position never depends on the network. */}
        <div
          role="button"
          tabIndex={0}
          onClick={onMyStatusClick}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onMyStatusClick();
            }
          }}
          className={`${TILE} relative border ${cardBg} flex flex-col items-center cursor-pointer active:scale-[0.98] transition overflow-hidden`}
        >
          <div className={`mt-7 ${myStories.length > 0 ? "p-[2.5px] rounded-full bg-gradient-to-tr from-emerald-500 via-teal-500 to-amber-400" : ""}`}>
            {myStories.length > 0 ? (
              <div className="p-[2px] rounded-full bg-white dark:bg-zinc-950">
                <Avatar name={me.display_name} url={me.avatar_url} size="lg" />
              </div>
            ) : (
              <Avatar name={me.display_name} url={me.avatar_url} size="lg" />
            )}
          </div>
          <span
            role="button"
            tabIndex={0}
            aria-label="Add to my status"
            title="Add to my status"
            onClick={(e) => {
              e.stopPropagation();
              onOpenCreate();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.stopPropagation();
                e.preventDefault();
                onOpenCreate();
              }
            }}
            className="absolute top-[86px] left-[70px] w-6 h-6 rounded-full bg-emerald-500 text-white ring-[3px] ring-white dark:ring-zinc-900 flex items-center justify-center cursor-pointer active:scale-95 transition"
          >
            <Plus className="w-3.5 h-3.5" />
          </span>
          <span className="mt-auto mb-4 px-2 text-center text-[13px] font-semibold leading-tight">
            {myStories.length > 0 ? "My Status" : "Add status"}
          </span>
        </div>

        {/* Statuses still arriving: card-shaped placeholders that keep the
            tray's height, standing where the real cards will land — after
            the reader's own tile. Gated on storiesKnown, not on the groups
            and not on hasStories: somebody whose only status is their own —
            or whose whole world has none this morning, the settled answer
            once statuses expire — would otherwise watch grey boxes appear
            on every load and resolve into nothing. Known beats in-flight. */}
        {storiesLoading && !storiesKnown ? (
          <>
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className={`${TILE} animate-pulse bg-zinc-200 dark:bg-zinc-800/80`}
                {...(i === 0 ? { "aria-label": "Loading statuses" } : { "aria-hidden": true })}
              />
            ))}
          </>
        ) : null}

        {/* Everyone else: one preview card per author; tap plays that author's
            statuses in order, then carries on into the next author's. */}
        {storyGroups.map((group, groupIdx) => {
          const st = group[group.length - 1];
          const unseen = group.some((g) => !seenMap[g.id]);
          const isImage = Boolean(st.media_url) && st.media_mime?.startsWith("image/");
          const isVideo = Boolean(st.media_url) && st.media_mime?.startsWith("video/");
          const videoPreview = isVideo ? normalizeLqip(st.media_lqip) : "";
          return (
            <button
              key={st.author_id}
              onClick={() => onOpenGroup(groupIdx)}
              className={`${TILE} relative overflow-hidden border border-black/5 dark:border-white/5 active:scale-[0.98] transition`}
            >
              {isImage ? (
                <img
                  src={st.media_url}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : videoPreview ? (
                <img
                  data-story-video-preview
                  src={videoPreview}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <div
                  className="absolute inset-0"
                  style={{ backgroundColor: st.bg_color || "#00a884" }}
                />
              )}
              {isVideo ? (
                <div className="absolute inset-0 flex items-center justify-center">
                  <Play className="w-8 h-8 text-white/80 fill-white/30" />
                </div>
              ) : null}
              {/* scrim: darkens the photo so the ring and name stay legible */}
              <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/10 to-black/80" />
              <div className="absolute top-3 inset-x-0 flex justify-center">
                <div className={`p-[2.5px] rounded-full ${unseen ? "bg-emerald-400" : "bg-zinc-500/70"}`}>
                  <div className="p-[2px] rounded-full bg-[#0b141a]">
                    <Avatar name={st.author_name} url={st.author_avatar} size="lg" />
                  </div>
                </div>
              </div>
              <div className="absolute bottom-2 inset-x-1.5 text-center text-white text-[13px] font-bold leading-tight line-clamp-2 drop-shadow-md">
                {st.author_name}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
