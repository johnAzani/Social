"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { BadgeCheck, ChevronRight, CircleDot, Loader2, UserPlus, Users, X } from "lucide-react";
import { cacheGet, cacheSet } from "@/lib/offlineCache";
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

function cachedIdList(key: string): string[] {
  const value = cacheGet<unknown>(key, []);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

function initials(name: string): string {
  return String(name || "E").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
}

function FeedSuggestions({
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
  const [people, setPeople] = useState<SuggestedPerson[]>([]);
  const [circles, setCircles] = useState<SuggestedCircle[]>([]);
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

    const controller = new AbortController();
    let active = true;
    mountedRef.current = true;
    const loadSuggestions = async () => {
      const [peoplePayload, circlesPayload] = await Promise.all([
        fetch("/api/discover", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        }).then(async (response) => response.ok ? await response.json() : null).catch(() => null),
        fetch("/api/communities?scope=suggested", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        }).then(async (response) => response.ok ? await response.json() : null).catch(() => null),
      ]);
      if (!active) return;
      if (peoplePayload) {
        setPeople(Array.isArray(peoplePayload.people) ? peoplePayload.people.slice(0, SUGGESTION_LIMIT) : []);
      }
      if (circlesPayload) {
        setCircles(Array.isArray(circlesPayload.communities) ? circlesPayload.communities.slice(0, SUGGESTION_LIMIT) : []);
      }
    };
    void loadSuggestions();
    return () => {
      active = false;
      mountedRef.current = false;
      controller.abort();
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

  if (visiblePeople.length === 0 && visibleCircles.length === 0) return null;

  return (
    <div data-feed-recommendations className="space-y-3">
      {visiblePeople.length > 0 ? (
        <section data-people-suggestions aria-label="People you may know" className={`overflow-hidden rounded-2xl border ${cardBg}`}>
          <div className="flex items-center gap-2 px-4 pb-2 pt-3.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-500">
              <Users className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2 className="min-w-0 flex-1 truncate text-sm font-bold">People you may know</h2>
            <button type="button" onClick={onOpenPeople} className={`min-h-9 shrink-0 rounded-lg px-2 text-xs font-semibold ${subtleText}`}>
              Find people
            </button>
          </div>
          <div className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain px-3 pb-2 pt-1">
            {visiblePeople.map((person) => {
              const action = followState[person.id];
              const name = person.display_name || person.username;
              return (
                <article key={person.id} className="w-[min(78vw,20rem)] shrink-0 snap-start overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950">
                  <button type="button" onClick={() => onOpenProfile(person.username)} aria-label={`View ${name}’s profile`} className="block w-full text-left">
                    <div className="relative h-52 overflow-hidden bg-gradient-to-br from-fuchsia-200 via-orange-100 to-amber-200 dark:from-fuchsia-950 dark:via-orange-950 dark:to-amber-900">
                      {person.avatar_url ? (
                        <img
                          src={person.avatar_url}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          onError={(event) => { event.currentTarget.style.display = "none"; }}
                          className="absolute inset-0 h-full w-full object-cover"
                        />
                      ) : (
                        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-6xl font-black text-white/80">
                          {initials(name)}
                        </span>
                      )}
                      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/35 to-transparent" />
                    </div>
                  </button>
                  <div className="px-3 pb-1 pt-2.5">
                    <button type="button" onClick={() => onOpenProfile(person.username)} className="flex max-w-full items-center gap-1 text-left text-sm font-bold">
                      <span className="truncate">{name}</span>
                      {person.is_verified ? <BadgeCheck className="h-4 w-4 shrink-0 text-emerald-500" aria-label="Verified" /> : null}
                    </button>
                    <p className={`mt-0.5 truncate text-xs ${subtleText}`}>@{person.username}</p>
                    <p className={`mt-1 min-h-4 truncate text-xs ${subtleText}`}>{person.reason || "Suggested for you"}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 px-3 pb-3 pt-2">
                    <button
                      type="button"
                      disabled={action === "pending" || action === "following" || action === "requested"}
                      onClick={() => void followPerson(person)}
                      className="flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                    >
                      {action === "pending" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <UserPlus className="h-4 w-4" aria-hidden="true" />}
                      {action === "pending" ? "Sending…" : action === "following" ? "Following" : action === "requested" ? "Requested" : "Follow"}
                    </button>
                    <button
                      type="button"
                      onClick={() => dismissPerson(person)}
                      aria-label={`Remove ${name} from suggestions`}
                      className="min-h-10 rounded-xl bg-zinc-200 px-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                    >
                      <X className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" /> Remove
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          <button type="button" onClick={onOpenPeople} className={`flex min-h-10 w-full items-center justify-center gap-1 border-t border-zinc-200 text-xs font-semibold hover:text-emerald-500 dark:border-zinc-800 ${subtleText}`}>
            See all people <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </section>
      ) : null}

      {visibleCircles.length > 0 ? (
        <section data-circle-suggestions aria-label="Circles you may like" className={`overflow-hidden rounded-2xl border ${cardBg}`}>
          <div className="flex items-center gap-2 px-4 pb-2 pt-3.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-500">
              <CircleDot className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2 className="min-w-0 flex-1 truncate text-sm font-bold">Circles to explore</h2>
            <button type="button" onClick={onOpenCircles} className={`min-h-9 shrink-0 rounded-lg px-2 text-xs font-semibold ${subtleText}`}>
              Browse
            </button>
          </div>
          <div className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain px-3 pb-2 pt-1">
            {visibleCircles.map((circle) => {
              const cover = circle.cover_url || circle.avatar_url || "";
              const joining = joinPendingId === circle.id;
              const joinLabel = joining ? "Joining…" : circle.join_policy === "approval" ? "Request to join" : "Join Circle";
              return (
                <article key={circle.id} className="w-[min(78vw,20rem)] shrink-0 snap-start overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950">
                  <button type="button" onClick={() => onOpenCircleProfile(circle.id)} aria-label={`View ${circle.name} Circle`} className="block w-full text-left">
                    <div className="relative h-40 overflow-hidden bg-gradient-to-br from-emerald-200 via-teal-100 to-cyan-200 dark:from-emerald-950 dark:via-teal-950 dark:to-cyan-900">
                      {cover ? (
                        <img
                          src={cover}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          onError={(event) => { event.currentTarget.style.display = "none"; }}
                          className="absolute inset-0 h-full w-full object-cover"
                        />
                      ) : (
                        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-emerald-700/70 dark:text-emerald-200/70">
                          <Users className="h-12 w-12" />
                        </span>
                      )}
                      <span className="absolute left-3 top-3 rounded-full bg-black/50 px-2 py-1 text-[10px] font-bold text-white backdrop-blur-sm">
                        {circle.visibility === "hybrid" ? "Hybrid Circle" : "Public Circle"}
                      </span>
                    </div>
                    <div className="px-3 pb-1 pt-2.5">
                      <h3 className="truncate text-sm font-bold">{circle.name}</h3>
                      <p className={`mt-0.5 truncate text-xs ${subtleText}`}>
                        {circle.category || "Community"} · {Number(circle.member_count || 0).toLocaleString()} {Number(circle.member_count || 0) === 1 ? "member" : "members"}
                      </p>
                      <p className={`mt-1 min-h-4 line-clamp-2 text-xs ${subtleText}`}>{circle.description || "A community to share with."}</p>
                    </div>
                  </button>
                  <div className="grid grid-cols-2 gap-2 px-3 pb-3 pt-2">
                    <button
                      type="button"
                      disabled={Boolean(joinPendingId)}
                      onClick={() => void joinCircle(circle)}
                      className="min-h-10 rounded-xl bg-emerald-600 px-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                    >
                      {joining ? <Loader2 className="mr-1 inline h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                      {joinLabel}
                    </button>
                    <button
                      type="button"
                      onClick={() => dismissCircle(circle)}
                      aria-label={`Remove ${circle.name} from suggestions`}
                      className="min-h-10 rounded-xl bg-zinc-200 px-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                    >
                      <X className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" /> Remove
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          <button type="button" onClick={onOpenCircles} className={`flex min-h-10 w-full items-center justify-center gap-1 border-t border-zinc-200 text-xs font-semibold hover:text-emerald-500 dark:border-zinc-800 ${subtleText}`}>
            See all Circles <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </section>
      ) : null}
    </div>
  );
}

export default FeedSuggestions;
