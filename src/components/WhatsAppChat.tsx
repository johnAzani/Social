"use client";

import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { PostMedia, readMediaGeometry } from "./PostMedia";
import SeeMoreText from "./SeeMoreText";
import { LoadFailed, Skeleton, SlowHint, StaleStrip, isStale, loadPhase, useSlowHint } from "./LoadStates";
import { bottomGap, decideFollow, isNearBottom, mayPinOnResize, messageLandingScrollTop } from "@/lib/chatScroll";
import type { NetFailure } from "@/lib/net";
import {
  ArrowLeft,
  Send,
  Paperclip,
  Mic,
  Play,
  Pause,
  Square,
  Film,
  Music2,
  Users,
  UserPlus,
  Search,
  Reply,
  Trash2,
  X,
  Check,
  CheckCheck,
  Eye,
  Lock,
  Pin,
  PinOff,
  ChevronRight,
  Trophy,
  Brain,
  BarChart3,
  CalendarDays,
  ArrowDown,
  Forward,
  Loader2,
  Store,
  ShieldAlert,
  Flag,
  Ban,
  MoreVertical,
  Pencil,
  Camera,
  Clock,
  AlertTriangle,
  Archive,
  Bell,
  BellOff,
  Star,
} from "lucide-react";
import type { Conversation, Message, User } from "./types";

// useLayoutEffect without the server-render warning: during a server render
// effects never run at all, so falling back to useEffect there is a no-op —
// and on a browser the landing scroll happens between the DOM commit and the
// paint, which is the only place it can be invisible.
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;
import { compressImageFile, makeCompressTracker, type CompressTracker } from "@/lib/compress";
import { emptyPickMessage, sniffMime } from "@/lib/pick-speech";
import {
  cacheGet,
  cacheSet,
  drainableItems,
  queueOfflineMessage,
  getOfflineOutbox,
  retryOutboxItem,
  removeOutboxItem,
  flushOfflineOutbox,
  OUTBOX_EVENT,
  type QueuedMessage,
} from "@/lib/offlineCache";
import { PENDING_CLAIM, deleteMediaBlob, mediaObjectUrl, setMediaRef, storeMediaBlob } from "@/lib/mediaBlobStore";
import { mediaKindForMime } from "@/lib/media-limits";
import { kindNoun, kindOfMime, undecodableMessage } from "@/lib/media-format";
import GroupInfoSheet from "./GroupInfoSheet";
import PollModal from "./PollModal";
import type { PollPlayInfo } from "./GroupPollManager";
import EventModal from "./EventModal";
import type { EventPlayInfo } from "./GroupEventManager";
import QuizGameModal from "./QuizGameModal";
import { MAX_CONTENT_CHARS, tooLongError } from "@/lib/content-limits";
import { useConfirm } from "./ConfirmSheet";
import type { ShowToast } from "./ToastLayer";

interface ListedGame {
  id: string;
  title: string;
  mode: string;
  status: string;
  start_time: number;
  ended_at: number;
  questions_count: number;
  player_count: number;
  winner_username: string;
  my_joined: boolean;
  my_score: number;
}

const QUICK_EMOJIS = ["❤️", "😂", "👍", "🔥", "😮"];

/**
 * One idempotency key per send attempt. The live POST and every offline
 * fallback it can fall into share the SAME key (see sendMessage): a response
 * lost after the server wrote the row must replay against that row, never
 * deliver a second copy under a fresh key.
 */
function mintClientId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `cid_${crypto.randomUUID()}`;
    }
  } catch {
    /* private-mode oddities: fall through */
  }
  return `cid_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}
/** WhatsApp allows editing your own message for ~15 minutes after sending. */
const EDIT_WINDOW_MS = 15 * 60 * 1000;

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/**
 * The list stamp answers "when?" the way a reader glances at it: a clock time for
 * today, "Yesterday" for yesterday, a weekday for the rest of this week, a date
 * after that. A raw clock time from three days ago makes the reader do calendar
 * arithmetic on every row of every glance at the list — which is exactly what the
 * message pane's day dividers already refuse to do. Calendar-day based, not a
 * rolling 24h window: 23:59 last night is "Yesterday" at 00:01, not "in 23 hours".
 * `nowMs` is injectable so the boundaries are testable.
 */
/**
 * A voice note's length the way the list shows it: "0:01", "1:05", "12:00", and
 * past an hour "1:00:00". Empty when there is nothing to time, so the label reads
 * "Voice message" rather than "Voice message ()".
 */
export type Typer = { name: string; mode: string };

/**
 * The header's typing line. A direct chat needs no name — there is only one
 * person it could be. A group does, because "typing…" with six people in the
 * room is a riddle. Recording outranks nothing here: the freshest heartbeat
 * wins at the query, and one line is all a header has.
 */
export function formatTyping(typers: Typer[] | null | undefined, isGroup: boolean): string {
  const first = (typers || [])[0];
  if (!first) return "";
  const doing = first.mode === "recording" ? "recording audio…" : "typing…";
  return isGroup && first.name ? `${first.name} is ${doing}` : doing;
}

export function fmtDuration(ms: number | null | undefined): string {
  const total = Math.max(0, Math.round(Number(ms || 0) / 1000));
  if (!total) return "";
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function fmtListStamp(ts: number, nowMs: number = Date.now()): string {
  const dayOf = (t: number) => {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  // Round, because a midnight-to-midnight gap across a DST change is 23 or 25
  // hours, and truncating that would call yesterday "today".
  const daysAgo = Math.round((dayOf(nowMs) - dayOf(ts)) / 86400000);
  if (daysAgo <= 0) return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (daysAgo === 1) return "Yesterday";
  if (daysAgo < 7) return new Date(ts).toLocaleDateString([], { weekday: "long" });
  return new Date(ts).toLocaleDateString([], { day: "2-digit", month: "2-digit", year: "numeric" });
}

function fmtDateLabel(ts: number, nowMs: number = Date.now()): string {
  const d = new Date(ts);
  const now = new Date(nowMs);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (target === today) return "Today";
  if (target === today - 86400000) return "Yesterday";
  return d.toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
}

/** WhatsApp lets you pick many items at once; cap the batch like it does. */
const MAX_ATTACH_PER_SEND = 30;

const fmtMMSS = (total: number) => `${Math.floor(total / 60)}:${String(Math.floor(total % 60)).padStart(2, "0")}`;

/**
 * The preview a queued photo or voice note wears while it waits.
 *
 * Read back out of the blob store rather than kept in a ref, because the whole
 * point of the store is that it outlives the component: after a refresh, a
 * browser restart or a device reboot the staged object URL is gone and the bytes
 * are not. The URL the store hands out is cached per record and revoked when the
 * record is deleted, so a waiting bubble is not a memory leak the size of a
 * photo. While it resolves — or if the browser dropped the payload — the bubble
 * shows the reserved box and the noun, which is a truth ("there is a photo
 * here") instead of a grey nothing.
 */
function QueuedMediaThumb({ item }: { item: QueuedMessage }) {
  const [url, setUrl] = useState<string | null>(null);
  const kind = mediaKindForMime(item.mediaMime) || "file";
  useEffect(() => {
    let alive = true;
    if (item.mediaBlobId) {
      void mediaObjectUrl(item.mediaBlobId).then((u) => {
        if (alive) setUrl(u);
      });
    } else if (item.mediaUrl) {
      // Already uploaded; offline this may well not load, and the box says so.
      setUrl(item.mediaUrl);
    }
    return () => {
      alive = false;
    };
  }, [item.mediaBlobId, item.mediaUrl]);

  if (!url) {
    return (
      <div className="mb-1 w-40 h-24 rounded-lg bg-emerald-700/60 flex items-center justify-center">
        <span className="text-[10px] font-bold text-emerald-100">{kindNoun(kind)}</span>
      </div>
    );
  }
  if (kind === "audio") {
    return <audio src={url} controls className="mb-1 h-9 w-56 max-w-full" />;
  }
  if (kind === "video") {
    return <video src={url} className="mb-1 max-h-40 w-full rounded-lg object-cover" muted playsInline />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={item.mediaName || "Queued photo"} className="mb-1 max-h-40 w-full rounded-lg object-cover" />;
}

export default function WhatsAppChat({
  me,
  dark,
  dataSaver,
  nowMs = Date.now(),
  conversations,
  conversationsLoading,
  conversationsFailure,
  activeConvId,
  setActiveConvId,
  messages,
  messagesLoading,
  messagesFailure,
  messagesLoadedFor,
  membersOnline,
  peerTyping,
  onTyping,
  onReloadConversations,
  onReloadMessages,
  onRequireLogin,
  onOpenProfile,
  showToast,
  onOpenStore,
  deepLink,
  onDeepLinkConsumed,
  notificationTarget,
}: {
  me: User | null;
  dark: boolean;
  dataSaver: boolean;
  /**
   * "Now" for the list-row stamps and the in-chat date dividers. Defaults to
   * the real clock; tests pin it so day boundaries are statements, not
   * weather — without it a rendered row stamps against whatever today is,
   * which is exactly why the row checks could never see the fixture's day.
   */
  nowMs?: number;
  conversations: Conversation[];
  /** True while the list is loading, cached or not — owned by ElskuApp's loader. */
  conversationsLoading: boolean;
  /** Why the last load produced nothing, or null when it didn't fail. */
  conversationsFailure: NetFailure | null;
  activeConvId: string | null;
  setActiveConvId: (id: string | null) => void;
  messages: Message[];
  messagesLoading: boolean;
  messagesFailure: NetFailure | null;
  /** Which conversation `messages` belongs to — see the pane's `wrongTarget`. */
  messagesLoadedFor: string | null;
  /** How many members are online right now, from the open chat's poll. */
  membersOnline?: number | null;
  /** Live heartbeats from the other side: composing text or holding the mic. */
  peerTyping?: Typer[] | null;
  /** Fire a typing heartbeat for the open conversation. Throttled inside. */
  onTyping?: (mode: "text" | "recording") => void;
  onReloadConversations: (opts?: { force?: boolean }) => void;
  onReloadMessages: (convId: string) => void;
  onRequireLogin: () => void;
  onOpenProfile?: (username: string) => void;
  onOpenStore?: (storeHandle?: string) => void;
  deepLink?: { kind: "poll" | "quiz" | "event"; id: string } | null;
  onDeepLinkConsumed?: () => void;
  /** One-shot notification navigation; a message id focuses that exact bubble. */
  notificationTarget?: { conversationId: string; messageId: string | null; requestId: number; loadComplete?: boolean } | null;
  // Widened so this pane can offer Undo on a toast, not just report a message.
  showToast: ShowToast;
}) {
  const [filter, setFilter] = useState("");
  const [chatFilter, setChatFilter] = useState<"all" | "unread" | "favorites" | "groups" | "archived">("all");
  const [selectedChatIds, setSelectedChatIds] = useState<string[]>([]);
  const MAX_CHAT_SELECTION = 50;
  const [chatActionsOpen, setChatActionsOpen] = useState(false);
  const [bulkChatBusy, setBulkChatBusy] = useState(false);
  const chatActionMenuRef = useRef<HTMLDivElement | null>(null);
  const longPressRef = useRef<{ id: string; x: number; y: number; timer: number } | null>(null);
  const suppressedRowClickRef = useRef<string | null>(null);
  const suppressClickTimerRef = useRef<number | null>(null);
  useEffect(() => {
    setSelectedChatIds([]);
    setChatActionsOpen(false);
  }, [me?.id]);
  useEffect(() => () => {
    if (longPressRef.current) window.clearTimeout(longPressRef.current.timer);
    if (suppressClickTimerRef.current !== null) window.clearTimeout(suppressClickTimerRef.current);
  }, []);
  useEffect(() => {
    if (!selectedChatIds.length && !chatActionsOpen) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (chatActionsOpen) setChatActionsOpen(false);
      else setSelectedChatIds([]);
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [selectedChatIds.length, chatActionsOpen]);
  useEffect(() => {
    if (!chatActionsOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (!chatActionMenuRef.current?.contains(e.target as Node)) setChatActionsOpen(false);
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [chatActionsOpen]);
  const [msgText, setMsgText] = useState("");
  /**
   * Per-conversation drafts. WhatsApp keeps what you were writing when you
   * switch chats and says "Draft:" on that row. This composer used to carry the
   * text straight into the NEXT chat's input instead — a half-written message
   * to one person sitting in another person's composer, one mis-tap from being
   * sent. The map holds this session's drafts; the cache holds them across a
   * restart, scoped per reader like the outbox, for shared phones.
   */
  const msgTextRef = useRef("");
  const draftsRef = useRef<Map<string, string>>(new Map());
  /** The conversation whose draft the composer is currently holding. */
  const draftHolderRef = useRef<string | null>(null);
  const draftKey = (convId: string) => `chatdraft_${me?.id || "anonymous"}_${convId}`;
  const readDraft = (convId: string): string => (me?.id ? String(cacheGet(draftKey(convId), "") || "") : "");
  const writeDraft = (convId: string, text: string) => {
    if (!me?.id) return;
    cacheSet(draftKey(convId), text.trim() ? text : "");
  };
  /** What a row owes the reader about an unwritten message in that chat. */
  const draftTextFor = (convId: string): string => {
    if (convId === activeConvId) return msgText.trim() ? msgText : "";
    const held = draftsRef.current.get(convId);
    if (held !== undefined) return held.trim() ? held : "";
    const stored = readDraft(convId);
    if (stored) draftsRef.current.set(convId, stored);
    return stored.trim() ? stored : "";
  };
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [selectedMsgId, setSelectedMsgId] = useState<string | null>(null);
  const [deleteTargetMsg, setDeleteTargetMsg] = useState<Message | null>(null);
  const [viewOnceMode, setViewOnceMode] = useState(false);
  const [viewOnceModal, setViewOnceModal] = useState<{ url: string; mime: string } | null>(null);
  // Media picked + uploaded but not sent yet. WhatsApp shows a preview with a
  // caption and the view-once toggle there — view-once exists for media only,
  // so the toggle lives on this strip and nowhere else.
  /** Picked but not sent. While `file` is set the `url` is a local object URL:
   *  the strip previews real bytes and cancelling costs nothing. Send uploads
   *  each file first, then sends what the upload returned. */
  const [pendingMedia, setPendingMedia] = useState<
    { url: string; mime: string; name: string; size: number; file: File | null; w: number; h: number; bg: string; lqip: string }[]
  >([]);
  const [uploadingAttach, setUploadingAttach] = useState(0);
  /** Compression of already-staged attachments, keyed by preview URL: the strip
   *  is staged from the original bytes at once, and the send waits for the
   *  smaller ones. */
  const compressTrackerRef = useRef<CompressTracker | null>(null);
  if (!compressTrackerRef.current) compressTrackerRef.current = makeCompressTracker();
  const compressTracker = compressTrackerRef.current;
  /** Attachments this browser could not decode, by object URL: the strip shows
   *  words where a thumbnail would have been. Bounded by the attachments in one
   *  send, and a stale url costs nothing because every pick gets a fresh one. */
  const [brokenThumbs, setBrokenThumbs] = useState<string[]>([]);
  useEffect(() => {
    for (const pm of pendingMedia) {
      if (pm.file && pm.url.startsWith("blob:")) URL.revokeObjectURL(pm.url);
    }
    setPendingMedia([]);
    setViewOnceMode(false);
    // Leaving the chat ends recording/review without sending anything.
    if (mrRef.current && mrRef.current.state !== "inactive") {
      stopModeRef.current = "discard";
      mrRef.current.stop();
    }
    setRecording(false);
    setRecSecs(0);
    if (recIntervalRef.current !== null) {
      clearInterval(recIntervalRef.current);
      recIntervalRef.current = null;
    }
    setVoiceDraft((d) => {
      if (d) URL.revokeObjectURL(d.url);
      return null;
    });
    setReviewPlaying(false);
    setReviewTime(0);
  }, [activeConvId]);
  const [forwardMsg, setForwardMsg] = useState<Message | null>(null);
  const [forwardTargets, setForwardTargets] = useState<string[]>([]);
  const [forwardFilter, setForwardFilter] = useState("");
  const [forwarding, setForwarding] = useState(false);
  // One idempotency key per (message, target chat) for the forward in progress,
  // held across attempts: a response lost mid-loop used to make the re-tap
  // deliver a second copy to every chat the first loop already reached. The
  // batch is keyed by message + targets, so a NEW forward intent mints fresh
  // keys and an honest re-forward still sends.
  const forwardKeysRef = useRef<{ key: string; ids: Map<string, string> } | null>(null);
  const [recording, setRecording] = useState(false);
  // Typing heartbeats, throttled: every keystroke must not become a POST. One
  // every 2s while the activity continues; the server-side ttl (6s) covers the
  // gap plus the reader's 3.5s poll.
  const typingSentAtRef = useRef<Record<string, number>>({});
  const onTypingRef = useRef(onTyping);
  onTypingRef.current = onTyping;
  const signalTyping = (mode: "text" | "recording") => {
    if (!me || !onTypingRef.current) return;
    const now = Date.now();
    if (now - (typingSentAtRef.current[mode] || 0) < 2000) return;
    typingSentAtRef.current[mode] = now;
    onTypingRef.current(mode);
  };
  // Holding the mic is a continuous activity, so it heartbeats on a timer for as
  // long as the recording runs — and stops the moment it ends, letting the ttl
  // retire the indicator on the other side.
  useEffect(() => {
    if (!recording) return;
    signalTyping("recording");
    const t = setInterval(() => signalTyping("recording"), 2000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording]);
  const [recSecs, setRecSecs] = useState(0);
  // WhatsApp's review sheet: stopped-but-kept recording awaiting play/resume/send.
  const [voiceDraft, setVoiceDraft] = useState<{ url: string; secs: number } | null>(null);
  const [reviewPlaying, setReviewPlaying] = useState(false);
  const [reviewTime, setReviewTime] = useState(0);
  const reviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const recIntervalRef = useRef<number | null>(null);
  const stopModeRef = useRef<"send" | "discard">("send");
  const [newChatModal, setNewChatModal] = useState<"dm" | "group" | null>(null);
  const [targetUsername, setTargetUsername] = useState("");
  const [groupTitle, setGroupTitle] = useState("");
  const [groupMembers, setGroupMembers] = useState("");
  const [followingList, setFollowingList] = useState<Array<{ id: string; username: string; display_name: string; avatar_url: string; verified?: number }>>([]);
  const [contactFilter, setContactFilter] = useState("");
  const [selectedGroupUsers, setSelectedGroupUsers] = useState<string[]>([]);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  // Safety actions: report the chat, or block the person you're talking to.
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [safetyBusy, setSafetyBusy] = useState(false);
  const [safetyNotice, setSafetyNotice] = useState("");
  const [reportingMsg, setReportingMsg] = useState<Message | null>(null);
  const [reportReason, setReportReason] = useState("");


  const [pinnedIdx, setPinnedIdx] = useState(0);
  const [highlightMsgId, setHighlightMsgId] = useState<string | null>(null);
  const [gameBanner, setGameBanner] = useState<ListedGame | null>(null);
  const [gameBannerDismissed, setGameBannerDismissed] = useState<string | null>(null);
  const [pollBanner, setPollBanner] = useState<PollPlayInfo | null>(null);
  const [pollBannerDismissed, setPollBannerDismissed] = useState<string | null>(null);
  const [pollOpen, setPollOpen] = useState(false);
  const [eventBanner, setEventBanner] = useState<EventPlayInfo | null>(null);
  const [eventBannerDismissed, setEventBannerDismissed] = useState<string | null>(null);
  const [eventOpen, setEventOpen] = useState(false);
  const deepLinkRef = useRef(deepLink || null);
  useEffect(() => {
    deepLinkRef.current = deepLink || null;
  }, [deepLink]);
  const [quizOpen, setQuizOpen] = useState(false);
  const [initialUnreadFor, setInitialUnreadFor] = useState<{ conversationId: string; count: number } | null>(null);
  const [notificationUnreadSnapshot, setNotificationUnreadSnapshot] = useState<{ requestId: number; count: number } | null>(null);

  const [followingLoading, setFollowingLoading] = useState(false);
  const [followingError, setFollowingError] = useState("");
  const [followingReloadKey, setFollowingReloadKey] = useState(0);

  useEffect(() => {
    if (!newChatModal) return;
    let cancelled = false;
    setFollowingLoading(true);
    setFollowingError("");
    fetch("/api/users/me/following", { cache: "no-store", credentials: "same-origin" })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Could not load people you follow (${r.status})`);
        const d = await r.json();
        if (!cancelled) setFollowingList(Array.isArray(d.following) ? d.following : []);
      })
      .catch((err: Error) => {
        if (!cancelled) setFollowingError(err.message || "Could not load people you follow");
      })
      .finally(() => {
        if (!cancelled) setFollowingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [newChatModal, followingReloadKey]);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const mrRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  // WhatsApp opens an ordinary chat with unreads AT the first unread message,
  // otherwise at the bottom. A notification can request another landing in the
  // already-open conversation, so that request has its own one-shot record.
  const initialScrollDoneFor = useRef<string | null>(null);
  const notificationLandingDoneRef = useRef<number | null>(null);
  const skipFollowScrollRef = useRef(false);
  const jumpVisibleRef = useRef(false);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  /**
   * The reader's distance from the newest message, measured at the last moment
   * they moved — never during a commit that is appending messages. Everything
   * that decides whether the reader may be moved reads this one number through
   * `isNearBottom`, so the pill showing and the thread following are the same
   * fact seen twice and cannot contradict each other (src/lib/chatScroll.ts).
   */
  const bottomGapRef = useRef(0);
  /** Message count per conversation, so "what arrived" is a diff, not a guess. */
  const seenCountRef = useRef<{ convId: string; n: number } | null>(null);
  /** Arrivals the reader has not been taken to: the count on the jump pill. */
  const [newArrivals, setNewArrivals] = useState(0);
  const newArrivalsRef = useRef(0);

  useEffect(() => {
    // A new conversation is a new reader position: the old thread's gap and its
    // uncounted arrivals belong to somebody else's screen now.
    seenCountRef.current = null;
    bottomGapRef.current = 0;
    newArrivalsRef.current = 0;
    setNewArrivals(0);
    // `initialScrollDoneFor` is deliberately NOT cleared here, and clearing it
    // was a live yank. It already stores WHICH conversation landed, so nulling it
    // adds nothing — but this effect is passive and the landing is a layout
    // effect, so on mount the order was: land, then null the record of having
    // landed. The next commit (the first 3.5s poll) found no landing on record
    // and landed AGAIN, scrolling the reader to the bottom — or back to the first
    // unread — three and a half seconds after they had opened the chat and
    // settled wherever they were. A record that says "landed for c1" needs no
    // reset when c1 is still open, and is already stale the moment another
    // conversation is.
  }, [activeConvId]);

  useEffect(() => {
    msgTextRef.current = msgText;
  }, [msgText]);

  // Keep the leaving chat's draft, restore the entering chat's. Without this
  // the composer's text followed the reader into the next conversation — a
  // message to one person waiting in another person's input box — and with it,
  // switching chats costs nothing and the row says what is waiting.
  useEffect(() => {
    const prev = draftHolderRef.current;
    if (prev && prev !== activeConvId) {
      const t = msgTextRef.current;
      if (t.trim()) draftsRef.current.set(prev, t);
      else draftsRef.current.delete(prev);
      writeDraft(prev, t);
    }
    draftHolderRef.current = activeConvId;
    if (!activeConvId) {
      setMsgText("");
      return;
    }
    const held = draftsRef.current.get(activeConvId);
    setMsgText(held !== undefined ? held : readDraft(activeConvId));
    // writeDraft/readDraft are identities over refs and props; the only input
    // that matters here is which conversation is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConvId]);

  // The cache trails the composer by a beat so a draft survives the app being
  // killed, not only a switch; the switch itself writes immediately.
  useEffect(() => {
    if (!activeConvId) return;
    const t = window.setTimeout(() => writeDraft(activeConvId, msgTextRef.current), 600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgText, activeConvId]);

  const scrollToBottom = useCallback(() => {
    const el = messagesContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      // Synchronously, because the scroll event lands a frame later and a poll
      // arriving in between must not find a stale "scrolled up" gap here.
      bottomGapRef.current = 0;
    } else {
      bottomRef.current?.scrollIntoView({ behavior: "auto" });
      bottomGapRef.current = 0;
    }
  }, []);

  // Keep the last message visible whenever the thread resizes (Android keyboard
  // opening/closing) — but ONLY while the reader is already at the bottom.
  // Unguarded, this was a second yank: an image decoding three screens above a
  // reading reader resized the thread and dragged them to the newest message.
  useEffect(() => {
    const el = messagesContainerRef.current;
    if (!el || !activeConvId || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (initialScrollDoneFor.current !== activeConvId) return;
      if (!mayPinOnResize(bottomGapRef.current)) return;
      el.scrollTop = el.scrollHeight;
      bottomGapRef.current = 0;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeConvId]);

  const swipeStartXRef = useRef<number | null>(null);
  const [swipingMsg, setSwipingMsg] = useState<{ id: string; dx: number } | null>(null);

  // Lock the mobile chat to the visible viewport while the keyboard is open.
  // NOTE: intentionally no setState here — re-rendering the thread on every visualViewport
  // scroll frame while the keyboard animates made taps/keystrokes feel dead on Android.
  useEffect(() => {
    if (!activeConvId || typeof window === "undefined") return;
    if (window.innerWidth >= 640) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const vv = window.visualViewport;
    const onViewportChange = () => {
      if (initialScrollDoneFor.current !== activeConvId) return;
      // The keyboard opening is a resize, and a reader parked in history must
      // survive it where they are. The gap in hand was measured before the
      // viewport shrank, so it says where the reader CHOSE to be — which is the
      // question, rather than the geometry the keyboard just created.
      if (!mayPinOnResize(bottomGapRef.current)) return;
      scrollToBottom();
    };
    vv?.addEventListener("resize", onViewportChange);
    window.addEventListener("resize", onViewportChange);
    return () => {
      document.body.style.overflow = prevOverflow;
      vv?.removeEventListener("resize", onViewportChange);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [activeConvId, scrollToBottom]);

  // "Online" is no longer decided here: the server stamps peer_online with its
  // own clock (the same one that ages the heartbeat), so a phone whose clock
  // drifts cannot disagree with the list row's dot or the group header's count.
  // This formats only the offline half — how long ago they were here.
  const formatLastSeen = (ts?: number) => {
    if (!ts) return "";
    const diffMs = Math.max(0, Date.now() - ts);
    const mins = Math.floor(diffMs / 60000);
    if (mins < 60) return `last seen ${mins}m ago`;
    const d = new Date(ts);
    const now = new Date();
    const timeStr = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (d.toDateString() === now.toDateString()) return `last seen today at ${timeStr}`;
    return `last seen ${d.toLocaleDateString([], { month: "short", day: "numeric" })} at ${timeStr}`;
  };

  const activeConv = conversations.find((c) => c.id === activeConvId) || null;
  const activeNotificationTarget = notificationTarget?.conversationId === activeConvId ? notificationTarget : null;
  const initialUnreadCount = activeNotificationTarget
    ? notificationUnreadSnapshot?.requestId === activeNotificationTarget.requestId
      ? notificationUnreadSnapshot.count
      : Number(activeConv?.unread_count || 0)
    : initialUnreadFor?.conversationId === activeConvId
      ? initialUnreadFor.count
      : Number(activeConv?.unread_count || 0);
  const typingLabel = formatTyping(peerTyping, Boolean(activeConv?.is_group));

  const submitReport = useCallback(
    async (targetType: "message" | "conversation", targetId: string, reason: string) => {
      setSafetyBusy(true);
      setSafetyNotice("");
      try {
        const res = await fetch("/api/reports", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ target_type: targetType, target_id: targetId, reason }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          setSafetyNotice(d.error || "Could not send the report. Please try again.");
          return false;
        }
        setSafetyNotice("Report sent — our team will review it. Thank you.");
        return true;
      } catch {
        setSafetyNotice("Network error — the report wasn't sent.");
        return false;
      } finally {
        setSafetyBusy(false);
      }
    },
    []
  );

  const confirm = useConfirm();

  /**
   * Undo lifts the block by calling the same toggle endpoint again. It cannot
   * restore the follow — blocking deletes it in both directions server-side and
   * nothing puts it back — which is exactly what the confirmation says before
   * the member commits. Undo covers the mistake it can actually reach.
   */
  const undoBlock = useCallback(
    async (username: string) => {
      setSafetyBusy(true);
      try {
        const res = await fetch(`/api/users/${encodeURIComponent(username)}/block`, { method: "POST" });
        const d = await res.json().catch(() => ({}));
        setSafetyNotice(
          res.ok && !d.blocked
            ? `Undone — @${username} can message you again. Following them again is up to you.`
            : "Network error — nothing changed."
        );
      } catch {
        setSafetyNotice("Network error — nothing changed.");
      } finally {
        setSafetyBusy(false);
      }
    },
    []
  );

  const blockPeer = useCallback(async () => {
    const username = activeConv?.peer_username;
    if (!username) return;
    // Blocking is only PARTLY reversible, so it asks first and says exactly what
    // is lost: the block can be lifted, the follow cannot. It used to fire on
    // the first tap of a rose button.
    const ok = await confirm({
      title: `Block @${username}?`,
      body: "They won't be able to message you and you won't see their messages. Blocking also removes the follow between you, and unblocking does not put it back.",
      confirmLabel: "Block",
      cancelLabel: "Not now",
      tone: "danger",
      icon: <Ban className="w-4 h-4" />,
    });
    if (!ok) return;
    setSafetyBusy(true);
    setSafetyNotice("");
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(username)}/block`, { method: "POST" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSafetyNotice(d.error || "Could not block this user.");
        return;
      }
      setSafetyNotice(
        d.blocked
          ? `@${username} is blocked — they can't message you and you won't see their messages.`
          : `@${username} is unblocked.`
      );
      if (d.blocked) {
        showToast(`@${username} blocked`, {
          action: { label: "Undo", onClick: () => void undoBlock(username) },
        });
      }
    } catch {
      setSafetyNotice("Network error — nothing changed.");
    } finally {
      setSafetyBusy(false);
    }
  }, [activeConv, confirm, showToast, undoBlock]);
  // Strict numeric coercion: i_am_admin is 0/1 from the API — never treat a stray
  // "0" (string) as truthy, or non-admins would see pin/unpin controls.
  const isGroupAdmin = Boolean(activeConv?.is_group) && Number(activeConv?.i_am_admin || 0) === 1;

  // Poll the group's quiz games so the banner reflects live / starting soon / just ended
  useEffect(() => {
    if (!activeConvId || !activeConv?.is_group || !me) {
      setGameBanner(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/group-games?conversation_id=${encodeURIComponent(activeConvId)}`);
        if (!res.ok) return;
        const data = await res.json();
        const list = (data.games || []) as ListedGame[];
        const live = list.find((g) => g.status === "live");
        const sched = list.filter((g) => g.status === "scheduled").sort((a, b) => a.start_time - b.start_time)[0];
        const ended = list.filter((g) => g.status === "ended" && Date.now() - Number(g.ended_at || 0) < 60 * 60 * 1000)[0];
        const pick = live || sched || ended || null;
        const dl = deepLinkRef.current;
        if (dl?.kind === "quiz") {
          const target = list.find((x) => x.id === dl.id);
          if (target && !cancelled) {
            setGameBanner(target);
            setGameBannerDismissed(null);
            setQuizOpen(true);
            onDeepLinkConsumed?.();
          }
        } else if (!cancelled) {
          setGameBanner(pick);
        }
      } catch {
        // offline
      }
    };
    void load();
    const t = window.setInterval(load, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [activeConvId, activeConv?.is_group, me]);

  // Polls get the same treatment: live first, then the next scheduled, then a fresh result
  useEffect(() => {
    if (!activeConvId || !activeConv?.is_group || !me) {
      setPollBanner(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/group-polls?conversation_id=${encodeURIComponent(activeConvId)}`);
        if (!res.ok) return;
        const data = await res.json();
        const list = (data.polls || []) as PollPlayInfo[];
        const live = list.find((p) => p.status === "live");
        const sched = list.filter((p) => p.status === "scheduled").sort((a, b) => a.start_time - b.start_time)[0];
        const closed = list.filter((p) => p.status === "closed" && Date.now() - Number(p.end_time || 0) < 60 * 60 * 60 * 1000)[0];
        const pick = live || sched || closed || null;
        const dl = deepLinkRef.current;
        if (dl?.kind === "poll") {
          const target = list.find((x) => x.id === dl.id);
          if (target && !cancelled) {
            setPollBanner(target);
            setPollBannerDismissed(null);
            setPollOpen(true);
            onDeepLinkConsumed?.();
          }
        } else if (!cancelled) {
          setPollBanner(pick);
        }
      } catch {
        // offline
      }
    };
    void load();
    const t = window.setInterval(load, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [activeConvId, activeConv?.is_group, me]);

  // Events: tickets on sale first, then the next scheduled one
  useEffect(() => {
    if (!activeConvId || !activeConv?.is_group || !me) {
      setEventBanner(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/group-events?conversation_id=${encodeURIComponent(activeConvId)}`);
        if (!res.ok) return;
        const data = await res.json();
        const list = (data.events || []) as EventPlayInfo[];
        const open = list.find((e) => e.sales_open);
        const sched = list.filter((e) => e.status === "scheduled").sort((a, b) => a.start_time - b.start_time)[0];
        const pick = open || sched || null;
        const dl = deepLinkRef.current;
        if (dl?.kind === "event") {
          const target = list.find((x) => x.id === dl.id);
          if (target && !cancelled) {
            setEventBanner(target);
            setEventBannerDismissed(null);
            setEventOpen(true);
            onDeepLinkConsumed?.();
          }
        } else if (!cancelled) {
          setEventBanner(pick);
        }
      } catch {
        // offline
      }
    };
    void load();
    const t = window.setInterval(load, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [activeConvId, activeConv?.is_group, me]);

  const pinnedMessages = React.useMemo(
    () =>
      Boolean(activeConv?.is_group)
        ? messages
            .filter((m) => Number(m.pinned_at) > 0 && !m.is_deleted && Number(m.is_system) !== 1)
            .sort((a, b) => Number(b.pinned_at) - Number(a.pinned_at))
        : [],
    [messages, activeConv?.is_group]
  );
  const currentPin = pinnedMessages[Math.min(pinnedIdx, Math.max(0, pinnedMessages.length - 1))] || null;

  const togglePin = async (messageId: string, currentlyPinned: boolean) => {
    if (!activeConvId) return;
    try {
      const res = await fetch(`/api/conversations/${activeConvId}/messages`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: currentlyPinned ? "unpin" : "pin", message_id: messageId }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not update pin");
        return;
      }
      showToast(currentlyPinned ? "Message unpinned" : "Message pinned");
      onReloadMessages(activeConvId);
    } catch {
      showToast("Network error — pin not changed");
    }
  };

  const scrollToMessage = (mid: string) => {
    const el = document.getElementById(`msg-${mid}`);
    if (!el) {
      showToast("Pinned message is older than what is loaded");
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightMsgId(mid);
    window.setTimeout(() => setHighlightMsgId(null), 1800);
  };

  const playGame = async (game: ListedGame) => {
    // Ended/cancelled quizzes only show results — the join endpoint rejects them.
    if (game.status === "scheduled" || game.status === "live") {
      try {
        await fetch(`/api/group-games/${game.id}/join`, { method: "POST" });
      } catch {
        // open the modal anyway — it shows the live state either way
      }
    }
    setGameBannerDismissed(null);
    setGameBanner(game);
    setQuizOpen(true);
  };

  const joinAndPlay = async () => {
    if (!gameBanner) return;
    await playGame(gameBanner);
  };

  const playPoll = (poll: PollPlayInfo) => {
    setPollBannerDismissed(null);
    setPollBanner(poll);
    setPollOpen(true);
  };

  const openEvent = (event: EventPlayInfo) => {
    setEventBannerDismissed(null);
    setEventBanner(event);
    setEventOpen(true);
  };

  // What an arriving message may do to the reader's position. The policy is not
  // here: it lives in src/lib/chatScroll.ts where a test can drive it, because
  // `react-dom/server` cannot lay out a scroller and a component test could only
  // ever prove the JSX exists.
  //
  // Before this, the effect followed "the message count changed" unconditionally,
  // so the 3.5s poll dragged a reader out of last Tuesday's history to the newest
  // message every few seconds — mid-sentence, with no way to hold your place.
  useEffect(() => {
    // No open conversation, no reader to place. The landing cannot have happened
    // without one either, so nothing is owed when this returns early.
    if (!activeConvId) return;
    // The commit that LANDED this chat already placed the reader where they
    // should start (first unread, else the bottom); following on that same commit
    // would smooth-scroll over the landing — exactly the entry scroll people hate.
    // Consumed on EVERY run, including one where nothing arrived: the landing
    // commit usually adds no messages, and a flag left set would swallow the
    // first real arrival — no follow, no pill, a message nobody can see.
    const isLandingCommit = skipFollowScrollRef.current;
    if (isLandingCommit) skipFollowScrollRef.current = false;

    // Diff, not a guess: how many messages this commit added, and whose they are.
    // A thread that shrank (a deletion) rebaselines and does nothing.
    const prev = seenCountRef.current;
    const baseline = prev && prev.convId === activeConvId ? prev.n : messages.length;
    seenCountRef.current = { convId: activeConvId, n: messages.length };
    const addedCount = messages.length - baseline;
    if (addedCount <= 0) return;
    const added = messages.slice(baseline).map((m) => ({
      mine: Boolean(me?.id) && m.sender_id === me?.id,
      system: Number(m.is_system) === 1,
    }));

    const decision = decideFollow({
      // Measured before these messages were appended: measuring now would count
      // the new content and badge a reader who was parked at the bottom.
      gapBefore: bottomGapRef.current,
      added,
      landed: initialScrollDoneFor.current === activeConvId,
      isLandingCommit,
    });

    if (decision.follow) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
      bottomGapRef.current = 0;
      if (newArrivalsRef.current !== 0) {
        newArrivalsRef.current = 0;
        setNewArrivals(0);
      }
    }
    if (decision.badge > 0) {
      newArrivalsRef.current += decision.badge;
      setNewArrivals(newArrivalsRef.current);
      // The pill is the reader's only way back, and arrivals are exactly the case
      // where it must be on screen even if their last scroll was a small one.
      if (!jumpVisibleRef.current) {
        jumpVisibleRef.current = true;
        setShowJumpBottom(true);
      }
    }
  }, [messages, activeConvId, me]);

  // Land before paint so the first frame is already at its destination. An
  // ordinary chat opens at the first unread message (or the bottom); a message
  // notification has a stronger destination and centers that exact bubble in
  // the scroll viewport, which ends above the fixed composer.
  useBeforePaint(() => {
    if (!activeConvId) return;
    if (activeNotificationTarget && !activeConv && conversationsLoading) return;
    if (
      activeNotificationTarget &&
      notificationUnreadSnapshot?.requestId !== activeNotificationTarget.requestId &&
      (activeConv || !conversationsLoading)
    ) {
      // Capture the unread boundary before the first messages GET advances the
      // read cursor; subsequent conversation-list polls must not erase the
      // divider from the landing the reader just opened.
      setNotificationUnreadSnapshot({
        requestId: activeNotificationTarget.requestId,
        count: Number(activeConv?.unread_count || 0),
      });
    }
    if (messages.length === 0) return;

    const isFreshNotificationOpen = Boolean(
      activeNotificationTarget && notificationLandingDoneRef.current !== activeNotificationTarget.requestId
    );
    if (isFreshNotificationOpen && activeNotificationTarget?.messageId) {
      const target = messages.find((message) => message.id === activeNotificationTarget.messageId);
      if (!target) {
        // The first cached window may not contain an older notification target.
        // Wait for the authorized `?around=` read before falling back to the
        // normal unread/bottom landing — including when this is an already-open
        // chat, whose old messages are present before the fetch effect can start.
        if (!activeNotificationTarget.loadComplete || messagesLoading || messagesLoadedFor !== activeConvId) return;
      } else {
        const el = document.getElementById(`msg-${activeNotificationTarget.messageId}`);
        const container = messagesContainerRef.current;
        if (!el || !container) return;
        const containerRect = container.getBoundingClientRect();
        const targetRect = el.getBoundingClientRect();
        container.scrollTop = messageLandingScrollTop({
          currentScrollTop: container.scrollTop,
          containerHeight: container.clientHeight,
          messageTop: targetRect.top - containerRect.top,
          messageHeight: targetRect.height || el.offsetHeight,
          alignment: "center",
        });
        notificationLandingDoneRef.current = activeNotificationTarget.requestId;
        initialScrollDoneFor.current = activeConvId;
        skipFollowScrollRef.current = true;
        bottomGapRef.current = bottomGap(container);
        setHighlightMsgId(activeNotificationTarget.messageId);
        window.setTimeout(() => {
          setHighlightMsgId((current) => current === activeNotificationTarget.messageId ? null : current);
        }, 1800);
        return;
      }
    }

    // A notification can intentionally re-land an already-open conversation;
    // an ordinary poll or render still lands each conversation only once.
    if (!isFreshNotificationOpen && initialScrollDoneFor.current === activeConvId) return;
    if (isFreshNotificationOpen && activeNotificationTarget) {
      notificationLandingDoneRef.current = activeNotificationTarget.requestId;
    }
    initialScrollDoneFor.current = activeConvId;
    skipFollowScrollRef.current = true;
    if (initialUnreadCount > 0) {
      let remaining = initialUnreadCount;
      let firstUnreadIdx = -1;
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].sender_id !== me?.id && Number(messages[i].is_system) !== 1) {
          firstUnreadIdx = i;
          remaining--;
          if (remaining <= 0) break;
        }
      }
      if (firstUnreadIdx >= 0) {
        const el = document.getElementById(`msg-${messages[firstUnreadIdx].id}`);
        const container = messagesContainerRef.current;
        if (el && container) {
          const containerRect = container.getBoundingClientRect();
          const targetRect = el.getBoundingClientRect();
          container.scrollTop = messageLandingScrollTop({
            currentScrollTop: container.scrollTop,
            containerHeight: container.clientHeight,
            messageTop: targetRect.top - containerRect.top,
            messageHeight: targetRect.height || el.offsetHeight,
            alignment: "top",
          });
          // Record this synchronously: a poll arriving before the scroll event
          // must not mistake the deliberate unread landing for the bottom.
          bottomGapRef.current = bottomGap(container);
          return;
        }
      }
    }
    scrollToBottom();
  }, [
    messages,
    activeConvId,
    activeConv,
    activeNotificationTarget,
    conversationsLoading,
    initialUnreadCount,
    notificationUnreadSnapshot?.requestId,
    messagesLoading,
    messagesLoadedFor,
    me,
    scrollToBottom,
  ]);

  if (!me) {
    return (
      <div className={`rounded-2xl border p-8 text-center space-y-3 ${"bg-white border-zinc-200 dark:bg-zinc-900 dark:border-zinc-800"}`}>
        <Lock className="w-8 h-8 mx-auto text-emerald-400" />
        <h3 className="font-bold text-base">Elsku Chat</h3>
        <p className="text-xs text-zinc-400">Sign in with Google to message friends, share photos &amp; voice notes, and create group chats.</p>
        <button onClick={onRequireLogin} className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">
          Sign in to Chat
        </button>
      </div>
    );
  }

  const sendBusyRef = useRef(false);

  /**
   * Keep bytes on the phone, then queue the message that carries them.
   *
   * One place for both, because the rules must not differ between a photo and a
   * voice note: store first, queue second, claim the bytes for the queue item,
   * and if either step refuses, say so and keep the draft. A stored blob whose
   * queue row could not be written is deleted again — otherwise it is an orphan
   * nobody can see, retry or reclaim.
   */
  const queueMediaOffline = async (opts: {
    blob: Blob;
    mime: string;
    name: string;
    purpose: string;
    content?: string;
    w?: number;
    h?: number;
    bg?: string;
    lqip?: string;
    viewOnce?: boolean;
  }): Promise<boolean> => {
    if (!activeConvId) return false;
    const stored = await storeMediaBlob({
      blob: opts.blob,
      mime: opts.mime,
      name: opts.name,
      purpose: opts.purpose,
      w: opts.w || 0,
      h: opts.h || 0,
      bg: opts.bg || "",
      lqip: opts.lqip || "",
      ownerId: me?.id || "",
      // Claimed before the queue row exists: an unclaimed record is an orphan,
      // and another tab draining under storage pressure may legally free one.
      ref: PENDING_CLAIM,
    });
    if (!stored.ok) {
      showToast(stored.reason || "This phone can't keep that offline — send it while you have a connection. Your draft is kept here.");
      return false;
    }
    const queued = queueOfflineMessage({
      conversationId: activeConvId,
      content: opts.content || "",
      replyToId: replyTo?.id || null,
      ownerId: me?.id || "",
      viewOnce: Boolean(opts.viewOnce),
      media: { blobId: stored.id, mime: opts.mime, name: opts.name, size: stored.size },
    });
    if (!queued) {
      void deleteMediaBlob(stored.id);
      showToast("Phone storage is full — the message couldn't be saved offline. Your draft is kept here.");
      return false;
    }
    void setMediaRef(stored.id, queued.id);
    return true;
  };

  const sendMessage = async (payload: { content?: string; media_url?: string; media_mime?: string }) => {
    if (!activeConvId) return false;
    // Minted before ANY branch: the live POST below carries this key, and if
    // the response dies after the server wrote the row, whichever fallback
    // queues the retry reuses it — the drain replays against the existing
    // row instead of delivering a twin.
    const clientId = mintClientId();
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      // Offline is a state with its own rules, not a failure. Everything joins
      // the persistent outbox and appears in the thread at once as a waiting
      // bubble — text, and media whose bytes are already on the server, because
      // a `media_url` here means the upload landed and only the SEND is offline.
      // Media whose bytes are still local never reaches this function: it is
      // stored and queued by queueMediaOffline before any request is attempted.
      if (!payload.content && !payload.media_url) return false;
      const queued = queueOfflineMessage({
        conversationId: activeConvId,
        content: payload.content || "",
        replyToId: replyTo?.id || null,
        ownerId: me?.id || "",
        clientId,
        viewOnce: Boolean(payload.media_url && viewOnceMode),
        media: payload.media_url ? { url: payload.media_url, mime: payload.media_mime || "" } : null,
      });
      if (!queued) {
        showToast("Phone storage is full — the message couldn't be saved offline. Your draft is kept here.");
        return false;
      }
      setMsgText("");
      setReplyTo(null);
      if (payload.media_url && viewOnceMode) setViewOnceMode(false);
      showToast(
        payload.media_url
          ? "Saved offline — it will send when you're back online"
          : "Saved offline — will send automatically when back online"
      );
      return true;
    }
    try {
      const res = await fetch(`/api/conversations/${activeConvId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          client_id: clientId,
          view_once: payload.media_url && viewOnceMode ? true : undefined,
          reply_to_id: replyTo?.id || null,
        }),
      });
      if (res.ok) {
        setMsgText("");
        setReplyTo(null);
        if (payload.media_url && viewOnceMode) setViewOnceMode(false);
        onReloadMessages(activeConvId);
        // A periodic list request may still be reading the pre-send state. Do
        // not let the loader's in-flight guard silently drop the refresh that
        // makes this message the row preview.
        onReloadConversations({ force: true });
        return true;
      } else {
        const d = await res.json().catch(() => ({}));
        showToast(d.error || "Failed to send");
      }
    } catch {
      // The link died mid-send. Text queues exactly like the offline case, and
      // so does media that already uploaded: the bytes are on the server, so the
      // queue carries the asset URL and the retry costs a request, never a
      // second upload on somebody's capped plan.
      if (payload.media_url) {
        const queuedMedia = queueOfflineMessage({
          conversationId: activeConvId,
          content: payload.content || "",
          replyToId: replyTo?.id || null,
          ownerId: me?.id || "",
          clientId,
          viewOnce: Boolean(viewOnceMode),
          media: { url: payload.media_url, mime: payload.media_mime || "" },
        });
        if (!queuedMedia) {
          showToast("Connection dropped and this phone couldn't keep the message — nothing was sent. Your photo is still staged here.");
          return false;
        }
        setMsgText("");
        setReplyTo(null);
        if (viewOnceMode) setViewOnceMode(false);
        showToast("Connection dropped — queued, and it will send when you're back online");
        return true;
      }
      if (!payload.content) return false;
      const queued = queueOfflineMessage({
        conversationId: activeConvId,
        content: payload.content,
        replyToId: replyTo?.id || null,
        ownerId: me?.id || "",
        clientId,
      });
      if (!queued) {
        showToast("Phone storage is full — the message couldn't be queued. Your draft is kept here.");
        return false;
      }
      setMsgText("");
      setReplyTo(null);
      showToast("Network unavailable — queued to send when online");
      return true;
    }
  };

  // Your own queued words, rendered as bubbles from the moment of the tap: the
  // offline-first contract is immediate reflection, not a toast and a prayer.
  // The list re-reads itself on every outbox mutation (queue, flush, retry,
  // delete) through the shared event, in every open tab.
  const [outboxItems, setOutboxItems] = useState<QueuedMessage[]>([]);
  const refreshOutbox = useCallback(() => {
    // Scoped by conversation AND by owner: on a shared phone, one member's
    // unsent words — and now their unsent photos — are not another's to read,
    // retry or delete.
    setOutboxItems(
      drainableItems(getOfflineOutbox(), me?.id || "").filter((i) => i.conversationId === activeConvId)
    );
  }, [activeConvId, me?.id]);
  useEffect(() => {
    refreshOutbox();
    window.addEventListener(OUTBOX_EVENT, refreshOutbox);
    return () => window.removeEventListener(OUTBOX_EVENT, refreshOutbox);
  }, [refreshOutbox]);

  const [editingMsg, setEditingMsg] = useState<Message | null>(null);

  const saveEdit = async () => {
    if (!activeConvId || !editingMsg) return;
    const content = msgText.trim();
    if (!content) {
      showToast("Edited message can't be empty");
      return;
    }
    if (content.length > MAX_CONTENT_CHARS) {
      showToast(tooLongError(content.length));
      return;
    }
    try {
      const res = await fetch(`/api/conversations/${activeConvId}/messages/${editingMsg.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (res.ok) {
        setEditingMsg(null);
        setMsgText("");
        onReloadMessages(activeConvId);
        onReloadConversations();
      } else {
        const d = await res.json().catch(() => ({}));
        showToast(d.error || "Failed to edit message");
      }
    } catch {
      showToast("Network error");
    }
  };

  // Leaving a chat abandons any in-progress edit (the draft would leak across chats)
  useEffect(() => {
    setEditingMsg(null);
  }, [activeConvId]);

  const deleteMessageWithScope = async (messageId: string, scope: "me" | "everyone") => {
    if (!activeConvId) return;
    try {
      const res = await fetch(`/api/conversations/${activeConvId}/messages`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_id: messageId, scope }),
      });
      if (res.ok) {
        setDeleteTargetMsg(null);
        setSelectedMsgId(null);
        onReloadMessages(activeConvId);
        onReloadConversations();
      } else {
        const d = await res.json().catch(() => ({}));
        showToast(d.error || "Failed to delete message");
      }
    } catch {
      showToast("Network error");
    }
  };

  const openViewOnce = async (m: Message) => {
    if (!activeConvId) return;
    if (m.sender_id === me.id) {
      showToast("View once media can only be opened by the recipient");
      return;
    }
    if (Number(m.view_once_opened_at || 0) > 0) return;
    try {
      const res = await fetch(`/api/conversations/${activeConvId}/messages/${m.id}/view`, {
        method: "POST",
      });
      if (res.ok) {
        const d = await res.json();
        setViewOnceModal({ url: d.media_url, mime: d.media_mime || "" });
        onReloadMessages(activeConvId);
      } else {
        const d = await res.json().catch(() => ({}));
        showToast(d.error || "Already opened");
        onReloadMessages(activeConvId);
      }
    } catch {
      showToast("Network error");
    }
  };

  // Single entry point for sending the current draft (tap Send, Enter key, or Gboard send key)
  const submitDraft = async () => {
    // A second tap mid-flight must not fire a second send: on a laggy link the
    // first request can look frozen while it is still in the air, and the
    // duplicate would land in your friend's chat twice.
    if (sendBusyRef.current) return;
    sendBusyRef.current = true;
    try {
    if (editingMsg) {
      void saveEdit();
      return;
    }
    if (pendingMedia.length) {
      const items = pendingMedia;
      const caption = msgText;
      // The strip is staged before compression so it appears at once; the send is
      // where the smaller bytes are needed, so this is where it waits. settle()
      // cannot reject, and a compression that failed is absent from the map, which
      // leaves the original staged bytes going up.
      const compressed = await compressTracker.settle();
      const bytesFor = (item: (typeof items)[number]): File | null => compressed.get(item.url) || item.file;
      // Offline, the commit point is the phone's storage rather than the
      // network. Every staged byte goes to IndexedDB and every message goes to
      // the queue, in the order they were attached, and the thread shows a
      // waiting bubble for each one immediately — the offline-first contract is
      // reflection at the moment of the tap, not a toast and a prayer. Slides
      // that already uploaded keep their asset URL, so nothing is paid twice.
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        if (!activeConvId) return;
        const stillStaged: typeof items = [];
        let queuedAny = false;
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const isCaption = i === 0 ? caption : "";
          const isViewOnce = viewOnceMode && i === 0;
          const bytes = bytesFor(item);
          const ok = bytes
            ? await queueMediaOffline({
                blob: bytes,
                mime: bytes.type || item.mime,
                name: item.name,
                purpose: item.mime.startsWith("audio/") ? "voice" : "chat",
                content: isCaption,
                w: item.w,
                h: item.h,
                bg: item.bg,
                lqip: item.lqip,
                viewOnce: isViewOnce,
              })
            : Boolean(
                queueOfflineMessage({
                  conversationId: activeConvId,
                  content: isCaption,
                  replyToId: replyTo?.id || null,
                  ownerId: me?.id || "",
                  viewOnce: isViewOnce,
                  media: { url: item.url, mime: item.mime, name: item.name, size: item.size },
                })
              );
          if (!ok) {
            // queueMediaOffline has already said why. What was not queued stays
            // staged — a refusal is never a deletion.
            stillStaged.push(...items.slice(i));
            break;
          }
          if (item.url.startsWith("blob:")) URL.revokeObjectURL(item.url);
          queuedAny = true;
        }
        if (queuedAny) {
          setPendingMedia(stillStaged);
          if (!stillStaged.length) {
            setMsgText("");
            setReplyTo(null);
            if (viewOnceMode) setViewOnceMode(false);
          }
          showToast(
            stillStaged.length
              ? "Some are saved offline to send; the rest are still staged here."
              : "Saved offline — they will send when you're back online"
          );
          scrollToBottom();
        }
        return;
      }
      const remaining: { url: string; mime: string; name: string; size: number; file: File | null; w: number; h: number; bg: string; lqip: string }[] = [];
      const uploaded: { url: string; mime: string; name: string; size: number; file: File | null; w: number; h: number; bg: string; lqip: string }[] = [];
      // The commit point: anything still local uploads now, in order, and only
      // then sends. A refused upload keeps its item staged — the bytes never
      // left, nothing is lost — and says why out loud.
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const bytes = bytesFor(item);
        if (!bytes) {
          uploaded.push(item);
          continue;
        }
        setUploadingAttach((n) => n + 1);
        try {
          const fd = new FormData();
          fd.append("file", bytes);
          fd.append("purpose", "chat");
          fd.append("w", String(item.w || 0));
          fd.append("h", String(item.h || 0));
          fd.append("bg", item.bg || "");
          fd.append("lqip", item.lqip || "");
          const res = await fetch("/api/media/upload", { method: "POST", body: fd });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            showToast(data.error || "Upload failed");
            remaining.push(...items.slice(i));
            break;
          }
          if (item.url.startsWith("blob:")) URL.revokeObjectURL(item.url);
          uploaded.push({ ...item, url: String(data.asset.url), file: null });
        } catch {
          showToast("Upload failed — check your connection");
          remaining.push(...items.slice(i));
          break;
        } finally {
          setUploadingAttach((n) => n - 1);
        }
      }
      for (let i = 0; i < uploaded.length; i++) {
        const ok = await sendMessage({
          media_url: uploaded[i].url,
          media_mime: uploaded[i].mime,
          content: i === 0 ? caption : "",
        });
        if (!ok) {
          // Sent bytes stay sent. What never sent stays staged — already
          // uploaded, so a retry does not pay for it twice.
          remaining.push(...uploaded.slice(i));
          break;
        }
      }
      setPendingMedia(remaining);
      if (!remaining.length) setMsgText("");
      const mediaEl = inputRef.current;
      if (mediaEl) {
        mediaEl.style.height = "auto";
        mediaEl.focus({ preventScroll: true });
      }
      scrollToBottom();
      return;
    }
    const text = msgText.trim();
    if (!text) {
      inputRef.current?.focus();
      return;
    }
    if (text.length > MAX_CONTENT_CHARS) {
      showToast(tooLongError(text.length));
      return;
    }
    // sendMessage clears the box itself on success (and when queueing offline).
    // Clearing here unconditionally used to wipe drafts the server REFUSED —
    // a too-long message must stay in the box, editable, not vanish.
    void sendMessage({ content: msgText });
    // Keep the Android keyboard open and the caret in the composer after sending
    const el = inputRef.current;
    if (el) {
      el.style.height = "auto";
      el.focus({ preventScroll: true });
    }
    scrollToBottom();
    } finally {
      sendBusyRef.current = false;
    }
  };

  // Reset the auto-growing composer height whenever the draft is emptied
  useEffect(() => {
    if (msgText === "" && inputRef.current) {
      inputRef.current.style.height = "auto";
    }
  }, [msgText]);

  const handleAttach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = "";
    if (!activeConvId) return;
    // The same silence as the post composer, the same remedy: say it out loud.
    if (!picked.length) {
      showToast(emptyPickMessage("file"));
      return;
    }
    const room = MAX_ATTACH_PER_SEND - pendingMedia.length;
    if (room <= 0) {
      showToast(`You can send up to ${MAX_ATTACH_PER_SEND} items at once`);
      return;
    }
    const batch = picked.slice(0, room);
    if (picked.length > room) showToast(`Only ${room} more fit — ${picked.length - room} skipped`);
    // Stage locally: compress + object URL, no upload. The strip shows the real
    // bytes; Send is the commit that uploads. Cancelling now costs nothing.
    // Stage the ORIGINAL bytes and show the strip before anything is decoded,
    // drawn or encoded. compressImageFile returns at once for a video or a voice
    // note, so those were never gated — only photos were, and a decoder that
    // failed to answer left this loop unfinished and the attachment invisible.
    const staged: { url: string; mime: string; name: string; size: number; file: File | null; w: number; h: number; bg: string; lqip: string }[] = [];
    for (const raw of batch) {
      // A typeless File off an Android provider is read by its name, so the
      // strip, the geometry and the upload all agree on what the bytes are.
      const mime = sniffMime(raw);
      const file = raw.type ? raw : new File([raw], raw.name || "attachment", { type: mime });
      staged.push({
        url: URL.createObjectURL(file),
        mime,
        name: raw.name || "attachment",
        size: file.size,
        file,
        w: 0,
        h: 0,
        bg: "",
        lqip: "",
      });
    }
    if (staged.length) {
      // Stage them: the preview strip (caption + view-once + cancel) decides the send.
      setPendingMedia((prev) => [...prev, ...staged]);
      // View-once is a single-media concept (like WhatsApp) — multi-send drops it.
      if (pendingMedia.length + staged.length > 1) setViewOnceMode(false);
      setTimeout(scrollToBottom, 60);
    }
    // The strip is showing. Now measure it and shrink it, neither of which gets a
    // vote on whether the attachment exists.
    for (const item of staged) {
      // Same measurement the post composer makes: the bubble reserves the exact
      // box, wears the photo's own colour, and previews the photo itself while
      // the bytes are still coming.
      void readMediaGeometry(item.url, item.mime).then((d) => {
        setPendingMedia((prev) =>
          prev.map((p) => (p.url === item.url ? { ...p, w: d.w, h: d.h, bg: d.bg, lqip: d.lqip } : p))
        );
        // Zero by zero means this browser could not decode the bytes. The thumb
        // says so and the toast says why, in the same words the post composer
        // uses: one failure, one vocabulary. The attachment stays staged — it is
        // the person's to remove.
        if (kindOfMime(item.mime) === "image" && (!d.w || !d.h)) {
          showToast(undecodableMessage(item.mime));
        }
      });
      if (!item.mime.startsWith("image/") || !item.file) continue;
      const original = item.file;
      compressTracker.start(
        item.url,
        compressImageFile(original, dataSaver ? 800 : 1280, dataSaver ? 0.65 : 0.8).then((ready) => {
          if (!ready || ready === original) return null;
          setPendingMedia((prev) =>
            prev.map((p) =>
              p.url === item.url ? { ...p, file: ready, mime: ready.type || p.mime, size: ready.size } : p
            )
          );
          return ready;
        })
      );
    }
  };

  const clearRecInterval = () => {
    if (recIntervalRef.current !== null) {
      clearInterval(recIntervalRef.current);
      recIntervalRef.current = null;
    }
  };
  const startRecInterval = () => {
    clearRecInterval();
    recIntervalRef.current = window.setInterval(() => setRecSecs((s) => s + 1), 1000);
  };

  const toggleVoice = async () => {
    if (!activeConvId) return;
    if (recording && mrRef.current) {
      const mr = mrRef.current;
      if (typeof mr.pause === "function" && mr.state === "recording") {
        // WhatsApp-style: stopping opens the review sheet instead of sending.
        mr.pause();
        const preview = new Blob(chunksRef.current, { type: mr.mimeType || "audio/webm" });
        clearRecInterval();
        setRecording(false);
        setReviewTime(0);
        setReviewPlaying(false);
        setVoiceDraft({ url: URL.createObjectURL(preview), secs: Math.max(recSecs, 1) });
        return;
      }
      stopModeRef.current = "send";
      mr.stop();
      clearRecInterval();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        clearRecInterval();
        const mode = stopModeRef.current;
        stopModeRef.current = "send";
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || "audio/webm" });
        chunksRef.current = [];
        if (mode === "discard" || blob.size === 0) {
          if (mode === "discard") showToast("Voice note discarded");
          return;
        }
        const file = new File([blob], `voice-${Date.now()}.weba`, { type: blob.type || "audio/webm" });
        // A voice note recorded in a tunnel: the bytes go to the phone, the
        // message goes to the queue, and the thread shows it waiting. Recording
        // works offline — only sending needs a network — so refusing here would
        // throw away something the person has already paid for in breath.
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          const kept = await queueMediaOffline({
            blob,
            mime: blob.type || "audio/webm",
            name: file.name,
            purpose: "voice",
            viewOnce: false,
          });
          if (kept) {
            setReplyTo(null);
            showToast("Voice note saved offline — it will send when you're back online");
            scrollToBottom();
          }
          return;
        }
        const fd = new FormData();
        fd.append("file", file);
        fd.append("purpose", "voice");
        const res = await fetch("/api/media/upload", { method: "POST", body: fd });
        const data = await res.json();
        if (res.ok) {
          await sendMessage({ media_url: data.asset.url, media_mime: data.asset.mimeType });
        } else {
          showToast(data.error || "Voice upload failed");
        }
      };
      mr.start(1000);
      mrRef.current = mr;
      setRecording(true);
      setRecSecs(0);
      startRecInterval();
      showToast("Recording… tap the stop button to review before sending");
    } catch {
      showToast("Microphone permission denied");
    }
  };

  const resumeVoice = () => {
    const mr = mrRef.current;
    if (!mr || typeof mr.resume !== "function" || mr.state !== "paused") return;
    if (voiceDraft) URL.revokeObjectURL(voiceDraft.url);
    reviewAudioRef.current?.pause();
    setVoiceDraft(null);
    setReviewPlaying(false);
    setReviewTime(0);
    mr.resume();
    setRecording(true);
    startRecInterval();
  };

  const discardVoiceDraft = () => {
    if (voiceDraft) URL.revokeObjectURL(voiceDraft.url);
    reviewAudioRef.current?.pause();
    setVoiceDraft(null);
    setReviewPlaying(false);
    setReviewTime(0);
    setRecSecs(0);
    setViewOnceMode(false);
    const mr = mrRef.current;
    if (mr && mr.state !== "inactive") {
      stopModeRef.current = "discard";
      mr.stop();
    }
  };

  const cancelRecording = () => {
    clearRecInterval();
    setRecording(false);
    setRecSecs(0);
    const mr = mrRef.current;
    if (mr && mr.state !== "inactive") {
      stopModeRef.current = "discard";
      mr.stop();
    }
  };

  const sendVoiceDraft = () => {
    if (!voiceDraft) return;
    URL.revokeObjectURL(voiceDraft.url);
    reviewAudioRef.current?.pause();
    setVoiceDraft(null);
    setReviewPlaying(false);
    setReviewTime(0);
    setRecSecs(0);
    const mr = mrRef.current;
    if (mr && mr.state !== "inactive") {
      stopModeRef.current = "send";
      mr.stop(); // onstop uploads & sends; sendMessage honours view-once
    }
  };

  const toggleReviewPlay = () => {
    const el = reviewAudioRef.current;
    if (!el) return;
    if (reviewPlaying) {
      el.pause();
      setReviewPlaying(false);
    } else {
      void el
        .play()
        .then(() => setReviewPlaying(true))
        .catch(() => showToast("Could not play the preview"));
    }
  };

  const forwardToConversations = async () => {
    if (!forwardMsg || forwardTargets.length === 0 || forwarding) return;
    setForwarding(true);
    const targetList = [...forwardTargets];
    const payload = {
      content: forwardMsg.content || "",
      media_url: forwardMsg.media_url || "",
      media_mime: forwardMsg.media_mime || "",
      is_forwarded: true,
    };
    const batchKey = `${forwardMsg.id}|${[...targetList].sort().join(",")}`;
    if (!forwardKeysRef.current || forwardKeysRef.current.key !== batchKey) {
      forwardKeysRef.current = { key: batchKey, ids: new Map() };
    }
    const keyForTarget = (targetId: string): string => {
      const batch = forwardKeysRef.current!;
      let id = batch.ids.get(targetId);
      if (!id) {
        id = mintClientId();
        batch.ids.set(targetId, id);
      }
      return id;
    };
    let ok = 0;
    let failed = 0;
    for (const targetId of targetList) {
      try {
        const res = await fetch(`/api/conversations/${targetId}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // A deduped replay acks as ok, so the tally stays truthful across a
          // re-tap: chats the first loop reached are not delivered twice.
          body: JSON.stringify({ ...payload, client_id: keyForTarget(targetId) }),
        });
        if (res.ok) ok += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }
    setForwarding(false);
    setForwardMsg(null);
    setForwardTargets([]);
    setForwardFilter("");
    showToast(
      failed === 0
        ? `Forwarded to ${ok} ${ok === 1 ? "chat" : "chats"}`
        : `Forwarded to ${ok} of ${targetList.length} chats (${failed} blocked or failed)`
    );
    onReloadConversations();
    if (activeConvId && targetList.includes(activeConvId)) onReloadMessages(activeConvId);
  };

  const reactOrDelete = async (messageId: string, action: "react" | "delete", emoji?: string) => {
    if (!activeConvId) return;
    try {
      const res = await fetch(`/api/conversations/${activeConvId}/messages`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_id: messageId, action, emoji }),
      });
      if (res.ok) {
        setSelectedMsgId(null);
        onReloadMessages(activeConvId);
        onReloadConversations();
      } else {
        showToast(action === "delete" ? "Could not delete the message" : "Could not update the reaction");
      }
    } catch {
      showToast("Check your connection and try again");
    }
  };

  const createConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload =
      newChatModal === "group"
        ? {
            is_group: true,
            title: groupTitle,
            usernames: groupMembers.split(/[,\s]+/).filter(Boolean),
          }
        : { username: targetUsername };

    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok) {
        showToast(data.error || "Could not create chat");
        return;
      }
      setNewChatModal(null);
      setTargetUsername("");
      setGroupTitle("");
      setGroupMembers("");
      onReloadConversations();
      setActiveConvId(data.id || "");
    } catch {
      showToast("Check your connection and try again");
    }
  };

  const selectionMode = selectedChatIds.length > 0;
  const visibleConversations = conversations.filter((c) => Number(c.is_hidden || 0) !== 1);
  const activeConversations = visibleConversations.filter((c) => Number(c.is_archived || 0) !== 1);
  const archivedConversations = visibleConversations.filter((c) => Number(c.is_archived || 0) === 1);
  const unreadChatsCount = activeConversations.filter((c) => Number(c.unread_count || 0) > 0).length;

  const filteredConvs = conversations.filter((c) => {
    const archived = Number(c.is_archived || 0) === 1;
    if (Number(c.is_hidden || 0) === 1) return false;
    if (chatFilter === "archived") {
      if (!archived) return false;
    } else {
      if (archived) return false;
      if (chatFilter === "unread" && Number(c.unread_count || 0) <= 0) return false;
      if (chatFilter === "favorites" && Number(c.is_favorite || 0) !== 1) return false;
      if (chatFilter === "groups" && Number(c.is_group || 0) !== 1) return false;
    }
    return `${c.peer_name} ${c.peer_username} ${c.title || ""}`.toLowerCase().includes(filter.toLowerCase());
  });

  const clearLongPress = () => {
    if (longPressRef.current) window.clearTimeout(longPressRef.current.timer);
    longPressRef.current = null;
  };
  const beginChatSelection = (id: string) => {
    if (!selectedChatIds.includes(id) && selectedChatIds.length >= MAX_CHAT_SELECTION) {
      showToast(`Select no more than ${MAX_CHAT_SELECTION} chats at a time`);
      return;
    }
    setSelectedChatIds((prev) => prev.includes(id) ? prev : [...prev, id]);
  };
  const toggleChatSelection = (id: string) => {
    if (!selectedChatIds.includes(id) && selectedChatIds.length >= MAX_CHAT_SELECTION) {
      showToast(`Select no more than ${MAX_CHAT_SELECTION} chats at a time`);
      return;
    }
    setSelectedChatIds((prev) => prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]);
  };
  const selectVisibleChats = () => {
    setSelectedChatIds(filteredConvs.slice(0, MAX_CHAT_SELECTION).map((c) => c.id));
    setChatActionsOpen(false);
    if (filteredConvs.length > MAX_CHAT_SELECTION) {
      showToast(`Selected the first ${MAX_CHAT_SELECTION} chats. Apply actions in smaller batches.`);
    }
  };
  const changeChatFilter = (next: typeof chatFilter) => {
    setChatFilter(next);
    setSelectedChatIds([]);
    setChatActionsOpen(false);
  };
  const selectedChatRows = conversations.filter((c) => selectedChatIds.includes(c.id));
  const allSelectedPinned = selectedChatRows.length > 0 && selectedChatRows.every((c) => Number(c.is_pinned || 0) === 1);
  const allSelectedMuted = selectedChatRows.length > 0 && selectedChatRows.every((c) => Number(c.is_muted || 0) === 1);
  const allSelectedFavorite = selectedChatRows.length > 0 && selectedChatRows.every((c) => Number(c.is_favorite || 0) === 1);

  const runBulkChatAction = async (action: string) => {
    const ids = [...selectedChatIds];
    if (ids.length === 0 || bulkChatBusy) return;
    if (!me) {
      onRequireLogin();
      return;
    }
    setBulkChatBusy(true);
    try {
      const res = await fetch("/api/conversations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, conversation_ids: ids }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Could not update the selected chats");
        return;
      }
      if ((action === "archive" || action === "delete_for_me") && activeConvId && ids.includes(activeConvId)) {
        setActiveConvId(null);
      }
      const actionToast: Record<string, string> = {
        pin: `Pinned ${ids.length} ${ids.length === 1 ? "chat" : "chats"}`,
        unpin: `Unpinned ${ids.length} ${ids.length === 1 ? "chat" : "chats"}`,
        mute: `Muted ${ids.length} ${ids.length === 1 ? "chat" : "chats"}`,
        unmute: `Unmuted ${ids.length} ${ids.length === 1 ? "chat" : "chats"}`,
        archive: `Archived ${ids.length} ${ids.length === 1 ? "chat" : "chats"}`,
        unarchive: `Unarchived ${ids.length} ${ids.length === 1 ? "chat" : "chats"}`,
        favorite: `Added ${ids.length} ${ids.length === 1 ? "chat" : "chats"} to Favourites`,
        unfavorite: `Removed ${ids.length === 1 ? "chat" : "chats"} from Favourites`,
        delete_for_me: `Deleted ${ids.length} ${ids.length === 1 ? "chat" : "chats"} for you`,
      };
      setSelectedChatIds([]);
      setChatActionsOpen(false);
      onReloadConversations({ force: true });
      showToast(actionToast[action] || "Chats updated");
    } catch {
      showToast("Network error — the chats weren't changed");
    } finally {
      setBulkChatBusy(false);
    }
  };
  const deleteSelectedChats = async () => {
    const count = selectedChatIds.length;
    if (!count || bulkChatBusy) return;
    const ok = await confirm({
      title: count === 1 ? "Delete this chat for you?" : `Delete ${count} chats for you?`,
      body: "This clears these chats and their message history only from your account. Other participants keep their messages. A new message can bring a chat back.",
      confirmLabel: "Delete for me",
      cancelLabel: "Keep chats",
      tone: "danger",
      icon: <Trash2 className="w-4 h-4" />,
      testMarker: "data-delete-chats-confirm",
    });
    if (ok) await runBulkChatAction("delete_for_me");
  };

  const cardBg = "bg-white border-zinc-200 dark:bg-zinc-900 dark:border-zinc-800";
  const subtle = "text-zinc-500 dark:text-zinc-400";

  /**
   * One decision per list, in the order the states outrank each other. Both of
   * these used to have a single `length === 0` branch, so a chat pane whose
   * messages failed to load was indistinguishable from a conversation nobody had
   * written in yet — and on a bad connection the pane was simply blank.
   *
   * Content already on screen outranks a load in flight, because both of these are
   * refreshed constantly during ordinary use: an open chat is polled every 3.5s and
   * the list is reloaded on every send, every read receipt and every edit. A rule
   * that let a refresh take the screen over turned each of those into the reader's
   * own messages being replaced by placeholders.
   */
  const convsPhase = loadPhase({
    loading: conversationsLoading,
    failed: Boolean(conversationsFailure),
    count: filteredConvs.length,
  });
  const msgsPhase = loadPhase({
    loading: messagesLoading,
    failed: Boolean(messagesFailure),
    count: messages.length,
    // Until the pane holds *this* conversation's messages it has nothing to show:
    // the frame between opening a chat and the effect that fetches it still holds
    // the previous conversation, and "no messages yet" would be a claim about a
    // chat nobody has asked about.
    wrongTarget: messagesLoadedFor !== activeConvId,
  });
  // Slow hints only while the pane is otherwise empty: with cached chats on
  // screen the content is its own reassurance, and a background poll stays quiet.
  const convsSlow = useSlowHint(conversationsLoading && filteredConvs.length === 0);
  const msgsSlow = useSlowHint(messagesLoading && messages.length === 0);

  return (
    <div className={`rounded-2xl border overflow-hidden ${cardBg}`}>
      <div className="grid grid-cols-1 sm:grid-cols-12 min-h-[540px]">
        {/* Conversation List (hidden on mobile when a chat is open) */}
        <div
          className={`${activeConvId ? "hidden sm:flex" : "flex"} sm:col-span-5 flex-col border-r ${
            "border-zinc-200 dark:border-zinc-800"
          }`}
        >
          <div className={`p-3 border-b ${"border-zinc-200 dark:border-zinc-800"} space-y-2.5`}>
            <div className="flex items-center justify-between gap-2 min-h-9">
              {selectionMode ? (
                <>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => { setSelectedChatIds([]); setChatActionsOpen(false); }}
                      aria-label="Cancel chat selection"
                      title="Cancel selection"
                      className="p-2 -ml-2 rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </button>
                    <span data-chat-selection-count aria-live="polite" className="font-bold text-base">
                      {selectedChatIds.length}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={bulkChatBusy}
                      onClick={() => void runBulkChatAction(allSelectedPinned ? "unpin" : "pin")}
                      aria-label={allSelectedPinned ? "Unpin selected chats" : "Pin selected chats"}
                      title={allSelectedPinned ? "Unpin" : "Pin"}
                      className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
                    >
                      {allSelectedPinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      disabled={bulkChatBusy}
                      onClick={() => void deleteSelectedChats()}
                      aria-label="Delete selected chats for me"
                      title="Delete for me"
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-40"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={bulkChatBusy}
                      onClick={() => void runBulkChatAction(allSelectedMuted ? "unmute" : "mute")}
                      aria-label={allSelectedMuted ? "Unmute selected chats" : "Mute selected chats"}
                      title={allSelectedMuted ? "Unmute" : "Mute"}
                      className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
                    >
                      {allSelectedMuted ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      disabled={bulkChatBusy}
                      onClick={() => void runBulkChatAction(chatFilter === "archived" ? "unarchive" : "archive")}
                      aria-label={chatFilter === "archived" ? "Unarchive selected chats" : "Archive selected chats"}
                      title={chatFilter === "archived" ? "Unarchive" : "Archive"}
                      className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
                    >
                      <Archive className="w-4 h-4" />
                    </button>
                    <div className="relative" ref={chatActionMenuRef}>
                      <button
                        type="button"
                        disabled={bulkChatBusy}
                        onClick={() => setChatActionsOpen((open) => !open)}
                        aria-label="More actions for selected chats"
                        aria-expanded={chatActionsOpen}
                        title="More"
                        className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                      {chatActionsOpen && (
                        <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-56 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#202c33] p-1 shadow-xl">
                          {filteredConvs.length > selectedChatIds.length && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={selectVisibleChats}
                              className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                            >
                              <CheckCheck className="w-4 h-4" /> Select all visible chats
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => void runBulkChatAction(allSelectedFavorite ? "unfavorite" : "favorite")}
                            className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                          >
                            <Star className="w-4 h-4 text-amber-400" />
                            {allSelectedFavorite ? "Remove from Favourites" : "Add to Favourites"}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <h2 className="font-bold text-base">Chats</h2>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setNewChatModal("dm")}
                      title="New Chat"
                      className="p-2 rounded-xl bg-emerald-600/15 text-emerald-400 hover:bg-emerald-600/25"
                    >
                      <UserPlus className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setNewChatModal("group")}
                      title="New Group"
                      className="p-2 rounded-xl bg-emerald-600/15 text-emerald-400 hover:bg-emerald-600/25"
                    >
                      <Users className="w-4 h-4" />
                    </button>
                    {onOpenStore && (
                      <button
                        onClick={() => onOpenStore?.()}
                        title="Elsku Store — sell digital products"
                        aria-label="Open Elsku Store"
                        className="p-2 rounded-xl bg-amber-600/15 text-amber-400 hover:bg-amber-600/25"
                      >
                        <Store className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
            <div className="relative">
              <Search className={`w-3.5 h-3.5 absolute left-3 top-2.5 ${subtle}`} />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Search chats..."
                className={`w-full rounded-xl pl-8 pr-3 py-1.5 text-xs outline-none ${
                  "bg-zinc-100 text-zinc-900 dark:bg-zinc-800/80 dark:text-zinc-100"
                }`}
              />
            </div>
            <div role="tablist" aria-label="Filter chats" className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap">
              {([
                { key: "all", label: "All" },
                { key: "unread", label: "Unread" },
                { key: "favorites", label: "Favourites" },
                { key: "groups", label: "Groups" },
              ] as const).map(({ key, label }) => {
                const selected = chatFilter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-pressed={selected}
                    onClick={() => changeChatFilter(key)}
                    className={`px-3 py-1 rounded-full text-xs font-medium transition flex items-center gap-1.5 shrink-0 ${
                      selected
                        ? "bg-emerald-600 text-white"
                        : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                    }`}
                  >
                    <span>{label}</span>
                    {key === "unread" && unreadChatsCount > 0 && (
                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${selected ? "bg-white/20 text-white" : "bg-emerald-500 text-white"}`}>
                        {unreadChatsCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-zinc-800/40">
            {archivedConversations.length > 0 && chatFilter !== "archived" && (
              <button
                type="button"
                data-archived-chat-entry
                onClick={() => changeChatFilter("archived")}
                className="w-full flex items-center gap-3 px-4 py-3 text-left text-sm font-semibold hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
              >
                <Archive className="w-5 h-5 text-emerald-500" />
                <span className="flex-1">Archived</span>
                <span className={`text-xs ${subtle}`}>{archivedConversations.length}</span>
              </button>
            )}
            {/* A refresh that failed while the list stayed on screen. The list is
                still worth showing; it just may not be current, so say that. */}
            {isStale({ failed: Boolean(conversationsFailure), count: filteredConvs.length }) ? (
              <StaleStrip reason={conversationsFailure} onRetry={onReloadConversations} className="m-2" />
            ) : null}
            {convsPhase === "loading" ? (
              <div className="p-3 space-y-2">
                <Skeleton rows={5} shape="row" label="Loading your chats" />
                <SlowHint visible={convsSlow} />
              </div>
            ) : convsPhase === "failed" ? (
              <div className="p-3">
                <LoadFailed
                  reason={conversationsFailure}
                  onRetry={onReloadConversations}
                  retrying={conversationsLoading}
                  title="Your chats didn't load"
                />
              </div>
            ) : filteredConvs.length === 0 ? (
              <div className={`p-6 text-center text-xs ${subtle} space-y-2`}>
                {filter.trim() ? (
                  /* A search with no hits is not the same as having no chats, and
                     telling somebody to start a conversation here is a dead end. */
                  <>
                    <p>Nothing matches &ldquo;{filter.trim()}&rdquo;.</p>
                    <button onClick={() => setFilter("")} className="text-emerald-500 font-semibold hover:underline">
                      Clear the search
                    </button>
                  </>
                ) : chatFilter === "unread" ? (
                  <>
                    <p>No unread messages.</p>
                    <button onClick={() => changeChatFilter("all")} className="text-emerald-500 font-semibold hover:underline">
                      View all chats
                    </button>
                  </>
                ) : chatFilter === "favorites" ? (
                  <>
                    <p>No chats in Favourites yet.</p>
                    <p>Select a chat, then use More → Add to Favourites.</p>
                  </>
                ) : chatFilter === "groups" ? (
                  <p>No group chats yet.</p>
                ) : chatFilter === "archived" ? (
                  <>
                    <p>No archived chats.</p>
                    <button onClick={() => changeChatFilter("all")} className="text-emerald-500 font-semibold hover:underline">
                      Back to all chats
                    </button>
                  </>
                ) : chatFilter === "all" && archivedConversations.length > 0 ? (
                  <>
                    <p>All your chats are archived.</p>
                    <button onClick={() => changeChatFilter("archived")} className="text-emerald-500 font-semibold hover:underline">
                      View archived chats
                    </button>
                  </>
                ) : (
                  <>
                    <p>No conversations yet.</p>
                    <p>Tap the green icon above to start a chat or create a group!</p>
                  </>
                )}
              </div>
            ) : (
              filteredConvs.map((c) => {
                const unread = Number(c.unread_count || 0);
                const dur = fmtDuration(c.last_message_duration_ms);
                const mediaKind = c.last_message_mime?.startsWith("image/")
                  ? "image"
                  : c.last_message_mime?.startsWith("video/")
                  ? "video"
                  : c.last_message_mime?.startsWith("audio/")
                  ? "audio"
                  : "";
                // The row names the media the way the reader thinks of it, with its
                // length attached when there is one: "Voice message (0:01)" answers
                // "is this the short one or the long one?" before the chat opens.
                const preview = c.last_message
                  ? c.last_message
                  : mediaKind === "image"
                  ? "Photo"
                  : mediaKind === "video"
                  ? `Video${dur ? ` (${dur})` : ""}`
                  : mediaKind === "audio"
                  ? `Voice message${dur ? ` (${dur})` : ""}`
                  : "Tap to start chatting";
                const mediaIcon =
                  mediaKind === "audio" ? (
                    <Mic className="w-3.5 h-3.5 shrink-0 text-sky-400" aria-hidden="true" />
                  ) : mediaKind === "video" ? (
                    <Film className={`w-3.5 h-3.5 shrink-0 ${subtle}`} aria-hidden="true" />
                  ) : mediaKind === "image" ? (
                    <Camera className={`w-3.5 h-3.5 shrink-0 ${subtle}`} aria-hidden="true" />
                  ) : null;
                // Receipts for a message of mine: blue double once everyone else has
                // read it, a single muted tick until then. This app tracks reads, not
                // delivery, so there is deliberately no double-grey state: a second
                // tick would be a promise the server cannot keep.
                const receipt = !c.last_message_mine ? null : c.last_message_read ? (
                  <span data-receipt="read" className="inline-flex shrink-0 text-sky-400" title="Read">
                    <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                ) : c.last_message_delivered ? (
                  /* The same grey double the pane shows for delivered: their app
                     was open after I sent. The list used to stop at a single tick
                     here while the bubble two taps away showed two — one message,
                     one truth, in both places. */
                  <span data-receipt="delivered" className={`inline-flex shrink-0 ${subtle}`} title="Delivered">
                    <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                ) : (
                  <span data-receipt="sent" className={`inline-flex shrink-0 ${subtle}`} title="Sent">
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                );
                const statusRing = Number(c.peer_status_unviewed || 0) > 0;
                // Presence, server-decided. The dot is a DIRECT-chat affordance:
                // on a group row it read as "somebody is waiting in there" even
                // when the only person in there was the reader themselves.
                const othersOnline = Number(c.others_online || 0);
                const isGroup = Number(c.is_group || 0) === 1;
                const online = !isGroup && Number(c.peer_online || 0) === 1;
                // Live typing in the list: the server sends "Name:mode" pairs for
                // unexpired heartbeats (a sent message retires them at once); the
                // row leads with the first typer, like the open chat's header.
                const firstTyper = (c.typing_names || "").split(",").filter(Boolean)[0] || "";
                const typerName = firstTyper.split(":")[0] || "";
                const typerMode = firstTyper.split(":")[1] || "";
                const listTyping = firstTyper
                  ? isGroup && typerName
                    ? `${typerName} is ${typerMode === "recording" ? "recording audio…" : "typing…"}`
                    : typerMode === "recording"
                    ? "recording audio…"
                    : "typing…"
                  : "";
                const chatSelected = selectedChatIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    data-chat-row={c.id}
                    data-chat-selected={chatSelected ? "true" : "false"}
                    aria-pressed={selectionMode ? chatSelected : undefined}
                    title={selectionMode ? "Tap to change selection" : "Long-press or right-click to select"}
                    onClick={() => {
                      if (suppressedRowClickRef.current === c.id) {
                        suppressedRowClickRef.current = null;
                        if (suppressClickTimerRef.current !== null) window.clearTimeout(suppressClickTimerRef.current);
                        suppressClickTimerRef.current = null;
                        return;
                      }
                      if (selectionMode) {
                        toggleChatSelection(c.id);
                        return;
                      }
                      setInitialUnreadFor({ conversationId: c.id, count: unread });
                      setActiveConvId(c.id);
                    }}
                    onPointerDown={(e) => {
                      if (selectionMode || (e.pointerType !== "touch" && e.pointerType !== "pen")) return;
                      clearLongPress();
                      const x = e.clientX;
                      const y = e.clientY;
                      const timer = window.setTimeout(() => {
                        longPressRef.current = null;
                        suppressedRowClickRef.current = c.id;
                        if (suppressClickTimerRef.current !== null) window.clearTimeout(suppressClickTimerRef.current);
                        suppressClickTimerRef.current = window.setTimeout(() => {
                          if (suppressedRowClickRef.current === c.id) suppressedRowClickRef.current = null;
                          suppressClickTimerRef.current = null;
                        }, 800);
                        beginChatSelection(c.id);
                      }, 500);
                      longPressRef.current = { id: c.id, x, y, timer };
                    }}
                    onPointerMove={(e) => {
                      const press = longPressRef.current;
                      if (press?.id === c.id && (Math.abs(e.clientX - press.x) > 10 || Math.abs(e.clientY - press.y) > 10)) {
                        clearLongPress();
                      }
                    }}
                    onPointerUp={clearLongPress}
                    onPointerCancel={clearLongPress}
                    onPointerLeave={clearLongPress}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      clearLongPress();
                      if (!selectionMode) beginChatSelection(c.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.shiftKey && e.key === " ") {
                        e.preventDefault();
                        beginChatSelection(c.id);
                      }
                    }}
                    className={`w-full flex items-center gap-3 p-3 text-left transition select-none ${
                      chatSelected
                        ? "bg-emerald-600/20"
                        : activeConvId === c.id
                        ? "bg-emerald-600/15"
                        : "hover:bg-zinc-800/30"
                    }`}
                  >
                    {/* The peer's photo when they have one; the initials disc is the
                        fallback, not the only option the row ever had. A live status
                        the reader has not seen rings the face in green, the same nudge
                        the status rail gives — history stays in the rail, the list only
                        says "there is something new". */}
                    <div className="relative shrink-0">
                      {statusRing ? (
                        <div data-status-ring="unviewed" className="p-[2.5px] rounded-full bg-emerald-500 shrink-0">
                          <div className="rounded-full bg-white dark:bg-zinc-950 p-[2px]">
                            {c.peer_avatar ? (
                              <img
                                src={c.peer_avatar}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className="w-10 h-10 rounded-full object-cover shrink-0"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-white font-bold text-xs flex items-center justify-center shrink-0">
                                {c.is_group ? <Users className="w-5 h-5" /> : (c.peer_name || "C").slice(0, 2).toUpperCase()}
                              </div>
                            )}
                          </div>
                        </div>
                      ) : c.peer_avatar ? (
                        <img
                          src={c.peer_avatar}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="w-10 h-10 rounded-full object-cover shrink-0 border border-white/10"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-white font-bold text-xs flex items-center justify-center shrink-0">
                          {c.is_group ? <Users className="w-5 h-5" /> : (c.peer_name || "C").slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      {/* The green dot sits on the avatar's edge in every variant
                          (photo, initials, status ring) — presence is about the
                          person, not about which fallback drew their face.
                          Direct chats only: groups speak through the count. */}
                      {online && !selectionMode && (
                        <span
                          data-presence="online"
                          title="Online"
                          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-green-500 border-2 border-white dark:border-[#0b141a]"
                        />
                      )}
                      {selectionMode && (
                        <span
                          data-chat-selection-indicator={chatSelected ? "selected" : "unselected"}
                          aria-hidden="true"
                          className={`absolute -right-1 -bottom-1 grid h-5 w-5 place-items-center rounded-full border-2 border-white dark:border-zinc-900 ${
                            chatSelected ? "bg-emerald-500 text-zinc-950" : "bg-zinc-900/80 text-transparent"
                          }`}
                        >
                          {chatSelected ? <Check className="h-3 w-3 stroke-[3]" /> : null}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-semibold truncate">{c.peer_name}</span>
                          {Number(c.is_pinned || 0) === 1 && <Pin className="w-3 h-3 shrink-0 text-emerald-500" aria-label="Pinned" />}
                          {Number(c.is_favorite || 0) === 1 && <Star className="w-3 h-3 shrink-0 fill-amber-400 text-amber-400" aria-label="Favourite" />}
                          {Number(c.is_muted || 0) === 1 && <BellOff className={`w-3 h-3 shrink-0 ${subtle}`} aria-label="Muted" />}
                          {isGroup && (
                            /* How many OTHER members are here right now. Zero of
                               them means the reader is the only one in the room —
                               say exactly that, never a phantom "1 online". */
                            <span data-presence="group-count" className="text-[10px] font-bold text-green-500 shrink-0">
                              {othersOnline > 0 ? `${othersOnline} online` : "Only you online"}
                            </span>
                          )}
                        </span>
                        {c.last_message_at && (
                          /* Unread rows stamp in green, the same green as the badge:
                             "how old is this?" and "do I owe this a reply?" are one
                             glance, not two. Read rows stay in the muted colour. */
                          <span className={`text-[10px] shrink-0 ${unread > 0 ? "text-emerald-500 font-bold" : subtle}`}>
                            {fmtListStamp(c.last_message_at, nowMs)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <span
                          className={`text-xs truncate flex items-center gap-1 min-w-0 ${
                            listTyping ? "text-emerald-400 font-semibold" : subtle
                          }`}
                        >
                          {receipt}
                          {!listTyping && mediaIcon}
                          <span className="truncate" data-typing-row={listTyping ? "1" : undefined}>
                            {/* WhatsApp's red word for an unwritten message, on
                                the row that owns it: the list is where you look
                                to remember which chat still owes somebody a
                                reply. Typing wins while it lasts — a live person
                                outranks your own unsent text. */}
                            {!listTyping && draftTextFor(c.id) && (
                              <span className="text-rose-500 font-semibold" data-draft-row="1">
                                Draft:{" "}
                              </span>
                            )}
                            {listTyping || preview}
                          </span>
                        </span>
                        {unread > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-bold">
                            {unread}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Active Chat Thread — Full-screen edge-to-edge on mobile, natively resized above keyboard */}
        <div
          className={`${
            activeConvId
              ? "fixed inset-0 z-50 flex overflow-hidden overscroll-none sm:static sm:z-auto sm:h-auto"
              : "hidden sm:flex"
          } sm:col-span-7 flex-col ${"bg-[#efeae2] dark:bg-[#0b141a]"}`}
        >
          {!activeConv ? (
            <div className={`flex-1 flex flex-col items-center justify-center p-6 text-center text-xs ${subtle} gap-2`}>
              <Users className="w-8 h-8 opacity-40" />
              <p>Select a chat or start a new DM / Group Chat.</p>
            </div>
          ) : (
            <>
              {/* Authentic WhatsApp Top Bar */}
              <div
                className={`px-2 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] flex items-center gap-2.5 shadow-sm shrink-0 ${
                  "bg-[#008069] text-white dark:bg-[#1f2c34] dark:text-[#e9edef]"
                }`}
              >
                <button
                  onClick={() => setActiveConvId(null)}
                  className="sm:hidden p-1.5 rounded-full hover:bg-white/10 active:scale-95"
                  aria-label="Back to chats"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (activeConv.is_group) {
                      setGroupInfoOpen(true);
                    } else if (activeConv.peer_username && onOpenProfile) {
                      onOpenProfile(activeConv.peer_username);
                    }
                  }}
                  aria-label={activeConv.is_group ? "Open group info" : "Open profile"}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left rounded-lg py-0.5 active:opacity-80"
                >
                  <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#00a884] to-[#25d366] text-white font-bold text-xs flex items-center justify-center shrink-0 overflow-hidden">
                    {activeConv.is_group ? (
                      <Users className="w-4 h-4" />
                    ) : activeConv.peer_avatar ? (
                      <img src={activeConv.peer_avatar} alt={activeConv.peer_name} className="w-full h-full object-cover" />
                    ) : (
                      activeConv.peer_name.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-semibold leading-tight truncate flex items-center gap-1">
                      <span className="truncate">{activeConv.peer_name}</span>
                      {activeConv.is_group && <span className="text-[11px] opacity-60">›</span>}
                    </div>
                    <div
                      className={`text-[11px] leading-tight truncate ${
                        typingLabel !== "" ||
                        (!activeConv.is_group && Number(activeConv.peer_online || 0) === 1) ||
                        (activeConv.is_group && membersOnline != null)
                          ? "text-emerald-400 font-semibold"
                          : "text-emerald-100 dark:text-[#8696a0]"
                      }`}
                    >
                      {/* "typing…" outranks presence and headcount: it is the only
                          one of the three that is happening *right now*. */}
                      {typingLabel !== ""
                        ? typingLabel
                        : activeConv.is_group
                        ? `${activeConv.member_count || 2} members${
                            membersOnline != null
                              ? membersOnline > 0
                                ? ` · ${membersOnline} online`
                                : " · only you online"
                              : ""
                          }`
                        : Number(activeConv.peer_online || 0) === 1
                        ? "online"
                        : formatLastSeen(activeConv.peer_last_seen) || `@${activeConv.peer_username}`}
                    </div>
                  </div>
                </button>
                {activeConv.is_group && activeConv.store_handle ? (
                  <button
                    type="button"
                    onClick={() => onOpenStore?.(activeConv.store_handle!)}
                    title={`Visit @${activeConv.store_handle}'s store`}
                    aria-label="Open the group store"
                    className="p-2 rounded-full bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 shrink-0 active:scale-95 transition"
                  >
                    <Store className="w-5 h-5" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setSafetyNotice("");
                    setSafetyOpen(true);
                  }}
                  aria-label="Chat safety options"
                  title="Report or block"
                  className="p-2 rounded-full hover:bg-white/10 shrink-0 active:scale-95 transition"
                >
                  <MoreVertical className="w-5 h-5" />
                </button>
              </div>

              {/* Pinned messages banner (group chats; pinned by group admins, max 3) */}
              {currentPin && (
                <div
                  className={`relative z-10 flex items-center gap-2 px-3 py-1.5 border-b ${
                    "bg-amber-50 border-amber-200 dark:bg-[#1c2b33] dark:border-[#2a3942]"
                  }`}
                >
                  <Pin className="w-4 h-4 text-amber-500 shrink-0" />
                  <button type="button" onClick={() => scrollToMessage(currentPin.id)} className="min-w-0 flex-1 text-left">
                    <div className="text-[9px] font-bold uppercase tracking-wide text-amber-500">
                      Pinned message{pinnedMessages.length > 1 ? ` · ${Math.min(pinnedIdx + 1, pinnedMessages.length)}/${pinnedMessages.length}` : ""}
                    </div>
                    <div className={`text-[11px] truncate ${"text-zinc-800 dark:text-zinc-100"}`}>
                      <span className="font-semibold">{currentPin.sender_name}: </span>
                      {currentPin.content || (currentPin.media_url ? "📷 Media" : "Pinned message")}
                    </div>
                  </button>
                  {pinnedMessages.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setPinnedIdx((i) => (i + 1) % pinnedMessages.length)}
                      className="p-1 text-amber-500 hover:text-amber-400"
                      aria-label="Next pinned message"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  )}
                  {isGroupAdmin && (
                    <button
                      type="button"
                      onClick={() => togglePin(currentPin.id, true)}
                      className="p-1 text-zinc-400 hover:text-rose-400"
                      title="Unpin message"
                      aria-label="Unpin message"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}

              {/* Group quiz game banner */}
              {gameBanner && gameBanner.id !== gameBannerDismissed && (
                <div
                  className={`relative z-10 flex items-center gap-2 px-3 py-1.5 border-b ${
                    "bg-violet-50 border-violet-200 dark:bg-violet-950/70 dark:border-violet-800/50"
                  }`}
                >
                  {gameBanner.status === "live" ? (
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
                    </span>
                  ) : gameBanner.status === "scheduled" ? (
                    <Brain className="w-4 h-4 text-violet-400 shrink-0" />
                  ) : (
                    <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className={`text-[9px] font-bold uppercase tracking-wide ${gameBanner.status === "live" ? "text-emerald-400" : "text-violet-400"}`}>
                      {gameBanner.status === "live" ? "Quiz live now" : gameBanner.status === "scheduled" ? "Quiz scheduled" : "Quiz ended"}
                    </div>
                    <div className={`text-[11px] truncate ${"text-zinc-800 dark:text-zinc-100"}`}>
                      <span className="font-semibold">{gameBanner.title}</span>
                      <span className="opacity-80">
                        {" "}
                        · {gameBanner.questions_count} question{gameBanner.questions_count === 1 ? "" : "s"} · {gameBanner.player_count} joined
                      </span>
                    </div>
                    {gameBanner.status === "scheduled" && (
                      <div className="text-[9.5px] text-violet-300/90">
                        {new Date(gameBanner.start_time).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                        {gameBanner.my_joined ? " · you're in ✓" : ""}
                      </div>
                    )}
                    {gameBanner.status === "ended" && gameBanner.winner_username && (
                      <div className="text-[9.5px] text-amber-300/90">🏆 @{gameBanner.winner_username} won</div>
                    )}
                  </div>
                  {gameBanner.status === "live" ? (
                    <button
                      type="button"
                      onClick={() => void joinAndPlay()}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-[11px] font-extrabold uppercase tracking-wide shrink-0 active:scale-95 transition"
                    >
                      Join
                    </button>
                  ) : gameBanner.status === "scheduled" ? (
                    <button
                      type="button"
                      onClick={() => void joinAndPlay()}
                      className="px-3 py-1.5 rounded-lg border border-violet-500/50 text-violet-300 text-[11px] font-bold shrink-0 active:scale-95 transition"
                    >
                      {gameBanner.my_joined ? "View" : "I'm in"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setGameBannerDismissed(gameBanner.id)}
                      className="p-1 text-zinc-400 hover:text-zinc-200"
                      aria-label="Dismiss result"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}

              {/* A refresh that failed while the conversation stayed on screen.
                  Pinned above the scroller rather than inside it: the pane
                  auto-scrolls to the newest message, so a strip at the top of the
                  list would be scrolled out of sight immediately — and "these
                  messages are not updating" is exactly the thing that has to stay
                  in view while it is true. */}
              {isStale({ failed: Boolean(messagesFailure), count: messages.length }) ? (
                <StaleStrip
                  reason={messagesFailure}
                  onRetry={activeConvId ? () => onReloadMessages(activeConvId) : null}
                  className="mx-3 mb-2"
                />
              ) : null}

              {/* Messages List */}
              <div
                ref={messagesContainerRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  // One measurement, four consumers: the pill, the follow
                  // decision, the reflow pin and the keyboard pin all read this
                  // same number, so a pill that is showing is exactly a reader
                  // who will not be moved (src/lib/chatScroll.ts).
                  const gap = bottomGap(el);
                  bottomGapRef.current = gap;
                  const away = !isNearBottom(gap);
                  if (away !== jumpVisibleRef.current) {
                    jumpVisibleRef.current = away;
                    setShowJumpBottom(away);
                  }
                  // Scrolling home is the reader saying they have caught up, so
                  // the count is spent — silently keeping it would badge messages
                  // they have just read.
                  if (!away && newArrivalsRef.current !== 0) {
                    newArrivalsRef.current = 0;
                    setNewArrivals(0);
                  }
                }}
                style={{
                  backgroundImage: "url('/chat-bg-light.jpg') dark:url('/chat-bg-dark.jpg')",
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                  backgroundColor: "#efeae2 dark:#0b141a",
                }}
                className={`flex-1 min-h-0 p-3 space-y-2.5 overflow-y-auto overscroll-contain sm:max-h-[460px] ${
                  "bg-[#efeae2] dark:bg-[#0b141a]"
                }`}
              >
                {msgsPhase === "loading" ? (
                  <div className="space-y-2.5">
                    <Skeleton rows={4} shape="row" label="Loading this conversation" />
                    <SlowHint visible={msgsSlow} />
                  </div>
                ) : msgsPhase === "failed" ? (
                  <LoadFailed
                    reason={messagesFailure}
                    onRetry={activeConvId ? () => onReloadMessages(activeConvId) : null}
                    retrying={messagesLoading}
                    title="These messages didn't load"
                  />
                ) : msgsPhase === "empty" ? (
                  /* An empty conversation now says so. It used to render nothing
                     at all, which was also what a failed load looked like. */
                  <div className={`py-10 text-center text-xs ${subtle} space-y-1`}>
                    <p>No messages in this conversation yet.</p>
                    <p>Say hello — it will show up here.</p>
                  </div>
                ) : null}
                {(() => {
                  // Only this conversation's own messages. Rendering them while the
                  // pane is in any other state is how the previous chat's messages
                  // end up on screen under the next chat's name.
                  if (msgsPhase !== "ready") return null;
                  let firstUnreadIdx = -1;
                  if (initialUnreadCount > 0 && messages.length > 0) {
                    let remaining = initialUnreadCount;
                    for (let i = messages.length - 1; i >= 0; i--) {
                      if (messages[i].sender_id !== me?.id && Number(messages[i].is_system) !== 1) {
                        firstUnreadIdx = i;
                        remaining--;
                        if (remaining <= 0) break;
                      }
                    }
                  }
                  return messages.map((m, idx) => {
                  const mine = m.sender_id === me.id;
                  let reactions: Record<string, string[]> = {};
                  try {
                    reactions = JSON.parse(m.reactions || "{}");
                  } catch {
                    reactions = {};
                  }

                  const swipeOffset = swipingMsg?.id === m.id ? swipingMsg.dx : 0;
                  const showDateSep =
                    idx === 0 ||
                    new Date(m.created_at).toDateString() !==
                      new Date(messages[idx - 1].created_at).toDateString();
                  const showUnreadSep = idx === firstUnreadIdx && initialUnreadCount > 0;
                  const isSystem = Number(m.is_system) === 1;
                  // WhatsApp shows "You joined…" for your own events; other
                  // sentences ("was removed by…") keep the stored names.
                  const systemDisplayText = (() => {
                    const youTypes = new Set(["created", "joined_link", "joined", "left"]);
                    if (
                      mine &&
                      youTypes.has(String(m.system_type || "")) &&
                      m.sender_name &&
                      m.content.startsWith(m.sender_name)
                    ) {
                      return "You" + m.content.slice(m.sender_name.length);
                    }
                    return m.content;
                  })();

                  return (
                    <React.Fragment key={m.id}>
                      {showUnreadSep && (
                        <div className="flex justify-center my-2.5">
                          <span
                            className={`px-4 py-[7px] rounded-xl text-[13px] font-bold shadow-md tracking-wide ${
                              "bg-white text-zinc-800 border border-zinc-200 dark:bg-[#182229] dark:text-zinc-100 dark:border dark:border-white/5"
                            }`}
                          >
                            {initialUnreadCount} {initialUnreadCount === 1 ? "unread message" : "unread messages"}
                          </span>
                        </div>
                      )}
                      {showDateSep && (
                        <div className="flex justify-center my-2.5">
                          <span
                            className={`px-4 py-[7px] rounded-xl text-[13px] font-bold shadow-md tracking-wide ${
                              "bg-white text-zinc-800 border border-zinc-200 dark:bg-[#182229] dark:text-zinc-100 dark:border dark:border-white/5"
                            }`}
                          >
                            {fmtDateLabel(m.created_at, nowMs)}
                          </span>
                        </div>
                      )}
                    {isSystem ? (
                      <div className="flex justify-center my-2.5">
                        <span className="px-3.5 py-[7px] rounded-lg text-[12px] leading-snug text-center shadow-sm bg-[#d9fdd3] text-[#54656f] dark:bg-[#182229] dark:text-[#8696a0]">
                          ~ {systemDisplayText}
                        </span>
                      </div>
                    ) : (
                    <div
                      id={`msg-${m.id}`}
                      onTouchStart={(e) => {
                        if (m.is_deleted) return;
                        swipeStartXRef.current = e.touches[0].clientX;
                      }}
                      onTouchMove={(e) => {
                        if (swipeStartXRef.current === null || m.is_deleted) return;
                        const dx = e.touches[0].clientX - swipeStartXRef.current;
                        if (dx > 8) {
                          setSwipingMsg({ id: m.id, dx: Math.min(dx, 64) });
                        }
                      }}
                      onTouchEnd={() => {
                        if (swipingMsg?.id === m.id && swipingMsg.dx >= 44 && !m.is_deleted) {
                          setReplyTo(m);
                          inputRef.current?.focus();
                        }
                        swipeStartXRef.current = null;
                        setSwipingMsg(null);
                      }}
                      style={swipeOffset ? { transform: `translateX(${swipeOffset}px)`, transition: "none" } : { transition: "transform 150ms ease-out" }}
                      className={`flex flex-col ${mine ? "items-end" : "items-start"} relative`}
                    >
                      <div
                        onClick={() => !m.is_deleted && setSelectedMsgId(selectedMsgId === m.id ? null : m.id)}
                        className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs cursor-pointer relative transition-shadow ${
                          highlightMsgId === m.id ? "ring-2 ring-amber-400 shadow-[0_0_18px_rgba(251,191,36,0.35)]" : ""
                        } ${
                          mine
                            ? "bg-emerald-600 text-white rounded-br-sm"
                            : "bg-white border border-zinc-200 text-zinc-900 rounded-bl-sm dark:bg-zinc-800 dark:text-zinc-100 dark:rounded-bl-sm"
                        }`}
                      >
                        {Boolean(activeConv.is_group) && !mine && (
                          <div className="flex items-center gap-1.5 mb-1">
                            {m.sender_avatar ? (
                              <img
                                src={m.sender_avatar}
                                alt={m.sender_name}
                                className="w-4 h-4 rounded-full object-cover shrink-0"
                              />
                            ) : (
                              <div className="w-4 h-4 rounded-full bg-emerald-600/30 text-emerald-300 text-[9px] font-bold flex items-center justify-center shrink-0">
                                {(m.sender_name || "U").slice(0, 1).toUpperCase()}
                              </div>
                            )}
                            <span className="text-[11px] font-bold text-emerald-400 truncate">
                              {m.sender_name}
                            </span>
                            {Number(m.sender_is_owner) === 1 ? (
                              <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold uppercase tracking-wide shrink-0">
                                Owner
                              </span>
                            ) : Number(m.sender_is_admin) === 1 ? (
                              <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold uppercase tracking-wide shrink-0">
                                Admin
                              </span>
                            ) : null}
                          </div>
                        )}

                        {Number(m.is_forwarded) === 1 && !m.is_deleted && (
                          <div className="flex items-center gap-1 mb-1 text-[9px] font-bold uppercase tracking-wider opacity-70">
                            <Forward className="w-3 h-3" /> Forwarded
                          </div>
                        )}

                        {m.reply_to_content && !m.is_deleted && (
                          <div className="mb-1.5 px-2 py-1 rounded-lg bg-black/20 border-l-2 border-emerald-300 text-[11px] opacity-90">
                            <div className="font-semibold">{m.reply_to_sender}</div>
                            <div className="truncate">{m.reply_to_content}</div>
                          </div>
                        )}

                        {m.is_deleted || Number(m.deleted_for_everyone) === 1 ? (
                          <span className="italic opacity-70">🚫 This message was deleted</span>
                        ) : Number(m.view_once) === 1 ? (
                          Number(m.view_once_opened_at || 0) > 0 ? (
                            <div className="flex items-center gap-2 py-1 px-2 rounded-xl bg-black/10 dark:bg-white/5 text-xs italic opacity-75">
                              <span className="inline-flex items-center justify-center w-5 h-5 rounded-full border border-current text-[10px] font-bold">
                                1
                              </span>
                              <span>Opened</span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void openViewOnce(m);
                              }}
                              className="flex items-center gap-2 py-1.5 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 text-xs font-semibold transition"
                            >
                              <span className="inline-flex items-center justify-center w-5 h-5 rounded-full border border-emerald-400 text-[10px] font-bold">
                                1
                              </span>
                              <span>
                                {m.media_mime?.startsWith("video/")
                                  ? "Video"
                                  : m.media_mime?.startsWith("audio/")
                                  ? "Audio"
                                  : "Photo"}
                              </span>
                            </button>
                          )
                        ) : (
                          <>
                            {m.media_url && m.media_mime?.startsWith("image/") && (
                              <div className="rounded-xl overflow-hidden mb-1.5">
                                <PostMedia
                                  url={m.media_url}
                                  mime={m.media_mime}
                                  alt="attachment"
                                  width={m.media_width}
                                  height={m.media_height}
                                  bgColor={m.media_bg_color}
                                  lqip={m.media_lqip}
                                  dataSaver={dataSaver}
                                />
                              </div>
                            )}
                            {m.media_url && m.media_mime?.startsWith("video/") && (
                              <div className="rounded-xl overflow-hidden mb-1.5">
                                <PostMedia
                                  url={m.media_url}
                                  mime={m.media_mime}
                                  width={m.media_width}
                                  height={m.media_height}
                                  bgColor={m.media_bg_color}
                                  lqip={m.media_lqip}
                                  dataSaver={dataSaver}
                                />
                              </div>
                            )}
                            {m.media_url && m.media_mime?.startsWith("audio/") && (
                              <PostMedia
                                url={m.media_url}
                                mime={m.media_mime}
                                audioFrame={<audio src={m.media_url} controls className="w-52 h-8 mb-1" />}
                              />
                            )}
                            {m.content && (
                              <SeeMoreText className="whitespace-pre-wrap break-words" lines={6} buttonClassName="mt-1 text-[11px] font-bold text-emerald-400 hover:text-emerald-300">
                                {m.content}
                              </SeeMoreText>
                            )}
                          </>
                        )}

                        <div className="flex items-center justify-end gap-1 text-[10px] opacity-75 mt-1">
                          {Number(m.edited_at) > 0 && <span className="italic">edited</span>}
                          <span>{fmtTime(m.created_at)}</span>
                          {mine && (
                            m.status === "read" ? (
                              <CheckCheck className="w-3.5 h-3.5 text-sky-400" aria-label="Read" />
                            ) : m.status === "delivered" ? (
                              <CheckCheck className="w-3.5 h-3.5 opacity-75" aria-label="Delivered" />
                            ) : (
                              <Check className="w-3.5 h-3.5 opacity-75" aria-label="Sent" />
                            )
                          )}
                          {/* Group read receipts: how many of the members who
                              were already here when this was sent have opened
                              the chat past it. Direct chats keep the plain
                              ticks — there the "M" would always be 1 and the
                              eye would only repeat what the tick just said. */}
                          {Boolean(activeConv?.is_group) && Number(m.seen_of || 0) > 0 && (
                            <span
                              data-seen-count
                              className={`inline-flex items-center gap-0.5 ${
                                Number(m.seen_by || 0) >= Number(m.seen_of || 0) ? "text-sky-400" : ""
                              }`}
                              title={`Seen by ${Number(m.seen_by || 0)} of ${Number(m.seen_of || 0)} members`}
                              aria-label={`Seen by ${Number(m.seen_by || 0)} of ${Number(m.seen_of || 0)} members`}
                            >
                              <Eye className="w-3 h-3" aria-hidden="true" />
                              {Number(m.seen_by || 0)}/{Number(m.seen_of || 0)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Reactions row */}
                      {Object.keys(reactions).length > 0 && (
                        <div className="flex gap-1 mt-0.5 px-1">
                          {Object.entries(reactions).map(([em, users]) => (
                            <button
                              key={em}
                              onClick={() => reactOrDelete(m.id, "react", em)}
                              className="px-1.5 py-0.5 rounded-full text-[11px] bg-zinc-800 border border-zinc-700"
                            >
                              {em} {users.length}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Quick Action Popover (React / Reply / Delete) */}
                      {selectedMsgId === m.id && !m.is_deleted && (
                        <div className={`mt-1 flex items-center gap-1 px-2 py-1 rounded-full border shadow-lg ${cardBg}`}>
                          {QUICK_EMOJIS.map((em) => (
                            <button
                              key={em}
                              onClick={() => reactOrDelete(m.id, "react", em)}
                              className="hover:scale-125 transition text-sm px-0.5"
                            >
                              {em}
                            </button>
                          ))}
                          <button
                            onClick={() => {
                              setReplyTo(m);
                              setSelectedMsgId(null);
                            }}
                            title="Reply"
                            className="p-1 text-emerald-400"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                          {mine &&
                            Number(m.is_system) !== 1 &&
                            Date.now() - m.created_at < EDIT_WINDOW_MS && (
                              <button
                                onClick={() => {
                                  setEditingMsg(m);
                                  setMsgText(m.content || "");
                                  setSelectedMsgId(null);
                                  inputRef.current?.focus();
                                }}
                                title="Edit"
                                aria-label="Edit message"
                                className="p-1 text-zinc-300 dark:text-zinc-400"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                          <button
                            onClick={() => {
                              setForwardMsg(m);
                              setForwardTargets([]);
                              setForwardFilter("");
                              setSelectedMsgId(null);
                            }}
                            title="Forward"
                            aria-label="Forward message"
                            className="p-1 text-sky-400"
                          >
                            <Forward className="w-3.5 h-3.5" />
                          </button>
                          {isGroupAdmin && (
                            <button
                              onClick={() => {
                                void togglePin(m.id, Number(m.pinned_at) > 0);
                                setSelectedMsgId(null);
                              }}
                              title={Number(m.pinned_at) > 0 ? "Unpin message" : "Pin message"}
                              aria-label={Number(m.pinned_at) > 0 ? "Unpin message" : "Pin message"}
                              className="p-1 text-amber-400"
                            >
                              {Number(m.pinned_at) > 0 ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                            </button>
                          )}
                          <button
                            onClick={() => setDeleteTargetMsg(m)}
                            title="Delete"
                            aria-label="Delete message"
                            className="p-1 text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          {!mine && !m.is_deleted && (
                            <button
                              onClick={() => {
                                setReportReason("");
                                setSafetyNotice("");
                                setReportingMsg(m);
                              }}
                              title="Report message"
                              aria-label="Report message"
                              className="p-1 text-amber-400"
                            >
                              <Flag className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    )}
                    </React.Fragment>
                  );
                });
                })()}

                {/* Your own words that have not reached the server yet. A queued
                    message wears a clock from the moment of the tap; a refused
                    one wears its reason and the way forward. Silence is the one
                    state this thread is not allowed to show. */}
                {outboxItems.map((q) => (
                  <div key={q.id} className="flex justify-end">
                    <div
                      className={`max-w-[78%] px-3 py-2 rounded-2xl rounded-br-sm bg-emerald-600 text-white ${
                        q.status === "failed" ? "ring-1 ring-rose-400" : "opacity-80"
                      }`}
                    >
                      {(q.mediaBlobId || q.mediaUrl) && <QueuedMediaThumb item={q} />}
                      {q.content ? <div className="text-sm whitespace-pre-wrap break-words">{q.content}</div> : null}
                      <div className="flex items-center justify-end gap-1 mt-1 text-[10px] text-emerald-100">
                        {q.status === "failed" ? (
                          <>
                            <AlertTriangle className="w-3 h-3 text-rose-300 shrink-0" />
                            <span className="truncate max-w-[130px]">{q.failedReason || "Not sent"}</span>
                            <button
                              type="button"
                              onClick={() => {
                                retryOutboxItem(q.id);
                                void flushOfflineOutbox();
                              }}
                              className="underline font-bold text-white ml-1"
                            >
                              Retry
                            </button>
                            <button
                              type="button"
                              onClick={() => removeOutboxItem(q.id)}
                              className="underline text-rose-200 ml-1"
                            >
                              Delete
                            </button>
                          </>
                        ) : (
                          <>
                            <Clock className="w-3 h-3 shrink-0" />
                            <span>waiting for connection</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
                {showJumpBottom && (
                  <div className="sticky bottom-24 -mb-12 flex justify-end pointer-events-none z-20">
                    <button
                      type="button"
                      onClick={() => {
                        scrollToBottom();
                        jumpVisibleRef.current = false;
                        setShowJumpBottom(false);
                        // The tap IS the reader catching up: the count is spent
                        // the moment it is used, not left to badge messages they
                        // are now looking at.
                        newArrivalsRef.current = 0;
                        setNewArrivals(0);
                      }}
                      aria-label={
                        newArrivals > 0
                          ? `Jump to ${newArrivals} new ${newArrivals === 1 ? "message" : "messages"}`
                          : "Jump to latest messages"
                      }
                      title={newArrivals > 0 ? `${newArrivals} new` : "Jump to latest"}
                      className="pointer-events-auto mr-1 w-10 h-10 rounded-full bg-zinc-800/95 border border-zinc-700 text-zinc-200 shadow-lg flex items-center justify-center active:scale-95 transition relative"
                    >
                      <ArrowDown className="w-4 h-4" />
                      {/* What arrived while you were reading. An arrow alone says
                          "there is more down there"; it does not say how much you
                          missed, which is the only thing that tells a reader
                          whether the trip back is worth it. */}
                      {newArrivals > 0 && (
                        <span
                          data-new-arrivals={newArrivals}
                          className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-500 text-[10px] font-bold text-white flex items-center justify-center shadow border border-zinc-900/40"
                        >
                          {newArrivals > 99 ? "99+" : newArrivals}
                        </span>
                      )}
                    </button>
                  </div>
                )}
                <div ref={bottomRef} />
              </div>

              {/* Reply Preview */}
              {replyTo && (
                <div className={`px-3 py-1.5 border-t flex items-center justify-between text-xs ${"bg-zinc-100 border-zinc-200 dark:bg-zinc-900 dark:border-zinc-800"}`}>
                  <div className="truncate">
                    <span className="font-bold text-emerald-400">Replying to {replyTo.sender_name}: </span>
                    <span className={subtle}>{replyTo.content || "Media"}</span>
                  </div>
                  <button onClick={() => setReplyTo(null)}><X className="w-4 h-4" /></button>
                </div>
              )}

              {/* Group poll banner */}
              {pollBanner && pollBanner.id !== pollBannerDismissed && (
                <div
                  className={`relative z-10 flex items-center gap-2 px-3 py-1.5 border-b ${
                    "bg-sky-50 border-sky-200 dark:bg-sky-950/60 dark:border-sky-800/50"
                  }`}
                >
                  {pollBanner.status === "live" ? (
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
                    </span>
                  ) : (
                    <BarChart3 className="w-4 h-4 text-sky-400 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className={`text-[9px] font-bold uppercase tracking-wide ${pollBanner.status === "live" ? "text-emerald-400" : "text-sky-400"}`}>
                      {pollBanner.status === "live" ? "Poll voting open" : pollBanner.status === "scheduled" ? "Poll scheduled" : "Poll closed"}
                    </div>
                    <div className={`text-[11px] truncate ${"text-zinc-800 dark:text-zinc-100"}`}>
                      <span className="font-semibold">{pollBanner.title}</span>
                      <span className="opacity-80">
                        {" "}
                        · {pollBanner.options.length} options · {pollBanner.voter_count} voted
                      </span>
                    </div>
                    {pollBanner.status === "scheduled" && (
                      <div className="text-[9.5px] text-sky-300/90">
                        {new Date(pollBanner.start_time).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      </div>
                    )}
                  </div>
                  {pollBanner.status === "closed" || pollBanner.status === "cancelled" ? (
                    <button
                      type="button"
                      onClick={() => setPollBannerDismissed(pollBanner.id)}
                      className="p-1 text-zinc-400 hover:text-zinc-200"
                      aria-label="Dismiss poll result"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => playPoll(pollBanner)}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold uppercase tracking-wide shrink-0 active:scale-95 transition ${
                        pollBanner.status === "live"
                          ? "bg-emerald-500 hover:bg-emerald-400 text-black"
                          : "border border-sky-500/50 text-sky-300"
                      }`}
                    >
                      {pollBanner.status === "live" ? (pollBanner.my_votes.length > 0 ? "Results" : "Vote") : "View"}
                    </button>
                  )}
                </div>
              )}

              {/* Group event banner */}
              {eventBanner && eventBanner.id !== eventBannerDismissed && (
                <div
                  className={`relative z-10 flex items-center gap-2 px-3 py-1.5 border-b ${
                    "bg-amber-50 border-amber-200 dark:bg-amber-950/50 dark:border-amber-800/50"
                  }`}
                >
                  {eventBanner.sales_open ? (
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
                    </span>
                  ) : (
                    <CalendarDays className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className={`text-[9px] font-bold uppercase tracking-wide ${eventBanner.sales_open ? "text-emerald-400" : "text-amber-400"}`}>
                      {eventBanner.sales_open ? "Event tickets on sale" : "Event scheduled"}
                    </div>
                    <div className={`text-[11px] truncate ${"text-zinc-800 dark:text-zinc-100"}`}>
                      <span className="font-semibold">{eventBanner.title}</span>
                      <span className="opacity-80">
                        {" "}
                        · {eventBanner.price_cents > 0 ? `$${(eventBanner.price_cents / 100).toFixed(2)}` : "free"} · {eventBanner.tickets_sold}/{eventBanner.total_tickets > 0 ? eventBanner.total_tickets : "∞"} sold
                      </span>
                    </div>
                    <div className="text-[9.5px] text-amber-300/90">
                      {new Date(eventBanner.start_time).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      {eventBanner.location ? ` · ${eventBanner.location}` : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEvent(eventBanner)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold uppercase tracking-wide shrink-0 active:scale-95 transition ${
                      eventBanner.sales_open
                        ? "bg-emerald-500 hover:bg-emerald-400 text-black"
                        : "border border-amber-500/50 text-amber-300"
                    }`}
                  >
                    {eventBanner.sales_open ? (eventBanner.my_ticket?.status === "valid" ? "My ticket" : "Tickets") : "View"}
                  </button>
                </div>
              )}

              {/* Authentic WhatsApp Bottom Input Bar */}
              {Boolean(activeConv.is_group) && Boolean(activeConv.only_admins_send) && !Boolean(activeConv.i_am_admin) ? (
                <div
                  className={`px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-xs border-t shrink-0 ${
                    "bg-[#efeae2] border-zinc-200 text-zinc-600 dark:bg-[#0b141a] dark:border-[#222e35] dark:text-zinc-400"
                  }`}
                >
                  Only <span className="font-semibold text-emerald-500">admins</span> can send messages
                </div>
              ) : (
              <>
              {editingMsg && (
                <div className="px-4 py-2 flex items-center justify-between gap-2 border-t text-xs bg-[#efeae2] border-zinc-200 dark:bg-[#0b141a] dark:border-[#222e35]">
                  <div className="flex items-center gap-2 min-w-0">
                    <Pencil className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span className="font-semibold text-emerald-500 shrink-0">Editing message</span>
                    <span className="truncate text-zinc-500 dark:text-zinc-400">{editingMsg.content}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMsg(null);
                      setMsgText("");
                    }}
                    aria-label="Cancel editing"
                    className="p-1 text-zinc-500 hover:text-zinc-300 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  submitDraft();
                }}
                className={`px-2 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] flex items-end gap-2 shrink-0 ${
                  "bg-[#efeae2] dark:bg-[#0b141a]"
                }`}
              >
                <input ref={fileRef} type="file" accept="image/*,video/mp4,video/webm,audio/*" multiple onChange={handleAttach} className="hidden" />
                {voiceDraft ? (
                  <div className="flex-1 min-w-0 rounded-[22px] bg-white dark:bg-[#202c33] px-3 py-3 shadow-sm space-y-3">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={toggleReviewPlay}
                        aria-label={reviewPlaying ? "Pause preview" : "Play preview"}
                        className="w-9 h-9 rounded-full bg-black/10 dark:bg-white/10 flex items-center justify-center shrink-0"
                      >
                        {reviewPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 translate-x-[1px]" />}
                      </button>
                      <div className="flex-1 min-w-0 flex items-center gap-[3px] h-8" aria-hidden>
                        {Array.from({ length: 32 }, (_, i) => {
                          const h = 5 + ((i * 37 + voiceDraft.secs * 13) % 15);
                          const played = reviewTime > 0 && i / 32 <= reviewTime / Math.max(voiceDraft.secs, 1);
                          return (
                            <span
                              key={i}
                              className={`flex-1 rounded-full ${played ? "bg-emerald-400" : "bg-zinc-400/60 dark:bg-zinc-500/60"}`}
                              style={{ height: `${h}px` }}
                            />
                          );
                        })}
                      </div>
                      <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
                        {fmtMMSS(voiceDraft.secs)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setViewOnceMode((v) => !v)}
                        title={viewOnceMode ? "View once: ON" : "View once: OFF"}
                        aria-label="Toggle view once voice note"
                        className={`w-8 h-8 rounded-full border-2 border-dashed text-xs font-bold flex items-center justify-center shrink-0 transition ${
                          viewOnceMode
                            ? "border-emerald-400 text-emerald-400 bg-emerald-500/10"
                            : "border-zinc-400/70 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        1
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={discardVoiceDraft}
                        aria-label="Discard voice note"
                        className="w-11 h-11 rounded-full bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 flex items-center justify-center shrink-0"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={resumeVoice}
                        className="flex-1 h-11 rounded-full bg-[#00a884]/15 hover:bg-[#00a884]/25 text-[#e9edef] text-sm font-semibold flex items-center justify-center gap-2"
                      >
                        <Mic className="w-4 h-4" /> Resume
                      </button>
                      <button
                        type="button"
                        onClick={sendVoiceDraft}
                        aria-label="Send voice note"
                        className="w-11 h-11 rounded-full bg-[#00a884] hover:bg-[#06cf9c] text-white flex items-center justify-center shrink-0 active:scale-95 transition"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </div>
                    <audio
                      ref={reviewAudioRef}
                      src={voiceDraft.url}
                      onTimeUpdate={(e) => setReviewTime(e.currentTarget.currentTime)}
                      onEnded={() => {
                        setReviewPlaying(false);
                        setReviewTime(0);
                      }}
                      className="hidden"
                    />
                  </div>
                ) : (
                  <>
                <div
                  onPointerUp={(e) => {
                    // Tapping anywhere on the pill focuses the composer (never a dead tap),
                    // but leave the attach button's own gesture alone.
                    if ((e.target as HTMLElement).closest("button")) return;
                    inputRef.current?.focus();
                  }}
                  className={`flex-1 min-w-0 flex flex-wrap items-end rounded-[22px] px-3 py-1 shadow-sm ${
                    "bg-white text-zinc-900 dark:bg-[#202c33] dark:text-[#e9edef]"
                  }`}
                >
                  {recording && (
                    <div className="flex items-center gap-2 px-1 pt-2 w-full">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                      <span className="text-xs font-mono text-rose-400 shrink-0">{fmtMMSS(recSecs)}</span>
                      <span className="flex-1 min-w-0 text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        Recording… tap stop to review before sending
                      </span>
                      <button
                        type="button"
                        onClick={cancelRecording}
                        aria-label="Cancel recording"
                        className="p-1 text-zinc-400 hover:text-red-400 shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                  {pendingMedia.length > 0 && (
                    <div className="flex items-center gap-2 px-1 pt-2 w-full">
                      <div className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto py-1">
                        {pendingMedia.map((pm, i) => (
                          <div key={`${pm.url}-${i}`} className="relative shrink-0">
                            {brokenThumbs.includes(pm.url) ? (
                              // The bytes will not open here. A torn 12×12 glyph
                              // is indistinguishable from a dark thumbnail, so
                              // the tile says it in words instead.
                              <span className="w-12 h-12 rounded-lg bg-rose-500/15 border border-rose-500/40 flex items-center justify-center px-0.5 text-center text-[8px] font-bold leading-tight text-rose-300">
                                Can&apos;t open
                              </span>
                            ) : pm.mime.startsWith("image/") ? (
                              <img
                                onError={() => setBrokenThumbs((b) => (b.includes(pm.url) ? b : [...b, pm.url]))}
                                src={pm.url}
                                alt={`Attachment ${i + 1}`}
                                className="w-12 h-12 rounded-lg object-cover"
                              />
                            ) : pm.mime.startsWith("video/") ? (
                              <video src={pm.url}
                                onError={() => setBrokenThumbs((b) => (b.includes(pm.url) ? b : [...b, pm.url]))}
                                muted
                                playsInline
                                preload="metadata"
                                aria-label={`Attachment ${i + 1}`}
                                className="w-12 h-12 rounded-lg object-cover"
                              />
                            ) : (
                              <span className="w-12 h-12 rounded-lg bg-black/10 dark:bg-white/10 flex items-center justify-center">
                                <Music2 className="w-5 h-5" />
                              </span>
                            )}
                            <span className="absolute -top-1 -left-1 w-4 h-4 rounded-full bg-emerald-500 text-zinc-950 text-[9px] font-bold flex items-center justify-center">
                              {i + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const gone = pendingMedia[i];
                                if (gone?.file && gone.url.startsWith("blob:")) URL.revokeObjectURL(gone.url);
                                setPendingMedia(pendingMedia.filter((_, j) => j !== i));
                              }}
                              aria-label={`Remove attachment ${i + 1}`}
                              className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-zinc-900/90 border border-zinc-600 text-zinc-200 flex items-center justify-center hover:text-red-400"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                        {uploadingAttach > 0 && (
                          <span className="w-12 h-12 rounded-lg bg-black/10 dark:bg-white/10 flex items-center justify-center shrink-0">
                            <Loader2 className="w-5 h-5 animate-spin text-zinc-400" />
                          </span>
                        )}
                      </div>
                      {pendingMedia.length === 1 && (
                        <button
                          type="button"
                          onClick={() => setViewOnceMode((v) => !v)}
                          title={viewOnceMode ? "View once: ON" : "View once: OFF"}
                          aria-label="Toggle view once media"
                          className={`w-7 h-7 rounded-full border text-xs font-bold flex items-center justify-center shrink-0 transition ${
                            viewOnceMode
                              ? "bg-emerald-500 border-emerald-400 text-zinc-950"
                              : "border-zinc-500/50 text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          1
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          for (const pm of pendingMedia) {
                            if (pm.file && pm.url.startsWith("blob:")) URL.revokeObjectURL(pm.url);
                          }
                          setPendingMedia([]);
                          setViewOnceMode(false);
                        }}
                        aria-label="Cancel attachments"
                        className="p-1 text-zinc-400 hover:text-red-400 shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                  {msgText.length > MAX_CONTENT_CHARS * 0.8 && (
                    /* The countdown appears as you approach the ceiling and turns
                       red past it: the limit is stated before the send button can
                       refuse, never after. */
                    <div
                      data-char-counter
                      className={`px-3 pt-1 text-[10px] font-bold text-right tabular-nums ${
                        msgText.length > MAX_CONTENT_CHARS ? "text-rose-400" : "text-[#8696a0]"
                      }`}
                    >
                      {msgText.length.toLocaleString()} / {MAX_CONTENT_CHARS.toLocaleString()}
                    </div>
                  )}
                  <textarea
                    ref={inputRef}
                    value={msgText}
                    rows={1}
                    inputMode="text"
                    enterKeyHint="send"
                    autoComplete="off"
                    autoCorrect="on"
                    spellCheck
                    onChange={(e) => {
                      setMsgText(e.target.value);
                      // Words in the box are the signal; an emptied box simply
                      // stops heartbeating and the indicator retires on its ttl.
                      if (e.target.value) signalTyping("text");
                      const el = e.currentTarget;
                      el.style.height = "auto";
                      el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
                      scrollToBottom();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        submitDraft();
                      }
                    }}
                    onFocus={() => {
                      setTimeout(scrollToBottom, 120);
                      setTimeout(scrollToBottom, 350);
                    }}
                    placeholder={pendingMedia.length ? "Add a caption…" : "Message"}
                    className="flex-1 min-w-0 bg-transparent px-1 py-1.5 text-base leading-5 outline-none resize-none max-h-[120px] overflow-y-auto placeholder:text-[#8696a0]"
                  />
                  <button
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => fileRef.current?.click()}
                    className="p-1.5 mb-0.5 rounded-full text-[#8696a0] hover:text-[#e9edef] shrink-0"
                    aria-label="Attach media"
                  >
                    <Paperclip className="w-5 h-5" />
                  </button>
                </div>
                {msgText.trim() || pendingMedia.length ? (
                  <button
                    type="submit"
                    aria-label="Send message"
                    onPointerDown={(e) => e.preventDefault()}
                    onTouchStart={(e) => e.stopPropagation()}
                    className="relative w-11 h-11 mb-0.5 rounded-full bg-[#00a884] hover:bg-[#06cf9c] text-white flex items-center justify-center shadow-md shrink-0 active:scale-95 transition"
                  >
                    <Send className="w-4 h-4" />
                    {pendingMedia.length > 1 && (
                      <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-white text-zinc-900 text-[10px] font-bold flex items-center justify-center border border-zinc-300">
                        {pendingMedia.length}
                      </span>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={toggleVoice}
                    aria-label={recording ? "Stop recording and review" : "Record voice note"}
                    className={`w-11 h-11 mb-0.5 rounded-full flex items-center justify-center shrink-0 ${recording ? "bg-rose-500 text-white" : "bg-emerald-600 text-white"}`}
                  >
                    {recording ? <Square className="w-4 h-4 fill-current" /> : <Mic className="w-4 h-4" />}
                  </button>
                )}
                  </>
                )}
              </form>
              </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Chat safety: report the chat, or block the person in a DM */}
      {safetyOpen && activeConv && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center"
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setSafetyOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl border p-4 space-y-3 ${
              "bg-white border-zinc-200 text-zinc-900 dark:bg-[#111b21] dark:border-[#222e35] dark:text-zinc-100"
            }`}
            role="dialog"
            aria-modal="true"
            aria-label="Chat safety"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-amber-400" /> Safety
              </h3>
              <button type="button" onClick={() => setSafetyOpen(false)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className={`text-[11px] leading-relaxed ${subtle}`}>
              {activeConv.is_group
                ? "Report this group if it's being used for spam, scams or harassment. Reports go to Elsku's moderators — not to the group."
                : `Report a message, or block @${activeConv.peer_username}. Blocking stops new messages in both directions.`}
            </p>

            <button
              type="button"
              disabled={safetyBusy}
              onClick={() =>
                void submitReport(
                  "conversation",
                  activeConv.id,
                  activeConv.is_group ? "Reported group" : "Reported conversation"
                )
              }
              className="w-full py-2.5 rounded-xl border border-amber-500/40 text-amber-500 text-xs font-semibold disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              <Flag className="w-3.5 h-3.5" />
              {activeConv.is_group ? "Report this group" : "Report this chat"}
            </button>

            {!activeConv.is_group && activeConv.peer_username && (
              <button
                type="button"
                disabled={safetyBusy}
                onClick={() => void blockPeer()}
                className="w-full py-2.5 rounded-xl border border-rose-500/40 text-rose-400 text-xs font-semibold disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                <Ban className="w-3.5 h-3.5" />
                Block @{activeConv.peer_username}
              </button>
            )}

            {safetyNotice && <p className="text-[11px] text-emerald-400">{safetyNotice}</p>}
          </div>
        </div>
      )}

      {/* Report a single message */}
      {reportingMsg && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center"
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setReportingMsg(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl border p-4 space-y-3 ${
              "bg-white border-zinc-200 text-zinc-900 dark:bg-[#111b21] dark:border-[#222e35] dark:text-zinc-100"
            }`}
            role="dialog"
            aria-modal="true"
            aria-label="Report message"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <Flag className="w-4 h-4 text-amber-400" /> Report message
              </h3>
              <button type="button" onClick={() => setReportingMsg(null)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className={`rounded-xl border p-2 text-[11px] ${"border-zinc-200 bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800/60"}`}>
              <span className="font-semibold">{reportingMsg.sender_name}: </span>
              <span className={subtle}>{reportingMsg.content || "Media"}</span>
            </div>

            <p className={`text-[11px] ${subtle}`}>
              Only moderators see this report. The sender isn't told.
            </p>

            <div className="flex flex-wrap gap-1.5">
              {["Harassment or abuse", "Spam or scam", "Sexual or violent content", "Hate speech", "Something else"].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReportReason(r)}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
                    reportReason === r
                      ? "border-emerald-500 text-emerald-400 bg-emerald-500/10"
                      : "border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={safetyBusy || !reportReason}
              onClick={async () => {
                const ok = await submitReport("message", reportingMsg.id, reportReason);
                if (ok) setReportingMsg(null);
              }}
              className="w-full py-2.5 rounded-xl bg-amber-500 text-black text-xs font-bold disabled:opacity-50"
            >
              {safetyBusy ? "Sending…" : "Send report"}
            </button>

            {safetyNotice && <p className="text-[11px] text-emerald-400">{safetyNotice}</p>}
          </div>
        </div>
      )}

      {/* Group info (opened by tapping the group header) */}
      {groupInfoOpen && activeConvId && (
        <GroupInfoSheet
          conversationId={activeConvId}
          me={me}
          dark={dark}
          onOpenStore={onOpenStore}
          onClose={() => setGroupInfoOpen(false)}
          onChanged={() => onReloadConversations()}
          onExited={() => {
            setGroupInfoOpen(false);
            setActiveConvId(null);
            onReloadConversations();
          }}
          onPlayGame={(g) => {
            setGroupInfoOpen(false);
            void playGame(g);
          }}
          onPlayPoll={(p) => {
            setGroupInfoOpen(false);
            playPoll(p);
          }}
          onOpenEvent={(e) => {
            setGroupInfoOpen(false);
            openEvent(e);
          }}
          showToast={showToast}
        />
      )}

      {/* Group event (opened from the banner or Group Info) */}
      {eventOpen && eventBanner && activeConvId && (
        <EventModal
          eventId={eventBanner.id}
          dark={dark}
          onClose={() => setEventOpen(false)}
          showToast={showToast}
        />
      )}

      {/* Group poll (opened from the banner or Group Info) */}
      {pollOpen && pollBanner && activeConvId && (
        <PollModal
          pollId={pollBanner.id}
          dark={dark}
          onClose={() => setPollOpen(false)}
          showToast={showToast}
        />
      )}

      {/* Quiz game (opened from the group banner) */}
      {quizOpen && gameBanner && activeConvId && (
        <QuizGameModal
          gameId={gameBanner.id}
          me={me}
          dark={dark}
          onClose={() => {
            setQuizOpen(false);
            // banner poll refreshes within ~5s; force an immediate conversation refresh too
            onReloadMessages(activeConvId);
          }}
          showToast={showToast}
        />
      )}

      {/* New DM / Group Modal — People You Follow Picker */}
      {newChatModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" onClick={(e) => {
          e.stopPropagation();
          if (e.target === e.currentTarget) setNewChatModal(null);
        }}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={createConversation}
            className={`w-full max-w-sm rounded-2xl border p-5 space-y-3 ${cardBg}`}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">
                {newChatModal === "group" ? "New Group Chat" : "New Chat — People You Follow"}
              </h3>
              <button type="button" onClick={() => setNewChatModal(null)}><X className="w-4 h-4" /></button>
            </div>

            {newChatModal === "group" && (
              <input
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                placeholder="Group name (e.g. Lagos Squad)"
                required
                className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm outline-none"
              />
            )}

            <input
              value={contactFilter}
              onChange={(e) => setContactFilter(e.target.value)}
              placeholder="Search people you follow..."
              className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm outline-none"
            />

            <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
              {followingList
                .filter((u) => {
                  const q = contactFilter.trim().toLowerCase();
                  if (!q) return true;
                  return u.display_name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q);
                })
                .map((u) => {
                  const isPicked =
                    newChatModal === "dm"
                      ? targetUsername === u.username
                      : selectedGroupUsers.includes(u.username);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => {
                        if (newChatModal === "dm") {
                          setTargetUsername(u.username);
                        } else {
                          setSelectedGroupUsers((prev) => {
                            const next = prev.includes(u.username)
                              ? prev.filter((x) => x !== u.username)
                              : [...prev, u.username];
                            setGroupMembers(next.join(", "));
                            return next;
                          });
                        }
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl border text-left transition ${
                        isPicked
                          ? "border-emerald-500 bg-emerald-500/15"
                          : "border-transparent hover:bg-white/5"
                      }`}
                    >
                      <img
                        src={u.avatar_url || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(u.username)}`}
                        alt={u.display_name}
                        className="w-9 h-9 rounded-full object-cover bg-zinc-800 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold truncate">{u.display_name}</div>
                        <div className="text-xs text-zinc-400 truncate">@{u.username}</div>
                      </div>
                      {isPicked && <span className="text-xs font-bold text-emerald-400">✓</span>}
                    </button>
                  );
                })}
              {followingLoading && followingList.length === 0 && (
                <div className="text-xs text-zinc-400 text-center py-6">Loading people you follow…</div>
              )}
              {!followingLoading && followingError && (
                <div className="text-xs text-rose-400 text-center py-6 space-y-2">
                  <div>{followingError}</div>
                  <button
                    type="button"
                    onClick={() => setFollowingReloadKey((k) => k + 1)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                  >
                    Try again
                  </button>
                </div>
              )}
              {!followingLoading && !followingError && followingList.length === 0 && (
                <div className="text-xs text-zinc-400 text-center py-6">
                  You&apos;re not following anyone yet. Follow people from the feed or Discover to chat with them!
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={newChatModal === "dm" ? !targetUsername : !groupTitle.trim()}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-40"
            >
              {newChatModal === "group"
                ? `Create Group${selectedGroupUsers.length ? ` (${selectedGroupUsers.length})` : ""}`
                : targetUsername
                ? `Start Chat with @${targetUsername}`
                : "Select Someone to Chat"}
            </button>
          </form>
        </div>
      )}
      {/* Forward Message Picker */}
      {forwardMsg && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center"
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget && !forwarding) setForwardMsg(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm rounded-t-3xl sm:rounded-3xl border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-3 max-h-[84vh] ${cardBg}`}
            role="dialog"
            aria-modal="true"
            aria-label="Forward message"
          >
            <div className="flex items-center justify-between shrink-0">
              <h3 className="font-bold text-base flex items-center gap-2">
                <Forward className="w-4 h-4 text-sky-400" /> Forward message
              </h3>
              <button type="button" onClick={() => setForwardMsg(null)} disabled={forwarding} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Preview of what is being forwarded */}
            <div className={`shrink-0 px-3 py-2 rounded-xl text-[11px] border ${"border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300"}`}>
              <span className="font-bold block mb-0.5 opacity-70">{forwardMsg.sender_name || "Unknown"}</span>
              <span className="block truncate">
                {forwardMsg.content
                  ? forwardMsg.content
                  : forwardMsg.media_mime?.startsWith("image/")
                    ? "📷 Photo"
                    : forwardMsg.media_mime?.startsWith("video/")
                      ? "🎬 Video"
                      : forwardMsg.media_mime?.startsWith("audio/")
                        ? "🎤 Voice note"
                        : "Attachment"}
              </span>
            </div>

            <input
              value={forwardFilter}
              onChange={(e) => setForwardFilter(e.target.value)}
              placeholder="Search chats or groups…"
              autoFocus
              className="shrink-0 w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm outline-none"
            />

            <div className="overflow-y-auto space-y-1.5 pr-0.5 min-h-0">
              {conversations
                .filter((c) => {
                  const q = forwardFilter.trim().toLowerCase();
                  if (!q) return true;
                  return (c.peer_name || "").toLowerCase().includes(q) || (c.peer_username || "").toLowerCase().includes(q);
                })
                .map((c) => {
                  const picked = forwardTargets.includes(c.id);
                  const name = c.peer_name || "Chat";
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setForwardTargets((prev) => (picked ? prev.filter((x) => x !== c.id) : [...prev, c.id]))
                      }
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl border text-left transition ${
                        picked ? "border-sky-500 bg-sky-500/15" : "border-transparent hover:bg-white/5"
                      }`}
                      aria-pressed={picked}
                    >
                      <div className="w-10 h-10 rounded-full overflow-hidden bg-emerald-700/60 flex items-center justify-center text-xs font-bold text-emerald-100 shrink-0">
                        {c.is_group ? (
                          <Users className="w-5 h-5" />
                        ) : c.peer_avatar ? (
                          <img src={c.peer_avatar} alt={name} className="w-full h-full object-cover" />
                        ) : (
                          (name || "C").slice(0, 2).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold truncate">{name}</div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          {c.is_group ? `Group · ${c.member_count || 0} members` : c.peer_username ? `@${c.peer_username}` : "Direct message"}
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          picked ? "bg-sky-500 border-sky-500 text-white" : "border-zinc-600"
                        }`}
                      >
                        {picked && <Check className="w-3 h-3" />}
                      </span>
                    </button>
                  );
                })}
              {conversations.length === 0 && (
                <div className="text-xs text-zinc-400 text-center py-8">No chats yet — start a conversation first.</div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void forwardToConversations()}
              disabled={forwardTargets.length === 0 || forwarding}
              className="shrink-0 w-full py-3 rounded-2xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-sm font-bold flex items-center justify-center gap-2"
            >
              {forwarding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Forward className="w-4 h-4" />}
              {forwarding
                ? "Forwarding…"
                : `Forward${forwardTargets.length > 0 ? ` (${forwardTargets.length})` : ""}`}
            </button>
          </div>
        </div>
      )}

      {deleteTargetMsg && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setDeleteTargetMsg(null);
          }}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-zinc-900 border border-zinc-800 p-4 space-y-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-sm font-semibold text-zinc-100">Delete message?</div>
            <div className="flex flex-col gap-2 pt-2">
              {deleteTargetMsg.sender_id === me.id &&
                !deleteTargetMsg.is_deleted &&
                Number(deleteTargetMsg.deleted_for_everyone) !== 1 && (
                  <button
                    type="button"
                    onClick={() => void deleteMessageWithScope(deleteTargetMsg.id, "everyone")}
                    className="w-full py-2.5 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-400 text-sm font-semibold text-left"
                  >
                    Delete for everyone
                  </button>
                )}
              <button
                type="button"
                onClick={() => void deleteMessageWithScope(deleteTargetMsg.id, "me")}
                className="w-full py-2.5 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-sm font-semibold text-left"
              >
                Delete for me
              </button>
              <button
                type="button"
                onClick={() => setDeleteTargetMsg(null)}
                className="w-full py-2 px-3 rounded-xl text-zinc-400 hover:text-zinc-200 text-sm font-medium text-left"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {viewOnceModal && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex flex-col items-center justify-center p-4"
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setViewOnceModal(null);
          }}
        >
          <button
            type="button"
            onClick={() => setViewOnceModal(null)}
            className="absolute top-4 right-4 px-3 py-1.5 rounded-full bg-zinc-800 text-zinc-100 text-xs font-semibold"
          >
            Close
          </button>
          <div className="max-w-full max-h-[85vh] flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
            {viewOnceModal.mime.startsWith("video/") ? (
              <video src={viewOnceModal.url} controls autoPlay playsInline className="max-h-[80vh] rounded-xl" />
            ) : viewOnceModal.mime.startsWith("audio/") ? (
              <audio src={viewOnceModal.url} controls autoPlay className="w-72" />
            ) : (
              <img src={viewOnceModal.url} alt="View once" className="max-h-[80vh] rounded-xl object-contain" />
            )}
          </div>
          <div className="mt-3 text-xs text-zinc-400">View once · Disappears after closing</div>
        </div>
      )}

    </div>
  );
}
