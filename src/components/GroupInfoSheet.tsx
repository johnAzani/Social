"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { BRAND_NAME } from "@/lib/brand";
import { X, Users, UserPlus, LogOut, Pencil, Check, Loader2, ShieldCheck, Search, Link2, Copy, Share2, RotateCcw, Store, Trash2 } from "lucide-react";
import type { User } from "./types";
import { useConfirm } from "./ConfirmSheet";
import GroupQuizManager, { type QuizPlayInfo } from "./GroupQuizManager";
import GroupPollManager, { type PollPlayInfo } from "./GroupPollManager";
import GroupEventManager, { type EventPlayInfo } from "./GroupEventManager";

type Member = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  is_verified: number;
  is_admin: number;
  last_seen_at: number;
};

type GroupInfo = {
  conversation: { id: string; is_group: number; title: string; description: string; only_admins_send?: number; invite_code?: string; created_at: number; created_by: string; store_id?: string; store_handle?: string; store_name?: string };
  members: Member[];
  my_role: "admin" | "member";
  member_count: number;
};

function Avatar({ name, url, size = "md" }: { name: string; url?: string; size?: "sm" | "md" }) {
  const sz = size === "sm" ? "w-8 h-8 text-xs" : "w-10 h-10 text-sm";
  if (url) return <img src={url} alt={name} className={`${sz} rounded-full object-cover shrink-0 bg-zinc-800`} />;
  return (
    <div
      className={`${sz} rounded-full bg-gradient-to-br from-[#00a884] via-emerald-500 to-teal-600 text-white font-bold flex items-center justify-center shrink-0`}
    >
      {(name || BRAND_NAME).slice(0, 2).toUpperCase()}
    </div>
  );
}

function lastSeenText(ts: number) {
  if (!ts) return "";
  const diff = Date.now() - ts;
  if (diff < 2 * 60 * 1000) return "online";
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `last seen ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `last seen ${hours}h ago`;
  return "offline";
}

/**
 * WhatsApp-style group profile, opened by tapping the group name in the chat header.
 * Participants, add/remove, rename, description and "Exit group".
 */
export default function GroupInfoSheet({
  conversationId,
  me,
  dark,
  onClose,
  onChanged,
  onExited,
  onOpenStore,
  showToast,
  onPlayGame,
  onPlayPoll,
  onOpenEvent,
}: {
  conversationId: string;
  me: User | null;
  dark: boolean;
  onClose: () => void;
  onChanged: () => void;
  onExited: () => void;
  onOpenStore?: (storeHandle?: string) => void;
  showToast: (msg: string) => void;
  onPlayGame?: (game: QuizPlayInfo) => void;
  onPlayPoll?: (poll: PollPlayInfo) => void;
  onOpenEvent?: (event: EventPlayInfo) => void;
}) {
  // Destructive actions in this sheet ask first (ConfirmSheet.tsx).
  const confirm = useConfirm();

  const [info, setInfo] = useState<GroupInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState("");
  const [busy, setBusy] = useState(false);
  const [storeBusy, setStoreBusy] = useState(false);

  const [adding, setAdding] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [following, setFollowing] = useState<Member[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [contactFilter, setContactFilter] = useState("");

  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<Member | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);

  const cardBg = "bg-white border-zinc-200 text-zinc-900 dark:bg-[#111b21] dark:border-[#222e35] dark:text-[#e9edef]";
  const subtle = "text-zinc-500 dark:text-[#8696a0]";
  const inputBg = "bg-zinc-100 text-zinc-900 dark:bg-[#202c33] dark:text-[#e9edef]";

  const load = useCallback(async () => {
    setLoading(true);
    setErrorText("");
    try {
      const res = await fetch(`/api/conversations/${conversationId}/members`, { cache: "no-store", credentials: "same-origin" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Could not load group (${res.status})`);
      setInfo(data);
      setTitleDraft(data.conversation?.title || "");
    } catch (err) {
      setErrorText((err as Error).message || "Could not load group");
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!adding) return;
    setFollowing([]);
    fetch("/api/users/me/following", { cache: "no-store", credentials: "same-origin" })
      .then(async (r) => (r.ok ? (await r.json()).following || [] : []))
      .then((list: Member[]) => setFollowing(Array.isArray(list) ? list : []))
      .catch(() => setFollowing([]));
  }, [adding]);

  const memberIds = useMemo(() => new Set((info?.members || []).map((m) => m.id)), [info]);
  const addable = following.filter((u) => !memberIds.has(u.id));
  const visibleAddable = addable.filter((u) => {
    const q = contactFilter.trim().toLowerCase();
    if (!q) return true;
    return u.display_name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q);
  });

  const isAdmin = info?.my_role === "admin";
  const isCreator = Boolean(me && info?.conversation.created_by === me.id);

  const addMembers = async () => {
    if (picked.length === 0) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernames: picked }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Could not invite participants");
        return;
      }
      // Since group membership needs consent, this sends invitations rather than
      // adding people. The wording must match the action: saying "Added" for somebody
      // who has not answered (and may decline) would be a claim the app cannot keep.
      const invited: string[] = data.invited || [];
      showToast(invited.length ? `Invited ${invited.join(", ")}` : "Nobody new to invite");
      setPicked([]);
      setAdding(false);
      await load();
      onChanged();
    } catch {
      showToast("Network error — nobody was added");
    } finally {
      setBusy(false);
    }
  };

  const ensureInviteLink = async (reset = false) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reset }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not create invite link");
        return;
      }
      await load();
      if (reset) showToast("Invite link reset");
    } catch {
      showToast("Check your connection and try again");
    } finally {
      setBusy(false);
    }
  };

  const copyInviteLink = async (code: string) => {
    const url = `${window.location.origin}/invite/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Invite link copied!");
    } catch {
      showToast(url);
    }
  };

  const shareInviteLink = async (code: string, title: string) => {
    const url = `${window.location.origin}/invite/${code}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `Join ${title} on Elsku`, text: `Join our group "${title}" on Elsku:`, url });
        return;
      } catch {}
    }
    await copyInviteLink(code);
  };

  const toggleMemberAdmin = async (m: Member) => {
    if (busy) return;
    const nextAdmin = !Number(m.is_admin);
    setBusy(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/members/${m.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_admin: nextAdmin }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not update admin role");
        return;
      }
      showToast(nextAdmin ? `${m.display_name} is now an admin` : `${m.display_name} is no longer an admin`);
      await load();
      onChanged();
    } catch {
      showToast("Check your connection and try again");
    } finally {
      setBusy(false);
    }
  };

  const deleteGroup = async () => {
    if (busy) return;
    // Deleting a group deletes it for every member, not just for the person
    // tapping — the widest blast radius in the app, so it asks by name.
    const ok = await confirm({
      title: `Delete "${info?.conversation.title || "this group"}"?`,
      body: "It disappears for every member, along with its messages, events and polls. This cannot be undone.",
      confirmLabel: "Delete group",
      cancelLabel: "Keep it",
      tone: "danger",
      icon: <Trash2 className="w-5 h-5" />,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}`, { method: "DELETE" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not delete group");
        return;
      }
      showToast("Group deleted");
      onExited();
      onClose();
    } catch {
      showToast("Check your connection and try again");
    } finally {
      setBusy(false);
    }
  };

  const toggleGroupStore = async (connect: boolean) => {
    setStoreBusy(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/store`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ connect }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(connect ? "Store connected — members will see it in the chat header" : "Store disconnected from the group");
        void load();
        onChanged();
      } else if (res.status === 409 && d?.needsStore) {
        showToast("Create your store first — opening the store…");
        onOpenStore?.();
      } else {
        showToast(d?.error || "Could not update the group store");
      }
    } catch {
      showToast("Could not update the group store — check your connection");
    } finally {
      setStoreBusy(false);
    }
  };

  const toggleOnlyAdminsSend = async () => {
    if (!info || busy) return;
    const prevVal = Number(info.conversation.only_admins_send || 0);
    const nextVal = prevVal ? 0 : 1;
    setInfo({
      ...info,
      conversation: { ...info.conversation, only_admins_send: nextVal },
    });
    setBusy(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ only_admins_send: nextVal }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setInfo((cur) =>
          cur ? { ...cur, conversation: { ...cur.conversation, only_admins_send: prevVal } } : cur
        );
        showToast(d.error || "Could not update group settings");
        return;
      }
      showToast(nextVal ? "Only admins can send messages" : "All participants can send messages");
      onChanged();
    } catch {
      // Roll the toggle back: the server never confirmed the change.
      setInfo((cur) =>
        cur ? { ...cur, conversation: { ...cur.conversation, only_admins_send: prevVal } } : cur
      );
      showToast("Check your connection and try again");
    } finally {
      setBusy(false);
    }
  };

  const saveTitle = async () => {
    const title = titleDraft.trim();
    if (title.length < 2) {
      showToast("Group name must be at least 2 characters");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Could not rename group");
        return;
      }
      setRenaming(false);
      await load();
      onChanged();
      showToast("Group name updated");
    } catch {
      showToast("Network error — name not saved");
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (m: Member) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/members/${m.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Could not remove participant");
        return;
      }
      showToast(`${m.display_name} removed`);
      setConfirmRemove(null);
      await load();
      onChanged();
    } catch {
      showToast("Network error — participant not removed");
    } finally {
      setBusy(false);
    }
  };

  const exitGroup = async () => {
    if (!me) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/members/${me.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Could not exit group");
        return;
      }
      setConfirmExit(false);
      onChanged();
      onExited();
      showToast("You left the group");
    } catch {
      showToast("Network error — you are still in the group");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[65] bg-black/70 flex items-end sm:items-center justify-center" onClick={(e) => {
      e.stopPropagation();
      if (e.target === e.currentTarget) onClose();
    }}>
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-md h-[92dvh] sm:h-[85vh] sm:rounded-2xl rounded-t-2xl border flex flex-col overflow-hidden ${cardBg}`}
      >
        <div className={`px-4 py-3 border-b flex items-center justify-between shrink-0 ${"border-zinc-200 dark:border-[#222e35]"}`}>
          <h3 className="text-sm font-bold">Group info</h3>
          <button type="button" onClick={onClose} aria-label="Close group info" className="p-1.5 rounded-full hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className={`py-12 flex items-center justify-center gap-2 text-xs ${subtle}`}>
              <Loader2 className="w-4 h-4 animate-spin" /> Loading group…
            </div>
          ) : errorText ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-xs text-rose-400">{errorText}</p>
              <button type="button" onClick={() => void load()} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold">
                Try again
              </button>
            </div>
          ) : info ? (
            <>
              {/* Group identity */}
              <div className="px-5 py-5 flex flex-col items-center text-center gap-2">
                <div className="w-20 h-20 rounded-full bg-gradient-to-br from-[#00a884] to-[#25d366] text-white flex items-center justify-center">
                  <Users className="w-9 h-9" />
                </div>
                {renaming ? (
                  <div className="w-full max-w-xs flex items-center gap-2">
                    <input
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      autoFocus
                      className={`flex-1 rounded-xl px-3 py-2 text-sm outline-none ${inputBg}`}
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void saveTitle()}
                      className="p-2 rounded-lg bg-emerald-600 text-white"
                      aria-label="Save group name"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenaming(false);
                        setTitleDraft(info.conversation.title);
                      }}
                      className="p-2 rounded-lg border border-zinc-600"
                      aria-label="Cancel rename"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold">{info.conversation.title || "Group Chat"}</h2>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setRenaming(true)}
                        aria-label="Rename group"
                        className="p-1.5 rounded-full hover:bg-white/10"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
                <p className={`text-[11px] ${subtle}`}>
                  Group · {info.member_count} {info.member_count === 1 ? "participant" : "participants"}
                </p>
                {info.conversation.description && (
                  <p className="text-xs max-w-xs whitespace-pre-wrap">{info.conversation.description}</p>
                )}
              </div>

              {/* Group settings */}
              <div className={`px-4 py-3 border-t flex items-center justify-between gap-3 ${"border-zinc-200 dark:border-[#222e35]"}`}>
                <div className="min-w-0">
                  <p className="text-sm font-medium">Only admins can send messages</p>
                  <p className={`text-[11px] ${subtle}`}>
                    {Number(info.conversation.only_admins_send)
                      ? "Only group admins can send messages"
                      : "All participants can send messages"}
                  </p>
                </div>
                {isAdmin ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void toggleOnlyAdminsSend()}
                    role="switch"
                    aria-checked={Boolean(Number(info.conversation.only_admins_send))}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                      Number(info.conversation.only_admins_send)
                        ? "bg-[#00a884]"
                        : "bg-zinc-300 dark:bg-zinc-700"
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        Number(info.conversation.only_admins_send) ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                ) : (
                  <span className={`text-[11px] font-semibold ${subtle}`}>
                    {Number(info.conversation.only_admins_send) ? "Admins only" : "Everyone"}
                  </span>
                )}
              </div>

              {/* Group store: owner/admins connect a storefront; all members see the icon in the chat header */}
              {(() => {
                const conv = info.conversation;
                const storeHandle = conv.store_handle || "";
                const storeName = conv.store_name || "";
                const linked = Boolean(storeHandle);
                return (
                  <div className={`px-4 py-3 border-t flex items-center justify-between gap-3 ${"border-zinc-200 dark:border-[#222e35]"}`}>
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                        <Store className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium">Group store</p>
                        <p className={`text-[11px] truncate ${subtle}`}>
                          {linked ? (
                            <>
                              {storeName} · <span className="text-amber-400">@{storeHandle}</span>
                            </>
                          ) : isCreator ? (
                            "Sell your digital products to this group"
                          ) : (
                            "No store connected yet — only the group owner can add one"
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center gap-1.5">
                      {linked && onOpenStore && (
                        <button
                          type="button"
                          onClick={() => onOpenStore(storeHandle)}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-amber-400 text-[11px] font-bold hover:bg-amber-500/25"
                        >
                          Visit
                        </button>
                      )}
                      {isCreator && (
                        <button
                          type="button"
                          disabled={storeBusy}
                          onClick={() => void toggleGroupStore(!linked)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold disabled:opacity-60 ${
                            linked
                              ? "text-rose-400 hover:bg-rose-500/10"
                              : "bg-amber-500 text-black hover:bg-amber-400"
                          }`}
                        >
                          {storeBusy ? "…" : linked ? "Disconnect" : "Connect my store"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Invite participants — they join when they accept, not on tap. */}
              <button
                type="button"
                onClick={() => setAdding((v) => !v)}
                className="w-full flex items-center gap-3 px-5 py-3 text-left border-t border-white/10 hover:bg-white/5"
              >
                <div className="w-9 h-9 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <UserPlus className="w-4 h-4" />
                </div>
                <span className="text-sm font-semibold">Invite participants</span>
              </button>

              {adding && (
                <div className={`px-4 py-3 border-t ${"border-zinc-200 dark:border-[#222e35]"} space-y-2`}>
                  <div className="flex items-center gap-2">
                    <Search className={`w-4 h-4 ${subtle}`} />
                    <input
                      value={contactFilter}
                      onChange={(e) => setContactFilter(e.target.value)}
                      placeholder="Search people you follow…"
                      className={`flex-1 rounded-xl px-3 py-2 text-xs outline-none ${inputBg}`}
                    />
                  </div>
                  {addable.length === 0 ? (
                    <p className={`text-[11px] ${subtle} py-2`}>
                      Everyone you follow is already in this group. Follow more people to add them.
                    </p>
                  ) : (
                    <div className="max-h-56 overflow-y-auto space-y-1">
                      {visibleAddable.map((u) => {
                        const on = picked.includes(u.username);
                        return (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() =>
                              setPicked((prev) => (on ? prev.filter((x) => x !== u.username) : [...prev, u.username]))
                            }
                            className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-xl border text-left ${
                              on ? "border-emerald-500 bg-emerald-500/15" : "border-transparent hover:bg-white/5"
                            }`}
                          >
                            <Avatar name={u.display_name} url={u.avatar_url} size="sm" />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold truncate">{u.display_name}</div>
                              <div className={`text-[11px] truncate ${subtle}`}>@{u.username}</div>
                            </div>
                            {on && <Check className="w-4 h-4 text-emerald-400" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={busy || picked.length === 0}
                    onClick={() => void addMembers()}
                    className="w-full py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold disabled:opacity-40"
                  >
                    {picked.length > 0
                      ? `Invite ${picked.length} ${picked.length > 1 ? "people" : "person"}`
                      : "Select people to invite"}
                  </button>
                </div>
              )}

              {/* Invite via link */}
              {(isAdmin || info.conversation.invite_code) && (
                <div className={`px-4 py-3 border-t space-y-2 ${"border-zinc-200 dark:border-[#222e35]"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-[#00a884]/15 text-[#00a884] flex items-center justify-center shrink-0">
                        <Link2 className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-medium">Invite via link</p>
                        <p className={`text-[11px] ${subtle}`}>
                          {info.conversation.invite_code
                            ? "Anyone on Elsku can join with this link"
                            : "Create a link to share on any platform"}
                        </p>
                      </div>
                    </div>
                    {!info.conversation.invite_code && isAdmin && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void ensureInviteLink(false)}
                        className="px-3 py-1.5 rounded-lg bg-[#00a884] text-white text-xs font-semibold shrink-0"
                      >
                        Create link
                      </button>
                    )}
                  </div>
                  {info.conversation.invite_code && (
                    <div className="space-y-2 pt-1">
                      <div className={`px-3 py-2 rounded-xl text-[11px] font-mono truncate ${inputBg}`}>
                        {typeof window !== "undefined" ? `${window.location.origin}/invite/${info.conversation.invite_code}` : `/invite/${info.conversation.invite_code}`}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void copyInviteLink(info.conversation.invite_code!)}
                          className="flex-1 py-1.5 rounded-lg bg-[#00a884] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                        >
                          <Copy className="w-3.5 h-3.5" /> Copy
                        </button>
                        <button
                          type="button"
                          onClick={() => void shareInviteLink(info.conversation.invite_code!, info.conversation.title || "Group Chat")}
                          className={`flex-1 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 border ${
                            "border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                          }`}
                        >
                          <Share2 className="w-3.5 h-3.5" /> Share
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void ensureInviteLink(true)}
                            title="Reset invite link"
                            className={`p-1.5 rounded-lg border ${
                              "border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                            }`}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Group Quiz Games */}
              {info && (
                <GroupQuizManager
                  conversationId={conversationId}
                  isAdmin={isAdmin}
                  dark={dark}
                  subtle={subtle}
                  inputBg={inputBg}
                  showToast={showToast}
                  onPlayGame={onPlayGame}
                />
              )}

              {/* Group Polls */}
              {info && (
                <GroupPollManager
                  conversationId={conversationId}
                  isAdmin={isAdmin}
                  dark={dark}
                  subtle={subtle}
                  inputBg={inputBg}
                  showToast={showToast}
                  onPlayPoll={onPlayPoll}
                />
              )}

              {/* Group Events & Tickets */}
              {info && (
                <GroupEventManager
                  conversationId={conversationId}
                  isAdmin={isAdmin}
                  dark={dark}
                  subtle={subtle}
                  inputBg={inputBg}
                  showToast={showToast}
                  onOpenEvent={onOpenEvent}
                />
              )}

              {/* Participants */}
              <div className={`px-5 pt-4 pb-1 text-[11px] font-bold uppercase tracking-wider ${subtle} border-t ${"border-zinc-200 dark:border-[#222e35]"}`}>
                {info.member_count} participants
              </div>
              <div className="pb-3">
                {info.members.map((m) => {
                  const isMe = m.id === me?.id;
                  return (
                    <div key={m.id} className="flex items-center gap-3 px-5 py-2">
                      <Avatar name={m.display_name} url={m.avatar_url} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate flex items-center gap-1.5 flex-wrap">
                          {m.display_name}
                          {isMe && <span className={`text-[10px] font-normal ${subtle}`}>(You)</span>}
                          {m.id === info.conversation.created_by && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 font-bold">
                              creator
                            </span>
                          )}
                          {Number(m.is_admin) ? (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-bold flex items-center gap-0.5">
                              <ShieldCheck className="w-2.5 h-2.5" /> admin
                            </span>
                          ) : null}
                        </div>
                        <div className={`text-[11px] truncate ${subtle}`}>
                          @{m.username} · {lastSeenText(m.last_seen_at)}
                        </div>
                      </div>
                      {isAdmin && !isMe && (
                        <div className="flex items-center gap-1 shrink-0">
                          {m.id !== info.conversation.created_by && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void toggleMemberAdmin(m)}
                              className="text-[11px] font-semibold text-emerald-400 px-2 py-1 rounded-lg hover:bg-emerald-500/10"
                            >
                              {Number(m.is_admin) ? "Dismiss" : "Make admin"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmRemove(m)}
                            className="text-[11px] font-bold text-rose-400 px-2 py-1 rounded-lg hover:bg-rose-500/10"
                          >
                            Remove
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>

        {/* Confirm remove / exit */}
        {confirmRemove && (
          <div className="px-4 py-3 border-t border-rose-500/30 bg-rose-500/10 shrink-0">
            <p className="text-xs font-bold text-rose-300">Remove {confirmRemove.display_name} from the group?</p>
            <div className="flex gap-2 mt-2">
              <button type="button" onClick={() => setConfirmRemove(null)} className="flex-1 py-2 rounded-lg bg-emerald-600 text-white text-[11px] font-bold">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void removeMember(confirmRemove)}
                className="flex-1 py-2 rounded-lg border border-rose-500/40 text-rose-400 text-[11px] font-bold disabled:opacity-50"
              >
                Remove
              </button>
            </div>
          </div>
        )}
        {confirmExit && (
          <div className="px-4 py-3 border-t border-rose-500/30 bg-rose-500/10 shrink-0">
            <p className="text-xs font-bold text-rose-300">Exit this group? You will stop receiving its messages.</p>
            <div className="flex gap-2 mt-2">
              <button type="button" onClick={() => setConfirmExit(false)} className="flex-1 py-2 rounded-lg bg-emerald-600 text-white text-[11px] font-bold">
                Stay
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void exitGroup()}
                className="flex-1 py-2 rounded-lg border border-rose-500/40 text-rose-400 text-[11px] font-bold disabled:opacity-50"
              >
                Exit group
              </button>
            </div>
          </div>
        )}

        {/* Group settings (tucked away so Exit / Delete aren't tapped accidentally) */}
        {!confirmExit && info && (
          <div className={`shrink-0 border-t ${"border-zinc-200 dark:border-[#222e35]"}`}>
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className={`w-full flex items-center justify-between px-5 py-3 text-left text-xs font-semibold ${subtle} hover:bg-white/5`}
            >
              <span>Group settings</span>
              <span>{settingsOpen ? "▲" : "▼"}</span>
            </button>
            {settingsOpen && (
              <div className="px-5 pb-3 space-y-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmExit(true)}
                  className="w-full flex items-center gap-3 py-2 text-left text-xs font-bold text-rose-400 hover:bg-rose-500/10 rounded-lg px-2"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Exit group</span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void deleteGroup()}
                    className="w-full flex items-center gap-3 py-2 text-left text-xs font-bold text-rose-500 hover:bg-rose-500/10 rounded-lg px-2"
                  >
                    <X className="w-4 h-4" />
                    <span>Delete group permanently</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
