"use client";

import { ActionSheet } from "./ActionSheet";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BRAND_NAME } from "@/lib/brand";
import SeeMoreText from "./SeeMoreText";
import { X, Heart, Reply, Trash2, Pencil, Send, Loader2, Clock } from "lucide-react";
import type { Comment, Post, User } from "./types";
import { drainableItems } from "@/lib/offlineCache";
import {
  OFFLINE_COMMENTS_EVENT,
  flushOfflineComments,
  getOfflineComments,
  queueOfflineComment,
  removeOfflineComment,
  retryOfflineComment,
  type QueuedComment,
} from "@/lib/offlineComments";

function timeAgoShort(ts: number): string {
  const diff = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function Avatar({ name, url }: { name: string; url?: string }) {
  const sz = "w-8 h-8 text-[11px]";
  if (url) {
    return <img src={url} alt={name} className={`${sz} rounded-full object-cover shrink-0 bg-zinc-800`} />;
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

/**
 * Full-screen Instagram-style comments view.
 * Everything about comments lives here — reading, liking, replying, editing, deleting —
 * so the feed itself only ever shows a single comment preview.
 */
export default function CommentsSheet({
  post,
  me,
  dark,
  onClose,
  onChanged,
  onRequireLogin,
  showToast,
  onJoinPrompt,
  pollMs = 8000,
}: {
  post: Post;
  me: User | null;
  dark: boolean;
  onClose: () => void;
  onChanged: () => void;
  onRequireLogin: () => void;
  showToast: (msg: string) => void;
  /** Bring up the Circle join prompt (commenting without a seat). */
  onJoinPrompt?: (post: Post) => void;
  /** The live-refresh interval; tests pass a small one, 0 disables. */
  pollMs?: number;
}) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  // Stable idempotency key per draft (2027-01-02 audit): minted on the first
  // send for this exact text+parent, reused across retries (lost response,
  // flaky network) so the server dedupes instead of double-posting, and
  // cleared on success or when the draft itself changes.
  const draftClientRef = useRef<{ key: string; clientId: string } | null>(null);
  // The button's `disabled` cannot guard the Enter key, and the fetch outlives
  // the render that disables it: without this ref a double-tap fired two POSTs
  // with one key and the sheet appended the same comment twice.
  const sendBusyRef = useRef(false);
  // This post's queued comments (owner-scoped, like every queue): rendered as
  // waiting rows from the moment they are queued, so the words are visible
  // proof they exist on this phone even with no connection at all.
  const [queuedItems, setQueuedItems] = useState<QueuedComment[]>([]);
  const refreshQueued = useCallback(() => {
    setQueuedItems(drainableItems(getOfflineComments(), me?.id || "").filter((q) => q.postId === post.id));
  }, [me?.id, post.id]);
  useEffect(() => {
    refreshQueued();
    window.addEventListener(OFFLINE_COMMENTS_EVENT, refreshQueued);
    return () => window.removeEventListener(OFFLINE_COMMENTS_EVENT, refreshQueued);
  }, [refreshQueued]);

  const bg = "bg-white dark:bg-[#0b141a]";
  const cardBg = "bg-white border-zinc-200 dark:bg-[#111b21] dark:border-[#222e35]";
  const subtle = "text-zinc-500 dark:text-[#8696a0]";
  const inputBg = "bg-zinc-100 text-zinc-900 dark:bg-[#202c33] dark:text-[#e9edef]";

  const load = useCallback(async () => {
    setLoading(true);
    setErrorText("");
    try {
      const res = await fetch(`/api/posts/${post.id}/comments`, { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) throw new Error(`Could not load comments (${res.status})`);
      const data = await res.json();
      setComments(Array.isArray(data.comments) ? data.comments : []);
    } catch (err) {
      setErrorText((err as Error).message || "Could not load comments");
    } finally {
      setLoading(false);
    }
  }, [post.id]);

  /** The poll's quiet twin of `load`: the thread updates, the sheet never blinks. */
  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/posts/${post.id}/comments`, { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) return;
      const data = await res.json();
      if (!Array.isArray(data.comments)) return;
      setComments(data.comments);
      // An edit or a reply target the server no longer has is a ghost: close
      // it rather than let a person type into a row that is gone.
      setEditingId((cur) => (cur && !data.comments.some((c: Comment) => c.id === cur) ? null : cur));
      setReplyTo((cur) => (cur && !data.comments.some((c: Comment) => c.id === cur.id) ? null : cur));
    } catch {
      // A missed poll is nothing: the next one, or the next open, catches up.
    }
  }, [post.id]);

  useEffect(() => {
    void load();
  }, [load]);

  // A comments sheet you can watch fill up is the difference between a page
  // and a place: the chat already live-polls, and a friend's reply landing
  // while you read is exactly what the big apps show without a reopen. The
  // refresh is silent (no loading state, no scroll yank — the list is
  // replaced where it stands), skipped while the tab is away so a background
  // sheet spends nobody's radio, and it dies with the sheet.
  useEffect(() => {
    if (pollMs <= 0) return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refresh();
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [pollMs, refresh]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  /**
   * ONE walk builds BOTH the rows and the headcount (§39). r234 made the
   * count "the thread this sheet can draw" — and then drew one level: a
   * reply to a reply was counted (its parent is in the payload) but no row
   * ever rendered it, so the owner's screenshot read "Comments (5)" over
   * three rows. Two truths can disagree; one walk cannot. Depth-first from
   * each root in payload order, children in payload order, a seen-set as
   * cycle guard: whatever the walk visits is drawn, and the count is what
   * the walk visited. A comment the walk cannot reach (an orphan, which the
   * server clause already excludes) is neither drawn nor counted — together,
   * as before.
   */
  // Queued comments join the walk as rows of their own, so a waiting reply
  // renders under the comment it answers and the header count stays what the
  // §39 walk draws. The moment the server row carries this item's key, the
  // waiting row retires — one comment, drawn once, whichever side lands first.
  const pendingRows = useMemo(() => {
    const landed = new Set<string>();
    for (const c of comments) if (c.client_id) landed.add(c.client_id);
    return queuedItems
      .filter((q) => !landed.has(q.clientId))
      .map((q) => ({
        q,
        row: {
          id: `pending:${q.id}`,
          post_id: post.id,
          author_id: me?.id || q.ownerId || "",
          parent_id: q.parentId,
          client_id: q.clientId,
          author_username: me?.username || "",
          author_name: me?.display_name || "",
          author_avatar: me?.avatar_url || "",
          author_verified: Number(me?.is_verified || 0),
          content: q.content,
          created_at: q.createdAt,
          edited_at: 0,
          like_count: 0,
          liked_by_me: 0,
        } as Comment,
      }));
  }, [comments, queuedItems, me, post.id]);
  const queuedByRowId = useMemo(() => {
    const m = new Map<string, QueuedComment>();
    for (const r of pendingRows) m.set(r.row.id, r.q);
    return m;
  }, [pendingRows]);

  const thread = useMemo(() => {
    const merged: Comment[] = [...comments, ...pendingRows.map((r) => r.row)];
    const kids = new Map<string, Comment[]>();
    for (const c of merged) {
      if (!c.parent_id) continue;
      const list = kids.get(c.parent_id);
      if (list) list.push(c);
      else kids.set(c.parent_id, [c]);
    }
    const seen = new Set<string>();
    const groups: { root: Comment; descendants: { c: Comment; depth: number }[] }[] = [];
    const walk = (id: string, depth: number, into: { c: Comment; depth: number }[]) => {
      for (const k of kids.get(id) || []) {
        if (seen.has(k.id)) continue;
        seen.add(k.id);
        into.push({ c: k, depth });
        walk(k.id, depth + 1, into);
      }
    };
    for (const c of merged) {
      if (c.parent_id || seen.has(c.id)) continue;
      seen.add(c.id);
      const descendants: { c: Comment; depth: number }[] = [];
      walk(c.id, 1, descendants);
      groups.push({ root: c, descendants });
    }
    // A queued reply whose parent row is gone would be unreachable above —
    // invisible, which is the one outcome the queue exists to prevent. Server
    // orphans stay excluded (the server clause already keeps them out); only
    // waiting rows get the second chance, drawn as roots until they post and
    // the server decides where they belong.
    for (const r of pendingRows) {
      if (seen.has(r.row.id)) continue;
      seen.add(r.row.id);
      const descendants: { c: Comment; depth: number }[] = [];
      walk(r.row.id, 1, descendants);
      groups.push({ root: r.row, descendants });
    }
    return groups;
  }, [comments, pendingRows]);
  const renderedCount = useMemo(
    () => thread.reduce((n, g) => n + 1 + g.descendants.length, 0),
    [thread]
  );

  /**
   * Put the current draft in the persistent queue under the key this attempt
   * already minted. The words leave the composer only when the queue has
   * them — a full phone keeps the draft and says why, never a lie about
   * "not posted" for words that are in fact safe, or "saved" for words lost.
   */
  const queueCurrentDraft = (clientId: string): boolean => {
    const queued = queueOfflineComment({
      postId: post.id,
      parentId: replyTo?.id || null,
      content: draft.trim(),
      ownerId: me?.id || "",
      clientId,
    });
    if (!queued.ok) {
      showToast(queued.reason);
      return false;
    }
    draftClientRef.current = null;
    setDraft("");
    setReplyTo(null);
    refreshQueued();
    return true;
  };

  const send = async () => {
    if (sendBusyRef.current) return;
    if (!me) return onRequireLogin();
    const content = draft.trim();
    if (!content) return;
    // Commenting in a Circle is members-only: bring up the join door
    // instead of firing a request that must fail (2027-01-01). Reading
    // stays open — this only intercepts the send, draft intact.
    if (post.community_id && post.can_interact === false && onJoinPrompt) {
      onJoinPrompt(post);
      return;
    }
    const draftKey = `${replyTo?.id || ""} ${content}`;
    if (!draftClientRef.current || draftClientRef.current.key !== draftKey) {
      draftClientRef.current = {
        key: draftKey,
        clientId: `cid_${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`}`,
      };
    }
    const clientId = draftClientRef.current.clientId;
    // Offline is a state with its own rules, not a failure — the chat
    // contract, now for comments too: the words join the persistent queue
    // and render as a waiting row at once, instead of dying with a network
    // toast and a draft the next close of this sheet erases.
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (queueCurrentDraft(clientId)) {
        showToast("Saved offline — will post when you're back online");
      }
      return;
    }
    sendBusyRef.current = true;
    setSending(true);
    try {
      const res = await fetch(`/api/posts/${post.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, parent_id: replyTo?.id || null, client_id: clientId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Could not post comment");
        return;
      }
      if (data.comment) {
        setComments((prev) => [...prev, { ...data.comment, parent_id: replyTo?.id || null }]);
      }
      draftClientRef.current = null;
      setDraft("");
      setReplyTo(null);
      onChanged();
      requestAnimationFrame(() => {
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    } catch {
      // The link died mid-send, and the server may well have written the row.
      // The queue reuses THIS attempt's key, so the drain either posts the
      // comment once or replays against the row already written — never a
      // second copy. The draft clears only once the queue holds the words.
      if (queueCurrentDraft(clientId)) {
        showToast("No connection — comment saved, will post when you're back online");
        void flushOfflineComments(me.id);
      }
    } finally {
      sendBusyRef.current = false;
      setSending(false);
    }
  };

  const toggleLike = async (c: Comment) => {
    if (!me) return onRequireLogin();
    const optimisticLiked = !c.liked_by_me;
    const optimisticCount = Math.max(0, Number(c.like_count || 0) + (optimisticLiked ? 1 : -1));
    setComments((prev) =>
      prev.map((x) => (x.id === c.id ? { ...x, liked_by_me: optimisticLiked ? 1 : 0, like_count: optimisticCount } : x))
    );
    const revert = () =>
      setComments((prev) =>
        prev.map((x) =>
          x.id === c.id ? { ...x, liked_by_me: c.liked_by_me ? 1 : 0, like_count: Number(c.like_count || 0) } : x
        )
      );
    try {
      const res = await fetch(`/api/comments/${c.id}/like`, { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        setComments((prev) =>
          prev.map((x) =>
            x.id === c.id ? { ...x, liked_by_me: data.liked ? 1 : 0, like_count: data.like_count } : x
          )
        );
      } else {
        // An HTTP refusal is a failure too: without this the optimistic
        // heart sticks until the sheet reloads, claiming a like the
        // server never recorded.
        revert();
        const data = await res.json().catch(() => null);
        showToast(
          typeof data?.error === "string" && data.error
            ? data.error
            : "Couldn't like that comment — try again"
        );
      }
    } catch {
      // revert on failure
      revert();
      showToast("Couldn't like that comment — check your connection");
    }
  };

  const saveEdit = async (c: Comment) => {
    const content = editDraft.trim();
    if (!content || content === c.content) {
      setEditingId(null);
      return;
    }
    setComments((prev) => prev.map((x) => (x.id === c.id ? { ...x, content, edited_at: Date.now() } : x)));
    setEditingId(null);
    try {
      const res = await fetch(`/api/comments/${c.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) {
        showToast("Could not save your edit");
        void load();
      } else {
        onChanged();
      }
    } catch {
      showToast("Network error — edit not saved");
      void load();
    }
  };

  const remove = async (id: string) => {
    const snapshot = comments;
    // The server cascade takes the whole subtree (replies of replies of …);
    // the optimistic cut must take the same subtree or the sheet shows
    // grandchildren whose parent the server just buried (§39).
    setComments((prev) => {
      const doomed = new Set([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const c of prev) {
          if (c.parent_id && doomed.has(c.parent_id) && !doomed.has(c.id)) {
            doomed.add(c.id);
            grew = true;
          }
        }
      }
      return prev.filter((c) => !doomed.has(c.id));
    });
    setConfirmDeleteId(null);
    setOpenMenuId(null);
    try {
      const res = await fetch(`/api/comments/${id}`, { method: "DELETE" });
      if (!res.ok) {
        showToast("Could not delete this comment");
        setComments(snapshot);
      } else {
        showToast("Comment deleted");
        onChanged();
      }
    } catch {
      showToast("Network error — comment not deleted");
      setComments(snapshot);
    }
  };

  const canManage = (c: Comment) => Boolean(me && (me.id === c.author_id || me.id === post.author_id || me.role === "admin"));

  const renderComment = (c: Comment, depth = 0) => {
    // One indent for a reply, a second for a reply-to-a-reply, capped there:
    // a phone is 360px wide and a thread five deep must still leave room for
    // the sentence (§39).
    const nested = depth > 0;
    const indent = depth === 0 ? "" : depth === 1 ? "pl-9" : "pl-14";
    const isMine = Boolean(me && me.id === c.author_id);
    const queued = queuedByRowId.get(c.id);
    const editing = editingId === c.id;
    return (
      <div key={c.id} className={`flex gap-2.5 py-2.5 ${indent}`}>
        <Avatar name={c.author_name} url={c.author_avatar} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <span className="text-xs font-bold mr-1">{c.author_name}</span>
              <span className={`text-[11px] ${subtle}`}>@{c.author_username} · {timeAgoShort(c.created_at)}</span>
              {c.edited_at ? <span className={`text-[10px] ${subtle}`}> · edited</span> : null}
            </div>
            {canManage(c) && !queued && (
              <div className="relative shrink-0">
                <button
                  type="button"
                  aria-label="Comment options"
                  onClick={() => setOpenMenuId(openMenuId === c.id ? null : c.id)}
                  className={`px-1.5 py-0.5 rounded-lg text-[11px] font-bold ${subtle} hover:bg-white/10`}
                >
                  ⋯
                </button>
                <ActionSheet
                  open={openMenuId === c.id}
                  onClose={() => setOpenMenuId(null)}
                  label="Comment options"
                  items={[
                    ...(isMine
                      ? [
                          {
                            id: "edit",
                            label: "Edit comment",
                            tone: "accent" as const,
                            icon: <Pencil className="w-5 h-5" />,
                            onSelect: () => {
                              setEditingId(c.id);
                              setEditDraft(c.content);
                            },
                          },
                        ]
                      : []),
                    {
                      id: "delete",
                      label: "Delete comment",
                      tone: "destructive" as const,
                      icon: <Trash2 className="w-5 h-5" />,
                      onSelect: () => setConfirmDeleteId(c.id),
                    },
                  ]}
                />
              </div>
            )}
          </div>

          {editing ? (
            <div className="mt-1.5 space-y-2">
              <textarea
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                rows={2}
                autoFocus
                className={`w-full rounded-xl px-3 py-2 text-xs outline-none resize-none ${inputBg}`}
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void saveEdit(c)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold ${"border-zinc-300 dark:border-zinc-700"}`}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <SeeMoreText className="text-xs mt-0.5 whitespace-pre-wrap break-words" lines={4} buttonClassName="mt-0.5 text-[10px] font-bold text-emerald-400 hover:text-emerald-300">
              {c.content}
            </SeeMoreText>
          )}

          {!editing && queued ? (
            // A waiting row has no server life yet: no replies to invite, no
            // likes to toggle. It wears its state instead — the clock while
            // pending, the server's own refusal sentence plus the way
            // forward (Retry / Delete) when failed. Its words stay put either
            // way; nothing here can lose them.
            queued.status === "failed" ? (
              <div className="mt-1">
                <p className="text-[11px] text-rose-400">{queued.failedReason || "Couldn't post this comment."}</p>
                <div className="flex items-center gap-2 mt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (retryOfflineComment(queued.id)) {
                        refreshQueued();
                        void flushOfflineComments(me?.id || "");
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      removeOfflineComment(queued.id);
                      refreshQueued();
                    }}
                    className={`px-3 py-1.5 rounded-lg border text-[11px] font-bold ${"border-zinc-300 dark:border-zinc-700"}`}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ) : (
              <p className={`mt-1 flex items-center gap-1 text-[11px] ${subtle}`}>
                <Clock className="w-3 h-3 shrink-0" /> Waiting to post — sends automatically when you're back online.
              </p>
            )
          ) : !editing && (
            <div className="flex items-center gap-4 mt-1">
              <button
                type="button"
                onClick={() => {
                  if (!me) return onRequireLogin();
                  setReplyTo(c);
                  setTimeout(() => inputRef.current?.focus(), 60);
                }}
                className={`text-[11px] font-semibold flex items-center gap-1 ${subtle} hover:text-emerald-400`}
              >
                <Reply className="w-3 h-3" /> Reply
              </button>
              <button
                type="button"
                onClick={() => void toggleLike(c)}
                className={`text-[11px] font-semibold flex items-center gap-1 ${
                  c.liked_by_me ? "text-rose-400" : subtle
                } hover:text-rose-400`}
              >
                <Heart className={`w-3 h-3 ${c.liked_by_me ? "fill-rose-400" : ""}`} />
                {Number(c.like_count || 0) > 0 ? Number(c.like_count) : "Like"}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/70 flex items-end sm:items-center justify-center" onClick={(e) => {
      e.stopPropagation();
      if (e.target === e.currentTarget) onClose();
    }}>
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-md h-[92vh] sm:h-[85vh] sm:rounded-2xl rounded-t-2xl border flex flex-col overflow-hidden ${cardBg}`}
      >
        {/* Header */}
        <div className={`px-4 py-3 border-b flex items-center justify-between shrink-0 ${"border-zinc-200 dark:border-[#222e35]"}`}>
          <div className="min-w-0">
            <h3 className="text-sm font-bold">
              Comments{!loading ? ` (${renderedCount})` : ""}
            </h3>
            <p className={`text-[11px] truncate ${subtle}`}>@{post.author_username}&apos;s post</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close comments" className="p-1.5 rounded-full hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* List */}
        <div ref={listRef} className={`flex-1 overflow-y-auto px-4 ${bg}`}>
          {loading ? (
            <div className={`py-10 flex items-center justify-center gap-2 text-xs ${subtle}`}>
              <Loader2 className="w-4 h-4 animate-spin" /> Loading comments…
            </div>
          ) : errorText ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-xs text-rose-400">{errorText}</p>
              <button
                type="button"
                onClick={() => void load()}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
              >
                Try again
              </button>
            </div>
          ) : thread.length === 0 ? (
            <div className={`py-12 text-center text-xs ${subtle}`}>
              No comments yet.
              <br />
              Start the conversation 👇
            </div>
          ) : (
            <div className="divide-y divide-white/5">
              {thread.map((g) => (
                <div key={g.root.id}>
                  {renderComment(g.root, 0)}
                  {g.descendants.map((r) => renderComment(r.c, r.depth))}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Delete confirmation */}
        {confirmDeleteId && (
          <div className="px-4 py-3 border-t border-rose-500/30 bg-rose-500/10 shrink-0">
            <p className="text-xs font-bold text-rose-300">Delete this comment?</p>
            <div className="flex gap-2 mt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="flex-1 py-2 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
              >
                Keep it
              </button>
              <button
                type="button"
                onClick={() => void remove(confirmDeleteId)}
                className="flex-1 py-2 rounded-lg border border-rose-500/40 text-rose-400 text-[11px] font-bold"
              >
                Delete
              </button>
            </div>
          </div>
        )}

        {/* Composer */}
        <div className={`px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] border-t shrink-0 ${"border-zinc-200 bg-white dark:border-[#222e35] dark:bg-[#111b21]"}`}>
          {replyTo && (
            <div className={`flex items-center justify-between mb-1.5 text-[11px] ${subtle}`}>
              <span className="truncate">
                Replying to <span className="font-bold text-emerald-400">@{replyTo.author_username}</span>
              </span>
              <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply" className="p-1">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={1}
              placeholder={me ? (replyTo ? `Reply to @${replyTo.author_username}…` : "Add a comment…") : "Sign in to comment"}
              className={`flex-1 min-w-0 rounded-2xl px-3 py-2 text-sm outline-none resize-none max-h-24 ${inputBg}`}
            />
            <button
              type="button"
              disabled={sending || !draft.trim()}
              onClick={() => void send()}
              className="w-10 h-10 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center shrink-0 disabled:opacity-40"
              aria-label="Send comment"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
