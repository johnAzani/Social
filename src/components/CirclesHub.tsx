"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  Camera,
  Check,
  CircleHelp,
  Compass,
  Globe2,
  LockKeyhole,
  Megaphone,
  MessageCircle,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import type { Community, User } from "./types";
import { useConfirm } from "./ConfirmSheet";
import ImageCropModal from "./ImageCropModal";
import SeeMoreText from "./SeeMoreText";
import { cacheGet, cacheSet } from "@/lib/offlineCache";

type Circle = Community & {
  avatar_url?: string;
  cover_url?: string;
  owner_username?: string;
  owner_name?: string;
  owner_avatar?: string;
  member_role?: string;
  pending_request?: string;
  pending_invite?: string;
  pending_request_count?: number;
  can_manage?: boolean;
  can_view_member_posts?: boolean;
  archived_at?: number;
};

type Member = {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url?: string;
  role: string;
  is_verified?: number;
};

type BannedMember = Member & { reason?: string; created_at: number };

type CircleMediaItem = {
  id: string;
  url: string;
  kind: string;
  mime_type: string;
  lqip: string;
  filename: string;
  size_bytes: number;
  duration_ms: number;
  created_at: number;
  post_id?: string | null;
};

function formatMediaDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}:${String(seconds).padStart(2, "0")}` : `${seconds}s`;
}

type CircleRequest = {
  id: string;
  user_id: string;
  username: string;
  display_name: string;
  avatar_url?: string;
  created_at: number;
};

type CircleReport = {
  id: string;
  target_type: string;
  target_id: string;
  target_preview: string;
  target_author_id?: string;
  reporter_username: string;
  reporter_name: string;
  reason: string;
  created_at: number;
};

type HiddenCircleContent = {
  target_type: "post" | "comment";
  target_id: string;
  target_preview: string;
  reason: string;
  created_at: number;
  author_username: string;
};

type CircleForm = {
  name: string;
  description: string;
  category: string;
  rules: string;
  avatar_url: string;
  // Retained in the payload for back-compat; not presented in the form —
  // a Circle's image is its profile photo only.
  cover_url: string;
  visibility: "public" | "private" | "hybrid";
  join_policy: "open" | "approval" | "invite";
};

const EMPTY_FORM: CircleForm = {
  name: "",
  description: "",
  category: "General",
  rules: "",
  avatar_url: "",
  cover_url: "",
  visibility: "public",
  join_policy: "open",
};

function initials(name: string): string {
  return String(name || "C")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase();
}

function CircleAvatar({ name, url, size = "md" }: { name: string; url?: string; size?: "sm" | "md" | "lg" }) {
  const dimensions = size === "sm" ? "h-9 w-9 text-xs" : size === "lg" ? "h-16 w-16 text-lg" : "h-12 w-12 text-sm";
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className={`${dimensions} shrink-0 rounded-full object-cover`} />
  ) : (
    <span className={`${dimensions} shrink-0 rounded-full bg-emerald-500/15 text-emerald-500 font-black inline-flex items-center justify-center`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

function policyDescription(circle: Circle): string {
  if (circle.visibility === "private") return "Private · only members can read Circle posts";
  if (circle.visibility === "hybrid") return "Hybrid · public Circle page, with public or member-only posts";
  return "Public · anyone can read Circle posts";
}

function joinDescription(policy?: string): string {
  if (policy === "invite") return "Invitation only";
  if (policy === "approval") return "Join requests need approval";
  return "Open to join";
}

export function CirclesHub({
  me,
  authReady,
  initialRequestId = "",
  initialCircleId = "",
  onInitialCircleOpened,
  onDirectoryReady,
  cardBg,
  subtleText,
  onOpenFeed,
  onCompose,
  onRequireLogin,
  onToast,
}: {
  me: User | null;
  authReady: boolean;
  initialRequestId?: string;
  initialCircleId?: string;
  onInitialCircleOpened?: () => void;
  onDirectoryReady?: () => void;
  cardBg: string;
  subtleText: string;
  onOpenFeed: (circle: Circle) => void;
  onCompose: (circle: Circle) => void;
  onRequireLogin: () => void;
  onToast: (message: string) => void;
}) {
  const confirm = useConfirm();
  const [query, setQuery] = useState("");
  const [circles, setCircles] = useState<Circle[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listFailure, setListFailure] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<Circle | null>(null);
  const [focusedRequestId, setFocusedRequestId] = useState("");
  const handledRequestDeepLink = useRef("");
  const handledInitialCircleId = useRef("");
  const [detailLoading, setDetailLoading] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [bans, setBans] = useState<BannedMember[]>([]);
  const [requests, setRequests] = useState<CircleRequest[]>([]);
  const [invites, setInvites] = useState<CircleRequest[]>([]);
  const [reports, setReports] = useState<CircleReport[]>([]);
  const [hiddenContent, setHiddenContent] = useState<HiddenCircleContent[]>([]);
  const [detailError, setDetailError] = useState("");
  const [profileSection, setProfileSection] = useState<"about" | "members" | "media" | "requests" | "moderation">("about");
  const [circleMedia, setCircleMedia] = useState<{ id: string; items: CircleMediaItem[]; nextCursor: string | null } | null>(null);
  const [circleMediaLoading, setCircleMediaLoading] = useState(false);
  const [circleMediaFailure, setCircleMediaFailure] = useState(false);
  useEffect(() => {
    setCircleMedia(null);
    setCircleMediaFailure(false);
  }, [selectedId]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<CircleForm>(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [joiningCircleId, setJoiningCircleId] = useState<string | null>(null);
  const [inviteNames, setInviteNames] = useState("");
  const [reportReason, setReportReason] = useState("");
  const [reporting, setReporting] = useState(false);
  const [circleOptionsOpen, setCircleOptionsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [online, setOnline] = useState(true);
  const circleOptionsRef = useRef<HTMLDivElement | null>(null);
  const cacheOwner = me?.id || "public";

  useEffect(() => {
    if (!circleOptionsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !circleOptionsRef.current?.contains(event.target)) {
        setCircleOptionsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCircleOptionsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [circleOptionsOpen]);
  useEffect(() => {
    const sync = () => setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  const loadCircles = useCallback(async () => {
    if (!authReady) return;
    // The directory combines existing memberships and invitations with public
    // discovery in one server-authorized list.
    const scope = "all";
    const cacheKey = `circle_directory_v3_${cacheOwner}_${scope}_${query.trim().toLowerCase() || "all"}`;
    const cached = cacheGet<Circle[] | null>(cacheKey, null);
    let directoryReady = cached !== null;
    if (cached) {
      setCircles((current) => current.length === 0 ? cached : current);
      onDirectoryReady?.();
    }
    setListLoading(!cached);
    setListFailure("");
    try {
      const params = new URLSearchParams({ scope });
      if (query.trim()) params.set("q", query.trim());
      const res = await fetch(`/api/communities?${params}`, { cache: "no-store", credentials: "same-origin" });
      const data = (await res.json().catch(() => ({}))) as { communities?: Circle[]; error?: string };
      if (!res.ok) throw new Error(data.error || "Circles could not be loaded.");
      const rows = Array.isArray(data.communities) ? data.communities : [];
      cacheSet(cacheKey, rows);
      setCircles(rows);
      directoryReady = true;
    } catch (error) {
      setListFailure(error instanceof Error ? error.message : "Circles could not be loaded.");
      if (!cached) setCircles([]);
    } finally {
      setListLoading(false);
      if (directoryReady) onDirectoryReady?.();
    }
  }, [authReady, cacheOwner, onDirectoryReady, query]);

  useEffect(() => {
    if (!authReady) return;
    const timer = window.setTimeout(() => void loadCircles(), query.trim() ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [authReady, loadCircles]);

  const loadCircle = useCallback(async (id: string) => {
    if (!authReady) return;
    const cacheKey = `circle_profile_v2_${cacheOwner}_${id}`;
    const cached = cacheGet<{ circle: Circle } | null>(cacheKey, null);
    if (cached?.circle) setDetail(cached.circle);
    setDetailLoading(!cached);
    setDetailError("");
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(id)}`, { cache: "no-store", credentials: "same-origin" });
      const data = (await res.json().catch(() => ({}))) as { circle?: Circle; error?: string };
      if (!res.ok || !data.circle) throw new Error(data.error || "Circle not found.");
      setDetail(data.circle);
      cacheSet(cacheKey, { circle: data.circle });
      if (data.circle.is_member) {
        const memberRes = await fetch(`/api/communities/${encodeURIComponent(id)}/members`, { cache: "no-store" });
        const memberData = (await memberRes.json().catch(() => ({}))) as { members?: Member[]; bans?: BannedMember[] };
        setMembers(Array.isArray(memberData.members) ? memberData.members : []);
        setBans(Array.isArray(memberData.bans) ? memberData.bans : []);
      } else {
        setMembers([]);
        setBans([]);
      }
      if (data.circle.can_manage || ["owner", "admin", "moderator"].includes(data.circle.member_role || "")) {
        const [requestRes, moderationRes] = await Promise.all([
          fetch(`/api/communities/${encodeURIComponent(id)}/requests`, { cache: "no-store" }),
          fetch(`/api/communities/${encodeURIComponent(id)}/moderation`, { cache: "no-store" }),
        ]);
        const [requestData, moderationData] = await Promise.all([
          requestRes.json().catch(() => ({})) as Promise<{ requests?: CircleRequest[]; invites?: CircleRequest[] }>,
          moderationRes.json().catch(() => ({})) as Promise<{ reports?: CircleReport[]; hidden_content?: HiddenCircleContent[] }>,
        ]);
        setRequests(Array.isArray(requestData.requests) ? requestData.requests : []);
        setInvites(Array.isArray(requestData.invites) ? requestData.invites : []);
        setReports(Array.isArray(moderationData.reports) ? moderationData.reports : []);
        setHiddenContent(Array.isArray(moderationData.hidden_content) ? moderationData.hidden_content : []);
      } else {
        setRequests([]);
        setInvites([]);
        setReports([]);
        setHiddenContent([]);
      }
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : "Circle could not be loaded.");
    } finally {
      setDetailLoading(false);
    }
  }, [authReady, cacheOwner]);

  useEffect(() => {
    if (!selectedId || !authReady) return;
    void loadCircle(selectedId);
  }, [authReady, selectedId, loadCircle]);

  useEffect(() => {
    if (!initialCircleId || !authReady || handledInitialCircleId.current === initialCircleId) return;
    handledInitialCircleId.current = initialCircleId;
    setSelectedId(initialCircleId);
    setDetail(null);
    setProfileSection("about");
    onInitialCircleOpened?.();
  }, [authReady, initialCircleId, onInitialCircleOpened]);

  useEffect(() => {
    if (!initialRequestId || !authReady || !me || handledRequestDeepLink.current === initialRequestId) return;
    handledRequestDeepLink.current = initialRequestId;
    let active = true;
    void (async () => {
      try {
        const res = await fetch(`/api/requests/circle/${encodeURIComponent(initialRequestId)}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        const data = (await res.json().catch(() => ({}))) as {
          request?: { id: string; community_id: string; status: string };
          error?: string;
        };
        if (!res.ok || !data.request) throw new Error(data.error || "This Circle request is no longer available.");
        if (!active) return;
        setProfileSection("requests");
        setFocusedRequestId(data.request.status === "pending" ? data.request.id : "");
        setDetail(null);
        setSelectedId(data.request.community_id);
        if (data.request.status !== "pending") onToast("This Circle join request was already answered.");
      } catch (error) {
        if (active) onToast(error instanceof Error ? error.message : "Could not open that Circle request.");
      }
    })();
    return () => { active = false; };
  }, [authReady, initialRequestId, me, onToast]);

  useEffect(() => {
    if (!focusedRequestId || !requests.some((request) => request.id === focusedRequestId)) return;
    const timer = window.setTimeout(() => {
      document.getElementById(`circle-request-${focusedRequestId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [focusedRequestId, requests]);

  const pendingInviteCount = circles.filter((circle) => Boolean(circle.pending_invite)).length;
  const ownedCircles = me
    ? circles.filter((circle) => circle.owner_id === me.id || circle.member_role === "owner")
    : [];
  const ownedCircleIds = new Set(ownedCircles.map((circle) => circle.id));
  const joinedCircles = circles.filter((circle) => !ownedCircleIds.has(circle.id) && Boolean(circle.is_member));
  const discoverCircles = circles.filter((circle) => !ownedCircleIds.has(circle.id) && !circle.is_member);
  const circleSections = [
    {
      id: "owned",
      title: "Circles you own",
      description: "You’re the owner and can manage these Circles.",
      circles: ownedCircles,
    },
    {
      id: "joined",
      title: "Circles you’ve joined",
      description: "Your memberships, including any admin or moderator roles.",
      circles: joinedCircles,
    },
    {
      id: "discover",
      title: "Discover Circles",
      description: "Circles you haven’t joined yet; invitations and requests are marked on each card.",
      circles: discoverCircles,
    },
  ];

  const openCircleProfile = (circle: Circle) => {
    setCircleOptionsOpen(false);
    setReportOpen(false);
    setReportReason("");
    setSelectedId(circle.id);
    setDetail(null);
    setProfileSection("about");
  };

  const openCircleFromCard = (circle: Circle) => {
    // Reading a Circle's feed never requires joining it (2027-01-01):
    // members land on the feed, and so does anyone else when the Circle is
    // open to read — public, or a hybrid's public page. That is the same
    // rule the feed API enforces; the card simply stops contradicting it.
    // Private Circles and pending invitations still open the profile, where
    // membership is asked for and answered.
    const readable = circle.visibility !== "private";
    if (!circle.archived_at && !circle.pending_invite && (circle.is_member || readable)) {
      onOpenFeed(circle);
      return;
    }
    openCircleProfile(circle);
  };

  const openCreate = () => {
    if (!me) return onRequireLogin();
    setEditing(false);
    setForm(EMPTY_FORM);
    setFormError("");
    setFormOpen(true);
  };

  const openEdit = () => {
    if (!detail) return;
    setEditing(true);
    setForm({
      name: detail.name || "",
      description: detail.description || "",
      category: detail.category || "General",
      rules: detail.rules || "",
      avatar_url: detail.avatar_url || "",
      cover_url: detail.cover_url || "",
      visibility: detail.visibility || "public",
      join_policy: detail.join_policy || "open",
    });
    setFormError("");
    setFormOpen(true);
  };

  const saveCircle = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!me) return onRequireLogin();
    if (!online) return setFormError("Creating or editing a Circle needs a connection. Your current screen is kept here until you reconnect.");
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch(editing && detail ? `/api/communities/${encodeURIComponent(detail.id)}` : "/api/communities", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(form),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok) {
        setFormError(data.error || "Could not save this Circle.");
        return;
      }
      setFormOpen(false);
      setForm(EMPTY_FORM);
      await loadCircles();
      if (!editing && data.id) setSelectedId(data.id);
      else if (detail) await loadCircle(detail.id);
      onToast(editing ? "Circle updated." : "Circle created — and you can create more whenever you need them.");
    } catch {
      setFormError("Connection failed. Nothing changed; try again when you are back online.");
    } finally {
      setSaving(false);
    }
  };

  const refreshSelected = async () => {
    if (!selectedId) return;
    await Promise.all([loadCircle(selectedId), loadCircles()]);
  };

  // The Circle's own media gallery (2027-01-02): circle media lives here,
  // inside the Circle — the personal profile gallery no longer carries it.
  const loadCircleMedia = async (circleId: string, cursor = "") => {
    if (!circleId || circleMediaLoading) return;
    setCircleMediaLoading(true);
    setCircleMediaFailure(false);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(circleId)}/media${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { credentials: "same-origin" });
      const data = (await res.json().catch(() => ({}))) as { items?: CircleMediaItem[]; next_cursor?: string | null; error?: string };
      if (!res.ok) {
        setCircleMediaFailure(true);
        return;
      }
      const incoming = data.items || [];
      setCircleMedia((current) =>
        cursor && current && current.id === circleId
          ? { id: circleId, items: [...current.items, ...incoming], nextCursor: data.next_cursor ?? null }
          : { id: circleId, items: incoming, nextCursor: data.next_cursor ?? null }
      );
    } catch {
      setCircleMediaFailure(true);
    } finally {
      setCircleMediaLoading(false);
    }
  };

  const membershipAction = async (action: "join" | "leave") => {
    if (!me) return onRequireLogin();
    if (!detail) return;
    if (!online) return onToast("Membership changes need a connection so Circle permissions stay current.");
    setSaving(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(detail.id)}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ action }),
      });
      const data = (await res.json().catch(() => ({}))) as { joined?: boolean; already_member?: boolean; requested?: boolean; request_cancelled?: boolean; error?: string };
      if (!res.ok) {
        onToast(data.error || "Could not update Circle membership.");
        return;
      }
      if (data.requested) onToast("Join request sent. A Circle moderator will review it.");
      else if (action === "join" && data.joined) {
        const joinedCircle: Circle = {
          ...detail,
          is_member: true,
          member_role: detail.member_role || "member",
          member_count: Number(detail.member_count || 0) + (data.already_member ? 0 : 1),
        };
        onToast(data.already_member ? "Opening the Circle feed." : "You joined the Circle.");
        onOpenFeed(joinedCircle);
        return;
      } else if (data.joined) onToast("You joined the Circle.");
      else if (data.request_cancelled) onToast("Join request cancelled.");
      else onToast(action === "leave" ? "You left the Circle." : "Circle membership updated.");
      await refreshSelected();
    } catch {
      onToast("Connection failed — Circle membership was not changed.");
    } finally {
      setSaving(false);
    }
  };

  // Rail quick-join (2027-01-02): a Discover card acts in place through the
  // same join route the Circle page uses — open policy joins at once,
  // approval policy files the request — and the card's own state flips from
  // the server's verdict (joined cards re-place into "Circles you've
  // joined" via the derived sections; requested cards take the Requested
  // badge). Deliberately no navigation: opening the Circle stays the card
  // tap's job, for people who want to look before they commit.
  const quickJoin = async (circle: Circle) => {
    if (!me) return onRequireLogin();
    if (!online) return onToast("Membership changes need a connection so Circle permissions stay current.");
    if (joiningCircleId === circle.id) return;
    setJoiningCircleId(circle.id);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(circle.id)}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ action: "join" }),
      });
      const data = (await res.json().catch(() => ({}))) as { joined?: boolean; already_member?: boolean; requested?: boolean; request_id?: string; error?: string };
      if (!res.ok) {
        onToast(data.error || "Could not update Circle membership.");
        return;
      }
      if (data.requested) {
        onToast("Join request sent. A Circle moderator will review it.");
        setCircles((current) => current.map((c) => (c.id === circle.id ? { ...c, pending_request: data.request_id || "pending" } : c)));
      } else if (data.joined) {
        onToast(data.already_member ? "You're already in this Circle." : "You joined the Circle.");
        setCircles((current) =>
          current.map((c) =>
            c.id === circle.id
              ? { ...c, is_member: true, member_role: c.member_role || "member", member_count: Number(c.member_count || 0) + (data.already_member ? 0 : 1) }
              : c
          )
        );
      } else {
        onToast("Circle membership updated.");
      }
    } catch {
      onToast("Connection failed — Circle membership was not changed.");
    } finally {
      setJoiningCircleId(null);
    }
  };

  const answerCircleRequest = async (requestId: string, action: "accept" | "decline") => {
    if (!online) return onToast("Answering Circle requests needs a connection.");
    setSaving(true);
    try {
      const res = await fetch(`/api/requests/circle/${encodeURIComponent(requestId)}`, {
        method: action === "accept" ? "POST" : "DELETE",
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok) return onToast(data.error || "Could not answer this Circle request.");
      if (data.ok === false) onToast("That request was already answered.");
      else onToast(action === "accept" ? "Circle request accepted." : "Request declined.");
      await refreshSelected();
    } catch {
      onToast("Connection failed — nothing was changed.");
    } finally {
      setSaving(false);
    }
  };

  const acceptInvite = async (requestId: string) => {
    if (!online) return onToast("Accepting an invitation needs a connection.");
    setSaving(true);
    try {
      const res = await fetch(`/api/requests/circle/${encodeURIComponent(requestId)}`, { method: "POST", credentials: "same-origin" });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok) return onToast(data.error || "Could not accept this invitation.");
      onToast(data.ok ? "You joined the Circle." : "That invitation was already answered.");
      await refreshSelected();
    } catch {
      onToast("Connection failed — invitation was not accepted.");
    } finally {
      setSaving(false);
    }
  };

  const sendInvites = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    if (!online) return onToast("Sending invitations needs a connection.");
    const usernames = inviteNames.split(/[\s,]+/).map((value) => value.trim().replace(/^@/, "")).filter(Boolean);
    if (usernames.length === 0) return onToast("Enter at least one username.");
    setSaving(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(detail.id)}/invites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ usernames }),
      });
      const data = (await res.json().catch(() => ({}))) as { invited?: string[]; skipped?: Array<{ username: string; reason: string }>; error?: string };
      if (!res.ok) return onToast(data.error || "Could not send Circle invitations.");
      setInviteNames("");
      onToast(data.invited?.length ? `Invited ${data.invited.join(", ")}.` : "No invitations were sent; review the username and membership status.");
      await refreshSelected();
    } catch {
      onToast("Connection failed — invitations were not sent.");
    } finally {
      setSaving(false);
    }
  };

  const updateMember = async (member: Member, action: string, role?: string, reason?: string) => {
    if (!detail || !online) return onToast("Member changes need a connection.");
    setSaving(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(detail.id)}/members`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ user_id: member.user_id, action, ...(role ? { role } : {}), ...(reason ? { reason } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return onToast(data.error || "Could not update this member.");
      onToast(action === "role" ? `@${member.username}'s Circle role updated.` : action === "ban" ? `@${member.username} removed and blocked from rejoining.` : action === "unban" ? `@${member.username} may request an invitation again.` : `@${member.username} removed from the Circle.`);
      await refreshSelected();
    } catch {
      onToast("Connection failed — member role was not changed.");
    } finally {
      setSaving(false);
    }
  };

  const transferOwnership = async (member: Member) => {
    if (!detail || !online || detail.member_role !== "owner") return;
    const ok = await confirm({
      title: `Transfer ownership of ${detail.name} to @${member.username}?`,
      body: "You will become an admin. The new owner can manage Circle settings and members.",
      confirmLabel: "Transfer ownership",
      cancelLabel: "Keep ownership",
      tone: "warn",
      icon: <Users className="h-5 w-5" />,
    });
    if (!ok) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(detail.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ transfer_owner_to: member.user_id }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return onToast(data.error || "Could not transfer Circle ownership.");
      onToast(`Circle ownership transferred to @${member.username}.`);
      await refreshSelected();
    } catch {
      onToast("Connection failed — Circle ownership was not changed.");
    } finally {
      setSaving(false);
    }
  };

  const confirmBan = async (member: Member) => {
    if (!detail || !online) return;
    const ok = await confirm({
      title: `Ban @${member.username} from ${detail.name}?`,
      body: "They will be removed from this Circle and cannot rejoin until a manager unbans them.",
      confirmLabel: "Ban from Circle",
      cancelLabel: "Cancel",
      tone: "danger",
      icon: <ShieldAlert className="h-5 w-5" />,
    });
    if (!ok) return;
    await updateMember(member, "ban");
  };

  const moderateReport = async (report: CircleReport, action: "dismiss" | "remove" | "archive_circle") => {
    if (!detail || !online) return onToast("Moderation changes need a connection.");
    setSaving(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(detail.id)}/moderation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ report_id: report.id, action }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; archived?: boolean };
      if (!res.ok) return onToast(data.error || "Could not apply this moderation action.");
      onToast(data.archived ? "Circle archived. Existing posts are preserved but no longer visible." : action === "dismiss" ? "Report dismissed." : "Content hidden from the Circle.");
      await refreshSelected();
    } catch {
      onToast("Connection failed — moderation action was not applied.");
    } finally {
      setSaving(false);
    }
  };

  const restoreHiddenContent = async (item: HiddenCircleContent) => {
    if (!detail || !online) return onToast("Restoring Circle content needs a connection.");
    setSaving(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(detail.id)}/moderation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ action: "restore", target_type: item.target_type, target_id: item.target_id }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return onToast(data.error || "Could not restore this Circle content.");
      onToast("Content restored to the Circle.");
      await refreshSelected();
    } catch {
      onToast("Connection failed — hidden content was not restored.");
    } finally {
      setSaving(false);
    }
  };

  const reportCircle = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    if (!me) return onRequireLogin();
    if (!online) return onToast("Sending a report needs a connection.");
    if (reportReason.trim().length < 3) return onToast("Add a short reason for the report.");
    setReporting(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ target_type: "community", target_id: detail.id, reason: reportReason.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return onToast(data.error || "Could not submit the Circle report.");
      setReportReason("");
      setReportOpen(false);
      onToast("Report submitted to the moderation team.");
    } catch {
      onToast("Connection failed — the report was not sent.");
    } finally {
      setReporting(false);
    }
  };

  const archiveCircle = async (action: "archive" | "restore") => {
    if (!detail || !online) return onToast("Circle lifecycle actions need a connection.");
    setSaving(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(detail.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ action }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return onToast(data.error || "Could not update the Circle.");
      onToast(action === "archive" ? "Circle archived. Posts remain safely attached and hidden." : "Circle restored.");
      await refreshSelected();
    } catch {
      onToast("Connection failed — Circle was not updated.");
    } finally {
      setSaving(false);
    }
  };

  const setVisibility = (visibility: CircleForm["visibility"]) => {
    setForm((current) => ({
      ...current,
      visibility,
      join_policy: visibility === "private"
        ? "invite"
        : visibility === "public"
          ? "open"
          : current.join_policy === "open" ? "approval" : current.join_policy,
    }));
  };

  const cardClass = `rounded-2xl border p-4 ${cardBg}`;
  const buttonClass = "min-h-11 rounded-xl px-3.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50";

  if (selectedId && detail) {
    const isManager = Boolean(detail.can_manage) || ["owner", "admin", "moderator"].includes(detail.member_role || "");
    const canEditDetails = Boolean(detail.can_manage) || ["owner", "admin"].includes(detail.member_role || "");
    const isCircleOwner = Boolean(me && detail.owner_id === me.id);
    const canReadFeed = detail.visibility !== "private" || Boolean(detail.is_member);
    const canJoin = !detail.is_member && !detail.pending_invite && detail.join_policy !== "invite";
    return (
      <div className="space-y-4" data-circles-hub>
        <button type="button" onClick={() => { setSelectedId(""); setDetail(null); }} className={`${buttonClass} border border-zinc-300 dark:border-zinc-700 inline-flex items-center gap-2`}>
          <ArrowLeft className="h-4 w-4" /> All Circles
        </button>

        {detailLoading && !detail.name ? <p role="status" className={`text-sm ${subtleText}`}>Loading Circle…</p> : null}
        {detailError ? <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-500">{detailError} <button type="button" onClick={() => void loadCircle(selectedId)} className="ml-2 underline">Retry</button></div> : null}

        <section className={`${cardClass} space-y-4`}>
          {/* Profile photo only: a Circle carries no banner image (owner's call). */}
          <div className="flex items-start gap-3">
            <CircleAvatar name={detail.name} url={detail.avatar_url} size="lg" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-black break-words">{detail.name}</h2>
                <span className="rounded-full bg-emerald-500/10 px-2 py-1 text-[10px] font-bold uppercase text-emerald-500">{detail.visibility || "public"}</span>
                {detail.archived_at ? <span className="rounded-full bg-amber-500/10 px-2 py-1 text-[10px] font-bold text-amber-500">Archived</span> : null}
              </div>
              <p className={`mt-1 text-xs ${subtleText}`}>{policyDescription(detail)}</p>
              <p className={`mt-0.5 text-[11px] ${subtleText}`}>{joinDescription(detail.join_policy)} · {detail.member_count} members · {detail.post_count} posts</p>
            </div>
            <div className="relative shrink-0" ref={circleOptionsRef}>
              <button
                type="button"
                aria-label={`Circle options for ${detail.name}`}
                aria-expanded={circleOptionsOpen}
                onClick={() => setCircleOptionsOpen((open) => !open)}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-300 text-zinc-600 hover:bg-zinc-500/10 dark:border-zinc-700 dark:text-zinc-300"
              >
                <MoreVertical className="h-5 w-5" />
              </button>
              {circleOptionsOpen && (
                <div role="group" aria-label="Circle options" className="absolute right-0 top-full z-20 mt-2 w-48 rounded-xl border border-zinc-200 bg-white p-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
                  <button
                    type="button"
                    onClick={() => {
                      setCircleOptionsOpen(false);
                      setReportReason("");
                      setReportOpen(true);
                    }}
                    className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
                  >
                    <ShieldAlert className="h-4 w-4" /> Report this Circle
                  </button>
                </div>
              )}
            </div>
          </div>
          {detail.description ? (
            <SeeMoreText key={detail.id} className="whitespace-pre-wrap break-words text-sm leading-relaxed" lines={2}>
              {detail.description}
            </SeeMoreText>
          ) : null}
          {detail.rules ? (
            <div className="rounded-xl bg-zinc-500/5 p-3">
              <h3 className="mb-1 flex items-center gap-1.5 text-xs font-bold"><CircleHelp className="h-3.5 w-3.5 text-emerald-500" /> Circle rules</h3>
              <p className={`whitespace-pre-wrap text-xs leading-relaxed ${subtleText}`}>{detail.rules}</p>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {/* The feed offer precedes the membership branches: reading never
                requires joining (2027-01-01), so anyone who may read this
                Circle is offered its feed before being asked to join it. */}
            {canReadFeed ? <button type="button" disabled={Boolean(detail.archived_at)} onClick={() => onOpenFeed(detail)} className={`${buttonClass} bg-emerald-600 text-white`}><MessageCircle className="mr-1.5 inline h-3.5 w-3.5" /> View Circle feed</button> : null}
            {detail.is_member ? (
              <>
                {isCircleOwner ? <button type="button" disabled={saving || Boolean(detail.archived_at)} onClick={() => onCompose(detail)} className={`${buttonClass} border border-emerald-500/40 text-emerald-500`}><Plus className="mr-1 inline h-3.5 w-3.5" /> Create post</button> : null}
                {detail.member_role !== "owner" ? <button type="button" disabled={saving} onClick={() => void membershipAction("leave")} className={`${buttonClass} border border-zinc-300 dark:border-zinc-700`}>Leave Circle</button> : null}
              </>
            ) : detail.pending_invite ? (
              <>
                <button type="button" disabled={saving || !online} onClick={() => void acceptInvite(detail.pending_invite!)} className={`${buttonClass} bg-emerald-600 text-white`}>Accept invitation</button>
                <button type="button" disabled={saving || !online} onClick={() => void answerCircleRequest(detail.pending_invite!, "decline")} className={`${buttonClass} border border-zinc-300 dark:border-zinc-700`}>Decline</button>
              </>
            ) : detail.pending_request ? (
              <>
                <span className="inline-flex min-h-11 items-center rounded-xl bg-amber-500/10 px-3 text-xs font-semibold text-amber-600">Request pending</span>
                <button type="button" disabled={saving || !online} onClick={() => void membershipAction("leave")} className={`${buttonClass} border border-zinc-300 dark:border-zinc-700`}>Cancel request</button>
              </>
            ) : canJoin ? (
              <button type="button" disabled={saving || !online} onClick={() => void membershipAction("join")} className={`${buttonClass} bg-emerald-600 text-white`}>
                {detail.join_policy === "approval" ? "Request to join" : "Join Circle"}
              </button>
            ) : !detail.is_member ? <span className={`inline-flex min-h-11 items-center text-xs ${subtleText}`}>Invitation required to join this Circle.</span> : null}
            {detail.is_member ? <span className={`inline-flex min-h-11 items-center text-[11px] ${subtleText}`}>Your role: <strong className="ml-1 capitalize">{detail.member_role || "member"}</strong></span> : null}
          </div>
          {!online ? <p role="status" className="text-[11px] text-amber-600">Offline copy: reading cached Circle details is available; changes wait for a connection.</p> : null}
        </section>

        {detail.is_member ? (
          <section className={`${cardClass} space-y-3`}>
            <div role="tablist" aria-label="Circle sections" className="flex flex-wrap gap-2">
              {([
                { id: "about", label: "About" },
                { id: "members", label: `Members (${members.length || detail.member_count})` },
                { id: "media", label: "Media" },
                ...(isManager ? [{ id: "requests", label: `Requests (${requests.length})` }, { id: "moderation", label: `Moderation (${reports.length})` }] : []),
              ] as Array<{ id: "about" | "members" | "media" | "requests" | "moderation"; label: string }>).map((tab) => (
                <button key={tab.id} role="tab" aria-selected={profileSection === tab.id} type="button" onClick={() => { setProfileSection(tab.id); if (tab.id === "media" && !circleMedia && !circleMediaLoading) void loadCircleMedia(selectedId); }} className={`${buttonClass} ${profileSection === tab.id ? "bg-emerald-600 text-white" : "border border-zinc-300 dark:border-zinc-700"}`}>
                  {tab.label}
                </button>
              ))}
            </div>

            {profileSection === "about" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl bg-zinc-500/5 p-3"><p className="text-[10px] font-bold uppercase text-emerald-500">Access</p><p className="mt-1 text-xs">{policyDescription(detail)}</p></div>
                <div className="rounded-xl bg-zinc-500/5 p-3"><p className="text-[10px] font-bold uppercase text-emerald-500">Joining</p><p className="mt-1 text-xs">{joinDescription(detail.join_policy)}</p></div>
                {detail.owner_username ? <div className="rounded-xl bg-zinc-500/5 p-3"><p className="text-[10px] font-bold uppercase text-emerald-500">Circle owner</p><p className="mt-1 text-xs">{detail.owner_name || detail.owner_username} · @{detail.owner_username}</p></div> : null}
              </div>
            ) : null}

            {profileSection === "members" ? (
              <>
              <div className="space-y-2">
                {members.length === 0 ? <p className={`py-3 text-xs ${subtleText}`}>Member list is not available offline yet.</p> : members.map((member) => (
                  <div key={member.user_id} className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200 p-2 dark:border-zinc-800">
                    <CircleAvatar size="sm" name={member.display_name || member.username} url={member.avatar_url} />
                    <div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{member.display_name || member.username} {Number(member.is_verified) === 1 ? <BadgeCheck className="inline h-3.5 w-3.5 text-sky-500" /> : null}</p><p className={`text-[10px] ${subtleText}`}>@{member.username} · <span className="capitalize">{member.role}</span></p></div>
                    {isManager && member.user_id !== detail.owner_id && member.user_id !== me?.id && (detail.member_role === "owner" || member.role !== "admin") ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(detail.member_role === "owner" || detail.member_role === "admin") ? (
                          <select aria-label={`Role for @${member.username}`} value={member.role} disabled={saving || !online} onChange={(event) => void updateMember(member, "role", event.target.value)} className="min-h-10 rounded-lg border border-zinc-300 bg-transparent px-2 text-[10px] dark:border-zinc-700">
                            {detail.member_role === "owner" ? <option value="admin">Admin</option> : null}
                            <option value="moderator">Moderator</option><option value="member">Member</option>
                          </select>
                        ) : null}
                        {detail.member_role === "owner" ? <button type="button" disabled={saving || !online} onClick={() => void transferOwnership(member)} className="min-h-10 rounded-lg border border-amber-500/30 px-2 text-[10px] font-semibold text-amber-600">Make owner</button> : null}
                        {(detail.member_role === "owner" || detail.member_role === "admin") ? <button type="button" disabled={saving || !online} onClick={() => void confirmBan(member)} className="min-h-10 rounded-lg border border-rose-500/30 px-2 text-[10px] font-semibold text-rose-500">Ban</button> : null}
                        <button type="button" aria-label={`Remove @${member.username}`} disabled={saving || !online} onClick={() => void updateMember(member, "remove")} className="min-h-10 rounded-lg border border-rose-500/30 px-2 text-[10px] font-semibold text-rose-500">Remove</button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
              {(detail.member_role === "owner" || detail.member_role === "admin") ? (
                <div className="space-y-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                  <h3 className="text-xs font-bold">Blocked from rejoining</h3>
                  {bans.length === 0 ? <p className={`text-xs ${subtleText}`}>No Circle bans.</p> : bans.map((banned) => (
                    <div key={banned.user_id} className="flex items-center gap-2 rounded-xl bg-rose-500/5 p-2">
                      <CircleAvatar size="sm" name={banned.display_name || banned.username} url={banned.avatar_url} />
                      <div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{banned.display_name || banned.username}</p><p className={`truncate text-[10px] ${subtleText}`}>@{banned.username}{banned.reason ? ` · ${banned.reason}` : ""}</p></div>
                      <button type="button" disabled={saving || !online} onClick={() => void updateMember(banned, "unban")} className={`${buttonClass} border border-zinc-300 dark:border-zinc-700`}>Unban</button>
                    </div>
                  ))}
                </div>
              ) : null}
              </>
            ) : null}

            {profileSection === "media" ? (
              circleMediaFailure ? (
                <div role="status" className="flex items-center justify-between gap-2 rounded-xl bg-amber-500/10 p-3 text-xs">
                  <span>Circle media could not be loaded{online ? "" : " — you appear to be offline"}.</span>
                  <button type="button" onClick={() => selectedId && void loadCircleMedia(selectedId)} className="min-h-10 rounded-lg border border-amber-500/30 px-3 font-semibold">Retry</button>
                </div>
              ) : !circleMedia ? (
                <p role="status" className={`py-4 text-center text-xs ${subtleText}`}>Loading Circle media…</p>
              ) : circleMedia.items.length === 0 ? (
                <p className={`py-4 text-center text-xs ${subtleText}`}>No media in this Circle yet — photos and videos posted here will gather here.</p>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-1.5">
                    {circleMedia.items.map((item) => (
                      <button key={item.id} type="button" aria-label="Open this Circle's feed" title="Open this Circle's feed" onClick={() => detail && onOpenFeed(detail)} className="relative aspect-square overflow-hidden rounded-lg bg-zinc-500/10 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
                        {item.kind === "video" ? (
                          <video src={item.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                        )}
                        {item.kind === "video" && item.duration_ms > 0 ? (
                          <span className="absolute bottom-1 right-1 rounded bg-black/60 px-1 py-0.5 text-[9px] font-bold text-white">{formatMediaDuration(item.duration_ms)}</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                  {circleMedia.nextCursor ? (
                    <button type="button" disabled={circleMediaLoading} onClick={() => selectedId && void loadCircleMedia(selectedId, circleMedia.nextCursor || "")} className={`${buttonClass} w-full border border-zinc-300 dark:border-zinc-700`}>
                      {circleMediaLoading ? "Loading…" : "Load more media"}
                    </button>
                  ) : null}
                </>
              )
            ) : null}

            {profileSection === "requests" && isManager ? (
              <div className="space-y-4">
                <form onSubmit={sendInvites} className="space-y-2 rounded-xl border border-emerald-500/25 p-3">
                  <label htmlFor="circle-invite-usernames" className="text-xs font-bold">Invite people</label>
                  <div className="flex gap-2"><input id="circle-invite-usernames" value={inviteNames} onChange={(event) => setInviteNames(event.target.value)} placeholder="username, @another" className="min-h-11 min-w-0 flex-1 rounded-xl border border-zinc-300 bg-transparent px-3 text-xs dark:border-zinc-700" /><button type="submit" disabled={saving || !online} className={`${buttonClass} bg-emerald-600 text-white`}><UserPlus className="mr-1 inline h-3.5 w-3.5" /> Invite</button></div>
                  <p className={`text-[10px] ${subtleText}`}>Up to 25 usernames at a time. Members choose whether to accept; no one is added without consent.</p>
                </form>
                <div>
                  <h3 className="mb-2 text-xs font-bold">Pending join requests</h3>
                  {requests.length === 0 ? <p className={`text-xs ${subtleText}`}>No requests waiting.</p> : requests.map((request) => (
                    <div
                      id={`circle-request-${request.id}`}
                      key={request.id}
                      className={`mb-2 flex flex-wrap items-center gap-2 rounded-xl p-2 transition ${request.id === focusedRequestId ? "bg-emerald-500/10 ring-2 ring-emerald-500/50" : "bg-zinc-500/5"}`}
                    >
                      <CircleAvatar size="sm" name={request.display_name || request.username} url={request.avatar_url} />
                      <div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{request.display_name || request.username}</p><p className={`text-[10px] ${subtleText}`}>@{request.username}</p></div>
                      <button type="button" disabled={saving || !online} onClick={() => void answerCircleRequest(request.id, "accept")} className={`${buttonClass} bg-emerald-600 text-white`}>Approve</button>
                      <button type="button" disabled={saving || !online} onClick={() => void answerCircleRequest(request.id, "decline")} className={`${buttonClass} border border-zinc-300 dark:border-zinc-700`}>Decline</button>
                    </div>
                  ))}
                </div>
                {invites.length > 0 ? <div><h3 className="mb-2 text-xs font-bold">Pending invitations</h3>{invites.map((invite) => <p key={invite.id} className={`py-1 text-xs ${subtleText}`}>@{invite.username} · waiting for a response</p>)}</div> : null}
              </div>
            ) : null}

            {profileSection === "moderation" && isManager ? (
              <div className="space-y-4">
                <div className="space-y-2">
                  <h3 className="text-xs font-bold">Open reports</h3>
                  {reports.length === 0 ? <p className={`py-2 text-xs ${subtleText}`}>No open reports for this Circle.</p> : reports.map((report) => (
                    <article key={report.id} className="space-y-2 rounded-xl border border-amber-500/25 p-3">
                      <div className="flex items-center justify-between gap-2"><span className="text-[10px] font-bold uppercase text-amber-600">{report.target_type} report</span><span className={`text-[10px] ${subtleText}`}>@{report.reporter_username}</span></div>
                      <p className="text-xs font-semibold">{report.target_preview || "Reported content"}</p><p className={`text-xs ${subtleText}`}>{report.reason}</p>
                      <div className="flex flex-wrap gap-2"><button type="button" disabled={saving || !online} onClick={() => void moderateReport(report, "dismiss")} className={`${buttonClass} border border-zinc-300 dark:border-zinc-700`}>Dismiss report</button>{report.target_type === "community" ? detail.member_role === "owner" ? <button type="button" disabled={saving || !online} onClick={() => void moderateReport(report, "archive_circle")} className={`${buttonClass} border border-rose-500/30 text-rose-500`}>Archive Circle</button> : null : <button type="button" disabled={saving || !online} onClick={() => void moderateReport(report, "remove")} className={`${buttonClass} border border-rose-500/30 text-rose-500`}>Hide content</button>}</div>
                    </article>
                  ))}
                </div>
                <div className="space-y-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                  <div><h3 className="text-xs font-bold">Hidden Circle content</h3><p className={`mt-1 text-[10px] ${subtleText}`}>Soft-hidden posts and comments stay in the database and can be restored by Circle moderators.</p></div>
                  {hiddenContent.length === 0 ? <p className={`py-2 text-xs ${subtleText}`}>No hidden posts or comments.</p> : hiddenContent.map((item) => (
                    <article key={`${item.target_type}:${item.target_id}`} className="space-y-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                      <div className="flex items-center justify-between gap-2"><span className="text-[10px] font-bold uppercase text-rose-500">Hidden {item.target_type}</span><span className={`text-[10px] ${subtleText}`}>@{item.author_username}</span></div>
                      <p className="text-xs font-semibold">{item.target_preview || "Hidden content"}</p>
                      <p className={`text-xs ${subtleText}`}>{item.reason || "No moderation reason recorded."}</p>
                      <button type="button" disabled={saving || !online} onClick={() => void restoreHiddenContent(item)} className={`${buttonClass} border border-emerald-500/40 text-emerald-600 dark:text-emerald-400`}>Restore to Circle</button>
                    </article>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {isManager ? (
          <section className={`${cardClass} space-y-3`}>
            <h3 className="flex items-center gap-1.5 text-xs font-bold"><Settings2 className="h-3.5 w-3.5 text-emerald-500" /> Circle management</h3>
            <p className={`text-[11px] ${subtleText}`}>Roles and permissions are checked by Elsku's server on every action.</p>
            <div className="flex flex-wrap gap-2">{canEditDetails ? <button type="button" disabled={saving || !online} onClick={openEdit} className={`${buttonClass} border border-zinc-300 dark:border-zinc-700`}>Edit Circle</button> : null}{detail.member_role === "owner" ? <button type="button" disabled={saving || !online} onClick={() => void archiveCircle(detail.archived_at ? "restore" : "archive")} className={`${buttonClass} border border-amber-500/40 text-amber-600`}>{detail.archived_at ? "Restore Circle" : "Archive Circle"}</button> : null}</div>
            {detail.member_role === "owner" ? <p className={`text-[10px] ${subtleText}`}>Archiving hides the Circle and its feed but preserves every post and membership row; it does not delete data.</p> : null}
          </section>
        ) : null}

        {reportOpen ? (
          <div
            className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
            role="presentation"
            onClick={(e) => {
              e.stopPropagation();
              if (e.target === e.currentTarget && !reporting) {
                setReportOpen(false);
                setReportReason("");
              }
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="circle-report-title"
              onClick={(event) => event.stopPropagation()}
              className="w-full max-w-md space-y-4 rounded-t-3xl border border-zinc-200 bg-white p-5 text-zinc-900 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 sm:rounded-2xl"
            >
              <header className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-rose-500">
                    <ShieldAlert className="h-4 w-4" />
                    <h2 id="circle-report-title" className="text-sm font-bold">Report Circle</h2>
                  </div>
                  <p className={`mt-1 text-xs ${subtleText}`}>Your report goes to Elsku moderators, not the Circle owner.</p>
                </div>
                <button
                  type="button"
                  aria-label="Close report form"
                  disabled={reporting}
                  onClick={() => {
                    setReportOpen(false);
                    setReportReason("");
                  }}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zinc-300 disabled:opacity-50 dark:border-zinc-700 ${subtleText}`}
                >
                  <X className="h-4 w-4" />
                </button>
              </header>
              <form onSubmit={reportCircle} className="space-y-3">
                <label htmlFor="circle-report-reason" className="block text-xs font-semibold">What concerns you about {detail.name}?</label>
                <textarea
                  id="circle-report-reason"
                  value={reportReason}
                  onChange={(event) => setReportReason(event.target.value)}
                  rows={4}
                  maxLength={400}
                  placeholder="Tell moderators what concerns you"
                  className="w-full rounded-xl border border-zinc-300 bg-transparent p-3 text-sm dark:border-zinc-700"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={reporting}
                    onClick={() => {
                      setReportOpen(false);
                      setReportReason("");
                    }}
                    className={`${buttonClass} border border-zinc-300 dark:border-zinc-700`}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={reporting || !online || reportReason.trim().length < 3}
                    className={`${buttonClass} bg-rose-600 text-white hover:bg-rose-500`}
                  >
                    {reporting ? "Sending…" : "Submit report"}
                  </button>
                </div>
              </form>
            </section>
          </div>
        ) : null}

        {formOpen ? <CircleFormModal form={form} setForm={setForm} error={formError} saving={saving} editing={editing} online={online} onVisibility={setVisibility} onClose={() => setFormOpen(false)} onSubmit={saveCircle} /> : null}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-circles-hub>
      <section className={`${cardClass} space-y-3`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="text-base font-black">Circles</h2>
            {pendingInviteCount > 0 ? <span aria-label={`${pendingInviteCount} pending Circle invitation${pendingInviteCount === 1 ? "" : "s"}`} className="rounded-full bg-rose-500/10 px-2 py-1 text-[10px] font-bold text-rose-600">{pendingInviteCount} invite{pendingInviteCount === 1 ? "" : "s"}</span> : null}
          </div>
          <button type="button" onClick={openCreate} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white"><Plus className="h-3.5 w-3.5" /> Create Circle</button>
        </div>
        <label className="relative block">
          <span className="sr-only">Search Circles</span><Search className={`absolute left-3 top-3.5 h-4 w-4 ${subtleText}`} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search Circle name, topic or category" className="min-h-11 w-full rounded-xl border border-zinc-300 bg-transparent pl-10 pr-3 text-xs dark:border-zinc-700" />
        </label>
        {!me ? <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs"><p className="font-semibold">Browse public Circles without signing in.</p><p className={`mt-1 ${subtleText}`}>Sign in to join, create a Circle, post or request an invitation.</p><button type="button" onClick={onRequireLogin} className="mt-2 min-h-10 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white">Sign in</button></div> : null}
        {!online ? <p role="status" className="text-[11px] text-amber-600">Offline: showing this account's last saved Circle directory. Membership changes require a connection.</p> : null}
        {listFailure ? <div role="status" className="flex items-center justify-between gap-2 rounded-xl bg-amber-500/10 p-3 text-xs"><span>{listFailure}{circles.length ? " · showing the last saved Circle list" : ""}</span><button type="button" onClick={() => void loadCircles()} className="min-h-10 rounded-lg border border-amber-500/30 px-3 font-semibold"><RefreshCw className="mr-1 inline h-3.5 w-3.5" /> Retry</button></div> : null}
        {listLoading && circles.length === 0 ? <p role="status" className={`py-6 text-center text-xs ${subtleText}`}>Loading Circles…</p> : null}
        {!listLoading && circles.length === 0 ? <div className="rounded-xl border border-dashed border-zinc-300 p-7 text-center dark:border-zinc-700"><Compass className="mx-auto h-6 w-6 text-emerald-500" /><p className="mt-2 text-sm font-semibold">No Circles match that search yet.</p><p className={`mt-1 text-xs ${subtleText}`}>Try a broader topic, or create a new Circle for your community.</p><button type="button" onClick={openCreate} className="mt-3 min-h-10 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white">Create a Circle</button></div> : null}
        <div className="space-y-5">
          {circleSections.map((section) => section.circles.length ? (
            <section key={section.id} aria-labelledby={`circle-section-${section.id}`} className="space-y-2.5">
              <div className="flex items-start justify-between gap-3 border-b border-zinc-200 pb-2 dark:border-zinc-800">
                <div className="min-w-0">
                  <h3 id={`circle-section-${section.id}`} className="text-xs font-black">{section.title}</h3>
                  <p className={`mt-0.5 text-[10px] leading-relaxed ${subtleText}`}>{section.description}</p>
                </div>
                <span aria-label={`${section.circles.length} Circles`} className="shrink-0 rounded-full bg-zinc-500/10 px-2 py-1 text-[10px] font-bold">{section.circles.length}</span>
              </div>
              <div className="grid gap-3">
                {section.circles.map((circle) => {
                  const canOpenFeed = Boolean(circle.is_member && !circle.archived_at && !circle.pending_invite);
                  const canManage = Boolean(circle.can_manage) || ["owner", "admin", "moderator"].includes(circle.member_role || "");
                  const showQuickJoin = Boolean(me && !circle.is_member && !circle.pending_request && !circle.pending_invite && !circle.archived_at && (circle.join_policy === "open" || circle.join_policy === "approval"));
                  return (
                    <article key={circle.id} id={`circle-card-${circle.id}`} className="rounded-2xl border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          aria-label={canOpenFeed ? `Open ${circle.name} feed` : `View ${circle.name} Circle`}
                          onClick={() => openCircleFromCard(circle)}
                          className="group flex min-w-0 flex-1 items-start gap-3 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          <CircleAvatar name={circle.name} url={circle.avatar_url} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span title={circle.name} className="min-w-0 max-w-full line-clamp-2 text-sm font-bold transition-colors group-hover:text-emerald-500">{circle.name}</span>
                              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold uppercase text-emerald-500">{circle.category || "General"}</span>
                              {circle.is_member ? <span className="rounded-full bg-sky-500/10 px-2 py-0.5 text-[9px] font-bold text-sky-600 dark:text-sky-400">{circle.member_role === "owner" ? "Your Circle" : "Joined"}</span> : circle.pending_request ? <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-600">Requested</span> : circle.pending_invite ? <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-600">Invited</span> : null}
                              <span className="rounded-full bg-zinc-500/10 px-2 py-0.5 text-[9px] font-semibold capitalize">{circle.visibility || "public"}</span>
                              {circle.archived_at ? <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-600">Archived</span> : null}
                            </span>
                            <span className={`mt-1 line-clamp-2 text-xs leading-relaxed ${subtleText}`}>{circle.description || policyDescription(circle)}</span>
                            <span className={`mt-1.5 block text-[10px] ${subtleText}`}>{circle.member_count || 0} {Number(circle.member_count || 0) === 1 ? "member" : "members"} · {circle.post_count || 0} readable {Number(circle.post_count || 0) === 1 ? "post" : "posts"} · {joinDescription(circle.join_policy)}</span>
                          </span>
                        </button>
                        {canManage ? (
                          <button
                            type="button"
                            aria-label={`Manage ${circle.name}`}
                            title={`Manage ${circle.name}`}
                            onClick={() => openCircleProfile(circle)}
                            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-300 text-zinc-500 transition hover:border-emerald-500 hover:text-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-zinc-700"
                          >
                            <Settings2 className="h-4 w-4" />
                          </button>
                        ) : null}
                      </div>
                      {showQuickJoin ? (
                        <div className="mt-2.5 flex justify-end">
                          <button
                            type="button"
                            disabled={joiningCircleId === circle.id}
                            aria-label={circle.join_policy === "approval" ? `Request to join ${circle.name}` : `Join ${circle.name}`}
                            onClick={() => void quickJoin(circle)}
                            className="inline-flex min-h-10 items-center rounded-lg bg-emerald-600 px-4 text-xs font-bold text-white transition hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-60"
                          >
                            {joiningCircleId === circle.id
                              ? circle.join_policy === "approval" ? "Requesting…" : "Joining…"
                              : circle.join_policy === "approval" ? "Request to join" : "Join"}
                          </button>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>
          ) : null)}
        </div>
      </section>
      {formOpen ? <CircleFormModal form={form} setForm={setForm} error={formError} saving={saving} editing={editing} online={online} onVisibility={setVisibility} onClose={() => setFormOpen(false)} onSubmit={saveCircle} /> : null}
    </div>
  );
}

function CircleFormModal({
  form,
  setForm,
  error,
  saving,
  editing,
  online,
  onVisibility,
  onClose,
  onSubmit,
}: {
  form: CircleForm;
  setForm: React.Dispatch<React.SetStateAction<CircleForm>>;
  error: string;
  saving: boolean;
  editing: boolean;
  online: boolean;
  onVisibility: (visibility: CircleForm["visibility"]) => void;
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => void;
}) {
  const fieldClass = "w-full rounded-xl border border-zinc-300 bg-transparent px-3 py-2.5 text-xs outline-none focus:border-emerald-500 dark:border-zinc-700";
  const [crop, setCrop] = useState<File | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState("");

  const uploadCircleImage = async (blob: Blob): Promise<boolean> => {
    setUploadingImage(true);
    setImageError("");
    try {
      const formData = new FormData();
      formData.append("file", blob, "circle-avatar.jpg");
      formData.append("purpose", "avatar");
      const response = await fetch("/api/media/upload", { method: "POST", body: formData, credentials: "same-origin" });
      const data = (await response.json().catch(() => ({}))) as { asset?: { url?: string }; error?: string };
      const url = String(data.asset?.url || "");
      if (!response.ok || !url) {
        setImageError(data.error || "Circle image upload failed.");
        return false;
      }
      setForm((current) => ({ ...current, avatar_url: url }));
      return true;
    } catch {
      setImageError("Connection failed while uploading the Circle image.");
      return false;
    } finally {
      setUploadingImage(false);
    }
  };

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4" onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={onSubmit} className="max-h-[92vh] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-3xl border border-zinc-200 bg-white p-5 text-zinc-900 dark:border-zinc-800 dark:bg-[#111b21] dark:text-zinc-100 sm:rounded-3xl" aria-label={editing ? "Edit Circle" : "Create Circle"}>
        <div className="flex items-center justify-between gap-3"><div><h2 className="text-base font-black">{editing ? "Edit Circle" : "Create a Circle"}</h2><p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">Free for every registered member. Create multiple Circles; only burst spam is rate-limited.</p></div><button type="button" aria-label="Close Circle form" onClick={onClose} className="min-h-11 min-w-11 rounded-xl hover:bg-zinc-500/10"><X className="mx-auto h-4 w-4" /></button></div>
        <section aria-label="Circle photos" className="space-y-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
          <div>
            <h3 className="text-xs font-bold">Circle photos</h3>
            <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-400">Choose the profile photo shown for this Circle everywhere it appears.</p>
          </div>
          <div className="flex items-center gap-3">
            <CircleAvatar name={form.name || "Circle"} url={form.avatar_url} />
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-500/40 px-3 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                <Camera className="h-3.5 w-3.5" /> {uploadingImage ? "Uploading…" : "Profile photo"}
                <input type="file" accept="image/*" data-circle-avatar-picker className="sr-only" disabled={!online || uploadingImage} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) { setImageError(""); setCrop(file); } }} />
              </label>
              {form.avatar_url ? <button type="button" disabled={saving || uploadingImage} onClick={() => setForm((current) => ({ ...current, avatar_url: "" }))} className="min-h-10 rounded-lg border border-zinc-300 px-3 text-[11px] font-semibold dark:border-zinc-700">Remove photo</button> : null}
            </div>
          </div>
          {imageError ? <p role="alert" className="rounded-lg bg-rose-500/10 p-2 text-[11px] text-rose-500">{imageError}</p> : null}
        </section>
        <label className="block space-y-1"><span className="text-[11px] font-semibold">Circle name</span><input autoFocus required minLength={3} maxLength={60} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. Abuja Founders" className={fieldClass} /></label>
        <label className="block space-y-1"><span className="text-[11px] font-semibold">Description</span><textarea maxLength={600} rows={3} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="What is this Circle for?" className={fieldClass} /></label>
        <label className="block space-y-1"><span className="text-[11px] font-semibold">Category</span><input maxLength={40} value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))} placeholder="Technology, Creative, Local…" className={fieldClass} /></label>
        <label className="block space-y-1"><span className="text-[11px] font-semibold">Rules (optional)</span><textarea maxLength={2000} rows={3} value={form.rules} onChange={(event) => setForm((current) => ({ ...current, rules: event.target.value }))} placeholder="Set expectations and keep the Circle welcoming." className={fieldClass} /></label>
        <fieldset className="space-y-2"><legend className="text-[11px] font-bold">Who can read Circle posts?</legend><div className="grid gap-2 sm:grid-cols-3">{([
          { id: "public", title: "Public", detail: "Anyone can read", icon: <Globe2 className="h-4 w-4" /> },
          { id: "private", title: "Private", detail: "Members only", icon: <LockKeyhole className="h-4 w-4" /> },
          { id: "hybrid", title: "Hybrid", detail: "Owner chooses per post", icon: <Users className="h-4 w-4" /> },
        ] as const).map((option) => <button type="button" key={option.id} aria-pressed={form.visibility === option.id} onClick={() => onVisibility(option.id)} className={`min-h-20 rounded-xl border p-2 text-left ${form.visibility === option.id ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-300 dark:border-zinc-700"}`}><span className="flex items-center gap-1.5 text-xs font-bold">{option.icon}{option.title}</span><span className="mt-1 block text-[10px] text-zinc-500 dark:text-zinc-400">{option.detail}</span></button>)}</div><p className="text-[10px] text-zinc-500 dark:text-zinc-400">Hybrid Circles appear in discovery; only the owner can publish public or members-only posts. Private Circle content is never public.</p></fieldset>
        <label className="block space-y-1"><span className="text-[11px] font-semibold">How can people join?</span><select value={form.visibility === "private" ? "invite" : form.join_policy} onChange={(event) => setForm((current) => ({ ...current, join_policy: event.target.value as CircleForm["join_policy"] }))} className={fieldClass}>{form.visibility === "private" ? <option value="invite">Invite-only — hidden Circles require an invitation</option> : <><option value="open">Open — join immediately</option><option value="approval">Approval — request to join</option><option value="invite">Invite-only</option></>}</select></label>
        {!online ? <p role="status" className="text-[11px] text-amber-600">You are offline. The form stays here, but no Circle change can be saved until you reconnect.</p> : null}
        {error ? <p role="alert" className="rounded-xl bg-rose-500/10 p-2.5 text-xs text-rose-500">{error}</p> : null}
        <div className="flex gap-2 pt-1"><button type="button" disabled={saving || uploadingImage} onClick={onClose} className="min-h-11 flex-1 rounded-xl border border-zinc-300 text-xs font-bold disabled:opacity-50 dark:border-zinc-700">Cancel</button><button type="submit" disabled={saving || !online || uploadingImage} className="min-h-11 flex-1 rounded-xl bg-emerald-600 text-xs font-bold text-white disabled:opacity-50">{saving ? "Saving…" : editing ? "Save changes" : "Create Circle"}</button></div>
      </form>
    </div>
    {crop ? (
      <ImageCropModal
        file={crop}
        shape="circle"
        aspect={1}
        outWidth={512}
        title="Crop Circle profile photo"
        error={imageError}
        zIndexClass="z-[80]"
        onCancel={() => setCrop(null)}
        onSave={async (blob) => {
          if (await uploadCircleImage(blob)) setCrop(null);
        }}
      />
    ) : null}
    </>
  );
}
