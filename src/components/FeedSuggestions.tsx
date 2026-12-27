"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BadgeCheck,
  Check,
  ChevronRight,
  CircleDot,
  Globe2,
  Loader2,
  Sparkles,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { cacheGet, cacheSet } from "@/lib/offlineCache";
import { fetchWithTimeout } from "@/lib/net";
import type { Community } from "./types";

type SuggestedPerson = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  is_verified: boolean;
  reason: string;
};

type SuggestedCircle = Community & {
  cover_url?: string;
  pending_request?: string;
  pending_invite?: string;
};

type Props = {
  section: "people" | "circles";
  viewerId: string;
  cardBg: string;
  subtleText: string;
  onOpenProfile: (username: string) => void;
  onOpenPeople: () => void;
  onOpenCircleProfile: (circleId: string) => void;
  onOpenCircleFeed: (circle: Community) => void;
  onOpenCircles: () => void;
  onToast: (message: string) => void;
};

const SUGGESTION_LIMIT = 6;
const SUGGESTION_CACHE_TTL_MS = 60_000;

type FeedSuggestionPayload = {
  people: SuggestedPerson[] | null;
  circles: SuggestedCircle[] | null;
};

type FeedSuggestionFlight = {
  promise: Promise<FeedSuggestionPayload>;
  payload: FeedSuggestionPayload | null;
  expiresAt: number;
};

const feedSuggestionFlights = new Map<string, FeedSuggestionFlight>();

export function getPreloadedFeedSuggestions(viewerId: string): FeedSuggestionPayload | null {
  const flight = feedSuggestionFlights.get(viewerId);
  if (!flight) return null;
  if (flight.payload && flight.expiresAt <= Date.now()) {
    feedSuggestionFlights.delete(viewerId);
    return null;
  }
  return flight.payload;
}

/** Start discovery in parallel with the feed request; the rail joins this flight. */
export function preloadFeedSuggestions(viewerId: string): Promise<FeedSuggestionPayload> {
  const existing = feedSuggestionFlights.get(viewerId);
  if (existing && (!existing.payload || existing.expiresAt > Date.now())) return existing.promise;

  const fetchPeople = async (): Promise<SuggestedPerson[] | null> => {
    try {
      const response = await fetchWithTimeout("/api/discover", {
        credentials: "same-origin",
        cache: "no-store",
      }, 12_000);
      if (!response.ok) return null;
      const payload = await response.json() as { people?: unknown };
      return Array.isArray(payload.people) ? payload.people.slice(0, SUGGESTION_LIMIT) as SuggestedPerson[] : [];
    } catch {
      return null;
    }
  };
  const fetchCircles = async (): Promise<SuggestedCircle[] | null> => {
    try {
      const response = await fetchWithTimeout("/api/communities?scope=suggested", {
        credentials: "same-origin",
        cache: "no-store",
      }, 12_000);
      if (!response.ok) return null;
      const payload = await response.json() as { communities?: unknown };
      return Array.isArray(payload.communities) ? payload.communities.slice(0, SUGGESTION_LIMIT) as SuggestedCircle[] : null;
    } catch {
      return null;
    }
  };

  let flight: FeedSuggestionFlight;
  const promise = Promise.all([fetchPeople(), fetchCircles()]).then(([people, circles]) => {
    const payload = { people, circles };
    flight.payload = payload;
    flight.expiresAt = Date.now() + (people || circles ? SUGGESTION_CACHE_TTL_MS : 10_000);
    return payload;
  });
  flight = { promise, payload: null, expiresAt: Number.POSITIVE_INFINITY };
  feedSuggestionFlights.set(viewerId, flight);
  return promise;
}

function cachedIdList(key: string): string[] {
  const value = cacheGet<unknown>(key, []);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

/** Build a stable, locale-friendly monogram without splitting a surrogate pair. */
function initials(name: string): string {
  return String(name || "E")
    .normalize("NFC")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0] || "")
    .join("")
    .toLocaleUpperCase();
}

function compactCount(value: number): string {
  const count = Math.max(0, Number(value) || 0);
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(count);
}

function HorizontalRail({
  ariaLabel,
  itemCount,
  children,
}: {
  ariaLabel: string;
  itemCount: number;
  children: React.ReactNode;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const [scrollState, setScrollState] = useState({ overflow: false, progress: 0, rtl: false });

  useEffect(() => {
    const node = railRef.current;
    if (!node) return;

    const measure = () => {
      const maxScroll = node.scrollWidth - node.clientWidth;
      const overflow = maxScroll > 8;
      const direction = window.getComputedStyle(node).direction;
      const rtl = direction === "rtl";
      const firstCard = node.firstElementChild?.getBoundingClientRect();
      const railBox = node.getBoundingClientRect();
      const styles = window.getComputedStyle(node);
      const paddingStart = Number.parseFloat(rtl ? styles.paddingRight : styles.paddingLeft) || 0;
      const borderStart = Number.parseFloat(rtl ? styles.borderRightWidth : styles.borderLeftWidth) || 0;
      const inlineStart = rtl
        ? (firstCard?.right ?? railBox.right) - (railBox.right - borderStart - paddingStart)
        : (railBox.left + borderStart + paddingStart) - (firstCard?.left ?? railBox.left);
      const progress = overflow ? Math.round(Math.min(1, Math.max(0, inlineStart / maxScroll)) * 1000) / 1000 : 0;
      setScrollState((current) =>
        current.overflow === overflow && current.progress === progress && current.rtl === rtl
          ? current
          : { overflow, progress, rtl }
      );
    };

    measure();
    node.addEventListener("scroll", measure, { passive: true });
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(node);
      Array.from(node.children).forEach((child) => observer?.observe(child));
    }
    return () => {
      node.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [itemCount]);

  return (
    <>
      {/* Keep the carousel horizontal-only so it cannot compete with the page's vertical scroll on mobile. */}
      <div
        ref={railRef}
        role="region"
        aria-roledescription="carousel"
        aria-label={ariaLabel}
        tabIndex={0}
        className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto overflow-y-hidden overscroll-x-contain motion-safe:scroll-smooth px-4 pb-3 pt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 sm:px-5"
      >
        {children}
      </div>
      {scrollState.overflow ? (
        <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-0.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400 dark:text-zinc-500">
            Scroll to explore
          </span>
          <span aria-hidden="true" className={`flex h-1 w-16 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800 ${scrollState.rtl ? "justify-end" : ""}`}>
            <span
              className="block h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-[width] duration-150"
              style={{ width: `${Math.max(12, scrollState.progress * 100)}%` }}
            />
          </span>
        </div>
      ) : null}
    </>
  );
}

function SuggestionRailSkeleton({
  label,
  kind,
  cardClass,
}: {
  label: string;
  kind: "person" | "circle";
  cardClass: string;
}) {
  const isCircle = kind === "circle";
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="mt-2">
      <span className="sr-only">Loading {label} suggestions…</span>
      <div aria-hidden="true" className="no-scrollbar flex snap-x gap-3 overflow-hidden px-4 pb-3 pt-3 sm:px-5">
        {Array.from({ length: 2 }, (_, index) => (
          <article key={index} className={`${cardClass} animate-pulse`}>
            <div className={`${isCircle ? "aspect-[16/10]" : "aspect-[4/3]"} bg-gradient-to-br ${isCircle ? "from-teal-100 via-cyan-50 to-emerald-100 dark:from-teal-950 dark:via-cyan-950 dark:to-emerald-950" : "from-fuchsia-100 via-orange-50 to-amber-100 dark:from-fuchsia-950 dark:via-orange-950 dark:to-amber-900"}`} />
            {isCircle ? (
              <div className="space-y-3 p-3.5 sm:p-4">
                <div className="space-y-1.5">
                  <div className="h-3 w-20 rounded-full bg-zinc-200 dark:bg-zinc-800" />
                  <div className="h-5 w-3/5 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
                  <div className="h-3 w-28 rounded-full bg-zinc-100 dark:bg-zinc-900" />
                </div>
                <div className="h-8 rounded-xl bg-zinc-100 dark:bg-zinc-900" />
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                  <div className="h-11 rounded-xl bg-teal-500/10" />
                  <div className="h-11 w-20 rounded-xl bg-zinc-100 dark:bg-zinc-900" />
                </div>
              </div>
            ) : (
              <div className="space-y-3 p-3.5 sm:p-4">
                <div className="h-10 rounded-xl bg-emerald-500/[0.08]" />
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                  <div className="h-11 rounded-xl bg-emerald-500/10" />
                  <div className="h-11 w-20 rounded-xl bg-zinc-100 dark:bg-zinc-900" />
                </div>
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

function FeedSuggestions({
  section,
  viewerId,
  cardBg,
  subtleText,
  onOpenProfile,
  onOpenPeople,
  onOpenCircleProfile,
  onOpenCircleFeed,
  onOpenCircles,
  onToast,
}: Props) {
  const initialSuggestions = getPreloadedFeedSuggestions(viewerId);
  const [people, setPeople] = useState<SuggestedPerson[]>(() => initialSuggestions?.people || []);
  const [circles, setCircles] = useState<SuggestedCircle[]>(() => initialSuggestions?.circles || []);
  const [suggestionsLoaded, setSuggestionsLoaded] = useState(Boolean(initialSuggestions));
  const [circleLoadState, setCircleLoadState] = useState<"loading" | "ready" | "error">(() =>
    initialSuggestions ? initialSuggestions.circles ? "ready" : "error" : "loading"
  );
  const [dismissedPeople, setDismissedPeople] = useState<string[]>([]);
  const [dismissedCircles, setDismissedCircles] = useState<string[]>([]);
  const [followState, setFollowState] = useState<Record<string, "pending" | "following" | "requested">>({});
  const [joinPendingId, setJoinPendingId] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const dismissedPeopleKey = `feed_suggestions_people_hidden_v1_${viewerId}`;
  const dismissedCirclesKey = `feed_suggestions_circles_hidden_v1_${viewerId}`;

  useEffect(() => {
    setDismissedPeople(cachedIdList(dismissedPeopleKey));
    setDismissedCircles(cachedIdList(dismissedCirclesKey));
    setFollowState({});
    setJoinPendingId(null);

    const cached = getPreloadedFeedSuggestions(viewerId);
    if (cached) {
      setPeople(cached.people || []);
      setCircles(cached.circles || []);
      setSuggestionsLoaded(true);
      setCircleLoadState(cached.circles ? "ready" : "error");
    } else {
      setPeople([]);
      setCircles([]);
      setSuggestionsLoaded(false);
      setCircleLoadState("loading");
    }

    let active = true;
    mountedRef.current = true;
    void preloadFeedSuggestions(viewerId).then((payload) => {
      if (!active) return;
      setPeople(payload.people || []);
      setCircles(payload.circles || []);
      setSuggestionsLoaded(true);
      setCircleLoadState(payload.circles ? "ready" : "error");
    });
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [viewerId, dismissedPeopleKey, dismissedCirclesKey]);

  const visiblePeople = useMemo(
    () => people.filter((person) => !dismissedPeople.includes(person.id)),
    [people, dismissedPeople]
  );
  const visibleCircles = useMemo(
    () => circles.filter((circle) =>
      !dismissedCircles.includes(circle.id) &&
      !Boolean(circle.is_member) &&
      !circle.pending_request &&
      !circle.pending_invite &&
      Number(circle.archived_at || 0) === 0 &&
      (circle.visibility === "public" || circle.visibility === "hybrid") &&
      circle.join_policy !== "invite"
    ),
    [circles, dismissedCircles]
  );

  const dismissPerson = (person: SuggestedPerson) => {
    setDismissedPeople((current) => {
      const next = Array.from(new Set([...current, ...cachedIdList(dismissedPeopleKey), person.id]));
      cacheSet(dismissedPeopleKey, next);
      return next;
    });
  };

  const rememberHandledPerson = (personId: string) => {
    const next = Array.from(new Set([...cachedIdList(dismissedPeopleKey), personId]));
    cacheSet(dismissedPeopleKey, next);
  };

  const dismissCircle = (circle: SuggestedCircle) => {
    setDismissedCircles((current) => {
      const next = Array.from(new Set([...current, ...cachedIdList(dismissedCirclesKey), circle.id]));
      cacheSet(dismissedCirclesKey, next);
      return next;
    });
  };

  const followPerson = async (person: SuggestedPerson) => {
    if (followState[person.id]) return;
    setFollowState((current) => ({ ...current, [person.id]: "pending" }));
    try {
      const response = await fetch(`/api/users/${encodeURIComponent(person.username)}/follow`, {
        method: "POST",
        credentials: "same-origin",
      });
      const data = (await response.json().catch(() => ({}))) as { following?: boolean; requested?: boolean; error?: string };
      if (!mountedRef.current) return;
      if (!response.ok) {
        setFollowState((current) => {
          const next = { ...current };
          delete next[person.id];
          return next;
        });
        onToast(data.error || "Could not follow this person.");
        return;
      }
      if (data.requested) {
        setFollowState((current) => ({ ...current, [person.id]: "requested" }));
        rememberHandledPerson(person.id);
        onToast(`Follow request sent to @${person.username}.`);
      } else if (data.following) {
        setFollowState((current) => ({ ...current, [person.id]: "following" }));
        rememberHandledPerson(person.id);
        onToast(`You’re now following @${person.username}.`);
      } else {
        setFollowState((current) => {
          const next = { ...current };
          delete next[person.id];
          return next;
        });
        onToast("This suggestion changed. Refresh the feed and try again.");
      }
    } catch {
      if (!mountedRef.current) return;
      setFollowState((current) => {
        const next = { ...current };
        delete next[person.id];
        return next;
      });
      onToast("Connection failed — nothing changed.");
    }
  };

  const joinCircle = async (circle: SuggestedCircle) => {
    if (joinPendingId) return;
    setJoinPendingId(circle.id);
    try {
      const response = await fetch(`/api/communities/${encodeURIComponent(circle.id)}/join`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "join" }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        joined?: boolean;
        already_member?: boolean;
        requested?: boolean;
        error?: string;
      };
      if (!mountedRef.current) return;
      if (!response.ok) {
        onToast(data.error || "Could not join this Circle.");
        return;
      }
      if (data.requested) {
        dismissCircle(circle);
        onToast(`Join request sent to ${circle.name}. It will stay pending until a Circle manager reviews it.`);
        return;
      }
      if (data.joined) {
        dismissCircle(circle);
        onToast(data.already_member ? "Opening the Circle feed." : `You joined ${circle.name}.`);
        onOpenCircleFeed({
          ...circle,
          is_member: true,
          member_role: circle.member_role || "member",
          member_count: Number(circle.member_count || 0) + (data.already_member ? 0 : 1),
        });
        return;
      }
      onToast("Circle membership was not changed. Please try again.");
    } catch {
      if (mountedRef.current) onToast("Connection failed — Circle membership was not changed.");
    } finally {
      if (mountedRef.current) setJoinPendingId(null);
    }
  };

  const sectionClass = `relative isolate overflow-hidden rounded-[28px] border shadow-[0_14px_42px_-32px_rgba(16,185,129,0.55)] ${cardBg}`;
  const suggestionCardClass = "w-[min(82vw,21rem)] max-w-full shrink-0 snap-start overflow-hidden rounded-[24px] border border-zinc-200/80 bg-white shadow-sm motion-safe:transition-transform motion-safe:duration-200 md:hover:-translate-y-0.5 md:hover:shadow-lg dark:border-zinc-800 dark:bg-zinc-950";
  const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900";
  const footerButtonClass = `flex min-h-11 w-full items-center justify-center gap-1.5 border-t border-zinc-200/80 px-4 text-xs font-bold transition-colors hover:bg-emerald-500/5 hover:text-emerald-600 dark:border-zinc-800 dark:hover:text-emerald-400 ${subtleText} ${focusRing}`;

  return (
    <div data-feed-recommendations data-feed-recommendation-section={section} className="space-y-4">
      {section === "people" && (visiblePeople.length > 0 || !suggestionsLoaded) ? (
        <section data-people-suggestions aria-labelledby="feed-people-suggestions-title" className={sectionClass}>
          <div aria-hidden="true" className="pointer-events-none absolute -right-14 -top-20 h-48 w-48 rounded-full bg-emerald-400/10 blur-3xl" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-20 -left-12 h-40 w-40 rounded-full bg-teal-400/10 blur-3xl" />
          <div className="relative">
            <header className="flex items-center gap-3 px-4 pb-2 pt-4 sm:px-5">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-600/20">
                <Users className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[9px] font-extrabold uppercase tracking-[0.18em] text-emerald-600 dark:text-emerald-400">Discover people</p>
                <h2 id="feed-people-suggestions-title" className="mt-0.5 truncate text-base font-black tracking-tight sm:text-lg">People you may know</h2>
              </div>
              <span className="hidden shrink-0 rounded-full border border-zinc-200/80 bg-white/60 px-2.5 py-1 text-[10px] font-semibold text-zinc-500 dark:border-zinc-700 dark:bg-zinc-950/50 dark:text-zinc-400 sm:inline-flex">
                For your network
              </span>
            </header>
            <p className={`px-4 pb-1 text-xs leading-relaxed sm:px-5 ${subtleText}`}>
              People connected through shared follows and interests.
            </p>
            {visiblePeople.length > 0 ? (
              <HorizontalRail ariaLabel="People you may know" itemCount={visiblePeople.length}>
                {visiblePeople.map((person, index) => {
                  const action = followState[person.id];
                  const name = person.display_name || person.username;
                  const ActionIcon = action === "pending" ? Loader2 : action === "following" || action === "requested" ? Check : UserPlus;
                  const actionLabel = action === "pending" ? "Sending…" : action === "following" ? "Following" : action === "requested" ? "Requested" : "Follow";
                  return (
                    <article
                      key={person.id}
                      role="group"
                      aria-roledescription="slide"
                      aria-label={`Person ${index + 1} of ${visiblePeople.length}`}
                      data-person-suggestion-card
                      className={suggestionCardClass}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenProfile(person.username)}
                        aria-label={`View ${name}’s profile`}
                        className={`group relative block aspect-[4/3] w-full overflow-hidden bg-gradient-to-br from-fuchsia-300 via-orange-200 to-amber-200 text-left dark:from-fuchsia-950 dark:via-orange-950 dark:to-amber-900 ${focusRing}`}
                      >
                        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
                          <span className="grid h-24 w-24 place-items-center rounded-[30px] border border-white/30 bg-white/20 text-4xl font-black text-white shadow-xl backdrop-blur-sm">
                            {initials(name)}
                          </span>
                        </span>
                        {person.avatar_url ? (
                          <img
                            src={person.avatar_url}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            onError={(event) => { event.currentTarget.style.display = "none"; }}
                            className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                          />
                        ) : null}
                        <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-zinc-950/90 via-zinc-950/10 to-zinc-950/15" />
                        <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-zinc-950/35 px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-[0.13em] text-white shadow-lg backdrop-blur-md">
                          <Sparkles className="h-3 w-3 text-emerald-300" aria-hidden="true" /> Suggested
                        </span>
                        <span className="absolute bottom-3 left-4 right-4">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span dir="auto" className="truncate text-lg font-black leading-tight tracking-tight text-white drop-shadow sm:text-xl">{name}</span>
                            {person.is_verified ? <BadgeCheck className="h-4 w-4 shrink-0 text-emerald-300 drop-shadow" aria-label="Verified" /> : null}
                          </span>
                          <span dir="auto" className="mt-0.5 block truncate text-xs font-medium text-white/75">@{person.username}</span>
                        </span>
                      </button>
                      <div className="space-y-3 p-3.5 sm:p-4">
                        <div className="flex min-h-10 items-start gap-2.5">
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                          <p dir="auto" className={`line-clamp-2 min-w-0 pt-1 text-xs leading-relaxed ${subtleText}`}>
                            {person.reason || "A good connection for your network."}
                          </p>
                        </div>
                        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                          <button
                            type="button"
                            disabled={action === "pending" || action === "following" || action === "requested"}
                            onClick={() => void followPerson(person)}
                            aria-live="polite"
                            className={`flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 text-xs font-extrabold text-white shadow-sm shadow-emerald-700/15 transition hover:bg-emerald-500 disabled:cursor-default disabled:opacity-75 ${focusRing}`}
                          >
                            <ActionIcon className={`h-4 w-4 shrink-0 ${action === "pending" ? "animate-spin" : ""}`} aria-hidden="true" />
                            <span className="truncate">{actionLabel}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => dismissPerson(person)}
                            aria-label={`Remove ${name} from suggestions`}
                            title="Remove suggestion"
                            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-zinc-200 px-3 text-xs font-bold text-zinc-600 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-rose-900 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 ${focusRing}`}
                          >
                            <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Remove
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </HorizontalRail>
            ) : (
              <SuggestionRailSkeleton label="people" kind="person" cardClass={suggestionCardClass} />
            )}
            <button type="button" onClick={onOpenPeople} className={footerButtonClass}>
              See all people <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {section === "circles" ? (
        <section data-circle-suggestions aria-labelledby="feed-circle-suggestions-title" className={sectionClass}>
          <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full bg-teal-400/10 blur-3xl" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-20 -left-10 h-40 w-40 rounded-full bg-emerald-400/10 blur-3xl" />
          <div className="relative">
            <header className="flex items-center gap-3 px-4 pb-2 pt-4 sm:px-5">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-teal-500 to-cyan-600 text-white shadow-lg shadow-teal-600/20">
                <CircleDot className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[9px] font-extrabold uppercase tracking-[0.18em] text-teal-600 dark:text-teal-400">Find your community</p>
                <h2 id="feed-circle-suggestions-title" className="mt-0.5 truncate text-base font-black tracking-tight sm:text-lg">Circles to explore</h2>
              </div>
              <span className="hidden shrink-0 rounded-full border border-zinc-200/80 bg-white/60 px-2.5 py-1 text-[10px] font-semibold text-zinc-500 dark:border-zinc-700 dark:bg-zinc-950/50 dark:text-zinc-400 sm:inline-flex">
                Open to discover
              </span>
            </header>
            <p className={`px-4 pb-1 text-xs leading-relaxed sm:px-5 ${subtleText}`}>
              Explore communities where you can share interests and meet new people.
            </p>
            {circleLoadState === "loading" ? (
              <SuggestionRailSkeleton label="Circle" kind="circle" cardClass={suggestionCardClass} />
            ) : visibleCircles.length > 0 ? (
              <HorizontalRail ariaLabel="Circles to explore" itemCount={visibleCircles.length}>
                {visibleCircles.map((circle, index) => {
                  const cover = circle.cover_url || circle.avatar_url || "";
                  const joining = joinPendingId === circle.id;
                  const joinLabel = joining ? "Joining…" : circle.join_policy === "approval" ? "Request to join" : "Join Circle";
                  const memberCount = Number(circle.member_count || 0);
                  return (
                    <article
                      key={circle.id}
                      role="group"
                      aria-roledescription="slide"
                      aria-label={`Circle ${index + 1} of ${visibleCircles.length}`}
                      data-circle-suggestion-card
                      className={suggestionCardClass}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenCircleProfile(circle.id)}
                        aria-label={`View ${circle.name} Circle`}
                        className={`group relative block aspect-[16/10] w-full overflow-hidden bg-gradient-to-br from-emerald-300 via-teal-200 to-cyan-300 text-left dark:from-emerald-950 dark:via-teal-950 dark:to-cyan-900 ${focusRing}`}
                      >
                        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-emerald-800/30 dark:text-emerald-200/25">
                          <CircleDot className="h-20 w-20" />
                        </span>
                        {cover ? (
                          <img
                            src={cover}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            onError={(event) => { event.currentTarget.style.display = "none"; }}
                            className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                          />
                        ) : null}
                        <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-zinc-950/85 via-zinc-950/5 to-zinc-950/10" />
                        <span className="absolute left-3 right-3 top-3 flex items-center justify-between gap-2">
                          <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-white/20 bg-zinc-950/35 px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-[0.12em] text-white shadow-lg backdrop-blur-md">
                            <Globe2 className="h-3 w-3 shrink-0 text-teal-200" aria-hidden="true" />
                            <span className="truncate">{circle.visibility === "hybrid" ? "Hybrid Circle" : "Public Circle"}</span>
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/20 bg-zinc-950/35 px-2.5 py-1.5 text-[10px] font-bold text-white shadow-lg backdrop-blur-md">
                            <Users className="h-3 w-3 text-teal-200" aria-hidden="true" /> {compactCount(memberCount)}
                          </span>
                        </span>
                        <span className="absolute bottom-3 left-3 flex items-center gap-2">
                          <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-2xl border-2 border-white/80 bg-white/90 text-emerald-600 shadow-xl dark:border-white/50 dark:bg-zinc-900 dark:text-emerald-300">
                            {circle.avatar_url ? (
                              <img
                                src={circle.avatar_url}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                onError={(event) => { event.currentTarget.style.display = "none"; }}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span aria-hidden="true" className="text-sm font-black">{initials(circle.name)}</span>
                            )}
                          </span>
                          <span className="rounded-full border border-white/20 bg-zinc-950/35 px-2.5 py-1.5 text-[9px] font-bold text-white backdrop-blur-md">
                            {circle.join_policy === "approval" ? "Approval to join" : "Open to join"}
                          </span>
                        </span>
                      </button>
                      <div className="space-y-3 p-3.5 sm:p-4">
                        <div className="min-w-0">
                          <button type="button" onClick={() => onOpenCircleProfile(circle.id)} className={`block max-w-full truncate text-left text-base font-black tracking-tight ${focusRing}`} dir="auto">
                            {circle.name}
                          </button>
                          <p dir="auto" className={`mt-0.5 truncate text-[11px] font-semibold ${subtleText}`}>
                            {circle.category || "Community"} <span aria-hidden="true">·</span> {compactCount(memberCount)} {memberCount === 1 ? "member" : "members"}
                          </p>
                        </div>
                        <p dir="auto" className={`line-clamp-2 min-h-8 text-xs leading-relaxed ${subtleText}`}>
                          {circle.description || "A community to share with."}
                        </p>
                        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                          <button
                            type="button"
                            disabled={Boolean(joinPendingId)}
                            onClick={() => void joinCircle(circle)}
                            aria-live="polite"
                            className={`flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl bg-teal-600 px-3 text-xs font-extrabold text-white shadow-sm shadow-teal-700/15 transition hover:bg-teal-500 disabled:cursor-default disabled:opacity-75 ${focusRing}`}
                          >
                            {joining ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> : <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />}
                            <span className="truncate">{joinLabel}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => dismissCircle(circle)}
                            aria-label={`Remove ${circle.name} from suggestions`}
                            title="Remove suggestion"
                            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-zinc-200 px-3 text-xs font-bold text-zinc-600 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-rose-900 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 ${focusRing}`}
                          >
                            <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Remove
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </HorizontalRail>
            ) : (
              <div role="status" aria-live="polite" className="mx-4 mt-3 flex flex-col items-center rounded-[24px] border border-dashed border-teal-500/25 bg-teal-500/[0.04] px-6 py-7 text-center sm:mx-5">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-teal-500/10 text-teal-600 dark:text-teal-400">
                  {circleLoadState === "error" ? <Globe2 className="h-5 w-5" aria-hidden="true" /> : <CircleDot className="h-5 w-5" aria-hidden="true" />}
                </span>
                <h3 className="mt-3 text-sm font-extrabold tracking-tight">
                  {circleLoadState === "error" ? "Circle suggestions aren’t available right now" : "No new Circles to recommend just yet"}
                </h3>
                <p className={`mt-1 max-w-sm text-xs leading-relaxed ${subtleText}`}>
                  {circleLoadState === "error"
                    ? "You can still browse the Circle directory to find a community."
                    : "Joinable public and hybrid Circles will show up here when there are new ones for you."}
                </p>
              </div>
            )}
            <button type="button" onClick={onOpenCircles} className={footerButtonClass}>
              See all Circles <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default FeedSuggestions;
