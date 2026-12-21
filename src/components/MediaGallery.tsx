"use client";

import React, { useState } from "react";
import { Download, FileText, Image as ImageIcon, Lock, Music, Play, Video, X } from "lucide-react";
import {
  KIND_LABELS,
  MEDIA_KINDS,
  formatAgo,
  formatBytes,
  formatDay,
  formatDuration,
  type MediaKind,
} from "@/lib/media-format";
import { LoadFailed } from "./LoadStates";
import type { NetFailure } from "@/lib/net";

/** One row of /api/users/:username/media — the ledger entry as the person sees it. */
export type MediaItem = {
  id: string;
  url: string;
  kind: MediaKind;
  mime_type: string;
  /** Small, validated preview stored with the upload; especially useful for videos in Data Saver. */
  lqip: string;
  filename: string;
  size_bytes: number;
  duration_ms: number;
  purpose: string;
  surface: string;
  created_at: number;
  /** Chat attachments, store deliverables and voice notes recorded in a chat. */
  private: boolean;
  /** The story it belonged to has expired. */
  expired_story: boolean;
  /** Nothing on Elsku references it any more: deleted post, replaced photo. */
  detached: boolean;
};

export type MediaTotals = {
  items: number;
  bytes: number;
  by_kind: { kind: MediaKind; items: number; bytes: number }[];
};

const CARD = "bg-white border-zinc-200 dark:bg-[#111b21] dark:border-[#222e35]";

function KindIcon({ kind, className }: { kind: MediaKind; className?: string }) {
  if (kind === "image") return <ImageIcon className={className} />;
  if (kind === "video") return <Video className={className} />;
  if (kind === "audio") return <Music className={className} />;
  return <FileText className={className} />;
}

/**
 * Everything somebody has uploaded, in one grid.
 *
 * Presentational on purpose: the shell owns the fetch, the cursor and the
 * filters, and this component owns only what the person sees — the grid, the
 * chips, the honest labels on private and orphaned files, and the full-screen
 * viewer. Keeping it a component with props is also what makes it testable at
 * the layer a finger meets (tests/profile-media.mjs mounts it in a real DOM).
 */
export default function MediaGallery({
  items,
  totals,
  scope,
  restricted,
  loading,
  loadingMore,
  failed,
  nextCursor,
  filter,
  visibility,
  dataSaver,
  ownerName,
  onFilter,
  onVisibility,
  onLoadMore,
  onRetry,
}: {
  items: MediaItem[];
  totals: MediaTotals;
  /** "self" on your own profile: private surfaces are listed and badged. */
  scope: "self" | "public";
  /** Why a gallery is empty when it is not simply "nothing uploaded yet". */
  restricted: null | "private" | "blocked" | "suspended";
  loading: boolean;
  loadingMore: boolean;
  /** Why the load failed, in the shared vocabulary LoadFailed speaks. */
  failed: NetFailure | null;
  nextCursor: string | null;
  filter: "" | MediaKind;
  visibility: "" | "private";
  dataSaver: boolean;
  ownerName: string;
  onFilter: (kind: "" | MediaKind) => void;
  onVisibility: (v: "" | "private") => void;
  onLoadMore: () => void;
  onRetry: () => void;
}) {
  const [viewerItem, setViewerItem] = useState<MediaItem | null>(null);
  const privateCount = scope === "self" ? items.filter((i) => i.private).length : 0;
  // A load that failed with nothing on screen means we do not KNOW the count.
  // Printing "0 items" and a row of empty chips would state a fact the request
  // never returned — and "you have no uploads" is a different sentence from
  // "we couldn't reach Elsku", so the grid says the second one alone.
  const unknown = Boolean(failed) && items.length === 0;

  return (
    <div data-media-gallery className="space-y-3">
      {/* The count and the storage are the point of the page: "what do I have,
          and what is it costing me". Hidden inside a tile, neither answers it. */}
      <div data-media-storage className={`rounded-2xl border px-4 py-3 ${CARD}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
            {scope === "self" ? "Your uploads" : `${ownerName}'s uploads`}
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {unknown
              ? "Not loaded"
              : `${totals.items} ${totals.items === 1 ? "item" : "items"}${
                  totals.bytes > 0 ? ` · ${formatBytes(totals.bytes)}` : ""
                }${scope === "self" && privateCount > 0 ? ` · ${privateCount} only you` : ""}`}
          </p>
        </div>

        {/* Chips narrow the grid without ever changing the totals above: the
            header describes the collection, the chip describes this page. */}
        <div
          className="mt-2 flex flex-wrap gap-1.5"
          role="group"
          aria-label="Filter uploads"
          hidden={unknown}
        >
          {(["", ...MEDIA_KINDS] as Array<"" | MediaKind>).map((k) => {
            const on = filter === k;
            const count = k ? totals.by_kind.find((b) => b.kind === k)?.items || 0 : totals.items;
            if (k && count === 0) return null; // no chip for a kind you have none of
            return (
              <button
                key={k || "all"}
                type="button"
                data-media-chip={k || "all"}
                aria-pressed={on}
                onClick={() => onFilter(on ? "" : k)}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  on
                    ? "bg-emerald-600 text-white"
                    : "border border-zinc-300 text-zinc-600 hover:text-zinc-900 dark:border-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                {k ? KIND_LABELS[k] : "All"} {count}
              </button>
            );
          })}
          {scope === "self" ? (
            <button
              type="button"
              data-media-chip="private"
              aria-pressed={visibility === "private"}
              onClick={() => onVisibility(visibility === "private" ? "" : "private")}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                visibility === "private"
                  ? "bg-amber-600 text-white"
                  : "border border-amber-500/50 text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
              }`}
            >
              <Lock className="w-3 h-3" /> Only you
            </button>
          ) : null}
        </div>
      </div>

      {restricted ? (
        // Not an empty grid: an empty grid says "they have nothing", which is a
        // lie with a privacy setting behind it.
        <div
          data-media-empty
          className={`rounded-2xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400`}
        >
          {restricted === "private"
            ? "This account is private. Their photos and videos are for their accepted followers."
            : restricted === "blocked"
              ? "You can't see this account's uploads."
              : "This account is suspended, so its uploads are hidden."}
        </div>
      ) : failed && items.length === 0 ? (
        <LoadFailed variant="inline" reason={failed} onRetry={onRetry} />
      ) : loading && items.length === 0 ? (
        // Placeholders shaped like what is coming (LoadStates' "tile"), in the
        // grid it will fill, so nothing jumps when the page lands. Announced
        // once: nine pulsing squares are not nine uploads.
        <div
          role="status"
          aria-live="polite"
          aria-label="Loading uploads"
          className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 md:grid-cols-5"
        >
          {Array.from({ length: 9 }).map((_, i) => (
            <div
              key={i}
              aria-hidden="true"
              className="aspect-square animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/90"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div
          data-media-empty
          className="rounded-2xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400"
        >
          {filter || visibility
            ? `Nothing here matches that filter yet.`
            : scope === "self"
              ? "Nothing uploaded yet. Photos, videos, voice notes and files you upload on Elsku collect here — including the ones in your chats and store, which only you can see."
              : `No public uploads yet.`}
        </div>
      ) : (
        <>
          <div data-media-grid className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 md:grid-cols-5">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                data-media-tile={item.id}
                data-kind={item.kind}
                onClick={() => setViewerItem(item)}
                aria-label={`${item.surface}, ${item.kind}, ${formatBytes(item.size_bytes)}, ${formatDay(item.created_at)}`}
                className="relative aspect-square overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-[#222e35] dark:bg-[#0b141a]"
              >
                {item.kind === "image" ? (
                  // Lazy and async: a grid is the one place where eagerly
                  // fetching every full-size upload would cost a phone the
                  // whole month's data budget for a screen of thumbnails.
                  <img
                    src={item.url}
                    alt=""
                    aria-hidden="true"
                    loading="lazy"
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                ) : item.kind === "video" && !dataSaver ? (
                  <video
                    src={item.url}
                    poster={item.lqip || undefined}
                    muted
                    playsInline
                    preload="metadata"
                    aria-hidden="true"
                    tabIndex={-1}
                    className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                  />
                ) : item.kind === "video" && item.lqip ? (
                  // In Data Saver, show only the tiny stored frame: a video
                  // element would pull clip bytes just to paint this tile.
                  <img
                    data-media-video-preview
                    src={item.lqip}
                    alt=""
                    aria-hidden="true"
                    loading="lazy"
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center text-zinc-400 dark:text-zinc-500">
                    <KindIcon kind={item.kind} className="w-7 h-7" />
                  </span>
                )}

                {item.kind === "video" ? (
                  <span className="absolute inset-0 flex items-center justify-center">
                    <span className="rounded-full bg-black/55 p-2 text-white">
                      <Play className="w-4 h-4" />
                    </span>
                  </span>
                ) : null}

                {/* Corner facts, only where they change what the tile means. */}
                <span className="absolute left-1 top-1 flex gap-1">
                  {item.private ? (
                    <span
                      title="Only you can see this"
                      className="inline-flex items-center gap-0.5 rounded-full bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-amber-300"
                    >
                      <Lock className="w-2.5 h-2.5" /> You
                    </span>
                  ) : null}
                  {item.expired_story ? (
                    <span className="rounded-full bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-zinc-300">
                      Expired
                    </span>
                  ) : null}
                  {item.detached ? (
                    <span
                      title="Nothing on Elsku references this file any more — the post was deleted, the story expired, or the photo was replaced. Files like this are cleared from your storage automatically within a day."
                      className="rounded-full bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-zinc-300"
                    >
                      Not in use
                    </span>
                  ) : null}
                </span>

                {item.duration_ms > 0 || item.size_bytes > 0 ? (
                  <span className="absolute bottom-1 right-1 rounded-full bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-white">
                    {item.duration_ms > 0 ? formatDuration(item.duration_ms) : formatBytes(item.size_bytes)}
                  </span>
                ) : null}
                <span className="absolute bottom-1 left-1 rounded-full bg-black/55 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-200">
                  {formatAgo(item.created_at)}
                </span>
              </button>
            ))}
          </div>

          {failed ? <LoadFailed variant="inline" reason={failed} onRetry={onRetry} /> : null}
          {nextCursor ? (
            <button
              type="button"
              data-media-more
              onClick={onLoadMore}
              disabled={loadingMore}
              className={`w-full rounded-xl border py-2.5 text-xs font-bold disabled:opacity-60 ${CARD} text-zinc-700 dark:text-zinc-200`}
            >
              {loadingMore ? "Loading more…" : "Load more"}
            </button>
          ) : items.length > 0 ? (
            <p className="pb-1 text-center text-[11px] text-zinc-500 dark:text-zinc-400">
              That's everything — {totals.items} {totals.items === 1 ? "upload" : "uploads"}
              {totals.bytes > 0 ? `, ${formatBytes(totals.bytes)}` : ""}.
            </p>
          ) : null}
        </>
      )}

      {/* Full-screen viewer. Tap anywhere to close — that is the feature for a
          viewer — but the root contains its clicks, so a host behind it can
          never be dismissed by something tapped in here (docs/ENGINEERING.md
          rule 10). The media itself stops propagation so a tap on the photo
          does not close it mid-look. */}
      {viewerItem ? (
        <div
          data-media-viewer
          role="dialog"
          aria-modal="true"
          aria-label={`${viewerItem.surface} viewer`}
          className="fixed inset-0 z-[70] flex flex-col bg-black/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))]"
          onClick={(e) => {
            e.stopPropagation();
            setViewerItem(null);
          }}
        >
          <div className="mb-3 flex w-full items-center justify-between gap-3 text-white">
            <span className="truncate text-sm font-bold">
              {viewerItem.surface}
              <span className="ml-2 text-xs font-medium text-zinc-400">{formatDay(viewerItem.created_at)}</span>
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setViewerItem(null);
              }}
              aria-label="Close media"
              className="shrink-0 rounded-full bg-white/10 p-2 hover:bg-white/20"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 items-center justify-center">
            {viewerItem.kind === "image" ? (
              <img
                src={viewerItem.url}
                alt={viewerItem.filename || viewerItem.surface}
                onClick={(e) => e.stopPropagation()}
                className="max-h-full w-[min(92vw,30rem)] select-none rounded-2xl object-contain shadow-2xl"
              />
            ) : viewerItem.kind === "video" ? (
              <video
                src={viewerItem.url}
                controls
                autoPlay
                playsInline
                onClick={(e) => e.stopPropagation()}
                className="max-h-full w-[min(94vw,48rem)] rounded-2xl bg-black shadow-2xl"
              />
            ) : viewerItem.kind === "audio" ? (
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-[min(92vw,28rem)] rounded-2xl border border-zinc-800 bg-zinc-900 p-4"
              >
                <div className="mb-3 flex items-center gap-2 text-zinc-200">
                  <Music className="h-5 w-5 shrink-0 text-emerald-400" />
                  <span className="truncate text-sm font-semibold">{viewerItem.filename || "Voice note"}</span>
                </div>
                <audio src={viewerItem.url} controls className="w-full" />
              </div>
            ) : (
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-[min(92vw,28rem)] rounded-2xl border border-zinc-800 bg-zinc-900 p-5 text-center"
              >
                <FileText className="mx-auto mb-3 h-8 w-8 text-zinc-400" />
                <p className="truncate text-sm font-semibold text-zinc-100">{viewerItem.filename || "File"}</p>
                <p className="mt-1 text-xs text-zinc-400">
                  {formatBytes(viewerItem.size_bytes)} · {viewerItem.mime_type || "file"}
                </p>
                <a
                  href={viewerItem.url}
                  download={viewerItem.filename || undefined}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                >
                  <Download className="h-4 w-4" /> Download
                </a>
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
            <span>{formatBytes(viewerItem.size_bytes)}</span>
            {viewerItem.duration_ms > 0 ? <span>{formatDuration(viewerItem.duration_ms)}</span> : null}
            <span>{viewerItem.mime_type}</span>
            {viewerItem.private ? (
              <span className="inline-flex items-center gap-1 font-bold text-amber-400">
                <Lock className="h-3 w-3" /> Only you can see this
              </span>
            ) : null}
            {viewerItem.detached ? <span>Not attached to anything on Elsku</span> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
