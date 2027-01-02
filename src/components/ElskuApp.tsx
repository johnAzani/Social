"use client";

import React, { useEffect, useLayoutEffect, useState, useCallback, useMemo, useRef } from "react";
import { FUND_CURRENCIES } from "@/lib/fx";
import { kindOfMime, undecodableMessage, type MediaKind } from "@/lib/media-format";
import {
  DEFAULT_STORY_TEXT_LAYOUT,
  normalizeStoryTextLayout,
  type StoryTextLayout,
} from "@/lib/story-text-layout";
import {
  DEFAULT_STORY_TEXT_BACKGROUND_COLOR,
  DEFAULT_STORY_TEXT_COLOR,
  DEFAULT_STORY_TEXT_FONT,
  DEFAULT_STORY_TEXT_FORMAT,
  STORY_TEXT_BACKGROUND_COLOR_SWATCHES,
  STORY_TEXT_COLOR_SWATCHES,
  STORY_TEXT_FONT_OPTIONS,
  getStoryTextFontFamily,
  getStoryTextFormatStyles,
  normalizeStoryTextColor,
  normalizeStoryTextFont,
  normalizeStoryTextFormat,
  type StoryTextFont,
  type StoryTextFormat,
} from "@/lib/story-text-style";
import {
  DEFAULT_STORY_ROTATION,
  addStoryRotation,
  normalizeStoryRotation,
  shortestStoryRotationDelta,
} from "@/lib/story-rotation";
import {
  DEFAULT_STORY_MEDIA_LAYOUT,
  STORY_MEDIA_OFFSET_MAX,
  normalizeStoryMediaLayout,
  type StoryMediaLayout,
} from "@/lib/story-media-layout";
import { AttachmentPreview } from "./AttachmentPreview";
import { PostMedia, STORY_RATIO_FALLBACK, readMediaDimensions, readMediaGeometry } from "./PostMedia";
import { ActionSheet } from "./ActionSheet";
import { FlaggedNotice } from "./FlaggedNotice";
import { ConfirmProvider, useConfirm, usePrompt } from "./ConfirmSheet";
import { ToastProvider, useToast } from "./ToastLayer";
import MediaGallery, { type MediaItem, type MediaTotals } from "./MediaGallery";
import { Carousel } from "./Carousel";
import { PhotoViewer } from "./PhotoViewer";
import { MAX_CAROUSEL_SLIDES, type PostSlide } from "@/lib/post-media";
import { BRAND_NAME, PUBLIC_ORIGIN } from "@/lib/brand";
// Inlined by the compiler into this bundle; /api/build serves the same module
// from the live worker. Equal = current tab, different = stale tab.
import { BUILD_ID } from "@/generated/build-id";
import { installPulse, pulse } from "@/lib/pulse";
import { MAX_AD_AUDIO_SECONDS, MAX_AD_VIDEO_SECONDS, maxAdSecondsFor } from "@/lib/ad-limits";
import {
  Gift,
  Home,
  ArrowLeft,
  Compass,
  Globe,
  PlaySquare,
  Users,
  MessageCircle,
  Bell,
  User as UserIcon,
  Shield,
  Sun,
  Moon,
  Wifi,
  Heart,
  Repeat2,
  Bookmark,
  Share2,
  QrCode,
  Trash2,
  Flag,
  Plus,
  Send,
  Image as ImageIcon,
  Film,
  Mic,
  Megaphone,
  MoreHorizontal,
  Eye,
  EyeOff,
  TrendingUp,
  ArrowDownLeft,
  ArrowUpRight,
  BadgeCheck,
  Wallet,
  Landmark,
  History,
  Zap,
  ShieldAlert,
  ShieldCheck,
  PiggyBank,
  Pencil,
  Pin,
  ChevronLeft,
  ChevronRight,
  BarChart3,
  CheckCircle2,
  Check,
  Loader2,
  Square,
  LogOut,
  Search,
  Settings,
  X,
  Lock,
  Sparkles,
  Database,
  HardDrive,
  Banknote,
  Smile,
  Palette,
  Star,
} from "lucide-react";
import type {
  User,
  Profile,
  Post,
  Comment,
  Story,
  Community,
  Conversation,
  Message,
  NotificationItem,
  StaffAccess,
} from "./types";
import { compressImageFile, makeCompressTracker, type CompressTracker } from "@/lib/compress";
import {
  PICK_WATCHDOG_MS,
  emptyPickMessage,
  imagePickShape,
  pickThrewMessage,
  silentPickMessage,
  sniffMime,
} from "@/lib/pick-speech";
import { hasPostComposerDraft } from "@/lib/post-composer";
import { OfflineCopyBanner } from "./OfflineCopyBanner";
import { failureMessage, failureOf, fetchWithTimeout, httpFailure, isAbort, type NetFailure } from "@/lib/net";
import { useFailureAutoRetry } from "@/lib/failureRetry";
import { forceFreshReload } from "@/lib/freshReload";
import { CIRCLE_TIP_PRESETS_CENTS } from "@/lib/tips";
import { runFlight, type FlightSlot } from "@/lib/feedFlight";
import { mergeFeedRefreshInVisibleOrder } from "@/lib/feed-order";
import { LoadFailed, Skeleton, SlowHint, StaleStrip, loadPhase, targetPhase, useSlowHint } from "./LoadStates";
import StoriesRail from "./StoriesRail";
import FeedSuggestions, { preloadFeedSuggestions } from "./FeedSuggestions";
import { CirclesHub } from "./CirclesHub";
import { cacheGet, cacheHas, cacheSet, drainableItems, flushOfflineOutbox, getOfflineOutbox } from "@/lib/offlineCache";
import {
  OFFLINE_POSTS_EVENT,
  flushOfflinePosts,
  getOfflinePosts,
  queueOfflinePost,
  removeOfflinePost,
  retryOfflinePost,
  type QueuedPost,
} from "@/lib/offlinePosts";
import { flushOfflineComments, getOfflineComments } from "@/lib/offlineComments";
import { applyReceipts, mergeIncremental } from "@/lib/messageSync";
import { PENDING_CLAIM, deleteMediaBlob, storeMediaBlob } from "@/lib/mediaBlobStore";
import {
  DEFAULT_APPEARANCE,
  dateLocale,
  readAppearance,
  resolveDark,
  saveAppearance,
  TEXT_SIZE_ROOT,
  type AppearancePrefs,
} from "@/lib/settings-prefs";
import { type NotificationPermissionState } from "@/lib/notificationPrompt";
import NotificationsPrompt from "./NotificationsPrompt";
import {
  UPLOAD_CATEGORIES,
  UPLOAD_TYPE_CATEGORIES,
  UPLOAD_SURFACE_CATEGORIES,
  UPLOAD_CATEGORY_LABELS,
  type UploadCategoryKey,
} from "@/lib/upload-categories";
import WhatsAppChat from "./WhatsAppChat";
import ProfileQrModal from "./ProfileQrModal";
import QrScannerModal from "./QrScannerModal";
import SocialLinkRows, { PlatformIcon } from "./SocialLinkRows";
import {
  MAX_SOCIAL_LINKS,
  effectiveLinks,
  normalizeSocialUrl,
  parseSocialLinks,
  platformName,
  type SocialLink,
} from "@/lib/social-links";
import { INTEREST_TAXONOMY } from "@/lib/ad-taxonomy";
import CommentsSheet from "./CommentsSheet";
import VoiceNotePlayer from "./VoiceNotePlayer";
import { VideoAdFrame, AudioAdFrame, ImageBannerAd, SponsoredPostStrip, PromotedPostStrip, AdImpressionPing, RewardedAdPlayer, StoryAdSlide } from "./Ads";
import SeeMoreText from "./SeeMoreText";
import ImageCropModal from "./ImageCropModal";
import AdminOverview from "./AdminOverview";
import AdminCampaignDrilldown from "./AdminCampaignDrilldown";
import AdminStaff from "./AdminStaff";

/** Admin console sub-sections (kept in nav order). */
const ADMIN_SECTIONS = ["chats", "media", "growth", "ads", "money", "safety", "people"] as const;
type AdminSection = (typeof ADMIN_SECTIONS)[number];

/**
 * Which capability each console section needs. Default-deny: no grant, no section
 * — the pill is not rendered, the body is not rendered, and the API behind it 403s
 * anyway. Keep in step with src/lib/staff.ts.
 */
const SECTION_PERMISSION: Record<AdminSection, string> = {
  chats: "chats.view",
  media: "media.manage",
  growth: "growth.view",
  ads: "ads.view",
  money: "money.view",
  safety: "reports.view",
  people: "users.view",
};
import StoreModal from "./StoreModal";
import ApkUpdateDialog from "./ApkUpdateDialog";
import SettingsHub, { type SettingsPage } from "./settings/SettingsHub";
import { installBackGuard } from "@/lib/backGuard";
import { notifyPrefsFromRow, type NotifyPrefs } from "@/lib/notify-prefs";

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

interface WalletTxItem {
  id: string;
  type: string;
  amount_cents: number;
  platform_fee_cents: number;
  creator_earning_cents: number;
  status: string;
  created_at: number;
  user_id: string;
  recipient_id: string | null;
  post_id?: string | null;
  /** Cents clawed back by a refund/chargeback; > 0 means money went back out. */
  refund_cents?: number;
  /** 'none' | 'partial' | 'full' | 'unknown_refundability' — see reversals.ts. */
  reversal_state?: string;
  /** Why a payment is held for review, or what the last sweep found. */
  review_reason?: string | null;
}

interface WalletStats {
  total_earned_cents: number;
  tips_received_count: number;
  total_spent_cents: number;
  tips_sent_count: number;
  boosts_bought: number;
  total_funded_cents: number;
  total_withdrawn_cents: number;
}

interface SavedBank {
  bank_code: string;
  bank_name: string;
  account_number: string;
  account_name: string;
}

const BANKS = [
  { code: "058", name: "GTBank" },
  { code: "044", name: "Access Bank" },
  { code: "057", name: "Zenith Bank" },
  { code: "033", name: "UBA" },
  { code: "011", name: "First Bank" },
  { code: "999992", name: "OPay" },
  { code: "999991", name: "PalmPay" },
  { code: "50211", name: "Kuda Bank" },
  { code: "50515", name: "Moniepoint" },
];

type NavView =
  | "home"
  | "circle-feed"
  | "discover"
  | "shorts"
  | "communities"
  | "messages"
  | "notifications"
  | "profile"
  | "settings"
  | "admin";

type NotificationFilter = "all" | "following" | "comments" | "follows";
const NOTIFICATION_FILTERS: { id: NotificationFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "following", label: "People you follow" },
  { id: "comments", label: "Comments" },
  { id: "follows", label: "Follows" },
];

type StoryViewer = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  viewed_at: number;
};

/**
 * Read a media file's length in the browser before uploading it.
 *
 * A courtesy, not the gate: the server measures the file's own container and
 * refuses an over-long creative there, because a length the client reports is a
 * length the client could invent. What this buys is that an advertiser hears
 * "too long" immediately instead of after an upload that was never going to be
 * accepted. A file the browser cannot decode resolves to null and is left for
 * the server to judge.
 */
function readLocalDurationMs(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    let url = "";
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const el = document.createElement(file.type.startsWith("audio/") ? "audio" : "video");
    const finish = (ms: number | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      el.onloadedmetadata = null;
      el.onerror = null;
      el.removeAttribute("src");
      if (url) URL.revokeObjectURL(url);
      resolve(ms);
    };
    try {
      url = URL.createObjectURL(file);
    } catch {
      finish(null);
      return;
    }
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      const secs = Number(el.duration);
      finish(Number.isFinite(secs) && secs > 0 ? Math.round(secs * 1000) : null);
    };
    el.onerror = () => finish(null);
    timer = setTimeout(() => finish(null), 5000);
    el.src = url;
  });
}

function readMediaDimensionsWithTimeout(
  url: string,
  mime: string,
  timeoutMs = 1500
): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (dimensions: { w: number; h: number }) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(dimensions);
    };
    timer = setTimeout(() => finish({ w: 0, h: 0 }), timeoutMs);
    void readMediaDimensions(url, mime).then(finish, () => finish({ w: 0, h: 0 }));
  });
}

function timeAgo(ts: number): string {
  const diff = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function Avatar({ name, url, size = "md" }: { name: string; url?: string; size?: "sm" | "md" | "lg" | "notification" }) {
  const sz =
    size === "sm"
      ? "w-8 h-8 text-xs"
      : size === "lg"
        ? "w-16 h-16 text-xl"
        : size === "notification"
          ? "w-12 h-12 sm:w-14 sm:h-14 text-sm"
          : "w-10 h-10 text-sm";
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

/** A person suggested by /api/discover, always with a plain-language reason. */
type DiscoverPerson = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  is_verified: boolean;
  reason: string;
};

/** /api/insights payload: aggregates over my own posts for the last N days. */
type InsightData = {
  days: number;
  totals: {
    views: number;
    likes: number;
    comments: number;
    reposts: number;
    bookmarks: number;
    follows_won: number;
  };
  best_hour: number | null;
  best_hour_views: number;
  posts: {
    id: string;
    content: string;
    post_type: string;
    created_at: number;
    views: number;
    likes: number;
    comments: number;
    reposts: number;
    bookmarks: number;
    follows_won: number;
  }[];
};

/**
 * Two providers wrap the whole app, and both exist so that no destructive
 * action can happen by accident (see ConfirmSheet.tsx and ToastLayer.tsx).
 * They sit HERE rather than in the page so that every sheet, pane and portal
 * below — including the ones portalled to document.body, which still inherit
 * context through the React tree — can ask a question or offer an Undo.
 *
 * Toast is the outer one: a confirmation that fails should still be able to
 * say so in a toast.
 */
export default function ElskuApp() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <ElskuAppInner />
      </ConfirmProvider>
    </ToastProvider>
  );
}

function ElskuAppInner() {
  // Appearance is a *device* preference, so it is read from storage rather than the
  // database (see lib/settings-prefs.ts). It starts at the documented default and
  // adopts what this device saved in the effect below — reading localStorage during
  // the first render would hydrate differently on the server.
  const [appearance, setAppearance] = useState<AppearancePrefs>(DEFAULT_APPEARANCE);
  const [systemPrefersDark, setSystemPrefersDark] = useState(false);
  const [appearanceLoaded, setAppearanceLoaded] = useState(false);
  const dark = resolveDark(appearance.theme, systemPrefersDark);
  const [dataSaver, setDataSaver] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [offlineCopyServed, setOfflineCopyServed] = useState(false);
  const [me, setMe] = useState<User | null>(null);
  // True once the first /api/auth/me round-trip settles. Until then the header shows a
  // neutral placeholder instead of the logged-out "Sign in" button — a refresh must never
  // flash "signed out" at an already signed-in user.
  const [meResolved, setMeResolved] = useState(false);
  // Which terms+privacy version the server considers current, and whether this
  // account has accepted it. Until it has, the app shows a blocking consent card.
  const [policyVersion, setPolicyVersion] = useState("");
  const [policyAccepting, setPolicyAccepting] = useState(false);
  const [authModal, setAuthModal] = useState<"login" | "register" | null>(null);

  const [view, setView] = useState<NavView>("home");
  const [homeTab, setHomeTab] = useState<"foryou" | "circles" | "trending">("foryou");
  // Where Settings should land when closed, if it was opened from a screen the
  // tab history does not cover (e.g. the Admin console's Settings shortcut).
  const [settingsReturnView, setSettingsReturnView] = useState<NavView | null>(null);
  useEffect(() => {
    if (view !== "settings" && view !== "admin") setSettingsReturnView(null);
  }, [view]);
  const prevViewRef = useRef<NavView>("home");
  const profileReturnScrollRef = useRef<{ view: NavView; scrollY: number } | null>(null);
  const profileScrollRestoreRef = useRef<{ view: NavView; scrollY: number } | null>(null);
  const circleDirectoryScrollYRef = useRef<number | null>(null);
  const circleDirectoryTargetIdRef = useRef<string | null>(null);
  const circleDirectoryRestorePendingRef = useRef(false);
  useEffect(() => {
    if (prevViewRef.current !== view) {
      viewHistoryRef.current.push(prevViewRef.current);
      if (viewHistoryRef.current.length > 20) viewHistoryRef.current.shift();
      prevViewRef.current = view;
    }
  }, [view]);
  const goBack = useCallback(() => {
    if (view === "settings" && settingsReturnView) {
      const target = settingsReturnView;
      setSettingsReturnView(null);
      prevViewRef.current = target;
      setView(target);
      return;
    }
    const prev = viewHistoryRef.current.pop();
    const target = prev && prev !== view ? prev : "home";
    if (view === "profile") {
      const savedScroll = profileReturnScrollRef.current;
      profileScrollRestoreRef.current = savedScroll?.view === target ? savedScroll : null;
      profileReturnScrollRef.current = null;
    }
    if (view === "circle-feed") {
      circleDirectoryRestorePendingRef.current =
        (target === "home" && homeTab === "circles") || target === "communities";
      if (!circleDirectoryRestorePendingRef.current) {
        circleDirectoryScrollYRef.current = null;
        circleDirectoryTargetIdRef.current = null;
      }
      setActiveCommunityId(null);
      setActiveCircle(null);
      setActiveHashtag(null);
    }
    prevViewRef.current = target;
    setView(target);
  }, [view, homeTab, settingsReturnView]);
  useBrowserLayoutEffect(() => {
    const restore = profileScrollRestoreRef.current;
    if (!restore || restore.view !== view) return;
    profileScrollRestoreRef.current = null;
    window.scrollTo({ top: restore.scrollY, behavior: "auto" });
  }, [view]);
  useEffect(() => {
    const showingCircleDirectory = (view === "home" && homeTab === "circles") || view === "communities";
    if (circleDirectoryRestorePendingRef.current && !showingCircleDirectory) {
      circleDirectoryRestorePendingRef.current = false;
      circleDirectoryScrollYRef.current = null;
      circleDirectoryTargetIdRef.current = null;
    }
  }, [view, homeTab]);
  // ── Appearance: adopt this device's saved choice, then keep it true ─────────
  //
  // Three jobs, all of them things the old `useState(true)` dark flag could not do:
  //
  //  1. **Remember.** The theme was `useState(true)`, so it reset to dark on every
  //     single load and the Settings toggle was a control with no memory.
  //  2. **Follow the OS when asked to.** `theme === "system"` re-resolves whenever the
  //     device flips, not just at load — via one `matchMedia` listener.
  //  3. **Scale text for real.** The app is written in rem-based `text-xs`/`text-sm`,
  //     so setting the root font size is the one lever that reaches every screen.
  //     A "Large text" option that only enlarged the settings labels would be a lie.
  useEffect(() => {
    const saved = readAppearance();
    setAppearance(saved);
    setAppearanceLoaded(true);
    const mq =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    if (!mq) return;
    setSystemPrefersDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Root font size, plus the two things the app frame is styled from.
  //
  // The *first* frame is decided before React exists: `src/lib/theme-boot.ts` runs an
  // inline script that writes `data-elsku-theme` on <html> from the OS preference and the
  // stored choice, and `globals.css` keys the frame's colours off it. From here on the
  // document keeps carrying exactly that pair — the attribute the frame is styled from
  // and `color-scheme` for the browser's own chrome (scrollbars, form widgets, the
  // overscroll area) — and the Settings toggle moves both together. Writing one without
  // the other is how a light page ends up with dark scrollbars.
  //
  // This effect runs only after `appearance` has been adopted from storage (both state
  // updates are batched from the same mount effect), so revealing the shell here is
  // revealing it with the right theme — not an earlier commit that still holds the
  // documented default.
  useEffect(() => {
    if (!appearanceLoaded || typeof document === "undefined") return;
    const root = document.documentElement;
    root.style.fontSize = TEXT_SIZE_ROOT[appearance.textSize] || "100%";
    root.style.colorScheme = dark ? "dark" : "light";
    root.setAttribute("data-elsku-theme", dark ? "dark" : "light");
    // End the pre-hydration hide (see globals.css) — now, and through the boot script's
    // named reveal so its last-resort timer is cancelled: the two must never both act.
    // Since #174 the hide is a *belt* rather than the fix: the streamed markup is already
    // theme-neutral (every colour is `x dark:y`), so a device whose OS setting is dark is
    // painted dark by the media query whether or not this line ever runs.
    // This is the earliest moment the shell can be shown with the right theme, and it
    // deliberately does not wait for `/api/auth/me`; a hang there would otherwise leave
    // a dark device with an invisible app for as long as the request takes.
    const reveal = (window as unknown as { __elskuReveal?: () => void }).__elskuReveal;
    if (typeof reveal === "function") reveal();
    else root.setAttribute("data-elsku-ready", "");
  }, [appearance.textSize, dark, appearanceLoaded]);

  const updateAppearance = useCallback((patch: Partial<AppearancePrefs>) => {
    setAppearance(saveAppearance(patch));
  }, []);

  const viewHistoryRef = useRef<NavView[]>([]);
  const [feedTab, setFeedTab] = useState<"foryou" | "following" | "trending">("foryou");
  const [unreadCirclePostCount, setUnreadCirclePostCount] = useState(0);
  /** The post this person JUST published, waiting at the top of the feed for
   *  them. loadFeed — the only writer of the list — consumes it once: prepends
   *  the card if the ranked page did not include it and scrolls to the top.
   *  Server ranking is untouched (a ranked page that already holds the post
   *  renders exactly as ranked), and the seed expires, so a stranded one can
   *  never pin an old post to somebody's top later. */
  const publishedSeedRef = useRef<{ promise: Promise<Post | null>; born: number } | null>(null);
  const [trendRange, setTrendRange] = useState<"today" | "week" | "month" | "all">("week");
  const [trendCountry, setTrendCountryRaw] = useState<string>(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = window.localStorage.getItem("elsku_trend_ccy");
        if (stored) return stored;
      } catch {
        // ignore storage issues
      }
    }
    return "auto";
  });
  // Persist every country selection (detection result OR manual choice) so the
  // trending tab never oscillates worldwide → user country between loads.
  const setTrendCountry = useCallback((c: string) => {
    setTrendCountryRaw(c);
    try {
      if (typeof window !== "undefined") window.localStorage.setItem("elsku_trend_ccy", c);
    } catch {
      // ignore storage issues
    }
  }, []);
  const [availableCountries, setAvailableCountries] = useState<string[]>([]);
  const [trendingTopics, setTrendingTopics] = useState<Array<{ tag: string; post_count: number; kind?: "hashtag" | "keyword" }>>([]);
  const [activeCommunityId, setActiveCommunityId] = useState<string | null>(null);
  const [activeCircle, setActiveCircle] = useState<Community | null>(null);
  const [leavingCircleId, setLeavingCircleId] = useState<string | null>(null);
  const [joiningCircleId, setJoiningCircleId] = useState<string | null>(null);
  const [activeHashtag, setActiveHashtag] = useState<string | null>(null);
  const [circleRequestDeepLink, setCircleRequestDeepLink] = useState("");
  const [circleManagementTargetId, setCircleManagementTargetId] = useState("");
  const clearCircleManagementTarget = useCallback(() => setCircleManagementTargetId(""), []);

  // Core state
  const [posts, setPosts] = useState<Post[]>([]);
  const [loadingPosts, setLoadingPosts] = useState(true);
  /**
   * Why the last feed load produced nothing, or null when it didn't fail.
   *
   * Separate from `loadingPosts` on purpose: a failed load and an empty feed are
   * different facts, and only one of them is a reason to tell somebody there are
   * no posts. Before this existed, a request that timed out on a cold cache fell
   * through to "No posts here yet. Be the first to share something!" — a lie told
   * to exactly the person least able to check it.
   */
  const [feedFailure, setFeedFailure] = useState<NetFailure | null>(null);
  /**
   * True for the whole load, cached or not. `loadingPosts` only covers the cold
   * path, so a refresh over cached posts would otherwise be invisible — and an
   * invisible refresh on a slow connection is indistinguishable from a frozen app.
   */
  const [feedRefreshing, setFeedRefreshing] = useState(false);
  // The hint only fires while the screen is otherwise empty. Cached posts are
  // their own reassurance, so a slow background refresh stays quiet.
  const feedSlow = useSlowHint(feedRefreshing && posts.length === 0);
  // Infinite scroll state. `feedCursor` is the keyset cursor returned with the
  // last page; `hasMore` is whether another page exists.
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const feedCursorRef = useRef<string | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const feedOrderKeyRef = useRef<string | null>(null);
  const feedInteractionRevisionRef = useRef(0);
  const feedReqIdRef = useRef(0);
  // One in-flight feed load per key; a re-trigger joins it, a key change
  // cancels it (§40). Aborting our own in-flight same-key load is what wrote
  // `GET /api/feed AbortError` into every pulse digest on every build.
  const feedFlightRef = useRef<FlightSlot>({ current: null });
  /** The feed key the current `feedFailure` belongs to, if any. */
  const feedFailedKeyRef = useRef<string | null>(null);
  // Mirror of `me` so callbacks read the latest user without re-creating themselves.
  const meRef = useRef<User | null>(null);
  // The tray's first paint must be an ANSWER, not a question, whenever this
  // device already holds one — including the answer "nobody in your world has
  // a live status", which is the settled state every morning after statuses
  // expire. Initialising from the cache (rather than from an effect, which
  // runs after first paint) is what puts that answer on the first frame; a
  // warm tray that flashes grey boxes for one frame is still flashing them.
  const [stories, setStories] = useState<Story[]>(() => cacheGet<Story[]>("stories", []));
  /**
   * True once this phone has ever fetched the tray: a cache entry at first
   * paint, or any fetch that has since resolved. Gates the rail's
   * placeholders — a known-empty tray refreshes silently (§36).
   */
  const [storiesKnown, setStoriesKnown] = useState<boolean>(() => cacheHas("stories"));
  const [storiesLoading, setStoriesLoading] = useState(() => !cacheHas("stories"));
  const [storiesFailure, setStoriesFailure] = useState<NetFailure | null>(null);
  const [storyFeed, setStoryFeed] = useState<Story[]>([]);
  const [storyIndex, setStoryIndex] = useState(0);
  /** Full-screen ad shown between status slides (every 4th advance). */
  const [showStoryAd, setShowStoryAd] = useState(false);
  const [storyViewers, setStoryViewers] = useState<StoryViewer[]>([]);
  const [storyViewersOpen, setStoryViewersOpen] = useState(false);
  const [storyViewersLoading, setStoryViewersLoading] = useState(false);
  const activeStory = storyFeed[storyIndex] || null;
  /** Statuses this device has already watched — turns tray rings grey,
   * WhatsApp-style. Per-device by design (localStorage); the server only
   * counts views, it does not track who watched what for the ring UI. */
  const [storySeen, setStorySeen] = useState<Record<string, number>>({});
  useEffect(() => {
    try {
      setStorySeen(JSON.parse(localStorage.getItem("elsku.stories.seen.v1") || "{}"));
    } catch {
      // corrupt or blocked storage: rings simply stay emerald
    }
  }, []);
  const markStorySeen = useCallback((id: string) => {
    setStorySeen((prev) => {
      if (prev[id]) return prev;
      const next = { ...prev, [id]: 1 };
      try {
        localStorage.setItem("elsku.stories.seen.v1", JSON.stringify(next));
      } catch {
        // private mode: in-memory-only seen state is fine
      }
      return next;
    });
  }, []);
  const [storyModalOpen, setStoryModalOpen] = useState(false);
  const [storeOpen, setStoreOpen] = useState(false);
  const [storeHandle, setStoreHandle] = useState<string | null>(null);
  const [editingStory, setEditingStory] = useState<Story | null>(null);
  const [deleteStoryTarget, setDeleteStoryTarget] = useState<Story | null>(null);
  const [deletingStory, setDeletingStory] = useState(false);
  const [storyMenuOpen, setStoryMenuOpen] = useState(false);


  const [tipModal, setTipModal] = useState<{ recipientId: string; username: string; postId?: string } | null>(null);
  const [tipAmount, setTipAmount] = useState(500);
  const [boostModalPostId, setBoostModalPostId] = useState<string | null>(null);
  const [boostTier, setBoostTier] = useState<"24h" | "72h" | "7d" | "custom">("72h");
  const [boostCustomDollars, setBoostCustomDollars] = useState("10");
  const [boostLocations, setBoostLocations] = useState("");
  const [boostInterests, setBoostInterests] = useState("");
  const [boostAudience, setBoostAudience] = useState<"all" | "verified" | "pro">("all");
  const [boostGender, setBoostGender] = useState("");
  const [boostAgeMin, setBoostAgeMin] = useState("");
  const [boostAgeMax, setBoostAgeMax] = useState("");
  const [paying, setPaying] = useState(false);
  const [walletBalance, setWalletBalance] = useState<number>(0);
  const [rewardInfo, setRewardInfo] = useState<{
    remaining_today: number;
    earned_today_cents: number;
    earned_total_cents: number;
    cap_per_day: number;
    available: boolean;
  } | null>(null);
  const [rewardPlayerOpen, setRewardPlayerOpen] = useState(false);
  const [fundAmount, setFundAmount] = useState<number>(5); // in local currency units
  const [fundCustom, setFundCustom] = useState<string>("");
  const [fundCurrency, setFundCurrency] = useState<string>(() => {
    if (typeof window !== "undefined") return window.localStorage.getItem("elsku_fund_ccy") || "USD";
    return "USD";
  });
  const [showWithdraw, setShowWithdraw] = useState(false);
  // Live FX quotes from Flutterwave (server-cached). null until loaded — displays
  // degrade to "rate at execution" wording; money never moves on a stale rate.
  const [liveRates, setLiveRates] = useState<Record<string, number>>({});
  useEffect(() => {
    let cancelled = false;
    const load = async (ccy: string) => {
      if (!ccy || ccy === "USD") return;
      try {
        const r = await fetch(`/api/fx/rate?currency=${encodeURIComponent(ccy)}`);
        if (!r.ok) return;
        const d = (await r.json()) as { rate?: number };
        if (!cancelled && Number.isFinite(Number(d.rate))) {
          setLiveRates((m) => ({ ...m, [ccy]: Number(d.rate) }));
        }
      } catch {
        /* rate unavailable — server refuses the charge; client just shows no ≈ */
      }
    };
    void load(fundCurrency);
    void load("NGN");
    return () => {
      cancelled = true;
    };
  }, [fundCurrency]);
  const [createAdOpen, setCreateAdOpen] = useState(false);
  const [myAds, setMyAds] = useState<Array<{
    id: string; advertiser_name: string; format: string; status: string; headline: string;
    budget_cents: number; spent_cents: number; refunded_cents: number; cpv_cents: number;
    creator_share_pct: number; rejection_reason: string; impressions: number; clicks: number;
    views: number; reach: number; conversions: number; completions?: number; rewards_paid_cents?: number; invoice_id: string | null; post_id: string | null; created_at: number;
    variants?: Array<{
      id: string; creative_type: string; creative_url: string; headline: string; cta_text: string;
      status: string; base: number; impressions: number; views: number; clicks: number;
    }>;
  }>>([]);
  const [myAdsBalance, setMyAdsBalance] = useState<number>(0);
  const [myAdsKyb, setMyAdsKyb] = useState<{ status: string; lifetime: number; threshold: number }>({ status: "", lifetime: 0, threshold: 200000 });
  const [kybBusiness, setKybBusiness] = useState("");
  const [kybReg, setKybReg] = useState("");
  const [variantsOpen, setVariantsOpen] = useState<Record<string, boolean>>({});
  const [variantDrafts, setVariantDrafts] = useState<Record<string, { url: string; headline: string; cta: string }>>({});
  const [variantBusy, setVariantBusy] = useState(false);
  const [adminKyb, setAdminKyb] = useState<Array<{ id: string; username: string; kyb_business: string; kyb_registration: string; kyb_submitted_at: number; lifetime_spend_cents: number }>>([]);
  const [myAdsLoading, setMyAdsLoading] = useState(false);
  const [myAdsFailure, setMyAdsFailure] = useState<NetFailure | null>(null);
  const [myAdForm, setMyAdForm] = useState({
    advertiser_name: "", format: "video_preroll", creative_type: "video", creative_url: "",
    headline: "", cta_url: "", cta_text: "Visit", budget_usd: "10", cpv_usd: "0.02", creator_share_pct: "50",
    brand_logo_url: "", question: "", options: "Yes,No", content: "",
    target_gender: "", target_age_min: "", target_age_max: "",
    target_interests: "", target_segment: "",
    starts_at: "", ends_at: "", active_hours: "",
  });
  const [myAdSaving, setMyAdSaving] = useState(false);
  const [myAdUploading, setMyAdUploading] = useState(false);
  const [myAdInsufficient, setMyAdInsufficient] = useState<{ needed: number; balance: number } | null>(null);
  const [withdrawAmount, setWithdrawAmount] = useState<string>("5");
  const [payoutMethod, setPayoutMethod] = useState<"ng_bank" | "intl_bank" | "ng_dom_usd">("ng_bank");
  const [domBank, setDomBank] = useState("058|GTBank");
  const [domAcctNum, setDomAcctNum] = useState("");
  const [domAcctName, setDomAcctName] = useState("");
  const [intlAccountName, setIntlAccountName] = useState("");
  const [intlBankName, setIntlBankName] = useState("");
  const [intlSwift, setIntlSwift] = useState("");
  const [intlRouting, setIntlRouting] = useState("");
  const [intlCountry, setIntlCountry] = useState("");
  const [intlAccount, setIntlAccount] = useState("");
  const [walletTxs, setWalletTxs] = useState<WalletTxItem[]>([]);
  const [walletStats, setWalletStats] = useState<WalletStats | null>(null);
  const [savedBank, setSavedBank] = useState<SavedBank | null>(null);
  const [saveBank, setSaveBank] = useState(true);
  const [resolvingBank, setResolvingBank] = useState(false);
  const [resolvedBankName, setResolvedBankName] = useState("");
  const [hideBalance, setHideBalance] = useState(false);
  const [bankError, setBankError] = useState("");
  const [withdrawBank, setWithdrawBank] = useState<string>("058|GTBank");
  const [withdrawAcctNum, setWithdrawAcctNum] = useState<string>("");
  const [withdrawAcctName, setWithdrawAcctName] = useState<string>("");
  const [withdrawing, setWithdrawing] = useState(false);
  /**
   * Idempotency key for the withdrawal the user is currently trying to make.
   *
   * Minted when a withdrawal is started and kept while its outcome is unknown
   * (network error, or the server says it is still pending). Retrying then
   * reuses it, so the server finds the first attempt instead of sending a second
   * payout. Cleared on any definite outcome — paid, refunded, refused — because
   * the next withdrawal the user starts is a new intent and must not be treated
   * as a retry of this one.
   */
  const withdrawIntentKeyRef = useRef<string | null>(null);
  const [errorDialog, setErrorDialog] = useState<string | null>(null);
  const [openPostMenuId, setOpenPostMenuId] = useState<string | null>(null);
  const [editingPost, setEditingPost] = useState<{ id: string; content: string } | null>(null);
  const [savingPostEdit, setSavingPostEdit] = useState(false);
  const [sharePost, setSharePost] = useState<Post | null>(null);
  const [avatarLightbox, setAvatarLightbox] = useState<{ url: string; name: string } | null>(null);
  const [qrProfile, setQrProfile] = useState<{ username: string; display_name: string } | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationFilter, setNotificationFilter] = useState<NotificationFilter>("all");
  const [notifLoading, setNotifLoading] = useState(true);
  const [notifFailure, setNotifFailure] = useState<NetFailure | null>(null);
  const filteredNotifications = useMemo(
    () =>
      notifications.filter((notification) => {
        if (notificationFilter === "following") return Boolean(Number(notification.actor_is_followed || 0));
        if (notificationFilter === "comments") return notification.type === "comment";
        if (notificationFilter === "follows") return notification.type === "follow" || notification.type === "follow_request";
        return true;
      }),
    [notifications, notificationFilter]
  );
  /** Only while the panel is otherwise empty — a background poll stays quiet. */
  const notifSlow = useSlowHint(notifLoading && notifications.length === 0);
  /**
   * Whether to warn about the connection at all.
   *
   * `navigator.onLine` on its own is not a network check: it stays true on WiFi
   * with no upstream, behind a captive portal, and while a request hangs. So the
   * banner also listens to what a real request did — the feed and the
   * notifications are the two loads that run everywhere, and either of them
   * failing to reach us is evidence the reader already has.
   */
  const connectionTrouble =
    isOffline ||
    feedFailure === "offline" ||
    feedFailure === "network" ||
    notifFailure === "offline" ||
    notifFailure === "network";
  /**
   * One voice at a time. When either global notice is on screen — the
   * offline-copy banner (which already merges the connection wording) or
   * the connection banner itself — home panels keep their retry buttons
   * but drop their repeated prose (`quiet`). The 2026-12-29 screenshot
   * stacked all three announcements of one outage in a single viewport.
   */
  const noticeCovered = offlineCopyServed || connectionTrouble;
  // Read the real permission on the very first render instead of starting at
  // "default". Starting at "default" made the mandatory notifications gate paint
  // for one frame on every refresh for anyone who had ALREADY granted it, then
  // disappear when the effect caught up — the flash. `null` means "not read yet",
  // and the prompt waits for it (see shouldShowNotificationPrompt) rather than guessing.
  const [notifPerm, setNotifPerm] = useState<string | null>(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return null;
    try {
      return Notification.permission;
    } catch {
      return null;
    }
  });
  // Whether the user chose "maybe later" on the notifications prompt. Persisted per
  // account: this is a preference, and re-asking on every refresh is nagging.
  const [notifPromptDismissed, setNotifPromptDismissed] = useState(false);
  const lastNotifIdRef = useRef<string | null>(null);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  // Every unread message across every conversation — the number the Chat tab
  // in the bottom bar wears when the reader is somewhere else. Same rows the
  // list badges come from, so the bar and the list can never disagree; the
  // 30s poll (and the 4s one in Chats) keep it fresh wherever you are.
  const totalUnreadMessages = conversations.reduce((n, c) => n + Number(c.unread_count || 0), 0);
  const [convsLoading, setConvsLoading] = useState(true);
  const [convsFailure, setConvsFailure] = useState<NetFailure | null>(null);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [chatNotificationTarget, setChatNotificationTarget] = useState<{
    conversationId: string;
    messageId: string | null;
    requestId: number;
    loadComplete: boolean;
  } | null>(null);
  const chatNotificationRequestRef = useRef(0);

  // Keep latest values in refs so the Back-button guard is registered exactly once per signed-in user
  const viewRef = useRef<NavView>(view);
  viewRef.current = view;
  const activeConvIdRef = useRef<string | null>(activeConvId);
  activeConvIdRef.current = activeConvId;
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;

  // Android hardware Back while signed in: it walks back through Elsku and stops at Home,
  // and it must never reveal Google's account chooser.
  //
  // The implementation lives in `lib/backGuard.ts` because the old inline version had
  // three defects that only a test can pin down (it re-armed with `pushState` on every
  // popstate, it ignored `pageshow`, and it hung everything off one history entry that
  // the OAuth round trip destroyed). Read that file before changing the behaviour.
  //
  // Registered exactly once per signed-in account: `mode` differs on the first run so a
  // re-run replaces the current entry instead of stacking another one.
  const backGuardRef = useRef<ReturnType<typeof installBackGuard> | null>(null);
  const guardRegisteredRef = useRef(false);
  useEffect(() => {
    if (!me || typeof window === "undefined") return;
    const guard = installBackGuard(window, {
      onBack: () => {
        if (activeConvIdRef.current) {
          setActiveConvId(null); // Back closes the open chat first
          return "consumed";
        }
        if (viewRef.current !== "home") {
          goBackRef.current(); // Back walks back through in-app pages
          return "consumed";
        }
        return "home"; // nowhere left to go: stay
      },
    });
    backGuardRef.current = guard;
    guard.stay(guardRegisteredRef.current ? "replace" : "push");
    guardRegisteredRef.current = true;
    return () => {
      guard.dispose();
      backGuardRef.current = null;
      guardRegisteredRef.current = false;
    };
  }, [me?.id]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [msgsLoading, setMsgsLoading] = useState(false);
  const [msgsFailure, setMsgsFailure] = useState<NetFailure | null>(null);
  /**
   * Which conversation the messages on screen belong to. The pane compares it with
   * the open chat before trusting what it is holding: without that, the frame
   * between opening a chat and the effect that fetches it renders the *previous*
   * chat's messages, or claims a brand-new conversation has no messages in it.
   */
  const [msgsLoadedFor, setMsgsLoadedFor] = useState<string | null>(null);
  /** How many members of the open conversation are online, per the 3.5s poll. */
  const [membersOnline, setMembersOnline] = useState<number | null>(null);
  /** Who on the other side is composing or recording, per the same poll. */
  const [peerTyping, setPeerTyping] = useState<{ name: string; mode: string }[]>([]);
  // Steady-state poll skips: an unchanged payload must never reach setState.
  // The chat list polls every 4s and an open chat every 3.5s; re-rendering
  // hundreds of rows or bubbles with byte-identical data is pure waste — CPU
  // and battery on exactly the cheap phones this app targets — and it is the
  // same class of pointless repaint #267 removed from the loading-flag side.
  // The fingerprint is the payload's own JSON: building it is O(rows), the
  // same order as the reconciliation it lets React skip entirely.
  const convsJsonRef = useRef("");
  // Conditional-poll validator for the chats list (shared by the 4s visible
  // poll, the 30s background poll and forced reloads): null until the first
  // 200 lands. Forced loads never send it; polls send it and treat a 304 as
  // "the list on screen is current", which the server's token guarantees.
  const convsEtagRef = useRef<string | null>(null);
  const msgsJsonRef = useRef("");
  // Incremental-sync watermarks for the open conversation (see
  // src/lib/messageSync.ts): head cursor, last-mutation cursor and the
  // per-reader tombstone cursor from the last complete answer. Keyed by
  // conversation — a switch invalidates it by mismatch, a plain full load
  // re-bases it, an around-window clears it.
  const msgsSyncRef = useRef<{
    convId: string;
    sinceTs: number;
    sinceRowid: number;
    mutTs: number;
    mutRowid: number;
    remTs: number;
    remId: string;
  } | null>(null);
  // The window on screen, mirrored for the merge: loadMessages is a stable
  // callback and must not read state through a stale closure.
  const msgsWindowRef = useRef<Message[]>([]);
  useEffect(() => {
    msgsWindowRef.current = messages;
  }, [messages]);
  const typingJsonRef = useRef("");
  /** Which conversation `messages` currently holds, and which load is newest. */
  const msgsConvRef = useRef<string | null>(null);
  const msgsReqIdRef = useRef(0);
  const msgsAbortRef = useRef<AbortController | null>(null);
  // Which conversation currently has a messages request in flight. The 3.5s
  // poll must SKIP a tick while one is outstanding instead of aborting it: on
  // a slow link every request outlives the tick, so abort-per-tick starved the
  // open chat forever (updates only landed in background, when ticks pause and
  // the orphaned request finally completed — "leave the app and come back").
  const msgsInFlightRef = useRef<string | null>(null);
  // Same starvation/reorder guard for the chat list poll. A counter, not a
  // flag: an explicit refresh after sending may overlap a periodic poll.
  const convsInFlightRef = useRef(0);
  // Every list fetch (including the background notification poll) gets a
  // generation. Only the newest response may paint the row preview: an older
  // poll that finishes late must not roll a just-sent message out of the list.
  const convsReqIdRef = useRef(0);
  // Whether the list has ever settled. Until then the skeleton is honest;
  // afterwards a poll must never repaint an empty list into placeholders.
  const convsDidLoadRef = useRef(false);
  const [profileUsername, setProfileUsername] = useState<string | null>(null);
  const [profileData, setProfileData] = useState<Profile | null>(null);
  const [profilePosts, setProfilePosts] = useState<Post[]>([]);
  /**
   * The profile view used to render only when `profileData` was non-null, so
   * "still loading", "failed to load" and "no such person" all produced the same
   * thing: nothing. On a /u/<username> deep link over a bad connection that is a
   * completely blank screen with no way to retry.
   */
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileFailure, setProfileFailure] = useState<NetFailure | null>(null);
  const [profileMissing, setProfileMissing] = useState(false);
  const [profilePostsFailure, setProfilePostsFailure] = useState<NetFailure | null>(null);
  /** Which profile list is on screen: their posts, what they reposted, the
   *  posts you saved (your own profile only), or everything they have uploaded. */
  const [profileTab, setProfileTab] = useState<"posts" | "reposts" | "bookmarks" | "media">("posts");
  // ── Profile media gallery ────────────────────────────────────────────────
  // The upload ledger (`media_assets`) as one grid. Kept entirely separate from
  // `profilePosts`: a gallery of uploads is not a list of posts, and sharing a
  // state slot would let one tab's rows render under the other's heading.
  const [profileMedia, setProfileMedia] = useState<MediaItem[]>([]);
  const [profileMediaTotals, setProfileMediaTotals] = useState<MediaTotals>({ items: 0, bytes: 0, by_kind: [] });
  const [profileMediaScope, setProfileMediaScope] = useState<"self" | "public">("public");
  const [profileMediaRestricted, setProfileMediaRestricted] = useState<null | "private" | "blocked" | "suspended">(null);
  const [profileMediaCursor, setProfileMediaCursor] = useState<string | null>(null);
  const [profileMediaLoading, setProfileMediaLoading] = useState(false);
  const [profileMediaLoadingMore, setProfileMediaLoadingMore] = useState(false);
  const [profileMediaFailure, setProfileMediaFailure] = useState<NetFailure | null>(null);
  const [profileMediaFilter, setProfileMediaFilter] = useState<"" | MediaKind>("");
  const [profileMediaVisibility, setProfileMediaVisibility] = useState<"" | "private">("");
  const profileMediaReqRef = useRef(0);
  /** Whose uploads the grid on screen actually belongs to. */
  const profileMediaForRef = useRef<string | null>(null);
  /**
   * Which username the profile knowledge on screen actually belongs to.
   *
   * Without this the view cannot tell "we have not asked yet" from "we asked and
   * there is nobody there" — and since the fetch is fired from an effect, which
   * runs after paint, the first frame of *every* profile navigation answered
   * "We couldn't find that profile" for a person who exists. Tapping your own
   * avatar is the most common navigation in the app, so that frame was not rare.
   */
  const [profileLoadedFor, setProfileLoadedFor] = useState<string | null>(null);
  const profileLoadedForRef = useRef<string | null>(null);
  const profileReqIdRef = useRef(0);
  const profileSlow = useSlowHint(profileLoading);
  /** Nothing is "not found" until a load for *this* username has finished. */
  const profilePhase = targetPhase({
    loadedFor: profileLoadedFor,
    target: profileUsername,
    ready: Boolean(profileData),
    failed: Boolean(profileFailure),
    loading: profileLoading,
  });
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  // Settings is a hub, so the shell remembers which page is open. Kept on the shell
  // rather than inside the hub because the wallet lives in the shell's own JSX (it
  // owns the fund/withdraw state) and the two views have to agree.
  const [settingsPage, setSettingsPage] = useState<SettingsPage>("index");
  const [notifyPrefs, setNotifyPrefs] = useState<NotifyPrefs | null>(null);

  // Search
  const [searchQuery, setSearchQuery] = useState("");
  const [searchTab, setSearchTab] = useState<"all" | "posts" | "people" | "topics">("all");
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [searchRes, setSearchRes] = useState<{
    users: User[];
    posts: Array<{ id: string; content: string; author_username: string; author_name: string; created_at: number }>;
    communities: Community[];
    hashtags: Array<{ tag: string; post_count: number }>;
  }>({ users: [], posts: [], communities: [], hashtags: [] });

  // Comments drawer
  const [commentsPost, setCommentsPost] = useState<Post | null>(null);

  // First-run onboarding: shown on Home while the account follows nobody. It is
  // the answer to "my feed is empty" — a fresh account gets a shortlist of real
  // people instead of a blank page. Dismissal is per-account and local.
  type OnboardingPerson = {
    id: string;
    username: string;
    display_name: string;
    bio: string;
    avatar_url: string;
    is_verified: number;
    followers: number;
  };
  const [onboarding, setOnboarding] = useState<{
    isNew: boolean;
    hasPosted: boolean;
    people: OnboardingPerson[];
  } | null>(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [onboardingFollowing, setOnboardingFollowing] = useState<Record<string, "pending" | "done">>({});

  // Post composer
  const [composerModalOpen, setComposerModalOpen] = useState(false);
  const [composerText, setComposerText] = useState("");
  const [composerCommunity, setComposerCommunity] = useState("");
  const [composerCircleName, setComposerCircleName] = useState("");
  const [composerCircleType, setComposerCircleType] = useState<"public" | "private" | "hybrid">("public");
  const [composerCircleVisibility, setComposerCircleVisibility] = useState<"public" | "members">("members");
  /** Tip jar attached to the Circle post being composed, in cents (0 = none). */
  const [composerTipCents, setComposerTipCents] = useState(0);
  /** Media staged for a post. While `file` is set, `url` is a local object URL
   *  and NOTHING has left the device — the preview renders from those bytes.
   *  At Post time the file uploads and `url` becomes the asset url, `file` null. */
  type ComposerMediaItem = {
    url: string;
    mime: string;
    kind: string;
    name: string;
    size: number;
    file: File | null;
    savedKb: number;
    w: number;
    h: number;
    /** The photo's dominant colour, measured from the staged bytes. */
    bg: string;
    /** A ~1 KB blurred thumbnail of the same bytes: the blur-up placeholder. */
    lqip: string;
  };
  /** Staged media, in the author's order: one slide today, seven tomorrow.
   *  While `file` is set, `url` is a local object URL and NOTHING has left the
   *  device — the preview renders from those bytes. At Post time each file
   *  uploads and its `url` becomes the asset url, `file` null. */
  const [composerMediaList, setComposerMediaList] = useState<ComposerMediaItem[]>([]);
  /** Every single-media reader keeps reading the first slide: a post is a
   *  carousel of one until the author says otherwise. */
  const composerMedia = composerMediaList[0] ?? null;
  const setComposerMedia = (v: ComposerMediaItem | null) => setComposerMediaList(v ? [v] : []);
  /** An upload refused at Post time (admin gate, size cap). Said inside the
   *  sheet, in red, keeping text and preview — never a silent close. */
  const [composerUploadError, setComposerUploadError] = useState("");
  const [showPollBuilder, setShowPollBuilder] = useState(false);
  /** The full-screen photo viewer: which slides, and which one you tapped. */
  const [photoViewer, setPhotoViewer] = useState<{ slides: PostSlide[]; index: number } | null>(null);
  // A pick released by a mode switch stays alive for the length of its toast so
  // Undo can hand back the very same bytes and preview; clearComposerMedia —
  // every exit path — revokes it for good.
  const setAsideMediaRef = useRef<ComposerMediaItem[] | null>(null);
  /** Compression of already-staged picks, keyed by preview URL. The preview is
   *  staged from the original bytes and flushed at once, so it never waits on a
   *  decoder; the smaller bytes are awaited at the commit instead. */
  const compressTrackerRef = useRef<CompressTracker | null>(null);
  if (!compressTrackerRef.current) compressTrackerRef.current = makeCompressTracker();
  const compressTracker = compressTrackerRef.current;
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const [posting, setPosting] = useState(false);
  /**
   * Posts waiting for a connection, read from the queue and re-read whenever it
   * changes — in this tab or any other. A queue nobody can see is a queue
   * nobody trusts, so it is rendered where the person handed the post over.
   */
  const [queuedPosts, setQueuedPosts] = useState<QueuedPost[]>([]);
  // Scoped by owner: on a shared phone, one member's unpublished draft and its
  // photos are not another's to read, retry or delete.
  const refreshQueuedPosts = useCallback(
    () => setQueuedPosts(drainableItems(getOfflinePosts(), meRef.current?.id || "")),
    []
  );
  useEffect(() => {
    refreshQueuedPosts();
    window.addEventListener(OFFLINE_POSTS_EVENT, refreshQueuedPosts);
    return () => window.removeEventListener(OFFLINE_POSTS_EVENT, refreshQueuedPosts);
  }, [refreshQueuedPosts]);
  const [recording, setRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const discardedVoiceRecordersRef = useRef(new WeakSet<MediaRecorder>());
  const recordStartedAtRef = useRef(0);
  const [recordElapsed, setRecordElapsed] = useState(0);
  const [voicePreview, setVoicePreview] = useState<{ url: string; blob: Blob; mime: string; durationSec: number } | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  // One input per media INTENT, not one input for everything. A single shared
  // picker accepting image/* AND video/* meant the film icon — "Upload short
  // video" — happily handed back a photograph, which then published as a photo:
  // absent from Shorts, present in the feed, with nothing anywhere telling the
  // author their Short was never a Short. Separate inputs make the platform's
  // file picker enforce the promise before the user can break it, and the
  // intent is re-checked against the MIME on arrival, because "All files" and
  // share-sheet picks bypass `accept` entirely.
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  /** The pick that is out with the system picker right now, if any. Chrome fires
   *  `cancel` when the person backs out of it: that is a choice, and it stays
   *  quiet. A return to the foreground with NEITHER change nor cancel is not a
   *  choice — it is the renderer having died mid-choose — and the sheet says so. */
  const pickIntentRef = useRef<{ intent: "image" | "video"; at: number; answered: boolean } | null>(null);
  const pickWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** What to offer when a pick went unanswered: a way around it, on the alert. */
  const [pickFallback, setPickFallback] = useState<null | "image" | "video">(null);
  const singleImageInputRef = useRef<HTMLInputElement | null>(null);

  /** The pick answered (change) or was deliberately cancelled: stop watching. */
  const answerPick = useCallback(() => {
    if (pickWatchdogRef.current) clearTimeout(pickWatchdogRef.current);
    pickWatchdogRef.current = null;
    if (pickIntentRef.current) pickIntentRef.current.answered = true;
  }, []);

  const watchPick = useCallback((intent: "image" | "video") => {
    if (pickWatchdogRef.current) clearTimeout(pickWatchdogRef.current);
    pickIntentRef.current = { intent, at: Date.now(), answered: false };
    // Some Android WebViews draw the gallery picker as an overlay in the same
    // task: the page never goes hidden, so neither visibilitychange nor focus
    // fires, and a picker that drops the result leaves NO event at all. That is
    // exactly what the screenshot pair showed — a video staged perfectly, a
    // photo leaving the sheet untouched with no alert, same build, same device.
    // The multi-select wildcard input is the one that goes silent there; the
    // single concrete-accept input (the shape the video input already has) is
    // the way around it. In that world a timer is the only witness available.
    pickWatchdogRef.current = setTimeout(() => {
      const pick = pickIntentRef.current;
      if (!pick || pick.answered) return;
      pickIntentRef.current = null;
      setPickFallback(pick.intent);
      setComposerUploadError(silentPickMessage(pick.intent));
    }, PICK_WATCHDOG_MS);
  }, []);

  const openPick = (intent: "image" | "video") => {
    watchPick(intent);
    if (intent === "image") {
      // Inside a bridge-less APK the multi-select ferry is the silent one; the
      // single-select door is the shape that provably works there. See
      // imagePickShape and tests/apk-bridge.mjs.
      const bridge =
        typeof window !== "undefined"
          ? (window as unknown as { ElskuBridge?: { filePickerVersion?: () => number } }).ElskuBridge
          : undefined;
      const shape = imagePickShape(typeof navigator !== "undefined" ? navigator.userAgent : "", bridge);
      (shape === "single" ? singleImageInputRef : imageInputRef).current?.click();
      return;
    }
    videoInputRef.current?.click();
  };
  /** One photo, named formats, no multi-select UI to drop: the shape that works
   *  on the devices where the gallery picker swallows the result. */
  const openPickSingle = () => {
    watchPick("image");
    singleImageInputRef.current?.click();
  };

  // The APK's bridge calls this when a pick died in transit: a RESULT_OK whose
  // data is empty, or an activity recreated while the gallery was up. A null
  // callback reaches the page as a silent cancel; the hook is the bridge's
  // apology, and it lands in the persistent alert like every other refusal.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const w = window as unknown as { __elskuPickEmpty?: () => void };
    w.__elskuPickEmpty = () => {
      setPickFallback("image");
      setComposerUploadError(emptyPickMessage("image"));
    };
    return () => {
      delete w.__elskuPickEmpty;
    };
  }, []);

  // Back from the picker with no event at all. A slow hand gets 1.5 seconds:
  // focus can flicker while the system picker is still up, and scolding a person
  // mid-choose would be a lie with a rose border.
  useEffect(() => {
    const onReturn = () => {
      const pick = pickIntentRef.current;
      if (!pick || pick.answered) return;
      if (Date.now() - pick.at < 1_500) return;
      pickIntentRef.current = null;
      setPickFallback(pick.intent);
      setComposerUploadError(silentPickMessage(pick.intent));
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, []);
  // `cancel` is the person backing out of the picker: a choice, recorded so the
  // foreground check stays quiet about it. Bound while the sheet — and therefore
  // the hidden inputs — exists.
  useEffect(() => {
    if (!composerModalOpen) return;
    const mark = () => answerPick();
    const inputs = [imageInputRef.current, videoInputRef.current].filter((n): n is HTMLInputElement => !!n);
    for (const input of inputs) input.addEventListener("cancel", mark);
    return () => {
      for (const input of inputs) input.removeEventListener("cancel", mark);
    };
  }, [composerModalOpen]);

  // Admin state
  /** Admin console tabs: the aggregated overview, or the full operational console. */
  const [adminTab, setAdminTab] = useState<"overview" | "console">("overview");
  /** Console sub-sections — deep-linkable so ops staff can bookmark a queue. */
  const [adminSection, setAdminSection] = useState<AdminSection>("chats");
  /** Campaign id whose drill-down report is open (also deep-linkable). */
  const [adminCampaignId, setAdminCampaignId] = useState<string>("");
  /**
   * What the signed-in person may do in the console, as resolved by the server.
   * Deliberately NOT hydrated from the offline cache: a stale grant should never
   * be the reason a section renders. Owners are recognised from `me.role` alone,
   * so they keep working even before this resolves.
   */
  const [staffAccess, setStaffAccess] = useState<StaffAccess | null>(null);
  /**
   * May the signed-in person do this? Owners hold everything; staff hold exactly
   * what was granted. The server enforces the same list, so this only decides what
   * to render — a tampered client gains nothing.
   */
  const canDo = useCallback(
    (permission: string) =>
      Boolean(me && (me.role === "admin" || (staffAccess?.permissions || []).includes(permission))),
    [me, staffAccess]
  );

  /** Does this person get the console at all? */
  const isStaff = Boolean(me && (me.role === "admin" || (staffAccess?.permissions || []).length > 0));

  /**
   * A section is reachable if the person holds its capability. People has two
   * doors: the directory needs users.view, and managing who has access needs
   * staff.manage — an owner who granted only the latter must still get in.
   */
  const sectionAllowed = useCallback(
    (section: AdminSection) =>
      section === "people" ? canDo("users.view") || canDo("staff.manage") : canDo(SECTION_PERMISSION[section]),
    [canDo]
  );

  const permittedSections = useMemo(
    () => ADMIN_SECTIONS.filter((section) => sectionAllowed(section)),
    [sectionAllowed]
  );

  /** Mirror the admin tab/section into the query string (bookmarkable, back-button safe). */
  const pushAdminUrl = useCallback(
    (tab: "overview" | "console", section?: AdminSection, campaignId?: string) => {
      if (typeof window === "undefined") return;
      const q = new URLSearchParams(window.location.search);
      q.set("admin", tab);
      if (tab === "console" && section) q.set("section", section);
      else q.delete("section");
      if (campaignId) q.set("campaign", campaignId);
      else q.delete("campaign");
      window.history.replaceState(null, "", `${window.location.pathname}?${q.toString()}`);
    },
    []
  );

  const goAdminTab = useCallback(
    (tab: "overview" | "console") => {
      setAdminTab(tab);
      pushAdminUrl(tab, tab === "console" ? adminSection : undefined);
    },
    [pushAdminUrl, adminSection]
  );

  const goAdminSection = useCallback(
    (section: AdminSection) => {
      setAdminSection(section);
      setAdminTab("console");
      pushAdminUrl("console", section);
    },
    [pushAdminUrl]
  );

  /** Open (or close) the per-campaign report from either admin surface. */
  const openCampaignReport = useCallback(
    (campaignId: string) => {
      setAdminCampaignId(campaignId);
      setAdminTab("console");
      pushAdminUrl("console", "ads", campaignId);
    },
    [pushAdminUrl]
  );

  const closeCampaignReport = useCallback(() => {
    setAdminCampaignId("");
    pushAdminUrl("console", adminSection, "");
  }, [pushAdminUrl, adminSection]);

  /**
   * Land somewhere this person is allowed to be. Without it a Finance hire opening
   * the console would sit on an empty Chats section, and anybody without
   * overview.view would open on a tab that 403s.
   */
  useEffect(() => {
    if (!isStaff || permittedSections.length === 0) return;
    if (adminTab === "overview" && !canDo("overview.view")) {
      goAdminSection(permittedSections[0]);
      return;
    }
    if (adminTab === "console" && !permittedSections.includes(adminSection)) {
      goAdminSection(permittedSections[0]);
    }
  }, [isStaff, adminTab, adminSection, permittedSections, canDo, goAdminSection]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const apply = () => {
      const q = new URLSearchParams(window.location.search);
      const tab = q.get("admin");
      const section = q.get("section") as AdminSection | null;
      const campaign = (q.get("campaign") || "").slice(0, 64);
      if (campaign) setAdminCampaignId(campaign);
      const nextSection = section && ADMIN_SECTIONS.includes(section) ? section : null;
      if (campaign) {
        if (nextSection) setAdminSection(nextSection);
        else setAdminSection("ads");
        setAdminTab("console");
      } else if (nextSection) {
        setAdminSection(nextSection);
        setAdminTab("console");
      } else if (tab === "overview" || tab === "console") {
        setAdminTab(tab);
      }
    };
    apply();
    window.addEventListener("popstate", apply);
    return () => window.removeEventListener("popstate", apply);
  }, []);

  const [adminData, setAdminData] = useState<{
    stats: Record<string, number | boolean>;
    reports: Array<Record<string, unknown>>;
    users: Array<Record<string, unknown>>;
    auditLogs: Array<Record<string, unknown>>;
    backups: Array<Record<string, unknown>>;
    settings?: { media_uploads_enabled?: boolean } & Partial<Record<UploadCategoryKey, boolean>>;
    media?: {
      assets: number;
      bytes: number;
      limit_bytes: number;
      by_kind: Array<{ kind: string; assets: number; bytes: number }>;
      largest: Array<Record<string, unknown>>;
    };
  } | null>(null);

  const fmtBytes = (n: number) => {
    const v = Number(n || 0);
    if (v < 1024) return `${v} B`;
    if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
    if (v < 1024 * 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(2)} MB`;
    return `${(v / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  };

  const fmtUsd = (cents: number) =>
    `$${(Number(cents || 0) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fundSymbol = (code: string) => FUND_CURRENCIES.find((c) => c.code === code)?.symbol || "$";

  const walletEffectiveFund = Math.max(0, Math.round(Number(fundCustom) || fundAmount || 0));
  const fundRate = fundCurrency === "USD" ? 1 : liveRates[fundCurrency] || null;
  const fundMinLocal = fundRate ? Math.max(1, Math.ceil(2 * fundRate)) : 1;
  const fundUsdCents = fundRate ? Math.round((walletEffectiveFund / fundRate) * 100) : null;
  const fundQuickAmounts = fundRate ? [2, 5, 10, 25].map((u) => Math.max(1, Math.round(u * fundRate))) : [];
  const ngnRate = liveRates["NGN"] || null;

  /**
   * How a wallet row reads.
   *
   * The amount shown must match what happened to the balance, which is why status
   * is consulted before type. A refunded withdrawal used to render as
   * "Withdrawal to bank −$25.00" — the same as the debit that preceded it — so a
   * user who was refunded saw two debits and no sign the money came back.
   */
  const walletTxView = (tx: WalletTxItem) => {
    const mine = tx.user_id === me?.id;
    const refunded = tx.status === "refunded";
    const reviewing = tx.status === "pending" && Boolean(tx.review_reason);
    if (tx.type === "withdrawal") {
      // A refunded payout put the money back: show the credit, not the debit.
      return refunded
        ? {
            label: "Withdrawal returned to wallet",
            icon: <ArrowDownLeft className="w-4 h-4 text-emerald-400" />,
            amount: `+${fmtUsd(tx.amount_cents)}`,
            amountClass: "text-emerald-400",
            note: "The bank transfer did not go through — nothing was sent.",
          }
        : {
            label: "Withdrawal to bank",
            icon: <Landmark className="w-4 h-4 text-rose-400" />,
            amount: `-${fmtUsd(tx.amount_cents)}`,
            amountClass: "text-rose-400",
            note:
              tx.status === "pending_payout"
                ? "With Flutterwave — we're confirming it reached your bank."
                : undefined,
          };
    }
    if (tx.type === "wallet_fund") {
      if (refunded) {
        return {
          label: "Wallet funding reversed",
          icon: <ArrowUpRight className="w-4 h-4 text-rose-400" />,
          amount: `-${fmtUsd(tx.refund_cents || tx.amount_cents)}`,
          amountClass: "text-rose-400",
          note: "Your bank or card issuer refunded this payment.",
        };
      }
      if (reviewing) {
        return {
          label: "Wallet funding — under review",
          icon: <ArrowDownLeft className="w-4 h-4 text-amber-400" />,
          amount: `+${fmtUsd(tx.amount_cents)}`,
          amountClass: "text-amber-300",
          note: "We received a payment that doesn't match the amount requested. Nothing has been added yet — support is looking at it.",
        };
      }
      return {
        label: "Wallet funded",
        icon: <ArrowDownLeft className="w-4 h-4 text-emerald-400" />,
        amount: `+${fmtUsd(tx.amount_cents)}`,
        amountClass: "text-emerald-400",
      };
    }
    if (tx.type === "tip") {
      return mine
        ? { label: "Tip sent", icon: <ArrowUpRight className="w-4 h-4 text-amber-400" />, amount: `-${fmtUsd(tx.amount_cents)}`, amountClass: "text-amber-400" }
        : { label: "Tip received", icon: <ArrowDownLeft className="w-4 h-4 text-emerald-400" />, amount: `+${fmtUsd(tx.creator_earning_cents || tx.amount_cents)}`, amountClass: "text-emerald-400" };
    }
    if (tx.type === "boost") {
      return { label: "Post boost · 72h", icon: <Zap className="w-4 h-4 text-violet-400" />, amount: `-${fmtUsd(tx.amount_cents)}`, amountClass: "text-violet-300" };
    }
    if (tx.type === "ad_revenue") {
      return { label: "Ad revenue (Elsku Ads)", icon: <TrendingUp className="w-4 h-4 text-amber-400" />, amount: `+${fmtUsd(tx.creator_earning_cents ?? tx.amount_cents)}`, amountClass: "text-emerald-400" };
    }
    if (tx.type === "ad_reward") {
      return { label: "Rewarded ad · earned", icon: <Gift className="w-4 h-4 text-emerald-400" />, amount: `+${fmtUsd(tx.creator_earning_cents ?? tx.amount_cents)}`, amountClass: "text-emerald-400" };
    }
    if (tx.type === "ad_spend") {
      return { label: "Ad campaign spend", icon: <Megaphone className="w-4 h-4 text-amber-400" />, amount: `-${fmtUsd(tx.amount_cents)}`, amountClass: "text-amber-300" };
    }
    if (tx.type === "ad_refund") {
      return { label: "Ad budget refund", icon: <ArrowDownLeft className="w-4 h-4 text-emerald-400" />, amount: `+${fmtUsd(tx.amount_cents)}`, amountClass: "text-emerald-400" };
    }
    if (tx.type === "pro_subscription") {
      return { label: "Elsku Pro badge", icon: <BadgeCheck className="w-4 h-4 text-sky-400" />, amount: `-${fmtUsd(tx.amount_cents)}`, amountClass: "text-sky-300" };
    }
    if (refunded) {
      return {
        label: `${tx.type.replace(/_/g, " ")} reversed`,
        icon: <ArrowDownLeft className="w-4 h-4 text-emerald-400" />,
        amount: `+${fmtUsd(tx.refund_cents || tx.amount_cents)}`,
        amountClass: "text-emerald-400",
      };
    }
    return { label: tx.type.replace(/_/g, " "), icon: <Sparkles className="w-4 h-4 text-zinc-400" />, amount: `-${fmtUsd(tx.amount_cents)}`, amountClass: "text-zinc-300" };
  };

  const fmtVoiceTime = (totalSeconds: number) => {
    const s = Math.max(0, Math.floor(totalSeconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };

  const showToast = useToast();
  // Irreversible actions ask first; a written reason is collected in the same
  // sheet. Both come from the provider at the app root (see the wrapper above).
  const confirm = useConfirm();
  const promptText = usePrompt();

  // ── Intelligence engine: client state ─────────────────────────────────────
  // "See less like this" is REVERSIBLE, so it gets Undo rather than a dialogue:
  // the post leaves the feed immediately (optimistic — the ranking must feel
  // responsive), the server records it, and the next For You load applies
  // author- and hashtag-level penalties. Undo clears the ledger row and puts
  // the post back where it was.
  //
  // Asking first would be friction for a signal this cheap to retract. Until
  // DELETE /api/feed/feedback existed the POST was permanent, so one mistap
  // quietly re-ranked this reader's whole feed — the author penalty is -5.0,
  // the largest single term in the score — with no way back short of a
  // database edit. Reversibility is what makes a one-tap signal safe.
  const seeLessLikeThis = useCallback(
    async (postId: string, authorName: string) => {
      // Where it was, so Undo restores the position rather than jumping the
      // post to the top of the feed.
      const index = posts.findIndex((p) => p.id === postId);
      const removed = index >= 0 ? posts[index] : null;
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      showToast(`Showing you less like this from ${authorName}`, {
        action: {
          label: "Undo",
          onClick: () => {
            // Restore first: the member should see the undo land before the
            // network agrees to it.
            if (removed) {
              setPosts((prev) => {
                if (prev.some((p) => p.id === postId)) return prev;
                const next = prev.slice();
                next.splice(Math.min(index, next.length), 0, removed);
                return next;
              });
            }
            showToast("Undone — showing this again");
            void fetch("/api/feed/feedback", {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              credentials: "same-origin",
              body: JSON.stringify({ post_id: postId }),
            }).catch(() => {
              // Offline: the server keeps the row until a later load, but the
              // feed in front of this member is already right again.
            });
          },
        },
      });
      try {
        await fetch("/api/feed/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ post_id: postId }),
        });
      } catch {
        // offline: the row is gone locally; the tap simply isn't remembered yet
      }
    },
    [posts, showToast]
  );

  // Creator insights: reach, engagement and follows-won on my own posts.
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insights, setInsights] = useState<InsightData | null>(null);
  const loadInsights = useCallback(async () => {
    setInsightsLoading(true);
    try {
      const res = await fetch("/api/insights?days=7", { credentials: "same-origin" });
      if (!res.ok) return;
      setInsights((await res.json()) as InsightData);
    } catch {
      // offline: the drawer keeps whatever it last had
    } finally {
      setInsightsLoading(false);
    }
  }, []);

  // Discovery suggestions: people from the follow graph, topics from hashtag
  // affinity. Loaded once per signed-in visit to Search.
  const [discoverPeople, setDiscoverPeople] = useState<DiscoverPerson[]>([]);
  const [discoverTopics, setDiscoverTopics] = useState<{ tag: string; posts: number }[]>([]);
  const [discoverLoaded, setDiscoverLoaded] = useState(false);
  const loadDiscoverSuggestions = useCallback(async () => {
    if (discoverLoaded) return;
    setDiscoverLoaded(true);
    try {
      const res = await fetch("/api/discover", { credentials: "same-origin" });
      if (!res.ok) return;
      const d = (await res.json()) as {
        people?: DiscoverPerson[];
        topics?: { tag: string; posts: number }[];
      };
      setDiscoverPeople(Array.isArray(d.people) ? d.people : []);
      setDiscoverTopics(Array.isArray(d.topics) ? d.topics : []);
    } catch {
      // offline: Search still works, suggestions just stay empty
    }
  }, [discoverLoaded]);

  // Signed-in only, and only once Search is actually opened: the query walks
  // the follow graph and hashtag affinity, so it must not run on every app
  // open for a member who never visits Search. Suggestions are derived from
  // the member's own graph, so an anonymous visitor gets nothing (and Search
  // itself is a sign-in wall).
  useEffect(() => {
    if (view === "discover" && me && !discoverLoaded) void loadDiscoverSuggestions();
  }, [view, me, discoverLoaded, loadDiscoverSuggestions]);

  // Log out only after the user confirms in the dialog (avoids accidental taps)
  const doLogout = useCallback(async () => {
    setLogoutConfirmOpen(false);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // offline: still clear the local session so the phone shows the logged-out state
    }
    cacheSet("me", null);
    setMe(null);
    setView("home");
    showToast("Signed out");
  }, [showToast]);

  // Load current user (offline-first: hydrate cached user immediately so 0MB SIM data never shows logged out)
  const loadMe = useCallback(async () => {
    const cachedMe = cacheGet<User | null>("me", null);
    if (cachedMe) {
      setMe((prev) => prev || cachedMe);
      setDataSaver(Boolean(cachedMe.data_saver));
    }
    try {
      // With a bare fetch, a hung /api/auth/me never reaches the finally below,
      // so `meResolved` stays false forever and a signed-in reader is left staring
      // at a pulsing avatar and a "Sign in" button that does not apply to them.
      const res = await fetchWithTimeout("/api/auth/me", { cache: "no-store", credentials: "same-origin" });
      if (res.ok) {
        const data = await res.json();
        const serverUser: User | null = data.user || null;
        if (typeof data.policy_version === "string") setPolicyVersion(data.policy_version);
        setStaffAccess((data.staff as StaffAccess | null) || null);
        setMe((prev) => (JSON.stringify(prev) === JSON.stringify(serverUser) ? prev : serverUser));
        cacheSet("me", serverUser);
        if (serverUser) {
          setDataSaver(Boolean(serverUser.data_saver));
        }
      }
    } catch {
      // Offline / no SIM data: keep cached signed-in user
    } finally {
      setMeResolved(true);
      // Restore this account's "maybe later" choice for the notifications prompt.
      // Read at the same moment we learn who is signed in, from the same offline
      // cache the rest of the shell hydrates from.
      const uid = (cacheGet<User | null>("me", null) || {}).id;
      if (uid) setNotifPromptDismissed(cacheGet<boolean>(`notif_prompt_dismissed_${uid}`, false));
    }
  }, []);

  const acceptPolicy = useCallback(async () => {
    setPolicyAccepting(true);
    try {
      const res = await fetch("/api/legal/accept", { method: "POST" });
      if (!res.ok) {
        showToast("Could not record your acceptance. Check your connection and try again.");
        return;
      }
      const d = (await res.json().catch(() => ({}))) as { version?: string };
      setMe((prev) =>
        prev
          ? { ...prev, policy_accepted_version: d.version || policyVersion, policy_accepted_at: Date.now() }
          : prev
      );
      showToast("Thanks — you're all set.");
    } catch {
      showToast("Network error — nothing was saved. Try again.");
    } finally {
      setPolicyAccepting(false);
    }
  }, [policyVersion, showToast]);

  // Ring buffer of recently shown post ids (this device) — sent to /api/feed as
  // `seen=` so the server can demote repeats instead of showing the identical
  // front page every visit.
  const getSeenIds = useCallback(
    () => cacheGet<string[]>(`feed_seen_${meRef.current?.id || "anon"}`, []),
    []
  );
  const circleUnreadRequestRef = useRef(0);
  const refreshCircleUnreadCount = useCallback(async () => {
    const requestId = ++circleUnreadRequestRef.current;
    if (!me?.id) {
      setUnreadCirclePostCount(0);
      return;
    }
    try {
      const res = await fetchWithTimeout("/api/communities/unread-count", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!res.ok || requestId !== circleUnreadRequestRef.current) return;
      const data = (await res.json().catch(() => ({}))) as { unread_count?: unknown };
      const count = Number(data.unread_count);
      if (requestId === circleUnreadRequestRef.current && Number.isFinite(count)) {
        setUnreadCirclePostCount(Math.max(0, Math.floor(count)));
      }
    } catch {
      // The badge can stay at its last known count when the network is unavailable.
    }
  }, [me?.id]);
  // Reach ping: one request per post per signed-in account in this browser
  // session (creator insights need a viewer identity). Deliberately
  // fire-and-forget — a failed ping must never surface in the UI or block
  // anything, because it is telemetry, not a user action.
  const reachPingedRef = useRef<Set<string>>(new Set());
  const pingReach = useCallback(async (ids: string[]) => {
    if (!meRef.current) return;
    const viewerId = meRef.current.id;
    // Reach is per user, so the same browser can record a post for a second
    // signed-in account without the first account's session dedupe hiding it.
    const fresh = ids.filter((id) => id && !reachPingedRef.current.has(`${viewerId}:${id}`));
    if (fresh.length === 0) return;
    fresh.forEach((id) => reachPingedRef.current.add(`${viewerId}:${id}`));
    try {
      await fetch("/api/feed/views", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ ids: fresh.slice(0, 50) }),
        keepalive: true,
      });
    } catch {
      // Reach tracking and unread badges never block or fail the feed.
    }
  }, []);

  const recordSeenIds = useCallback((fresh: Post[]) => {
    if (!fresh || fresh.length === 0) return;
    const key = `feed_seen_${meRef.current?.id || "anon"}`;
    const prev = cacheGet<string[]>(key, []);
    const freshIds = fresh.map((p) => p.id);
    const merged = Array.from(new Set([...freshIds, ...prev])).slice(0, 120);
    cacheSet(key, merged);
    const hasCirclePosts = fresh.some((post) => Boolean(post.community_id));
    void pingReach(freshIds).then(() => {
      if (hasCirclePosts) void refreshCircleUnreadCount();
    });
  }, [pingReach, refreshCircleUnreadCount]);
  useEffect(() => {
    meRef.current = me;
  }, [me]);
  useEffect(() => {
    if (!meResolved) return;
    const refresh = () => void refreshCircleUnreadCount();
    refresh();
    const interval = window.setInterval(refresh, 60_000);
    const onFocus = () => refresh();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [meResolved, me?.id, view, homeTab, refreshCircleUnreadCount]);

  const loadFeed = useCallback(() => {
    const viewerId = meRef.current?.id || "anon";
    const feedOrderKey = `${viewerId}/${view}/${feedTab}/${trendRange}/${trendCountry}/${activeCommunityId || "all"}/${activeHashtag || "all"}`;
    const sameFeedContext = feedOrderKeyRef.current === feedOrderKey;
    const interactionRevisionAtStart = feedInteractionRevisionRef.current;
    feedOrderKeyRef.current = feedOrderKey;
    const flightKey = `feed/${feedOrderKey}`;
    return runFlight(feedFlightRef.current, flightKey, (registerCancel) => (async () => {
    if (
      viewerId !== "anon" &&
      view === "home" &&
      homeTab === "foryou" &&
      feedTab === "foryou" &&
      !activeCommunityId &&
      !activeHashtag
    ) {
      // Start both recommendation endpoints alongside the first feed request,
      // not after the first post has already landed and scrolled away.
      void preloadFeedSuggestions(viewerId);
    }
    const reqId = ++feedReqIdRef.current;
    const controller = new AbortController();
    registerCancel(() => controller.abort());

    const viewerCacheSuffix = `_viewer_${viewerId}`;
    const communityCacheSuffix = activeCommunityId ? `_community_${activeCommunityId}` : "";
    const cacheKey = `feed_${view}_${feedTab}_${trendRange}_${trendCountry}${viewerCacheSuffix}${communityCacheSuffix}_${activeHashtag || "all"}`;
    // On a genuinely new feed context, render its own cached posts immediately
    // (even a known-empty array), never the previous tab's. A same-context
    // revalidation leaves the live list alone so an in-flight response cannot
    // reset the reader's order or optimistic interactions.
    const cached = cacheGet<Post[] | null>(cacheKey, null);
    if (!sameFeedContext) {
      if (cached) {
        setPosts(cached);
        setLoadingPosts(false);
      } else {
        setPosts([]);
        setLoadingPosts(true);
      }
    }
    setFeedRefreshing(true);
    // A failure describes the feed key it happened on. Carrying it into another tab
    // would label that tab's cached posts as stale before anything was asked of it;
    // clearing it on every attempt at the *same* key would make the strip blink each
    // time the reader retries. So it is dropped only when the key changes.
    if (feedFailedKeyRef.current !== cacheKey) {
      feedFailedKeyRef.current = null;
      setFeedFailure(null);
    }
    // A tab switch must not inherit the previous tab's cursor.
    feedCursorRef.current = null;
    setHasMore(false);

    try {
      const params = new URLSearchParams();
      if (view === "shorts") {
        params.set("tab", "shorts");
      } else {
        params.set("tab", feedTab);
      }
      if (feedTab === "trending") {
        params.set("range", trendRange);
        params.set("country", trendCountry);
      }
      if (activeCommunityId) params.set("communityId", activeCommunityId);
      if (activeHashtag) params.set("hashtag", activeHashtag);
      const seen = getSeenIds();
      if (seen.length > 0) params.set("seen", seen.slice(0, 100).join(","));

      // fetchWithTimeout, not fetch: a request that hangs forever is what renders
      // as a blank screen. It also classifies the failure so the reader is told
      // which side of the connection broke.
      const res = await fetchWithTimeout(`/api/feed?${params.toString()}`, { signal: controller.signal });
      if (reqId !== feedReqIdRef.current) return;
      if (res.ok) {
        const data = await res.json();
        if (reqId !== feedReqIdRef.current) return;
        feedFailedKeyRef.current = null;
        setFeedFailure(null);
        const fresh: Post[] = data.posts || [];
        pulse("feed", `${view}/${feedTab} n=${fresh.length}`);
        // Landing guarantee for the post this person just published: it waits
        // at the top until its own feed refreshes. Only loadFeed writes the list,
        // so the seed cannot race a reload; it is consumed once and time-boxed.
        // A Circle post's seed must match that Circle's scope and cannot escape
        // into the global Home feed (or pull a global post into a Circle).
        let page: Post[] = fresh;
        let landingOnPublishedPost = false;
        const seedHold = publishedSeedRef.current;
        if (seedHold) {
          publishedSeedRef.current = null;
          if (Date.now() - seedHold.born < 60_000) {
            const seed = await seedHold.promise;
            const seedCommunity = String((seed as { community_id?: string | null } | null)?.community_id || "");
            if (seed && !activeHashtag && seedCommunity === (activeCommunityId || "")) {
              page = [seed, ...fresh.filter((p) => p.id !== seed.id)];
              // Publishing is an explicit landing action: unlike an ordinary
              // rank refresh, the new post intentionally takes the top slot.
              landingOnPublishedPost = true;
              // Land the eye ON it: a post below the fold is not landed on.
              if (typeof window !== "undefined") window.scrollTo({ top: 0 });
            }
          }
        }
        if (Array.isArray(data.meta?.availableCountries)) setAvailableCountries(data.meta.availableCountries);
        if (trendCountry === "auto" && data.meta?.activeCountry) {
          const resolved = String(data.meta.activeCountry).toUpperCase();
          cacheSet(`feed_${view}_trending_${trendRange}_${resolved}${viewerCacheSuffix}${communityCacheSuffix}_${activeHashtag || "all"}`, fresh);
          setTrendCountry(resolved);
        }
        if (Array.isArray(data.trendingTopics)) setTrendingTopics(data.trendingTopics);
        setPosts((prev) => {
          const current = feedOrderKeyRef.current === feedOrderKey ? prev : [];
          const preserveCurrentOrder =
            sameFeedContext || feedInteractionRevisionRef.current !== interactionRevisionAtStart;
          const next = landingOnPublishedPost || !preserveCurrentOrder
            ? page
            : mergeFeedRefreshInVisibleOrder(current, page);
          return JSON.stringify(current) === JSON.stringify(next) ? current : next;
        });
        feedCursorRef.current = typeof data.cursor === "string" ? data.cursor : null;
        setHasMore(Boolean(data.has_more));
        // Cache the latest server ranking for a later feed session; the live
        // list above keeps its existing order until the reader leaves this feed.
        cacheSet(cacheKey, page);
        recordSeenIds(page);
      } else {
        // A 500 used to fall straight through to the empty state. It is a failure
        // to load, so it now renders as one — unless the status is an answer
        // (401/403), which the auth flow owns rather than this panel.
        const failure = httpFailure(res.status);
        if (failure) {
          feedFailedKeyRef.current = cacheKey;
          setFeedFailure(failure);
        }
      }
    } catch (err) {
      // Superseded by a newer load, or unmounted: the newer request owns the
      // screen now, and must not have an error painted over it.
      if (isAbort(err)) return;
      if (reqId !== feedReqIdRef.current) return;
      // Cached posts stay on screen — losing them because a refresh failed would
      // be worse than showing last-known content and saying it isn't current.
      feedFailedKeyRef.current = cacheKey;
      setFeedFailure(failureOf(err));
    } finally {
      if (reqId === feedReqIdRef.current) {
        setLoadingPosts(false);
        setFeedRefreshing(false);
      }
    }
    })());
  }, [view, homeTab, feedTab, trendRange, trendCountry, activeCommunityId, activeHashtag, getSeenIds, recordSeenIds]);

  /**
   * Next page of the current feed. Appends, never replaces, and de-duplicates by
   * id so a post created while scrolling cannot show up twice.
   *
   * Uses its own request id guard: a page that lands after the user switched tabs
   * would otherwise append yesterday's feed onto today's.
   */
  const loadMoreFeed = useCallback(async () => {
    const viewerId = meRef.current?.id || "anon";
    const cursor = feedCursorRef.current;
    if (!cursor || loadingMore) return;
    const reqId = feedReqIdRef.current;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams();
      params.set("tab", view === "shorts" ? "shorts" : feedTab);
      if (feedTab === "trending") {
        params.set("range", trendRange);
        params.set("country", trendCountry);
      }
      if (activeCommunityId) params.set("communityId", activeCommunityId);
      if (activeHashtag) params.set("hashtag", activeHashtag);
      params.set("cursor", cursor);

      const res = await fetch(`/api/feed?${params.toString()}`, { credentials: "same-origin" });
      if (!res.ok) return;
      if (reqId !== feedReqIdRef.current) return; // tab changed mid-request
      const data = await res.json();
      const more: Post[] = Array.isArray(data.posts) ? data.posts : [];
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const merged = [...prev, ...more.filter((p) => !seen.has(p.id))];
        const viewerCacheSuffix = `_viewer_${viewerId}`;
        const communityCacheSuffix = activeCommunityId ? `_community_${activeCommunityId}` : "";
        const cacheKey = `feed_${view}_${feedTab}_${trendRange}_${trendCountry}${viewerCacheSuffix}${communityCacheSuffix}_${activeHashtag || "all"}`;
        cacheSet(cacheKey, merged);
        return merged;
      });
      feedCursorRef.current = typeof data.cursor === "string" ? data.cursor : null;
      setHasMore(Boolean(data.has_more));
      recordSeenIds(more);
    } catch {
      // offline or aborted: the button stays, the user can retry
    } finally {
      setLoadingMore(false);
    }
  }, [
    loadingMore, view, feedTab, trendRange, trendCountry, activeCommunityId, activeHashtag, recordSeenIds,
  ]);

  // Load the next page when the sentinel at the end of the list scrolls into view.
  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || !hasMore || view !== "home") return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMoreFeed();
      },
      { rootMargin: "600px 0px" } // start before the user hits the bottom
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, view, loadMoreFeed, posts.length]);

  // Background-prefetch the other home tabs so the first tap into them is instant
  // (cache read in loadFeed) instead of waiting on the network. Writes through the
  // same cache keys loadFeed reads; never touches UI state directly.
  const prefetchFeeds = useCallback(async () => {
    if (typeof window === "undefined" || document.visibilityState !== "visible") return;
    const viewerId = meRef.current?.id || "anon";
    const tabs: Array<"foryou" | "trending"> = ["foryou", "trending"];
    await Promise.allSettled(
      tabs
        .filter((t) => t !== feedTab || view !== "home")
        .map(async (t) => {
          const viewerCacheSuffix = `_viewer_${viewerId}`;
          const communityCacheSuffix = activeCommunityId ? `_community_${activeCommunityId}` : "";
          const key = `feed_${view}_${t}_${trendRange}_${trendCountry}${viewerCacheSuffix}${communityCacheSuffix}_${activeHashtag || "all"}`;
          if (cacheGet<Post[] | null>(key, null)) return; // already warm (even if empty)
          const params = new URLSearchParams();
          params.set("tab", t);
          if (t === "trending") {
            params.set("range", trendRange);
            params.set("country", trendCountry);
          }
          if (activeCommunityId) params.set("communityId", activeCommunityId);
          if (activeHashtag) params.set("hashtag", activeHashtag);
          const seen = getSeenIds();
          if (seen.length > 0) params.set("seen", seen.slice(0, 100).join(","));
          try {
            const res = await fetch(`/api/feed?${params.toString()}`, { credentials: "same-origin" });
            if (!res.ok) return;
            const data = await res.json();
            cacheSet(key, Array.isArray(data.posts) ? data.posts : []);
          } catch {
            // offline — skip
          }
        })
    );
  }, [view, feedTab, trendRange, trendCountry, activeCommunityId, activeHashtag, getSeenIds]);

  useEffect(() => {
    if (view !== "home" || homeTab === "circles") return;
    const id = window.setTimeout(() => void prefetchFeeds(), 600);
    return () => window.clearTimeout(id);
  }, [view, homeTab, feedTab, trendRange, trendCountry, activeHashtag, prefetchFeeds]);

  const loadStories = useCallback(async () => {
    // The warm paint already happened in the state initialiser; this is the
    // revalidate half of stale-while-revalidate, and it runs even over a warm
    // tray because expiry is server-side and the cache cannot know it.
    setStoriesLoading(true);
    try {
      const res = await fetchWithTimeout("/api/stories");
      if (res.ok) {
        const data = await res.json();
        const fresh = data.stories || [];
        setStories(fresh);
        cacheSet("stories", fresh);
        // An empty list is an answer too: from here on the tray is known, so
        // the next cold start paints the empty tray instead of grey boxes.
        setStoriesKnown(true);
        setStoriesFailure(null);
      } else {
        const failure = httpFailure(res.status);
        if (failure) setStoriesFailure(failure);
      }
    } catch (err) {
      if (isAbort(err)) return;
      // Cached statuses stay; the rail says the refresh failed rather than
      // implying nobody has posted.
      setStoriesFailure(failureOf(err));
    } finally {
      setStoriesLoading(false);
    }
  }, []);

  // A transient server episode must not wait for a thumb (§38): the two
  // banners in the owner's screenshot — "Elsku didn't send this back" over a
  // dead rail, "Showing the last copy that loaded" over a cached feed — were
  // both still waiting to be tapped long after the server had recovered. The
  // stamped clusters last seconds; a human tap minutes later is not recovery,
  // it is archaeology. The loaders clear their own failures on success, which
  // is the only honest way for a notice to disappear.
  useFailureAutoRetry(feedFailure, loadFeed);
  useFailureAutoRetry(storiesFailure, loadStories);

  // Stories: my own status lives in the "My Status" circle, everyone else is grouped per author
  const myStories = React.useMemo(
    () => (me ? stories.filter((st) => st.author_id === me.id).sort((a, b) => a.created_at - b.created_at) : []),
    [stories, me]
  );

  const storyGroups = React.useMemo(() => {
    const map = new Map<string, Story[]>();
    for (const st of stories) {
      if (!me || st.author_id === me.id) continue;
      const arr = map.get(st.author_id) || [];
      arr.push(st);
      map.set(st.author_id, arr);
    }
    return Array.from(map.values())
      .map((arr) => arr.sort((a, b) => a.created_at - b.created_at))
      .sort((a, b) => (b[b.length - 1]?.created_at || 0) - (a[a.length - 1]?.created_at || 0));
  }, [stories, me]);

  const openStoryFeed = useCallback((list: Story[], startIndex = 0) => {
    if (!list.length) return;
    setStoryViewersOpen(false);
    setStoryViewers([]);
    setStoryMenuOpen(false);
    setStoryFeed(list);
    setStoryIndex(Math.max(0, Math.min(startIndex, list.length - 1)));
  }, []);

  const closeStoryFeed = useCallback(() => {
    setStoryViewersOpen(false);
    setStoryViewers([]);
    setStoryMenuOpen(false);
    setStoryFeed([]);
    setStoryIndex(0);
    setShowStoryAd(false);
  }, []);

  // The viewer flipping to a status marks it seen on this device (ring grey).
  useEffect(() => {
    if (activeStory) markStorySeen(activeStory.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStory?.id, markStorySeen]);

  // Record a view for someone else's status (never count my own view)
  useEffect(() => {
    setStoryMenuOpen(false);
    const st = storyFeed[storyIndex];
    if (!st) return;
    if (me && st.author_id === me.id) return;
    void fetch(`/api/stories/${st.id}/view`, { method: "POST" }).catch(() => {});
  }, [storyFeed, storyIndex, me?.id]);

  // Play through a person's statuses and then carry on into the next person's (WhatsApp flow)
  const openStoryFromGroup = useCallback(
    (groupIndex: number) => {
      const queue = storyGroups.slice(groupIndex).flat();
      openStoryFeed(queue, 0);
    },
    [storyGroups, openStoryFeed]
  );

  const loadStoryViewers = useCallback(async (storyId: string) => {
    setStoryViewersLoading(true);
    try {
      const res = await fetch(`/api/stories/${storyId}/views`, { cache: "no-store" });
      const data = await res.json();
      setStoryViewers(res.ok ? data.viewers || [] : []);
    } catch {
      setStoryViewers([]);
    } finally {
      setStoryViewersLoading(false);
    }
  }, []);

  const storyAuthorId = storyFeed[storyIndex]?.author_id || null;
  const authorStoryQueue = React.useMemo(
    () => (storyAuthorId ? storyFeed.filter((st) => st.author_id === storyAuthorId) : []),
    [storyFeed, storyAuthorId]
  );
  const authorStoryPosition = authorStoryQueue.findIndex((st) => st.id === storyFeed[storyIndex]?.id);

  const deleteStatus = useCallback(
    async (storyId: string) => {
      setDeletingStory(true);
      try {
        const res = await fetch(`/api/stories/${storyId}`, { method: "DELETE" });
        if (res.ok) {
          showToast("Status deleted");
          // Keep browsing my remaining statuses; only close when the last one is gone
          const remaining = storyFeed.filter((st) => st.id !== storyId);
          setStoryViewersOpen(false);
          setStoryMenuOpen(false);
          if (remaining.length > 0) {
            setStoryFeed(remaining);
            setStoryIndex(Math.min(storyIndex, remaining.length - 1));
          } else {
            closeStoryFeed();
          }
          void loadStories();
        } else {
          const d = await res.json().catch(() => ({}));
          showToast(d.error || "Could not delete status");
        }
      } catch {
        showToast("Network error — status was not deleted");
      } finally {
        setDeletingStory(false);
        setDeleteStoryTarget(null);
        setStoryMenuOpen(false);
      }
    },
    [closeStoryFeed, loadStories, showToast, storyFeed, storyIndex]
  );

  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const notifReqIdRef = useRef(0);
  const notifReadMutationsRef = useRef(0);
  const seenChatTimesRef = useRef<Map<string, number>>(new Map());
  const notifInitializedRef = useRef(false);
  // Conditional-poll validator for the Activity badge poll, same contract
  // as convsEtagRef above.
  const notifEtagRef = useRef<string | null>(null);
  // Validators belong to the account that earned them. A foreign token
  // would only mismatch (→ a full 200, never wrong data), but sending one
  // is sloppy — reset both when the signed-in user changes.
  useEffect(() => {
    convsEtagRef.current = null;
    notifEtagRef.current = null;
  }, [me?.id]);
  const chatInitializedRef = useRef(false);
  const notifPromptedRef = useRef(false);
  const activeChatStateRef = useRef<{ view: string; activeConvId: string | null }>({ view: "feed", activeConvId: null });
  useEffect(() => {
    activeChatStateRef.current = { view, activeConvId };
  }, [view, activeConvId]);

  const sendPhoneNotification = useCallback(
    (title: string, body: string, tag = "elsku-notif", opts: { image?: string; url?: string; senderAvatar?: string } = {}) => {
      try {
        if (typeof window === "undefined" || !("Notification" in window)) return;
        if (Notification.permission !== "granted") return;
        const richOptions: Record<string, unknown> = {
          body,
          icon: opts.senderAvatar || "/icons/icon-192.png",
          badge: "/icons/badge-96.png",
          tag,
          vibrate: [120, 60, 180],
          timestamp: Date.now(),
          renotify: true,
          data: { url: opts.url || "/" },
        };
        if (opts.image) richOptions.image = opts.image;
        const post = (target: ServiceWorkerRegistration | null) => {
          if (target) {
            void target.showNotification(title, richOptions as unknown as NotificationOptions);
          } else {
            try {
              new Notification(title, {
                body,
                icon: opts.senderAvatar || "/icons/icon-192.png",
                tag,
              });
            } catch {}
          }
        };
        if ("serviceWorker" in navigator) {
          navigator.serviceWorker
            .getRegistration()
            .then((reg) => post(reg || null))
            .catch(() => post(null));
        } else {
          post(null);
        }
      } catch {}
    },
    []
  );

  /**
   * Client mirror of the server's push deep-link mapping (see deepLinkFor in
   * lib/auth): a local alert must land where the push for the same event
   * lands, or the two paths train different expectations of the same tap.
   */
  const deepLinkForNotify = (n: NotificationItem): string => {
    const ent = n.entity_id || "";
    const t = n.type || "";
    if (t === "message" || t === "group_invite" || t.startsWith("group_game") || t.startsWith("group_poll")) {
      return ent ? `/?chat=${ent}` : "/";
    }
    if (t === "circle_join_request") return `/?circles=1&circleRequest=${encodeURIComponent(ent)}`;
    if (t.startsWith("circle_")) return "/?circles=1";
    if (t === "like" || t === "repost" || t === "comment") return ent ? `/?post=${ent}` : "/";
    if (t.startsWith("event_")) return ent ? `/?event=${ent}` : "/";
    if (t === "follow" || t === "follow_request") {
      const uname = n.actor_username || "";
      return uname ? `/?u=${uname}` : "/";
    }
    return "/";
  };

  // Shared links ( /?poll=<id> | /?quiz=<id> | /?event=<id> ) open the group
  // chat and the right modal once the person is signed in and a member.
  const [chatDeepLink, setChatDeepLink] = useState<{ kind: "poll" | "quiz" | "event"; id: string } | null>(null);
  const openShareDeepLink = useCallback(
    async (kind: "poll" | "quiz" | "event", id: string) => {
      if (!me) {
        setAuthModal("login");
        return;
      }
      try {
        const res = await fetch(`/api/public/shares?type=${kind}&id=${encodeURIComponent(id)}`, { cache: "no-store" });
        if (!res.ok) {
          showToast("That share link is invalid or expired");
          return;
        }
        const d = await res.json();
        if (!d.is_member) {
          showToast(d.join_code ? "Join the group first to take part" : "You're not a member of that group");
          return;
        }
        setActiveConvId(d.conversation_id);
        setChatDeepLink({ kind, id });
      } catch {
        showToast("Could not open that link");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me]
  );
  useEffect(() => {
    if (!me || typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const kind = (["poll", "quiz", "event"] as const).find((k) => sp.get(k));
    const id = kind ? String(sp.get(kind) || "") : "";
    if (!kind || !id) return;
    void openShareDeepLink(kind, id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  // QR scanner results: route Elsku links into the app, copy plain text,
  // open anything else in a new tab.
  const [qrScanOpen, setQrScanOpen] = useState(false);
  const handleScannedValue = async (value: string) => {
    setQrScanOpen(false);
    const trimmed = value.trim();
    let url: URL | null = null;
    try {
      url = new URL(trimmed);
    } catch {
      url = null;
    }
    if (!url) {
      showToast(`Scanned: ${trimmed.slice(0, 50)}`);
      try {
        await navigator.clipboard.writeText(trimmed);
        showToast("Text copied to clipboard");
      } catch {
        // clipboard unavailable
      }
      return;
    }
    if (url.origin === window.location.origin) {
      const uMatch = url.pathname.match(/^\/u\/([^/]+)\/?$/);
      if (uMatch) {
        if (!me) return setAuthModal("login");
        openProfile(decodeURIComponent(uMatch[1]));
        return;
      }
      const inviteMatch = url.pathname.match(/^\/invite\/([^/]+)\/?$/);
      const joinCode = inviteMatch ? decodeURIComponent(inviteMatch[1]) : url.searchParams.get("invite");
      if (joinCode) {
        if (!me) return setAuthModal("login");
        const res = await fetch("/api/conversations/join", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ invite_code: joinCode }),
        });
        const d = await res.json().catch(() => ({}));
        if (res.ok) {
          setActiveConvId(d.conversation_id);
          showToast("Joined the group ✓");
        } else {
          showToast(d.error || "Could not join that group");
        }
        return;
      }
      for (const kind of ["poll", "quiz", "event"] as const) {
        const m2 = url.pathname.match(new RegExp(`^/${kind}/([^/]+)/?$`));
        const id = m2 ? decodeURIComponent(m2[1]) : url.searchParams.get(kind);
        if (id) {
          await openShareDeepLink(kind, id);
          return;
        }
      }
      const uParam = url.searchParams.get("u");
      if (uParam) {
        if (!me) return setAuthModal("login");
        openProfile(uParam.replace(/^@/, ""));
        return;
      }
      window.location.href = url.pathname + url.search;
      return;
    }
    window.open(url.href, "_blank", "noopener,noreferrer");
  };

  // Handle ?invite=<code> group invite links
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const urlInvite = params.get("invite")?.trim() || "";
    if (urlInvite) {
      sessionStorage.setItem("elsku_pending_invite", urlInvite);
      params.delete("invite");
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", nextUrl);
    }
    const pending = sessionStorage.getItem("elsku_pending_invite");
    if (!pending || !me) return;
    sessionStorage.removeItem("elsku_pending_invite");
    fetch("/api/conversations/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invite_code: pending }),
    })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          showToast(d.error || "Could not join group");
          return;
        }
        await loadConversations();
        setView("messages");
        setActiveConvId(d.conversation_id);
        showToast(d.joined ? `Joined ${d.title}` : `Opened ${d.title}`);
      })
      .catch(() => {});
  }, [me?.id]);

  // Reset notification tracking when user signs out or switches account
  useEffect(() => {
    notifReqIdRef.current += 1;
    seenNotifIdsRef.current.clear();
    seenChatTimesRef.current.clear();
    notifInitializedRef.current = false;
    chatInitializedRef.current = false;
    notifPromptedRef.current = false;
  }, [me?.id]);

  // ── The eyes open first, and they open for everybody ─────────────────────
  // r225, read out of the inbox the way every round must: the pulse diary
  // (#357) was EMPTY at 08:53 while video autopsies kept arriving from a
  // CPH2217 running that same build. The probe was installed inside the
  // Web Push effect, four gates deep — signed in, serviceWorker AND
  // PushManager present, /api/push/subscribe answering ok, and a VAPID key
  // configured. Any one of them, and the app went on being used with no
  // witness at all: a signed-out phone, a WebView without PushManager, a
  // subscribe that 401s, a deploy with no VAPID key. Eyes that only open for
  // signed-in push-capable browsers are not eyes in the app.
  // So the probe installs at boot, ungated, once. It is idempotent and
  // client-guarded inside, and it never throws: there is nothing to gate.
  useEffect(() => {
    installPulse();
  }, []);

  // Subscribe the browser to Web Push (VAPID) so Chrome can notify even when Elsku is closed
  useEffect(() => {
    if (!me || typeof window === "undefined") return;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    let cancelled = false;
    const urlBase64ToUint8Array = (base64String: string) => {
      const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
      const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
      const rawData = window.atob(base64);
      const outputArray = new Uint8Array(rawData.length);
      for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
      return outputArray;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    };
    (async () => {
      try {
        const res = await fetch("/api/push/subscribe", { credentials: "same-origin", cache: "no-store" });
        if (!res.ok) return;
        const { vapidPublicKey } = await res.json();
        if (!vapidPublicKey) return;
        const registration = await navigator.serviceWorker.register("/sw.js");
        await navigator.serviceWorker.ready;
        if (cancelled) return;
        let subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
          if (Notification.permission !== "granted") return; // permission is handled by the in-app prompt
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as any,
          });
        }
        const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
        if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return;
        await fetch("/api/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
        });
      } catch {
        // push not available in this browser — fail silently
      }
    })();
    return () => {
      cancelled = true;
    };
    // Re-run when permission flips to 'granted' so the very first Allow subscribes this browser immediately (previously required a full reload, silently missing first-time subscribers)
  }, [me?.id, notifPerm]);

  // Register the native Android FCM token (when running inside the Elsku APK) with the server
  useEffect(() => {
    if (!me || typeof window === "undefined") return;
    let lastToken = "";
    const sync = () => {
      try {
        const bridge = (window as unknown as { AndroidPush?: { getFcmToken?: () => string } }).AndroidPush;
        const token = bridge?.getFcmToken?.() || "";
        if (!token || token === lastToken) return;
        lastToken = token;
        fetch("/api/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fcmToken: token }),
        }).catch(() => {
          lastToken = "";
        });
      } catch {
        // not running inside the APK — ignore
      }
    };
    sync();
    const id = window.setInterval(sync, 30000);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [me?.id]);

  // Continuously sync notification permission for already-logged-in users
  useEffect(() => {
    if (!me || typeof window === "undefined" || !("Notification" in window)) return;
    const sync = () => setNotifPerm(Notification.permission);
    sync();
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    const id = window.setInterval(sync, 5000);
    return () => {
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
      window.clearInterval(id);
    };
  }, [me?.id]);

  // Ask for notifications once, on the first user tap after sign-in.
  // Respects an explicit "maybe later": if the account dismissed the prompt we do
  // not hijack the first tap with a browser permission dialog. They can still turn
  // it on from the in-app prompt or Settings → Notifications.
  useEffect(() => {
    try {
      if (!me || typeof window === "undefined" || !("Notification" in window)) return;
      setNotifPerm(Notification.permission);
      if (Notification.permission !== "default" || notifPromptedRef.current || notifPromptDismissed) return;

      // Try requesting immediately on sign-in; if browser requires a gesture, fall back to first tap
      Notification.requestPermission()
        .then((perm) => {
          setNotifPerm(perm);
          if (perm === "granted") {
            notifPromptedRef.current = true;
            sendPhoneNotification(
              "Welcome to Elsku 🔔",
              "Elsku is ready. You'll now get beautiful instant alerts for likes, comments and messages.",
              "elsku-welcome",
              { image: "/icons/notif-hero.jpg", url: "/" }
            );
          }
        })
        .catch(() => {});

      const triggerOnce = () => {
        if (notifPromptedRef.current || Notification.permission !== "default") return;
        notifPromptedRef.current = true;
        window.removeEventListener("pointerdown", triggerOnce);
        Notification.requestPermission()
          .then((perm) => {
            setNotifPerm(perm);
            if (perm === "granted") {
              sendPhoneNotification(
                "Welcome to Elsku 🔔",
                "Elsku is ready. You'll now get beautiful instant alerts for likes, comments and messages.",
                "elsku-welcome",
                { image: "/icons/notif-hero.jpg", url: "/" }
              );
            }
          })
          .catch(() => {});
      };

      window.addEventListener("pointerdown", triggerOnce, { passive: true });
      const syncPerm = () => {
        if ("Notification" in window) setNotifPerm(Notification.permission);
      };
      window.addEventListener("focus", syncPerm);
      document.addEventListener("visibilitychange", syncPerm);
      return () => {
        window.removeEventListener("pointerdown", triggerOnce);
        window.removeEventListener("focus", syncPerm);
        document.removeEventListener("visibilitychange", syncPerm);
      };
    } catch {
      return;
    }
  }, [me?.id, sendPhoneNotification, notifPromptDismissed]);

  /**
   * Answer a request from the Activity list.
   *
   * One function for both kinds because they behave identically from here: pick a URL
   * by type, POST to accept or DELETE to decline, then reload so the row's
   * `request_status` and the unread count come from the server rather than from local
   * optimism. The label is quoted in the error toast so a failure says which request
   * did not go through.
   */
  const answerRequest = useCallback(
    async (n: NotificationItem, action: "accept" | "decline") => {
      const path =
        n.type === "circle_invite" || n.type === "circle_join_request"
          ? `/api/requests/circle/${encodeURIComponent(n.entity_id)}`
          : n.type === "group_invite"
          ? `/api/requests/group/${encodeURIComponent(n.entity_id)}`
          : `/api/requests/follow/${encodeURIComponent(n.entity_id || n.actor_username || "")}`;
      try {
        const res = await fetch(path, { method: action === "accept" ? "POST" : "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast(data.error || "Could not answer that request — try again");
          return;
        }
        // `ok: false` means the request was already answered or withdrawn (a second
        // device, or the asker cancelled). Not a failure, but not a success either, so
        // it says so rather than claiming "Accepted" for something already settled.
        if (data.ok === false) {
          showToast("That request was already answered");
        } else if (action === "accept") {
          showToast(n.type === "circle_invite" ? "Joined the Circle" : n.type === "circle_join_request" ? "Circle join request approved" : n.type === "group_invite" ? "Joined the group" : "Request accepted");
        } else {
          showToast(n.type === "circle_invite" ? "Circle invitation declined" : n.type === "circle_join_request" ? "Circle join request declined" : n.type === "group_invite" ? "Invitation declined" : "Request declined");
        }
        await loadNotifications();
      } catch {
        showToast("Network error — that request was not answered");
      }
    },
    // `loadNotifications` is declared below; the closure is only called after render,
    // so referring to it there is safe and keeps the two next to each other.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showToast]
  );

  const loadNotifications = useCallback(async () => {
    // Do not let a background poll race a read mutation. The mutation will
    // trigger a fresh load as soon as its server write has completed.
    if (notifReadMutationsRef.current > 0) return;
    const reqId = ++notifReqIdRef.current;
    // Same flicker rule as the chats: the 30s poll must not repaint an empty
    // inbox into a skeleton on every tick. Loading describes the first load —
    // and stays truthful after a failure until a load finally succeeds, since
    // notifInitializedRef only flips once a list has actually arrived.
    if (!notifInitializedRef.current) setNotifLoading(true);
    try {
      const res = await fetchWithTimeout(
        "/api/notifications",
        notifEtagRef.current ? { headers: { "If-None-Match": notifEtagRef.current } } : undefined
      );
      if (reqId !== notifReqIdRef.current || notifReadMutationsRef.current > 0) return;
      if (res.status === 304) {
        // Unchanged inbox: list, badge and the alert sweep below are all
        // current by construction (the server token covers every input of
        // the payload, including read-state). 304 is also proof of life, so
        // a failure strip from an earlier outage clears.
        setNotifFailure(null);
        return;
      }
      if (!res.ok) {
        // Used to `return` here, which left the panel saying "You're all caught
        // up" after a 500 — an empty inbox is a fact, a failed request is not.
        const failure = httpFailure(res.status);
        if (failure) setNotifFailure(failure);
        return;
      }
      const data = await res.json();
      if (reqId !== notifReqIdRef.current || notifReadMutationsRef.current > 0) return;
      const et = res.headers.get("etag");
      if (et) notifEtagRef.current = et;
      const list: NotificationItem[] = data.notifications || [];
      if (notifInitializedRef.current) {
        const freshUnread = list.filter((n) => !n.is_read && !seenNotifIdsRef.current.has(n.id));
        // Messages are excluded: the chat poll below raises per-message alerts
        // with the same tags the server push uses, and alerting here as well
        // would ring twice for one message.
        const social = freshUnread.filter((n) => n.type !== "message");
        if (social.length > 8) {
          // A day away from a busy post: one counted summary, not a wall.
          const newest = social[0];
          const actor = newest.actor_name || newest.actor_username || "";
          sendPhoneNotification(
            actor ? `Elsku · ${actor}` : "Elsku Activity",
            `${social.length} new notifications · ${newest.message}`,
            `elsku-act-${newest.id}`,
            {
              senderAvatar: newest.actor_avatar || undefined,
              // The bell row carries its own picture now, so the alert this poll
              // raises wears the same photo the server push would have.
              image: newest.entity_image || undefined,
              url: deepLinkForNotify(newest),
            }
          );
        } else {
          // Oldest first so the tray reads in the order things happened, and
          // one alert per event — the old code alerted only for the newest of
          // the batch, so three likes between polls became a single buzz.
          for (const n of [...social].reverse()) {
            const actor = n.actor_name || n.actor_username || "";
            sendPhoneNotification(actor ? `Elsku · ${actor}` : "Elsku Activity", n.message, `elsku-act-${n.id}`, {
              senderAvatar: n.actor_avatar || undefined,
              image: n.entity_image || undefined,
              url: deepLinkForNotify(n),
            });
          }
        }
      }
      list.forEach((n) => seenNotifIdsRef.current.add(n.id));
      notifInitializedRef.current = true;
      setNotifications(list);
      setUnreadCount(data.unread_count || 0);
      setNotifFailure(null);
    } catch (err) {
      if (reqId !== notifReqIdRef.current || isAbort(err)) return;
      setNotifFailure(failureOf(err));
    } finally {
      if (reqId === notifReqIdRef.current) setNotifLoading(false);
    }
  }, [sendPhoneNotification]);

  const markAllNotificationsRead = useCallback(async () => {
    // Acknowledge the inbox as it existed at the tap; a newer event is left
    // unread so it can raise the badge again after this one clears.
    const before = Date.now();
    notifReadMutationsRef.current += 1;
    notifReqIdRef.current += 1;
    let marked = false;
    try {
      const res = await fetchWithTimeout("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ before }),
      });
      marked = res.ok;
    } catch {
      // Keep the current count if acknowledging failed; the refresh below will
      // reconcile it if the connection comes back immediately.
    } finally {
      notifReadMutationsRef.current = Math.max(0, notifReadMutationsRef.current - 1);
    }
    if (marked) {
      setNotifications((prev) => prev.map((n) => (n.created_at <= before ? { ...n, is_read: 1 } : n)));
      setUnreadCount(0);
    }
    await loadNotifications();
  }, [loadNotifications]);

  const markNotificationRead = useCallback(async (notification: NotificationItem) => {
    if (notification.is_read) return;
    notifReadMutationsRef.current += 1;
    notifReqIdRef.current += 1;
    setNotifications((prev) => prev.map((n) => (n.id === notification.id ? { ...n, is_read: 1 } : n)));
    setUnreadCount((prev) => Math.max(0, prev - 1));
    try {
      const res = await fetchWithTimeout("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: notification.id }),
      });
      if (!res.ok) throw new Error(`notification read failed (${res.status})`);
    } catch {
      setNotifications((prev) => prev.map((n) => (n.id === notification.id ? { ...n, is_read: 0 } : n)));
      setUnreadCount((prev) => prev + 1);
    } finally {
      notifReadMutationsRef.current = Math.max(0, notifReadMutationsRef.current - 1);
    }
    await loadNotifications();
  }, [loadNotifications]);

  // Gentle 30s poll for new Activity & Chat phone notifications (plus immediate check on return)
  useEffect(() => {
    if (!me) return;
    const poll = async () => {
      await loadNotifications();
      try {
        // This poll also feeds the chat badge, but it must share the same
        // freshness ordering as the visible list loader. Otherwise a slow
        // pre-send response can land after the forced post-send refresh.
        const reqId = ++convsReqIdRef.current;
        convsInFlightRef.current += 1;
        let convs: Conversation[] = [];
        try {
          // Timed like every other read: this fires every 30s, so a request that
          // hangs forever quietly stacks up behind itself on a bad connection.
          const res = await fetchWithTimeout("/api/conversations", {
            cache: "no-store",
            ...(convsEtagRef.current ? { headers: { "If-None-Match": convsEtagRef.current } } : {}),
          });
          // Unchanged: no new messages exist (the token covers the stamps),
          // so no alerts are owed and the bookkeeping below has nothing to do.
          if (res.status === 304) return;
          if (!res.ok) return;
          const et = res.headers.get("etag");
          if (et && reqId === convsReqIdRef.current) convsEtagRef.current = et;
          const data = await res.json();
          convs = data.conversations || [];
        } finally {
          convsInFlightRef.current = Math.max(0, convsInFlightRef.current - 1);
        }
        if (chatInitializedRef.current) {
          for (const c of convs) {
            const prevTime = seenChatTimesRef.current.get(c.id) || 0;
            const currTime = Number(c.last_message_at || 0);
            const alreadyViewingThisChat =
              activeChatStateRef.current.view === "chat" && activeChatStateRef.current.activeConvId === c.id;
            if (
              currTime > prevTime &&
              Number(c.unread_count || 0) > 0 &&
              !alreadyViewingThisChat &&
              Number(c.is_muted || 0) !== 1
            ) {
              // One alert per burst used to mean three quick messages arrived
              // as a single "last message" notification — the earlier ones
              // silently vanished. Notify per message instead: peek the unread
              // ones (a read that does not advance the read cursor) and alert
              // for each with the same per-message tag the server push uses, so
              // a push and a poll alert for the same message replace each other
              // rather than stacking. A long backlog (phone asleep all day)
              // collapses into one counted summary instead of a wall of trays.
              const unread = Number(c.unread_count || 0);
              let alerted = false;
              try {
                const peekRes = await fetchWithTimeout(
                  `/api/conversations/${encodeURIComponent(c.id)}/messages?peek=1`
                );
                if (peekRes.ok) {
                  const peekData = await peekRes.json();
                  const pending = ((peekData.messages || []) as Array<{
                    id: string;
                    content?: string;
                    media_mime?: string;
                    sender_name?: string;
                    created_at?: number;
                  }>)
                    // Only what arrived SINCE the previous poll. Without this,
                    // a still-unread message from an earlier burst would be
                    // alerted again by every later burst.
                    .filter((m) => Number(m.created_at || 0) > prevTime);
                  if (pending.length > 0 && pending.length <= 8) {
                    for (const m of pending) {
                      const mime = String(m.media_mime || "");
                      const body = m.content
                        ? String(m.content).slice(0, 140)
                        : mime.startsWith("image/")
                          ? "📷 Photo"
                          : mime.startsWith("video/")
                            ? "🎬 Video"
                            : mime.startsWith("audio/")
                              ? "🎤 Voice note"
                              : "Sent you a message";
                      // In a group the conversation title is the alert title,
                      // so without the sender's name three members' messages
                      // are indistinguishable until you open the chat.
                      const preview =
                        Number(c.is_group || 0) === 1 && m.sender_name ? `${m.sender_name}: ${body}` : body;
                      sendPhoneNotification(c.peer_name || "New Message", preview, `elsku-chat-${c.id}-${m.id}`, {
                        senderAvatar: c.peer_avatar || undefined,
                        url: `/?chat=${encodeURIComponent(c.id)}&message=${encodeURIComponent(m.id)}`,
                      });
                    }
                    alerted = true;
                  } else if (pending.length > 8) {
                    sendPhoneNotification(
                      c.peer_name || "New Message",
                      `${pending.length} new messages · ${String(pending[pending.length - 1].content || "").slice(0, 100) || "Sent you a message"}`,
                      `elsku-chat-${c.id}`,
                      {
                        senderAvatar: c.peer_avatar || undefined,
                        url: `/?chat=${encodeURIComponent(c.id)}&message=${encodeURIComponent(pending[pending.length - 1].id)}`,
                      }
                    );
                    alerted = true;
                  }
                }
              } catch {
                // fall through to the counted summary below
              }
              if (!alerted) {
                sendPhoneNotification(
                  c.peer_name || "New Message",
                  unread > 1
                    ? `${unread} new messages · ${c.last_message || "Sent you a message"}`
                    : c.last_message || "Sent you a message",
                  `elsku-chat-${c.id}`,
                  { senderAvatar: c.peer_avatar || undefined, url: `/?chat=${encodeURIComponent(c.id)}` }
                );
              }
            }
          }
        }
        convs.forEach((c) => {
          const nextTime = Number(c.last_message_at || 0);
          const previousTime = seenChatTimesRef.current.get(c.id) || 0;
          // A late snapshot may still be useful for notification bookkeeping,
          // but it must never move the cursor backwards and re-alert old chats.
          if (nextTime > previousTime) seenChatTimesRef.current.set(c.id, nextTime);
        });
        chatInitializedRef.current = true;
        if (reqId === convsReqIdRef.current) {
          const convsJson = JSON.stringify(convs);
          if (convsJson !== convsJsonRef.current) {
            convsJsonRef.current = convsJson;
            setConversations(convs);
            cacheSet("conversations", convs);
          }
        }
      } catch {}
    };
    const onVis = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVis);
    const timer = window.setInterval(poll, 30000);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(timer);
    };
  }, [me?.id, loadNotifications, sendPhoneNotification]);

  const loadSearch = useCallback(async (q: string) => {
    // The route 401s anonymous queries; a signed-out tab must not fire them
    // (or stash a 401 body as "results"). The search screen itself is a
    // sign-in wall until `me` arrives.
    if (!me) return;
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
      if (!res.ok) return;
      const data = await res.json();
      setSearchRes(data);
    } catch {
      // A search that cannot run keeps the previous results; the debounced
      // input retries on the next keystroke. Escaping here used to land in
      // unhandledrejection on every offline keystroke.
    }
  }, [me]);

  // Every pane below the Search input — the tab counts, "People on Elsku",
  // "Latest Posts", the Trending Topics chips — reads searchRes, and the
  // screen opens with an empty query. Without this effect the only loader was
  // the mount call above, which always ran before `me` existed and no-op'd
  // forever: the phone sat at Posts (0) / People (0) / Topics (0) with the
  // "No topics yet" apology while /api/search was answering with 5 people,
  // 4 posts and 9 tags. Fire once per entry into Search with a member signed
  // in; leaving the view re-arms it so counts don't go stale between visits,
  // and the ref keeps `me`/query identity churn from re-firing mid-session.
  const searchBootedRef = useRef(false);
  useEffect(() => {
    if (view !== "discover") {
      searchBootedRef.current = false;
      return;
    }
    if (me && !searchBootedRef.current) {
      searchBootedRef.current = true;
      void loadSearch(searchQuery);
    }
  }, [view, me, loadSearch, searchQuery]);

  const loadConversations = useCallback(async (opts?: { force?: boolean }) => {
    // Declining to load is not the same as loading. Without this the flag keeps the
    // value it was initialised with, and a list that is ever rendered for a signed-out
    // visitor shows a skeleton that no request will ever replace.
    if (!me) {
      setConvsLoading(false);
      return;
    }
    // One request at a time: on a slow link overlapping polls could also land
    // out of order and flash the list back to an older state.
    if (!opts?.force && convsInFlightRef.current > 0) return;
    convsInFlightRef.current += 1;
    const reqId = ++convsReqIdRef.current;
    const cached = cacheGet<Conversation[]>("conversations", []);
    if (cached.length > 0) {
      convsJsonRef.current = JSON.stringify(cached);
      setConversations(cached);
    }
    if (!convsDidLoadRef.current || opts?.force) setConvsLoading(true);
    try {
      // Forced loads (send/edit/delete just landed) bypass the conditional
      // entirely — the full payload is the point there, defence in depth on
      // top of the token moving with every mutation.
      const condEtag = opts?.force ? null : convsEtagRef.current;
      const res = await fetchWithTimeout("/api/conversations", {
        cache: "no-store",
        ...(condEtag ? { headers: { "If-None-Match": condEtag } } : {}),
      });
      if (res.status === 304) {
        // Unchanged list: what is on screen is current by construction.
        if (reqId === convsReqIdRef.current) setConvsFailure(null);
      } else if (res.ok) {
        const et = res.headers.get("etag");
        if (et && reqId === convsReqIdRef.current) convsEtagRef.current = et;
        const data = await res.json();
        // Forced loads can overlap an older poll. Ignore the stale completion
        // entirely (including cache writes), otherwise a late poll response
        // can replace the newly-sent preview with an older snapshot.
        if (reqId === convsReqIdRef.current) {
          const fresh = data.conversations || [];
          const json = JSON.stringify(fresh);
          if (json !== convsJsonRef.current) {
            convsJsonRef.current = json;
            setConversations(fresh);
            cacheSet("conversations", fresh);
          }
          setConvsFailure(null);
        }
      } else if (reqId === convsReqIdRef.current) {
        const failure = httpFailure(res.status);
        if (failure) setConvsFailure(failure);
      }
    } catch (err) {
      if (isAbort(err)) return;
      if (reqId === convsReqIdRef.current) setConvsFailure(failureOf(err));
    } finally {
      convsInFlightRef.current = Math.max(0, convsInFlightRef.current - 1);
      if (reqId === convsReqIdRef.current) {
        convsDidLoadRef.current = true;
        setConvsLoading(false);
      }
    }
  }, [me]);

  const loadMessages = useCallback(async (
    convId: string,
    opts?: { force?: boolean; around?: string; notificationRequestId?: number; incremental?: boolean }
  ) => {
    // Switching chats must never leave the previous conversation on screen while
    // the new one loads: on a slow connection that is somebody else's messages
    // sitting in the wrong chat for as long as the request takes.
    const switching = msgsConvRef.current !== convId;
    // A periodic poll never aborts the poll already in flight — see the ref.
    // Switching conversations or an explicit reload (send, edit, delete, retry)
    // still supersedes whatever is outstanding.
    if (!switching && !opts?.force && msgsInFlightRef.current === convId) return;
    const reqId = ++msgsReqIdRef.current;
    if (switching || opts?.force) msgsAbortRef.current?.abort();
    const controller = new AbortController();
    msgsAbortRef.current = controller;
    msgsInFlightRef.current = convId;

    const cached = cacheGet<Message[]>(`msgs_${convId}`, []);
    if (switching) setMembersOnline(null);
    if (switching) setPeerTyping([]);
    if (cached.length > 0) {
      msgsJsonRef.current = JSON.stringify(cached);
      setMessages(cached);
    } else if (switching) setMessages([]);
    // A failure belongs to the conversation it happened on. Carried into the next
    // one it would explain the wrong chat's blank pane — and clearing it on every
    // attempt instead would make the strip blink on each 3.5s poll, so it is cleared
    // exactly when the reader moves to a different conversation.
    if (switching) setMsgsFailure(null);
    msgsConvRef.current = convId;
    // From this moment whatever is on screen is about this conversation — cached,
    // or deliberately empty — so the pane may render it.
    setMsgsLoadedFor(convId);
    // "Loading" means the pane has NOTHING yet and something is on the way. A
    // background poll must not touch it: in an empty conversation, flipping it
    // every 3.5s swapped the pane between a skeleton and "No messages yet" —
    // the page looking like it reloads on a timer. First open and explicit
    // reloads (send, retry, edit) still own the skeleton.
    if (switching || opts?.force) setMsgsLoading(true);
    // The failure is cleared on success only. An open chat is polled every 3.5s, and
    // clearing it at the start of each attempt would make a "not updating" strip
    // blink on and off for as long as the connection is down.
    try {
      const around = opts?.around ? `?around=${encodeURIComponent(opts.around)}` : "";
      // Incremental poll: echo the watermarks from the last full load and get
      // back only deltas. An answer of `complete: false` (a burst too big to
      // say in one batch) refetches in full — same call, same abort signal —
      // so a poll never merges a partial truth and never needs another beat
      // to heal.
      const syncState =
        opts?.incremental && !opts?.around && msgsSyncRef.current && msgsSyncRef.current.convId === convId
          ? msgsSyncRef.current
          : null;
      const fetchMessages = (qs: string) =>
        fetchWithTimeout(`/api/conversations/${convId}/messages${qs}`, { signal: controller.signal });
      let res = await fetchMessages(
        syncState
          ? `?since_ts=${syncState.sinceTs}&since_rowid=${syncState.sinceRowid}&mut_ts=${syncState.mutTs}&mut_rowid=${syncState.mutRowid}&rem_ts=${syncState.remTs}&rem_id=${encodeURIComponent(syncState.remId)}`
          : around
      );
      if (reqId !== msgsReqIdRef.current) return;
      let data: any = null;
      if (res.ok) {
        data = await res.json();
        if (reqId !== msgsReqIdRef.current) return;
        if (syncState && data?.incremental && data.complete === false) {
          res = await fetchMessages(around);
          if (reqId !== msgsReqIdRef.current) return;
          data = res.ok ? await res.json() : null;
          if (reqId !== msgsReqIdRef.current) return;
        }
      }
      if (res.ok && data) {
        if (syncState && data.incremental) {
          const merged = applyReceipts(
            mergeIncremental(msgsWindowRef.current, {
              messages: data.messages || [],
              changed: data.changed || [],
              removed_ids: data.removed_ids || [],
            }),
            data.receipt_context
          );
          if (data.complete !== false) {
            msgsSyncRef.current = {
              convId,
              sinceTs: Number(data.cursor?.ts ?? syncState.sinceTs),
              sinceRowid: Number(data.cursor?.rowid ?? syncState.sinceRowid),
              mutTs: Number(data.mut?.ts ?? syncState.mutTs),
              mutRowid: Number(data.mut?.rowid ?? syncState.mutRowid),
              remTs: Number(data.removed_cursor?.ts ?? syncState.remTs),
              remId: String(data.removed_cursor?.id ?? syncState.remId),
            };
          }
          const json = JSON.stringify(merged);
          if (json !== msgsJsonRef.current) {
            msgsJsonRef.current = json;
            setMessages(merged);
            cacheSet(`msgs_${convId}`, merged);
          }
        } else {
          const fresh = data.messages || [];
          const json = JSON.stringify(fresh);
          if (json !== msgsJsonRef.current) {
            msgsJsonRef.current = json;
            setMessages(fresh);
            // A notification may request an older message-centered window. Keep
            // it in this live pane without replacing the ordinary latest-window
            // cache a normal chat open should restore.
            if (!opts?.around) cacheSet(`msgs_${convId}`, fresh);
          }
          // Re-base the sync watermarks on every plain full load. An around
          // window is a slice, not the head — it clears the ref instead, so
          // the next plain poll full-loads once and re-bases.
          if (opts?.around) {
            msgsSyncRef.current = null;
          } else if (data.cursor && data.mut) {
            msgsSyncRef.current = {
              convId,
              sinceTs: Number(data.cursor.ts || 0),
              sinceRowid: Number(data.cursor.rowid || 0),
              mutTs: Number(data.mut.ts || 0),
              mutRowid: Number(data.mut.rowid || 0),
              remTs: Number(data.removed_cursor?.ts || 0),
              remId: String(data.removed_cursor?.id || ""),
            };
          }
        }
        setMsgsFailure(null);
        // The poll carries the group's live headcount; between polls the header
        // keeps the last number it was told, and a conversation switch clears it
        // so a stale count can never label the next group.
        if (typeof data.others_online === "number") setMembersOnline(data.others_online);
        if (Array.isArray(data.typing)) {
          const tj = JSON.stringify(data.typing);
          if (tj !== typingJsonRef.current) {
            typingJsonRef.current = tj;
            setPeerTyping(data.typing);
          }
        }
      } else {
        const failure = httpFailure(res.status);
        if (failure) setMsgsFailure(failure);
        // An indicator nobody is refreshing is a claim nobody is making.
        setPeerTyping([]);
      }
    } catch (err) {
      // Superseded by a newer chat, or unmounted — the newer load owns the pane.
      if (isAbort(err)) return;
      if (reqId !== msgsReqIdRef.current) return;
      setMsgsFailure(failureOf(err));
      setPeerTyping([]);
    } finally {
      if (reqId === msgsReqIdRef.current) {
        msgsInFlightRef.current = null;
        setMsgsLoading(false);
        setChatNotificationTarget((current) => {
          if (!current || current.conversationId !== convId || current.loadComplete) return current;
          if (opts?.notificationRequestId != null && current.requestId !== opts.notificationRequestId) return current;
          return { ...current, loadComplete: true };
        });
      }
    }
  }, []);

  const loadProfile = useCallback(
    async (username: string, postsTab: "posts" | "reposts" | "bookmarks" = "posts") => {
    const reqId = ++profileReqIdRef.current;
    setProfileLoading(true);
    setProfileFailure(null);
    setProfileMissing(false);
    setProfilePostsFailure(null);
    // Moving to a different person invalidates everything on screen. Keeping the
    // previous profile would be worse than a skeleton: a 404 for the new target
    // leaves the old data in place, and the phase would then call that "ready" and
    // render somebody else's profile under the new name.
    if (profileLoadedForRef.current !== username) {
      profileLoadedForRef.current = null;
      setProfileLoadedFor(null);
      setProfileData(null);
      setProfilePosts([]);
    }
    try {
      // allSettled, not all: the header and the posts are two requests, and one
      // timing out should not take the other's content down with it.
      const [profile, posts] = await Promise.allSettled([
        fetchWithTimeout(`/api/users/${encodeURIComponent(username)}`),
        fetchWithTimeout(
          `/api/feed?username=${encodeURIComponent(username)}${postsTab !== "posts" ? `&tab=${postsTab}` : ""}`
        ),
      ]);

      if (reqId !== profileReqIdRef.current) return;
      if (profile.status === "fulfilled") {
        const res = profile.value;
        if (res.status === 404) {
          // An answer, not a failure: there is no such person. Saying "check your
          // connection" here would send the reader chasing a network that works.
          setProfileMissing(true);
        } else if (res.ok) {
          // A connection dropped mid-body hands back an empty response: parsing
          // it must become a retryable failure, not an unhandled rejection on
          // every profile open and notification deep-link tap.
          const pData = (await res.json().catch(() => null)) as { profile?: typeof profileData } | null;
          if (!pData) setProfileFailure("server");
          else setProfileData(pData.profile ?? null);
        } else {
          const failure = httpFailure(res.status);
          if (failure) setProfileFailure(failure);
        }
      } else if (!isAbort(profile.reason)) {
        setProfileFailure(failureOf(profile.reason));
      }

      if (posts.status === "fulfilled") {
        if (posts.value.ok) {
          const fData = (await posts.value.json().catch(() => null)) as { posts?: Post[] } | null;
          if (!fData) setProfilePostsFailure("server");
          else setProfilePosts(fData.posts || []);
        } else {
          const failure = httpFailure(posts.value.status);
          if (failure) setProfilePostsFailure(failure);
        }
      } else if (!isAbort(posts.reason)) {
        setProfilePostsFailure(failureOf(posts.reason));
      }
    } catch (err) {
      // Anything surprise (a truncated body, a state update on a dead ref)
      // becomes the retryable failure strip. Without this catch the rejection
      // escaped every `void loadProfile(...)` call site as an unhandled one.
      if (!isAbort(err) && reqId === profileReqIdRef.current) setProfileFailure(failureOf(err));
    } finally {
      if (reqId === profileReqIdRef.current) {
        setProfileLoading(false);
        // The load for this username has finished, whatever it found. Only now may
        // the view say "ready" or "missing" about it. Deliberately username-only
        // (no tab suffix): `targetPhase` compares this against `profileUsername`,
        // and a composite would leave every profile stuck in its loading phase.
        // A Posts↔Reposts switch clears `profilePosts` in the tab handler itself.
        profileLoadedForRef.current = username;
        setProfileLoadedFor(username);
      }
    }
  }, []);

  /**
   * Everything this person has uploaded, from the media ledger.
   *
   * Its own endpoint rather than a feed tab: `/api/feed` answers "which posts",
   * and an orphaned photo from a deleted post, a chat attachment and a replaced
   * profile picture are all uploads but none of them are posts. The route
   * decides what THIS viewer may see — your own profile lists everything and
   * flags the private and unattached items; anybody else gets only what is
   * publicly on the platform right now — so the grid cannot leak by
   * construction, whatever the client asks for.
   */
  const loadProfileMedia = useCallback(
    async (
      username: string,
      opts: { cursor?: string | null; filter?: "" | MediaKind; visibility?: "" | "private"; append?: boolean } = {}
    ) => {
      const reqId = ++profileMediaReqRef.current;
      const append = Boolean(opts.append && opts.cursor);
      if (append) setProfileMediaLoadingMore(true);
      else {
        setProfileMediaLoading(true);
        setProfileMediaFailure(null);
      }
      if (!append && profileMediaForRef.current !== username) {
        profileMediaForRef.current = null;
        setProfileMedia([]);
        setProfileMediaTotals({ items: 0, bytes: 0, by_kind: [] });
        setProfileMediaCursor(null);
      }
      const qs = new URLSearchParams();
      if (opts.filter) qs.set("kind", opts.filter);
      if (opts.visibility) qs.set("visibility", opts.visibility);
      if (append && opts.cursor) qs.set("cursor", opts.cursor);
      try {
        const res = await fetchWithTimeout(
          `/api/users/${encodeURIComponent(username)}/media${qs.toString() ? `?${qs.toString()}` : ""}`
        );
        if (reqId !== profileMediaReqRef.current) return;
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as {
            items?: MediaItem[];
            totals?: MediaTotals;
            scope?: "self" | "public";
            restricted?: null | "private" | "blocked" | "suspended";
            next_cursor?: string | null;
          } | null;
          if (!data) {
            setProfileMediaFailure("server");
          } else {
            const page = data.items || [];
            setProfileMedia((prev) => (append ? [...prev, ...page] : page));
            setProfileMediaTotals(data.totals || { items: 0, bytes: 0, by_kind: [] });
            setProfileMediaScope(data.scope === "self" ? "self" : "public");
            setProfileMediaRestricted(data.restricted || null);
            setProfileMediaCursor(data.next_cursor || null);
            profileMediaForRef.current = username;
          }
        } else if (res.status === 404) {
          // No such person — an answer, not a connection failure. The profile
          // view is already saying "we couldn't find that profile".
          setProfileMedia([]);
          setProfileMediaTotals({ items: 0, bytes: 0, by_kind: [] });
          setProfileMediaRestricted(null);
          setProfileMediaCursor(null);
        } else {
          const failure = httpFailure(res.status);
          if (failure) setProfileMediaFailure(failure);
        }
      } catch (err) {
        if (!isAbort(err) && reqId === profileMediaReqRef.current) setProfileMediaFailure(failureOf(err));
      } finally {
        if (reqId === profileMediaReqRef.current) {
          setProfileMediaLoading(false);
          setProfileMediaLoadingMore(false);
        }
      }
    },
    []
  );

  const [userCategoryOpen, setUserCategoryOpen] = useState<string | null>(null);

  // Elsku Ads admin state
  interface AdminAdCampaign {
    id: string;
    advertiser_name: string;
    format: string;
    payment_mode: string;
    status: string;
    headline: string;
    /** GET /api/admin/ads selects c.*, so the creative columns are always present. */
    creative_type: string;
    creative_url: string;
    budget_cents: number;
    spent_cents: number;
    cpv_cents: number;
    creator_share_pct: number;
    impressions: number;
    clicks: number;
    creator_payouts_cents: number;
    cta_url: string;
    created_at: number;
    owner_username?: string | null;
    rejection_reason?: string;
    refunded_cents?: number;
    /** Measured length of the creative in ms; absent or 0 when not measured. */
    creative_duration_ms?: number;
  }
  const [adminAds, setAdminAds] = useState<AdminAdCampaign[]>([]);
  const [adminAdsLoading, setAdminAdsLoading] = useState(false);
  const [adminAdsFailure, setAdminAdsFailure] = useState<NetFailure | null>(null);
  const [adminKybFailure, setAdminKybFailure] = useState<NetFailure | null>(null);
  const [adForm, setAdForm] = useState({
    advertiser_name: "",
    payment_mode: "free",
    format: "video_preroll",
    creative_type: "video",
    creative_url: "",
    headline: "",
    cta_url: "",
    cta_text: "Visit",
    budget_usd: "50",
    cpv_usd: "0.02",
    creator_share_pct: "50",
    brand_logo_url: "",
    question: "",
    options: "Yes,No",
    target_gender: "",
    target_age_min: "",
    target_age_max: "",
    content: "",
    target_interests: "",
    target_segment: "",
    starts_at: "",
    ends_at: "",
    active_hours: "",
  });
  const [adSaving, setAdSaving] = useState(false);

  // Staff-only re-read of a reported message/group. Audited server-side.
  type ReportContent = {
    report_id: string;
    error?: string;
    kind?: "message" | "conversation";
    message?: {
      sender_username: string;
      content: string;
      media_url: string | null;
      is_deleted?: boolean;
    };
    context?: { title?: string; is_group?: boolean };
    conversation?: {
      title?: string;
      description?: string;
      creator_username?: string | null;
      is_group?: boolean;
      member_count?: number;
    };
  };
  const [reportContent, setReportContent] = useState<ReportContent | null>(null);

  // Server errors captured by src/instrumentation.ts, surfaced here so a broken
  // endpoint is visible before a user reports it.
  type ErrorEvent = {
    id: string;
    source: string;
    message: string;
    detail: string;
    path: string;
    method: string;
    hits: number;
    status: string;
    fingerprint: string;
    last_seen_at: number;
    created_at: number;
  };
  type ErrorGroup = { fingerprint: string; group: string; occurrences: number; last_seen: number };
  const [trackedErrors, setTrackedErrors] = useState<ErrorEvent[]>([]);
  const [errorGroups, setErrorGroups] = useState<ErrorGroup[]>([]);
  const [errorOpenCount, setErrorOpenCount] = useState(0);
  const [errorFilter, setErrorFilter] = useState<"open" | "resolved" | "all">("open");

  // The money that needs a human: stuck payouts, payments held for review, and
  // charges a refund may have touched. Sourced from /api/admin/money.
  type AdminMoney = {
    generated_at: number;
    withdrawals: {
      pending: Array<{
        id: string;
        tx_ref: string;
        username: string | null;
        amount_cents: number;
        created_at: number;
        age_minutes: number;
        last_attempt_at: number | null;
        last_note: string | null;
        never_seen_by_provider: boolean;
      }>;
      recently_closed: Array<{
        id: string;
        tx_ref: string;
        username: string | null;
        amount_cents: number;
        status: string;
        created_at: number;
        reason: string | null;
      }>;
    };
    payments: {
      held_for_review: Array<{
        id: string;
        tx_ref: string;
        username: string | null;
        type: string;
        expected_cents: number;
        expected_currency: string;
        paid_amount: number | null;
        charged_amount: number | null;
        paid_currency: string | null;
        reason: string;
        created_at: number;
        age_minutes: number;
        flw_tx_id: string | null;
      }>;
    };
    ad_campaigns: {
      unfunded: Array<{
        id: string;
        advertiser: string;
        username: string | null;
        budget_cents: number;
        spent_cents: number;
        refunded_cents: number;
        ended_at: number;
      }>;
    };
    reversals: {
      rows: Array<{
        id: string;
        tx_ref: string;
        username: string | null;
        type: string;
        amount_cents: number;
        refund_cents: number;
        state: string;
        created_at: number;
        note: string | null;
        flw_tx_id: string | null;
      }>;
      unknown_refundability: Array<{
        id: string;
        tx_ref: string;
        username: string | null;
        type: string;
        amount_cents: number;
        refund_cents: number;
        state: string;
        note: string | null;
      }>;
      unknown_refundability_count: number;
    };
    totals: { pending_withdrawal_cents: number; held_for_review_cents: number; reversed_cents: number };
  };
  const [adminMoney, setAdminMoney] = useState<AdminMoney | null>(null);
  const [moneyBusy, setMoneyBusy] = useState<string | null>(null);

  // Signup → first post → first follow → first message → first purchase, for the
  // last 30 days of accounts. Sourced from /api/admin/funnel.
  type FunnelStep = { step: string; label: string; count: number; pct_of_signups: number; pct_of_previous: number };
  const [funnel, setFunnel] = useState<{
    cohort_days: number;
    signups: number;
    funnel: FunnelStep[];
    tracking_since: number;
    partial_cohort: boolean;
  } | null>(null);
  const loadFunnel = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/funnel?cohort_days=30", { cache: "no-store" });
      if (res.ok) setFunnel(await res.json());
    } catch {
      // a stats panel must never break the console
    }
  }, []);

  const loadMoney = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/money", { cache: "no-store" });
      if (res.ok) setAdminMoney((await res.json()) as AdminMoney);
    } catch {
      // A money panel that crashes the console is worse than one that says nothing.
    }
  }, []);

  /**
   * "Ask Flutterwave again" for one row.
   *
   * The endpoint returns the outcome in words, including the honest one ("still
   * pending, nothing was paid twice"), so the toast shows the server's sentence
   * rather than a claim this component invents.
   */
  const settleMoneyRow = useCallback(
    async (id: string) => {
      setMoneyBusy(id);
      try {
        const res = await fetch("/api/admin/payments/settle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id }),
        });
        const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
        showToast(data.message || data.error || "No answer from the settlement check.");
        await loadMoney();
      } catch {
        showToast("Network error — nothing was settled");
      } finally {
        setMoneyBusy(null);
      }
    },
    [loadMoney, showToast]
  );

  const loadErrors = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/errors?limit=25&status=${errorFilter}`, { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as {
          errors?: ErrorEvent[];
          grouped?: ErrorGroup[];
          open_count?: number;
        };
        setTrackedErrors(d.errors || []);
        setErrorGroups(d.grouped || []);
        setErrorOpenCount(Number(d.open_count || 0));
      }
    } catch {
      // the error console must never break the page it lives on
    }
  }, [errorFilter]);

  /** Resolve (or reopen) one error group, or every open one. */
  const setErrorStatus = useCallback(
    async (ids: string[] | "all", status: "resolved" | "open") => {
      try {
        const res = await fetch("/api/admin/errors", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(ids === "all" ? { all: true, status } : { ids, status }),
        });
        if (!res.ok) {
          showToast("Could not update the error log");
          return;
        }
        await loadErrors();
      } catch {
        showToast("Network error — nothing changed");
      }
    },
    [loadErrors, showToast]
  );

  const clearErrors = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/errors", { method: "DELETE" });
      if (res.ok) {
        setTrackedErrors([]);
        showToast("Error log cleared");
      } else {
        showToast("Could not clear the error log");
      }
    } catch {
      showToast("Network error — nothing cleared");
    }
  }, [showToast]);

  const openReportContent = useCallback(async (reportId: string) => {
    setReportContent((prev) => (prev && prev.report_id === reportId && !prev.error ? null : { report_id: reportId }));
    try {
      const res = await fetch(`/api/admin/reports/${encodeURIComponent(reportId)}/content`, { cache: "no-store" });
      const d = (await res.json().catch(() => ({}))) as ReportContent;
      setReportContent({ ...d, report_id: reportId, ...(res.ok ? {} : { error: d.error || "Could not load the reported content." }) });
    } catch {
      setReportContent({ report_id: reportId, error: "Network error loading the reported content." });
    }
  }, []);

  const [adminChats, setAdminChats] = useState<
    Array<{
      id: string;
      is_group: number;
      title: string;
      updated_at: number;
      member_count: number;
      message_count: number;
      last_message: string | null;
      last_message_at: number | null;
      participants: string | null;
    }>
  >([]);
  const [adminChatQuery, setAdminChatQuery] = useState("");
  const [adminActiveChat, setAdminActiveChat] = useState<{
    conversation: { id: string; is_group: number; title: string; description: string };
    members: Array<{ id: string; username: string; display_name: string; avatar_url: string; is_admin: number }>;
    messages: Message[];
  } | null>(null);
  const [adminChatLoading, setAdminChatLoading] = useState(false);
  const [adminChatsLoading, setAdminChatsLoading] = useState(false);
  const [adminChatsFailure, setAdminChatsFailure] = useState<NetFailure | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);

  const loadAdminChats = useCallback(async () => {
    setAdminChatsLoading(true);
    try {
      const res = await fetchWithTimeout("/api/admin/chats", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setAdminChats(d.conversations || []);
        setAdminChatsFailure(null);
      } else {
        const failure = httpFailure(res.status);
        if (failure) setAdminChatsFailure(failure);
      }
    } catch (err) {
      // Was `catch { /* ignore */ }`: a moderation queue that failed to load
      // looked exactly like a queue with nothing in it.
      if (!isAbort(err)) setAdminChatsFailure(failureOf(err));
    } finally {
      setAdminChatsLoading(false);
    }
  }, []);

  const openAdminChat = useCallback(async (chatId: string) => {
    setAdminChatLoading(true);
    try {
      const res = await fetch(`/api/admin/chats/${encodeURIComponent(chatId)}`, { cache: "no-store" });
      if (res.ok) {
        setAdminActiveChat(await res.json());
      } else {
        showToast("Failed to load chat");
      }
    } catch {
      showToast("Check your connection and try again");
    } finally {
      setAdminChatLoading(false);
    }
  }, []);

  const loadAdmin = useCallback(async () => {
    setAdminError(null);
    void loadErrors();
    void loadFunnel();
    void loadMoney();
    void loadAdminChats();
    try {
      const res = await fetchWithTimeout("/api/admin", { cache: "no-store" });
      if (res.ok) {
        setAdminData(await res.json());
      } else {
        const d = await res.json().catch(() => ({}));
        setAdminError(d.error || `Failed to load Admin Console (${res.status})`);
      }
    } catch (err) {
      // The console body renders only once adminData exists, so a request that
      // hangs leaves the spinner up indefinitely. Timing out turns it into the
      // error-and-retry state that is already there.
      setAdminError(isAbort(err) ? "Network error while loading Admin Console" : failureMessage(failureOf(err)));
    }
    // Each sub-list is fetched and failed independently. These two were bare
    // `await fetch(...)` calls outside any try/catch, so one dropped connection
    // rejected the whole loader — leaving the console showing "No campaigns yet"
    // and never even attempting the queue below it.
    setAdminAdsLoading(true);
    try {
      const adsRes = await fetchWithTimeout("/api/admin/ads");
      if (adsRes.ok) {
        const adsJson = (await adsRes.json()) as { campaigns: AdminAdCampaign[] };
        setAdminAds(adsJson.campaigns || []);
        setAdminAdsFailure(null);
      } else {
        const failure = httpFailure(adsRes.status);
        if (failure) setAdminAdsFailure(failure);
      }
    } catch (err) {
      if (!isAbort(err)) setAdminAdsFailure(failureOf(err));
    } finally {
      setAdminAdsLoading(false);
    }

    try {
      const kybRes = await fetchWithTimeout("/api/admin/kyb");
      if (kybRes.ok) {
        const kybJson = (await kybRes.json()) as { pending: typeof adminKyb };
        setAdminKyb(kybJson.pending || []);
        setAdminKybFailure(null);
      } else {
        const failure = httpFailure(kybRes.status);
        if (failure) setAdminKybFailure(failure);
      }
    } catch (err) {
      if (!isAbort(err)) setAdminKybFailure(failureOf(err));
    }
  }, [loadErrors, loadFunnel, loadMoney, loadAdminChats]);

  const submitAdForm = useCallback(async (): Promise<void> => {
    setAdSaving(true);
    try {
      const f = adForm;
      const payload: Record<string, unknown> = {
        starts_at: f.starts_at ? Date.parse(f.starts_at) : 0,
        ends_at: f.ends_at ? Date.parse(f.ends_at) : 0,
        active_hours: f.active_hours,
        target_gender: f.target_gender,
        target_age_min: Number(f.target_age_min) || 0,
        target_age_max: Number(f.target_age_max) || 0,
        target_interests: f.target_interests,
        target_segment: f.target_segment,
        advertiser_name: f.advertiser_name,
        payment_mode: f.payment_mode,
        format: f.format,
        creative_type: f.creative_type,
        creative_url: f.creative_url,
        headline: f.headline,
        cta_url: f.cta_url,
        cta_text: f.cta_text,
        budget_cents: Math.round((parseFloat(f.budget_usd) || 0) * 100),
        cpv_cents: Math.max(1, Math.round((parseFloat(f.cpv_usd) || 0) * 100)),
        creator_share_pct: Number(f.creator_share_pct || 0),
        brand_logo_url: f.brand_logo_url,
      };
      if (f.format === "sponsored_poll") {
        payload.question = f.question;
        payload.options = f.options.split(",").map((o) => o.trim()).filter(Boolean);
        payload.content = f.content;
      }
      const res = await fetch("/api/admin/ads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        showToast(d.error || "Could not create campaign");
        return;
      }
      showToast("Campaign created");
      setAdForm((cur) => ({
        ...cur,
        advertiser_name: "",
        creative_url: "",
        headline: "",
        cta_url: "",
        question: "",
        content: "",
      }));
      void loadAdmin();
    } catch {
      showToast("Check your connection and try again");
    } finally {
      setAdSaving(false);
    }
  }, [adForm, loadAdmin]);

  const flipAdStatus = useCallback(async (id: string, status: string, reason?: string) => {
    try {
      const res = await fetch(`/api/admin/ads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reason !== undefined ? { status, reason } : { status }),
      });
      if (!res.ok) {
        showToast("Could not update campaign");
        return;
      }
      showToast(
        status === "active" ? "Campaign approved — now live"
        : status === "rejected" ? "Campaign rejected — unspent budget refunded"
        : status === "paused" ? "Campaign paused"
        : "Campaign ended"
      );
      void loadAdmin();
    } catch {
      showToast("Check your connection and try again");
    }
  }, [loadAdmin]);

  const loadWallet = useCallback(async () => {
    const cachedBal = cacheGet<number>("wallet_bal", 0);
    if (cachedBal > 0) setWalletBalance(cachedBal);
    try {
      const res = await fetch("/api/wallet", { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        const bal = Number(d.balance_cents || 0);
        setWalletBalance(bal);
        cacheSet("wallet_bal", bal);
        setWalletTxs(Array.isArray(d.transactions) ? d.transactions : []);
        setWalletStats(d.stats || null);
        const sb: SavedBank | null = d.saved_bank || null;
        setSavedBank(sb);
        if (sb) {
          setResolvedBankName(sb.account_name);
          setWithdrawBank((prev) => (prev && prev !== "058|GTBank" ? prev : `${sb.bank_code}|${sb.bank_name}`));
          setWithdrawAcctNum((prev) => prev || sb.account_number);
          setWithdrawAcctName((prev) => prev || sb.account_name);
        }
      }
    } catch {
      // Offline: keep cached balance
    }
  }, []);

  // ---- Rewarded ads (watch-to-earn) ----
  const loadRewards = useCallback(async () => {
    try {
      const res = await fetch("/api/ads/rewards", { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as {
          remaining_today: number;
          earned_today_cents: number;
          earned_total_cents: number;
          cap_per_day: number;
          available: boolean;
        };
        setRewardInfo(d);
      }
    } catch {
      // Offline: hide the earn card counts
    }
  }, []);

  useEffect(() => {
    if (view === "settings" && settingsPage === "wallet") void loadRewards();
  }, [view, settingsPage, loadRewards]);

  // ---- User self-serve ads ----
  const loadMyAds = useCallback(async () => {
    setMyAdsLoading(true);
    try {
      const res = await fetchWithTimeout("/api/ads/mine", { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as {
          campaigns: typeof myAds;
          wallet_balance_cents: number;
          kyb_status?: string;
          lifetime_spend_cents?: number;
          kyb_threshold_cents?: number;
        };
        setMyAds(d.campaigns || []);
        setMyAdsBalance(Number(d.wallet_balance_cents || 0));
        setMyAdsKyb({
          status: String(d.kyb_status || ""),
          lifetime: Number(d.lifetime_spend_cents || 0),
          threshold: Number(d.kyb_threshold_cents || 200000),
        });
        setMyAdsFailure(null);
      } else {
        const failure = httpFailure(res.status);
        if (failure) setMyAdsFailure(failure);
      }
    } catch (err) {
      // No catch here before: the rejection escaped to the caller and the panel
      // settled on "No campaigns yet." for an advertiser who has campaigns.
      if (!isAbort(err)) setMyAdsFailure(failureOf(err));
    } finally {
      setMyAdsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openCreateAd = useCallback(() => {
    if (!me) {
      setAuthModal("login");
      return;
    }
    setMyAdForm((f) => ({ ...f, advertiser_name: f.advertiser_name || me.display_name || me.username }));
    setMyAdInsufficient(null);
    setCreateAdOpen(true);
    void loadMyAds();
  }, [me, loadMyAds]);

  const uploadAdCreative = useCallback(
    async (file: File, kind: "image" | "video" | "audio") => {
      // Length is checked here for speed and again on the server for truth. The
      // cap only exists for media that has a length, so images go straight up.
      const maxSeconds = maxAdSecondsFor(kind);
      if (maxSeconds !== null) {
        const ms = await readLocalDurationMs(file);
        if (ms !== null && Math.ceil(ms / 1000) > maxSeconds) {
          showToast(
            `${kind === "video" ? "Video" : "Audio"} ads run ${maxSeconds} seconds at most — this one is ${fmtVoiceTime(ms / 1000)}. Trim it and upload again.`
          );
          return;
        }
      }
      setMyAdUploading(true);
      try {
        const fd = new FormData();
        fd.append("file", file);
        // Its own surface, not "post"/"voice": the server applies the ad
        // duration cap to this purpose, and admins can switch ad uploads off
        // without touching ordinary posts or voice notes.
        fd.append("purpose", "ad");
        const res = await fetch("/api/media/upload", { method: "POST", body: fd });
        const d = (await res.json().catch(() => ({}))) as { asset?: { url?: string; mimeType?: string }; error?: string };
        if (!res.ok || !d.asset?.url) {
          showToast(d.error || "Upload failed");
          return;
        }
        setMyAdForm((f) => ({ ...f, creative_url: d.asset!.url!, creative_type: kind }));
        showToast("Creative uploaded");
      } catch {
        showToast("Upload failed — check your connection");
      } finally {
        setMyAdUploading(false);
      }
    },
    []
  );

  const submitMyAd = useCallback(async () => {
    setMyAdSaving(true);
    setMyAdInsufficient(null);
    try {
      const f = myAdForm;
      const payload: Record<string, unknown> = {
        advertiser_name: f.advertiser_name,
        format: f.format,
        creative_type: f.creative_type,
        creative_url: f.creative_url,
        headline: f.headline,
        cta_url: f.cta_url,
        cta_text: f.cta_text,
        budget_cents: Math.round((parseFloat(f.budget_usd) || 0) * 100),
        cpv_cents: Math.max(1, Math.round((parseFloat(f.cpv_usd) || 0) * 100)),
        creator_share_pct: Number(f.creator_share_pct || 0),
        brand_logo_url: f.brand_logo_url,
        target_gender: f.target_gender,
        target_age_min: Number(f.target_age_min) || 0,
        target_age_max: Number(f.target_age_max) || 0,
        target_interests: f.target_interests,
        target_segment: f.target_segment,
        starts_at: f.starts_at ? Date.parse(f.starts_at) : 0,
        ends_at: f.ends_at ? Date.parse(f.ends_at) : 0,
        active_hours: f.active_hours,
      };
      if (f.format === "sponsored_poll") {
        payload.question = f.question;
        payload.options = f.options.split(",").map((o) => o.trim()).filter(Boolean);
        payload.content = f.content;
      }
      const res = await fetch("/api/ads/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = (await res.json().catch(() => ({}))) as {
        error?: string;
        wallet_balance_cents?: number;
        needed_cents?: number;
      };
      if (res.status === 402) {
        setMyAdInsufficient({ needed: Number(d.needed_cents || 0), balance: Number(d.wallet_balance_cents || 0) });
        return;
      }
      if (!res.ok) {
        showToast(d.error || "Could not create your ad");
        return;
      }
      showToast("Ad submitted — it goes live once an admin approves it");
      setMyAdForm((cur) => ({
        ...cur,
        advertiser_name: cur.advertiser_name,
        creative_url: "",
        headline: "",
        cta_url: "",
        question: "",
        content: "",
      }));
      void loadMyAds();
      void loadWallet();
    } catch {
      showToast("Check your connection and try again");
    } finally {
      setMyAdSaving(false);
    }
  }, [myAdForm, loadMyAds, loadWallet]);

  const endMyAd = useCallback(
    async (id: string) => {
      const ok = await confirm({
        title: "End this campaign?",
        body: "It stops serving immediately and the unspent budget goes back to your wallet.",
        confirmLabel: "End campaign",
        cancelLabel: "Keep running",
        tone: "warn",
      });
      if (!ok) return;
      const res = await fetch(`/api/ads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "end" }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string; refunded_cents?: number };
      if (!res.ok) {
        showToast(d.error || "Could not end the campaign");
        return;
      }
      showToast(d.refunded_cents ? `Ended — ${fmtUsd(Number(d.refunded_cents))} refunded to your wallet` : "Campaign ended");
      void loadMyAds();
      void loadWallet();
    },
    [loadMyAds, loadWallet]
  );

  const addAdVariant = useCallback(
    async (campaignId: string) => {
      const draft = variantDrafts[campaignId] || { url: "", headline: "", cta: "" };
      if (!draft.url.trim()) {
        showToast("A creative URL is required");
        return;
      }
      setVariantBusy(true);
      try {
        const res = await fetch("/api/ads/creatives", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            campaign_id: campaignId,
            creative_url: draft.url,
            headline: draft.headline,
            cta_text: draft.cta,
          }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          showToast(d.error || "Could not add the variant");
          return;
        }
        setVariantDrafts((all) => ({ ...all, [campaignId]: { url: "", headline: "", cta: "" } }));
        setVariantsOpen((all) => ({ ...all, [campaignId]: true }));
        showToast("Variant added — traffic is being split across your creatives");
        void loadMyAds();
      } catch {
        showToast("Check your connection and try again");
      } finally {
        setVariantBusy(false);
      }
    },
    [variantDrafts, loadMyAds]
  );

  const variantAction = useCallback(
    async (id: string, action: string) => {
      const res = await fetch("/api/ads/creatives", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        showToast(d.error || "Could not update the variant");
        return;
      }
      showToast(action === "promote" ? "That creative now takes all the traffic" : action === "retire" ? "Variant retired" : action === "reset" ? "Test reopened — traffic split evenly again" : "Variant restored");
      void loadMyAds();
    },
    [loadMyAds]
  );


  const flipSetting = useCallback(
    async (key: UploadCategoryKey, next: boolean) => {
      const label = UPLOAD_CATEGORY_LABELS[key] || key;
      setAdminData((cur) => (cur ? { ...cur, settings: { ...cur.settings, [key]: next } } : cur));
      try {
        const res = await fetch("/api/admin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "toggle_upload_category", key, enabled: next }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          setAdminData((cur) => (cur ? { ...cur, settings: { ...cur.settings, [key]: !next } } : cur));
          showToast(d.error || `Could not update ${label}`);
          return;
        }
        showToast(`${label} ${next ? "enabled" : "disabled"} platform-wide`);
        void loadAdmin();
      } catch {
        setAdminData((cur) => (cur ? { ...cur, settings: { ...cur.settings, [key]: !next } } : cur));
        showToast("Network error — setting not changed");
      }
    },
    [loadAdmin]
  );

  const flipUserSetting = useCallback(
    async (userId: string, key: UploadCategoryKey, next: boolean) => {
      const label = UPLOAD_CATEGORY_LABELS[key] || key;
      const patch = (v: boolean | number) =>
        (cur: typeof adminData) =>
          cur
            ? {
                ...cur,
                users: cur.users.map((x) => (String(x.id) === userId ? { ...x, [key]: v } : x)),
              }
            : cur;
      setAdminData(patch(next ? 1 : 0));
      try {
        const res = await fetch("/api/admin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "toggle_user_upload_category", user_id: userId, key, enabled: next }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          setAdminData(patch(next ? 0 : 1));
          showToast(d.error || `Could not update ${label}`);
          return;
        }
        showToast(`${label} ${next ? "enabled" : "disabled"} for user`);
        void loadAdmin();
      } catch {
        setAdminData(patch(next ? 0 : 1));
        showToast("Network error — setting not changed");
      }
    },
    [loadAdmin]
  );

  useEffect(() => {
    void loadMe();
    void loadStories();
    // Search is NOT loaded here: at mount `me` is always null and loadSearch
    // refuses to fire without it, so a call here was a permanent no-op that
    // made the code look loaded while the screen sat at Posts (0). The real
    // loader is the per-entry effect beside loadSearch below.
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const pStatus = sp.get("payment");
      const authErr = sp.get("auth_error");
      if (authErr) {
        showToast(`Sign-in error: ${authErr.replace(/_/g, " ")}`);
        window.history.replaceState({}, "", "/");
      }
      // Every value the callback and the settlement path can produce. Anything
      // unhandled here is a customer left staring at a URL with no explanation —
      // which is what happened to `processing`, `failed` and `review` before.
      const paymentMessages: Record<string, string> = {
        success: "Payment successful! Thank you for supporting Elsku.",
        cancelled: "Payment cancelled — nothing was charged.",
        processing:
          "Your payment is still being confirmed. Nothing else to do — we'll credit your wallet and tell you as soon as it clears.",
        failed: "That payment didn't go through, so nothing was charged.",
        review:
          "We received a payment that doesn't match the amount requested. Nothing has been added yet — support is looking at it and will be in touch.",
        error: "Something went wrong confirming the payment. Nothing has been charged; if anything was taken, it will be settled automatically.",
        not_found: "We couldn't find that payment. If money left your account, it will be settled automatically.",
      };
      if (pStatus && paymentMessages[pStatus]) {
        showToast(paymentMessages[pStatus]);
        void loadWallet();
        window.history.replaceState({}, "", "/");
      }
      setIsOffline(!navigator.onLine);
      // One honest reporter for every queue drain: celebration for what went
      // out, a sentence for what died, and — the case the old outbox ate in
      // silence — a queue blocked behind an expired session, which no retry
      // timer can ever fix.
      const reportOutbox = (r: { sent: number; failed: number; authBlocked: boolean; storageError?: boolean }) => {
        if (r.storageError) {
          showToast("Phone storage is full — your queued messages couldn't be saved back. Free some space.");
        }
        if (r.sent > 0) {
          showToast(`Sent ${r.sent} queued message${r.sent > 1 ? "s" : ""}.`);
          void loadConversations({ force: true });
        }
        if (r.authBlocked) {
          showToast("Your queued messages are waiting: sign in again to send them.");
        } else if (r.failed > 0) {
          showToast(
            `${r.failed} queued message${r.failed > 1 ? "s" : ""} couldn't be sent — open the chat to retry or delete them.`
          );
        }
      };
      // All three queues drain through the same events, and all are scoped to the
      // signed-in member: on a shared phone, a draft queued by one person must
      // never publish through another person's session.
      const meId = () => meRef.current?.id || "";
      const reportPosts = (r: { published: number; failed: number; authBlocked: boolean; storageError?: boolean }) => {
        if (r.storageError) {
          showToast("Phone storage is full — your queued posts couldn't be saved back. Free some space.");
        }
        if (r.published > 0) {
          showToast(`Published ${r.published} queued post${r.published > 1 ? "s" : ""}.`);
          void loadFeed();
        }
        if (r.authBlocked) showToast("Your queued posts are waiting: sign in again to publish them.");
        else if (r.failed > 0)
          showToast(
            `${r.failed} queued post${r.failed > 1 ? "s" : ""} couldn't publish — open the composer to retry or delete ${
              r.failed > 1 ? "them" : "it"
            }. The photos are still on this phone.`
          );
      };
      const reportComments = (r: { sent: number; failed: number; authBlocked: boolean; storageError?: boolean }) => {
        if (r.storageError) {
          showToast("Phone storage is full — your queued comments couldn't be saved back. Free some space.");
        }
        if (r.sent > 0) {
          showToast(`Posted ${r.sent} queued comment${r.sent > 1 ? "s" : ""}.`);
        }
        if (r.authBlocked) showToast("Your queued comments are waiting: sign in again to post them.");
        else if (r.failed > 0)
          showToast(
            `${r.failed} queued comment${r.failed > 1 ? "s" : ""} couldn't post — open the post to retry or delete ${
              r.failed > 1 ? "them" : "it"
            }. Your words are still on this phone.`
          );
      };
      const onOnline = async () => {
        setIsOffline(false);
        void flushOfflinePosts(meId()).then(reportPosts);
        void flushOfflineComments(meId()).then(reportComments);
        const r = await flushOfflineOutbox(meId());
        if (r.sent > 0) {
          showToast(`Back online! Sent ${r.sent} queued message${r.sent > 1 ? "s" : ""}.`);
          void loadConversations({ force: true });
        }
        if (r.authBlocked) showToast("Your queued messages are waiting: sign in again to send them.");
        else if (r.failed > 0)
          showToast(
            `${r.failed} queued message${r.failed > 1 ? "s" : ""} couldn't be sent — open the chat to retry or delete them.`
          );
      };
      const onOffline = () => setIsOffline(true);
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
      // No browser we ship to promises Background Sync, and a service worker
      // can be terminated at any moment — so foreground recovery IS the
      // mechanism: returning to the tab drains the queue, and a slow heartbeat
      // retries whatever is due while Elsku sits open on a desk.
      const onVisible = () => {
        if (document.visibilityState !== "visible") return;
        void flushOfflineOutbox(meId()).then(reportOutbox);
        void flushOfflinePosts(meId()).then(reportPosts);
        void flushOfflineComments(meId()).then(reportComments);
      };
      document.addEventListener("visibilitychange", onVisible);
      const drainTimer = window.setInterval(() => {
        if (document.visibilityState !== "visible") return;
        const dueMessages = getOfflineOutbox().some((i) => i.status === "pending" && i.nextAttemptAt <= Date.now());
        const duePosts = getOfflinePosts().some((i) => i.status === "pending" && i.nextAttemptAt <= Date.now());
        const dueComments = getOfflineComments().some((i) => i.status === "pending" && i.nextAttemptAt <= Date.now());
        if (dueMessages) void flushOfflineOutbox(meId()).then(reportOutbox);
        if (duePosts) void flushOfflinePosts(meId()).then(reportPosts);
        if (dueComments) void flushOfflineComments(meId()).then(reportComments);
      }, 30_000);
      void onVisible();
      if ("serviceWorker" in navigator) {
        // Always pick up new deployments: check for an updated SW on load and whenever Elsku is
        // brought back to the foreground, then swap to the new bundle once it activates.
        navigator.serviceWorker
          .register("/sw.js", { updateViaCache: "none" })
          .then((reg) => {
            const checkUpdate = () => {
              reg.update().catch(() => {});
            };
            checkUpdate();
            document.addEventListener("visibilitychange", () => {
              if (document.visibilityState === "visible") checkUpdate();
            });
          })
          .catch(() => {});
        navigator.serviceWorker.addEventListener("controllerchange", () => {
          const el = document.activeElement;
          const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
          if (typing) return; // never yank the page out from under the keyboard
          if (sessionStorage.getItem("elsku_sw_reloaded") === "1") return;
          sessionStorage.setItem("elsku_sw_reloaded", "1");
          window.location.reload();
        });
        sessionStorage.removeItem("elsku_sw_reloaded");
      }
      return () => {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
        document.removeEventListener("visibilitychange", onVisible);
        window.clearInterval(drainTimer);
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Signed-in state after a back/forward-cache restore.
  //
  // Chrome restores a page from the bfcache with **no document load**: no `load`, no
  // re-render, no `/api/auth/me` round trip. Sign out in another tab (or let the 14-day
  // session die) and come Back, and the restored page still believes it is signed in —
  // every request 401s while the header keeps showing your name.
  //
  // Re-validate on `pageshow` when the page came from the cache. Not on every
  // `pageshow`: a fresh load has already run `loadMe`.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      void loadMe();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [loadMe]);

  // Stale-tab self-heal.
  //
  // A deploy cannot reach a tab that was opened before it: the phone keeps the
  // old JS heap in memory (and Chrome restores it from the bfcache with NO
  // document load), so the user keeps clicking yesterday's code and reporting
  // yesterday's bugs — "still failing silently" an hour after the fix shipped.
  // The build id is baked into this bundle at compile time and served by the
  // live worker at /api/build; when they disagree, this tab IS the stale one
  // and reloads itself. Checked on boot, on every bfcache restore, and on
  // every return to the foreground — the three moments a stale tab wakes up.
  // A 30s sessionStorage throttle makes any unexpected redirect loop impossible
  // (a failed fetch — offline, flaky 4G — skips the check entirely).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mine = BUILD_ID;
    const check = async () => {
      try {
        // Cache-busted as well as no-store: an intermediary that caches
        // despite the header would answer "current" forever, and this
        // verdict is the only door out of a trapped copy.
        const res = await fetch(`/api/build?cb=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const d = (await res.json().catch(() => null)) as { id?: string } | null;
        const live = String(d?.id || "");
        if (!mine || !live || live === mine) return;
        const last = Number(sessionStorage.getItem("elsku-stale-reload") || 0);
        if (Date.now() - last < 30_000) return;
        sessionStorage.setItem("elsku-stale-reload", String(Date.now()));
        // Past the worker, not through it: a plain reload navigates through
        // the cache that is trapping this tab, and a failed navigation
        // fetch resurrects the old shell from it (2026-12-30). The verdict
        // just fetched proves the network is up — safe to step past.
        void forceFreshReload();
      } catch {
        // offline or request blocked — nothing to compare, stay on this build
      }
    };
    void check();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void check();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    // A tab left OPEN IN FRONT across a deploy fires neither pageshow nor
    // visibilitychange — the user is staring at it the whole time. Without a
    // periodic check such a tab stays stale until the user happens to leave
    // and come back; five minutes is the longest a foreground tab can be
    // behind the times.
    const timer = setInterval(() => void check(), 5 * 60 * 1000);
    // A check that failed on a dead radio is not a verdict. The moment the
    // connection returns is the moment one becomes available, so ask again then
    // instead of waiting for the next foreground event or five-minute tick.
    const onOnline = () => {
      void check();
    };
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  // Arriving anywhere refreshes the bar's unread count right away instead of
  // waiting for the next 30s poll: the Chat badge should drop the moment the
  // messages you just read are behind you, and appear the moment a new one
  // lands while you are watching the feed.
  useEffect(() => {
    if (me?.id) void loadConversations();
  }, [view, me?.id, loadConversations]);

  useEffect(() => {
    if ((view === "home" && homeTab !== "circles") || view === "circle-feed" || view === "shorts") {
      void loadFeed();
    } else if (view === "notifications") {
      void markAllNotificationsRead();
    } else if (view === "messages") {
      void loadConversations();
    } else if (view === "profile" && profileUsername) {
      // Media has its own endpoint. Asking /api/feed for tab=media would return
      // somebody's POSTS under a Media heading — the wrong list, honestly
      // labelled, which is worse than an empty one. The header is already
      // loaded by the posts pass: every profile navigation resets to Posts.
      if (profileTab === "media") void loadProfileMedia(profileUsername);
      else void loadProfile(profileUsername, profileTab);
    } else if (view === "admin") {
      void loadAdmin();
    }
  }, [view, homeTab, me?.id, loadFeed, markAllNotificationsRead, loadConversations, loadProfile, loadProfileMedia, profileUsername, profileTab, loadAdmin]);

  // A different person always starts on their Posts tab — walking into a
  // stranger's profile mid-Reposts would show the wrong list under their name.
  useEffect(() => {
    setProfileTab("posts");
    // A different person is a different collection. Clearing the grid, cursor
    // and chips is what stops the first frame of the new profile from showing
    // the previous person's uploads under a new name.
    setProfileMedia([]);
    setProfileMediaTotals({ items: 0, bytes: 0, by_kind: [] });
    setProfileMediaCursor(null);
    setProfileMediaRestricted(null);
    setProfileMediaFailure(null);
    setProfileMediaFilter("");
    setProfileMediaVisibility("");
    profileMediaForRef.current = null;
  }, [profileUsername]);

  useEffect(() => {
    if (me?.id) {
      void loadNotifications();
    }
  }, [me?.id, loadNotifications]);

  // The list's own live beat. Typing heartbeats age out in six seconds and
  // presence in two minutes, so while the reader is actually looking at Chats
  // the list refreshes every 4s — the 30s background poll is far too slow to
  // ever show somebody typing. Other views keep the slow, cheap cadence.
  useEffect(() => {
    if (!me || view !== "messages") return;
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadConversations();
    }, 4000);
    return () => {
      window.clearInterval(t);
    };
  }, [me?.id, view, loadConversations]);

  // Smart polling for active chat (every 3.5s when tab visible). Wait for the
  // conversation row on a deep-link cold load so its unread boundary is known
  // before the messages GET advances the read cursor.
  const activeConversationKnown = Boolean(activeConvId && conversations.some((conversation) => conversation.id === activeConvId));
  const activeNotificationForChat =
    chatNotificationTarget?.conversationId === activeConvId ? chatNotificationTarget : null;
  const activeNotificationMessageId = activeNotificationForChat?.messageId || null;
  const activeNotificationRequestId = activeNotificationForChat?.requestId ?? null;
  useEffect(() => {
    if (view !== "messages" || !activeConvId) return;
    if (convsLoading && !activeConversationKnown) return;
    const targetOptions = activeNotificationMessageId ? { around: activeNotificationMessageId } : undefined;
    void loadMessages(activeConvId, activeNotificationRequestId != null
      ? { force: true, ...(targetOptions || {}) }
      : targetOptions);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        // The poll asks for deltas; a notification around-window keeps its
        // one-shot full-load behaviour exactly as before.
        void loadMessages(activeConvId, targetOptions?.around ? targetOptions : { incremental: true });
      }
    }, 3500);
    return () => clearInterval(timer);
  }, [
    view,
    activeConvId,
    loadMessages,
    activeNotificationMessageId,
    activeNotificationRequestId,
    convsLoading,
    activeConversationKnown,
  ]);


  /**
   * Fire-and-forget product event. Used to answer "where do new users drop off?"
   * without pulling in a third-party analytics SDK.
   */
  /**
   * Client-only events. Everything that happens on the server is recorded there,
   * so this is only for things the server cannot see — currently `app_open`.
   * A per-tab session guard stops a reload loop from inflating the count.
   */
  const track = useCallback((event: string) => {
    if (typeof window === "undefined") return;
    void fetch("/api/analytics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, platform: /android/i.test(navigator.userAgent) ? "android" : "web" }),
      keepalive: true,
    }).catch(() => {});
  }, []);

  /** One client-hint snapshot per tab session for the admin mix. The server
   *  adds every serializable request.cf property Cloudflare supplies (including
   *  approximate IP-derived coordinates and optional network/security data).
   *  Browser GPS remains a separate Settings opt-in and is never sent here. */
  const sendTelemetry = useCallback(async () => {
    if (typeof window === "undefined") return;
    try {
      const nav = navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } };
      const standalone =
        (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches) ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true;
      const mode = standalone ? "pwa" : /; wv\)/.test(navigator.userAgent) ? "apk" : "web";
      await fetch("/api/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          w: window.screen?.width || 0,
          h: window.screen?.height || 0,
          dpr: window.devicePixelRatio || 0,
          lang: navigator.language || "",
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
          conn: nav.connection?.effectiveType || "",
          save: Boolean(nav.connection?.saveData),
          mode,
        }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // telemetry must never break the app
    }
  }, []);

  useEffect(() => {
    if (!me) return;
    let sent = false;
    try {
      sent = sessionStorage.getItem("elsku_telemetry_sent_v3") === "1";
      if (!sent) sessionStorage.setItem("elsku_telemetry_sent_v3", "1");
    } catch {
      sent = false;
    }
    if (sent) return;
    void sendTelemetry();
  }, [me, sendTelemetry]);

  /**
   * First-run suggestions. Only fetched for a signed-in account that has
   * followed nobody, so an established user pays nothing for this.
   */
  const loadOnboarding = useCallback(async () => {
    const uid = meRef.current?.id;
    if (!uid) {
      setOnboarding(null);
      return;
    }
    try {
      const res = await fetch("/api/onboarding/suggested", { cache: "no-store" });
      if (!res.ok) return;
      const d = (await res.json()) as { isNew?: boolean; hasPosted?: boolean; people?: OnboardingPerson[] };
      setOnboardingDismissed(cacheGet<boolean>(`onboarding_dismissed_${uid}`, false));
      setOnboarding({
        isNew: Boolean(d.isNew),
        hasPosted: Boolean(d.hasPosted),
        people: d.people || [],
      });
    } catch {
      // network hiccup: onboarding simply doesn't render
    }
  }, []);

  const followFromOnboarding = useCallback(
    async (username: string) => {
      if (!meRef.current) {
        setAuthModal("login");
        return;
      }
      setOnboardingFollowing((prev) => ({ ...prev, [username]: "pending" }));
      try {
        const res = await fetch(`/api/users/${encodeURIComponent(username)}/follow`, { method: "POST" });
        const d = (await res.json().catch(() => ({}))) as { following?: boolean; error?: string };
        if (!res.ok) {
          showToast(d.error || "Could not follow");
          setOnboardingFollowing((prev) => {
            const next = { ...prev };
            delete next[username];
            return next;
          });
          return;
        }
        setOnboardingFollowing((prev) => ({ ...prev, [username]: "done" }));
        void loadFeed();
      } catch {
        showToast("Network error — try again");
        setOnboardingFollowing((prev) => {
          const next = { ...prev };
          delete next[username];
          return next;
        });
      }
    },
    [loadFeed, showToast]
  );

  /**
   * Ask the browser for notification permission, then hand back the result.
   * Kept here (not in the prompt component) so the prompt stays a dumb view and
   * the welcome push keeps using the single sendPhoneNotification helper.
   */
  const requestNotifPermission = useCallback(async (): Promise<NotificationPermissionState> => {
    if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
    try {
      const perm = await Notification.requestPermission();
      setNotifPerm(perm);
      if (perm === "granted") {
        sendPhoneNotification(
          "Welcome to Elsku 🔔",
          "Elsku is ready. You'll now get beautiful instant alerts for likes, comments and messages.",
          "elsku-welcome",
          { image: "/icons/notif-hero.jpg", url: "/" }
        );
      }
      return perm;
    } catch {
      throw new Error("requestPermission failed");
    }
  }, [sendPhoneNotification]);

  /** Re-read the permission without prompting — for "Check again". */
  const recheckNotifPermission = useCallback((): NotificationPermissionState => {
    if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
    const perm = Notification.permission;
    setNotifPerm(perm);
    if (perm === "granted") {
      sendPhoneNotification(
        "Welcome to Elsku 🔔",
        "Elsku is ready. You'll now get beautiful instant alerts for likes, comments and messages.",
        "elsku-welcome",
        { image: "/icons/notif-hero.jpg", url: "/" }
      );
    }
    return perm;
  }, [sendPhoneNotification]);

  const dismissNotifPrompt = useCallback(() => {
    const uid = meRef.current?.id;
    setNotifPromptDismissed(true);
    if (uid) cacheSet(`notif_prompt_dismissed_${uid}`, true);
    showToast("You can turn notifications on any time from Settings.");
  }, [showToast]);

  const dismissOnboarding = useCallback(() => {
    const uid = meRef.current?.id;
    setOnboardingDismissed(true);
    if (uid) cacheSet(`onboarding_dismissed_${uid}`, true);
  }, []);

  // `app_open` — once per tab session, after we know who the user is.
  useEffect(() => {
    if (!me?.id || typeof window === "undefined") return;
    try {
      if (window.sessionStorage.getItem("elsku_app_open_sent") === "1") return;
      window.sessionStorage.setItem("elsku_app_open_sent", "1");
    } catch {
      return; // storage blocked: don't send a duplicate every render
    }
    track("app_open");
  }, [me?.id, track]);

  // Signed in with nobody followed yet → fetch the follow shortlist once per account.
  useEffect(() => {
    if (me?.id) void loadOnboarding();
    else setOnboarding(null);
  }, [me?.id, loadOnboarding]);

  const spendFromWallet = async (payload: {
    type: "pro_subscription" | "tip" | "boost";
    amount?: number;
    recipientId?: string;
    postId?: string;
    /**
     * Stable per-action key. The same key sent twice (a retry after a dropped
     * response, an impatient second tap) is charged once: the server returns the
     * original transaction. Generated once per invocation, so an automatic retry
     * inside this call reuses it — a fresh tap is a fresh key, and a genuinely
     * new tip.
     */
    idempotency_key?: string;
  }) => {
    setPaying(true);
    const idempotencyKey =
      payload.idempotency_key ||
      // crypto.randomUUID needs a secure context; the fallback covers plain http.
      (typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    try {
      const res = await fetch("/api/wallet/spend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, idempotency_key: idempotencyKey }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not spend from wallet");
      } else {
        setWalletBalance(Number(d.new_balance_cents ?? walletBalance));
        setTipModal(null);
        await loadMe();
        // pro_purchased / tip_sent are recorded server-side in /api/wallet/spend,
        // so they are not double-counted from the client.
        showToast(
          payload.type === "pro_subscription"
            ? "Elsku Pro active for 30 days!"
            : payload.type === "boost"
            ? "Post boosted for 72h from Wallet!"
            : "Tip sent instantly from Wallet!"
        );
      }
    } catch {
      // A dropped connection mid-charge must never vanish into an unhandled
      // rejection: the reader would think the money moved. The idempotency key
      // makes the retry this message invites safe.
      showToast("Payment did not finish — check your connection and try again");
    } finally {
      setPaying(false);
    }
  };

  // Flutterwave is ONLY for wallet funding & (via /api/wallet/withdraw) wallet withdrawals.
  // Every other transaction is settled in-app from the Elsku Wallet.
  const startFlutterwaveCheckout = async (payload: {
    type: "wallet_fund";
    amount?: number;
    currency?: string;
  }) => {
    if (!me) {
      setAuthModal("login");
      return;
    }
    setPaying(true);
    try {
      const res = await fetch("/api/payments/flutterwave/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      pulse("pay", res.ok && data.link ? "init ok" : `refused ${res.status}`);
      if (!res.ok || !data.link) {
        showToast(data.error || "Could not start Flutterwave checkout");
      } else {
        window.location.href = data.link;
      }
    } catch {
      showToast("Network error starting Flutterwave checkout");
    } finally {
      setPaying(false);
    }
  };

  useEffect(() => {
    if (me?.id) {
      void loadWallet();
    }
  }, [me?.id, loadWallet]);

  /**
   * Delete the account from anywhere in Settings, with one confirmation.
   *
   * Same call the edit-profile sheet used (`DELETE /api/users/me` → cascade), but it
   * used to leave the shell holding a deleted `me` until a manual reload, and the
   * confirm text did not mention the balance that is forfeited.
   */
  const confirmDeleteAccount = useCallback(async () => {
    // The point of no return in the whole app, so it is the one ask that
    // demands typed intent: the button stays disabled until DELETE is typed
    // exactly. A thumb that was mid-scroll cannot take an account with it.
    const ok = await confirm({
      title: "Delete your Elsku account?",
      body: "Your posts, messages and wallet history are removed and any remaining balance is forfeited. This cannot be undone.",
      confirmLabel: "Delete forever",
      cancelLabel: "Keep my account",
      tone: "danger",
      requireText: "DELETE",
    });
    if (!ok) return;
    try {
      const res = await fetch("/api/users/me", { method: "DELETE" });
      if (res.ok) {
        cacheSet("me", null);
        window.location.reload();
      } else {
        showToast("Could not delete the account — nothing was changed");
      }
    } catch {
      showToast("Network error — nothing was deleted");
    }
  }, [showToast]);

  const toggleDataSaver = async () => {
    const next = !dataSaver;
    setDataSaver(next);
    showToast(next ? "Data Saver ON — Autoplay paused & compact media" : "Data Saver OFF");
    if (me) {
      try {
        const res = await fetch("/api/users/me", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data_saver: next }),
        });
        if (!res.ok) {
          const d = (await res.json().catch(() => null)) as { error?: unknown } | null;
          setDataSaver(!next);
          showToast(typeof d?.error === "string" && d.error ? d.error : "Could not save the setting — try again");
        }
      } catch {
        // The toggle is optimistic; a dropped request must roll it back or the
        // UI claims a setting the server never stored.
        setDataSaver(!next);
        showToast("Could not save the setting — check your connection");
      }
    }
  };

  /**
   * Persist a profile flag (private account, data saver) and report whether the server
   * actually agreed.
   *
   * The old inline handlers called `loadMe()` and toasted optimistically, so a failed
   * PATCH still told the user their account was private. This returns the truth and
   * lets the caller decide what to say.
   */
  const saveProfileFlags = useCallback(
    async (patch: { is_private?: boolean; require_group_approval?: boolean; tips_enabled?: boolean; data_saver?: boolean }): Promise<boolean> => {
      const body = { ...patch } as Record<string, boolean>;
      // Optimistic, then reconciled with the server's answer.
      if (patch.data_saver !== undefined) setDataSaver(patch.data_saver);
      setMe((prev) =>
        prev
          ? {
              ...prev,
              ...(patch.is_private !== undefined ? { is_private: patch.is_private ? 1 : 0 } : {}),
              ...(patch.require_group_approval !== undefined
                ? { require_group_approval: patch.require_group_approval ? 1 : 0 }
                : {}),
              ...(patch.tips_enabled !== undefined
                ? { tips_enabled: patch.tips_enabled ? 1 : 0 }
                : {}),
              ...(patch.data_saver !== undefined ? { data_saver: patch.data_saver ? 1 : 0 } : {}),
            }
          : prev
      );
      try {
        const res = await fetch("/api/users/me", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          await loadMe(); // put the UI back to what the server actually holds
          return false;
        }
        const data = (await res.json().catch(() => ({}))) as { user?: User };
        if (data.user) {
          setMe((prev) => (prev ? { ...prev, is_private: Number(data.user?.is_private ?? prev.is_private), data_saver: Number(data.user?.data_saver ?? prev.data_saver) } : prev));
          cacheSet("me", data.user);
        }
        if (patch.is_private !== undefined) {
          showToast(patch.is_private ? "Account is now private" : "Account is now public");
        } else if (patch.data_saver !== undefined) {
          showToast(patch.data_saver ? "Data Saver ON" : "Data Saver OFF");
        }
        return true;
      } catch {
        await loadMe();
        return false;
      }
    },
    [loadMe, showToast]
  );

  // ── Notification preferences ───────────────────────────────────────────────
  // Read from the server (not localStorage) because the same switches must gate push
  // from every device, including chat and payout notices sent by the server.
  useEffect(() => {
    if (!me?.id) {
      setNotifyPrefs(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/users/me", { credentials: "same-origin", cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as { user?: Record<string, unknown> | null };
        if (!cancelled && data.user) setNotifyPrefs(notifyPrefsFromRow(data.user));
      } catch {
        // Offline: the switch renders as "unknown" rather than pretending to know.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [me?.id]);

  const saveNotifyPrefs = useCallback(
    async (patch: Partial<NotifyPrefs>): Promise<boolean> => {
      const before = notifyPrefs;
      // The column names are the wire format; `enabled` is `notify_enabled`.
      const body: Record<string, number> = {};
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) continue;
        body[k === "enabled" ? "notify_enabled" : `notify_${k}`] = v ? 1 : 0;
      }
      setNotifyPrefs((prev) => (prev ? { ...prev, ...patch } : prev));
      try {
        const res = await fetch("/api/users/me", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          setNotifyPrefs(before);
          showToast("Could not save that preference — try again");
          return false;
        }
        const data = (await res.json().catch(() => ({}))) as { user?: Record<string, unknown> };
        if (data.user) setNotifyPrefs(notifyPrefsFromRow(data.user));
        return true;
      } catch {
        setNotifyPrefs(before);
        showToast("Network error — that preference was not saved");
        return false;
      }
    },
    [notifyPrefs, showToast]
  );


  /** Ask the browser for notification permission from Settings (reused by the prompt). */
  const requestNotifications = useCallback(async () => {
    try {
      const perm = await Notification.requestPermission();
      setNotifPerm(perm);
      setNotifPromptDismissed(false);
      if (me?.id) cacheSet(`notif_prompt_dismissed_${me.id}`, false);
      if (perm === "granted") {
        sendPhoneNotification(
          "Welcome to Elsku 🔔",
          "Elsku is ready. You'll now get beautiful instant alerts for likes, comments and messages.",
          "elsku-welcome",
          { image: "/icons/notif-hero.jpg", url: "/" }
        );
        showToast("Notifications enabled");
      } else if (perm === "denied") {
        showToast("Blocked — allow Elsku in your browser's Site settings, then tap again");
      } else {
        showToast("Permission not granted — try again and choose Allow");
      }
    } catch {
      showToast("Couldn't open the permission prompt on this browser");
    }
  }, [me?.id, showToast, sendPhoneNotification]);

  /** Picking is previewing, not committing. Compress locally, mint an object
   *  URL, stage the File — no byte leaves the device until Post is tapped. The
   *  old handler uploaded right here: the person saw a text line instead of
   *  their own photo, and a draft abandoned mid-sheet left an orphaned asset
   *  on the account (the "Not in use" rows the profile Media tab badges). */
  const handlePickComposerFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
    intent: "image" | "video"
  ) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = ""; // re-picking the same file after Remove must fire change again
    answerPick();
    if (!picked.length) {
      // A picker that hands back nothing is not a nothing on a phone: a
      // permission dismissed, a cloud-only file that never finished
      // downloading, a content:// URI the WebView could not read. On screen a
      // bare return here is indistinguishable from "the app ignored my tap",
      // which is exactly the silence in the report that started this round. The
      // rose alert persists; a toast would evaporate before the screenshot.
      setComposerUploadError(emptyPickMessage(intent));
      return;
    }
    try {
      if (!me) {
        setAuthModal("login");
        return;
      }
      // The button's promise must match the outcome. Without this, tapping the
      // film icon and picking a photo published a photo that would never enter the
      // Shorts feed — the author's only feedback being silence. Say what happened
      // and what to do instead, and leave the composer otherwise untouched.
      const familyOfMime = (m: string) =>
        m.startsWith("image/") ? "image" : m.startsWith("video/") ? "video" : m.startsWith("audio/") ? "audio" : "";
      const bad = picked.find((f) => familyOfMime(sniffMime(f)) !== intent);
      if (bad) {
        const family = familyOfMime(bad.type || "");
        setComposerUploadError(
          intent === "video"
            ? family === "image"
              ? "That's a photo, not a clip. Shorts need an MP4 or WebM video — the photo icon will post it to your feed instead."
              : "Shorts need an MP4 or WebM video clip. Pick a video file, or use the photo icon for images."
            : family === "video"
              ? "That's a video, not a photo. Use the film icon to post it as a Short."
              : "The photo icon takes images. Use the film icon for video, or the mic for a voice note."
        );
        return;
      }
      // Seven slides is the whole carousel. Beyond it, keep the first seven of
      // the pick and SAY so — a silent truncation is a lie with extra steps.
      let files = picked;
      if (intent === "image") {
        const room = MAX_CAROUSEL_SLIDES - composerMediaList.length;
        if (room <= 0) {
          showToast("Up to seven photos per post — remove one to add another.");
          return;
        }
        if (files.length > room) {
          showToast(`Up to seven photos per post — the first ${room} of your pick were kept.`);
          files = files.slice(0, room);
        }
      }
      // A different kind already staged means you changed kind, not added: the
      // staged list steps aside behind an Undo instead of being eaten.
      const stagedKind = composerMedia?.kind || "";
      if (stagedKind && stagedKind !== intent) {
        const word = stagedKind === "video" ? "clip" : stagedKind === "audio" ? "voice note" : "photo";
        setAsideMediaRef.current = composerMediaList;
        setComposerMedia(null);
        showToast(`The ${word} was set aside — a post is one kind of media at a time.`, {
          action: {
            label: "Undo",
            onClick: () => {
              setComposerMediaList(setAsideMediaRef.current || []);
              setAsideMediaRef.current = null;
            },
          },
        });
      }
      // Stage the ORIGINAL bytes and flush them to state before anything is
      // decoded, drawn or encoded. This is the whole fix for "video previews but
      // photos don't": compressImageFile returns at once for a video, so a clip was
      // never gated, while every photo was awaited through an <img>, a canvas and a
      // toBlob inside this loop — and if any of them failed to answer, the setState
      // below never ran and the sheet showed nothing at all.
      const staged: ComposerMediaItem[] = [];
      for (const rawFile of files) {
        // Several Android file providers hand back a File whose type is the empty
        // string. Read the name for what the bytes are, and carry that MIME on a
        // File of our own, so every later step — preview kind, geometry, the
        // multipart part the server gates on — agrees with the first one.
        const mime = sniffMime(rawFile);
        const file = rawFile.type ? rawFile : new File([rawFile], rawFile.name || "attachment", { type: mime });
        const stagedUrl = URL.createObjectURL(file);
        staged.push({
          url: stagedUrl,
          mime,
          kind: kindOfMime(mime),
          name: rawFile.name || "attachment",
          size: file.size,
          file,
          savedKb: 0,
          w: 0,
          h: 0,
          bg: "",
          lqip: "",
        });
      }
      // Two modes, one sheet: attaching media while the poll builder is open means
      // you changed your mind again, so poll mode steps aside. It closes as a VIEW
      // change only — the options stay in state, so tapping the poll icon brings
      // them back exactly as typed.
      if (showPollBuilder) {
        setShowPollBuilder(false);
        showToast("Poll builder closed — any options you typed are kept.");
      }
      setComposerMediaList((cur) => [...cur, ...staged]);
      // A photo that arrived retires the fallback offer and its sentence: the
      // picker came through in the end, and keeping a rose alert up would be
      // accusing a witness that already testified.
      if (pickFallback) {
        setPickFallback(null);
        setComposerUploadError("");
      }
      // The picture is on screen now. Measure it and shrink it afterwards: neither
      // is allowed to decide whether the preview exists.
      for (const item of staged) {
        // Dimensions, the dominant colour AND a blurred thumbnail, from bytes the
        // phone already holds, so the upload carries all three into the ledger:
        // every future feed reserves the exact box, wears the photo's palette, and
        // previews the photo itself while it is still downloading.
        void readMediaGeometry(item.url, item.mime).then((d) => {
          setComposerMediaList((m) =>
            m.map((it) => (it.url === item.url ? { ...it, w: d.w, h: d.h, bg: d.bg, lqip: d.lqip } : it))
          );
          // An image that measures zero by zero is an image this browser could
          // not decode — HEIC off a camera, a cloud-only file that streamed in
          // empty, a truncated download. The preview now says so itself; the sheet
          // says why and what to do, because a dark tile on its own reads as
          // "nothing happened". The pick stays staged: it is the person's to
          // remove, and an unopenable file today is not unopenable for ever.
          if (kindOfMime(item.mime) === "image" && (!d.w || !d.h)) {
            setComposerUploadError(undecodableMessage(item.mime));
          }
        });
        if (kindOfMime(item.mime) !== "image" || !item.file) continue;
        const original = item.file;
        // Keyed by preview URL, not by File identity: identity is exactly what
        // changes when the smaller bytes land.
        compressTracker.start(
          item.url,
          compressImageFile(original, dataSaver ? 800 : 1280, dataSaver ? 0.65 : 0.82).then((ready) => {
            if (!ready || ready === original) return null;
            setComposerMediaList((m) =>
              m.map((it) =>
                it.url === item.url
                  ? {
                      ...it,
                      file: ready,
                      mime: ready.type || it.mime,
                      size: ready.size,
                      savedKb: Math.max(0, Math.round((original.size - ready.size) / 1024)),
                    }
                  : it
              )
            );
            return ready;
          })
        );
      }
    } catch (err) {
      // An async handler's throw is a rejected promise nobody reads: the same
      // disease as the bare return, one frame deeper. The sheet takes it.
      setComposerUploadError(pickThrewMessage(intent, err));
    }
  };


  // Live elapsed ticker while recording a voice note + preview URL cleanup
  useEffect(() => {
    if (!recording) return;
    const t = window.setInterval(() => setRecordElapsed(Date.now() - recordStartedAtRef.current), 250);
    return () => window.clearInterval(t);
  }, [recording]);

  useEffect(() => {
    return () => {
      if (voicePreview?.url) URL.revokeObjectURL(voicePreview.url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voicePreview?.url]);

  const toggleVoiceRecord = async () => {
    if (!me) {
      setAuthModal("login");
      return;
    }
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    // Starting a fresh take — discard any unattached preview
    if (voicePreview) {
      URL.revokeObjectURL(voicePreview.url);
      setVoicePreview(null);
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (mediaRecorderRef.current === mr) mediaRecorderRef.current = null;
        if (discardedVoiceRecordersRef.current.has(mr)) {
          discardedVoiceRecordersRef.current.delete(mr);
          return;
        }
        const mime = mr.mimeType || "audio/webm";
        const blob = new Blob(chunks, { type: mime });
        if (blob.size < 800) {
          showToast("That recording was too short — try again");
          return;
        }
        const durationSec = Math.max(1, Math.round((Date.now() - recordStartedAtRef.current) / 1000));
        // Hold the take locally — user listens first, nothing is uploaded yet
        setVoicePreview((prev) => {
          if (prev) URL.revokeObjectURL(prev.url);
          return { url: URL.createObjectURL(blob), blob, mime, durationSec };
        });
        showToast("Recorded! Listen back, then use it or re-record");
      };
      recordStartedAtRef.current = Date.now();
      setRecordElapsed(0);
      mr.start();
      mediaRecorderRef.current = mr;
      setRecording(true);
      showToast("Recording voice note… tap the square to stop");
    } catch {
      showToast("Microphone permission denied or unavailable");
    }
  };

  // Uploads the current preview; returns the uploaded asset (does not touch composerMedia)
  const uploadVoicePreview = async (): Promise<{ url: string; mime: string; kind: string } | null> => {
    if (!voicePreview) return null;
    setVoiceBusy(true);
    try {
      const mime = voicePreview.mime || "audio/webm";
      const ext = mime.includes("ogg")
        ? ".ogg"
        : mime.includes("mpeg") || mime.includes("mp3")
          ? ".mp3"
          : mime.includes("wav")
            ? ".wav"
            : mime.includes("mp4") || mime.includes("m4a")
              ? ".m4a"
              : ".weba";
      const file = new File([voicePreview.blob], `voice-${Date.now()}${ext}`, { type: mime });
      const fd = new FormData();
      fd.append("file", file);
      fd.append("purpose", "voice");
      const res = await fetch("/api/media/upload", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Voice upload failed");
        return null;
      }
      const asset = {
        url: String(data.asset?.url || ""),
        mime: String(data.asset?.mimeType || mime),
        kind: "audio",
      };
      URL.revokeObjectURL(voicePreview.url);
      setVoicePreview(null);
      return asset;
    } catch {
      showToast("Network error uploading voice note");
      return null;
    } finally {
      setVoiceBusy(false);
    }
  };

  const confirmVoiceNote = async () => {
    const blobSize = voicePreview?.blob.size || 0;
    // Offline, the recording is staged as the bytes it is rather than refused at
    // the upload: a local composer item carries its File, so the same submit
    // path that queues a photo queues this — and Post publishes it when the
    // connection comes back. Recording works without a network; only sending
    // needs one, so throwing the take away would waste what it cost to say.
    if (voicePreview && typeof navigator !== "undefined" && !navigator.onLine) {
      const mime = voicePreview.mime || "audio/webm";
      const name = `voice-${Date.now()}.weba`;
      const file = new File([voicePreview.blob], name, { type: mime });
      const closedPoll = showPollBuilder;
      if (closedPoll) setShowPollBuilder(false);
      setComposerMediaList([
        {
          url: voicePreview.url,
          mime,
          kind: "audio",
          name: "Voice note",
          size: blobSize,
          file,
          savedKb: 0,
          w: 0,
          h: 0,
          bg: "",
          lqip: "",
        },
      ]);
      setVoicePreview(null);
      showToast(
        closedPoll
          ? "Voice note attached 🎤 Offline — it publishes when you're back online. Poll builder closed; any options you typed are kept."
          : "Voice note attached 🎤 Offline — it publishes when you're back online."
      );
      return;
    }
    const asset = await uploadVoicePreview();
    if (asset) {
      const closedPoll = showPollBuilder;
      if (closedPoll) setShowPollBuilder(false);
      setComposerMediaList([{ ...asset, name: "Voice note", size: blobSize, file: null, savedKb: 0, w: 0, h: 0, bg: "", lqip: "" }]);
      showToast(
        closedPoll
          ? "Voice note attached 🎤 Poll builder closed — any options you typed are kept."
          : "Voice note attached 🎤"
      );
    }
  };

  const deleteVoiceNote = () => {
    if (voicePreview) URL.revokeObjectURL(voicePreview.url);
    setVoicePreview(null);
    showToast("Recording discarded");
  };

  /** Let go of the staged media and refund its object URL. The only way the
   *  composer releases a pick: every exit (backdrop tap, X) goes through
   *  closeComposer, so an abandoned draft costs zero bytes and zero rows. */
  const clearComposerMedia = () => {
    for (const it of composerMediaList) {
      if (it.file && it.url.startsWith("blob:")) URL.revokeObjectURL(it.url);
    }
    const aside = setAsideMediaRef.current;
    if (aside) for (const it of aside) if (it.url.startsWith("blob:")) URL.revokeObjectURL(it.url);
    setAsideMediaRef.current = null;
    setComposerMediaList([]);
    setComposerUploadError("");
  };

  /** Drop one slide: its bytes are revoked, the rest keep their order. */
  const removeComposerItem = (index: number) => {
    setComposerMediaList((cur) => {
      const it = cur[index];
      if (it && it.file && it.url.startsWith("blob:")) URL.revokeObjectURL(it.url);
      return cur.filter((_, i) => i !== index);
    });
  };

  // A poll and an attachment are two different promises about what the post IS,
  // and the sheet used to let both sit there at once: attach a photo, change
  // your mind, tap the poll icon — and the photo stayed staged inside what you
  // now think of as "my poll", between the text and the options, until you
  // hunted down Remove yourself. Switching mode now clears the other mode out
  // loud. Releasing a pick keeps its bytes alive behind an Undo, because the
  // only thing worse than a mode switch that cleans up is one that eats work.
  const togglePollBuilder = () => {
    if (!showPollBuilder && composerMedia) {
      const held = composerMediaList;
      const word =
        composerMedia.kind === "video" ? "clip" : composerMedia.kind === "audio" ? "voice note" : "photo";
      setAsideMediaRef.current = held;
      setComposerMedia(null);
      setComposerUploadError("");
      showToast(`The ${word}${held.length > 1 ? "s" : ""} ${held.length > 1 ? "were" : "was"} set aside — a poll posts on its own.`, {
        action: {
          label: "Undo",
          onClick: () => {
            setComposerMediaList(setAsideMediaRef.current || []);
            setAsideMediaRef.current = null;
          },
        },
      });
    }
    setShowPollBuilder(!showPollBuilder);
  };

  const closeComposer = () => {
    clearComposerMedia();
    setComposerModalOpen(false);
  };

  const discardComposerDraft = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder) {
      // A stop event can arrive after the screen closes. Mark this exact take so
      // it releases the microphone without resurfacing as a fresh voice preview.
      discardedVoiceRecordersRef.current.add(recorder);
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // The browser may already have stopped it; the discard mark still wins.
        }
      }
    }
    mediaRecorderRef.current = null;
    setRecording(false);
    if (voicePreview?.url.startsWith("blob:")) URL.revokeObjectURL(voicePreview.url);
    setVoicePreview(null);
    setComposerText("");
    setComposerCommunity("");
    setComposerCircleName("");
    setComposerCircleType("public");
    setComposerCircleVisibility("members");
    setShowPollBuilder(false);
    setPollOptions(["", ""]);
    setPickFallback(null);
    if (pickWatchdogRef.current) clearTimeout(pickWatchdogRef.current);
    pickWatchdogRef.current = null;
    pickIntentRef.current = null;
  };

  const requestComposerClose = async () => {
    if (posting || voiceBusy) return;
    const dirty = hasPostComposerDraft({
      content: composerText,
      communityId: composerCommunity || activeCommunityId || "",
      mediaCount: composerMediaList.length,
      asideMediaCount: setAsideMediaRef.current?.length || 0,
      pollOpen: showPollBuilder,
      pollOptions,
      hasVoicePreview: Boolean(voicePreview),
      recording: recording || Boolean(mediaRecorderRef.current),
    });
    if (dirty) {
      const ok = await confirm({
        title: "Discard this post?",
        body: "Your text, media, poll options, and voice note will be lost.",
        confirmLabel: "Discard",
        cancelLabel: "Keep editing",
        tone: "danger",
      });
      if (!ok) return;
      discardComposerDraft();
    }
    closeComposer();
  };

  /** Fetch the just-published post as a feed-shaped card (the same shape the
   *  feed returns, privacy included — a private author's card 404s for
   *  strangers, so the landing can never leak) and hand it to the next feed
   *  load as the landing seed. */
  const landOnPublishedPost = async (id: string) => {
    const born = Date.now();
    const promise = (async (): Promise<Post | null> => {
      try {
        const res = await fetchWithTimeout(`/api/posts/${encodeURIComponent(id)}`);
        if (!res.ok) return null;
        const data = (await res.json().catch(() => null)) as { post?: Post } | null;
        return data?.post || null;
      } catch {
        return null;
      }
    })();
    publishedSeedRef.current = { promise, born };
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!me) {
      setAuthModal("login");
      return;
    }
    setPosting(true);
    // The preview is staged before compression so it is instant; the commit is
    // where the smaller bytes are actually needed, so this is where it waits.
    // settle() cannot reject, and compressImageFile is bounded, so this cannot
    // hang a publish — and a compression that failed is simply absent from the
    // map, which leaves the original staged bytes going up.
    const compressed = await compressTracker.settle();
    const bytesFor = (item: ComposerMediaItem): File | null => compressed.get(item.url) || item.file;
    try {
      // Offline, the commit point is the phone's storage instead of the
      // network: bytes go to IndexedDB, the post goes to the queue with its own
      // idempotency key, and the sheet clears BECAUSE the queue is now holding
      // the work — clearing after a refusal would be the old bug in a new hat.
      // Slides already uploaded keep their asset URL, so nothing is paid twice.
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        const slides: {
          blobId: string;
          url: string;
          mime: string;
          name: string;
          size: number;
          w: number;
          h: number;
          bg: string;
          lqip: string;
        }[] = [];
        for (let i = 0; i < composerMediaList.length; i++) {
          const item = composerMediaList[i];
          const bytes = bytesFor(item);
          if (!bytes) {
            slides.push({
              blobId: "",
              url: item.url,
              mime: item.mime,
              name: "",
              size: 0,
              w: item.w || 0,
              h: item.h || 0,
              bg: item.bg || "",
              lqip: item.lqip || "",
            });
            continue;
          }
          const stored = await storeMediaBlob({
            blob: bytes,
            mime: bytes.type || item.mime,
            name: item.name || "",
            purpose: "post",
            w: item.w || 0,
            h: item.h || 0,
            bg: item.bg || "",
            lqip: item.lqip || "",
            ownerId: me?.id || "",
            // Claimed before the queue row exists: an unclaimed record looks
            // like an orphan to the eviction rule, in this tab or another.
            ref: PENDING_CLAIM,
          });
          if (!stored.ok) {
            // Bytes this phone cannot keep are bytes that cannot be queued.
            // Everything stays in the sheet, and the reason is printed in it.
            for (const kept of slides) if (kept.blobId) void deleteMediaBlob(kept.blobId);
            setComposerUploadError(
              stored.reason ||
                "This phone can't keep that photo offline. Publish it while you have a connection — your draft is still here."
            );
            return;
          }
          slides.push({
            blobId: stored.id,
            url: "",
            mime: item.mime,
            name: item.name || "",
            size: stored.size,
            w: item.w || 0,
            h: item.h || 0,
            bg: item.bg || "",
            lqip: item.lqip || "",
          });
        }
        const queuedType = showPollBuilder
          ? "poll"
          : composerMedia?.kind === "video"
          ? "short"
          : composerMedia?.kind === "audio"
          ? "voice"
          : composerMedia?.kind === "image"
          ? "image"
          : "text";
        const queued = queueOfflinePost({
          content: composerText,
          postType: queuedType,
          ownerId: me?.id || "",
          communityId: composerCommunity || activeCommunityId || null,
          communityVisibility: composerCircleVisibility,
          tipAmountCents: composerCommunity || activeCommunityId ? composerTipCents : 0,
          pollOptions: showPollBuilder ? pollOptions : [],
          slides,
        });
        if (!queued.ok) {
          for (const kept of slides) if (kept.blobId) void deleteMediaBlob(kept.blobId);
          setComposerUploadError(queued.reason);
          return;
        }
        setComposerText("");
        clearComposerMedia();
        setShowPollBuilder(false);
        setPollOptions(["", ""]);
        closeComposer();
        setComposerCommunity("");
        setComposerTipCents(0);
        setComposerCircleName("");
        setComposerCircleType("public");
        setComposerCircleVisibility("members");
        showToast(
          slides.length > 0
            ? "Saved offline — your photos are kept on this phone and publish when you're back online."
            : "Saved offline — it will publish automatically when you're back online."
        );
        return;
      }
      // A staged file is still local: push it up NOW, at the commit, then
      // publish what the upload returned. A refusal (admin gate, size cap)
      // lands in the sheet in red and keeps text + preview for a retry.
      // Every slide uploads in order before the post exists: a carousel whose
        // third photo failed would otherwise publish as a two-photo lie. A
        // refusal keeps every staged byte for a retry — nothing leaves the sheet.
      const mediaUrls: string[] = [];
      const mediaMimes: string[] = [];
      let savedKb = 0;
      for (let i = 0; i < composerMediaList.length; i++) {
        const item = composerMediaList[i];
        const bytes = bytesFor(item);
        // Already counted when the swap landed before this render; when it lands
        // only now, count it from the bytes actually going up.
        savedKb +=
          (item.savedKb || 0) + Math.max(0, Math.round((item.size - (bytes ? bytes.size : item.size)) / 1024));
        if (!bytes) {
          mediaUrls.push(item.url);
          mediaMimes.push(item.mime);
          continue;
        }
        const fd = new FormData();
        fd.append("file", bytes);
        fd.append("purpose", "post");
        fd.append("w", String(item.w || 0));
        fd.append("h", String(item.h || 0));
        fd.append("bg", item.bg || "");
        fd.append("lqip", item.lqip || "");
        try {
          const up = await fetch("/api/media/upload", { method: "POST", body: fd });
          const ud = await up.json().catch(() => ({}));
          pulse("upload", up.ok ? "ok" : `refused ${up.status}`);
          if (!up.ok) {
            setComposerUploadError(ud.error || "Upload failed — nothing left this sheet.");
            return;
          }
          const url = String(ud.asset?.url || "");
          const mime = String(ud.asset?.mimeType || item.mime);
          if (item.url.startsWith("blob:")) URL.revokeObjectURL(item.url);
          mediaUrls.push(url);
          mediaMimes.push(mime);
          setComposerMediaList((cur) => cur.map((c, j) => (j === i ? { ...c, url, mime, file: null } : c)));
        } catch {
          setComposerUploadError("Upload failed — check your connection and try again.");
          return;
        }
      }
      const mediaUrl = mediaUrls[0] || "";
      const mediaMime = mediaMimes[0] || "";
      const postType = showPollBuilder
        ? "poll"
        : composerMedia?.kind === "video"
        ? "short"
        : composerMedia?.kind === "audio"
        ? "voice"
        : composerMedia?.kind === "image"
        ? "image"
        : "text";

      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: composerText,
          post_type: postType,
          media_url: mediaUrl,
          media_mime: mediaMime,
          media_urls: mediaUrls,
          community_id: composerCommunity || activeCommunityId || null,
          community_visibility: composerCircleVisibility,
          tip_amount_cents: composerCommunity || activeCommunityId ? composerTipCents : 0,
          poll_options: showPollBuilder ? pollOptions : [],
        }),
      });
      pulse("post", res.ok ? "ok" : `refused ${res.status}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || "Could not publish post");
        return;
      }
      const publishedText = composerText;
      setComposerText("");
      clearComposerMedia();
      setShowPollBuilder(false);
      setPollOptions(["", ""]);
      showToast(savedKb > 20 ? `Published! Compressed & saved ${savedKb}KB` : "Published!");
      // Carry the person to the post they just published: the sheet closes
      // (same door as cancel) and the app lands where the post LIVES — the
      // international standard. Facebook and Discord keep you in the group or
      // channel you posted to; Reddit carries you to the post itself; X keeps
      // you in context with a View link. So a post into a community lands in
      // that community's feed (chronological, so the new post is its first
      // row), and a global post lands on the global home, seeded to the top.
      // A hashtag scope survives only when the post actually carries that
      // tag — otherwise the scope would filter the post out of its own landing.
      closeComposer();
      const publishedId = String(data.id || "");
      const postedCommunity = composerCommunity || activeCommunityId || null;
      setComposerCommunity("");
      setComposerTipCents(0);
      setComposerCircleName("");
      setComposerCircleType("public");
      setComposerCircleVisibility("members");
      const tag = activeHashtag;
      const tagStillTrue = Boolean(tag) && new RegExp(`#${tag}\\b`, "i").test(publishedText);
      const scopeUnchanged = activeCommunityId === postedCommunity && (tag === null || tagStillTrue);
      setActiveCommunityId(postedCommunity);
      if (tag && !tagStillTrue) setActiveHashtag(null);
      const alreadyOnFeed = view === "home" || view === "circle-feed";
      if (publishedId) void landOnPublishedPost(publishedId);
      if (alreadyOnFeed && scopeUnchanged) {
        if (view === "circle-feed" && !postedCommunity) {
          setActiveCircle(null);
          setHomeTab("foryou");
          setFeedTab("foryou");
          setView("home");
        } else {
          void loadFeed();
        }
      } else if (!alreadyOnFeed) setView("home");
      // An unchanged feed context is refreshed explicitly above; if its scope
      // moved, the feed effect re-fires with the matching closure and consumes the seed.
    } catch {
      // A publish that died mid-flight must say so AND release the button:
      // a stuck "Posting…" with no error is indistinguishable from a hang.
      showToast("Check your connection and try again");
    } finally {
      setPosting(false);
    }
  };

  // The join door, shared by the feed header and the engage-without-a-seat
  // prompt below: one API call, three outcomes. Errors toast here so both
  // callers stay one-liners.
  const requestJoinCircle = async (circleId: string): Promise<"joined" | "requested" | null> => {
    try {
      const response = await fetch(`/api/communities/${encodeURIComponent(circleId)}/join`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "join" }),
      });
      const data = (await response.json().catch(() => ({}))) as { joined?: boolean; requested?: boolean; error?: string };
      if (!response.ok) {
        showToast(data.error || "Could not join this Circle.");
        return null;
      }
      if (data.requested) return "requested";
      return data.joined ? "joined" : null;
    } catch {
      showToast("Connection failed — Circle membership was not changed.");
      return null;
    }
  };

  // After a join, every list in view must know the reader now belongs:
  // can_interact flips true so the very next tap engages instead of
  // re-prompting, and the header's member count follows.
  const patchCircleMembership = (circleId: string) => {
    const patch = (prev: Post[]) => prev.map((p) => (p.community_id === circleId ? { ...p, can_interact: true } : p));
    setPosts(patch);
    setProfilePosts(patch);
    setCommentsPost((prev) => (prev && prev.community_id === circleId ? { ...prev, can_interact: true } : prev));
    setActiveCircle((prev) =>
      prev && prev.id === circleId
        ? { ...prev, is_member: true, member_role: prev.member_role || "member", member_count: Number(prev.member_count || 0) + 1 }
        : prev
    );
  };

  // Bringing up the join door (2027-01-01): trying to engage with a Circle's
  // post without a seat in it used to earn a dead-end toast. Now the tap
  // itself opens the ask — the Circle's avatar, the plain consequence, one
  // emerald button — and joining patches the lists in view.
  const promptJoinCircle = async (post: Post) => {
    if (!post.community_id) return;
    if (!me) {
      setAuthModal("login");
      return;
    }
    const approval = post.community_join_policy === "approval";
    const ok = await confirm({
      title: `Join ${post.community_name || "this Circle"}?`,
      body: "Members can like, comment, bookmark and vote on posts in this Circle.",
      confirmLabel: approval ? "Request to join" : "Join Circle",
      cancelLabel: "Not now",
      tone: "accent",
      icon: <Avatar name={post.community_name || "Circle"} url={post.community_avatar || undefined} size="md" />,
    });
    if (!ok) return;
    const outcome = await requestJoinCircle(post.community_id);
    if (outcome === "joined") {
      patchCircleMembership(post.community_id);
      showToast(`You joined ${post.community_name || "the Circle"}.`);
    } else if (outcome === "requested") {
      showToast(`Request sent to ${post.community_name || "the Circle"}.`);
    }
  };

  const handleInteract = async (postId: string, action: "like" | "repost" | "bookmark" | "vote", optionId?: string) => {
    if (!me) {
      setAuthModal("login");
      return;
    }
    // Circle posts are readable beyond the membership but engaged with only
    // inside it (2027-01-01) — the API enforces the same rule; here the tap
    // brings up the join prompt instead of firing a request that must fail.
    const known =
      posts.find((p) => p.id === postId) ||
      profilePosts.find((p) => p.id === postId) ||
      (commentsPost?.id === postId ? commentsPost : undefined);
    if (known?.community_id && known.can_interact === false) {
      void promptJoinCircle(known);
      return;
    }
    // If a ranked response is already in flight, remember that the reader has
    // started interacting with this view. Its eventual ranking must not move
    // the post under their eye.
    feedInteractionRevisionRef.current += 1;
    // Instant cross-view optimistic sync across Home Feed AND Profile Posts
    const patchList = (list: Post[]) =>
      list.map((p) => {
        if (p.id !== postId) return p;
        if (action === "like") {
          const nextLiked = !p.liked;
          const nextCount = Math.max(0, Number(p.like_count || 0) + (nextLiked ? 1 : -1));
          const curLikers = (p.recent_likers || []).filter((n) => n !== me.display_name);
          const nextLikers = nextLiked ? [me.display_name, ...curLikers].slice(0, 2) : curLikers;
          return { ...p, liked: nextLiked, like_count: nextCount, recent_likers: nextLikers };
        }
        if (action === "repost") {
          const nextRep = !p.reposted;
          return { ...p, reposted: nextRep, repost_count: Math.max(0, Number(p.repost_count || 0) + (nextRep ? 1 : -1)) };
        }
        if (action === "bookmark") {
          return { ...p, bookmarked: !p.bookmarked };
        }
        return p;
      });

    if (action !== "vote") {
      setPosts(patchList);
      setProfilePosts(patchList);
    }

    const rollback = () => {
      setPosts((cur) => cur.map((p) => (p.id === postId ? patchList([p])[0] : p)));
      setProfilePosts((cur) => cur.map((p) => (p.id === postId ? patchList([p])[0] : p)));
    };
    let res: Response;
    try {
      res = await fetch(`/api/posts/${postId}/interact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, optionId }),
      });
    } catch {
      // The optimistic patch above already moved the UI; without a rollback a
      // dropped request would leave the button claiming a state the server
      // never recorded — the tap looks like it worked, then silently unworks
      // on the next reload. And it must SAY so for every action: a heart that
      // quietly un-fills reads as the tap being ignored.
      if (action !== "vote") rollback();
      showToast(
        action === "like"
          ? "Couldn't like — check your connection"
          : action === "bookmark"
            ? "Couldn't save — check your connection"
            : action === "vote"
              ? "Vote didn't go through — check your connection"
              : "Repost failed — check your connection"
      );
      return;
    }
    if (!res.ok) {
      if (action !== "vote") rollback();
      const msg = await res.json().catch(() => null);
      showToast(
        typeof msg?.error === "string" && msg.error
          ? msg.error
          : action === "like"
            ? "Couldn't like — try again"
            : action === "bookmark"
              ? "Couldn't save — try again"
              : action === "vote"
                ? "Vote didn't go through — try again"
                : "Repost failed — try again"
      );
      return;
    }
    if (action === "vote") {
      void loadFeed();
      if (view === "profile" && profileUsername) void loadProfile(profileUsername);
      return;
    }
    const data = (await res.json().catch(() => null)) as { active?: unknown } | null;
    const active = typeof data?.active === "boolean" ? data.active : null;
    if (active !== null) {
      // Settle on the server's authoritative toggle state. The optimistic
      // patch is a guess: a request that died in transit may still have
      // landed, and a rapid second tap compounds the guess — `{ active }`
      // ends the doubt for like, repost and bookmark alike.
      const reconcile = (list: Post[]) =>
        list.map((p) => {
          if (p.id !== postId) return p;
          if (action === "like") {
            if (Boolean(p.liked) === active) return p;
            return {
              ...p,
              liked: active,
              like_count: Math.max(0, Number(p.like_count || 0) + (active ? 1 : -1)),
            };
          }
          if (action === "repost") {
            if (Boolean(p.reposted) === active) return p;
            return {
              ...p,
              reposted: active,
              repost_count: Math.max(0, Number(p.repost_count || 0) + (active ? 1 : -1)),
            };
          }
          if (action === "bookmark") {
            return Boolean(p.bookmarked) === active ? p : { ...p, bookmarked: active };
          }
          return p;
        });
      setPosts(reconcile);
      setProfilePosts(reconcile);
    }
    if (action === "repost") {
      // Say what the tap actually did: the post now travels to followers, and
      // it is listed on the reposter's profile Reposts tab.
      const nowReposted = active ?? true;
      showToast(nowReposted ? "Reposted to your followers" : "Repost removed");
      // On my own Reposts tab an undone repost leaves the list at once: the
      // card must not linger there offering a fresh "Repost" on what was my
      // repost a moment ago — you cannot repost your repost.
      if (
        !nowReposted &&
        view === "profile" &&
        profileTab === "reposts" &&
        me &&
        profileUsername &&
        me.username.toLowerCase() === profileUsername.toLowerCase()
      ) {
        setProfilePosts((cur) => cur.filter((p) => p.id !== postId));
      }
    }
  };

  const handleDeletePost = async (post: Post) => {
    // Irreversible — the post goes, and its comments and media with it — so it
    // asks in the app's own sheet. It used to fire on the first tap of the menu.
    // This is only ever the author deleting their own post: the one thing in
    // this menu that a member does to a member is a member's own doing.
    const ok = await confirm({
      title: "Delete this post?",
      body: "It disappears for everyone who can see it, along with its comments and media. This cannot be undone.",
      confirmLabel: "Delete",
      cancelLabel: "Keep it",
      tone: "danger",
      icon: <Trash2 className="w-5 h-5" />,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/posts/${post.id}`, { method: "DELETE" });
      if (res.ok) {
        showToast("Post deleted");
        setPosts((prev) => prev.filter((p) => p.id !== post.id));
        setProfilePosts((prev) => prev.filter((p) => p.id !== post.id));
      } else {
        showToast("Could not delete the post");
      }
    } catch {
      showToast("Check your connection and try again");
    }
  };

  // Pinning is the Circle owner's curation of their own room. The pin route
  // re-checks ownership server-side (`can_pin` on the post is only the
  // door), and the act is reversible and silent — nothing is removed from
  // anyone and nobody is notified — so no confirm sheet: fire, patch the
  // card's state, toast. The post takes its place at the top of the Circle
  // feed on the next load of that feed.
  const handlePinPost = async (post: Post) => {
    const pinning = Number(post.is_pinned || 0) !== 1;
    try {
      const res = await fetch(`/api/posts/${post.id}/pin`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pinned: pinning }),
      });
      const data = (await res.json().catch(() => ({}))) as { pinned?: boolean; pinned_at?: number; error?: string };
      if (res.ok) {
        const patch = (prev: Post[]) =>
          prev.map((p) =>
            p.id === post.id ? { ...p, is_pinned: data.pinned ? 1 : 0, pinned_at: Number(data.pinned_at || 0) } : p
          );
        setPosts(patch);
        setProfilePosts(patch);
        showToast(data.pinned ? "Pinned to the top of the Circle" : "Post unpinned");
      } else {
        showToast(data.error || "Could not update the pin");
      }
    } catch {
      showToast("Check your connection and try again");
    }
  };

  // ── Moderation, where moderation belongs ──────────────────────────────────
  // Taking somebody's content down is a staff act, so it is offered only in the
  // admin console, on the report that asked for it — never in the member menu
  // that a person opens while scrolling as themselves. Before this existed the
  // console could only *resolve* a report: the queue closed, the post stayed up,
  // and the capability that reports.act promises ("Action reports & remove
  // content") had no way to be honoured except from a member surface.
  // ── Flagging: what replaced deletion for posts ────────────────────────────
  // A moderator no longer deletes a post from the console. They flag it: the
  // post leaves every audience surface at once, stays visible to its author on
  // their own profile, and the author gets a week to delete it themselves before
  // the clock does. The report's own reason becomes the reason the author is
  // shown, so the complaint that reached the panel is the complaint the author
  // answers — nothing is lost in the handover.
  //
  // Reversible, so it follows the app's own rule for reversible acts: no
  // dialogue, act, then Undo in the toast. Unflagging puts the post back exactly
  // where it was, for everyone, immediately.
  const handleFlagReported = async (r: Record<string, unknown>) => {
    const targetId = String(r.target_id || "");
    const reason = String(r.reason || "").trim().slice(0, 200);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "flag_content", target_type: "post", target_id: targetId, reason }),
      });
      if (!res.ok) {
        showToast(res.status === 404 ? "That post is already gone" : "Could not flag the post");
        void loadAdmin();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { deadline?: number };
      const deadline = Number(data.deadline || 0);
      const when = deadline
        ? new Date(deadline).toLocaleDateString(undefined, { day: "numeric", month: "short" })
        : "a week";
      showToast(
        data.deadline && !reason
          ? `Post flagged — the author has until ${when} to delete it`
          : `Post flagged — hidden from everyone but its author until ${when}`,
        {
          action: {
            label: "Undo",
            onClick: () => {
              void (async () => {
                try {
                  const back = await fetch("/api/admin", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "unflag_content", target_type: "post", target_id: targetId }),
                  });
                  showToast(back.ok ? "Undone — the post is back for everyone" : "Could not undo the flag");
                } catch {
                  showToast("Check your connection and try again");
                }
                void loadAdmin();
              })();
            },
          },
        }
      );
      void loadAdmin();
    } catch {
      showToast("Check your connection and try again");
    }
  };

  const handleRemoveReported = async (r: Record<string, unknown>) => {
    // The console's report rows arrive as untyped records straight from the
    // API, so the two fields that decide anything are coerced here and the
    // route re-checks them server-side — the client's guess is never the guard.
    const targetType = String(r.target_type || "post");
    const targetId = String(r.target_id || "");
    const kind =
      targetType === "comment"
        ? "comment"
        : targetType === "message"
          ? "message"
          : targetType === "media"
            ? "media"
            : targetType === "conversation"
              ? "conversation"
              : "post";
    const ok = await confirm({
      title: `Remove this ${kind}?`,
      body: `You are taking the reported ${kind} down for everyone, as a moderator. It cannot be undone from here, and the removal is recorded against your account in the audit log.`,
      confirmLabel: `Remove ${kind}`,
      cancelLabel: "Leave it up",
      tone: "danger",
      icon: <ShieldAlert className="w-5 h-5" />,
    });
    if (!ok) return;
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove_content", target_type: targetType, target_id: targetId }),
      });
      if (res.status === 404) {
        showToast("Already gone — you can resolve the report");
      } else if (res.ok) {
        showToast(`${kind.charAt(0).toUpperCase()}${kind.slice(1)} removed`);
      } else {
        showToast("Could not remove it");
      }
      void loadAdmin();
    } catch {
      showToast("Check your connection and try again");
    }
  };

  const handleReport = async (targetType: string, targetId: string) => {
    if (!me) {
      setAuthModal("login");
      return;
    }
    // The reason is collected in the app's own sheet, not a browser prompt —
    // and minLength means an empty report cannot be filed by an accidental tap.
    const reason = await promptText({
      title: "Report this to moderators?",
      body: "Tell us what is wrong. Reports are private — the person you are reporting is never told.",
      confirmLabel: "Send report",
      cancelLabel: "Not now",
      tone: "warn",
      field: { label: "Reason", placeholder: "spam, harassment, scam, harmful", minLength: 3 },
    });
    if (!reason) return;
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target_type: targetType, target_id: targetId, reason }),
      });
      if (res.ok) showToast("Report submitted to moderators. Thank you.");
      else showToast("Could not submit the report");
    } catch {
      showToast("Check your connection and try again");
    }
  };

  // Comments live in their own sheet (Instagram-style); the feed only shows one preview line
  const openComments = (post: Post) => {
    setCommentsPost(post);
  };

  const openProfile = (username: string) => {
    if (typeof window !== "undefined") {
      profileReturnScrollRef.current = { view, scrollY: window.scrollY };
    }
    setProfileUsername(username);
    setView("profile");
  };

  // Shared profile links (/?u=<username>, from QR codes or /u/<username>)
  useEffect(() => {
    if (!me || typeof window === "undefined") return;
    const u = new URLSearchParams(window.location.search).get("u")?.trim().replace(/^@/, "");
    if (!u) return;
    setProfileUsername(u);
    setView("profile");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  /**
   * Where a notification tap lands. Pushes and local alerts carry deep links
   * (/?chat=<id>, /?post=<id>); this routes them both on a cold load and over
   * the service worker's click channel when the app is already open — without
   * the channel, tapping a chat notification on a focused app just sat on
   * whatever view happened to be open.
   */
  const routeNotificationLink = useCallback(
    async (search: string) => {
      if (!me) return;
      const params = new URLSearchParams(search);
      const chatId = (params.get("chat") || "").trim();
      if (chatId) {
        const messageId = (params.get("message") || "").trim() || null;
        setChatNotificationTarget({
          conversationId: chatId,
          messageId,
          requestId: ++chatNotificationRequestRef.current,
          loadComplete: false,
        });
        setActiveConvId(chatId);
        setView("messages");
        return;
      }
      setChatNotificationTarget(null);
      if (params.get("circles") === "1") {
        setCircleRequestDeepLink((params.get("circleRequest") || "").trim());
        setActiveCommunityId(null);
        setActiveHashtag(null);
        setView("communities");
        return;
      }
      const postId = (params.get("post") || "").trim();
      if (postId) {
        try {
          const res = await fetchWithTimeout(`/api/posts/${encodeURIComponent(postId)}`);
          if (!res.ok) {
            showToast("That post is no longer available");
            return;
          }
          const d = await res.json();
          if (d.post) openComments(d.post);
        } catch {
          showToast("Could not open that post");
        }
        return;
      }
      const uParam = (params.get("u") || "").trim().replace(/^@/, "");
      if (uParam) {
        setProfileUsername(uParam);
        setView("profile");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me?.id]
  );

  // Cold load: one-shot routing of a notification deep link in the address bar.
  const notifLinkHandledRef = useRef(false);
  useEffect(() => {
    if (!me || typeof window === "undefined" || notifLinkHandledRef.current) return;
    const search = window.location.search;
    if (!/[?&](chat|post|circles)=/.test(search)) return;
    notifLinkHandledRef.current = true;
    void routeNotificationLink(search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id]);

  // Warm app: the service worker posts the tap target after focusing us.
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    const onMsg = (event: MessageEvent) => {
      const d = event.data as { type?: string; url?: string } | null;
      if (!d || d.type !== "elsku-notification-click" || !d.url) return;
      try {
        const u = new URL(d.url, window.location.origin);
        if (u.origin !== window.location.origin) return;
        void routeNotificationLink(u.search);
      } catch {
        // A malformed URL is not worth crashing a click handler over.
      }
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, [routeNotificationLink]);

  useEffect(() => {
    if (
      chatNotificationTarget &&
      (view !== "messages" || activeConvId !== chatNotificationTarget.conversationId)
    ) {
      setChatNotificationTarget(null);
    }
  }, [view, activeConvId, chatNotificationTarget]);

  const startChat = async (username: string) => {
    if (!me) {
      setAuthModal("login");
      return;
    }
    let data: { id?: string; error?: string };
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      });
      data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok) {
        showToast(data.error || "Cannot start conversation");
        return;
      }
    } catch {
      showToast("Check your connection and try again");
      return;
    }
    if (!data.id) {
      showToast("Cannot start conversation");
      return;
    }
    setActiveConvId(data.id);
    setView("messages");
    void loadConversations({ force: true });
  };

  // No colour class here on purpose: the frame's colours come from
  // `.elsku-app-frame` in globals.css, which keys off the `data-elsku-theme` attribute
  // the pre-paint script already set. Painting the colour from a class would mean the
  // server had to guess the theme, and it painted light — the refresh flash this
  // replaced. `transition-colors` smooths the *live* toggle (light→dark in Settings),
  // where a transition is a deliberate animation rather than a correction.
  const bgMain = "elsku-app-frame";
  // Blocking consent gate: a signed-in account that has not accepted the current
  // terms+privacy pair sees this instead of the app.
  const needsPolicyAcceptance = Boolean(
    me && policyVersion && String(me.policy_accepted_version || "") !== policyVersion
  );
  const cardBg = "bg-white border-zinc-200 dark:bg-zinc-900/90 dark:border-zinc-800";
  const subtleText = "text-zinc-500 dark:text-zinc-400";
  const inputBg = "bg-zinc-100 border-zinc-300 text-zinc-900 placeholder-zinc-500 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100 dark:placeholder-zinc-500";

  const renderPostCard = (post: Post) => {
    const isCirclePost = Boolean(post.community_id);
    const attachedTipCents = Number(post.tip_amount_cents || 0);
    const postIdentityName = isCirclePost ? post.community_name || "Circle" : post.author_name;
    const postIdentityAvatar = isCirclePost ? post.community_avatar || undefined : post.author_avatar;
    return (
    <article key={post.id} className={`post-card-opt rounded-2xl border p-4 transition ${cardBg}`}>
      {/* A flagged post reaches this card for exactly one person: its author, on
          their own profile — the server serves it to nobody else and nowhere
          else. The notice is the whole ask, so it leads the card rather than
          sitting at the bottom of it: the reason, who can still see it, the
          date it becomes final, and the delete one tap away. */}
      {me?.id === post.author_id && Number(post.flagged_at || 0) > 0 ? (
        <FlaggedNotice
          flaggedAt={Number(post.flagged_at)}
          reason={post.flag_reason || ""}
          onDelete={() => void handleDeletePost(post)}
        />
      ) : null}
      {post.repost_by_name ? (
        <button
          onClick={() => post.repost_by_username && openProfile(post.repost_by_username)}
          className={`flex items-center gap-1.5 text-xs ${subtleText} hover:text-emerald-400 transition mb-1.5`}
        >
          <Repeat2 className="w-3.5 h-3.5" />
          <span className="font-medium truncate">
            {me && post.repost_by_username === me.username ? "You" : post.repost_by_name} reposted
          </span>
        </button>
      ) : null}
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          aria-label={isCirclePost ? `Open ${postIdentityName} Circle profile` : `Open @${post.author_username} profile`}
          onClick={() => isCirclePost ? openCircleProfileFromPost(post) : openProfile(post.author_username)}
          className="flex items-center gap-3 text-left group"
        >
          <Avatar name={postIdentityName} url={postIdentityAvatar} />
          <div>
            <div className="flex items-center gap-1.5 font-semibold text-sm group-hover:underline">
              <span>{postIdentityName}</span>
              {!isCirclePost && post.author_verified ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : null}
            </div>
            <div className={`text-xs ${subtleText}`}>
              {isCirclePost ? "Circle" : `@${post.author_username}`} · {timeAgo(post.created_at)}
              {isCirclePost && Number(post.is_pinned || 0) === 1 && (
                <span className="ml-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">
                  <Pin className="w-3 h-3" /> Pinned
                </span>
              )}
              {!isCirclePost && post.community_name && (
                <span className="ml-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">
                  {post.community_name}
                </span>
              )}
            </div>
          </div>
        </button>
        <div className="relative">
          <button
            onClick={() => setOpenPostMenuId((cur) => (cur === post.id ? null : post.id))}
            title="Post options"
            className={`p-1.5 rounded-lg hover:bg-zinc-800/50 ${subtleText}`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
          {/* The options for this post. On a phone this is a sheet rising from
              the bottom edge — full width, 52px rows, a scrim and three ways
              out — not a desktop popover floating over the photo. */}
          <ActionSheet
            open={openPostMenuId === post.id}
            onClose={() => setOpenPostMenuId(null)}
            label="Post options"
            title="Post options"
            subtitle={isCirclePost ? `${postIdentityName} Circle profile` : `@${post.author_username}`}
            items={[
              {
                id: "copy",
                label: "Copy link",
                icon: <Share2 className="w-5 h-5" />,
                onSelect: () => {
                  navigator.clipboard?.writeText(`${window.location.origin}/?post=${post.id}`);
                  showToast("Post link copied!");
                },
              },
              {
                id: "view",
                label: isCirclePost ? `View ${postIdentityName} profile` : `View @${post.author_username}`,
                icon: isCirclePost ? <Users className="w-5 h-5" /> : <UserIcon className="w-5 h-5" />,
                onSelect: () => isCirclePost ? openCircleProfileFromPost(post) : openProfile(post.author_username),
              },
              // Delete is the author's own housekeeping, so the gate is the
              // author and nothing else. There used to be a second row here
              // for someone holding reports.act — first as the author's
              // identical twin, then fenced under a "Moderation" header — and
              // both were wrong: a menu a person reaches by scrolling the feed
              // and tapping three dots is not where staff power belongs.
              // Moderation acts live in the admin panel (see
              // handleRemoveReported), where the person using them knows which
              // hat they are wearing. The server still enforces the capability
              // on DELETE /api/posts/[id]; the client simply stops offering it
              // from a member surface.
              ...(me?.id === post.author_id
                ? [
                    {
                      id: "delete",
                      label: "Delete post",
                      tone: "destructive" as const,
                      icon: <Trash2 className="w-5 h-5" />,
                      onSelect: () => handleDeletePost(post),
                    },
                  ]
                : []),
              ...(me?.id === post.author_id
                ? [
                    {
                      id: "edit",
                      label: "Edit post",
                      tone: "accent" as const,
                      icon: <Pencil className="w-5 h-5" />,
                      onSelect: () => setEditingPost({ id: post.id, content: post.content }),
                    },
                  ]
                : []),
              // Pinning, the Circle owner's one editorial power over their own
              // room — in this sheet because the owner asked for it there
              // (2026-12-30). It arranges the owner's Circle page and removes
              // nothing from anyone; can_pin is server-computed ownership and
              // the pin route re-checks it before touching the post.
              ...(post.can_pin
                ? [
                    {
                      id: "pin",
                      label: Number(post.is_pinned || 0) === 1 ? "Unpin post" : "Pin to top of Circle",
                      tone: "accent" as const,
                      icon: <Pin className="w-5 h-5" />,
                      onSelect: () => void handlePinPost(post),
                    },
                  ]
                : []),
              // Everything below only exists on somebody ELSE's post — the
              // gate is the point, and tests/intelligence-surface.mjs pins it.
              ...(me?.id !== post.author_id
                ? [
                    // Circle posts carry their tip on the post itself (the
                    // Tip chip) — "see it on the post, not in options". The
                    // menu door remains for regular posts only.
                    ...(post.community_id
                      ? []
                      : [
                          {
                            id: "tip",
                            label: "Tip creator ($)",
                            tone: "accent" as const,
                            icon: <Banknote className="w-5 h-5" />,
                            onSelect: () => {
                              if (me) {
                                setTipModal({ recipientId: post.author_id, username: post.author_username, postId: post.id });
                              } else {
                                setAuthModal("login");
                              }
                            },
                          },
                        ]),
                    {
                      id: "see-less",
                      label: "See less like this",
                      icon: <EyeOff className="w-5 h-5" />,
                      testMarker: "data-see-less",
                      onSelect: () => void seeLessLikeThis(post.id, post.author_name),
                    },
                    {
                      id: "report",
                      label: "Report post",
                      tone: "warn" as const,
                      icon: <Flag className="w-5 h-5" />,
                      onSelect: () => handleReport("post", post.id),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </div>

      {post.why ? (
        <div
          data-post-why
          className={`mt-1.5 mb-0.5 flex items-center gap-1.5 text-[11px] ${subtleText}`}
        >
          <Sparkles className="w-3 h-3 shrink-0 text-emerald-500/80" />
          <span>{post.why}</span>
        </div>
      ) : null}

      {post.content && (() => {
        const urlRegex = /(https?:\/\/[^\s<]+|www\.[^\s<]+)/i;
        const firstUrlMatch = post.content.match(urlRegex);
        const firstRawUrl = firstUrlMatch ? firstUrlMatch[0].replace(/[.,!?;:)\]]+$/, "") : null;
        const firstHref = firstRawUrl
          ? /^https?:\/\//i.test(firstRawUrl)
            ? firstRawUrl
            : `https://${firstRawUrl}`
          : null;
        let firstHost = "";
        if (firstHref) {
          try {
            firstHost = new URL(firstHref).hostname.replace(/^www\./, "");
          } catch {}
        }

        return (
          <>
            <SeeMoreText className="mt-3 text-sm leading-relaxed whitespace-pre-wrap break-words" lines={5}>
              {post.content.split(/(#[a-zA-Z0-9_]+|https?:\/\/[^\s<]+|www\.[^\s<]+)/gi).map((part, i) => {
                if (part.startsWith("#")) {
                  return (
                    <button
                      key={i}
                      onClick={() => {
                        setActiveCommunityId(null);
                        setActiveCircle(null);
                        setActiveHashtag(part.slice(1));
                        if (homeTab === "circles") {
                          setHomeTab("foryou");
                          setFeedTab("foryou");
                        }
                        setView("home");
                      }}
                      className="text-emerald-400 hover:underline font-medium"
                    >
                      {part}
                    </button>
                  );
                }
                if (/^(https?:\/\/|www\.)/i.test(part)) {
                  const clean = part.replace(/[.,!?;:)\]]+$/, "");
                  const trailing = part.slice(clean.length);
                  const href = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
                  return (
                    <React.Fragment key={i}>
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="text-sky-400 hover:underline break-all"
                      >
                        {clean}
                      </a>
                      {trailing}
                    </React.Fragment>
                  );
                }
                return <React.Fragment key={i}>{part}</React.Fragment>;
              })}
            </SeeMoreText>
            {firstHref && firstHost && (
              <a
                href={firstHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className={`mt-2.5 flex items-center gap-3 rounded-xl border px-3 py-2.5 transition ${
                  "border-zinc-200 bg-zinc-50 hover:bg-zinc-100 dark:border-[#222e35] dark:bg-[#0b141a]/70 dark:hover:bg-[#1f2c34]"
                }`}
              >
                <div className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold truncate">{firstHost}</div>
                  <div className={`text-[11px] truncate ${subtleText}`}>{firstRawUrl}</div>
                </div>
                <span className="text-[11px] font-semibold text-emerald-400 shrink-0">Open ↗</span>
              </a>
            )}
          </>
        );
      })()}

      {/* Paid-boost chrome: this post is here because its author paid to promote
          it, and the reader is entitled to know that before judging it as a
          recommendation. Only the feed marks `promoted`, and only where the boost
          actually bought the placement. */}
      {post.promoted && !post.is_ad ? <PromotedPostStrip /> : null}

      {/* Sponsored (house ad) chrome for ad posts, e.g. branded polls */}
      {post.is_ad && post.ad_campaign_id ? (
        <>
          <AdImpressionPing campaignId={post.ad_campaign_id} postId={post.id} />
          <SponsoredPostStrip postId={post.id} campaignId={post.ad_campaign_id} />
        </>
      ) : null}

      {/* Media rendering (Data-Saver aware) — in a RESERVED box: the stage
          holds the exact aspect ratio from the ledger so the card never
          renders as text-only and then grows under the thumb. */}
      {post.media_url && (
        <div className="mt-3 rounded-xl overflow-hidden border border-zinc-800/60">
          {post.media && post.media.length > 1 ? (
            <>
              {/* A row of photos with edges: counter, dots, snap — and every
                  slide one tap from the whole image. */}
              <Carousel
                slides={post.media}
                dataSaver={dataSaver}
                onOpen={(i) => setPhotoViewer({ slides: post.media || [], index: i })}
              />
              {post.media_mime.startsWith("image/") ? <ImageBannerAd postId={post.id} /> : null}
            </>
          ) : (
            <PostMedia
              url={post.media_url}
              mime={post.media_mime}
              alt={post.media_alt}
              width={post.media_width}
              height={post.media_height}
              bgColor={post.media_bg_color}
              lqip={post.media_lqip}
              views={Number(post.video_views) || 0}
              viewPostId={post.id}
              heal={me?.id === post.author_id}
              dataSaver={dataSaver}
              onOpen={
                post.media_mime.startsWith("image/")
                  ? () =>
                      setPhotoViewer({
                        slides:
                          post.media && post.media.length > 0
                            ? post.media
                            : [
                                {
                                  position: 0,
                                  url: post.media_url,
                                  mime: post.media_mime,
                                  width: post.media_width || 0,
                                  height: post.media_height || 0,
                                  bg_color: post.media_bg_color || "",
                                  lqip: post.media_lqip || "",
                                },
                              ],
                        index: 0,
                      })
                  : undefined
              }
              imageAddon={post.media_mime.startsWith("image/") ? <ImageBannerAd postId={post.id} /> : null}
              videoFrame={(vp) => <VideoAdFrame postId={post.id} videoProps={vp} />}
              audioFrame={<AudioAdFrame postId={post.id} url={post.media_url} />}
            />
          )}
        </div>
      )}

      {/* Poll rendering */}
      {post.poll && (
        <div className="mt-3 space-y-2">
          {post.poll.options.map((opt) => {
            const pct = post.poll!.total_votes > 0 ? Math.round((opt.votes / post.poll!.total_votes) * 100) : 0;
            const selected = post.poll!.my_vote === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => handleInteract(post.id, "vote", opt.id)}
                className={`w-full relative overflow-hidden rounded-xl border px-3.5 py-2.5 text-left text-sm transition ${
                  selected ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700"
                }`}
              >
                <div
                  className="absolute inset-y-0 left-0 bg-emerald-500/20 transition-all"
                  style={{ width: `${pct}%` }}
                />
                <div className="relative flex justify-between items-center">
                  <span className="font-medium">{opt.label}</span>
                  <span className={`text-xs ${subtleText}`}>{pct}%</span>
                </div>
              </button>
            );
          })}
          <div className={`text-xs ${subtleText}`}>{post.poll.total_votes} votes</div>
        </div>
      )}

      {/* Circle posts carry their tip here, on the post — every Circle post
          shows it to readers whether or not a jar is attached ("Tip $5" with
          one, a plain "Tip" without, opening the sheet at the usual default).
          The author sees their own jar as a label, never a button to tip
          themselves, and the options menu keeps no tip door for Circle
          posts: this chip is the door. */}
      {post.community_id ? (
        me && me.id === post.author_id ? (
          attachedTipCents > 0 ? (
            <div className="mt-2 flex">
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-500"
                aria-label={`Attached tip ${fmtUsd(attachedTipCents)}`}
              >
                <Banknote className="w-3.5 h-3.5" aria-hidden="true" /> Tip {fmtUsd(attachedTipCents)} attached
              </span>
            </div>
          ) : null
        ) : (
          <div className="mt-2 flex">
            <button
              type="button"
              onClick={() => {
                if (me) {
                  setTipAmount(Math.max(attachedTipCents, 500));
                  setTipModal({ recipientId: post.author_id, username: post.author_username, postId: post.id });
                } else {
                  setAuthModal("login");
                }
              }}
              aria-label={attachedTipCents > 0 ? `Tip ${fmtUsd(attachedTipCents)} on this post` : "Tip the author of this post"}
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-500 transition hover:bg-amber-500/20"
            >
              <Banknote className="w-3.5 h-3.5" aria-hidden="true" /> {attachedTipCents > 0 ? `Tip ${fmtUsd(attachedTipCents)}` : "Tip"}
            </button>
          </div>
        )
      ) : null}

      {/* Action bar */}
      <div className={`mt-3 pt-2.5 border-t ${"border-zinc-100 dark:border-zinc-800/80"} flex items-center justify-between text-xs ${subtleText}`}>
        <button
          onClick={() => handleInteract(post.id, "like")}
          className={`flex items-center gap-1.5 px-2 py-1 rounded-lg transition ${
            post.liked ? "text-rose-500 bg-rose-500/10" : "hover:bg-zinc-800/40"
          }`}
        >
          <Heart className={`w-4 h-4 ${post.liked ? "fill-rose-500" : ""}`} />
          <span>{post.like_count}</span>
        </button>

        <button
          onClick={() => openComments(post)}
          className="flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-zinc-800/40 transition"
        >
          <MessageCircle className="w-4 h-4" />
          <span>{post.comment_count}</span>
        </button>

        {/* Circle posts carry no repost action at all (2027-01-01): no
            button, no count. The one exception is undoing a repost made
            before the removal, so it does not strand in the Reposts tab. */}
        {post.community_id && !post.reposted ? null : me && post.author_id === me.id ? (
          // Your own post carries no repost action at all — the count other
          // people gave it stays visible, but there is nothing to tap. (The
          // API refuses it too: 409, pinned in tests/feed-pagination.mjs.)
          <span
            className={`flex items-center gap-1.5 px-2 py-1 ${subtleText}`}
            aria-label={`Reposted ${post.repost_count} ${post.repost_count === 1 ? "time" : "times"}`}
            title="Reposts of your post"
          >
            <Repeat2 className="w-4 h-4" />
            <span>{post.repost_count}</span>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => handleInteract(post.id, "repost")}
            aria-label={post.reposted ? "Undo repost" : "Repost"}
            aria-pressed={post.reposted}
            title={post.reposted ? "Undo repost" : "Repost"}
            className={`flex items-center gap-1.5 px-2 py-1 rounded-lg transition ${
              post.reposted ? "text-emerald-400 bg-emerald-500/10" : "hover:bg-zinc-800/40"
            }`}
          >
            <Repeat2 className="w-4 h-4" />
            <span>{post.repost_count}</span>
          </button>
        )}

        <button
          onClick={() => handleInteract(post.id, "bookmark")}
          className={`flex items-center gap-1.5 px-2 py-1 rounded-lg transition ${
            post.bookmarked ? "text-emerald-400 bg-emerald-500/10" : "hover:bg-zinc-800/40"
          }`}
        >
          <Bookmark className={`w-4 h-4 ${post.bookmarked ? "fill-emerald-400" : ""}`} />
        </button>

        {view === "profile" && me && me.id === post.author_id && (
          <button
            onClick={() => {
              setBoostTier("72h");
              setBoostLocations("");
              setBoostInterests("");
              setBoostAudience("all");
              setBoostModalPostId(post.id);
            }}
            disabled={paying}
            className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 transition disabled:opacity-60"
            title="Boost for 72h from your Elsku Wallet"
          >
            Boost $1
          </button>
        )}

        <button
          onClick={() => setSharePost(post)}
          className="flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-zinc-800/40 transition"
          title="Share post"
        >
          <Share2 className="w-4 h-4" />
        </button>
      </div>

      {/* Social Proof Like Summary ("Liked by Chi Chi, Oge and 2k others") */}
      {Number(post.like_count || 0) > 0 && (() => {
        const count = Number(post.like_count || 0);
        // Your own like reads as "You", and leads the line: it is the one like
        // on the post you already know about, and "Azani John Egbune liked
        // this post" beneath your own filled heart is the app narrating you
        // back to yourself. The server sends display names only, so the
        // substitution happens here — on the loaded list and on the
        // optimistically patched one alike.
        const rawLikers = post.recent_likers || [];
        const likers = [
          ...(me && rawLikers.includes(me.display_name) ? ["You"] : []),
          ...rawLikers.filter((n) => !(me && n === me.display_name)),
        ];
        const fmt = (n: number) => (n >= 1000000 ? `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));
        let summary = `${fmt(count)} ${count === 1 ? "person" : "people"} liked this post`;
        if (likers.length === 1 && count === 1) {
          summary = `${likers[0]} liked this post`;
        } else if (likers.length >= 2 && count === 2) {
          summary = `${likers[0]} and ${likers[1]} liked this post`;
        } else if (likers.length >= 2 && count > 2) {
          const others = count - 2;
          summary = `${likers[0]}, ${likers[1]} and ${fmt(others)} ${others === 1 ? "other" : "others"} liked this post`;
        } else if (likers.length === 1 && count > 1) {
          const others = count - 1;
          summary = `${likers[0]} and ${fmt(others)} ${others === 1 ? "other" : "others"} liked this post`;
        }
        return (
          <div className={`mt-2 text-[11px] flex items-center gap-1.5 ${subtleText}`}>
            <Heart className="w-3 h-3 text-rose-400 fill-rose-400 shrink-0" />
            <span className="truncate">{summary}</span>
          </div>
        );
      })()}

      {/* One comment preview under the post — the full thread lives in the comments sheet */}
      {Number(post.comment_count || 0) > 0 && (
        <div className={`mt-2 pt-2 border-t space-y-1 ${"border-zinc-200 dark:border-zinc-800"}`}>
          {Number(post.comment_count) > 1 && (
            <button
              type="button"
              onClick={() => openComments(post)}
              className={`text-[11px] font-semibold ${subtleText} hover:text-emerald-400`}
            >
              View all {post.comment_count} comments
            </button>
          )}
          {post.latest_comment && (
            <button
              type="button"
              onClick={() => openComments(post)}
              className="w-full text-left text-xs leading-snug line-clamp-2"
            >
              <span className="font-bold">{post.latest_comment_username || post.latest_comment_name || "someone"}</span>{" "}
              <span className={"text-zinc-700 dark:text-zinc-300"}>{post.latest_comment}</span>
            </button>
          )}
        </div>
      )}
    </article>
    );
  };

  const composerCircleTitle = composerCircleName || (activeCommunityId === activeCircle?.id ? activeCircle.name : "") || "Circle";
  const composerCircleIsHybrid = composerCircleType === "hybrid" ||
    (activeCommunityId === activeCircle?.id && activeCircle?.visibility === "hybrid");
  const captureCircleDirectoryScroll = (circleId: string) => {
    if (view === "circle-feed" || typeof window === "undefined") return;
    circleDirectoryScrollYRef.current = window.scrollY;
    circleDirectoryTargetIdRef.current = `circle-card-${circleId}`;
    circleDirectoryRestorePendingRef.current = false;
  };
  const restoreCircleDirectoryScroll = useCallback(() => {
    if (!circleDirectoryRestorePendingRef.current) return;
    const savedY = circleDirectoryScrollYRef.current;
    const targetId = circleDirectoryTargetIdRef.current;
    if ((savedY === null && !targetId) || typeof window === "undefined") {
      circleDirectoryRestorePendingRef.current = false;
      circleDirectoryScrollYRef.current = null;
      circleDirectoryTargetIdRef.current = null;
      return;
    }
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (!circleDirectoryRestorePendingRef.current) return;
        const targetCard = targetId ? document.getElementById(targetId) : null;
        if (targetCard) targetCard.scrollIntoView({ block: "center" });
        else if (savedY !== null) window.scrollTo(0, savedY);
        circleDirectoryRestorePendingRef.current = false;
        circleDirectoryScrollYRef.current = null;
        circleDirectoryTargetIdRef.current = null;
      });
    });
  }, []);
  const openCircleFeed = (circle: Community) => {
    captureCircleDirectoryScroll(circle.id);
    setActiveCommunityId(circle.id);
    setActiveCircle(circle);
    setActiveHashtag(null);
    setComposerCircleName(circle.name);
    setComposerCircleType(circle.visibility || "public");
    setComposerCircleVisibility("members");
    setFeedTab("foryou");
    setView("circle-feed");
    // The directory and the feed share one window scroll: opening a feed
    // from a card deep in the list must land at the feed's header, not at
    // the directory's scroll depth (2027-01-01 — the reader had to hunt
    // upward for the back button). The saved directory position above is
    // captured first and untouched: goBack still restores it.
    window.scrollTo({ top: 0 });
  };
  const leaveActiveCircle = async () => {
    const circle = activeCircle;
    if (!me) {
      setAuthModal("login");
      return;
    }
    if (!circle?.is_member || circle.owner_id === me.id || leavingCircleId) return;
    setLeavingCircleId(circle.id);
    try {
      const confirmed = await confirm({
        title: `Leave ${circle.name}?`,
        body: "You’ll lose access to member-only posts and discussions. If this Circle requires approval or an invitation, rejoining may not be immediate.",
        confirmLabel: "Leave Circle",
        cancelLabel: "Stay",
        tone: "warn",
        icon: <LogOut className="h-5 w-5" />,
      });
      if (!confirmed) return;
      const response = await fetch(`/api/communities/${encodeURIComponent(circle.id)}/join`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "leave" }),
      });
      const data = (await response.json().catch(() => ({}))) as { joined?: boolean; error?: string };
      if (!response.ok) {
        showToast(data.error || "Could not leave this Circle.");
        return;
      }
      if (data.joined) {
        showToast("Your Circle membership is still active. Please try again.");
        return;
      }
      showToast(`You left ${circle.name}.`);
      goBack();
    } catch {
      showToast("Connection failed — Circle membership was not changed.");
    } finally {
      setLeavingCircleId(null);
    }
  };
  // Joining from the feed header: reading a Circle's feed never required
  // membership (2027-01-01), so the header offers the same door the profile
  // does — no confirm sheet for joining, and the reader stays on the feed
  // they came to read. Approval Circles turn the tap into a request.
  const joinActiveCircle = async () => {
    const circle = activeCircle;
    if (!me) {
      setAuthModal("login");
      return;
    }
    if (!circle || circle.is_member || joiningCircleId) return;
    setJoiningCircleId(circle.id);
    try {
      const outcome = await requestJoinCircle(circle.id);
      if (outcome === "requested") {
        setActiveCircle((prev) => (prev && prev.id === circle.id ? { ...prev, pending_request: prev.pending_request || "pending" } : prev));
        showToast(`Request sent to ${circle.name}.`);
      } else if (outcome === "joined") {
        patchCircleMembership(circle.id);
        showToast(`You joined ${circle.name}.`);
      }
    } finally {
      setJoiningCircleId(null);
    }
  };
  const openCircleProfileFromPost = (post: Post) => {
    if (!post.community_id) return;
    setCircleManagementTargetId(post.community_id);
    setView("communities");
  };
  const composeInCircle = (circle: Community) => {
    if (!me) { setAuthModal("login"); return; }
    if (circle.owner_id !== me.id) {
      showToast("Only the Circle owner can post in this Circle.");
      return;
    }
    captureCircleDirectoryScroll(circle.id);
    setComposerTipCents(0);
    setComposerCommunity(circle.id);
    setComposerCircleName(circle.name);
    setComposerCircleType(circle.visibility || "public");
    setComposerCircleVisibility("members");
    setActiveCommunityId(circle.id);
    setActiveCircle(circle);
    setActiveHashtag(null);
    setFeedTab("foryou");
    setView("circle-feed");
    setComposerModalOpen(true);
  };
  const feedSuggestionProps = view === "home" && homeTab === "foryou" && feedTab === "foryou" && !activeHashtag && me ? {
    viewerId: me.id,
    cardBg,
    subtleText,
    onOpenProfile: openProfile,
    onOpenCircleProfile: (circleId: string) => {
      setCircleManagementTargetId(circleId);
      setView("communities");
    },
    onOpenCircleFeed: openCircleFeed,
    onToast: showToast,
  } : null;
  const feedPeopleRecommendations = feedSuggestionProps ? (
    <FeedSuggestions key={`${feedSuggestionProps.viewerId}-people`} section="people" {...feedSuggestionProps} />
  ) : null;
  const feedCircleRecommendations = feedSuggestionProps ? (
    <FeedSuggestions key={`${feedSuggestionProps.viewerId}-circles`} section="circles" {...feedSuggestionProps} />
  ) : null;
  return (
    <div className={`min-h-screen ${bgMain} transition-colors`}>
      {/* Top Header */}
      <header className={`sticky top-0 z-30 border-b  ${"bg-white/85 border-zinc-200 dark:bg-zinc-950/85 dark:border-zinc-800"}`}>
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <button
            onClick={() => {
              setActiveCommunityId(null);
              setActiveCircle(null);
              setActiveHashtag(null);
              setHomeTab("foryou");
              setFeedTab("foryou");
              setView("home");
            }}
            className="flex items-center gap-2 font-black text-lg tracking-tight"
          >
            <img src="/icons/icon-192.png" alt="" aria-hidden="true" className="w-8 h-8 rounded-xl" />
            <span>Elsku</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={() => setView("notifications")}
              title="Notifications"
              className={`md:hidden relative p-2 rounded-xl border ${view === "notifications" ? "border-emerald-500 text-emerald-400" : "border-zinc-200 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300"}`}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>

            {me ? (
              <button
                onClick={() => openProfile(me.username)}
                className="flex items-center gap-2 p-0.5 sm:pl-1 sm:pr-2.5 sm:py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Avatar name={me.display_name} url={me.avatar_url} size="sm" />
                <span className="hidden sm:inline">@{me.username}</span>
              </button>
            ) : meResolved ? (
              <button
                onClick={() => setAuthModal("login")}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white whitespace-nowrap shrink-0"
              >
                Sign in
              </button>
            ) : (
              <div
                aria-hidden="true"
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-zinc-200/80 dark:bg-zinc-800 animate-pulse"
              />
            )}
          </div>
        </div>
        {/* Connection banner. Driven by what requests actually did as well as by
            `navigator.onLine`, which stays true behind a captive portal and on
            WiFi with no upstream — precisely when this banner is needed and
            precisely when it never used to appear. */}
        {connectionTrouble && !offlineCopyServed ? (
          <div
            role="status"
            className="bg-amber-500/20 border-t border-amber-500/30 text-amber-300 text-[11px] font-semibold text-center py-1 px-3"
          >
            {isOffline
              ? `Offline mode — viewing cached feed & chats. New messages will sync automatically.${
                  queuedPosts.length > 0
                    ? ` ${queuedPosts.length} post${queuedPosts.length > 1 ? "s" : ""} queued to publish, photos kept on this phone.`
                    : ""
                }`
              : "Connection trouble — requests aren't getting through. Anything already loaded stays on screen, and each panel can be retried."}
          </div>
        ) : null}
        {/* Offline-copy notice, in flow in the header directly beneath the
            connection banner's slot. The two are mutually exclusive (the
            banner above yields while `offlineCopyServed`), so sharing one
            flow means they can never overlap — the fixed overlay this
            replaced clipped this very banner under itself in the owner's
            2026-12-29 screenshot. */}
        <OfflineCopyBanner
          connectionTrouble={connectionTrouble}
          onServedFromCacheChange={setOfflineCopyServed}
        />
        {needsPolicyAcceptance && (
          <div className="border-t border-emerald-500/30 bg-emerald-500/10">
            <div className="max-w-6xl mx-auto px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px]">
              <span className="font-semibold text-emerald-300 shrink-0">
                We updated our Terms and Privacy Policy.
              </span>
              <a href="/legal/terms" target="_blank" rel="noreferrer" className="underline underline-offset-2 text-zinc-300 hover:text-emerald-300">
                Read the Terms
              </a>
              <a href="/legal/privacy" target="_blank" rel="noreferrer" className="underline underline-offset-2 text-zinc-300 hover:text-emerald-300">
                Read the Privacy Policy
              </a>
              <button
                type="button"
                onClick={() => void acceptPolicy()}
                disabled={policyAccepting}
                className="ml-auto px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-500 disabled:opacity-60"
              >
                {policyAccepting ? "Saving…" : "I accept"}
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main 3-Column Layout */}
      <div className="max-w-6xl mx-auto px-3 sm:px-4 py-4 pb-24 md:pb-8 grid grid-cols-1 md:grid-cols-12 gap-5">
        {/* Left Navigation Sidebar (Desktop) */}
        <aside className="hidden md:flex md:col-span-3 flex-col gap-1.5 sticky top-20 h-fit">
          {[
            { id: "home", label: "Home Feed", icon: Home },
            { id: "discover", label: "Discover & Search", icon: Compass },
            { id: "shorts", label: "Shorts & Video", icon: PlaySquare },
            { id: "messages", label: "Chat", icon: MessageCircle },
            { id: "notifications", label: "Notifications", icon: Bell, badge: unreadCount },
            ...(me ? [{ id: "settings", label: "Settings", icon: Settings }] : []),
          ].map((item) => {
            const Icon = item.icon;
            const active = view === item.id || (item.id === "home" && view === "circle-feed");
            return (
              <button
                key={item.id}
                onClick={() => {
                  if (view !== "circle-feed" || item.id === "home") {
                    setActiveCommunityId(null);
                    setActiveCircle(null);
                    setActiveHashtag(null);
                  }
                  if (item.id === "settings") setSettingsPage("index");
                  if (item.id === "home") { setHomeTab("foryou"); setFeedTab("foryou"); }
                  setView(item.id as NavView);
                }}
                className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition ${
                  active
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-900"
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4" />
                  {item.label}
                </span>
                {item.badge ? (
                  <span className="px-2 py-0.5 text-[11px] rounded-full bg-rose-500 text-white">{item.badge}</span>
                ) : null}
              </button>
            );
          })}

          {me && (
            <button
              onClick={() => openProfile(me.username)}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition ${
                view === "profile" && profileUsername === me.username
                  ? "bg-emerald-600 text-white"
                  : "text-zinc-700 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-900"
              }`}
            >
              <UserIcon className="w-4 h-4" />
              Profile
            </button>
          )}

          {me && Number(me.pro_until || 0) <= Date.now() && !me.is_verified && (
            <button
              onClick={() => spendFromWallet({ type: "pro_subscription" })}
              disabled={paying}
              title="30 days of the Elsku Pro badge, paid from your Elsku Wallet"
              className="mt-2 flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-zinc-950 transition disabled:opacity-60"
            >
              <CheckCircle2 className="w-4 h-4" />
              Elsku Pro — $2 / 30 days
            </button>
          )}

          {me && Number(me.pro_until || 0) > Date.now() && (
            <button
              onClick={() => spendFromWallet({ type: "pro_subscription" })}
              disabled={paying}
              title="Extend Elsku Pro by another 30 days"
              className="mt-2 flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-bold border border-amber-500/40 text-amber-400 transition disabled:opacity-60"
            >
              <CheckCircle2 className="w-4 h-4" />
              Pro until {new Date(Number(me.pro_until)).toLocaleDateString()} · extend $2
            </button>
          )}

          {isStaff && (
            <button
              onClick={() => {
                setView("admin");
                void loadAdmin();
              }}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition ${
                view === "admin"
                  ? "bg-amber-600 text-white"
                  : "text-amber-400 hover:bg-amber-500/10"
              }`}
            >
              <Shield className="w-4 h-4" />
              Admin Console
            </button>
          )}

          {me && (
            <button
              onClick={() => setLogoutConfirmOpen(true)}
              className={`mt-4 flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-medium ${subtleText} hover:text-rose-400`}
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          )}
        </aside>

        {/* Center Main Stage */}
        {needsPolicyAcceptance && (
          <main className="md:col-span-6">
            <div className={`rounded-2xl border p-6 space-y-4 ${cardBg} max-w-xl`}>
              <h1 className="text-lg font-black">Before you carry on</h1>
              <p className={`text-sm ${subtleText}`}>
                Elsku&apos;s Terms of Service and Privacy Policy have changed. Please read and accept
                them to keep using Elsku — this takes one tap.
              </p>
              <ul className={`text-xs space-y-1.5 list-disc pl-5 ${subtleText}`}>
                <li>Digital products are delivered instantly and sales are final after delivery.</li>
                <li>Elsku Pro is a paid badge, not an identity verification.</li>
                <li>Your messages are private to the conversation but not end-to-end encrypted.</li>
                <li>You can export or delete your account from Settings at any time.</li>
              </ul>
              <div className="flex flex-wrap gap-3 text-xs">
                <a href="/legal/terms" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-emerald-400">
                  Terms of Service
                </a>
                <a href="/legal/privacy" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-emerald-400">
                  Privacy Policy
                </a>
              </div>
              <button
                type="button"
                onClick={() => void acceptPolicy()}
                disabled={policyAccepting}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-60"
              >
                {policyAccepting ? "Saving…" : "I accept the Terms and Privacy Policy"}
              </button>
              {/* Never trap anyone: refusing must still let them leave. */}
              <button
                type="button"
                onClick={() => void doLogout()}
                className={`w-full text-xs font-semibold underline underline-offset-2 ${subtleText} hover:text-zinc-200`}
              >
                Don&apos;t accept — sign out
              </button>
            </div>
          </main>
        )}

        {!needsPolicyAcceptance && (
        /* Settings gets the full desktop width: it is a hub of lists, and a six-column
           gutter squeezed every row into ellipsis. Mobile is unchanged (grid-cols-1). */
        <main className={`${view === "settings" ? "md:col-span-9" : "md:col-span-6"} space-y-4`}>
          {/* HOME AND CIRCLE FEED VIEWS */}
          {(view === "home" || view === "circle-feed") && (
            <>
              {/* First-run onboarding: a new account has an empty feed, which is the
                  single biggest churn point. Show real people to follow instead. */}
              {view === "home" && me &&
                onboarding?.isNew &&
                !onboardingDismissed &&
                onboarding.people.length > 0 && (
                  <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`} aria-label="Getting started">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="text-sm font-bold flex items-center gap-1.5">
                          <Sparkles className="w-4 h-4 text-emerald-400" />
                          Welcome, {me.display_name || me.username}
                        </h2>
                        <p className={`text-xs ${subtleText} mt-0.5`}>
                          {onboarding.hasPosted
                            ? "Follow a few people and your feed fills up."
                            : "Follow a few people to fill your feed — then post your first update."}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={dismissOnboarding}
                        aria-label="Dismiss getting started"
                        className={`shrink-0 text-[11px] font-semibold underline underline-offset-2 ${subtleText}`}
                      >
                        Skip
                      </button>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      {onboarding.people.map((p) => {
                        const state = onboardingFollowing[p.username];
                        return (
                          <div
                            key={p.id}
                            className={`flex items-center gap-2 p-2 rounded-xl border ${
                              "border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-800/40"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => openProfile(p.username)}
                              className="flex items-center gap-2 min-w-0 text-left flex-1"
                            >
                              <Avatar name={p.display_name || p.username} url={p.avatar_url} size="sm" />
                              <span className="min-w-0">
                                <span className="flex items-center gap-1 text-xs font-semibold truncate">
                                  {p.display_name || p.username}
                                  {p.is_verified ? <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" /> : null}
                                </span>
                                <span className={`block text-[11px] truncate ${subtleText}`}>@{p.username}</span>
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={state === "pending" || state === "done"}
                              onClick={() => void followFromOnboarding(p.username)}
                              className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                                state === "done"
                                  ? "bg-zinc-700/50 text-zinc-300"
                                  : "bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60"
                              }`}
                            >
                              {state === "done" ? "Following" : state === "pending" ? "…" : "Follow"}
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        dismissOnboarding();
                        setView("discover");
                      }}
                      className={`text-[11px] font-semibold ${subtleText} underline underline-offset-2`}
                    >
                      Or find people yourself in Discover
                    </button>
                  </div>
                )}

              {/* Stories Bar (signed-in users only). The rail's own file: its one
                  rule — the reader's circle first, placeholders only in the slots
                  the incoming rings will occupy — is render-tested there. */}
              {view === "home" && me && (
                <StoriesRail
                  me={me}
                  cardBg={cardBg}
                  storiesLoading={storiesLoading}
                  hasStories={stories.length > 0}
                  storiesKnown={storiesKnown}
                  storiesFailure={storiesFailure}
                  noticeCovered={noticeCovered}
                  myStories={myStories}
                  storyGroups={storyGroups}
                  seenMap={storySeen}
                  onRetry={loadStories}
                  onMyStatusClick={() => {
                    if (myStories.length > 0) openStoryFeed(myStories, myStories.length - 1);
                    else setStoryModalOpen(true);
                  }}
                  onOpenCreate={() => setStoryModalOpen(true)}
                  onOpenGroup={openStoryFromGroup}
                />
              )}

              {/* Active Filter Banner — only global Home can carry a filter scope. */}
              {view === "home" && (activeCommunityId || activeHashtag) && (
                <div className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-sm">
                  <span className="font-semibold text-emerald-300">
                    {activeHashtag ? `Filtering by #${activeHashtag}` : "Filtering by Circle"}
                  </span>
                  <button
                    onClick={() => {
                      setActiveCommunityId(null);
                      setActiveCircle(null);
                      setActiveHashtag(null);
                    }}
                    className="text-xs underline"
                  >
                    Clear
                  </button>
                </div>
              )}

              {view === "circle-feed" && (
                <section data-circle-feed-header className={`rounded-3xl border p-4 sm:p-5 ${cardBg}`}>
                  <div className="flex items-start gap-3.5">
                    <button
                      type="button"
                      onClick={goBack}
                      aria-label="Back to Circles"
                      title="Back to Circles"
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border ${subtleText}`}
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <Avatar name={activeCircle?.name || "Circle"} url={activeCircle?.avatar_url} size="lg" />
                    <div className="min-w-0 flex-1 pt-1">
                      <h1 id="circle-feed-title" className="text-[19px] font-bold leading-snug line-clamp-2">
                        {activeCircle?.name || "Circle"}
                      </h1>
                      <p className={`mt-1 text-sm leading-relaxed line-clamp-2 ${subtleText}`}>
                        {activeCircle?.description || "Posts shared with this Circle."}
                      </p>
                    </div>
                  </div>
                  {activeCircle && (
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <span className={`inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 px-2.5 py-1 text-xs font-semibold dark:border-zinc-700/70 ${subtleText}`}>
                        {activeCircle.visibility === "private" ? <Lock className="h-3.5 w-3.5" aria-hidden="true" /> : <Globe className="h-3.5 w-3.5" aria-hidden="true" />}
                        {activeCircle.visibility === "private" ? "Private" : activeCircle.visibility === "hybrid" ? "Hybrid" : "Public"}
                      </span>
                      <span className={`inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 px-2.5 py-1 text-xs font-semibold dark:border-zinc-700/70 ${subtleText}`}>
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        {Number(activeCircle.member_count || 0)} {Number(activeCircle.member_count || 0) === 1 ? "member" : "members"}
                      </span>
                      <div className="ml-auto flex items-center gap-2">
                        {me && (activeCircle.owner_id === me.id || ["owner", "admin"].includes(activeCircle.member_role || "")) ? (
                          <button
                            type="button"
                            aria-label={`Manage ${activeCircle.name}`}
                            onClick={() => {
                              setCircleManagementTargetId(activeCircle.id);
                              setView("communities");
                            }}
                            className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-zinc-300 px-3.5 text-xs font-bold dark:border-zinc-700"
                          >
                            <Settings className="h-4 w-4" />
                            <span className="hidden sm:inline">Manage</span>
                          </button>
                        ) : null}
                        {me && activeCircle?.is_member && activeCircle.owner_id !== me.id ? (
                          <button
                            type="button"
                            disabled={leavingCircleId === activeCircle.id}
                            aria-label={`Leave ${activeCircle.name}`}
                            title={`Leave ${activeCircle.name}`}
                            onClick={() => void leaveActiveCircle()}
                            className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-rose-500/35 px-3.5 text-xs font-bold text-rose-600 hover:bg-rose-500/5 disabled:opacity-60 dark:text-rose-400"
                          >
                            {leavingCircleId === activeCircle.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <LogOut className="h-4 w-4" aria-hidden="true" />}
                            <span>{leavingCircleId === activeCircle.id ? "Leaving…" : "Leave"}</span>
                          </button>
                        ) : null}
                        {!activeCircle.is_member && !activeCircle.pending_invite && !activeCircle.pending_request ? (
                          <button
                            type="button"
                            disabled={joiningCircleId === activeCircle.id}
                            aria-label={`Join ${activeCircle.name}`}
                            onClick={() => void joinActiveCircle()}
                            className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                          >
                            {joiningCircleId === activeCircle.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
                            <span>{joiningCircleId === activeCircle.id ? "Joining…" : activeCircle.join_policy === "approval" ? "Request to join" : "Join Circle"}</span>
                          </button>
                        ) : null}
                        {activeCircle.pending_request ? (
                          <span className="inline-flex min-h-10 items-center rounded-full bg-amber-500/10 px-3.5 text-xs font-bold text-amber-600 dark:text-amber-400">Request pending</span>
                        ) : null}
                        {me && activeCircle?.owner_id === me.id && (
                          <button
                            type="button"
                            onClick={() => composeInCircle(activeCircle)}
                            aria-label={`Post in ${activeCircle.name}`}
                            className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-500"
                          >
                            <Plus className="h-4 w-4" />
                            <span className="hidden sm:inline">Post</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* Home tabs stay in Home; a Circle has its own feed page. */}
              {view === "home" && (
              <div role="tablist" aria-label="Home sections" className={`grid grid-cols-3 rounded-xl border p-1 ${cardBg}`}>
                {([
                  { id: "foryou", label: "For You" },
                  { id: "circles", label: "Circles" },
                  { id: "trending", label: "Trending" },
                ] as const).map((tab) => {
                  const active = homeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      id={`home-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-controls={tab.id === "circles" ? "home-panel-circles" : "home-panel-feed"}
                      aria-label={
                        tab.id === "circles" && unreadCirclePostCount > 0
                          ? `Circles, ${unreadCirclePostCount} unread Circle post${unreadCirclePostCount === 1 ? "" : "s"}`
                          : undefined
                      }
                      onClick={() => {
                        if (tab.id === "circles") {
                          setActiveCommunityId(null);
                          setActiveCircle(null);
                          setActiveHashtag(null);
                          setHomeTab("circles");
                          return;
                        }
                        if (!me) { setAuthModal("login"); return; }
                        setActiveCommunityId(null);
                        setActiveCircle(null);
                        setView("home");
                        setHomeTab(tab.id);
                        setFeedTab(tab.id);
                      }}
                      className={`min-h-10 rounded-lg px-2 text-xs font-semibold transition ${active ? "bg-emerald-600 text-white" : subtleText}`}
                    >
                      <span className="inline-flex items-center justify-center gap-1.5">
                        {tab.label}
                        {tab.id === "circles" && unreadCirclePostCount > 0 ? (
                          <span
                            data-circle-unread-badge
                            aria-hidden="true"
                            title={`${unreadCirclePostCount} unread Circle post${unreadCirclePostCount === 1 ? "" : "s"}`}
                            className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[9px] font-bold leading-none text-white tabular-nums"
                          >
                            {unreadCirclePostCount > 9 ? "9+" : unreadCirclePostCount}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
              )}

              {view === "home" && homeTab === "circles" ? (
                <div id="home-panel-circles" role="tabpanel" aria-labelledby="home-tab-circles">
                  <CirclesHub
                    me={me}
                    authReady={meResolved}
                    cardBg={cardBg}
                    subtleText={subtleText}
                    onOpenFeed={openCircleFeed}
                    onDirectoryReady={restoreCircleDirectoryScroll}
                    onCompose={composeInCircle}
                    onRequireLogin={() => setAuthModal("login")}
                    onToast={showToast}
                  />
                </div>
              ) : (
                <div
                  id={view === "circle-feed" ? "circle-feed-panel" : "home-panel-feed"}
                  role="tabpanel"
                  aria-labelledby={view === "circle-feed" ? "circle-feed-title" : `home-tab-${homeTab}`}
                  className="space-y-4"
                >
              {/* Trending Filters (Time Range + Country) */}
              {me && feedTab === "trending" && (
                <div className={`rounded-xl border p-2.5 flex flex-wrap items-center justify-between gap-2 ${cardBg}`}>
                  <div className="flex items-center gap-1 overflow-x-auto">
                    {(
                      [
                        { id: "today", label: "Today" },
                        { id: "week", label: "This Week" },
                        { id: "month", label: "This Month" },
                        { id: "all", label: "All Time" },
                      ] as const
                    ).map((r) => (
                      <button
                        key={r.id}
                        onClick={() => setTrendRange(r.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition ${
                          trendRange === r.id
                            ? "bg-emerald-600 text-white"
                            : subtleText + " hover:text-emerald-400"
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                  <select
                    value={trendCountry}
                    onChange={(e) => setTrendCountry(e.target.value)}
                    aria-label="Trending country"
                    className={`rounded-lg border px-2 py-1 text-[11px] font-semibold outline-none ${inputBg}`}
                  >
                    {trendCountry === "auto" && <option value="auto" disabled>📍 Detecting country…</option>}
                    <option value="GLOBAL">🌍 Global</option>
                    {/* The current selection must ALWAYS have a matching option — otherwise the
                        browser silently displays the first option (Global) until availableCountries
                        loads. Seeded with the persisted/detected country. */}
                    {(trendCountry !== "auto" &&
                      trendCountry !== "GLOBAL" &&
                      !availableCountries.includes(trendCountry)
                        ? [...availableCountries, trendCountry].sort()
                        : availableCountries
                    ).map((code) => {
                      const label =
                        typeof Intl !== "undefined" && Intl.DisplayNames
                          ? new Intl.DisplayNames(["en"], { type: "region" }).of(code) || code
                          : code;
                      return (
                        <option key={code} value={code}>
                          📍 {label} ({code})
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {/* Trending Topics — inside the Trending tab, ranked for the selected range & country */}
              {me && feedTab === "trending" && trendingTopics.length > 0 && !activeHashtag && (
                <div className={`rounded-2xl border px-3 py-2.5 ${cardBg}`} aria-label="Trending topics">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <h3 className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 shrink-0">Trending Topics</h3>
                    <div className="flex gap-1.5 overflow-x-auto no-scrollbar pl-1">
                      {trendingTopics.map((t) => (
                        <button
                          key={t.kind + "_" + t.tag}
                          onClick={() => setActiveHashtag(activeHashtag === t.tag ? null : t.tag)}
                          className={`whitespace-nowrap px-2.5 py-1 rounded-full text-[11px] font-semibold transition ${
                            activeHashtag === t.tag
                              ? "bg-emerald-600 text-white"
                              : "bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
                          }`}
                        >
                          {t.kind === "keyword" ? "" : "#"}{t.tag} · {t.post_count}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Feed List. The four states of `loadPhase`, in the order they
                  outrank each other: still loading → failed with nothing cached →
                  genuinely empty → the feed. Loading wins over failed so a retry
                  shows its skeleton rather than the error it is retrying. */}
              {loadingPosts && posts.length === 0 ? (
                <Skeleton rows={3} shape="card" label={view === "circle-feed" ? "Loading Circle posts" : "Loading your feed"} />
              ) : feedFailure && posts.length === 0 ? (
                <LoadFailed
                  reason={feedFailure}
                  onRetry={loadFeed}
                  retrying={feedRefreshing}
                  title={view === "circle-feed" ? "Circle feed didn't load" : "Your feed didn't load"}
                />
              ) : posts.length === 0 ? (
                <div className={`rounded-2xl border p-8 text-center text-sm ${cardBg} ${subtleText}`}>
                  {view === "circle-feed" ? "No posts in this Circle yet. The Circle owner can start sharing here." : "No posts here yet. Be the first to share something!"}
                </div>
              ) : (
                <>
                  {/* Cached posts with a failed refresh: keep them, say they are
                      not current, and offer the retry. */}
                  {feedFailure ? <StaleStrip reason={feedFailure} onRetry={loadFeed} quiet={noticeCovered} className="mb-3" /> : null}
                  <div data-feed-recommendations-slot className="space-y-3">
                    {posts.map((post, index) => (
                      <React.Fragment key={post.id}>
                        {renderPostCard(post)}
                        {index === 0 ? feedPeopleRecommendations : null}
                        {index === 3 ? feedCircleRecommendations : null}
                      </React.Fragment>
                    ))}
                  </div>

                  {/* Pagination. The sentinel auto-loads on scroll; the button is
                      the fallback for browsers/reduced-motion where IO never
                      fires, and it is what tells the user the feed has an end. */}
                  <div ref={loadMoreRef} className="pt-1">
                    {hasMore ? (
                      <button
                        type="button"
                        onClick={() => void loadMoreFeed()}
                        disabled={loadingMore}
                        className={`w-full py-2.5 rounded-xl border text-xs font-bold transition ${
                          "border-zinc-200 text-zinc-600 hover:border-emerald-500 hover:text-emerald-600 dark:border-zinc-800 dark:text-zinc-300 dark:hover:border-emerald-600 dark:hover:text-emerald-400"
                        } disabled:opacity-60`}
                      >
                        {loadingMore ? "Loading older posts…" : "Load older posts"}
                      </button>
                    ) : (
                      posts.length > 0 && (
                        <p className={`text-center text-[11px] py-2 ${subtleText}`}>You&apos;re all caught up.</p>
                      )
                    )}
                  </div>
                  {posts.length <= 3 ? (
                    <div className="pt-4">{feedCircleRecommendations}</div>
                  ) : null}
                </>
              )}
              {/* A load that is taking a long time says so, on 2G as well as on a
                  stalled socket — otherwise the reader cannot tell slow from
                  frozen, and closes the app. */}
              <SlowHint visible={feedSlow} />
                </div>
              )}
            </>
          )}

          {/* SHORTS VIEW */}
          {view === "shorts" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">Shorts & Video Feed</h2>
                <span className={`text-xs ${subtleText}`}>
                  {dataSaver ? "Data Saver: Manual Play" : "Adaptive Streaming"}
                </span>
              </div>
              {loadingPosts && posts.length === 0 ? (
                <Skeleton rows={3} shape="card" label="Loading shorts" />
              ) : feedFailure && posts.length === 0 ? (
                <LoadFailed reason={feedFailure} onRetry={loadFeed} retrying={feedRefreshing} title="Shorts didn't load" />
              ) : posts.length === 0 ? (
                <div className={`rounded-2xl border p-8 text-center text-sm ${cardBg} ${subtleText}`}>
                  No videos uploaded yet. Tap the film icon in Create Post and upload an MP4 or WebM clip to launch the Shorts feed!
                </div>
              ) : (
                posts.map(renderPostCard)
              )}
            </div>
          )}

          {/* DISCOVER & SEARCH ENGINE VIEW — members only. Signed out, the
              surface is a sign-in wall: no input, no tabs, no directory of
              people, because the route itself 401s anonymous queries. The
              wall keeps the Search tab in the bar (hiding it would make the
              feature look missing rather than locked) and offers the same
              Google sign-in the header does. */}
          {view === "discover" && !me && (
            <div
              data-search-gate
              className={`rounded-2xl border p-8 text-center space-y-3 ${cardBg}`}
            >
              <div className="mx-auto w-12 h-12 rounded-full flex items-center justify-center bg-zinc-800/60">
                <Lock className={`w-5 h-5 ${subtleText}`} aria-hidden="true" />
              </div>
              <h2 className="text-sm font-bold">Search is for signed-in members</h2>
              {insights && insights.posts.length === 0 ? (
            <p className={`text-xs ${subtleText}`}>No posts in the last 7 days.</p>
          ) : (
            <div className="space-y-2">
              <h4 className={`text-[10px] font-bold uppercase tracking-wider ${subtleText}`}>
                Per post
              </h4>
              {insights ? insights.posts.map((p) => (
                <div key={p.id} className="rounded-xl bg-zinc-800/40 p-2.5 text-xs space-y-1">
                  <p className="truncate font-medium">
                    {p.content || `[${p.post_type}]`}
                  </p>
                  <p className={subtleText}>
                    {p.views.toLocaleString()} reached · {p.likes} likes · {p.comments} comments ·{" "}
                    {p.reposts} reposts · {p.bookmarks} saves
                    {p.follows_won > 0 ? (
                      <span className="text-emerald-400 font-semibold"> · +{p.follows_won} follows</span>
                    ) : null}
                  </p>
                </div>
              )) : null}
            </div>
          )}
          <p className={`text-xs leading-relaxed ${subtleText}`}>
                Sign in to search posts, people and topics across Elsku.
              </p>
              <a
                href="/api/auth/google"
                className="inline-block px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                Sign in with Google
              </a>
            </div>
          )}
          {view === "discover" && me && (
            <div className="space-y-4">
              <div className="relative">
                <Search className={`w-4 h-4 absolute left-3.5 top-3.5 ${subtleText}`} />
                <input
                  value={searchQuery}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchQuery(val);
                    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
                    searchTimerRef.current = setTimeout(() => {
                      void loadSearch(val);
                    }, 250);
                  }}
                  placeholder="Search Elsku: posts, people, @usernames, #hashtags..."
                  className={`w-full rounded-2xl border pl-10 pr-10 py-3 text-sm outline-none focus:border-emerald-500 ${inputBg}`}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      void loadSearch("");
                    }}
                    className={`absolute right-3 top-3 p-0.5 rounded-full hover:bg-zinc-700/50 ${subtleText}`}
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* ── Suggested for you (intelligence engine) ─────────────
                  Only before a query is typed: once the member is searching,
                  results outrank suggestions. Every row carries a reason. */}
              {!searchQuery && (discoverPeople.length > 0 || discoverTopics.length > 0) ? (
                <div data-discover-suggestions className="space-y-3">
                  {discoverPeople.length > 0 ? (
                    <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" /> People you may know
                      </h3>
                      {discoverPeople.map((p) => (
                        <div key={p.id} className="flex items-center justify-between gap-2">
                          <button onClick={() => openProfile(p.username)} className="flex items-center gap-3 text-left min-w-0">
                            <Avatar name={p.display_name} url={p.avatar_url} />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold truncate flex items-center gap-1">
                                {p.display_name}
                                {p.is_verified ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : null}
                              </div>
                              <div data-discover-reason className={`text-xs truncate ${subtleText}`}>
                                {p.reason}
                              </div>
                            </div>
                          </button>
                          <button
                            onClick={() => openProfile(p.username)}
                            className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500/15 text-emerald-400 shrink-0"
                          >
                            View
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {discoverTopics.length > 0 ? (
                    <div className={`rounded-2xl border p-4 space-y-2.5 ${cardBg}`}>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                        Topics near your likes
                      </h3>
                      <div className="flex flex-wrap gap-2">
                        {discoverTopics.map((t) => (
                          <button
                            key={t.tag}
                            onClick={() => {
                              setSearchQuery(t.tag);
                              void loadSearch(t.tag);
                            }}
                            className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-zinc-800/60 hover:bg-emerald-500/15"
                          >
                            #{t.tag} <span className={subtleText}>· {t.posts}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Search Engine Filter Tabs */}
              <div className={`flex rounded-xl border p-1 ${cardBg}`}>
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "posts", label: `Posts (${searchRes.posts.length})` },
                    { id: "people", label: `People (${searchRes.users.length})` },
                    { id: "topics", label: `Topics (${searchRes.hashtags.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setSearchTab(t.id)}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold transition ${
                      searchTab === t.id ? "bg-emerald-600 text-white" : subtleText
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {searchQuery && searchRes.users.length === 0 && searchRes.posts.length === 0 && (
                <div className={`rounded-2xl border p-6 text-center text-sm ${cardBg} ${subtleText}`}>
                  No results found for &ldquo;{searchQuery}&rdquo;. Try another keyword or hashtag.
                </div>
              )}

              {(searchTab === "all" || searchTab === "people") && searchRes.users.length > 0 && (
                <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    {searchQuery ? "Matching People" : "People on Elsku"}
                  </h3>
                  {searchRes.users.map((u) => (
                    <div key={u.id} className="flex items-center justify-between gap-2">
                      <button onClick={() => openProfile(u.username)} className="flex items-center gap-3 text-left min-w-0">
                        <Avatar name={u.display_name} url={u.avatar_url} />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate flex items-center gap-1">
                            {u.display_name}
                            {u.is_verified ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : null}
                          </div>
                          <div className={`text-xs truncate ${subtleText}`}>@{u.username}</div>
                        </div>
                      </button>
                      <button
                        onClick={() => openProfile(u.username)}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500/15 text-emerald-400 shrink-0"
                      >
                        View
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {(searchTab === "all" || searchTab === "posts") && searchRes.posts.length > 0 && (
                <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    {searchQuery ? "Matching Posts" : "Latest Posts"}
                  </h3>
                  {searchRes.posts.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => openProfile(p.author_username)}
                      className={`w-full text-left p-3 rounded-xl block transition ${"bg-zinc-100 hover:bg-zinc-200 dark:bg-[#0b141a]/70 dark:hover:bg-[#202c33]"}`}
                    >
                      <div className="text-xs font-semibold flex items-center justify-between">
                        <span>
                          {p.author_name} <span className={subtleText}>@{p.author_username}</span>
                        </span>
                        <span className={`text-[10px] ${subtleText}`}>{timeAgo(p.created_at)}</span>
                      </div>
                      <SeeMoreText className="text-sm mt-1 whitespace-pre-wrap break-words" lines={3}>
                        {p.content}
                      </SeeMoreText>
                    </button>
                  ))}
                </div>
              )}

              {(searchTab === "all" || searchTab === "topics") && (
                // With no query the search API already answers with the
                // trending tags (route: `matchedTags.length ? matchedTags :
                // trendingTags`), so the Topics pane shows THEM as chips —
                // real content in place of the old "now live on Home, go
                // there" redirect card, which sent people away from a screen
                // that already had the data in hand.
                <div className={`rounded-2xl border p-4 space-y-2 ${cardBg}`}>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    {searchQuery ? "Matching Topics" : "Trending Topics"}
                  </h3>
                  {searchRes.hashtags.length === 0 ? (
                    <p className={`text-xs ${subtleText}`}>
                      {searchQuery
                        ? "No topics match that. Try another keyword."
                        : "No topics yet — hashtags appear here once posts carry them."}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {searchRes.hashtags.map((h) => (
                        <button
                          key={h.tag}
                          onClick={() => {
                            setActiveCommunityId(null);
                            setActiveCircle(null);
                            setActiveHashtag(h.tag);
                            if (homeTab === "circles") {
                              setHomeTab("foryou");
                              setFeedTab("foryou");
                            }
                            setView("home");
                          }}
                          className="px-3 py-1.5 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
                        >
                          #{h.tag} ({h.post_count})
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* CIRCLES: discovery, profiles, membership, roles, invitations and
              moderation all use server-backed Circle APIs in the existing app. */}
          {view === "communities" && (
            <CirclesHub
              me={me}
              authReady={meResolved}
              initialRequestId={circleRequestDeepLink}
              initialCircleId={circleManagementTargetId}
              onInitialCircleOpened={clearCircleManagementTarget}
              cardBg={cardBg}
              subtleText={subtleText}
              onOpenFeed={openCircleFeed}
              onDirectoryReady={restoreCircleDirectoryScroll}
              onCompose={composeInCircle}
              onRequireLogin={() => setAuthModal("login")}
              onToast={showToast}
            />
          )}

          {/* MESSAGES (WHATSAPP-STYLE CHAT) VIEW */}
          {view === "messages" && (
            <WhatsAppChat
              me={me}
              dark={dark}
              dataSaver={dataSaver}
              onOpenStore={(handle) => (me ? (setStoreHandle(handle ?? null), setStoreOpen(true)) : setAuthModal("login"))}
              conversations={conversations}
              conversationsLoading={convsLoading}
              conversationsFailure={convsFailure}
              activeConvId={activeConvId}
              setActiveConvId={setActiveConvId}
              messages={messages}
              messagesLoading={msgsLoading}
              messagesFailure={msgsFailure}
              messagesLoadedFor={msgsLoadedFor}
              membersOnline={membersOnline}
              peerTyping={peerTyping}
              onTyping={(mode) => {
                if (!activeConvId) return;
                // A heartbeat, not a message: it must never surface an error, and
                // a dropped one simply means no indicator until the next keystroke.
                void fetchWithTimeout(`/api/conversations/${activeConvId}/typing`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ mode }),
                }).catch(() => {});
              }}
              onReloadConversations={loadConversations}
              onReloadMessages={(id: string) => void loadMessages(id, { force: true })}
              onRequireLogin={() => setAuthModal("login")}
              onOpenProfile={(username) => {
                setActiveConvId(null);
                void openProfile(username);
              }}
              deepLink={chatDeepLink}
              onDeepLinkConsumed={() => setChatDeepLink(null)}
              notificationTarget={
                chatNotificationTarget?.conversationId === activeConvId ? chatNotificationTarget : null
              }
              showToast={showToast}
            />
          )}

          {/* NOTIFICATIONS VIEW */}
          {view === "notifications" && (
            <div className={`rounded-2xl border overflow-hidden ${cardBg}`}>
              <div className="px-4 sm:px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={goBack}
                    aria-label="Go back"
                    className="h-11 w-11 -ml-1 shrink-0 rounded-full flex items-center justify-center text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 transition"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="font-bold text-lg tracking-tight">Notifications</h2>
                      {unreadCount > 0 && (
                        <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold tabular-nums">
                          {unreadCount} new
                        </span>
                      )}
                    </div>
                    <p className={`mt-0.5 text-xs truncate ${subtleText}`}>Updates from your community</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void markAllNotificationsRead()}
                      aria-label="Mark all notifications as read"
                      title="Mark all as read"
                      className="h-11 px-3 inline-flex items-center gap-1.5 rounded-full text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 transition"
                    >
                      <Check className="w-4 h-4" />
                      <span className="hidden sm:inline">Mark all read</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsPage("notifications");
                      setView("settings");
                    }}
                    aria-label="Notification settings"
                    title="Notification settings"
                    className="h-11 w-11 rounded-full inline-flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 transition"
                  >
                    <Settings className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="border-b border-zinc-200 dark:border-zinc-800">
                <div
                  role="group"
                  aria-label="Filter notifications"
                  className="flex items-center gap-2 overflow-x-auto px-4 sm:px-5 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  {NOTIFICATION_FILTERS.map((filter) => {
                    const selected = notificationFilter === filter.id;
                    return (
                      <button
                        key={filter.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setNotificationFilter(filter.id)}
                        className={`shrink-0 min-h-11 rounded-full px-4 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-[0.98] transition ${
                          selected
                            ? "bg-emerald-600 text-white shadow-sm shadow-emerald-950/10"
                            : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                        }`}
                      >
                        {filter.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* "You're all caught up" is a claim that the inbox is empty, so it
                  is only allowed once a load has actually succeeded. */}
              {notifLoading && notifications.length === 0 ? (
                <div className="p-4 space-y-2">
                  <Skeleton rows={4} shape="row" label="Loading your notifications" />
                  <SlowHint visible={notifSlow} />
                </div>
              ) : notifFailure && notifications.length === 0 ? (
                <div className="p-4">
                  <LoadFailed
                    reason={notifFailure}
                    onRetry={loadNotifications}
                    retrying={notifLoading}
                    title="Your notifications didn't load"
                  />
                </div>
              ) : notifications.length === 0 ? (
                <div className="py-14 px-6 text-center space-y-2">
                  <div className="w-12 h-12 mx-auto rounded-full bg-emerald-500/10 flex items-center justify-center">
                    <Bell className="w-6 h-6 text-emerald-400" />
                  </div>
                  <div className="text-sm font-semibold">You&apos;re all caught up</div>
                  <p className={`text-xs ${subtleText}`}>
                    Likes, comments, follows, tips — and any request waiting for your answer — will show up here.
                  </p>
                </div>
              ) : filteredNotifications.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <div className="mx-auto mb-3 h-12 w-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
                    {notificationFilter === "comments" ? (
                      <MessageCircle className="w-5 h-5 text-zinc-500 dark:text-zinc-400" />
                    ) : notificationFilter === "follows" || notificationFilter === "following" ? (
                      <Users className="w-5 h-5 text-zinc-500 dark:text-zinc-400" />
                    ) : (
                      <Bell className="w-5 h-5 text-zinc-500 dark:text-zinc-400" />
                    )}
                  </div>
                  <div className="text-sm font-semibold">
                    {notificationFilter === "comments"
                      ? "No comments yet"
                      : notificationFilter === "follows"
                        ? "No new follows yet"
                        : "No activity from people you follow yet"}
                  </div>
                  <p className={`mt-1 text-xs ${subtleText}`}>Try another filter to see more of your activity.</p>
                  <button
                    type="button"
                    onClick={() => setNotificationFilter("all")}
                    className="mt-4 rounded-full border border-zinc-200 dark:border-zinc-700 px-4 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-zinc-50 dark:hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    View all notifications
                  </button>
                </div>
              ) : (
                <div className={`divide-y ${"divide-zinc-100 dark:divide-[#222e35]"}`}>
                  {filteredNotifications.map((n) => {
                    const badge =
                      n.type === "like"
                        ? { bg: "bg-rose-500", icon: <Heart className="w-2.5 h-2.5 text-white fill-white" /> }
                        : n.type === "comment"
                        ? { bg: "bg-sky-500", icon: <MessageCircle className="w-2.5 h-2.5 text-white" /> }
                        : n.type === "follow"
                        ? { bg: "bg-emerald-500", icon: <Users className="w-2.5 h-2.5 text-white" /> }
                        : n.type === "repost"
                        ? { bg: "bg-teal-500", icon: <Repeat2 className="w-2.5 h-2.5 text-white" /> }
                        : n.type === "follow_request"
                        ? { bg: "bg-emerald-500", icon: <Users className="w-2.5 h-2.5 text-white" /> }
                        : n.type === "group_invite"
                        ? { bg: "bg-indigo-500", icon: <Users className="w-2.5 h-2.5 text-white" /> }
                        : n.type === "circle_invite" || n.type === "circle_join_request"
                        ? { bg: "bg-emerald-600", icon: <Users className="w-2.5 h-2.5 text-white" /> }
                        : n.type === "post_flagged"
                        ? // The one social badge that is not good news: a
                          // moderator acted on your post and a clock started.
                          { bg: "bg-rose-600", icon: <ShieldAlert className="w-2.5 h-2.5 text-white" /> }
                        : { bg: "bg-amber-500", icon: <Sparkles className="w-2.5 h-2.5 text-white" /> };

                    // Only a *pending* request offers buttons. The server sets
                    // `request_status` to `answered` the moment it is settled, so a
                    // stale list cannot re-offer a question that is already decided.
                    const answerable =
                      (n.type === "follow_request" || n.type === "group_invite" || n.type === "circle_invite" || n.type === "circle_join_request") &&
                      (n.request_status || "") === "pending";

                    const actorName = n.actor_name || "";
                    const bodyText =
                      actorName && n.message.startsWith(actorName)
                        ? n.message.slice(actorName.length).trim()
                        : n.message;
                    const openNotification = () => {
                      if (!n.is_read) void markNotificationRead(n);
                      const target = deepLinkForNotify(n);
                      const queryIndex = target.indexOf("?");
                      if (queryIndex >= 0) void routeNotificationLink(target.slice(queryIndex));
                      else if (n.actor_username) void openProfile(n.actor_username);
                    };

                    return (
                      // Answerable rows contain their own action buttons, so they
                      // remain a plain article instead of nesting buttons. Other rows
                      // expose a keyboard-accessible action that opens the relevant item.
                      <div
                        key={n.id}
                        onClick={() => {
                          if (!answerable) openNotification();
                        }}
                        role={answerable ? undefined : "button"}
                        tabIndex={answerable ? undefined : 0}
                        aria-label={
                          answerable
                            ? undefined
                            : `${actorName ? `${actorName} ` : ""}${bodyText}, ${timeAgo(n.created_at)}${n.is_read ? "" : ", unread"}`
                        }
                        onKeyDown={(e) => {
                          if (answerable) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openNotification();
                          }
                        }}
                        className={`w-full px-4 sm:px-5 py-4 flex items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 transition ${
                          answerable ? "" : "cursor-pointer"
                        } ${
                          !n.is_read
                            ? "bg-emerald-50/70 hover:bg-emerald-50 dark:bg-emerald-500/[0.07] dark:hover:bg-emerald-500/[0.12]"
                            : "hover:bg-zinc-50 dark:hover:bg-white/[0.03]"
                        }`}
                      >
                        <div className="relative shrink-0">
                          <Avatar
                            name={actorName || n.actor_username || "Elsku member"}
                            url={n.actor_avatar || undefined}
                            size="notification"
                          />
                          <span
                            className={`absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full ${badge.bg} flex items-center justify-center ring-2 ring-white dark:ring-zinc-900`}
                          >
                            {badge.icon}
                          </span>
                        </div>

                        <div className="min-w-0 flex-1 py-0.5">
                          <p className="text-sm leading-5 text-zinc-700 dark:text-zinc-300 break-words">
                            {actorName && (
                              <>
                                <span className="font-semibold text-zinc-950 dark:text-zinc-50">{actorName}</span>
                                {Number(n.actor_verified || 0) === 1 && (
                                  <CheckCircle2
                                    className="inline-block w-3.5 h-3.5 ml-1 text-sky-500 align-[-2px]"
                                    aria-label="Verified account"
                                  />
                                )}
                                {" "}
                              </>
                            )}
                            <span>{bodyText}</span>
                          </p>
                          <div className={`mt-1 flex items-center gap-2 text-xs ${subtleText}`}>
                            <time dateTime={new Date(n.created_at).toISOString()}>{timeAgo(n.created_at)} ago</time>
                            {Number(n.actor_is_followed || 0) === 1 && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                <span className="h-1 w-1 rounded-full bg-emerald-500" aria-hidden="true" />
                                Following
                              </span>
                            )}
                          </div>

                          {answerable && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-2">
                              {n.type === "circle_join_request" ? (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); openNotification(); }}
                                  className="min-h-11 rounded-full border border-emerald-500/30 px-4 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                                >
                                  Review request
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void answerRequest(n, "accept");
                                }}
                                className="min-h-11 px-4 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 active:scale-95 transition"
                              >
                                {n.type === "circle_join_request" ? "Approve" : n.type === "circle_invite" ? "Join Circle" : n.type === "group_invite" ? "Join group" : "Accept"}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void answerRequest(n, "decline");
                                }}
                                className="min-h-11 px-4 rounded-full border border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-white/5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 transition"
                              >
                                Decline
                              </button>
                            </div>
                          )}
                        </div>

                        {n.entity_image && (
                          <img
                            src={n.entity_image}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="w-12 h-14 sm:w-14 sm:h-16 shrink-0 rounded-xl object-cover bg-zinc-100 dark:bg-zinc-800 ring-1 ring-black/5 dark:ring-white/10"
                            onError={(event) => {
                              event.currentTarget.style.display = "none";
                            }}
                          />
                        )}
                        {!n.is_read && (
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500 ring-4 ring-emerald-500/10"
                            title="Unread"
                            aria-label="Unread"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* PROFILE VIEW — loading, failed, or genuinely absent. Each says what
              it is; none of them is a blank screen. */}
          {view === "profile" && profilePhase !== "ready" ? (
            profilePhase === "pending" ? (
              <div className="space-y-4 py-2">
                <Skeleton rows={1} shape="card" label="Loading this profile" rowClassName="h-44" />
                <Skeleton rows={3} shape="card" label="Loading posts" />
                <SlowHint visible={profileSlow} />
              </div>
            ) : profilePhase === "failed" ? (
              <LoadFailed
                reason={profileFailure}
                onRetry={profileUsername ? () => void loadProfile(profileUsername) : null}
                retrying={profileLoading}
                title="This profile didn't load"
              />
            ) : (
              <div className={`rounded-2xl border p-10 text-center space-y-1.5 ${cardBg}`}>
                <div className="text-sm font-bold">We couldn&apos;t find that profile</div>
                <p className={`text-xs ${subtleText}`}>
                  {profileMissing
                    ? "It may have been renamed or removed."
                    : "Nothing loaded for it. Check the link and try again."}
                </p>
                {profileUsername ? (
                  <button
                    type="button"
                    onClick={() => void loadProfile(profileUsername)}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-300"
                  >
                    Try again
                  </button>
                ) : null}
              </div>
            )
          ) : null}

          {view === "profile" && profilePhase === "ready" && profileData && (
            <div className="space-y-4">
              <div className={`rounded-2xl border overflow-hidden ${cardBg}`}>
                <div className="h-32 bg-gradient-to-r from-[#075e54] via-[#128c7e] to-[#00a884] relative overflow-hidden">
                  {profileData.cover_url && (
                    <img
                      src={profileData.cover_url}
                      alt="Cover banner"
                      className="w-full h-full object-cover"
                    />
                  )}
                  <button
                    type="button"
                    onClick={goBack}
                    aria-label="Go back"
                    className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/50 hover:bg-black/70 text-white text-xs font-semibold active:scale-95 transition"
                  >
                    <ArrowLeft className="w-4 h-4" /> Back
                  </button>
                </div>
                <div className="p-4 -mt-10 relative z-10">
                  <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (profileData.avatar_url) {
                          setAvatarLightbox({ url: profileData.avatar_url, name: profileData.display_name });
                        }
                      }}
                      title={profileData.avatar_url ? "View full profile photo" : undefined}
                      className="w-fit rounded-full ring-4 ring-[#111b21] overflow-hidden shrink-0 aspect-square cursor-pointer active:scale-95 transition"
                    >
                      <Avatar name={profileData.display_name} url={profileData.avatar_url} size="lg" />
                    </button>
                    <div className="flex flex-wrap items-center gap-2 pt-1 sm:pt-0">
                      <button
                        onClick={() => setQrProfile({ username: profileData.username, display_name: profileData.display_name })}
                        title="Share this profile with a QR code"
                        aria-label="Share profile via QR code"
                        className="px-3 py-1.5 rounded-xl border border-zinc-700 text-xs font-semibold flex items-center gap-1"
                      >
                        <QrCode className="w-3.5 h-3.5" /> QR
                      </button>
                      {me?.id === profileData.id ? (
                        <>
                          <button
                            onClick={() => setEditProfileOpen(true)}
                            className="px-3 py-1.5 rounded-xl border border-zinc-700 text-xs font-semibold"
                          >
                            Edit Profile
                          </button>
                          <button
                            data-open-insights
                            onClick={() => {
                              setInsightsOpen(true);
                              void loadInsights();
                            }}
                            className="px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-400 text-xs font-semibold flex items-center gap-1"
                          >
                            <BarChart3 className="w-3.5 h-3.5" /> Insights
                          </button>
                          <button
                            onClick={() => {
              setSettingsPage("index");
              setView("settings");
            }}
                            className="px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-400 text-xs font-semibold flex items-center gap-1"
                          >
                            <Settings className="w-3.5 h-3.5" /> Settings
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            onClick={async () => {
                              if (!me) return setAuthModal("login");
                              try {
                                const res = await fetch(`/api/users/${profileData.username}/follow`, { method: "POST" });
                                if (!res.ok) {
                                  const d = (await res.json().catch(() => null)) as { error?: unknown } | null;
                                  showToast(
                                    typeof d?.error === "string" && d.error
                                      ? d.error
                                      : "Couldn't follow — try again"
                                  );
                                  return;
                                }
                              } catch {
                                showToast("Couldn't follow — check your connection");
                                return;
                              }
                              // Refresh the target that is on screen. Recording the load
                              // against `profileData.username` instead would strand the view
                              // in "pending" whenever the two differ — a deep link with
                              // different casing is enough — because the phase only trusts
                              // knowledge filed under the name being looked at.
                              void loadProfile(profileUsername || profileData.username);
                            }}
                            className={`px-4 py-1.5 rounded-xl text-xs font-semibold ${
                              profileData.is_following || profileData.follow_requested
                                ? "border border-zinc-700"
                                : "bg-emerald-600 text-white"
                            }`}
                          >
                            {/* Three states, because there are three: followed, asked (a
                                private account has not answered), and not yet followed.
                                Showing "Follow" while a request is pending would invite a
                                second one, and the DELETE path exists for both the
                                "cancel request" and "unfollow" meanings of this button. */}
                            {profileData.is_following
                              ? "Following"
                              : profileData.follow_requested
                              ? "Requested"
                              : "Follow"}
                          </button>
                          <button
                            onClick={() => startChat(profileData.username)}
                            className="px-3 py-1.5 rounded-xl border border-zinc-700 text-xs font-semibold"
                          >
                            Message
                          </button>
                          <button
                            onClick={async () => {
                              if (!me) return setAuthModal("login");
                              await fetch(`/api/users/${profileData.username}/block`, { method: "POST" });
                              showToast(profileData.is_blocked ? "User unblocked" : "User blocked");
                              void loadProfile(profileUsername || profileData.username);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-rose-500/40 text-rose-400 text-xs font-semibold"
                          >
                            {profileData.is_blocked ? "Unblock" : "Block"}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="mt-3">
                    <div className="flex items-center gap-1.5 font-bold text-lg">
                      {profileData.display_name}
                      {profileData.is_verified ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : null}
                    </div>
                    <div className={`text-xs ${subtleText}`}>@{profileData.username}</div>
                    {profileData.bio && (
                      <SeeMoreText className="mt-2 text-sm whitespace-pre-wrap break-words" lines={3}>
                        {profileData.bio}
                      </SeeMoreText>
                    )}
                    <div className={`mt-2 flex flex-wrap gap-3 text-xs ${subtleText}`}>
                      {profileData.location && <span>📍 {profileData.location}</span>}
                    </div>
                    <SocialLinkRows links={effectiveLinks(profileData)} className="mt-2" />
                    <div className="mt-3 flex gap-4 text-xs">
                      <span><strong>{profileData.following_count}</strong> <span className={subtleText}>Following</span></span>
                      <span><strong>{profileData.followers_count}</strong> <span className={subtleText}>Followers</span></span>
                      <span><strong>{profileData.posts_count}</strong> <span className={subtleText}>Posts</span></span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Posts ↔ Reposts ↔ Bookmarks ↔ Media: a repost has to be
                  findable on the reposter's profile, or the tap that made it
                  looks like it did nothing. Bookmarks are private, so that tab
                  exists only on your own profile — it replaced the old
                  home-feed tab. Media is on everybody's: what is IN it differs
                  by who is looking, and the endpoint decides that, not the tab. */}
              <div className="flex items-center gap-1 overflow-x-auto" role="tablist" aria-label="Profile sections">
                {((me && profileData.username === me.username
                  ? ["posts", "reposts", "bookmarks", "media"]
                  : ["posts", "reposts", "media"]) as Array<"posts" | "reposts" | "bookmarks" | "media">).map((t) => (
                  <button
                    key={t}
                    role="tab"
                    aria-selected={profileTab === t}
                    onClick={() => {
                      if (profileTab === t) return;
                      // Clear first: the other tab's rows must not linger under
                      // the new heading while the fetch is in flight.
                      setProfilePosts([]);
                      setProfileTab(t);
                    }}
                    className={`shrink-0 px-4 py-1.5 rounded-xl text-xs font-semibold transition ${
                      profileTab === t
                        ? "bg-emerald-600 text-white"
                        : `border border-zinc-700 ${subtleText} hover:text-white`
                    }`}
                  >
                    {t === "posts"
                      ? "Posts"
                      : t === "reposts"
                        ? "Reposts"
                        : t === "bookmarks"
                          ? "Bookmarks"
                          : "Media"}
                  </button>
                ))}
              </div>

              {profileTab === "media" ? (
                <MediaGallery
                  items={profileMedia}
                  totals={profileMediaTotals}
                  scope={profileMediaScope}
                  restricted={profileMediaRestricted}
                  loading={profileMediaLoading}
                  loadingMore={profileMediaLoadingMore}
                  failed={profileMediaFailure}
                  nextCursor={profileMediaCursor}
                  filter={profileMediaFilter}
                  visibility={profileMediaVisibility}
                  dataSaver={dataSaver}
                  ownerName={profileData.display_name || profileData.username}
                  onFilter={(k) => {
                    // The new value goes to the fetch explicitly: setState has
                    // not landed yet, and reading the old one would request the
                    // page the chip just left.
                    setProfileMediaFilter(k);
                    if (profileUsername) {
                      void loadProfileMedia(profileUsername, { filter: k, visibility: profileMediaVisibility });
                    }
                  }}
                  onVisibility={(v) => {
                    setProfileMediaVisibility(v);
                    if (profileUsername) {
                      void loadProfileMedia(profileUsername, { filter: profileMediaFilter, visibility: v });
                    }
                  }}
                  onLoadMore={() => {
                    if (profileUsername && profileMediaCursor) {
                      void loadProfileMedia(profileUsername, {
                        cursor: profileMediaCursor,
                        filter: profileMediaFilter,
                        visibility: profileMediaVisibility,
                        append: true,
                      });
                    }
                  }}
                  onRetry={() => {
                    if (profileUsername) {
                      void loadProfileMedia(profileUsername, {
                        filter: profileMediaFilter,
                        visibility: profileMediaVisibility,
                      });
                    }
                  }}
                />
              ) : (
              <div className="space-y-3">
                {profilePostsFailure && profilePosts.length === 0 ? (
                  <LoadFailed
                    variant="inline"
                    reason={profilePostsFailure}
                    onRetry={profileUsername ? () => void loadProfile(profileUsername, profileTab) : null}
                  />
                ) : null}
                {profilePosts.map(renderPostCard)}
                {/* Inside the non-media branch, so `profileTab` is already narrowed to
                    posts/reposts/bookmarks — the media tab has its own empty states. */}
                {profileTab !== "posts" && !profileLoading && !profilePostsFailure && profilePosts.length === 0 ? (
                  <div className={`rounded-2xl border border-dashed border-zinc-700 p-6 text-center text-sm ${subtleText}`}>
                    {profileTab === "reposts"
                      ? profileData && me && profileData.username === me.username
                        ? "You haven't reposted anything yet. Tap the repost icon on a post to share it with your followers."
                        : "No reposts yet."
                      : "Nothing saved yet. Tap the bookmark icon on any post and it will wait for you here — only you can see this list."}
                  </div>
                ) : null}
              </div>
              )}
            </div>
          )}

          {/* ADMIN DASHBOARD VIEW */}
          {/* SETTINGS VIEW */}
          {/* SETTINGS — a hub of focused pages, not one long column. */}
          {view === "settings" && me && settingsPage === "wallet" && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSettingsPage("index")}
                  aria-label="Back to settings"
                  className={`p-2 -ml-2 rounded-full ${"hover:bg-zinc-200 dark:hover:bg-white/10"}`}
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div className="min-w-0">
                  <h1 className="text-lg font-bold flex items-center gap-1.5">
                    <Wallet className="w-5 h-5 text-emerald-400" /> Elsku Wallet
                  </h1>
                  <p className={`text-[11px] ${subtleText}`}>Balance, funding, payouts and activity</p>
                </div>
              </div>

              {/* Account + Pro card */}
              <div className={`rounded-xl border p-3.5 flex items-center justify-between gap-2 ${"border-zinc-200 bg-zinc-50 dark:border-[#222e35] dark:bg-[#0b141a]/60"}`}>
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={me.display_name} url={me.avatar_url} />
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate flex items-center gap-1.5">
                      {me.display_name}
                      {me.is_verified ? <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> : null}
                    </div>
                    <div className={`text-xs truncate ${subtleText}`}>@{me.username}</div>
                  </div>
                </div>
                {Number(me.pro_until || 0) > Date.now() ? (
                  <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-400 text-[10px] font-bold whitespace-nowrap">
                    Pro · {new Date(Number(me.pro_until)).toLocaleDateString(dateLocale(appearance.dateStyle, undefined))}
                  </span>
                ) : (
                  <button
                    onClick={() => spendFromWallet({ type: "pro_subscription" })}
                    disabled={paying}
                    title="30 days of the Elsku Pro badge, paid from your Elsku Wallet"
                    className="px-3 py-1.5 rounded-xl bg-amber-500 text-zinc-950 text-xs font-bold whitespace-nowrap disabled:opacity-60"
                  >
                    Go Pro · $2
                  </button>
                )}
              </div>

                    <div className="space-y-3">
                      {/* Watch & earn (rewarded ads) */}
                      <div className="rounded-2xl border border-amber-400/30 bg-amber-500/5 p-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-bold flex items-center gap-1.5">
                              <Gift className="w-4 h-4 text-amber-400" /> Watch &amp; earn
                            </div>
                            <p className={`text-[11px] ${subtleText}`}>
                              Watch a short ad to the end and keep half of what the advertiser paid.
                              {rewardInfo
                                ? ` ${rewardInfo.remaining_today}/${rewardInfo.cap_per_day} left today.`
                                : ""}
                            </p>
                          </div>
                          {rewardInfo && rewardInfo.earned_total_cents > 0 && (
                            <span className="shrink-0 text-[10px] font-bold text-emerald-400">
                              Earned {fmtUsd(rewardInfo.earned_total_cents)} total
                            </span>
                          )}
                        </div>
                        <button
                          onClick={() => setRewardPlayerOpen(true)}
                          disabled={rewardInfo ? !rewardInfo.available || rewardInfo.remaining_today <= 0 : false}
                          className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-xs font-black px-3 py-2.5"
                        >
                          {rewardInfo && rewardInfo.remaining_today <= 0
                            ? "Daily limit reached — back tomorrow"
                            : rewardInfo && !rewardInfo.available
                              ? "No rewarded ads right now"
                              : "▶ Watch an ad to earn"}
                        </button>
                        {rewardInfo && rewardInfo.earned_today_cents > 0 && (
                          <p className={`text-[10px] ${subtleText}`}>
                            {fmtUsd(rewardInfo.earned_today_cents)} earned today · rewards land in this wallet instantly
                          </p>
                        )}
                      </div>

                      {/* Balance card */}
                      <div className="relative overflow-hidden rounded-2xl border border-emerald-400/25 bg-gradient-to-br from-[#104c3a] via-[#0a2e24] to-[#030f0b] p-5 text-white shadow-[0_18px_50px_-12px_rgba(16,185,129,0.45)]">
                        <div aria-hidden className="absolute -top-20 -right-16 w-56 h-56 rounded-full bg-emerald-400/20 blur-3xl" />
                        <div aria-hidden className="absolute -bottom-24 -left-16 w-56 h-56 rounded-full bg-teal-500/10 blur-3xl" />
                        <div aria-hidden className="absolute top-5 right-5 text-emerald-400/15">
                          <Wallet className="w-16 h-16" strokeWidth={1.4} />
                        </div>

                        <div className="relative">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.24em] text-emerald-300">
                              <Wallet className="w-3.5 h-3.5" /> Elsku Wallet
                            </div>
                            <button
                              type="button"
                              onClick={() => setHideBalance((v) => !v)}
                              aria-label={hideBalance ? "Show balance" : "Hide balance"}
                              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-emerald-200/80 transition"
                            >
                              {hideBalance ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>

                          <div className="mt-4 text-[38px] leading-none font-black tracking-tight tabular-nums text-white">
                            {hideBalance ? "$ • • • • •" : fmtUsd(walletBalance)}
                          </div>
                          <div className="mt-1.5 text-[10px] text-emerald-200/60">
                            Available · spend on tips, boosts &amp; Elsku Pro
                          </div>

                          {/* Earnings at a glance */}
                          <div className="mt-4 grid grid-cols-2 gap-2">
                            <div className="rounded-xl bg-black/35 border border-white/5 px-3 py-2 backdrop-blur-sm">
                              <div className="flex items-center gap-1 text-emerald-300/80 font-bold uppercase tracking-wider text-[8px]">
                                <TrendingUp className="w-3 h-3" /> Total earned
                              </div>
                              <div className="mt-0.5 text-sm font-extrabold tabular-nums">{fmtUsd(walletStats?.total_earned_cents || 0)}</div>
                            </div>
                            <div className="rounded-xl bg-black/35 border border-white/5 px-3 py-2 backdrop-blur-sm">
                              <div className="flex items-center gap-1 text-emerald-300/80 font-bold uppercase tracking-wider text-[8px]">
                                <Zap className="w-3 h-3" /> Tips received
                              </div>
                              <div className="mt-0.5 text-sm font-extrabold tabular-nums">
                                {walletStats?.tips_received_count || 0} {(walletStats?.tips_received_count || 0) === 1 ? "tip" : "tips"}
                              </div>
                            </div>
                          </div>

                          <div className="mt-4 flex gap-2">
                            <button
                              type="button"
                              disabled={paying || walletEffectiveFund < fundMinLocal || fundUsdCents === null}
                              onClick={() => startFlutterwaveCheckout({ type: "wallet_fund", amount: walletEffectiveFund, currency: fundCurrency })}
                              className="flex-1 py-3 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-300 text-emerald-950 text-xs font-black uppercase tracking-wider hover:from-emerald-300 hover:to-teal-200 disabled:opacity-60 disabled:cursor-not-allowed shadow-[0_8px_24px_-8px_rgba(52,211,153,0.7)] active:scale-[0.98] transition"
                            >
                              {paying
                                ? "Opening…"
                                : fundUsdCents === null
                                  ? `Fund ${fundSymbol(fundCurrency)}${walletEffectiveFund.toLocaleString()} — fetching live rate…`
                                  : `Fund ${fundSymbol(fundCurrency)}${walletEffectiveFund.toLocaleString()} (≈ $${(fundUsdCents / 100).toFixed(2)})`}
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowWithdraw((v) => !v)}
                              aria-expanded={showWithdraw}
                              className="flex-1 py-3 rounded-xl border border-emerald-300/40 bg-emerald-400/10 hover:bg-emerald-400/20 text-emerald-100 text-xs font-black uppercase tracking-wider active:scale-[0.98] transition"
                            >
                              {showWithdraw ? "Close" : "Withdraw"}
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => openCreateAd()}
                            className="mt-2 w-full py-3 rounded-xl border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 text-amber-200 text-[11px] font-black uppercase tracking-wider active:scale-[0.99] transition flex items-center justify-center gap-2"
                          >
                            <Megaphone className="w-4 h-4" /> Create an Ad — promote your brand or post
                          </button>
                        </div>
                      </div>

                      {/* Fund options */}
                      <div className={`rounded-2xl border p-4 ${"border-zinc-200 bg-white dark:border-[#1f2c34] dark:bg-[#0e1a1f]"}`}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-500">Top up your wallet</div>
                          <span className="text-[9px] text-zinc-500">Secure checkout · Flutterwave</span>
                        </div>
                        <div className="mt-2.5 flex items-center gap-2">
                          <label className={`text-[10px] font-bold ${subtleText}`} htmlFor="fund-currency">Your currency</label>
                          <select
                            id="fund-currency"
                            value={fundCurrency}
                            onChange={(e) => {
                              const c = e.target.value;
                              setFundCurrency(c);
                              if (typeof window !== "undefined") window.localStorage.setItem("elsku_fund_ccy", c);
                              setFundCustom("");
                              setFundAmount(liveRates[c] ? Math.max(1, Math.round(5 * liveRates[c])) : c === "USD" ? 5 : fundAmount);
                            }}
                            className={`rounded-lg border px-2 py-1.5 text-[11px] font-bold outline-none ${"bg-white border-zinc-300 dark:bg-[#0b141a] dark:border-[#222e35] dark:text-zinc-200"}`}
                          >
                            {FUND_CURRENCIES.map((c) => (
                              <option key={c.code} value={c.code}>{c.label}</option>
                            ))}
                          </select>
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          {fundQuickAmounts.map((amt) => {
                            const active = !fundCustom && fundAmount === amt;
                            return (
                              <button
                                key={amt}
                                type="button"
                                onClick={() => { setFundAmount(amt); setFundCustom(""); }}
                                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border tabular-nums transition ${
                                  active
                                    ? "bg-emerald-600 border-emerald-500 text-white shadow-[0_4px_14px_-4px_rgba(16,185,129,0.6)]"
                                    : "border-zinc-300 text-zinc-700 hover:border-emerald-500 hover:text-emerald-700 dark:border-[#222e35] dark:text-zinc-300 dark:hover:border-emerald-600 dark:hover:text-emerald-300"
                                }`}
                              >
                                {fundSymbol(fundCurrency)}{amt.toLocaleString()}
                              </button>
                            );
                          })}
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-zinc-500">{fundSymbol(fundCurrency)}</span>
                            <input
                              type="number"
                              min={fundMinLocal}
                              value={fundCustom}
                              onChange={(e) => setFundCustom(e.target.value)}
                              placeholder="Custom"
                              aria-label="Custom fund amount"
                              className={`w-24 pl-7 pr-2 py-1.5 rounded-lg text-[11px] font-bold border outline-none tabular-nums ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                            />
                          </div>
                        </div>
                        <p className="mt-2 text-[9px] text-zinc-500">
                          Minimum $2 · charged in {fundCurrency} and credited to your wallet as USD at the rate shown above (updates daily; Elsku takes no spread) · your bank or Flutterwave may deduct a small checkout fee from the local charge · no card details touch Elsku
                        </p>
                      </div>

                      {/* Withdraw sheet */}
                      {showWithdraw && (
                        <div className={`rounded-2xl border p-4 space-y-2.5 ${"border-emerald-200 bg-emerald-50/60 dark:border-emerald-500/25 dark:bg-[#0e1a1f]"}`}>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-emerald-500">
                              <Landmark className="w-3.5 h-3.5" /> Withdraw to bank
                            </div>
                            <span className="text-[9px] font-bold text-emerald-600/80">Free · Elsku takes no cut</span>
                          </div>
                          <div className="flex gap-1 rounded-xl bg-black/20 p-1" role="tablist" aria-label="Payout destination">
                            {([
                              { id: "ng_bank", label: "🇳🇬 Naira bank" },
                              { id: "ng_dom_usd", label: "🇳🇬 Domiciliary ($)" },
                              { id: "intl_bank", label: "🌍 International" },
                            ] as const).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                role="tab"
                                aria-selected={payoutMethod === opt.id}
                                onClick={() => setPayoutMethod(opt.id)}
                                className={`flex-1 rounded-lg px-2 py-1.5 text-[10px] font-bold transition ${
                                  payoutMethod === opt.id ? "bg-emerald-600 text-white shadow" : "text-emerald-200/70 hover:text-emerald-100"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>

                          {payoutMethod === "ng_bank" && savedBank && (
                            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
                              <Landmark className="w-4 h-4 text-emerald-400 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-bold truncate">{savedBank.bank_name} · •••{savedBank.account_number.slice(-4)}</div>
                                <div className="text-[9px] text-zinc-500 truncate">{savedBank.account_name}</div>
                              </div>
                              <span className="shrink-0 text-[8px] font-black uppercase tracking-wider text-emerald-500 border border-emerald-500/30 rounded px-1.5 py-0.5">Saved</span>
                            </div>
                          )}

                          <input
                            type="number"
                            min={payoutMethod === "ng_bank" ? 2 : 10}
                            value={withdrawAmount}
                            onChange={(e) => setWithdrawAmount(e.target.value)}
                            placeholder={payoutMethod === "ng_bank" ? "Amount in $ (USD)" : "Amount in $ (min $10)"}
                            aria-label="Withdrawal amount in dollars"
                            className={`w-full rounded-xl px-3 py-2.5 text-sm font-bold border outline-none tabular-nums ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                          />
                          <div className="flex gap-1.5">
                            {(payoutMethod !== "ng_bank"
                              ? [
                                  { label: "$10", value: "10" },
                                  { label: "$25", value: "25" },
                                  { label: "$50", value: "50" },
                                  { label: "Max", value: String(walletBalance / 100) },
                                ]
                              : [
                                  { label: "$2", value: "2" },
                                  { label: "$5", value: "5" },
                                  { label: "$10", value: "10" },
                                  { label: "Max", value: String(walletBalance / 100) },
                                ]
                            ).map((chip) => (
                              <button
                                key={chip.label}
                                type="button"
                                onClick={() => setWithdrawAmount(chip.value)}
                                className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold border transition ${
                                  withdrawAmount === chip.value
                                    ? "bg-emerald-600 border-emerald-500 text-white"
                                    : "border-zinc-300 text-zinc-700 hover:border-emerald-500 dark:border-[#222e35] dark:text-zinc-300 dark:hover:border-emerald-600"
                                }`}
                              >
                                {chip.label}
                              </button>
                            ))}
                          </div>

                          {payoutMethod === "ng_dom_usd" ? (
                            <div className="space-y-2">
                              <select
                                value={domBank}
                                onChange={(e) => setDomBank(e.target.value)}
                                aria-label="Bank"
                                className={`w-full rounded-xl px-3 py-2.5 text-xs border outline-none ${"bg-white border-zinc-300 dark:bg-[#0b141a] dark:border-[#222e35]"}`}
                              >
                                {BANKS.map((b) => (
                                  <option key={b.code} value={`${b.code}|${b.name}`}>{b.name}</option>
                                ))}
                              </select>
                              <input
                                type="text"
                                maxLength={10}
                                inputMode="numeric"
                                value={domAcctNum}
                                onChange={(e) => setDomAcctNum(e.target.value.replace(/\D/g, ""))}
                                placeholder="10-digit USD domiciliary account number"
                                aria-label="Domiciliary account number"
                                className={`w-full rounded-xl px-3 py-2.5 text-xs border outline-none tabular-nums ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                              />
                              <input
                                value={domAcctName}
                                onChange={(e) => setDomAcctName(e.target.value)}
                                placeholder="Name on the domiciliary account"
                                aria-label="Account name"
                                className={`w-full rounded-xl px-3 py-2.5 text-xs border outline-none ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                              />
                              <p className="text-[9px] text-amber-200/80">USD is paid directly — no conversion. If your bank or Flutterwave rejects USD-to-domiciliary transfers, your wallet is refunded automatically.</p>
                            </div>
                          ) : payoutMethod === "intl_bank" ? (
                            <div className="space-y-2">
                              <input
                                value={intlAccountName}
                                onChange={(e) => setIntlAccountName(e.target.value)}
                                placeholder="Account holder's full name (as on the account)"
                                aria-label="Account holder name"
                                className={`w-full rounded-xl px-3 py-2.5 text-xs border outline-none ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                              />
                              <input
                                value={intlBankName}
                                onChange={(e) => setIntlBankName(e.target.value)}
                                placeholder="Bank name (e.g. Chase Bank, Deutsche Bank)"
                                aria-label="Bank name"
                                className={`w-full rounded-xl px-3 py-2.5 text-xs border outline-none ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                              />
                              <div className="grid grid-cols-[1fr_1.4fr] gap-2">
                                <input
                                  value={intlCountry}
                                  onChange={(e) => setIntlCountry(e.target.value.toUpperCase().slice(0, 2))}
                                  placeholder="Country (US, GB, DE…)"
                                  aria-label="Bank country ISO-2 code"
                                  maxLength={2}
                                  className={`rounded-xl px-3 py-2.5 text-xs border outline-none uppercase ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                                />
                                <input
                                  value={intlSwift}
                                  onChange={(e) => setIntlSwift(e.target.value.toUpperCase().replace(/[^A-Za-z0-9]/g, ""))}
                                  placeholder="SWIFT / BIC (8 or 11 chars)"
                                  aria-label="SWIFT or BIC code"
                                  maxLength={11}
                                  className={`rounded-xl px-3 py-2.5 text-xs border outline-none uppercase tabular-nums ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                                />
                              </div>
                              <input
                                value={intlAccount}
                                onChange={(e) => setIntlAccount(e.target.value.toUpperCase().replace(/\s+/g, ""))}
                                placeholder="Account number / IBAN"
                                aria-label="Account number or IBAN"
                                className={`w-full rounded-xl px-3 py-2.5 text-xs border outline-none uppercase tabular-nums ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                              />
                              <input
                                value={intlRouting}
                                onChange={(e) => setIntlRouting(e.target.value.replace(/\D/g, ""))}
                                placeholder="Routing / ABA / sort code (US & UK only, optional)"
                                aria-label="Routing number (optional)"
                                inputMode="numeric"
                                className={`w-full rounded-xl px-3 py-2.5 text-xs border outline-none tabular-nums ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                              />
                              <p className="text-[9px] text-amber-200/80">Paid in USD via SWIFT. 2–5 business days; correspondent banks deduct their own fees (not Elsku's cut — Elsku takes none). Your account must be able to receive USD wires.</p>
                            </div>
                          ) : (
                          <>
                          <select
                            value={withdrawBank}
                            onChange={(e) => { setWithdrawBank(e.target.value); setResolvedBankName(""); setBankError(""); }}
                            aria-label="Bank"
                            className={`w-full rounded-xl px-3 py-2.5 text-xs border outline-none ${"bg-white border-zinc-300 dark:bg-[#0b141a] dark:border-[#222e35]"}`}
                          >
                            {savedBank && !BANKS.some((b) => `${b.code}|${b.name}` === `${savedBank.bank_code}|${savedBank.bank_name}`) && (
                              <option value={`${savedBank.bank_code}|${savedBank.bank_name}`}>{savedBank.bank_name} (saved)</option>
                            )}
                            {BANKS.map((b) => (
                              <option key={b.code} value={`${b.code}|${b.name}`}>{b.name}</option>
                            ))}
                          </select>

                          <div className="flex gap-2">
                            <input
                              type="text"
                              maxLength={10}
                              inputMode="numeric"
                              value={withdrawAcctNum}
                              onChange={(e) => { setWithdrawAcctNum(e.target.value.replace(/\D/g, "")); setResolvedBankName(""); setBankError(""); }}
                              placeholder="10-digit account number"
                              aria-label="Account number"
                              className={`flex-1 min-w-0 rounded-xl px-3 py-2.5 text-xs border outline-none tabular-nums ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                            />
                            <button
                              type="button"
                              disabled={withdrawAcctNum.length !== 10 || resolvingBank}
                              onClick={async () => {
                                const [bank_code] = withdrawBank.split("|");
                                setResolvingBank(true);
                                setBankError("");
                                try {
                                  const res = await fetch("/api/wallet/resolve-bank", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ account_number: withdrawAcctNum, bank_code }),
                                  });
                                  const d = await res.json().catch(() => ({}));
                                  if (!res.ok) {
                                    setBankError(d.error || "Could not verify that account");
                                  } else {
                                    setResolvedBankName(String(d.account_name || ""));
                                    setWithdrawAcctName(String(d.account_name || ""));
                                  }
                                } catch {
                                  setBankError("Network error verifying account");
                                } finally {
                                  setResolvingBank(false);
                                }
                              }}
                              className="shrink-0 px-3 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-emerald-300 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition"
                            >
                              {resolvingBank ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                              Verify
                            </button>
                          </div>
                          {bankError && <p className="text-[10px] text-rose-400">{bankError}</p>}
                          {resolvedBankName && (
                            <p className="flex items-center gap-1.5 text-[10px] font-semibold text-emerald-400">
                              <BadgeCheck className="w-3.5 h-3.5 shrink-0" /> {resolvedBankName}
                            </p>
                          )}
                          <input
                            type="text"
                            value={withdrawAcctName}
                            onChange={(e) => setWithdrawAcctName(e.target.value)}
                            placeholder="Account holder full name"
                            aria-label="Account name"
                            className={`w-full rounded-xl px-3 py-2.5 text-xs border outline-none ${"bg-white border-zinc-300 focus:border-emerald-500 dark:bg-[#0b141a] dark:border-[#222e35] dark:focus:border-emerald-600"}`}
                          />

                          <label className="flex items-center gap-2 text-[10px] text-zinc-500 cursor-pointer select-none pt-0.5">
                            <input type="checkbox" checked={saveBank} onChange={(e) => setSaveBank(e.target.checked)} className="accent-emerald-600 w-3.5 h-3.5" />
                            Save this account for next time
                          </label>
                          </>
                          )}

                          {payoutMethod === "ng_bank" && Number(withdrawAmount) > 0 && (
                            <p className="text-[10px] text-zinc-400 tabular-nums">
                              {ngnRate
                                ? `≈ ₦${Math.floor(Number(withdrawAmount) * ngnRate).toLocaleString()} — Flutterwave pays naira at its live rate when your withdrawal executes; Elsku takes no spread`
                                : "Naira amount set by Flutterwave's live rate when your withdrawal executes — Elsku takes no spread"}
                            </p>
                          )}
                          {payoutMethod === "intl_bank" && Number(withdrawAmount) > 0 && (
                            <p className="text-[10px] text-zinc-400 tabular-nums">
                              You'll receive ≈ ${Number(withdrawAmount).toFixed(2)} USD via SWIFT — your bank may deduct correspondent fees
                            </p>
                          )}
                          {payoutMethod === "ng_dom_usd" && Number(withdrawAmount) > 0 && (
                            <p className="text-[10px] text-zinc-400 tabular-nums">
                              You'll receive ${Number(withdrawAmount).toFixed(2)} USD — no conversion, your bank credits your domiciliary account
                            </p>
                          )}

                          <button
                            type="button"
                            disabled={
                              withdrawing ||
                              (payoutMethod === "ng_bank"
                                ? Number(withdrawAmount) < 2 || withdrawAcctNum.length !== 10 || !withdrawAcctName.trim()
                                : payoutMethod === "ng_dom_usd"
                                  ? Number(withdrawAmount) < 10 || domAcctNum.length !== 10 || !domAcctName.trim()
                                  : Number(withdrawAmount) < 10 ||
                                    !intlAccountName.trim() ||
                                    !intlBankName.trim() ||
                                    !/^[A-Z]{2}$/.test(intlCountry) ||
                                    !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(intlSwift) ||
                                    intlAccount.replace(/\s+/g, "").length < 6)
                            }
                            onClick={async () => {
                              const isIntl = payoutMethod === "intl_bank";
                              const isDomUSD = payoutMethod === "ng_dom_usd";
                              const [bank_code, ngBankName] = withdrawBank.split("|");
                              const [domBankCode, domBankName] = domBank.split("|");
                              setWithdrawing(true);
                              // One key per withdrawal intent; a retry of an unknown
                              // outcome reuses it, so the money moves once.
                              if (!withdrawIntentKeyRef.current) {
                                withdrawIntentKeyRef.current =
                                  typeof crypto !== "undefined" && "randomUUID" in crypto
                                    ? crypto.randomUUID()
                                    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
                              }
                              try {
                                const res = await fetch("/api/wallet/withdraw", {
                                  method: "POST",
                                  headers: {
                                    "Content-Type": "application/json",
                                    "Idempotency-Key": withdrawIntentKeyRef.current,
                                  },
                                  body: JSON.stringify(
                                    isIntl
                                      ? {
                                          payout_method: "intl_bank",
                                          amount_cents: Math.round(Number(withdrawAmount) * 100),
                                          bank_name: intlBankName.trim(),
                                          swift_bic: intlSwift.trim().toUpperCase(),
                                          bank_country: intlCountry.trim().toUpperCase(),
                                          account_number: intlAccount.trim().toUpperCase(),
                                          account_name: intlAccountName.trim(),
                                          routing_number: intlRouting || undefined,
                                        }
                                      : isDomUSD
                                        ? {
                                            payout_method: "ng_dom_usd",
                                            amount_cents: Math.round(Number(withdrawAmount) * 100),
                                            bank_code: domBankCode,
                                            bank_name: domBankName,
                                            account_number: domAcctNum,
                                            account_name: domAcctName.trim(),
                                          }
                                        : {
                                          payout_method: "ng_bank",
                                          amount_cents: Math.round(Number(withdrawAmount) * 100),
                                          bank_code,
                                          bank_name: ngBankName,
                                          account_number: withdrawAcctNum,
                                          account_name: withdrawAcctName.trim(),
                                          save_bank: saveBank,
                                        }
                                  ),
                                });
                                const data = await res.json();
                                pulse("withdraw", res.ok ? "ok" : `refused ${res.status}`);
                                if (!res.ok) {
                                  // 502 means the attempt was resolved (refunded), so the
                                  // next try is a new intent. A 5xx that is not a refusal
                                  // may be unknown, so keep the key.
                                  if (res.status < 500 || res.status === 502) withdrawIntentKeyRef.current = null;
                                  showToast(data.error || "Withdrawal failed");
                                } else {
                                  setWalletBalance(Number(data.new_balance_cents ?? walletBalance));
                                  cacheSet("wallet_bal", Number(data.new_balance_cents ?? walletBalance));
                                  if (data.saved_bank) setSavedBank(data.saved_bank);
                                  // Settled or refunded → done. Still pending → the
                                  // key stays so "try again" is a retry, not a second
                                  // payout.
                                  if (data.status !== "pending_payout") withdrawIntentKeyRef.current = null;
                                  setShowWithdraw(false);
                                  showToast(
                                    data.status === "pending_payout"
                                      ? "Withdrawal received — we're confirming it with Flutterwave. You'll be told when it lands."
                                      : data.message || "Withdrawal submitted!"
                                  );
                                  void loadWallet();
                                }
                              } catch {
                                showToast("Network error while submitting withdrawal.");
                              } finally {
                                setWithdrawing(false);
                              }
                            }}
                            className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 disabled:opacity-40 text-emerald-950 text-[11px] font-black uppercase tracking-wider active:scale-[0.99] transition"
                          >
                            {withdrawing
                              ? "Processing…"
                              : payoutMethod === "intl_bank"
                              ? `Withdraw $${(Number(withdrawAmount) || 0).toFixed(2)} via SWIFT`
                              : payoutMethod === "ng_dom_usd"
                              ? `Withdraw $${(Number(withdrawAmount) || 0).toFixed(2)} to domiciliary account`
                              : `Withdraw $${(Number(withdrawAmount) || 0).toFixed(2)} to bank`}
                          </button>
                          <p className="text-[9px] text-zinc-500">Elsku takes no cut — fees shown are the banks’ / Flutterwave’s, not ours. Nigerian payouts: naira at Flutterwave's live rate at execution; instant to T+1. Nigerian domiciliary payouts: plain USD, no conversion (Flutterwave may need the domiciliary account enabled). International payouts: USD via SWIFT to your foreign bank, 2–5 business days, correspondent banks deduct their own fees. If any transfer fails, your wallet is refunded automatically.</p>
                        </div>
                      )}

                      {/* Recent activity */}
                      <div className={`rounded-2xl border p-4 ${"border-zinc-200 bg-white dark:border-[#1f2c34] dark:bg-[#0e1a1f]"}`}>
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-zinc-500">
                            <History className="w-3.5 h-3.5" /> Recent activity
                          </div>
                          <span className="text-[9px] text-zinc-500 tabular-nums">{walletTxs.length} transaction{walletTxs.length === 1 ? "" : "s"}</span>
                        </div>
                        <div className={`mt-2 divide-y ${"divide-zinc-100 dark:divide-white/5"}`}>
                          {walletTxs.slice(0, 10).map((tx) => {
                            const view = walletTxView(tx);
                            const pending = tx.status === "pending" || tx.status === "pending_payout";
                            return (
                              <div key={tx.id} className="flex items-center gap-2.5 py-2">
                                <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${"bg-zinc-100 dark:bg-white/5"}`}>
                                  {view.icon}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="text-[11px] font-semibold truncate">{view.label}</div>
                                  <div className="text-[9px] text-zinc-500">
                                    {timeAgo(tx.created_at)} ago
                                    {pending && <span className="ml-1.5 text-amber-500 font-bold uppercase">· pending</span>}
                                    {tx.status === "failed" && <span className="ml-1.5 text-rose-400 font-bold uppercase">· failed</span>}
                                    {tx.status === "refunded" && <span className="ml-1.5 text-emerald-400 font-bold uppercase">· refunded</span>}
                                    {tx.reversal_state === "partial" && <span className="ml-1.5 text-rose-400 font-bold uppercase">· partly reversed</span>}
                                    {tx.reversal_state === "full" && <span className="ml-1.5 text-rose-400 font-bold uppercase">· reversed</span>}
                                    {tx.reversal_state === "unknown_refundability" && <span className="ml-1.5 text-zinc-500 font-bold uppercase">· refund check unavailable</span>}
                                  </div>
                                  {view.note && <div className="text-[9px] text-zinc-500 leading-snug">{view.note}</div>}
                                </div>
                                <div className={`text-[11px] font-extrabold tabular-nums shrink-0 ${view.amountClass}`}>{view.amount}</div>
                              </div>
                            );
                          })}
                          {walletTxs.length === 0 && (
                            <div className="py-6 text-center">
                              <PiggyBank className="w-7 h-7 mx-auto text-emerald-600/60" />
                              <p className="mt-1.5 text-[11px] font-semibold text-zinc-500">No transactions yet</p>
                              <p className="text-[9px] text-zinc-600">Fund your wallet or earn tips to see activity here.</p>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Creator earnings explainer */}
                      <div className={`rounded-2xl border border-dashed p-3 flex items-start gap-2 ${"border-emerald-300 text-zinc-600 dark:border-emerald-500/25 dark:text-zinc-400"}`}>
                        <TrendingUp className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                        <p className="text-[10px] leading-relaxed">
                          <span className="font-bold text-emerald-500">Creators keep 90%.</span> Every tip sent to you lands in this wallet — withdraw to any Nigerian bank anytime, free. Boosts put your post in front of more people for 72h.
                        </p>
                      </div>
                    </div>
            </div>
          )}

          {view === "settings" && me && settingsPage !== "wallet" && (
            <SettingsHub
              dark={dark}
              me={me}
              appearance={appearance}
              onAppearance={updateAppearance}
              notify={notifyPrefs}
              onNotify={saveNotifyPrefs}
              notifPerm={notifPerm}
              onRequestNotifications={requestNotifications}
              onEditProfile={() => setEditProfileOpen(true)}
              onSaveProfile={saveProfileFlags}
              dataSaver={dataSaver}
              onToast={showToast}
              onLogout={() => setLogoutConfirmOpen(true)}
              onDeleteAccount={confirmDeleteAccount}
              onOpenWallet={() => setSettingsPage("wallet")}
              onOpenAdmin={() => {
                setSettingsReturnView("admin");
                setView("admin");
                void loadAdmin();
              }}
              onClose={goBack}
              initialPage={settingsPage}
            />
          )}


          {view === "admin" && !adminData && (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-xs text-zinc-400">
              {adminError ? (
                <>
                  <div className="text-rose-400 font-semibold">{adminError}</div>
                  <button
                    type="button"
                    onClick={() => void loadAdmin()}
                    className="px-3 py-1.5 rounded-xl bg-zinc-800 text-zinc-200 font-semibold"
                  >
                    Retry
                  </button>
                </>
              ) : (
                <>
                  <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
                  <span>Loading Admin Console…</span>
                </>
              )}
            </div>
          )}

          {view === "admin" && adminData && (
            <div className="space-y-4">
              {/* Console navigation */}
              <div className="sticky top-16 z-30 -mx-1 px-1 py-1.5 flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: "overview", label: "Overview", hint: "KPIs, trends, health, audit" },
                    { id: "console", label: "Console", hint: "Chats, media, funnel, ads, money, safety, people" },
                  ] as const
                )
                  .filter((t) => t.id === "console" || canDo("overview.view"))
                  .map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => goAdminTab(t.id)}
                    aria-current={adminTab === t.id}
                    title={t.hint}
                    className={`rounded-xl px-3 py-2 text-xs font-black transition border ${
                      adminTab === t.id
                        ? "bg-emerald-500 border-emerald-500 text-zinc-950"
                        : "border-zinc-300 bg-white/80 text-zinc-600 hover:bg-white dark:border-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:bg-zinc-900"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
                <span className={`text-[10px] ml-1 ${"text-zinc-500 dark:text-zinc-400"}`}>
                  {adminTab === "overview" ? "Aggregated live from the platform database" : "Operational tools · actions are audit-logged"}
                </span>
              </div>

              {adminTab === "overview" && canDo("overview.view") && (
                <AdminOverview
                  onOpenConsole={() => goAdminTab("console")}
                  onOpenCampaign={canDo("ads.view") ? openCampaignReport : undefined}
                />
              )}

              {adminCampaignId && canDo("ads.view") && (
                <AdminCampaignDrilldown campaignId={adminCampaignId} onClose={closeCampaignReport} />
              )}

              {adminTab === "console" && (
            <div className="space-y-4">

              {/* Console header */}
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <Shield className="w-5 h-5 text-amber-400" /> Admin & Safety Console
                </h2>
                {canDo("system.backup") && (
                  <button
                    onClick={async () => {
                      const res = await fetch("/api/admin", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "trigger_backup" }),
                      });
                      const d = await res.json();
                      showToast(`Backup status: ${d.result?.status || "done"}`);
                      void loadAdmin();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Database className="w-3.5 h-3.5" /> Archive Snapshot
                  </button>
                )}
              </div>

              {/* Who you are in here. Staff see their own grant, so a panel that is
                  missing is never a mystery — and the note says the API agrees. */}
              {staffAccess && !staffAccess.is_owner && (
                <div className={`rounded-2xl border p-3 space-y-1.5 ${cardBg}`}>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold">Your access: {staffAccess.preset_label}</span>
                    <span className={`text-[10px] ${subtleText}`}>{staffAccess.permissions.length} capabilities</span>
                  </div>
                  {staffAccess.preset_summary && <p className={`text-[10px] ${subtleText}`}>{staffAccess.preset_summary}</p>}
                  <div className="flex flex-wrap gap-1">
                    {staffAccess.permissions.map((perm) => (
                      <span key={perm} className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold text-emerald-500">
                        {perm}
                      </span>
                    ))}
                  </div>
                  {staffAccess.note && <p className={`text-[10px] italic ${subtleText}`}>“{staffAccess.note}”</p>}
                  <p className={`text-[10px] ${subtleText}`}>
                    Areas you cannot see are refused by the API too, not just hidden here. Ask an owner to change this.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { label: "Users", val: adminData.stats.users, perm: "" },
                  { label: "Posts", val: adminData.stats.posts, perm: "" },
                  { label: "Circles", val: adminData.stats.communities, perm: "" },
                  { label: "Open Reports", val: adminData.stats.open_reports, perm: "reports.view" },
                ]
                  .filter((s) => !s.perm || canDo(s.perm))
                  .map((s) => (
                  <div key={s.label} className={`rounded-2xl border p-3.5 ${cardBg}`}>
                    <div className={`text-xs ${subtleText}`}>{s.label}</div>
                    <div className="text-2xl font-black mt-1">{String(s.val)}</div>
                  </div>
                ))}
              </div>

              {/* Sub-navigation: every section is deep-linkable (?admin=console&section=…) */}
              <div className="sticky top-16 z-20 -mx-1 px-1 py-1.5 flex gap-1.5 flex-wrap items-center">
                {(
                  [
                    { id: "chats", label: "Chats", count: adminChats.length },
                    { id: "media", label: "Media", count: Number(adminData.stats.media_assets || 0) },
                    { id: "growth", label: "Growth", count: 0 },
                    { id: "ads", label: "Ads", count: adminAds.length },
                    { id: "money", label: "Money", count: Number(adminData.stats.pending_withdrawals || 0) },
                    { id: "safety", label: "Safety", count: Number(adminData.stats.open_reports || 0) + errorOpenCount },
                    { id: "people", label: "People", count: adminData.users.length },
                  ] as const
                )
                  .filter((s) => sectionAllowed(s.id))
                  .map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => goAdminSection(s.id)}
                    aria-current={adminSection === s.id}
                    className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition ${
                      adminSection === s.id
                        ? "border-emerald-500 bg-emerald-500 text-zinc-950"
                        : "border-zinc-300 bg-white/80 text-zinc-600 hover:bg-white dark:border-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:bg-zinc-900"
                    }`}
                  >
                    {s.label}
                    {s.count > 0 && (
                      <span
                        className={`ml-1 rounded-md px-1 text-[9px] font-black tabular-nums ${
                          adminSection === s.id ? "bg-zinc-950/25 text-zinc-950" : "bg-zinc-500/15 text-zinc-500"
                        }`}
                      >
                        {s.count > 99 ? "99+" : s.count}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* ---- chats section ---- */}
              {adminSection === "chats" && sectionAllowed("chats") && (
                <>
              <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <h3 className="text-sm font-bold flex items-center gap-2">
                      <MessageCircle className="w-4 h-4 text-emerald-400" />
                      All Chats (Read-only · Invisible)
                    </h3>
                    <p className={`text-xs ${subtleText}`}>
                      View any DM or group chat without leaving any trace, read receipt, or member record.
                    </p>
                  </div>
                  <input
                    value={adminChatQuery}
                    onChange={(e) => setAdminChatQuery(e.target.value)}
                    placeholder="Search chats or users…"
                    className={`px-3 py-1.5 rounded-xl border text-xs w-56 ${inputBg}`}
                  />
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-zinc-800/60">
                  {adminChats
                    .filter((c) => {
                      const q = adminChatQuery.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        (c.title || "").toLowerCase().includes(q) ||
                        (c.participants || "").toLowerCase().includes(q) ||
                        (c.last_message || "").toLowerCase().includes(q)
                      );
                    })
                    .map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => void openAdminChat(c.id)}
                        className="w-full py-2.5 px-2 text-left hover:bg-zinc-800/40 rounded-lg flex items-center justify-between gap-3 transition"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">
                            {c.is_group ? `Group: ${c.title || "Untitled"}` : `DM: ${c.participants || c.id}`}
                          </div>
                          <div className={`text-[11px] truncate ${subtleText}`}>
                            {c.is_group && c.participants ? `${c.participants} · ` : ""}
                            {c.last_message || "No messages yet"}
                          </div>
                        </div>
                        <div className={`text-[11px] shrink-0 ${subtleText}`}>
                          {c.member_count} members · {c.message_count} msgs
                        </div>
                      </button>
                    ))}
                  {adminChatsLoading && adminChats.length === 0 ? (
                    <Skeleton rows={4} shape="line" label="Loading conversations" className="p-2" />
                  ) : adminChatsFailure && adminChats.length === 0 ? (
                    <LoadFailed
                      variant="inline"
                      reason={adminChatsFailure}
                      onRetry={loadAdminChats}
                      retrying={adminChatsLoading}
                      className="m-2"
                    />
                  ) : (
                    adminChats.length === 0 && (
                      <div className={`py-4 text-center text-xs ${subtleText}`}>
                        {adminChatQuery.trim() ? "No conversations match that search." : "No conversations found."}
                      </div>
                    )
                  )}
                </div>
              </div>

              {adminActiveChat && (
                <div
                  className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
                  onClick={(e) => {
                                        e.stopPropagation();
                    if (e.target === e.currentTarget) setAdminActiveChat(null);
                  }}
                >
                  <div
                    className="w-full max-w-lg max-h-[85vh] rounded-2xl bg-zinc-950 border border-zinc-800 flex flex-col overflow-hidden shadow-2xl"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-zinc-100 truncate">
                          {adminActiveChat.conversation.is_group
                            ? adminActiveChat.conversation.title || "Group Chat"
                            : "Direct Message"}
                        </div>
                        <div className="text-[11px] text-emerald-400">
                          Read-only · Invisible mode (no trace)
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAdminActiveChat(null)}
                        className="px-3 py-1 rounded-lg bg-zinc-800 text-zinc-200 text-xs font-semibold"
                      >
                        Close
                      </button>
                    </div>
                    <div className="px-4 py-2 border-b border-zinc-800/70 text-[11px] text-zinc-400 truncate">
                      Members: {adminActiveChat.members.map((m) => `${m.display_name} (@${m.username})`).join(", ")}
                    </div>
                    <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                      {adminChatLoading ? (
                        <div className="text-center text-xs text-zinc-400 py-8">Loading messages…</div>
                      ) : adminActiveChat.messages.length === 0 ? (
                        <div className="text-center text-xs text-zinc-400 py-8">No messages in this chat.</div>
                      ) : (
                        adminActiveChat.messages.map((m) =>
                          Number(m.is_system) === 1 ? (
                            <div key={m.id} className="flex justify-center">
                              <span className="px-3 py-1.5 rounded-lg bg-zinc-800 text-zinc-400 text-[11px] text-center">
                                ~ {m.content}
                              </span>
                            </div>
                          ) : (
                          <div key={m.id} className="rounded-xl bg-zinc-900 border border-zinc-800/80 p-2.5 text-xs">
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="font-semibold text-emerald-400">
                                {m.sender_name} (@{m.sender_username})
                              </span>
                              <span className="text-[10px] text-zinc-500">
                                {new Date(m.created_at).toLocaleString()}
                              </span>
                            </div>
                            {m.reply_to_content && (
                              <div className="mb-1.5 pl-2 border-l-2 border-emerald-500/60 text-[11px] text-zinc-400 truncate">
                                {m.reply_to_sender ? `${m.reply_to_sender}: ` : ""}
                                {m.reply_to_content}
                              </div>
                            )}
                            {m.is_deleted || Number(m.deleted_for_everyone) === 1 ? (
                              // Deletion hides the message from participants, not from
                              // moderation: admins still see what was actually written.
                              <>
                                <span className="inline-block mb-1 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400 text-[10px] font-semibold">
                                  🚫 deleted for everyone — content retained for moderation
                                </span>
                                {m.media_url && m.media_mime?.startsWith("image/") && (
                                  <div className="rounded-lg overflow-hidden mb-1.5 opacity-70">
                                    <PostMedia url={m.media_url} mime={m.media_mime} alt="deleted attachment" dataSaver={dataSaver} />
                                  </div>
                                )}
                                {m.media_url && m.media_mime?.startsWith("video/") && (
                                  <div className="rounded-lg overflow-hidden mb-1.5 opacity-70">
                                    <PostMedia url={m.media_url} mime={m.media_mime} dataSaver={dataSaver} />
                                  </div>
                                )}
                                {m.media_url && m.media_mime?.startsWith("audio/") && (
                                  <audio src={m.media_url} controls className="w-56 h-8 mb-1 opacity-70" />
                                )}
                                {m.content ? (
                                  <div className="text-zinc-400 line-through whitespace-pre-wrap break-words">{m.content}</div>
                                ) : (
                                  !m.media_url && <span className="italic text-zinc-500">no content stored</span>
                                )}
                              </>
                            ) : (
                              <>
                                {m.media_url && m.media_mime?.startsWith("image/") && (
                                  <div className="rounded-lg overflow-hidden mb-1.5">
                                    <PostMedia url={m.media_url} mime={m.media_mime} alt="attachment" dataSaver={dataSaver} />
                                  </div>
                                )}
                                {m.media_url && m.media_mime?.startsWith("video/") && (
                                  <div className="rounded-lg overflow-hidden mb-1.5">
                                    <PostMedia url={m.media_url} mime={m.media_mime} dataSaver={dataSaver} />
                                  </div>
                                )}
                                {m.media_url && m.media_mime?.startsWith("audio/") && (
                                  <audio src={m.media_url} controls className="w-56 h-8 mb-1" />
                                )}
                                {m.content && (
                                  <div className="text-zinc-100 whitespace-pre-wrap break-words">{m.content}</div>
                                )}
                              </>
                            )}
                            {Number(m.edited_at) > 0 && (
                              <div className="mt-1.5 pt-1.5 border-t border-zinc-800 text-[11px] text-zinc-400 space-y-0.5">
                                <div className="font-semibold text-amber-400">✏️ edited</div>
                                {(m.edits || []).length > 0 && (
                                  <>
                                    <div>
                                      <span className="text-zinc-500">original: </span>
                                      <span className="line-through">{m.edits?.[0]?.content_before || "(empty)"}</span>
                                    </div>
                                    {(m.edits || []).map((e, i) => (
                                      <div key={i}>
                                        <span className="text-zinc-500">edited to: </span>
                                        {e.content_after}
                                        <span className="text-zinc-600"> · {new Date(e.created_at).toLocaleString()}</span>
                                      </div>
                                    ))}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                          )
                        )
                      )}
                    </div>
                  </div>
                </div>
              )}
                </>
              )}

              {/* ---- media section ---- */}
              {adminSection === "media" && sectionAllowed("media") && (
                <>
              {/* Media upload controls + storage monitor */}
              <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold uppercase text-emerald-400">Media Uploads</h3>
                      <p className={`text-[11px] ${subtleText}`}>
                        {adminData.settings?.media_uploads_enabled !== false
                          ? "Enabled platform-wide"
                          : "Disabled platform-wide"}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={adminData.settings?.media_uploads_enabled !== false}
                    aria-label="Toggle media uploads platform-wide"
                    onClick={async () => {
                      const next = !(adminData.settings?.media_uploads_enabled !== false);
                      setAdminData((cur) =>
                        cur ? { ...cur, settings: { ...cur.settings, media_uploads_enabled: next } } : cur
                      );
                      try {
                        const res = await fetch("/api/admin", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "toggle_media_uploads", enabled: next }),
                        });
                        const d = await res.json().catch(() => ({}));
                        if (!res.ok) {
                          setAdminData((cur) =>
                            cur ? { ...cur, settings: { ...cur.settings, media_uploads_enabled: !next } } : cur
                          );
                          showToast(d.error || "Could not update media upload setting");
                          return;
                        }
                        showToast(next ? "Media uploads enabled platform-wide" : "Media uploads disabled platform-wide");
                        void loadAdmin();
                      } catch {
                        setAdminData((cur) =>
                          cur ? { ...cur, settings: { ...cur.settings, media_uploads_enabled: !next } } : cur
                        );
                        showToast("Network error — setting not changed");
                      }
                    }}
                    className={`relative w-12 h-7 rounded-full transition shrink-0 ${
                      adminData.settings?.media_uploads_enabled !== false ? "bg-emerald-600" : "bg-zinc-700"
                    }`}
                  >
                    <span
                      className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${
                        adminData.settings?.media_uploads_enabled !== false ? "left-6" : "left-1"
                      }`}
                    />
                  </button>
                </div>
                <div className="border-t border-zinc-800/60 pt-3 space-y-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">By media type</p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-1.5">
                      {UPLOAD_TYPE_CATEGORIES.map((c) => {
                        const on = adminData.settings?.[c.key] !== false;
                        return (
                          <div key={c.key} className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/70 px-2.5 py-1.5">
                            <div className="min-w-0">
                              <p className="text-[11px] font-semibold leading-tight">{c.label}</p>
                              <p className={`text-[9px] leading-tight ${subtleText}`}>{c.hint}</p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={on}
                              aria-label={`Toggle ${c.label} uploads platform-wide`}
                              onClick={() => void flipSetting(c.key, !on)}
                              className={`relative w-9 h-5 rounded-full transition shrink-0 ${on ? "bg-emerald-600" : "bg-zinc-700"}`}
                            >
                              <span className={`absolute top-[3px] w-3.5 h-3.5 rounded-full bg-white shadow transition-all ${on ? "left-[18px]" : "left-[3px]"}`} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                    <p className={`text-[9px] mt-1 ${subtleText}`}>Disabling Audio files also blocks voice notes (voice notes are audio).</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">By where it&apos;s used</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1.5">
                      {UPLOAD_SURFACE_CATEGORIES.map((c) => {
                        const on = adminData.settings?.[c.key] !== false;
                        return (
                          <div key={c.key} className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/70 px-2.5 py-1.5">
                            <div className="min-w-0">
                              <p className="text-[11px] font-semibold leading-tight">{c.label}</p>
                              <p className={`text-[9px] leading-tight ${subtleText}`}>{c.hint}</p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={on}
                              aria-label={`Toggle ${c.label} uploads platform-wide`}
                              onClick={() => void flipSetting(c.key, !on)}
                              className={`relative w-9 h-5 rounded-full transition shrink-0 ${on ? "bg-emerald-600" : "bg-zinc-700"}`}
                            >
                              <span className={`absolute top-[3px] w-3.5 h-3.5 rounded-full bg-white shadow transition-all ${on ? "left-[18px]" : "left-[3px]"}`} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <p className={`text-[10px] leading-relaxed ${subtleText}`}>
                  The master switch above blocks everything at once. Each switch here blocks just its category, for
                  everyone, until turned back on — an upload must pass its type switch and its where-used switch.
                  Useful for incident response or abuse containment. Per-user overrides live in Users Management.
                </p>
              </div>

              {adminData.media && (
                <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase text-sky-400 flex items-center gap-1.5">
                      <HardDrive className="w-4 h-4" /> Storage Monitor · R2 Free Tier
                    </h3>
                    <span className={`text-[11px] ${subtleText}`}>{adminData.media.assets} files stored</span>
                  </div>
                  {(() => {
                    const used = Number(adminData.media?.bytes || 0);
                    const limit = Number(adminData.media?.limit_bytes || 1);
                    const pct = Math.min(100, (used / limit) * 100);
                    const barColor = pct < 60 ? "bg-emerald-500" : pct < 80 ? "bg-amber-500" : "bg-rose-500";
                    const remaining = Math.max(0, limit - used);
                    return (
                      <>
                        <div className="flex items-end justify-between gap-2">
                          <div>
                            <div className="text-2xl font-black leading-none">{fmtBytes(used)}</div>
                            <div className={`text-[11px] mt-1 ${subtleText}`}>
                              used of {fmtBytes(limit)} free · {fmtBytes(remaining)} remaining
                            </div>
                          </div>
                          <div
                            className={`text-sm font-bold ${
                              pct < 60 ? "text-emerald-400" : pct < 80 ? "text-amber-400" : "text-rose-400"
                            }`}
                          >
                            {pct.toFixed(1)}%
                          </div>
                        </div>
                        <div className="h-2.5 rounded-full bg-zinc-800 overflow-hidden" aria-hidden="true">
                          <div
                            style={{ width: `${Math.max(pct, 1.5)}%` }}
                            className={`h-full rounded-full transition-all ${barColor}`}
                          />
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {adminData.media.by_kind.length === 0 && (
                            <div className={`col-span-3 text-[11px] ${subtleText}`}>No media uploaded yet.</div>
                          )}
                          {adminData.media.by_kind.map((k) => (
                            <div key={k.kind} className="rounded-xl border border-zinc-800/60 p-2 text-center">
                              <div className="text-[10px] uppercase font-bold text-zinc-400">{k.kind}</div>
                              <div className="text-sm font-black mt-0.5">{fmtBytes(Number(k.bytes))}</div>
                              <div className={`text-[10px] ${subtleText}`}>{k.assets} file{k.assets === 1 ? "" : "s"}</div>
                            </div>
                          ))}
                        </div>
                        {adminData.media.largest.length > 0 && (
                          <div>
                            <div className="text-[10px] uppercase font-bold text-zinc-400 mb-1">Largest files</div>
                            <div className="space-y-1">
                              {adminData.media.largest.map((f) => (
                                <div
                                  key={String(f.id)}
                                  className="flex items-center justify-between gap-2 text-[11px] py-1 border-b border-zinc-800/40 last:border-0"
                                >
                                  <span className="truncate text-zinc-300" title={String(f.filename)}>
                                    {String(f.filename)}
                                  </span>
                                  <span className={`shrink-0 ${subtleText}`}>
                                    @{String(f.username)} · {fmtBytes(Number(f.size_bytes || 0))}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}
                </>
              )}

              {/* ---- growth section ---- */}
              {adminSection === "growth" && sectionAllowed("growth") && (
                <>
              {/* ---- New-user funnel — admin only ---- */}
              <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold uppercase text-emerald-400">New-user funnel</h3>
                    <p className={`text-[10px] mt-0.5 ${subtleText}`}>
                      Signups in the last {funnel?.cohort_days ?? 30} days, and what they actually did.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadFunnel()}
                    className="text-[10px] font-semibold underline underline-offset-2 text-zinc-400 hover:text-zinc-200"
                  >
                    Refresh
                  </button>
                </div>
                {!funnel ? (
                  <p className={`text-xs ${subtleText}`}>Loading…</p>
                ) : funnel.signups === 0 ? (
                  <p className={`text-xs ${subtleText}`}>
                    No signups recorded in this window. Events are only counted from{" "}
                    {funnel.tracking_since ? new Date(funnel.tracking_since).toLocaleDateString() : "the first signup"},
                    so this is empty until the next account is created.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {funnel.funnel.map((f, i) => (
                      <div key={f.step} className="flex items-center gap-2 text-[11px]">
                        <span className={`w-28 shrink-0 ${subtleText}`}>{f.label}</span>
                        <div className="flex-1 h-3 rounded-full bg-zinc-800/60 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-500/70"
                            style={{ width: `${Math.max(f.pct_of_signups, f.count > 0 ? 2 : 0)}%` }}
                          />
                        </div>
                        <span className="w-9 text-right font-semibold">{f.count}</span>
                        <span className={`w-24 text-right ${subtleText}`}>
                          {f.pct_of_signups}% of signups
                          {i > 0 && f.count > 0 ? ` · ${f.pct_of_previous}% of prev` : ""}
                        </span>
                      </div>
                    ))}
                    {funnel.partial_cohort && (
                      <p className="text-[10px] text-amber-400/90 pt-1">
                        Partial data: tracking began{" "}
                        {funnel.tracking_since ? new Date(funnel.tracking_since).toLocaleDateString() : "recently"},
                        so earlier signups are missing from the denominator. Percentages are only meaningful for
                        cohorts after that date.
                      </p>
                    )}
                  </div>
                )}
              </div>
                </>
              )}

              {/* ---- ads section ---- */}
              {adminSection === "ads" && sectionAllowed("ads") && (
                <>
              {/* ---- Elsku Ads (house ads) — admin only ---- */}
              <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                <div>
                  <h3 className="text-xs font-bold uppercase text-amber-400">Elsku Ads — House Ads</h3>
                  <p className={`text-[10px] mt-0.5 ${subtleText}`}>
                    Free campaigns make no wallet payouts. Paid campaigns escrow the full budget from your wallet;
                    verified creator views pay the configured share, and unspent funds return when rejected or ended.
                    Every surface is labeled “Ad”.
                  </p>
                </div>

                {canDo("ads.manage") && (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="col-span-2 grid grid-cols-2 rounded-lg border border-zinc-700/70 p-1" role="group" aria-label="Ad payment mode">
                    {(["free", "paid"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={adForm.payment_mode === mode}
                        onClick={() => setAdForm((f) => ({ ...f, payment_mode: mode }))}
                        className={`rounded-md px-3 py-2 font-bold transition ${
                          adForm.payment_mode === mode
                            ? mode === "paid" ? "bg-amber-500 text-zinc-950" : "bg-emerald-500 text-zinc-950"
                            : "text-zinc-400 hover:bg-zinc-800"
                        }`}
                      >
                        {mode === "free" ? "Free" : "Paid"}
                      </button>
                    ))}
                  </div>
                  <p className={`col-span-2 text-[10px] ${adForm.payment_mode === "paid" ? "text-amber-300" : "text-emerald-300"}`}>
                    {adForm.payment_mode === "paid"
                      ? "Paid: the full budget is debited from your wallet now. Creators earn the Creator share % on verified views of their content; no viewer reward is paid. Pause keeps the escrow; reject/end refunds only the unspent balance."
                      : "Free: no wallet debit and no creator or viewer earnings. Budget and cost-per-view only limit and measure delivery."}
                  </p>
                  {adForm.payment_mode === "paid" && adForm.format === "sponsored_poll" && (
                    <p className="col-span-2 -mt-1 text-[10px] text-amber-200/80">
                      A sponsored poll is the campaign’s own post, not a third-party creator placement, so its own impressions do not create a creator payout.
                    </p>
                  )}
                  <input
                    value={adForm.advertiser_name}
                    onChange={(e) => setAdForm((f) => ({ ...f, advertiser_name: e.target.value }))}
                    placeholder="Advertiser / brand name"
                    className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                  />
                  <select
                    value={adForm.format}
                    onChange={(e) => {
                      const format = e.target.value;
                      const type =
                        format === "audio_preroll" ? "audio"
                        : format === "video_preroll" || format === "story_interstitial" || format === "rewarded_video" ? "video"
                        : "image";
                      setAdForm((f) => ({ ...f, format, creative_type: format === "sponsored_poll" ? f.creative_type : type }));
                    }}
                    aria-label="Ad format"
                    className={`rounded-lg border px-2 py-2 outline-none ${inputBg}`}
                  >
                    <option value="video_preroll">Video pre-roll (YouTube-style)</option>
                    <option value="audio_preroll">Voice-note pre-roll (audio sponsor)</option>
                    <option value="image_banner">Image post banner (small)</option>
                    <option value="story_interstitial">Story interstitial (full-screen between statuses)</option>
                    <option value="rewarded_video">Rewarded video (admin ads never pay viewers)</option>
                    <option value="sponsored_poll">Sponsored poll (feed post)</option>
                  </select>
                  {adForm.format !== "sponsored_poll" ? (
                    <select
                      value={adForm.creative_type}
                      onChange={(e) => setAdForm((f) => ({ ...f, creative_type: e.target.value }))}
                      aria-label="Creative type"
                      className={`rounded-lg border px-2 py-2 outline-none ${inputBg}`}
                    >
                      <option value="video">Creative: video</option>
                      <option value="image">Creative: image</option>
                      <option value="audio">Creative: audio</option>
                    </select>
                  ) : (
                    <div />
                  )}
                  {adForm.format !== "sponsored_poll" && (
                    <>
                      <input
                        value={adForm.creative_url}
                        onChange={(e) => setAdForm((f) => ({ ...f, creative_url: e.target.value }))}
                        placeholder="Creative URL (https:// … mp4 / jpg / mp3) or /api/media/<id>"
                        className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                      />
                      {maxAdSecondsFor(adForm.creative_type) !== null && (
                        <p className="col-span-2 -mt-1 text-[10px] text-zinc-500">
                          {adForm.creative_type === "video" ? "Video" : "Audio"} creatives run{" "}
                          {maxAdSecondsFor(adForm.creative_type)}s at most. A campaign created here goes live
                          immediately, so a link whose length cannot be read is refused rather than waved through —
                          upload the file to Elsku if its host will not say how long it is.
                        </p>
                      )}
                    </>
                  )}
                  {adForm.format === "sponsored_poll" && (
                    <>
                      <input
                        value={adForm.question}
                        onChange={(e) => setAdForm((f) => ({ ...f, question: e.target.value }))}
                        placeholder="Poll question (what should the audience decide?)"
                        className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                      />
                      <input
                        value={adForm.options}
                        onChange={(e) => setAdForm((f) => ({ ...f, options: e.target.value }))}
                        placeholder="Options, comma separated (2–4)"
                        className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                      />
                      <input
                        value={adForm.content}
                        onChange={(e) => setAdForm((f) => ({ ...f, content: e.target.value }))}
                        placeholder="Post text shown above the poll (optional)"
                        className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                      />
                    </>
                  )}
                  <input
                    value={adForm.headline}
                    onChange={(e) => setAdForm((f) => ({ ...f, headline: e.target.value }))}
                    placeholder="Headline (shown with the ad)"
                    className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                  />
                  <input
                    value={adForm.brand_logo_url}
                    onChange={(e) => setAdForm((f) => ({ ...f, brand_logo_url: e.target.value }))}
                    placeholder="Brand logo URL (optional)"
                    className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                  />
                  {adForm.format !== "sponsored_poll" && (
                    <>
                      <input
                        value={adForm.cta_url}
                        onChange={(e) => setAdForm((f) => ({ ...f, cta_url: e.target.value }))}
                        placeholder="CTA URL (https://brand.com/offer)"
                        className={`rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                      />
                      <input
                        value={adForm.cta_text}
                        onChange={(e) => setAdForm((f) => ({ ...f, cta_text: e.target.value }))}
                        placeholder="CTA text (e.g. Shop now)"
                        className={`rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                      />
                    </>
                  )}
                  <input
                    value={adForm.budget_usd}
                    onChange={(e) => setAdForm((f) => ({ ...f, budget_usd: e.target.value }))}
                    inputMode="decimal"
                    placeholder={adForm.payment_mode === "paid" ? "Wallet budget $ (escrowed)" : "Delivery budget $"}
                    aria-label={adForm.payment_mode === "paid" ? "Paid campaign budget in dollars" : "Free campaign delivery budget in dollars"}
                    className={`rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                  />
                  <input
                    value={adForm.cpv_usd}
                    onChange={(e) => setAdForm((f) => ({ ...f, cpv_usd: e.target.value }))}
                    inputMode="decimal"
                    placeholder="$ per monetized view (min 0.02)"
                    aria-label="Dollars per monetized view"
                    className={`rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                  />
                  <input
                    value={adForm.creator_share_pct}
                    onChange={(e) => setAdForm((f) => ({ ...f, creator_share_pct: e.target.value }))}
                    inputMode="numeric"
                    placeholder="Creator share % (Paid only, 1–100)"
                    aria-label="Paid campaign creator share percent"
                    className={`rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                  />
                  <select
                    value={adForm.target_gender}
                    onChange={(e) => setAdForm((f) => ({ ...f, target_gender: e.target.value }))}
                    aria-label="Target gender"
                    className={`rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                  >
                    <option value="">Gender: everyone</option>
                    <option value="female">Gender: Female</option>
                    <option value="male">Gender: Male</option>
                    <option value="other">Gender: Other</option>
                  </select>
                  <div className="flex gap-2">
                    <input
                      value={adForm.target_age_min}
                      onChange={(e) => setAdForm((f) => ({ ...f, target_age_min: e.target.value.replace(/[^0-9]/g, "").slice(0, 3) }))}
                      inputMode="numeric"
                      placeholder="Min age (any)"
                      aria-label="Minimum target age"
                      className={`flex-1 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                    />
                    <input
                      value={adForm.target_age_max}
                      onChange={(e) => setAdForm((f) => ({ ...f, target_age_max: e.target.value.replace(/[^0-9]/g, "").slice(0, 3) }))}
                      inputMode="numeric"
                      placeholder="Max age (any)"
                      aria-label="Maximum target age"
                      className={`flex-1 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                    />
                  </div>
                  <p className="text-[10px] text-zinc-400">
                    Gender/age match each viewer's private ad preferences; viewers who haven't set them never match a gender/age target.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="datetime-local"
                      value={adForm.starts_at}
                      onChange={(e) => setAdForm((f) => ({ ...f, starts_at: e.target.value }))}
                      aria-label="Flight start"
                      className={`flex-1 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                    />
                    <input
                      type="datetime-local"
                      value={adForm.ends_at}
                      onChange={(e) => setAdForm((f) => ({ ...f, ends_at: e.target.value }))}
                      aria-label="Flight end"
                      className={`flex-1 rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                    />
                  </div>
                  <select
                    value={adForm.active_hours}
                    onChange={(e) => setAdForm((f) => ({ ...f, active_hours: e.target.value }))}
                    aria-label="Dayparting window"
                    className={`rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                  >
                    <option value="">Hours: all day</option>
                    <option value="6-12">Hours: morning (06–12)</option>
                    <option value="9-17">Hours: workday (09–17)</option>
                    <option value="12-18">Hours: afternoon (12–18)</option>
                    <option value="18-24">Hours: evening (18–24)</option>
                  </select>
                  <select
                    value={adForm.target_segment}
                    onChange={(e) => setAdForm((f) => ({ ...f, target_segment: e.target.value }))}
                    aria-label="First-party audience segment"
                    className={`rounded-lg border px-2.5 py-2 outline-none focus:border-emerald-500 ${inputBg}`}
                  >
                    <option value="">Segment: none (open audience)</option>
                    <option value="followers">Segment: my followers</option>
                    <option value="clickers">Segment: past ad clickers</option>
                    <option value="converters">Segment: past converters</option>
                    <option value="lookalike">Segment: lookalike of my clickers</option>
                  </select>
                  <InterestChips
                    value={adForm.target_interests}
                    onChange={(v) => setAdForm((f) => ({ ...f, target_interests: v }))}
                  />
                  <button
                    onClick={() => void submitAdForm()}
                    disabled={adSaving}
                    className="rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 font-black px-3 py-2"
                  >
                    {adSaving ? "Creating…" : "Create campaign"}
                  </button>
                </div>
                )}

                {adminKybFailure && adminKyb.length === 0 && canDo("kyb.review") && (
                  /* The queue hides itself when empty, so a failed load would
                     silently drop pending verifications off the console. */
                  <LoadFailed variant="inline" reason={adminKybFailure} onRetry={loadAdmin} retrying={adminAdsLoading} />
                )}
                {adminKyb.length > 0 && canDo("kyb.review") && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-2">
                    <div className="text-[11px] font-bold text-amber-300">KYB verification queue ({adminKyb.length})</div>
                    {adminKyb.map((k) => (
                      <div key={k.id} className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-semibold">@{k.username}</span>
                        <span className="text-zinc-300">{k.kyb_business}</span>
                        <span className="text-zinc-500">reg {k.kyb_registration}</span>
                        <span className="text-zinc-500">spend {fmtUsd(Number(k.lifetime_spend_cents || 0))}</span>
                        <button
                          onClick={async () => {
                            const res = await fetch("/api/admin/kyb", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ user_id: k.id, action: "approve" }),
                            });
                            if (res.ok) void loadAdmin();
                          }}
                          className="ml-auto rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-2 py-1"
                        >
                          Approve
                        </button>
                        <button
                          onClick={async () => {
                            const res = await fetch("/api/admin/kyb", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ user_id: k.id, action: "reject" }),
                            });
                            if (res.ok) void loadAdmin();
                          }}
                          className="rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white font-bold px-2 py-1"
                        >
                          Reject
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="space-y-2">
                  {adminAdsLoading && adminAds.length === 0 ? (
                    <Skeleton rows={3} shape="line" label="Loading campaigns" />
                  ) : adminAdsFailure && adminAds.length === 0 ? (
                    <LoadFailed
                      variant="inline"
                      reason={adminAdsFailure}
                      onRetry={loadAdmin}
                      retrying={adminAdsLoading}
                    />
                  ) : adminAds.length === 0 ? (
                    <p className={`text-[11px] ${subtleText}`}>
                      No campaigns yet. Create one above — it starts serving immediately on its surface.
                    </p>
                  ) : (
                    adminAds.map((c) => {
                      const spent = Number(c.spent_cents || 0);
                      const budget = Number(c.budget_cents || 0);
                      const clicks = Number(c.clicks || 0);
                      const imps = Number(c.impressions || 0);
                      const ctr = imps > 0 ? ((clicks / imps) * 100).toFixed(1) : "0.0";
                      // Length is measured from the file, so an over-cap badge here
                      // means a creative that predates the cap (or a cap that was
                      // later lowered). It keeps serving until somebody acts.
                      const capSeconds = maxAdSecondsFor(c.creative_type);
                      const lengthMs = Number(c.creative_duration_ms || 0);
                      const overCap = capSeconds !== null && lengthMs > 0 && Math.ceil(lengthMs / 1000) > capSeconds;
                      const statusCls =
                        c.status === "active"
                          ? "bg-emerald-500/15 text-emerald-400"
                          : c.status === "pending"
                          ? "bg-amber-500/15 text-amber-400"
                          : c.status === "rejected"
                          ? "bg-rose-500/15 text-rose-400"
                          : c.status === "paused"
                          ? "bg-amber-500/15 text-amber-400"
                          : "bg-zinc-700/40 text-zinc-400";
                      return (
                        <div
                          key={c.id}
                          className="rounded-xl border border-zinc-800/60 p-2.5 text-xs flex flex-col sm:flex-row sm:items-center gap-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold">{c.advertiser_name}</span>
                              <span className="text-[9px] uppercase bg-zinc-800 rounded px-1.5 py-0.5 text-zinc-300">
                                {c.format.replace(/_/g, " ")}
                              </span>
                              <span className={`text-[9px] uppercase rounded px-1.5 py-0.5 font-bold ${
                                c.payment_mode === "paid" ? "bg-amber-500/15 text-amber-400"
                                : c.payment_mode === "free" ? "bg-emerald-500/15 text-emerald-400"
                                : "bg-sky-500/15 text-sky-400"
                              }`}>
                                {c.payment_mode === "paid" ? "Paid" : c.payment_mode === "free" ? "Free" : "Advertiser-funded"}
                              </span>
                              <span className={`text-[9px] uppercase rounded px-1.5 py-0.5 font-bold ${statusCls}`}>
                                {c.status === "pending" ? "in review" : c.status}
                              </span>
                              {c.owner_username && (
                                <span className="text-[9px] rounded px-1.5 py-0.5 font-bold bg-sky-500/15 text-sky-400">
                                  by @{c.owner_username}
                                </span>
                              )}
                              {capSeconds !== null && lengthMs > 0 && (
                                <span
                                  className={`text-[9px] rounded px-1.5 py-0.5 font-bold ${
                                    overCap ? "bg-rose-500/15 text-rose-400" : "bg-zinc-800 text-zinc-300"
                                  }`}
                                  title={overCap ? `Over the ${capSeconds}s maximum for ${c.creative_type} ads` : `Measured from the creative file`}
                                >
                                  {fmtVoiceTime(lengthMs / 1000)}
                                  {overCap ? ` · over ${capSeconds}s cap` : ""}
                                </span>
                              )}
                              {capSeconds !== null && lengthMs <= 0 && (
                                <span
                                  className="text-[9px] rounded px-1.5 py-0.5 font-bold bg-zinc-800 text-zinc-500"
                                  title="This creative was stored before lengths were measured"
                                >
                                  length not measured
                                </span>
                              )}
                            </div>
                            {c.headline ? <div className="text-[10px] text-zinc-500 mt-0.5 truncate">{c.headline}</div> : null}
                            <div className="text-[10px] text-zinc-400 mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                              <span>
                                {c.payment_mode === "free" ? "Delivery cap" : "Spent"} {fmtUsd(spent)} / {fmtUsd(budget)}
                              </span>
                              <span>👁 {imps.toLocaleString()}</span>
                              <span>
                                👆 {clicks.toLocaleString()} ({ctr}% CTR)
                              </span>
                              <span>Creator payouts {fmtUsd(Number(c.creator_payouts_cents || 0))}</span>
                              <span>
                                ${(Number(c.cpv_cents || 0) / 100).toFixed(2)}/view · {
                                  c.payment_mode === "free"
                                    ? "no user payout"
                                    : c.format === "sponsored_poll"
                                    ? "no creator payout on own poll"
                                    : `${c.creator_share_pct}% to creator`
                                }
                              </span>
                              {Number(c.refunded_cents || 0) > 0 && (
                                <span className="text-emerald-400">Refunded {fmtUsd(Number(c.refunded_cents))}</span>
                              )}
                            </div>
                            {c.status === "rejected" && c.rejection_reason && (
                              <div className="text-[10px] text-rose-300 mt-0.5">Rejected: {c.rejection_reason}</div>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => openCampaignReport(c.id)}
                              title="Full report: pacing, variants, audience, placements, invoices, audit"
                              className="px-2.5 py-1 rounded-lg border border-zinc-700 text-zinc-300 font-bold hover:bg-zinc-800"
                            >
                              Report
                            </button>
                            {c.status === "pending" && canDo("ads.manage") && (
                              <>
                                <button
                                  onClick={() => void flipAdStatus(c.id, "active")}
                                  className="px-2.5 py-1 rounded-lg border border-emerald-500/40 text-emerald-400 font-bold"
                                >
                                  Approve
                                </button>
                                <button
                                  onClick={async () => {
                                    const reason = await promptText({
                                      title: "Reject this campaign?",
                                      body: "The advertiser sees the reason you give.",
                                      confirmLabel: "Reject",
                                      cancelLabel: "Keep pending",
                                      tone: "danger",
                                      field: {
                                        label: "Rejection reason",
                                        placeholder: "Why this cannot run",
                                        minLength: 3,
                                      },
                                    });
                                    // Cancelling must NOT reject. The old prompt
                                    // wrote `?? ""` before the null check, so a
                                    // cancelled reject rejected anyway with an
                                    // empty reason.
                                    if (reason === null) return;
                                    void flipAdStatus(c.id, "rejected", reason.trim());
                                  }}
                                  className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-400"
                                >
                                  Reject
                                </button>
                              </>
                            )}
                            {c.status === "active" && canDo("ads.manage") && (
                              <button
                                onClick={() => void flipAdStatus(c.id, "paused")}
                                className="px-2.5 py-1 rounded-lg border border-amber-500/40 text-amber-400"
                              >
                                Pause
                              </button>
                            )}
                            {c.status === "paused" && canDo("ads.manage") && (
                              <button
                                onClick={() => void flipAdStatus(c.id, "active")}
                                className="px-2.5 py-1 rounded-lg border border-emerald-500/40 text-emerald-400"
                              >
                                Resume
                              </button>
                            )}
                            {c.status !== "ended" && canDo("ads.manage") && (
                              <button
                                onClick={() => void flipAdStatus(c.id, "ended")}
                                className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-400"
                              >
                                End
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
                </>
              )}

              {/* ---- money section ---- */}
              {adminSection === "money" && sectionAllowed("money") && (
                <>
              {/* ---- Money that needs a human ---- */}
              <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold uppercase text-amber-400">
                      Money awaiting a person
                      {adminMoney &&
                      adminMoney.withdrawals.pending.length +
                        adminMoney.payments.held_for_review.length +
                        adminMoney.reversals.unknown_refundability_count >
                        0
                        ? ` · ${
                            adminMoney.withdrawals.pending.length +
                            adminMoney.payments.held_for_review.length +
                            adminMoney.reversals.unknown_refundability_count
                          }`
                        : " · none"}
                    </h3>
                    <p className={`text-[10px] mt-0.5 ${subtleText}`}>
                      Payouts we can&apos;t confirm, payments we can&apos;t credit, charges we can&apos;t check.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadMoney()}
                    className="text-[10px] font-semibold underline underline-offset-2 text-zinc-400 hover:text-zinc-200"
                  >
                    Refresh
                  </button>
                </div>

                {!adminMoney ? (
                  <p className={`text-xs ${subtleText}`}>Loading…</p>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { label: "Pending payouts", cents: adminMoney.totals.pending_withdrawal_cents },
                        { label: "Held for review", cents: adminMoney.totals.held_for_review_cents },
                        { label: "Clawed back", cents: adminMoney.totals.reversed_cents },
                      ].map((t) => (
                        <div key={t.label} className="rounded-xl border border-zinc-800/60 p-2 text-center">
                          <div className="text-[9px] uppercase font-bold text-zinc-400">{t.label}</div>
                          <div className="text-sm font-black mt-0.5 tabular-nums">{fmtUsd(t.cents)}</div>
                        </div>
                      ))}
                    </div>

                    {/* Stuck withdrawals */}
                    {adminMoney.withdrawals.pending.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] uppercase font-bold text-amber-400">Pending withdrawals</div>
                        {adminMoney.withdrawals.pending.map((w) => (
                          <div key={w.id} className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-2 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-[11px] font-semibold truncate">
                                  @{w.username || "unknown"} · {fmtUsd(w.amount_cents)}
                                </div>
                                <div className={`text-[10px] ${subtleText}`}>
                                  {w.age_minutes < 60
                                    ? `${w.age_minutes}m ago`
                                    : `${Math.floor(w.age_minutes / 60)}h ago`}
                                  {" · "}
                                  <span className="font-mono">{w.tx_ref}</span>
                                </div>
                                <div className={`text-[10px] ${subtleText}`}>
                                  {w.never_seen_by_provider
                                    ? "Flutterwave has not been asked about this yet."
                                    : `Last checked ${w.last_attempt_at ? timeAgo(w.last_attempt_at) : "—"} ago${
                                        w.last_note ? ` · ${w.last_note}` : ""
                                      }`}
                                </div>
                              </div>
                              {canDo("money.settle") && (
                                <button
                                  type="button"
                                  disabled={moneyBusy === w.id}
                                  onClick={() => void settleMoneyRow(w.id)}
                                  className="shrink-0 px-2.5 py-1 rounded-lg border border-amber-500/40 text-amber-300 text-[10px] font-bold disabled:opacity-50"
                                >
                                  {moneyBusy === w.id ? "Asking…" : "Ask Flutterwave"}
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Payments held for review */}
                    {adminMoney.payments.held_for_review.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] uppercase font-bold text-rose-400">Held for review</div>
                        {adminMoney.payments.held_for_review.map((pv) => (
                          <div key={pv.id} className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-2 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-[11px] font-semibold truncate">
                                  @{pv.username || "unknown"} · {pv.type.replace(/_/g, " ")}
                                </div>
                                <div className={`text-[10px] ${subtleText}`}>
                                  Asked for {fmtUsd(pv.expected_cents)} {pv.expected_currency}; provider says{" "}
                                  {pv.paid_amount ?? "?"} {pv.paid_currency || ""}
                                  {pv.charged_amount != null ? ` (charged ${pv.charged_amount})` : ""}
                                </div>
                                <div className={`text-[10px] ${subtleText}`}>
                                  {pv.reason} · {pv.age_minutes < 60 ? `${pv.age_minutes}m` : `${Math.floor(pv.age_minutes / 60)}h`} ago
                                </div>
                              </div>
                              {canDo("money.settle") && (
                                <button
                                  type="button"
                                  disabled={moneyBusy === pv.id}
                                  onClick={() => void settleMoneyRow(pv.id)}
                                  className="shrink-0 px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-300 text-[10px] font-bold disabled:opacity-50"
                                >
                                  {moneyBusy === pv.id ? "Re-checking…" : "Re-check"}
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                        <p className={`text-[10px] ${subtleText}`}>
                          Credit or refund these by hand — a mismatch is never resolved automatically, because
                          crediting the quoted amount would let a small payment buy a large one.
                        </p>
                      </div>
                    )}

                    {/* Campaigns closed because their funding was refunded */}
                    {adminMoney.ad_campaigns.unfunded.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] uppercase font-bold text-amber-400">Ad campaigns un-funded</div>
                        {adminMoney.ad_campaigns.unfunded.map((c) => (
                          <div key={c.id} className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-2">
                            <div className="text-[11px] font-semibold truncate">
                              @{c.username || "unknown"} · {c.advertiser}
                            </div>
                            <div className={`text-[10px] ${subtleText}`}>
                              Their payment was refunded, so {fmtUsd(c.refunded_cents)} of budget was returned and the
                              campaign ended. {fmtUsd(c.spent_cents)} had already been spent on delivered views — Elsku
                              absorbed that rather than clawing it back from creators.
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Reversals we cannot see */}
                    {adminMoney.reversals.unknown_refundability_count > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] uppercase font-bold text-zinc-400">
                          Refund checks that could not run · {adminMoney.reversals.unknown_refundability_count}
                        </div>
                        {adminMoney.reversals.unknown_refundability.slice(0, 5).map((r) => (
                          <div key={r.id} className="flex items-center justify-between gap-2 text-[10px] py-0.5">
                            <span className="truncate text-zinc-300">
                              @{r.username || "unknown"} · {fmtUsd(r.amount_cents)} · {r.type.replace(/_/g, " ")}
                            </span>
                            <span className={`shrink-0 ${subtleText}`}>{r.note || "no provider id"}</span>
                          </div>
                        ))}
                        <p className={`text-[10px] ${subtleText}`}>
                          On these charges we do not know whether money was returned. That is a gap in the books,
                          not a clean result.
                        </p>
                      </div>
                    )}

                    {/* Reversals already applied */}
                    {adminMoney.reversals.rows.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[10px] uppercase font-bold text-zinc-400">Refunded / reversed</div>
                        {adminMoney.reversals.rows.slice(0, 5).map((r) => (
                          <div key={r.id} className="flex items-center justify-between gap-2 text-[10px]">
                            <span className="truncate text-zinc-300">
                              @{r.username || "unknown"} · {r.type.replace(/_/g, " ")}
                            </span>
                            <span className="shrink-0 text-rose-400 font-semibold tabular-nums">
                              −{fmtUsd(r.refund_cents)}
                              {r.state === "partial" ? ` of ${fmtUsd(r.amount_cents)}` : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {adminMoney.withdrawals.pending.length === 0 &&
                      adminMoney.payments.held_for_review.length === 0 &&
                      adminMoney.reversals.unknown_refundability_count === 0 &&
                      adminMoney.ad_campaigns.unfunded.length === 0 && (
                        <p className={`text-[11px] ${subtleText}`}>
                          Nothing is stuck: every payout is confirmed, every payment is credited, and every
                          checkable charge has been checked for refunds.
                        </p>
                      )}
                  </div>
                )}
              </div>
                </>
              )}

              {/* ---- safety section ---- */}
              {adminSection === "safety" && sectionAllowed("safety") && (
                <>
              <div className={`rounded-2xl border p-4 space-y-2 ${cardBg}`}>
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase text-rose-400">
                    Errors {errorOpenCount > 0 ? `· ${errorOpenCount} open` : "· none open"}
                  </h3>
                  <span className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void loadErrors()}
                      className="text-[10px] font-semibold underline underline-offset-2 text-zinc-400 hover:text-zinc-200"
                    >
                      Refresh
                    </button>
                    {errorOpenCount > 0 && canDo("reports.act") && (
                      <button
                        type="button"
                        onClick={() => void setErrorStatus("all", "resolved")}
                        className="text-[10px] font-semibold underline underline-offset-2 text-emerald-400 hover:text-emerald-300"
                      >
                        Resolve all
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void clearErrors()}
                      className="text-[10px] font-semibold underline underline-offset-2 text-zinc-500 hover:text-rose-400"
                    >
                      Clear
                    </button>
                  </span>
                </div>

                <div className="flex gap-1.5">
                  {(["open", "resolved", "all"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setErrorFilter(f)}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize transition ${
                        errorFilter === f
                          ? "bg-rose-500/20 text-rose-300"
                          : `bg-zinc-800/40 ${subtleText} hover:text-zinc-200`
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>

                {/* Grouped view: what is actually happening, newest first */}
                {errorGroups.length > 0 && errorFilter !== "resolved" && (
                  <div className="space-y-1">
                    {errorGroups.slice(0, 5).map((g) => (
                      <div key={g.fingerprint} className="flex items-center gap-2 text-[10px]">
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 font-bold shrink-0">
                          ×{g.occurrences}
                        </span>
                        <span className="truncate flex-1" title={g.group}>
                          {g.group}
                        </span>
                        <span className={`shrink-0 ${subtleText}`}>{new Date(g.last_seen).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                )}

                {trackedErrors.length === 0 ? (
                  <p className={`text-xs ${subtleText}`}>
                    {errorFilter === "open"
                      ? "No open errors. That is the state you want."
                      : errorFilter === "resolved"
                      ? "Nothing resolved yet."
                      : "No errors recorded. Tap Refresh."}
                  </p>
                ) : (
                  trackedErrors.slice(0, 8).map((e) => (
                    <div key={e.id} className="text-[11px] p-2 rounded-xl bg-zinc-800/40 space-y-0.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-rose-300 break-words min-w-0">{e.message}</div>
                        {canDo("reports.act") && (
                          <button
                            type="button"
                            onClick={() => void setErrorStatus([e.id], e.status === "resolved" ? "open" : "resolved")}
                            className={`shrink-0 text-[10px] font-bold underline underline-offset-2 ${
                              e.status === "resolved"
                                ? "text-zinc-400 hover:text-zinc-200"
                                : "text-emerald-400 hover:text-emerald-300"
                            }`}
                          >
                            {e.status === "resolved" ? "Reopen" : "Resolve"}
                          </button>
                        )}
                      </div>
                      <div className={`${subtleText} break-words`}>
                        {e.method} {e.path || "(no path)"} · {e.source}
                        {e.hits > 1 ? ` · ×${e.hits}` : ""} · last{" "}
                        {new Date(e.last_seen_at || e.created_at).toLocaleString()}
                      </div>
                      {e.detail && (
                        <details className="mt-1">
                          <summary className={`cursor-pointer ${subtleText}`}>stack</summary>
                          <pre className="whitespace-pre-wrap break-words text-[10px] mt-1 text-zinc-400">
                            {e.detail}
                          </pre>
                        </details>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className={`rounded-2xl border p-4 space-y-2 ${cardBg}`}>
                <h3 className="text-xs font-bold uppercase text-amber-400">Moderation Queue ({adminData.reports.length})</h3>
                {adminData.reports.length === 0 ? (
                  <p className={`text-xs ${subtleText}`}>No reports in queue.</p>
                ) : (
                  adminData.reports.map((r) => (
                    <div key={String(r.id)} className="flex items-center justify-between gap-2 text-xs p-2.5 rounded-xl bg-zinc-800/40">
                      <div className="min-w-0">
                        <span className="font-semibold">{String(r.target_type)}:{String(r.target_id)}</span> — {String(r.reason)}
                        <span className={`ml-2 px-1.5 py-0.5 rounded bg-zinc-700`}>{String(r.status)}</span>
                        {/* Moderation assist: the queue is priority-ordered
                            server-side; the badge says why at a glance. */}
                        {Number(r.priority || 0) >= 6 ? (
                          <span
                            data-mod-priority="P1"
                            title="Multiple open reports or very fresh — handle first"
                            className="ml-1 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-400 font-bold"
                          >
                            P1
                          </span>
                        ) : Number(r.priority || 0) >= 3 ? (
                          <span
                            data-mod-priority="P2"
                            title="Repeated or recent report"
                            className="ml-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 font-bold"
                          >
                            P2
                          </span>
                        ) : (
                          <span
                            data-mod-priority="P3"
                            title="Single older report"
                            className="ml-1 px-1.5 py-0.5 rounded bg-zinc-700 text-zinc-400 font-bold"
                          >
                            P3
                          </span>
                        )}
                        {(String(r.target_type) === "message" || String(r.target_type) === "conversation") && (
                          <div className="mt-1.5">
                            <button
                              type="button"
                              onClick={() => void openReportContent(String(r.id))}
                              className="text-[10px] font-semibold underline underline-offset-2 text-amber-400 hover:text-amber-300"
                            >
                              {reportContent && String(reportContent.report_id) === String(r.id) ? "Hide content" : "View reported content"}
                            </button>
                            {reportContent && String(reportContent.report_id) === String(r.id) && (
                              <div className="mt-1.5 rounded-lg border border-zinc-700 bg-zinc-900/60 p-2 text-[11px] space-y-1">
                                {reportContent.error ? (
                                  <p className="text-rose-400">{reportContent.error}</p>
                                ) : reportContent.kind === "message" ? (
                                  <>
                                    <p className="opacity-70">
                                      In {reportContent.context?.is_group ? "group" : "chat"}
                                      {reportContent.context?.title ? ` “${reportContent.context.title}”` : ""} · from @
                                      {reportContent.message?.sender_username}
                                    </p>
                                    <p className="whitespace-pre-wrap break-words">
                                      {reportContent.message?.is_deleted
                                        ? "(message was deleted by the sender)"
                                        : reportContent.message?.content || "(media only)"}
                                    </p>
                                    {reportContent.message?.media_url && (
                                      <a
                                        href={String(reportContent.message.media_url)}
                                        target="_blank"
                                        rel="noreferrer noopener"
                                        className="text-emerald-400 underline underline-offset-2"
                                      >
                                        Open attached media
                                      </a>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <p className="opacity-70">
                                      {reportContent.conversation?.is_group ? "Group" : "Chat"} created by @
                                      {reportContent.conversation?.creator_username || "unknown"} ·{" "}
                                      {reportContent.conversation?.member_count} members
                                    </p>
                                    <p className="font-semibold">{reportContent.conversation?.title || "(no title)"}</p>
                                    {reportContent.conversation?.description && (
                                      <p className="whitespace-pre-wrap break-words">{reportContent.conversation.description}</p>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      {/* A POST is flagged, not deleted: there is an author who
                          can be asked, so they get the week. Everything else a
                          report can point at — a message, a conversation, a
                          media row — has no author standing in the app able to
                          act on it, so removal stays the act for those. */}
                      {r.status === "open" && canDo("reports.act") && (r.target_type ?? "post") === "post" && (
                        <button
                          data-admin-flag={r.id}
                          onClick={() => void handleFlagReported(r)}
                          className="px-2.5 py-1 rounded-lg bg-amber-600/90 text-white hover:bg-amber-600 transition-colors"
                        >
                          Flag
                        </button>
                      )}
                      {r.status === "open" &&
                        canDo("reports.act") &&
                        (r.target_type ?? "post") !== "post" && (
                          <button
                            data-admin-remove={r.id}
                            onClick={() => void handleRemoveReported(r)}
                            className="px-2.5 py-1 rounded-lg bg-rose-600/90 text-white hover:bg-rose-600 transition-colors"
                          >
                            Remove
                          </button>
                        )}
                      {r.status === "open" && canDo("reports.act") && (
                        <button
                          onClick={async () => {
                            await fetch("/api/admin", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ action: "resolve_report", report_id: r.id, status: "resolved" }),
                            });
                            void loadAdmin();
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white"
                        >
                          Resolve
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
                </>
              )}

              {/* ---- people section ---- */}
              {adminSection === "people" && sectionAllowed("people") && (
                <>
              {/* Granting and reviewing employee access — the reason this section exists. */}
              {canDo("staff.manage") && (
                <div className={`rounded-2xl border p-4 space-y-3 ${cardBg}`}>
                  <AdminStaff me={staffAccess} onChanged={() => void loadAdmin()} />
                </div>
              )}
              {canDo("users.view") && (
              <div className={`rounded-2xl border p-4 space-y-2 ${cardBg}`}>
                <h3 className="text-xs font-bold uppercase text-emerald-400">Users Management</h3>
                {adminData.users.map((u) => {
                  const mediaOff = Number(u.media_uploads_enabled ?? 1) === 0;
                  const uid = String(u.id);
                  const expanded = userCategoryOpen === uid;
                  const offCount = UPLOAD_CATEGORIES.filter((c) => Number(u[c.key] ?? 1) === 0).length;
                  return (
                  <div key={uid} className="py-1.5 border-b border-zinc-800/50 last:border-0">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold">@{String(u.username)}</span> ({String(u.role)})
                        {u.is_suspended ? <span className="ml-2 text-rose-400">SUSPENDED</span> : null}
                        {mediaOff ? <span className="ml-2 text-amber-400">MEDIA OFF</span> : null}
                        {offCount > 0 && u.role !== "admin" ? <span className="ml-2 text-amber-400/80">{offCount} CATEGOR{offCount === 1 ? "Y" : "IES"} OFF</span> : null}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {u.role !== "admin" && canDo("users.manage") && (
                          <button
                            onClick={() => setUserCategoryOpen(expanded ? null : uid)}
                            title="Per-category media switches for this user"
                            aria-expanded={expanded}
                            aria-label={`Toggle media categories panel for @${String(u.username)}`}
                            className={`p-1.5 rounded-lg border transition-colors ${expanded ? "border-emerald-500/40 text-emerald-400" : "border-zinc-700 text-zinc-400"}`}
                          >
                            <ChevronRight className={`w-3.5 h-3.5 transition-transform ${expanded ? "rotate-90" : ""}`} />
                          </button>
                        )}
                      {u.role !== "admin" && canDo("users.manage") && (
                        <button
                          onClick={async () => {
                            const next = !mediaOff;
                            await fetch("/api/admin", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ action: "toggle_user_media_uploads", user_id: u.id, enabled: next }),
                            });
                            void loadAdmin();
                          }}
                          title={mediaOff ? "Re-enable media uploads for this user" : "Disable media uploads for this user"}
                          className={`px-2.5 py-1 rounded-lg border ${
                            mediaOff
                              ? "border-emerald-500/40 text-emerald-400"
                              : "border-amber-500/40 text-amber-400"
                          }`}
                        >
                          {mediaOff ? "Media on" : "Media off"}
                        </button>
                      )}
                      {u.role !== "admin" && canDo("users.manage") && (
                        <button
                          onClick={async () => {
                            await fetch("/api/admin", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ action: "toggle_suspend", user_id: u.id }),
                            });
                            void loadAdmin();
                          }}
                          className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-400"
                        >
                          {u.is_suspended ? "Unsuspend" : "Suspend"}
                        </button>
                      )}
                      </div>
                    </div>
                    {expanded && u.role !== "admin" && canDo("users.manage") && (
                      <div className="mt-2 rounded-xl border border-zinc-800 bg-zinc-900/50 p-2.5">
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                          {UPLOAD_CATEGORIES.map((c) => {
                            const on = Number(u[c.key] ?? 1) !== 0;
                            return (
                              <div key={c.key} className="flex items-center justify-between gap-1.5 rounded-lg border border-zinc-800/70 px-2 py-1.5">
                                <span className="text-[10px] font-medium leading-tight">{c.label}</span>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={on}
                                  aria-label={`Toggle ${c.label} uploads for @${String(u.username)}`}
                                  onClick={() => void flipUserSetting(uid, c.key, !on)}
                                  className={`relative w-8 h-[18px] rounded-full transition shrink-0 ${on ? "bg-emerald-600" : "bg-zinc-700"}`}
                                >
                                  <span className={`absolute top-[2px] w-3 h-3 rounded-full bg-white shadow transition-all ${on ? "left-[17px]" : "left-[2px]"}`} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                        <p className="mt-1.5 text-[9px] text-zinc-500">
                          Category off here blocks @{String(u.username)} only. Platform-wide switches above still apply.
                        </p>
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
              )}
                </>
              )}

            </div>
              )}
            </div>
          )}
        </main>
        )}

        {/* Right Discovery Sidebar (Desktop) */}
        <aside className="hidden md:block md:col-span-3 space-y-4 sticky top-20 h-fit">
          <div className={`rounded-2xl border p-4 text-[11px] space-y-1 ${cardBg} ${subtleText}`}>
            {/* zinc-300 on this card's white light-mode surface was close to
                invisible; the heading is now legible in both themes. */}
            <div className="font-semibold text-zinc-700 dark:text-zinc-300">Zero-Cost Edge Stack</div>
            <p>SQLite/D1 · R2 Media Ready · PWA Installable · Data-Saver Native</p>
          </div>
        </aside>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className={`md:hidden fixed bottom-0 inset-x-0 z-30 border-t  ${"bg-white/95 border-zinc-200 dark:bg-[#111b21]/95 dark:border-[#222e35]"}`}>
        <div className="grid grid-cols-5 h-15 items-center">
          {[
            { id: "home", icon: Home, label: "Home" },
            { id: "discover", icon: Compass, label: "Search" },
          ].map((item) => {
            const Icon = item.icon;
            const active = view === item.id || (item.id === "home" && view === "circle-feed");
            return (
              <button
                key={item.id}
                onClick={() => {
                  if (item.id === "home") {
                    setActiveCommunityId(null);
                    setActiveCircle(null);
                    setActiveHashtag(null);
                    setHomeTab("foryou");
                    setFeedTab("foryou");
                  }
                  setView(item.id as NavView);
                }}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] ${
                  active ? "text-emerald-400 font-semibold" : subtleText
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="flex items-center justify-center">
            <button
              onClick={() => {
                if (!me) { setAuthModal("login"); return; }
                if (view === "circle-feed") {
                  if (!activeCircle?.is_member) { showToast("Join this Circle to post"); return; }
                  composeInCircle(activeCircle);
                  return;
                }
                setComposerModalOpen(true);
              }}
              aria-label="Create post"
              className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-[#00a884] to-[#128c7e] text-white flex items-center justify-center shadow-lg active:scale-95 transition"
            >
              <Plus className="w-6 h-6" />
            </button>
          </div>

          {[
            { id: "shorts", icon: PlaySquare, label: "Shorts" },
            { id: "messages", icon: MessageCircle, label: "Chat" },
            // Five destinations, and the grid above is `grid-cols-5`: the bar is sized
            // for exactly these. #167 added a sixth (Settings / "You" when signed out)
            // into that same five-column grid, which crushed every tab to a fifth of the
            // width with a sixth item crammed in beside it. Both remain reachable on a
            // phone — Profile from the header avatar, Settings from Profile → Settings —
            // so the entry is removed rather than the grid widened: a phone bar with six
            // targets at this height is worse than one with five and a clear way in.
          ].map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            // The bar's job is to tell you what needs you in a room you are NOT
            // in: the Chat tab wears the unread count everywhere except on the
            // chat list itself, where the rows already badge themselves.
            const navUnread =
              item.id === "messages" && !(view === "messages" && !activeConvId) ? totalUnreadMessages : 0;
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id as NavView)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] ${
                  active ? "text-emerald-400 font-semibold" : subtleText
                }`}
              >
                <span className="relative inline-flex">
                  <Icon className="w-5 h-5" />
                  {navUnread > 0 && (
                    <span
                      data-nav-unread
                      className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-0.5 rounded-full bg-emerald-500 text-white text-[9px] font-bold flex items-center justify-center tabular-nums"
                    >
                      {navUnread > 9 ? "9+" : navUnread}
                    </span>
                  )}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Full-screen Create Post composer with the Status composer Back rhythm. */}
      {composerModalOpen && (
        <form
          onClick={(e) => e.stopPropagation()}
          onSubmit={handleCreatePost}
          aria-label="Create Post composer"
          className="fixed inset-0 z-50 flex flex-col overscroll-contain bg-white text-zinc-900 dark:bg-[#111b21] dark:text-zinc-100"
        >
          <header
            className="shrink-0 border-b border-zinc-200 bg-white/95 backdrop-blur dark:border-[#222e35] dark:bg-[#111b21]/95"
            style={{ paddingTop: "env(safe-area-inset-top)" }}
          >
            <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 py-2.5">
              <button
                type="button"
                onClick={() => void requestComposerClose()}
                disabled={posting || voiceBusy}
                aria-label="Back"
                title="Back"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-zinc-200 text-zinc-600 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-white/10"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div className="min-w-0 flex-1">
                <h3 className="font-bold text-base">Create Post</h3>
                <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                  Share a thought, photo, video, voice note, or poll
                </p>
              </div>
              {posting && <span className="shrink-0 text-[11px] font-semibold text-emerald-500">Posting…</span>}
              {!posting && voiceBusy && <span className="shrink-0 text-[11px] font-semibold text-emerald-500">Attaching…</span>}
            </div>
          </header>

          <div data-post-composer-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-contain mx-auto w-full max-w-2xl space-y-3 px-4 py-4">
            {(composerCommunity || activeCommunityId) && (
              <section className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2" aria-label="Circle post audience">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-wide font-bold text-emerald-400">Posting in Circle</p>
                    <p className="text-sm font-semibold truncate">{composerCircleTitle}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setComposerCommunity("");
                      setComposerTipCents(0);
                      setComposerCircleName("");
                      setComposerCircleType("public");
                      setComposerCircleVisibility("members");
                      setActiveCommunityId(null);
                      setActiveCircle(null);
                      if (view === "circle-feed") {
                        setHomeTab("foryou");
                        setFeedTab("foryou");
                        setView("home");
                      }
                    }}
                    className="shrink-0 text-[11px] underline underline-offset-2 text-zinc-500"
                  >
                    Remove Circle
                  </button>
                </div>
                {composerCircleIsHybrid && (
                  <fieldset className="space-y-1">
                    <legend className="text-[11px] font-semibold">Who can see this post?</legend>
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        { id: "members", label: "Members only" },
                        { id: "public", label: "Public" },
                      ] as const).map((audience) => (
                        <button
                          key={audience.id}
                          type="button"
                          aria-pressed={composerCircleVisibility === audience.id}
                          onClick={() => setComposerCircleVisibility(audience.id)}
                          className={`min-h-11 rounded-xl border px-3 text-xs font-semibold ${
                            composerCircleVisibility === audience.id
                              ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                              : "border-zinc-300 text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                          }`}
                        >
                          {audience.label}
                        </button>
                      ))}
                    </div>
                    <p className={`text-[10px] ${subtleText}`}>As the owner, choose whether this post is public or stays inside the Circle.</p>
                  </fieldset>
                )}
                <fieldset className="space-y-1">
                  <legend className="text-[11px] font-semibold">Attach a tip to this post (optional)</legend>
                  {me?.tips_enabled ? (
                    <>
                      <div className="grid grid-cols-5 gap-2">
                        {[{ label: "None", value: 0 }, ...CIRCLE_TIP_PRESETS_CENTS.map((v) => ({ label: `$${v / 100}`, value: v as number }))].map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={composerTipCents === opt.value}
                            onClick={() => setComposerTipCents(opt.value)}
                            className={`min-h-11 rounded-xl border px-2 text-xs font-semibold ${
                              composerTipCents === opt.value
                                ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                                : "border-zinc-300 text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      <p className={`text-[10px] ${subtleText}`}>Readers see this amount on the post and can tip it to you in one tap — paid from their wallet, you keep 90%.</p>
                    </>
                  ) : (
                    <p className={`text-[10px] ${subtleText}`}>Turn on tips in your profile Settings to attach one to a Circle post.</p>
                  )}
                </fieldset>
              </section>
            )}
            {/* Inline Live Hashtag-Highlighting Editor */}
            <div className={`relative rounded-xl border focus-within:border-emerald-500 overflow-hidden ${inputBg}`}>
              <div
                aria-hidden="true"
                className="pointer-events-none p-3 text-sm leading-5 whitespace-pre-wrap break-words min-h-[104px]"
              >
                {composerText ? (
                  composerText.split(/(#[a-zA-Z0-9_]+)/g).map((part, idx) =>
                    part.startsWith("#") ? (
                      <span key={idx} className="text-emerald-400 font-semibold">
                        {part}
                      </span>
                    ) : (
                      <span key={idx}>{part}</span>
                    )
                  )
                ) : (
                  <span className="opacity-50">
                    {`What's on your mind, ${me?.display_name || "friend"}? Use #hashtags (no spaces, e.g. #NaijaNews)...`}
                  </span>
                )}
                {"\n"}
              </div>
              <textarea
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                rows={4}
                autoFocus
                spellCheck
                className="absolute inset-0 w-full h-full p-3 text-sm leading-5 bg-transparent text-transparent caret-emerald-400 outline-none resize-none selection:bg-emerald-500/30"
              />
            </div>

            {/* Live Hashtag Suggestions & Active Hashtags */}
            {(() => {
              const activeTags = Array.from(
                new Set((composerText.match(/#[a-zA-Z0-9_]+/g) || []).map((t) => t.toLowerCase()))
              );
              const partialMatch = composerText.match(/#([a-zA-Z0-9_]*)$/);
              const partialQuery = partialMatch ? partialMatch[1].toLowerCase() : "";
              const pool = Array.from(
                new Set([
                  ...trendingTopics.filter((t) => t.kind !== "keyword" && /^[a-z0-9_]+$/.test(t.tag)).map((t) => t.tag),
                  ...searchRes.hashtags.map((h) => h.tag),
                  "elsku",
                  "nigeria",
                  "trending",
                  "news",
                ])
              );
              const suggestions = pool
                .filter((tag) => !activeTags.includes(`#${tag.toLowerCase()}`))
                .filter((tag) => (!partialQuery ? true : tag.toLowerCase().includes(partialQuery)))
                .slice(0, 6);

              const insertTag = (tag: string) => {
                if (partialMatch) {
                  setComposerText((prev) => prev.replace(/#[a-zA-Z0-9_]*$/, `#${tag} `));
                } else {
                  setComposerText((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}#${tag} `);
                }
              };

              return (
                <div className="space-y-1.5">
                  {activeTags.length > 0 && (
                    <div className="flex items-center flex-wrap gap-1.5 text-[11px]">
                      <span className={subtleText}>Hashtags:</span>
                      {activeTags.map((t) => (
                        <span key={t} className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-semibold">
                          {t}
                        </span>
                      ))}
                      <span className={`text-[10px] ${subtleText}`}>(join words with no spaces)</span>
                    </div>
                  )}
                  {suggestions.length > 0 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                      <span className={`text-[10px] font-semibold shrink-0 ${subtleText}`}>Suggest:</span>
                      {suggestions.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => insertTag(tag)}
                          className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/25 whitespace-nowrap transition"
                        >
                          +#{tag}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {recording && (
              <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-2xl bg-rose-500/10 border border-rose-500/30">
                <span className="relative flex w-3 h-3 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
                  <span className="relative inline-flex rounded-full w-3 h-3 bg-rose-500" />
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-[11px] font-bold text-rose-400 tabular-nums">Recording… {fmtVoiceTime(recordElapsed / 1000)}</div>
                  <div className="text-[9px] text-rose-300/70">Speak now — tap stop when you&apos;re done</div>
                </div>
                <button
                  type="button"
                  onClick={toggleVoiceRecord}
                  aria-label="Stop recording"
                  className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-[10px] font-bold active:scale-95 transition"
                >
                  <Square className="w-3 h-3" fill="currentColor" /> Stop
                </button>
              </div>
            )}

            {voicePreview && !recording && (
              <div className="px-3 py-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-400">
                    Preview voice note · {fmtVoiceTime(voicePreview.durationSec)}
                  </span>
                  <span className="text-[9px] tabular-nums text-emerald-300/60">{fmtBytes(voicePreview.blob.size)}</span>
                </div>
                <VoiceNotePlayer url={voicePreview.url} durationSec={voicePreview.durationSec} dark />
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={deleteVoiceNote}
                    disabled={voiceBusy}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-rose-500/40 text-rose-400 hover:bg-rose-500/10 disabled:opacity-50 text-[10px] font-bold transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete &amp; re-record
                  </button>
                  <button
                    type="button"
                    onClick={() => void confirmVoiceNote()}
                    disabled={voiceBusy}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-[10px] font-bold active:scale-[0.98] transition"
                  >
                    {voiceBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    {voiceBusy ? "Attaching…" : "Use voice note"}
                  </button>
                </div>
              </div>
            )}

            {/* A rejected pick leaves no attachment behind, so gating the alert on
                composerMedia would hide exactly the error that matters most. */}
            {composerUploadError && (
              <div
                role="alert"
                className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400"
              >
                {composerUploadError}
                {composerMedia ? " Your text and preview are right where you left them." : ""}
                {pickFallback === "image" && (
                  <button
                    type="button"
                    onClick={() => {
                      setPickFallback(null);
                      setComposerUploadError("");
                      openPickSingle();
                    }}
                    className="mt-2 block w-full rounded-lg bg-rose-500/15 px-2 py-1.5 text-left font-semibold active:scale-[0.99]"
                  >
                    Pick one photo instead — some galleries only hand back one at a time
                  </button>
                )}
                {pickFallback === "video" && (
                  <button
                    type="button"
                    onClick={() => {
                      setPickFallback(null);
                      setComposerUploadError("");
                      openPick("video");
                    }}
                    className="mt-2 block w-full rounded-lg bg-rose-500/15 px-2 py-1.5 text-left font-semibold active:scale-[0.99]"
                  >
                    Open the video picker again
                  </button>
                )}
              </div>
            )}

            {composerMediaList.length === 1 && composerMedia && (
              <AttachmentPreview
                url={composerMedia.url}
                mime={composerMedia.mime}
                name={composerMedia.name}
                size={composerMedia.size}
                busy={posting}
                onRemove={() => removeComposerItem(0)}
              />
            )}
            {/* A strip of previews, not a sheet of stamps: three columns at
                thumb height, because the preview's whole job is letting you
                catch the wrong photo BEFORE paying for it — and a 72px stamp
                cannot catch anything. The badge shows slide order, which is
                authorship: the carousel serves slides in exactly this order. */}
            {composerMediaList.length > 1 && (
              <div className="grid grid-cols-3 gap-2">
                {composerMediaList.map((it, i) => (
                  <div key={`${it.url}-${i}`} className="relative h-24">
                    <AttachmentPreview
                      compact
                      url={it.url}
                      mime={it.mime}
                      name={it.name}
                      size={it.size}
                      busy={posting}
                      onRemove={() => removeComposerItem(i)}
                    />
                    <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-bold tabular-nums pointer-events-none">
                      {i + 1}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Discoverability is a feature, not docs: the person who asked for
                carousels had to ask HOW to make one, which is what a first-time
                user will never do. One staged photo therefore teaches that more
                can join, and seven says so instead of silently refusing the
                eighth tap's overflow. */}
            {composerMediaList.length > 0 && composerMedia?.kind === "image" && (
              <div className="text-[11px] text-zinc-400">
                {composerMediaList.length >= MAX_CAROUSEL_SLIDES
                  ? "Seven photos — a full carousel. Remove one to swap."
                  : `${composerMediaList.length} of ${MAX_CAROUSEL_SLIDES} photos — the photo icon adds more.`}
              </div>
            )}

            {/* Posts waiting for a connection, listed where they were handed
                over. Each row says what it carries, why it is still here, and
                the two ways forward: Retry now, or Delete — the only deletion
                there is, and it frees the bytes on this phone with it. */}
            {queuedPosts.length > 0 && (
              <div className="space-y-1.5 p-3 rounded-xl border border-amber-500/30 bg-amber-500/5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-400">
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  {queuedPosts.length} queued to publish when you&rsquo;re back online
                </div>
                {queuedPosts.map((qp) => (
                  <div key={qp.id} className="flex items-center gap-2 text-[11px]">
                    <span className={`truncate max-w-[150px] ${qp.status === "failed" ? "text-rose-400" : "text-zinc-400"}`}>
                      {qp.slides.length > 0
                        ? `${qp.slides.length} photo${qp.slides.length > 1 ? "s" : ""}`
                        : qp.pollOptions.length >= 2
                        ? "Poll"
                        : "Post"}
                      {qp.content ? ` — ${qp.content.slice(0, 40)}` : ""}
                    </span>
                    {qp.status === "failed" && qp.failedReason ? (
                      <span className="truncate max-w-[130px] text-rose-400" title={qp.failedReason}>
                        {qp.failedReason}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        retryOfflinePost(qp.id);
                        void flushOfflinePosts(me?.id || "");
                      }}
                      className="ml-auto underline font-bold text-emerald-400"
                    >
                      Retry
                    </button>
                    <button type="button" onClick={() => removeOfflinePost(qp.id)} className="underline text-rose-300">
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* The surface a post lands on is decided by its media kind, and until
                now nothing said so out loud — which is how "I uploaded a video,
                where is my Short?" became a support question. The chip states the
                routing the server will apply: video posts are served by the Shorts
                & Video tab, everything else lives in the home feed. */}
            {composerMedia?.kind === "video" && !showPollBuilder ? (
              <div className="flex items-center gap-1.5 text-[11px] text-sky-400">
                <Film className="w-3.5 h-3.5 shrink-0" />
                Will publish to your Shorts &amp; Video feed
              </div>
            ) : null}

            {showPollBuilder && (
              <div className="space-y-2 p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5">
                <div className="text-xs font-semibold text-emerald-400">Poll Options</div>
                {pollOptions.map((opt, idx) => (
                  <input
                    key={idx}
                    value={opt}
                    onChange={(e) => {
                      const next = [...pollOptions];
                      next[idx] = e.target.value;
                      setPollOptions(next);
                    }}
                    placeholder={`Option ${idx + 1}`}
                    className={`w-full rounded-lg border px-3 py-1.5 text-xs ${inputBg}`}
                  />
                ))}
                {pollOptions.length < 4 && (
                  <button
                    type="button"
                    onClick={() => setPollOptions([...pollOptions, ""])}
                    className="text-xs text-emerald-400 hover:underline"
                  >
                    + Add option
                  </button>
                )}
              </div>
            )}
          </div>

          <footer
            data-post-composer-dock
            className="shrink-0 border-t border-zinc-200 bg-white px-4 pt-3 dark:border-[#222e35] dark:bg-[#111b21]"
            style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}
          >
            <div className="mx-auto w-full max-w-2xl space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1.5">
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) => handlePickComposerFile(e, "image")}
                    className="hidden"
                  />
                  <input
                    ref={videoInputRef}
                    type="file"
                    accept="video/mp4,video/webm"
                    onChange={(e) => handlePickComposerFile(e, "video")}
                    className="hidden"
                  />
                  <input
                    ref={singleImageInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={(e) => handlePickComposerFile(e, "image")}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => openPick("image")}
                    title="Upload photos — up to seven per post"
                    aria-label="Upload photos — up to seven per post"
                    className="p-2 rounded-xl hover:bg-emerald-500/15 text-emerald-400"
                  >
                    <ImageIcon className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openPick("video")}
                    title="Upload a Short (MP4 or WebM video)"
                    aria-label="Upload a Short (MP4 or WebM video)"
                    className="p-2 rounded-xl hover:bg-emerald-500/15 text-emerald-400"
                  >
                    <Film className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={toggleVoiceRecord}
                    disabled={voiceBusy}
                    title={recording ? "Stop recording" : "Record voice note"}
                    aria-label={recording ? "Stop recording" : "Record voice note"}
                    className={`p-2 rounded-xl disabled:opacity-50 ${recording ? "bg-rose-500 text-white animate-pulse" : "hover:bg-emerald-500/15 text-emerald-400"}`}
                  >
                    {recording ? <Square className="w-5 h-5" fill="currentColor" /> : <Mic className="w-5 h-5" />}
                  </button>
                  <button
                    type="button"
                    onClick={togglePollBuilder}
                    title="Create poll"
                    className={`p-2 rounded-xl ${showPollBuilder ? "bg-emerald-500/20 text-emerald-300" : "hover:bg-emerald-500/15 text-emerald-400"}`}
                  >
                    <BarChart3 className="w-5 h-5" />
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={posting || recording || voiceBusy || Boolean(voicePreview)}
                  title={voicePreview ? "Use or delete the voice preview first" : recording ? "Stop recording first" : undefined}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {posting ? "Posting..." : "Post"}
                </button>
              </div>
              {/* Build stamp stays in the dock so failure screenshots identify this code. */}
              <div data-build-stamp className="select-none pt-1 text-center text-[9px] opacity-40">
                build {BUILD_ID}
              </div>
              {/* A permanent door to the instrument. The APK shell has no address
                  bar, and the stall line only speaks when the stage is silent —
                  so the composer's foot, which every failure report already
                  photographs, also carries the probe's door. */}
              <div className="select-none pb-1 text-center text-[9px] opacity-40">
                <a href="/diagnostics/video" data-probe-door className="underline">
                  video not playing? run the probe
                </a>
              </div>
            </div>
          </footer>
        </form>
      )}

      {showStoryAd && <StoryAdSlide onDone={() => setShowStoryAd(false)} />}
      {rewardPlayerOpen && (
        <RewardedAdPlayer
          onClose={() => {
            setRewardPlayerOpen(false);
            void loadRewards();
          }}
          onReward={() => {
            void loadWallet();
            void loadRewards();
          }}
        />
      )}

      {/* The whole photo, one tap from the feed: bounded stage, contained
          image, three doors out (cross, backdrop, Escape) and a swipe through
          the slides when the post is a carousel. */}
      {photoViewer && (
        <PhotoViewer
          slides={photoViewer.slides}
          index={photoViewer.index}
          onClose={() => setPhotoViewer(null)}
        />
      )}

      {/* Story Viewer Modal */}
      {activeStory && (() => {
        const isMine = Boolean(me && activeStory.author_id === me.id);
        const storyTextLayout = normalizeStoryTextLayout({
          text_x: activeStory.text_x ?? DEFAULT_STORY_TEXT_LAYOUT.text_x,
          text_y: activeStory.text_y ?? DEFAULT_STORY_TEXT_LAYOUT.text_y,
          text_scale: activeStory.text_scale ?? DEFAULT_STORY_TEXT_LAYOUT.text_scale,
        }) || DEFAULT_STORY_TEXT_LAYOUT;
        const storyTextColor = normalizeStoryTextColor(activeStory.text_color) ?? DEFAULT_STORY_TEXT_COLOR;
        const storyTextBackgroundColor = normalizeStoryTextColor(activeStory.text_background_color) ?? DEFAULT_STORY_TEXT_BACKGROUND_COLOR;
        const storyTextFont = normalizeStoryTextFont(activeStory.text_font) ?? DEFAULT_STORY_TEXT_FONT;
        const storyTextFontFamily = getStoryTextFontFamily(storyTextFont);
        const storyTextFormat = normalizeStoryTextFormat(activeStory) ?? DEFAULT_STORY_TEXT_FORMAT;
        const storyTextFormatStyles = getStoryTextFormatStyles(
          storyTextFormat,
          storyTextColor,
          Boolean(activeStory.media_url),
          storyTextBackgroundColor
        );
        const storyTextRotation = normalizeStoryRotation(activeStory.text_rotation) ?? DEFAULT_STORY_ROTATION;
        const storyMediaRotation = normalizeStoryRotation(activeStory.media_rotation) ?? DEFAULT_STORY_ROTATION;
        const storyMediaLayout = normalizeStoryMediaLayout({
          media_x: activeStory.media_x ?? DEFAULT_STORY_MEDIA_LAYOUT.media_x,
          media_y: activeStory.media_y ?? DEFAULT_STORY_MEDIA_LAYOUT.media_y,
          media_scale: activeStory.media_scale ?? DEFAULT_STORY_MEDIA_LAYOUT.media_scale,
        }) || DEFAULT_STORY_MEDIA_LAYOUT;
        const goNext = () => {
          if (storyIndex < storyFeed.length - 1) {
            const next = storyIndex + 1;
            setStoryIndex(next);
            // Interstitial every 4th slide (skipped automatically when there's no inventory).
            if (next % 4 === 0 && !showStoryAd) setShowStoryAd(true);
          } else closeStoryFeed();
        };
        const goPrev = () => {
          if (storyIndex > 0) setStoryIndex(storyIndex - 1);
        };
        return (
          <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-3" onClick={(e) => {
            e.stopPropagation();
            closeStoryFeed();
          }}>
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ backgroundColor: activeStory.bg_color || "#00a884" }}
              className="w-full max-w-sm h-[88vh] max-h-[620px] rounded-3xl flex flex-col text-white relative shadow-2xl overflow-hidden"
            >
              {/* Progress segments for the status currently playing (one segment per status of this person) */}
              <div className="flex gap-1 px-3 pt-3">
                {(authorStoryQueue.length > 0 ? authorStoryQueue : storyFeed).map((st, i) => (
                  <span
                    key={st.id}
                    className={`h-0.5 flex-1 rounded-full ${
                      i <= (authorStoryPosition >= 0 ? authorStoryPosition : storyIndex) ? "bg-white" : "bg-white/30"
                    }`}
                  />
                ))}
              </div>

              {/* Header */}
              <div className="relative z-10 px-4 pt-2 flex items-center justify-between">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar name={activeStory.author_name} url={activeStory.author_avatar} size="sm" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate flex items-center gap-1.5">
                      {isMine ? "My Status" : activeStory.author_name}
                      {isMine && activeStory.audience === "close" && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold shrink-0">
                          Close friends
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] opacity-80">
                      {timeAgo(activeStory.created_at)} ago
                      {authorStoryQueue.length > 1 && authorStoryPosition >= 0
                        ? ` · ${authorStoryPosition + 1}/${authorStoryQueue.length}`
                        : ""}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {isMine && (
                    <button
                      type="button"
                      onClick={() => setStoryMenuOpen((v) => !v)}
                      aria-label="Manage my status"
                      className="p-1.5 rounded-full bg-black/30"
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                  )}
                  <button onClick={closeStoryFeed} aria-label="Close status" className="p-1.5 rounded-full bg-black/30">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Manage my status: a sheet, like every other options menu —
                  the old floating popover covered the status it was about to
                  delete. */}
              <ActionSheet
                open={isMine && storyMenuOpen}
                onClose={() => setStoryMenuOpen(false)}
                label="Status options"
                title="Your status"
                items={[
                  {
                    id: "edit",
                    label: "Edit status",
                    tone: "accent" as const,
                    icon: <Pencil className="w-5 h-5" />,
                    onSelect: () => {
                      setEditingStory(activeStory);
                      setStoryModalOpen(true);
                      closeStoryFeed();
                    },
                  },
                  {
                    id: "viewers",
                    label: "See who viewed",
                    icon: <Eye className="w-5 h-5" />,
                    onSelect: () => {
                      setStoryViewersOpen(true);
                      void loadStoryViewers(activeStory.id);
                    },
                  },
                  {
                    id: "delete",
                    label: "Delete status",
                    tone: "destructive" as const,
                    icon: <Trash2 className="w-5 h-5" />,
                    onSelect: () => setDeleteStoryTarget(activeStory),
                  },
                ]}
              />

              {/* Explicit previous / next controls (same as tapping the sides) */}
              {storyIndex > 0 && (
                <button
                  type="button"
                  aria-label="Previous status"
                  onClick={(e) => {
                    e.stopPropagation();
                    goPrev();
                  }}
                  className="absolute left-1 top-1/2 -translate-y-1/2 z-20 p-1.5 rounded-full bg-black/30 text-white/80 active:scale-95 transition"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              <button
                type="button"
                aria-label="Next status"
                onClick={(e) => {
                  e.stopPropagation();
                  goNext();
                }}
                className="absolute right-1 top-1/2 -translate-y-1/2 z-20 p-1.5 rounded-full bg-black/30 text-white/80 active:scale-95 transition"
              >
                <ChevronRight className="w-5 h-5" />
              </button>

              {/* Body — tap left third for previous, right two-thirds for next */}
              <div
                className={`relative z-10 flex-1 min-h-0 overflow-hidden ${
                  activeStory.media_url ? "flex flex-col items-center justify-center px-4 py-3" : ""
                }`}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest("video")) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (e.clientX - rect.left < rect.width / 3) goPrev();
                  else goNext();
                }}
              >
                {activeStory.media_url ? (
                  <>
                    {/* The viewport stays still while the contained photo/video
                        stage gets the exact saved transform. The optional text
                        overlay is painted over it; the caption stays below. */}
                    <div
                      className="relative w-full flex-1 min-h-0 overflow-hidden rounded-2xl"
                      style={{ backgroundColor: activeStory.bg_color || "#000" }}
                    >
                      <div
                        className="absolute overflow-hidden"
                        style={{
                          width: "100%",
                          height: "100%",
                          left: `calc(50% + ${storyMediaLayout.media_x}%)`,
                          top: `calc(50% + ${storyMediaLayout.media_y}%)`,
                          transform: `translate(-50%, -50%) rotate(${storyMediaRotation}deg) scale(${storyMediaLayout.media_scale})`,
                          transformOrigin: "center center",
                        }}
                      >
                        <PostMedia
                          url={activeStory.media_url}
                          mime={activeStory.media_mime || ""}
                          width={activeStory.media_width}
                          height={activeStory.media_height}
                          bgColor={activeStory.bg_color}
                          lqip={activeStory.media_lqip}
                          fit="contain"
                          fallbackRatio={STORY_RATIO_FALLBACK}
                          stageClassName="relative w-full h-full overflow-hidden"
                        />
                      </div>
                      {activeStory.overlay_text && (
                        <div
                          aria-label="Status text overlay"
                          className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
                        >
                          <div
                            style={{
                              left: `${storyTextLayout.text_x}%`,
                              top: `${storyTextLayout.text_y}%`,
                              transform: `translate(-50%, -50%) rotate(${storyTextRotation}deg) scale(${storyTextLayout.text_scale})`,
                              transformOrigin: "center center",
                              color: storyTextColor,
                              fontFamily: storyTextFontFamily,
                              ...storyTextFormatStyles,
                            }}
                            className="absolute max-w-[88%] max-h-[88%] whitespace-pre-wrap break-words text-2xl font-bold leading-snug text-white"
                          >
                            {activeStory.overlay_text}
                          </div>
                        </div>
                      )}
                    </div>
                    {activeStory.content && (
                      <div className="text-center text-lg font-bold leading-snug px-3 mt-2">{activeStory.content}</div>
                    )}
                  </>
                ) : activeStory.content ? (
                  <div className="absolute inset-0 overflow-hidden">
                    <div
                      aria-label="Status text"
                      style={{
                        left: `${storyTextLayout.text_x}%`,
                        top: `${storyTextLayout.text_y}%`,
                        transform: `translate(-50%, -50%) rotate(${storyTextRotation}deg) scale(${storyTextLayout.text_scale})`,
                        transformOrigin: "center center",
                        color: storyTextColor,
                        fontFamily: storyTextFontFamily,
                        ...storyTextFormatStyles,
                      }}
                      className="absolute max-w-[88%] max-h-[88%] whitespace-pre-wrap break-words text-2xl font-bold leading-snug"
                    >
                      {activeStory.content}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Footer */}
              <div className="relative z-10 px-4 pb-4 pt-1">
                {isMine ? (
                  <button
                    type="button"
                    onClick={() => {
                      setStoryViewersOpen(true);
                      void loadStoryViewers(activeStory.id);
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-2xl bg-black/35 backdrop-blur text-xs font-bold active:scale-[0.99] transition"
                  >
                    👁 {activeStory.view_count || 0} {activeStory.view_count === 1 ? "view" : "views"} · See who viewed
                  </button>
                ) : (
                  <div className="text-xs opacity-80 text-center">
                    Tap the right side or › for the next status · left side or ‹ to go back
                  </div>
                )}
              </div>

              {/* "Seen by" sheet — only ever shown for my own status */}
              {isMine && storyViewersOpen && (
                <div
                  className="absolute inset-0 z-20 bg-black/60 flex items-end"
                  onClick={() => setStoryViewersOpen(false)}
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="w-full max-h-[70%] rounded-t-3xl bg-[#111b21] text-white flex flex-col overflow-hidden"
                  >
                    <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
                      <div>
                        <div className="text-sm font-bold">Viewed by {storyViewers.length}</div>
                        <div className="text-[11px] text-zinc-400">Only you can see this list</div>
                      </div>
                      <button
                        onClick={() => setStoryViewersOpen(false)}
                        aria-label="Close viewers"
                        className="p-1.5 rounded-full bg-white/10"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex-1 overflow-y-auto divide-y divide-white/5">
                      {storyViewersLoading ? (
                        <div className="p-6 text-center text-xs text-zinc-400">Loading viewers…</div>
                      ) : storyViewers.length === 0 ? (
                        <div className="p-6 text-center text-xs text-zinc-400">
                          No views yet. Views appear here as people watch your status.
                        </div>
                      ) : (
                        storyViewers.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => {
                              setStoryViewersOpen(false);
                              closeStoryFeed();
                              void openProfile(v.username);
                            }}
                            className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-white/5"
                          >
                            <Avatar name={v.display_name} url={v.avatar_url} size="sm" />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold truncate">{v.display_name}</div>
                              <div className="text-[11px] text-zinc-400 truncate">@{v.username}</div>
                            </div>
                            <span className="text-[11px] text-zinc-500 shrink-0">{timeAgo(v.viewed_at)} ago</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Create / Edit Status Modal */}
      {storyModalOpen && (
        <StoryCreateModal
          key={editingStory?.id || "new"}
          dark={dark}
          story={editingStory}
          me={me}
          onClose={() => {
            setStoryModalOpen(false);
            setEditingStory(null);
          }}
          onCreated={() => {
            const wasEditing = Boolean(editingStory);
            setStoryModalOpen(false);
            setEditingStory(null);
            void loadStories();
            showToast(wasEditing ? "Status updated!" : "Story posted for 24h!");
          }}
        />
      )}

      {/* Full comment thread (like, reply, edit, delete) */}
      {commentsPost && (
        <CommentsSheet
          post={commentsPost}
          me={me}
          dark={dark}
          onClose={() => setCommentsPost(null)}
          onChanged={() => {
            void loadFeed();
            if (profileUsername) void loadProfile(profileUsername);
          }}
          onRequireLogin={() => setAuthModal("login")}
          showToast={showToast}
          onJoinPrompt={(post) => void promptJoinCircle(post)}
        />
      )}

      {/* Delete Status Confirmation */}
      {deleteStoryTarget && (
        <div
          className="fixed inset-0 z-[85] bg-black/75 flex items-center justify-center p-4"
          onClick={(e) => {
                        e.stopPropagation();
            if (e.target === e.currentTarget && !deletingStory) setDeleteStoryTarget(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm rounded-2xl border p-5 space-y-4 ${cardBg}`}
          >
            <div className="flex items-start gap-3">
              <div className="shrink-0 w-10 h-10 rounded-full bg-rose-500/15 flex items-center justify-center">
                <Trash2 className="w-5 h-5 text-rose-400" />
              </div>
              <div>
                <h3 className="text-base font-bold">Delete this status?</h3>
                <p className={`text-xs mt-1 ${subtleText}`}>
                  It disappears immediately for everyone who can see it. This can&apos;t be undone.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={deletingStory}
                onClick={() => setDeleteStoryTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
              >
                Keep it
              </button>
              <button
                type="button"
                disabled={deletingStory}
                onClick={() => void deleteStatus(deleteStoryTarget.id)}
                className={`flex-1 py-2.5 rounded-xl border text-xs font-bold disabled:opacity-50 ${
                  "border-rose-300 text-rose-600 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-400 dark:hover:bg-rose-500/10"
                }`}
              >
                {deletingStory ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Creator insights bottom sheet ──────────────────────────────────
          Reach and engagement on my own posts, last 7 days. Every number is
          an aggregate of rows this member can already see elsewhere, so the
          sheet explains rather than impresses. Mobile-first: internal scroll,
          nothing clipped. */}
      {/* ── Creator insights bottom sheet ──────────────────────────────────
          Reach and engagement on my own posts, last 7 days. Every number is an
          aggregate of rows this member can already see elsewhere, so the sheet
          explains rather than impresses. Mobile-first: the panel scrolls
          internally and nothing is clipped. Each state is its own guarded
          block rather than one chained ternary — clearer, and it keeps the
          parser out of the JSX/less-than ambiguity that a fragment branch
          inside a chain invites. */}
      {insightsOpen ? (
        <div
          data-insights-sheet
          className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
                        e.stopPropagation();
            if (e.target === e.currentTarget) setInsightsOpen(false);
          }}
        >
          <div
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border p-5 space-y-4 max-h-full sm:max-h-[90vh] overflow-y-auto ${cardBg}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-emerald-400" /> Creator insights
              </h3>
              <button
                type="button"
                onClick={() => setInsightsOpen(false)}
                aria-label="Close insights"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {insightsLoading && !insights ? (
              <p className={`text-xs ${subtleText}`}>Loading your last 7 days…</p>
            ) : null}

            {!insightsLoading && !insights ? (
              <p className={`text-xs ${subtleText}`}>
                Insights need a connection. Close this and try again.
              </p>
            ) : null}

            {insights ? (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { label: "Reached", value: insights.totals.views },
                      { label: "Likes", value: insights.totals.likes },
                      { label: "Comments", value: insights.totals.comments },
                      { label: "Reposts", value: insights.totals.reposts },
                      { label: "Saves", value: insights.totals.bookmarks },
                      { label: "Follows won", value: insights.totals.follows_won },
                    ] as const
                  ).map((s) => (
                    <div key={s.label} className="rounded-xl bg-zinc-800/50 p-2.5 text-center">
                      <div className="text-base font-bold">{s.value.toLocaleString()}</div>
                      <div className={`text-[10px] ${subtleText}`}>{s.label}</div>
                    </div>
                  ))}
                </div>

                <p className={`text-xs leading-relaxed ${subtleText}`}>
                  {insights.best_hour === null
                    ? "No reach recorded yet this week — your posts have not appeared in a signed-in feed."
                    : `People saw your posts most around ${String(insights.best_hour).padStart(2, "0")}:00 UTC (${insights.best_hour_views.toLocaleString()} views). Reach counts distinct signed-in members whose feed showed the post.`}
                </p>

                {insights.posts.length === 0 ? (
                  <p className={`text-xs ${subtleText}`}>No posts in the last 7 days.</p>
                ) : (
                  <div className="space-y-2">
                    <h4 className={`text-[10px] font-bold uppercase tracking-wider ${subtleText}`}>
                      Per post
                    </h4>
                    {insights.posts.map((row) => (
                      <div key={row.id} className="rounded-xl bg-zinc-800/40 p-2.5 text-xs space-y-1">
                        <p className="truncate font-medium">
                          {row.content || `[${row.post_type}]`}
                        </p>
                        <p className={subtleText}>
                          {row.views.toLocaleString()} reached · {row.likes} likes ·{" "}
                          {row.comments} comments · {row.reposts} reposts · {row.bookmarks} saves
                          {row.follows_won > 0 ? (
                            <span className="text-emerald-400 font-semibold">
                              {" "}· +{row.follows_won} follows
                            </span>
                          ) : null}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Edit Profile Modal */}
      {editProfileOpen && me && (
        <EditProfileModal
          dark={dark}
          user={me}
          onImageApplied={(field, url) => {
            setMe((prev) => (prev ? { ...prev, [field]: url } : prev));
            setProfileData((prev) => (prev && prev.id === me.id ? { ...prev, [field]: url } : prev));
          }}
          onClose={() => setEditProfileOpen(false)}
          onSaved={async () => {
            setEditProfileOpen(false);
            await loadMe();
            if (profileUsername) await loadProfile(profileUsername);
            showToast("Profile updated!");
          }}
          onDeleteAccount={confirmDeleteAccount}
        />
      )}

      {/* Auth Modal */}
      {/* Edit Post Modal */}
      {editingPost && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
                        e.stopPropagation();
            if (e.target === e.currentTarget) setEditingPost(null);
          }}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingPost.content.trim()) return;
              setSavingPostEdit(true);
              try {
                const res = await fetch(`/api/posts/${editingPost.id}`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ content: editingPost.content }),
                });
                const d = await res.json().catch(() => ({}));
                if (!res.ok) {
                  showToast(d.error || "Could not update post");
                } else {
                  const nextContent = d.content ?? editingPost.content.trim();
                  setPosts((prev) => prev.map((p) => (p.id === editingPost.id ? { ...p, content: nextContent } : p)));
                  setProfilePosts((prev) => prev.map((p) => (p.id === editingPost.id ? { ...p, content: nextContent } : p)));
                  setEditingPost(null);
                  showToast("Post updated!");
                }
              } catch {
                showToast("Check your connection and try again");
              } finally {
                setSavingPostEdit(false);
              }
            }}
            className={`w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border p-5 space-y-3 max-h-full sm:max-h-[90vh] overflow-y-auto ${cardBg}`}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Edit Post</h3>
              <button type="button" onClick={() => setEditingPost(null)}><X className="w-4 h-4" /></button>
            </div>
            <textarea
              rows={5}
              maxLength={2000}
              value={editingPost.content}
              onChange={(e) => setEditingPost({ ...editingPost, content: e.target.value })}
              className={`w-full rounded-xl border p-3 text-sm outline-none resize-none ${
                "bg-zinc-50 border-zinc-300 text-zinc-900 dark:bg-[#0b141a] dark:border-[#222e35] dark:text-zinc-100"
              }`}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPost(null)}
                className="px-4 py-2 rounded-xl border border-zinc-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPostEdit || !editingPost.content.trim()}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
              >
                {savingPostEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cross-Platform Share Sheet */}
      {sharePost && (() => {
        const shareUrl = `${typeof window !== "undefined" ? window.location.origin : PUBLIC_ORIGIN}/post/${sharePost.id}`;
        const shareIdentity = sharePost.community_id ? sharePost.community_name || "Circle" : `@${sharePost.author_username}`;
        const shareTitle = `${sharePost.community_id ? sharePost.community_name || "Circle" : sharePost.author_name} on Elsku`;
        const snippet = (sharePost.content || `Check out ${shareIdentity}'s post on Elsku`).slice(0, 140);
        const shareText = `${snippet}\n\n${shareUrl}`;
        const encUrl = encodeURIComponent(shareUrl);
        const encSnippet = encodeURIComponent(snippet);
        const encFull = encodeURIComponent(shareText);

        return (
          <div
            className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-3"
            onClick={(e) => {
                            e.stopPropagation();
              if (e.target === e.currentTarget) setSharePost(null);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-sm rounded-2xl border p-5 space-y-4 ${cardBg}`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-base">Share Post</h3>
                  <p className={`text-[11px] ${subtleText}`}>Rich preview card on WhatsApp, X, Facebook &amp; Telegram</p>
                </div>
                <button type="button" onClick={() => setSharePost(null)} className="p-1.5 rounded-lg hover:bg-white/10">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <a
                  href={`https://wa.me/?text=${encFull}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setSharePost(null)}
                  className="py-2.5 px-3 rounded-xl bg-[#25d366]/15 border border-[#25d366]/40 text-[#25d366] text-xs font-bold text-center"
                >
                  WhatsApp
                </a>
                <a
                  href={`https://twitter.com/intent/tweet?text=${encSnippet}&url=${encUrl}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setSharePost(null)}
                  className="py-2.5 px-3 rounded-xl bg-zinc-800 border border-zinc-700 text-white text-xs font-bold text-center"
                >
                  X (Twitter)
                </a>
                <a
                  href={`https://www.facebook.com/sharer/sharer.php?u=${encUrl}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setSharePost(null)}
                  className="py-2.5 px-3 rounded-xl bg-blue-600/15 border border-blue-500/40 text-blue-400 text-xs font-bold text-center"
                >
                  Facebook
                </a>
                <a
                  href={`https://t.me/share/url?url=${encUrl}&text=${encSnippet}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setSharePost(null)}
                  className="py-2.5 px-3 rounded-xl bg-sky-500/15 border border-sky-500/40 text-sky-400 text-xs font-bold text-center"
                >
                  Telegram
                </a>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(shareUrl);
                    setSharePost(null);
                    showToast("Rich post link copied!");
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                >
                  Copy Link
                </button>
                {typeof navigator !== "undefined" && "share" in navigator && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.share({
                          title: shareTitle,
                          text: snippet,
                          url: shareUrl,
                        });
                        setSharePost(null);
                      } catch {}
                    }}
                    className="flex-1 py-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-xs font-bold"
                  >
                    More Apps
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {qrProfile && (
        <ProfileQrModal
          username={qrProfile.username}
          displayName={qrProfile.display_name}
          onClose={() => setQrProfile(null)}
          showToast={showToast}
          onScan={() => {
            setQrProfile(null);
            setQrScanOpen(true);
          }}
        />
      )}

      {qrScanOpen && (
        <QrScannerModal
          onResult={(v) => void handleScannedValue(v)}
          onClose={() => setQrScanOpen(false)}
          showToast={showToast}
        />
      )}

      {/* Full-screen photo viewer. The sizing rule is the whole point: an img
          with only `max-*` classes renders a small source at its intrinsic
          size, which turned a 96px avatar into a postage stamp marooned in a
          black screen. An explicit phone-filling width scales the image UP to
          the viewport, and the flex-1 min-h-0 stage with max-h-full keeps a
          tall image inside the screen instead of under the caption. */}
      {avatarLightbox && (
        <div
          data-avatar-lightbox
          className="fixed inset-0 z-[70] bg-black/95 flex flex-col p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))]"
          onClick={(e) => {
            e.stopPropagation();
            setAvatarLightbox(null);
          }}
        >
          <div className="w-full flex items-center justify-between gap-3 mb-3 text-white">
            <span className="text-sm font-bold truncate">{avatarLightbox.name}</span>
            <button
              type="button"
              onClick={() => setAvatarLightbox(null)}
              aria-label="Close photo"
              className="p-2 rounded-full bg-white/10 hover:bg-white/20 shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex-1 min-h-0 flex items-center justify-center">
            <img
              src={avatarLightbox.url}
              alt={avatarLightbox.name}
              onClick={(e) => e.stopPropagation()}
              className="w-[min(92vw,30rem)] max-h-full object-contain rounded-2xl shadow-2xl select-none"
            />
          </div>
        </div>
      )}

      {logoutConfirmOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/75 flex items-center justify-center p-4"
          onClick={(e) => {
                        e.stopPropagation();
            if (e.target === e.currentTarget) setLogoutConfirmOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm rounded-2xl border p-5 space-y-4 ${cardBg}`}
          >
            <div className="flex items-start gap-3">
              <div className="shrink-0 w-10 h-10 rounded-full bg-rose-500/15 flex items-center justify-center">
                <LogOut className="w-5 h-5 text-rose-400" />
              </div>
              <div>
                <h3 className="text-base font-bold">Log out of Elsku?</h3>
                <p className={`text-xs mt-1 ${subtleText}`}>
                  You can tap Cancel to stay signed in. You&apos;ll need to sign in with Google again next time.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setLogoutConfirmOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void doLogout()}
                className={`flex-1 py-2.5 rounded-xl border text-xs font-bold ${
                  "border-rose-300 text-rose-600 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-400 dark:hover:bg-rose-500/10"
                }`}
              >
                Log out
              </button>
            </div>
          </div>
        </div>
      )}

      {errorDialog && (
        <div className="fixed inset-0 z-[60] bg-black/75  flex items-center justify-center p-4"
          onClick={(e) => e.stopPropagation()}
        >
          <div className={`w-full max-w-sm rounded-2xl border p-5 space-y-4 ${cardBg}`}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-rose-400">Error Details</h3>
              <button onClick={() => setErrorDialog(null)} className="p-1.5 rounded-lg hover:bg-zinc-800/50">
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="w-full rounded-xl bg-black/40 border border-rose-500/30 p-3 text-xs text-rose-200 whitespace-pre-wrap break-all select-all max-h-48 overflow-y-auto">
              {errorDialog}
            </pre>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(errorDialog);
                    showToast("Error copied to clipboard!");
                  } catch {
                    showToast("Select the text above to copy");
                  }
                }}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                Copy Error
              </button>
              <button
                type="button"
                onClick={() => setErrorDialog(null)}
                className={`px-4 py-2.5 rounded-xl border text-xs font-semibold ${"border-zinc-300 dark:border-[#222e35]"}`}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* User self-serve ads */}
      {createAdOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center p-4 overflow-y-auto" onClick={(e) => {
                    e.stopPropagation();
          if (e.target === e.currentTarget) setCreateAdOpen(false);
        }}>
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md my-4 rounded-2xl border p-5 space-y-4 ${cardBg}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2"><Megaphone className="w-4 h-4 text-amber-400" /> Create an Ad</h3>
                <p className={`text-[10px] mt-0.5 ${subtleText}`}>
                  Paid from your wallet (escrow) · goes live after a quick review · unspent budget is always refundable.
                </p>
              </div>
              <button onClick={() => setCreateAdOpen(false)} aria-label="Close" className="p-1.5 rounded-lg hover:bg-zinc-800/50"><X className="w-4 h-4" /></button>
            </div>

            <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2 flex items-center justify-between gap-2">
              <div className="text-[11px] text-amber-200/90">Wallet balance</div>
              <div className="text-sm font-black tabular-nums text-amber-300">{fmtUsd(myAdsBalance)}</div>
            </div>

            {myAdInsufficient && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 space-y-2">
                <p className="text-[11px] text-rose-200">
                  You need <b>{fmtUsd(myAdInsufficient.needed - myAdInsufficient.balance)}</b> more in your wallet for that budget.
                </p>
                <button
                  onClick={() => {
                    const shortUsd = Math.max(2, (myAdInsufficient.needed - myAdInsufficient.balance) / 100);
                    const ccy = window.localStorage.getItem("elsku_fund_ccy") || "USD";
                    void (async () => {
                      let rate: number | null = ccy === "USD" ? 1 : null;
                      try {
                        const r = await fetch(`/api/fx/rate?currency=${encodeURIComponent(ccy)}`);
                        const d = await r.json();
                        rate = Number(d?.rate) || null;
                      } catch { rate = null; }
                      if (!rate) { showToast("Couldn't load today's rate — try again in a moment"); return; }
                      startFlutterwaveCheckout({ type: "wallet_fund", amount: Math.max(Math.ceil(2 * rate), Math.ceil(shortUsd * rate)), currency: ccy });
                    })();
                  }}
                  className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                >
                  Top up ≈ {fmtUsd(myAdInsufficient.needed - myAdInsufficient.balance)} with Flutterwave
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-xs">
              <input
                value={myAdForm.advertiser_name}
                onChange={(e) => setMyAdForm((f) => ({ ...f, advertiser_name: e.target.value }))}
                placeholder="Your brand / business name"
                className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
              />
              <select
                value={myAdForm.format}
                onChange={(e) => {
                  const format = e.target.value;
                  const type =
                    format === "audio_preroll" ? "audio"
                    : format === "video_preroll" || format === "story_interstitial" || format === "rewarded_video" ? "video"
                    : "image";
                  setMyAdForm((f) => ({ ...f, format, creative_type: format === "sponsored_poll" ? f.creative_type : type }));
                }}
                aria-label="Ad format"
                className={`col-span-2 rounded-lg border px-2 py-2 outline-none ${inputBg}`}
              >
                <option value="video_preroll">Video pre-roll ad (plays before videos)</option>
                <option value="audio_preroll">Voice-note pre-roll (plays before voice notes)</option>
                <option value="image_banner">Image banner (small ad under image posts)</option>
                <option value="story_interstitial">Story interstitial (full-screen between statuses)</option>
                <option value="rewarded_video">Rewarded ad (viewers earn half the view price)</option>
                <option value="sponsored_poll">Sponsored poll (your poll in the feed)</option>
              </select>

              {myAdForm.format !== "sponsored_poll" && (
                <>
                  <label className="col-span-2 flex items-center justify-center gap-2 rounded-lg border border-dashed border-amber-500/40 bg-amber-500/5 px-3 py-2.5 text-[11px] font-semibold text-amber-300 cursor-pointer hover:bg-amber-500/10">
                    {myAdUploading ? "Uploading…" : "⬆ Upload creative (video / image / audio)"}
                    <input
                      type="file"
                      accept="video/*,image/*,audio/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const kind = file.type.startsWith("video") ? "video" : file.type.startsWith("audio") ? "audio" : "image";
                        void uploadAdCreative(file, kind);
                      }}
                    />
                  </label>
                  <p className="col-span-2 -mt-1 text-[10px] text-zinc-500">
                    Video ads run {MAX_AD_VIDEO_SECONDS}s at most, audio ads {MAX_AD_AUDIO_SECONDS}s. Longer files are
                    refused — the length is read from the file itself, not from what the player reports.
                  </p>
                  <input
                    value={myAdForm.creative_url}
                    onChange={(e) => setMyAdForm((f) => ({ ...f, creative_url: e.target.value }))}
                    placeholder="…or paste creative URL (https://)"
                    className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
                  />
                </>
              )}

              {myAdForm.format === "sponsored_poll" && (
                <>
                  <input
                    value={myAdForm.question}
                    onChange={(e) => setMyAdForm((f) => ({ ...f, question: e.target.value }))}
                    placeholder="Poll question"
                    className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
                  />
                  <input
                    value={myAdForm.options}
                    onChange={(e) => setMyAdForm((f) => ({ ...f, options: e.target.value }))}
                    placeholder="Options, comma separated (2–4)"
                    className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
                  />
                  <input
                    value={myAdForm.content}
                    onChange={(e) => setMyAdForm((f) => ({ ...f, content: e.target.value }))}
                    placeholder="Post text above the poll (optional)"
                    className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
                  />
                </>
              )}

              <input
                value={myAdForm.headline}
                onChange={(e) => setMyAdForm((f) => ({ ...f, headline: e.target.value }))}
                placeholder="Headline (what should people see?)"
                className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
              />
              <input
                value={myAdForm.brand_logo_url}
                onChange={(e) => setMyAdForm((f) => ({ ...f, brand_logo_url: e.target.value }))}
                placeholder="Brand logo URL (optional)"
                className={`col-span-2 rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
              />
              {myAdForm.format !== "sponsored_poll" && (
                <>
                  <input
                    value={myAdForm.cta_url}
                    onChange={(e) => setMyAdForm((f) => ({ ...f, cta_url: e.target.value }))}
                    placeholder="Where the ad tap goes (https://…)"
                    className={`rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
                  />
                  <input
                    value={myAdForm.cta_text}
                    onChange={(e) => setMyAdForm((f) => ({ ...f, cta_text: e.target.value }))}
                    placeholder="Button text (e.g. Order)"
                    className={`rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
                  />
                </>
              )}
              <input
                value={myAdForm.budget_usd}
                onChange={(e) => setMyAdForm((f) => ({ ...f, budget_usd: e.target.value }))}
                inputMode="decimal"
                placeholder="Budget $ (min 2.50)"
                className={`rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
              />
              <input
                value={myAdForm.cpv_usd}
                onChange={(e) => setMyAdForm((f) => ({ ...f, cpv_usd: e.target.value }))}
                inputMode="decimal"
                placeholder="$ per view (min 0.02)"
                className={`rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
              />
              <input
                value={myAdForm.creator_share_pct}
                onChange={(e) => setMyAdForm((f) => ({ ...f, creator_share_pct: e.target.value }))}
                inputMode="numeric"
                placeholder="Creator share %"
                className={`rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
              />
              <div className="flex gap-2">
                <input
                  type="datetime-local"
                  value={myAdForm.starts_at}
                  onChange={(e) => setMyAdForm((f) => ({ ...f, starts_at: e.target.value }))}
                  aria-label="Flight start"
                  className={`flex-1 rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
                />
                <input
                  type="datetime-local"
                  value={myAdForm.ends_at}
                  onChange={(e) => setMyAdForm((f) => ({ ...f, ends_at: e.target.value }))}
                  aria-label="Flight end"
                  className={`flex-1 rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
                />
              </div>
              <select
                value={myAdForm.active_hours}
                onChange={(e) => setMyAdForm((f) => ({ ...f, active_hours: e.target.value }))}
                className={`rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
              >
                <option value="">Hours: all day</option>
                <option value="6-12">Hours: morning (06–12)</option>
                <option value="9-17">Hours: workday (09–17)</option>
                <option value="12-18">Hours: afternoon (12–18)</option>
                <option value="18-24">Hours: evening (18–24)</option>
              </select>
              <select
                value={myAdForm.target_segment}
                onChange={(e) => setMyAdForm((f) => ({ ...f, target_segment: e.target.value }))}
                className={`rounded-lg border px-2.5 py-2 outline-none focus:border-amber-500 ${inputBg}`}
              >
                <option value="">Segment: none (open audience)</option>
                <option value="followers">Segment: my followers</option>
                <option value="clickers">Segment: past ad clickers</option>
                <option value="converters">Segment: past converters</option>
                <option value="lookalike">Segment: lookalike of my clickers</option>
              </select>
              <div className="col-span-full">
                <InterestChips
                  value={myAdForm.target_interests}
                  onChange={(v) => setMyAdForm((f) => ({ ...f, target_interests: v }))}
                />
              </div>
              <button
                onClick={() => void submitMyAd()}
                disabled={myAdSaving || myAdUploading}
                className="rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 font-black px-3 py-2"
              >
                {myAdSaving ? "Submitting…" : "Submit for review"}
              </button>
            </div>

            <p className={`text-[9px] ${subtleText}`}>
              Ads are reviewed before going live. No scams, malware, adult content or impersonation — rejected ads are
              refunded in full. The 50/50 split means half of each view fee supports the creator whose content shows the ad.
            </p>

            {/* My campaigns */}
            <div className="space-y-2 border-t border-zinc-800/60 pt-3">
              <div className="flex items-center justify-between">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-amber-400">My campaigns</h4>
                {myAdsLoading && <span className="text-[10px] text-zinc-500">Loading…</span>}
              </div>
              {myAdsKyb.lifetime + 0 > myAdsKyb.threshold && myAdsKyb.status !== "verified" && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-1.5 text-[11px]">
                  {myAdsKyb.status === "pending" ? (
                    <p className="text-amber-300 font-semibold">
                      Business verification (KYB) in review — required because lifetime ad spend passes $2,000.
                    </p>
                  ) : (
                    <>
                      <p className="text-amber-300 font-semibold">
                        Business verification (KYB) required — lifetime ad spend passes $2,000. New campaigns are blocked until verified.
                      </p>
                      <div className="flex gap-2">
                        <input
                          value={kybBusiness}
                          onChange={(e) => setKybBusiness(e.target.value)}
                          placeholder="Registered business name"
                          className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] ${inputBg}`}
                        />
                        <input
                          value={kybReg}
                          onChange={(e) => setKybReg(e.target.value)}
                          placeholder="Registration / CAC number"
                          className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] ${inputBg}`}
                        />
                      </div>
                      <button
                        onClick={async () => {
                          if (!kybBusiness.trim() || !kybReg.trim()) return;
                          const res = await fetch("/api/users/me", {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ kyb: { business: kybBusiness, registration: kybReg } }),
                          });
                          if (res.ok) {
                            showToast("KYB submitted — an admin will review it");
                            void loadMyAds();
                          }
                        }}
                        className="rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-2.5 py-1.5"
                      >
                        Submit for verification
                      </button>
                    </>
                  )}
                </div>
              )}
              {myAds.length > 0 && (
                <button
                  onClick={() => {
                    const head = "campaign_id,advertiser,format,status,budget_usd,spent_usd,refunded_usd,serves,views,view_rate_pct,reach,frequency,clicks,ctr_pct,conversions,rewarded_completions,rewards_paid_usd,created_at";
                    const rows = myAds.map((c) => {
                      const imps = Number(c.impressions || 0);
                      const views = Number(c.views || 0);
                      const reach = Number(c.reach || 0);
                      const clicks = Number(c.clicks || 0);
                      const q = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`;
                      return [
                        c.id, q(c.advertiser_name), c.format, c.status,
                        (Number(c.budget_cents || 0) / 100).toFixed(2),
                        (Number(c.spent_cents || 0) / 100).toFixed(2),
                        (Number(c.refunded_cents || 0) / 100).toFixed(2),
                        imps, views, imps > 0 ? ((views / imps) * 100).toFixed(1) : "0.0",
                        reach, reach > 0 ? (imps / reach).toFixed(2) : "0.00",
                        clicks, views > 0 ? ((clicks / views) * 100).toFixed(2) : "0.00", Number(c.conversions || 0),
                        Number(c.completions || 0), (Number(c.rewards_paid_cents || 0) / 100).toFixed(2),
                        new Date(Number(c.created_at || 0)).toISOString(),
                      ].join(",");
                    });
                    const blob = new Blob([`${head}\n${rows.join("\n")}\n`], { type: "text/csv" });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = `elsku-ads-${new Date().toISOString().slice(0, 10)}.csv`;
                    a.click();
                    URL.revokeObjectURL(a.href);
                  }}
                  className="text-[10px] font-bold text-emerald-400 border border-emerald-500/40 rounded-lg px-2.5 py-1"
                >
                  Export CSV
                </button>
              )}
              {myAdsLoading && myAds.length === 0 ? (
                <Skeleton rows={2} shape="line" label="Loading your campaigns" />
              ) : myAdsFailure && myAds.length === 0 ? (
                <LoadFailed
                  variant="inline"
                  reason={myAdsFailure}
                  onRetry={loadMyAds}
                  retrying={myAdsLoading}
                />
              ) : (
                myAds.length === 0 && <p className={`text-[11px] ${subtleText}`}>No campaigns yet.</p>
              )}
              {myAds.map((c) => {
                const budget = Number(c.budget_cents || 0);
                const spent = Number(c.spent_cents || 0);
                const pct = budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : 0;
                const imps = Number(c.impressions || 0);
                const clicks = Number(c.clicks || 0);
                const views = Number(c.views || 0);
                const reach = Number(c.reach || 0);
                const viewRate = imps > 0 ? (views / imps) * 100 : 0;
                const freq = reach > 0 ? imps / reach : 0;
                const ctr = views > 0 ? (clicks / views) * 100 : 0;
                const conversions = Number(c.conversions || 0);
                const completions = Number(c.completions || 0);
                const rewardsPaid = Number(c.rewards_paid_cents || 0);
                const statusCls =
                  c.status === "active" ? "bg-emerald-500/15 text-emerald-400"
                  : c.status === "pending" ? "bg-amber-500/15 text-amber-400"
                  : c.status === "rejected" ? "bg-rose-500/15 text-rose-400"
                  : "bg-zinc-700/40 text-zinc-400";
                const statusLabel = c.status === "pending" ? "In review" : c.status === "active" ? "Live" : c.status;
                return (
                  <div key={c.id} className="rounded-xl border border-zinc-800/60 p-2.5 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold truncate">{c.advertiser_name}</span>
                        <span className="text-[9px] uppercase bg-zinc-800 rounded px-1.5 py-0.5 text-zinc-300 shrink-0">
                          {c.format.replace(/_/g, " ")}
                        </span>
                      </div>
                      <span className={`text-[9px] uppercase rounded px-1.5 py-0.5 font-bold shrink-0 ${statusCls}`}>{statusLabel}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                      <div className="h-full bg-amber-500" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="text-[10px] text-zinc-400 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>Spent {fmtUsd(spent)} / {fmtUsd(budget)}</span>
                      <span title="Served impressions">👁 {imps.toLocaleString()}</span>
                      <span title="Viewable (charged) impressions">✅ {views.toLocaleString()}{imps > 0 ? ` (${viewRate.toFixed(0)}%)` : ""}</span>
                      <span title="Unique viewers">👥 {reach.toLocaleString()}</span>
                      <span title="Average impressions per viewer">↻ {freq.toFixed(1)}</span>
                      <span title="Clicks and click-through rate on views">👆 {clicks.toLocaleString()}{views > 0 ? ` (${ctr.toFixed(1)}%)` : ""}</span>
                      <span title="Attributed conversions (7-day click window)">🎯 {conversions.toLocaleString()}{clicks > 0 ? ` (${((conversions / clicks) * 100).toFixed(1)}%)` : ""}</span>
                      {c.format === "rewarded_video" && (
                        <span title="Rewarded completions paid out to viewers">
                          🎁 {completions.toLocaleString()} rewarded{rewardsPaid > 0 ? ` (${fmtUsd(rewardsPaid)} paid)` : ""}
                        </span>
                      )}
                      {Number(c.refunded_cents || 0) > 0 && <span className="text-emerald-400">Refunded {fmtUsd(Number(c.refunded_cents))}</span>}
                    </div>
                    {c.status === "active" && (
                      <button
                        onClick={() => {
                          const pixel = `${window.location.origin}/api/ads/convert?click=__KORA_CLICK_ID__&event=purchase`;
                          void navigator.clipboard?.writeText(pixel);
                          showToast("Conversion pixel copied — put it on your thank-you page");
                        }}
                        title="Copy the conversion pixel for your landing page"
                        className="text-[10px] text-zinc-500 hover:text-emerald-400 underline"
                      >
                        copy conversion pixel
                      </button>
                    )}
                    {c.status === "rejected" && c.rejection_reason && (
                      <p className="text-[10px] text-rose-300">Rejected: {c.rejection_reason}</p>
                    )}
                    {c.invoice_id && (
                      <a
                        href={`/ads/invoice/${c.invoice_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[10px] font-bold text-zinc-400 hover:text-emerald-400 border border-zinc-700 rounded-lg px-2.5 py-1"
                      >
                        Invoice ↗
                      </a>
                    )}
                    {(c.status === "active" || c.status === "paused" || c.status === "pending") && (
                      <button
                        onClick={() => void endMyAd(c.id)}
                        className="text-[10px] font-bold text-rose-300 border border-rose-500/40 rounded-lg px-2.5 py-1"
                      >
                        End &amp; refund unspent
                      </button>
                    )}
                  {c.format !== "sponsored_poll" && (
                    <div className="space-y-1.5">
                      <button
                        onClick={() => setVariantsOpen((all) => ({ ...all, [c.id]: !all[c.id] }))}
                        className="text-[10px] font-bold text-zinc-400 hover:text-emerald-400"
                      >
                        {variantsOpen[c.id] ? "▾" : "▸"} Creative A/B test ({(c.variants || []).length || 1})
                      </button>
                      {variantsOpen[c.id] && (
                        <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-2 space-y-1.5">
                          {(c.variants || []).length === 0 ? (
                            <p className="text-[10px] text-zinc-500">
                              Serving the campaign's own creative. Add a variant to start an A/B test — traffic splits
                              evenly, then the better CTR wins automatically.
                            </p>
                          ) : (
                            (c.variants || []).map((v) => {
                              const vViews = Number(v.views || 0);
                              const vClicks = Number(v.clicks || 0);
                              const vCtr = vViews > 0 ? (vClicks / vViews) * 100 : 0;
                              const badge =
                                v.status === "winner" ? "bg-emerald-500/15 text-emerald-400"
                                : v.status === "retired" ? "bg-zinc-700/40 text-zinc-500"
                                : "bg-sky-500/15 text-sky-400";
                              return (
                                <div key={v.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px]">
                                  <span className={`rounded px-1.5 py-0.5 font-bold uppercase ${badge}`}>
                                    {v.status === "winner" ? "Winner" : v.status === "retired" ? "Retired" : Number(v.base) === 1 ? "Original" : "Testing"}
                                  </span>
                                  <span className="truncate max-w-[42vw] text-zinc-300">{v.headline || v.creative_url}</span>
                                  <span className="text-zinc-500">
                                    {Number(v.impressions || 0)} imps · {vClicks} clicks · {vCtr.toFixed(1)}% CTR
                                  </span>
                                  {v.status === "retired" ? (
                                    <button onClick={() => void variantAction(v.id, "restore")} className="ml-auto text-emerald-400 font-bold">
                                      Restore
                                    </button>
                                  ) : (
                                    <span className="ml-auto flex gap-2">
                                      {v.status !== "winner" && (
                                        <button onClick={() => void variantAction(v.id, "promote")} className="text-emerald-400 font-bold">
                                          Promote
                                        </button>
                                      )}
                                      <button onClick={() => void variantAction(v.id, "retire")} className="text-rose-300 font-bold">
                                        Retire
                                      </button>
                                    </span>
                                  )}
                                </div>
                              );
                            })
                          )}
                          {(c.status === "active" || c.status === "paused" || c.status === "pending") && (
                            <div className="space-y-1.5 pt-1 border-t border-zinc-800">
                              <input
                                value={(variantDrafts[c.id] || { url: "" }).url}
                                onChange={(e) =>
                                  setVariantDrafts((all) => ({
                                    ...all,
                                    [c.id]: { ...(all[c.id] || { url: "", headline: "", cta: "" }), url: e.target.value },
                                  }))
                                }
                                placeholder="New creative URL (image/video/audio)"
                                className={`w-full rounded-lg border px-2 py-1.5 text-[10px] ${inputBg}`}
                              />
                              <div className="flex gap-1.5">
                                <input
                                  value={(variantDrafts[c.id] || { headline: "" }).headline}
                                  onChange={(e) =>
                                    setVariantDrafts((all) => ({
                                      ...all,
                                      [c.id]: { ...(all[c.id] || { url: "", headline: "", cta: "" }), headline: e.target.value },
                                    }))
                                  }
                                  placeholder="Headline (optional)"
                                  className={`flex-1 rounded-lg border px-2 py-1.5 text-[10px] ${inputBg}`}
                                />
                                <input
                                  value={(variantDrafts[c.id] || { cta: "" }).cta}
                                  onChange={(e) =>
                                    setVariantDrafts((all) => ({
                                      ...all,
                                      [c.id]: { ...(all[c.id] || { url: "", headline: "", cta: "" }), cta: e.target.value },
                                    }))
                                  }
                                  placeholder="CTA (optional)"
                                  className={`w-24 rounded-lg border px-2 py-1.5 text-[10px] ${inputBg}`}
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => void addAdVariant(c.id)}
                                  disabled={variantBusy}
                                  className="rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold px-2.5 py-1 text-[10px]"
                                >
                                  Add variant
                                </button>
                                {(c.variants || []).some((v) => v.status === "winner") && (
                                  <button
                                    onClick={() => void variantAction((c.variants || []).find((v) => v.status === "winner")!.id, "reset")}
                                    className="text-[10px] font-bold text-zinc-400 hover:text-sky-400"
                                  >
                                    Reopen test
                                  </button>
                                )}
                                <span className="text-[9px] text-zinc-500">
                                  Up to 4 variants · auto-promotes after 200 impressions with a 20% CTR lead
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Android APK: update dialog (self-guards — browsers never see it) */}
      <ApkUpdateDialog />

      {tipModal && (
        <div className="fixed inset-0 z-50 bg-black/70  flex items-center justify-center p-4"
          onClick={(e) => e.stopPropagation()}
        >
          <div className={`w-full max-w-sm rounded-2xl border p-5 space-y-4 ${cardBg}`}>
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Tip @{tipModal.username}</h3>
                <p className={`text-[11px] ${subtleText}`}>90% goes to the creator · Paid from your Elsku Wallet</p>
              </div>
              <button onClick={() => setTipModal(null)} className="p-1.5 rounded-lg hover:bg-zinc-800/50">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[100, 500, 1000, 2500].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setTipAmount(amt)}
                  className={`py-2.5 rounded-xl text-xs font-bold border transition ${
                    tipAmount === amt
                      ? "bg-emerald-600 border-emerald-500 text-white"
                      : "border-zinc-200 hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800"
                  }`}
                >
                  ${(amt / 100).toFixed(amt % 100 === 0 ? 0 : 2)}
                </button>
              ))}
            </div>
            <div className="space-y-2">
              <button
                type="button"
                disabled={paying || walletBalance < tipAmount}
                onClick={() =>
                  spendFromWallet({
                    type: "tip",
                    amount: tipAmount,
                    recipientId: tipModal.recipientId,
                    postId: tipModal.postId,
                  })
                }
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {paying
                  ? "Sending..."
                  : walletBalance >= tipAmount
                  ? `Pay ${fmtUsd(tipAmount)} from Wallet (Bal: ${fmtUsd(walletBalance)})`
                  : `Insufficient wallet balance (${fmtUsd(walletBalance)}) — fund your wallet first`}
              </button>
              {walletBalance < tipAmount && (
                <button
                  type="button"
                  onClick={() => {
                    setTipModal(null);
                    // Named, or the profile view has no target to load: it used to
                    // arrive here with whatever username was left over, or none, and
                    // now that the view distinguishes "unknown" from "absent" an
                    // unnamed target has nothing to show.
                    if (me) setProfileUsername(me.username);
                    setView("profile");
                    showToast("Fund your wallet to tip creators");
                  }}
                  className="w-full py-2.5 rounded-xl border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 text-xs font-bold"
                >
                  Fund your wallet →
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {storeOpen && (

        <StoreModal dark={dark} onClose={() => setStoreOpen(false)} showToast={showToast} storeHandle={storeHandle} />

      )}


      {authModal && (
        <AuthModal
          mode={authModal}
          dark={dark}
          onClose={() => setAuthModal(null)}
          onSwitch={(m) => setAuthModal(m)}
          onSuccess={async () => {
            setAuthModal(null);
            await loadMe();
            await loadFeed();
            showToast("Welcome to Elsku!");
          }}
        />
      )}

      {/* Notifications prompt: dismissed per account, never rendered while the
          permission is unread. See NotificationsPrompt + shouldShowNotificationPrompt. */}
      <NotificationsPrompt
        hasUser={Boolean(me)}
        meResolved={meResolved}
        permission={notifPerm as NotificationPermissionState | null}
        dismissed={notifPromptDismissed}
        dark={dark}
        onDismiss={dismissNotifPrompt}
        onRequestPermission={requestNotifPermission}
        onRecheck={recheckNotifPermission}
      />

      {boostModalPostId && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
                        e.stopPropagation();
            if (e.target === e.currentTarget) setBoostModalPostId(null);
          }}
        >
          <div
            className={`w-full max-w-sm rounded-2xl border p-4 space-y-3 shadow-2xl ${cardBg}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold flex items-center gap-1.5">⚡ Boost Post</h3>
              <button
                type="button"
                onClick={() => setBoostModalPostId(null)}
                className="px-2 py-1 rounded-lg text-xs text-zinc-400 hover:text-zinc-200"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: "24h" as const, label: "24h", price: "$1" },
                { id: "72h" as const, label: "3 days", price: "$3" },
                { id: "7d" as const, label: "7 days", price: "$7" },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setBoostTier(t.id)}
                  className={`py-2 px-2 rounded-xl border text-xs font-semibold transition ${
                    boostTier === t.id
                      ? "bg-amber-500/20 border-amber-400 text-amber-300"
                      : "border-zinc-700 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <div>{t.label}</div>
                  <div className="text-sm font-bold">{t.price}</div>
                </button>
              ))}
            </div>
            <div className="space-y-2">
              <input
                value={boostLocations}
                onChange={(e) => setBoostLocations(e.target.value)}
                placeholder="Target locations (optional, e.g. Abuja, Lagos)"
                className={`w-full px-3 py-2 rounded-xl border text-xs ${inputBg}`}
              />
              <InterestChips value={boostInterests} onChange={setBoostInterests} />
              <select
                value={boostAudience}
                onChange={(e) => setBoostAudience(e.target.value as "all" | "verified" | "pro")}
                className={`w-full px-3 py-2 rounded-xl border text-xs ${inputBg}`}
              >
                <option value="all">Audience: All users</option>
                <option value="verified">Audience: Verified users</option>
                <option value="pro">Audience: Pro subscribers</option>
              </select>
              <select
                value={boostGender}
                onChange={(e) => setBoostGender(e.target.value)}
                className={`w-full px-3 py-2 rounded-xl border text-xs ${inputBg}`}
              >
                <option value="">Gender: everyone</option>
                <option value="female">Gender: Female</option>
                <option value="male">Gender: Male</option>
                <option value="other">Gender: Other</option>
              </select>
              <div className="flex gap-2">
                <input
                  value={boostAgeMin}
                  onChange={(e) => setBoostAgeMin(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
                  inputMode="numeric"
                  placeholder="Min age (any)"
                  className={`flex-1 px-3 py-2 rounded-xl border text-xs ${inputBg}`}
                />
                <input
                  value={boostAgeMax}
                  onChange={(e) => setBoostAgeMax(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
                  inputMode="numeric"
                  placeholder="Max age (any)"
                  className={`flex-1 px-3 py-2 rounded-xl border text-xs ${inputBg}`}
                />
              </div>
              <p className="text-[10px] text-zinc-400">Gender/age use each viewer's private ad preferences; unknown never matches.</p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const pid = boostModalPostId;
                const customCents = Math.max(100, Math.min(50000, Math.round(Number(boostCustomDollars || 10) * 100)));
                setBoostModalPostId(null);
                await spendFromWallet({
                  type: "boost",
                  postId: pid,
                  boost_tier: boostTier,
                  amount: boostTier === "custom" ? customCents : undefined,
                  target_locations: boostLocations,
                  target_interests: boostInterests,
                  target_audience: boostAudience,
                  target_gender: boostGender,
                  target_age_min: Number(boostAgeMin) || 0,
                  target_age_max: Number(boostAgeMax) || 0,
                } as Parameters<typeof spendFromWallet>[0]);
              }}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold transition"
            >
              Boost now (
              {boostTier === "custom"
                ? `$${Math.max(1, Math.min(500, Math.round(Number(boostCustomDollars || 10)))).toFixed(2)}`
                : boostTier === "24h"
                ? "$1.00"
                : boostTier === "7d"
                ? "$7.00"
                : "$3.00"}{" "}
              from Wallet)
            </button>
          </div>
        </div>
      )}

      {/* The toast is rendered by <ToastProvider> at the app root, so it can
          carry an Undo and outlive whichever sheet raised it. */}
    </div>
  );
}

function AuthModal({
  mode,
  dark,
  onClose,
}: {
  mode: "login" | "register";
  dark: boolean;
  onClose: () => void;
  onSwitch: (m: "login" | "register") => void;
  onSuccess: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" onClick={(e) => {
            e.stopPropagation();
      if (e.target === e.currentTarget) onClose();
    }}>
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-sm rounded-2xl border p-6 space-y-5 text-center ${"bg-white border-zinc-200 text-zinc-900 dark:bg-[#111b21] dark:border-[#222e35] dark:text-zinc-100"}`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-black text-lg">
            <img src="/icons/icon-192.png" alt="" aria-hidden="true" className="w-7 h-7 rounded-lg" />
            <span>Elsku</span>
          </div>
          <button type="button" onClick={onClose}><X className="w-4 h-4" /></button>
        </div>

        <div className="space-y-1">
          <h2 className="text-xl font-bold">
            {mode === "login" ? "Welcome back" : "Join Elsku Free"}
          </h2>
          <p className="text-xs text-zinc-400">
            Your voice, your circle, zero noise. Sign in in one tap.
          </p>
        </div>

        <a
          href="/api/auth/google"
          onClick={(e) => {
            // Inside the Android APK: open Google sign-in in a Custom Tab so the
            // phone's connected Gmail accounts are offered (WebView has no Google session).
            const bridge = (
            window as unknown as { AndroidPush?: { openGoogleSignIn?: () => void } }
            ).AndroidPush;
            if (bridge?.openGoogleSignIn) {
            e.preventDefault();
            bridge.openGoogleSignIn();
            }
          }}
          className="w-full py-3.5 rounded-xl bg-white text-zinc-900 hover:bg-zinc-100 border border-zinc-300 text-sm font-bold flex items-center justify-center gap-2.5 shadow-sm transition"
        >
          <span className="font-black text-base bg-gradient-to-r from-blue-600 via-red-500 to-yellow-500 bg-clip-text text-transparent">G</span>
          Continue with Google
        </a>

        <p className="text-[11px] text-zinc-500">
          Fast, secure &amp; free. No password to remember.
        </p>
      </div>
    </div>
  );
}

export function StoryCreateModal({
  dark: _dark,
  story,
  me,
  onClose,
  onCreated,
}: {
  dark: boolean;
  story?: Story | null;
  me: User | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const isEdit = Boolean(story);
  const confirm = useConfirm();
  const initialTextLayout = normalizeStoryTextLayout({
    text_x: story?.text_x ?? DEFAULT_STORY_TEXT_LAYOUT.text_x,
    text_y: story?.text_y ?? DEFAULT_STORY_TEXT_LAYOUT.text_y,
    text_scale: story?.text_scale ?? DEFAULT_STORY_TEXT_LAYOUT.text_scale,
  }) || DEFAULT_STORY_TEXT_LAYOUT;
  const initialMediaLayout = normalizeStoryMediaLayout({
    media_x: story?.media_x ?? DEFAULT_STORY_MEDIA_LAYOUT.media_x,
    media_y: story?.media_y ?? DEFAULT_STORY_MEDIA_LAYOUT.media_y,
    media_scale: story?.media_scale ?? DEFAULT_STORY_MEDIA_LAYOUT.media_scale,
  }) || DEFAULT_STORY_MEDIA_LAYOUT;
  const initialTextColor = normalizeStoryTextColor(story?.text_color) ?? DEFAULT_STORY_TEXT_COLOR;
  const initialTextBackgroundColor = normalizeStoryTextColor(story?.text_background_color) ?? DEFAULT_STORY_TEXT_BACKGROUND_COLOR;
  const initialTextFont = normalizeStoryTextFont(story?.text_font) ?? DEFAULT_STORY_TEXT_FONT;
  const initialTextFormat = normalizeStoryTextFormat(story) ?? DEFAULT_STORY_TEXT_FORMAT;
  const initialTextRotation = normalizeStoryRotation(story?.text_rotation) ?? DEFAULT_STORY_ROTATION;
  const initialMediaRotation = normalizeStoryRotation(story?.media_rotation) ?? DEFAULT_STORY_ROTATION;
  const [content, setContent] = useState(story?.content || "");
  const [overlayText, setOverlayText] = useState(story?.overlay_text || "");
  const [textColor, setTextColor] = useState(initialTextColor);
  const [textBackgroundColor, setTextBackgroundColor] = useState(initialTextBackgroundColor);
  const [textFont, setTextFont] = useState<StoryTextFont>(initialTextFont);
  const [textFormat, setTextFormat] = useState<StoryTextFormat>(initialTextFormat);
  const [textRotation, setTextRotation] = useState(initialTextRotation);
  const [mediaRotation, setMediaRotation] = useState(initialMediaRotation);
  const [textLayout, setTextLayout] = useState<StoryTextLayout>(initialTextLayout);
  const [mediaLayout, setMediaLayout] = useState<StoryMediaLayout>(initialMediaLayout);
  const [editingText, setEditingText] = useState(
    () => !story?.media_url && !(story?.content || "").trim()
  );
  const [bgColor, setBgColor] = useState(story?.bg_color || "#00a884");
  const [mediaUrl, setMediaUrl] = useState(story?.media_url || "");
  const [mediaMime, setMediaMime] = useState(story?.media_mime || "");
  const stageText = mediaUrl ? overlayText : content;
  const textFormatStyles = getStoryTextFormatStyles(
    textFormat,
    textColor,
    Boolean(mediaUrl),
    textBackgroundColor
  );
  const updateStageText = (value: string) => {
    if (mediaUrl) setOverlayText(value);
    else setContent(value);
  };
  const [audience, setAudience] = useState<string>(story?.audience || "all");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [panel, setPanel] = useState<"none" | "stickers" | "colors" | "textStyle">("none");
  const [showTextTools, setShowTextTools] = useState(false);

  // Close-friends picker: the list is the author's own (PUT /api/close-friends),
  // the candidates are the accounts this member follows — the same source the
  // server accepts, so the sheet cannot offer a name the API would refuse.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cfLoading, setCfLoading] = useState(false);
  const [cfSaving, setCfSaving] = useState(false);
  const [cfError, setCfError] = useState("");
  const [candidates, setCandidates] = useState<
    { id: string; username: string; display_name: string; avatar_url?: string }[]
  >([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const cfLoadedRef = useRef(false);
  const captionRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLTextAreaElement>(null);
  type TextPoint = { x: number; y: number };
  type TextGesture =
    | { mode: "drag"; pointer: TextPoint; textX: number; textY: number }
    | {
        mode: "transform";
        distance: number;
        angle: number;
        center: TextPoint;
        textX: number;
        textY: number;
        scale: number;
        rotation: number;
      };
  type MediaGesture =
    | { mode: "drag"; pointer: TextPoint; mediaX: number; mediaY: number }
    | {
        mode: "transform";
        distance: number;
        angle: number;
        center: TextPoint;
        mediaX: number;
        mediaY: number;
        scale: number;
        rotation: number;
      };
  type GestureTarget = "text" | "media";
  const textStageRef = useRef<HTMLDivElement>(null);
  const textPreviewRef = useRef<HTMLDivElement>(null);
  const mediaImagePreviewRef = useRef<HTMLImageElement>(null);
  const mediaVideoPreviewRef = useRef<HTMLVideoElement>(null);
  const textLayoutRef = useRef<StoryTextLayout>(initialTextLayout);
  const mediaLayoutRef = useRef<StoryMediaLayout>(initialMediaLayout);
  const textRotationRef = useRef(initialTextRotation);
  const mediaRotationRef = useRef(initialMediaRotation);
  const mediaDimensionsRef = useRef({
    width: Number(story?.media_width) || 0,
    height: Number(story?.media_height) || 0,
  });
  const pointersRef = useRef(new Map<number, TextPoint>());
  const gestureRef = useRef<TextGesture | null>(null);
  const mediaPointersRef = useRef(new Map<number, TextPoint>());
  const mediaGestureRef = useRef<MediaGesture | null>(null);
  const gestureTargetRef = useRef<GestureTarget | null>(null);
  const pointerPairAngle = useCallback(
    (a: TextPoint, b: TextPoint) => Math.atan2(b.y - a.y, b.x - a.x) * (180 / Math.PI),
    []
  );

  const initialContent = story?.content || "";
  const initialOverlayText = story?.overlay_text || "";
  const initialMedia = story?.media_url || "";
  const initialBg = story?.bg_color || "#00a884";
  const initialAudience = story?.audience || "all";
  const dirty =
    content !== initialContent ||
    overlayText !== initialOverlayText ||
    textColor !== initialTextColor ||
    textFont !== initialTextFont ||
    textFormat.italic !== initialTextFormat.italic ||
    textFormat.outline !== initialTextFormat.outline ||
    textFormat.alignment !== initialTextFormat.alignment ||
    textFormat.background !== initialTextFormat.background ||
    textBackgroundColor !== initialTextBackgroundColor ||
    textFormat.glow !== initialTextFormat.glow ||
    textRotation !== initialTextRotation ||
    mediaRotation !== initialMediaRotation ||
    textLayout.text_x !== initialTextLayout.text_x ||
    textLayout.text_y !== initialTextLayout.text_y ||
    textLayout.text_scale !== initialTextLayout.text_scale ||
    mediaLayout.media_x !== initialMediaLayout.media_x ||
    mediaLayout.media_y !== initialMediaLayout.media_y ||
    mediaLayout.media_scale !== initialMediaLayout.media_scale ||
    mediaUrl !== initialMedia ||
    bgColor !== initialBg ||
    audience !== initialAudience;

  const applyTextLayout = useCallback((next: StoryTextLayout) => {
    const normalized = normalizeStoryTextLayout(next) || DEFAULT_STORY_TEXT_LAYOUT;
    const stage = textStageRef.current?.getBoundingClientRect();
    const preview = textPreviewRef.current;
    const textAngle = (textRotationRef.current * Math.PI) / 180;
    const baseWidth = preview ? preview.offsetWidth * normalized.text_scale : 0;
    const baseHeight = preview ? preview.offsetHeight * normalized.text_scale : 0;
    const rotatedWidth = Math.abs(baseWidth * Math.cos(textAngle)) + Math.abs(baseHeight * Math.sin(textAngle));
    const rotatedHeight = Math.abs(baseWidth * Math.sin(textAngle)) + Math.abs(baseHeight * Math.cos(textAngle));
    const halfWidth = stage?.width && preview
      ? Math.min(50, (rotatedWidth / stage.width) * 50)
      : 0;
    const halfHeight = stage?.height && preview
      ? Math.min(50, (rotatedHeight / stage.height) * 50)
      : 0;
    const bounded: StoryTextLayout = {
      ...normalized,
      text_x: Math.min(100 - halfWidth, Math.max(halfWidth, normalized.text_x)),
      text_y: Math.min(100 - halfHeight, Math.max(halfHeight, normalized.text_y)),
    };
    textLayoutRef.current = bounded;
    setTextLayout(bounded);
  }, []);

  const applyMediaLayout = useCallback((next: StoryMediaLayout) => {
    const normalized = normalizeStoryMediaLayout(next) || DEFAULT_STORY_MEDIA_LAYOUT;
    const stage = textStageRef.current?.getBoundingClientRect();
    const loadedVideo = mediaVideoPreviewRef.current;
    const loadedImage = mediaImagePreviewRef.current;
    const dimensions = loadedVideo?.videoWidth && loadedVideo.videoHeight
      ? { width: loadedVideo.videoWidth, height: loadedVideo.videoHeight }
      : loadedImage?.naturalWidth && loadedImage.naturalHeight
        ? { width: loadedImage.naturalWidth, height: loadedImage.naturalHeight }
        : mediaDimensionsRef.current;
    let maxX = STORY_MEDIA_OFFSET_MAX;
    let maxY = STORY_MEDIA_OFFSET_MAX;
    if (stage?.width && stage.height) {
      const fit = dimensions.width > 0 && dimensions.height > 0
        ? Math.min(stage.width / dimensions.width, stage.height / dimensions.height)
        : 1;
      const imageWidth = dimensions.width > 0 ? dimensions.width * fit : stage.width;
      const imageHeight = dimensions.height > 0 ? dimensions.height * fit : stage.height;
      const mediaAngle = (mediaRotationRef.current * Math.PI) / 180;
      const rotatedWidth = Math.abs(imageWidth * Math.cos(mediaAngle)) + Math.abs(imageHeight * Math.sin(mediaAngle));
      const rotatedHeight = Math.abs(imageWidth * Math.sin(mediaAngle)) + Math.abs(imageHeight * Math.cos(mediaAngle));
      maxX = Math.min(
        STORY_MEDIA_OFFSET_MAX,
        (Math.abs(rotatedWidth * normalized.media_scale - stage.width) / (2 * stage.width)) * 100
      );
      maxY = Math.min(
        STORY_MEDIA_OFFSET_MAX,
        (Math.abs(rotatedHeight * normalized.media_scale - stage.height) / (2 * stage.height)) * 100
      );
    }
    const bounded: StoryMediaLayout = {
      ...normalized,
      media_x: Math.min(maxX, Math.max(-maxX, normalized.media_x)),
      media_y: Math.min(maxY, Math.max(-maxY, normalized.media_y)),
    };
    mediaLayoutRef.current = bounded;
    setMediaLayout(bounded);
  }, []);

  const applyTextTransform = useCallback((next: StoryTextLayout, rotation: number) => {
    const normalizedRotation = normalizeStoryRotation(rotation);
    if (normalizedRotation === null) return;
    textRotationRef.current = normalizedRotation;
    setTextRotation(normalizedRotation);
    applyTextLayout(next);
  }, [applyTextLayout]);

  const applyMediaTransform = useCallback((next: StoryMediaLayout, rotation: number) => {
    const normalizedRotation = normalizeStoryRotation(rotation);
    if (normalizedRotation === null) return;
    mediaRotationRef.current = normalizedRotation;
    setMediaRotation(normalizedRotation);
    applyMediaLayout(next);
  }, [applyMediaLayout]);

  const handleMediaLoad = useCallback((event: React.SyntheticEvent<HTMLImageElement | HTMLVideoElement>) => {
    const media = event.currentTarget;
    const dimensions = {
      width: ("videoWidth" in media ? media.videoWidth : media.naturalWidth) || 0,
      height: ("videoHeight" in media ? media.videoHeight : media.naturalHeight) || 0,
    };
    mediaDimensionsRef.current = dimensions;
    applyMediaLayout(mediaLayoutRef.current);
  }, [applyMediaLayout]);

  useEffect(() => {
    // Recheck after text or mode changes, once the preview has real dimensions,
    // so even a long line or a larger scale stays inside the visible canvas.
    if (editingText || !stageText.trim()) return;
    applyTextLayout(textLayoutRef.current);
  }, [applyTextLayout, editingText, stageText, textFont, textFormat]);

  const handleStagePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (editingText || !stageText.trim()) return;
    if ((event.target as Element).closest("button, input, label, textarea")) return;
    const point = { x: event.clientX, y: event.clientY };
    const points = pointersRef.current;
    points.set(event.pointerId, point);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A browser that cannot capture still sends moves while the pointer stays
      // over the canvas; touch browsers support capture for this interaction.
    }
    const active = [...points.values()];
    const layout = textLayoutRef.current;
    if (active.length === 1) {
      gestureRef.current = {
        mode: "drag",
        pointer: point,
        textX: layout.text_x,
        textY: layout.text_y,
      };
    } else if (active.length >= 2) {
      const [a, b] = active;
      gestureRef.current = {
        mode: "transform",
        distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
        angle: pointerPairAngle(a, b),
        center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        textX: layout.text_x,
        textY: layout.text_y,
        scale: layout.text_scale,
        rotation: textRotationRef.current,
      };
    }
  }, [editingText, pointerPairAngle, stageText]);

  const handleStagePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const points = pointersRef.current;
    if (!points.has(event.pointerId)) return;
    points.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const stage = event.currentTarget.getBoundingClientRect();
    if (!stage.width || !stage.height) return;
    const active = [...points.values()];
    const gesture = gestureRef.current;
    if (gesture?.mode === "drag" && active.length === 1) {
      applyTextLayout({
        ...textLayoutRef.current,
        text_x: gesture.textX + ((event.clientX - gesture.pointer.x) / stage.width) * 100,
        text_y: gesture.textY + ((event.clientY - gesture.pointer.y) / stage.height) * 100,
      });
    } else if (gesture?.mode === "transform" && active.length >= 2) {
      const [a, b] = active;
      const distance = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
      const angle = pointerPairAngle(a, b);
      const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const rotation = addStoryRotation(
        gesture.rotation,
        shortestStoryRotationDelta(gesture.angle, angle)
      );
      gestureRef.current = { ...gesture, angle, rotation };
      applyTextTransform({
        text_x: gesture.textX + ((center.x - gesture.center.x) / stage.width) * 100,
        text_y: gesture.textY + ((center.y - gesture.center.y) / stage.height) * 100,
        text_scale: gesture.scale * (distance / gesture.distance),
      }, rotation);
    }
  }, [applyTextLayout, applyTextTransform, pointerPairAngle]);

  const handleStagePointerEnd = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const points = pointersRef.current;
    points.delete(event.pointerId);
    const active = [...points.values()];
    const layout = textLayoutRef.current;
    if (active.length === 0) {
      gestureRef.current = null;
    } else if (active.length === 1) {
      gestureRef.current = {
        mode: "drag",
        pointer: active[0],
        textX: layout.text_x,
        textY: layout.text_y,
      };
    } else {
      const [a, b] = active;
      gestureRef.current = {
        mode: "transform",
        distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
        angle: pointerPairAngle(a, b),
        center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        textX: layout.text_x,
        textY: layout.text_y,
        scale: layout.text_scale,
        rotation: textRotationRef.current,
      };
    }
  }, [pointerPairAngle]);

  const handleMediaPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!mediaUrl) return;
    if ((event.target as Element).closest("button, input, label")) return;
    const point = { x: event.clientX, y: event.clientY };
    const points = mediaPointersRef.current;
    points.set(event.pointerId, point);
    // Let native video controls receive their taps. For media gestures, the
    // stage still sees the pointer moves while the fingers remain over video.
    if (!(event.target as Element).closest("video")) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Keep moving when the pointer leaves the photo; supported touch browsers
        // capture it on the full-canvas stage.
      }
    }
    const active = [...points.values()];
    const layout = mediaLayoutRef.current;
    if (active.length === 1) {
      mediaGestureRef.current = {
        mode: "drag",
        pointer: point,
        mediaX: layout.media_x,
        mediaY: layout.media_y,
      };
    } else if (active.length >= 2) {
      const [a, b] = active;
      mediaGestureRef.current = {
        mode: "transform",
        distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
        angle: pointerPairAngle(a, b),
        center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        mediaX: layout.media_x,
        mediaY: layout.media_y,
        scale: layout.media_scale,
        rotation: mediaRotationRef.current,
      };
    }
  }, [mediaUrl, pointerPairAngle]);

  const handleMediaPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const points = mediaPointersRef.current;
    if (!points.has(event.pointerId)) return;
    points.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const stage = event.currentTarget.getBoundingClientRect();
    if (!stage.width || !stage.height) return;
    const active = [...points.values()];
    const gesture = mediaGestureRef.current;
    if (gesture?.mode === "drag" && active.length === 1) {
      applyMediaLayout({
        ...mediaLayoutRef.current,
        media_x: gesture.mediaX + ((event.clientX - gesture.pointer.x) / stage.width) * 100,
        media_y: gesture.mediaY + ((event.clientY - gesture.pointer.y) / stage.height) * 100,
      });
    } else if (gesture?.mode === "transform" && active.length >= 2) {
      const [a, b] = active;
      const distance = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
      const angle = pointerPairAngle(a, b);
      const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const rotation = addStoryRotation(
        gesture.rotation,
        shortestStoryRotationDelta(gesture.angle, angle)
      );
      mediaGestureRef.current = { ...gesture, angle, rotation };
      applyMediaTransform({
        media_x: gesture.mediaX + ((center.x - gesture.center.x) / stage.width) * 100,
        media_y: gesture.mediaY + ((center.y - gesture.center.y) / stage.height) * 100,
        media_scale: gesture.scale * (distance / gesture.distance),
      }, rotation);
    }
  }, [applyMediaLayout, applyMediaTransform, pointerPairAngle]);

  const handleMediaPointerEnd = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const points = mediaPointersRef.current;
    points.delete(event.pointerId);
    const active = [...points.values()];
    const layout = mediaLayoutRef.current;
    if (active.length === 0) {
      mediaGestureRef.current = null;
    } else if (active.length === 1) {
      mediaGestureRef.current = {
        mode: "drag",
        pointer: active[0],
        mediaX: layout.media_x,
        mediaY: layout.media_y,
      };
    } else {
      const [a, b] = active;
      mediaGestureRef.current = {
        mode: "transform",
        distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
        angle: pointerPairAngle(a, b),
        center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        mediaX: layout.media_x,
        mediaY: layout.media_y,
        scale: layout.media_scale,
        rotation: mediaRotationRef.current,
      };
    }
  }, [pointerPairAngle]);

  const handleTextNudge = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 5 : 1;
    let dx = 0;
    let dy = 0;
    if (event.key === "ArrowLeft") dx = -step;
    else if (event.key === "ArrowRight") dx = step;
    else if (event.key === "ArrowUp") dy = -step;
    else if (event.key === "ArrowDown") dy = step;
    else return;
    event.preventDefault();
    applyTextLayout({
      ...textLayoutRef.current,
      text_x: textLayoutRef.current.text_x + dx,
      text_y: textLayoutRef.current.text_y + dy,
    });
  };

  const colors = [
    "#00a884", // WhatsApp Green
    "#ea580c", // Sunset Orange
    "#7c3aed", // Royal Purple
    "#2563eb", // Ocean Blue
    "#db2777", // Hot Pink
    "#dc2626", // Crimson Red
    "#d97706", // Gold Amber
    "#111b21", // Midnight Black
  ];
  const stickers = ["🔥", "❤️", "😂", "🎉", "🙌", "💯", "🇳🇬", "✨"];

  const uploadMedia = async (file: File) => {
    setUploading(true);
    setErrorText("");
    try {
      // Photos are compressed on-device; MP4/WebM clips keep their original
      // bytes and are subject to the server's 25 MB video upload limit.
      const ready = file.type.startsWith("image/") ? await compressImageFile(file) : file;
      let uploadWidth = 0;
      let uploadHeight = 0;
      let uploadBg = "";
      let uploadLqip = "";
      try {
        const localUrl = URL.createObjectURL(ready);
        try {
          if (ready.type.startsWith("video/")) {
            // The home rail needs a real frame behind its play glyph. Capture
            // frame zero from the local bytes, without seeking into or playing
            // the clip, and keep the existing media timeout as a soft hint —
            // an unmeasurable thumbnail must never block the upload.
            const geometry = await readMediaGeometry(localUrl, ready.type, {
              timeoutMs: 1500,
              videoFrame: "first",
            });
            uploadWidth = geometry.w;
            uploadHeight = geometry.h;
            uploadBg = geometry.bg;
            uploadLqip = geometry.lqip;
          } else {
            const dimensions = await readMediaDimensionsWithTimeout(localUrl, ready.type);
            uploadWidth = dimensions.w;
            uploadHeight = dimensions.h;
          }
        } finally {
          URL.revokeObjectURL(localUrl);
        }
      } catch {
        // Geometry is a layout hint, not a gate: an undecodable hint gets the
        // viewer's 9:16 fallback and the photo can still be uploaded.
      }
      const fd = new FormData();
      fd.append("file", ready);
      fd.append("purpose", "story");
      fd.append("w", String(uploadWidth));
      fd.append("h", String(uploadHeight));
      fd.append("bg", uploadBg);
      fd.append("lqip", uploadLqip);
      const res = await fetch("/api/media/upload", { method: "POST", body: fd });
      if (res.ok) {
        // Same contract as every other upload client: the URL lives under
        // `asset`. Reading a top-level url used to set an EMPTY media url on
        // a successful upload — a story that silently lost its photo.
        const d = (await res.json().catch(() => null)) as
          | { asset?: { url?: string; mimeType?: string; width?: number; height?: number } }
          | null;
        const url = String(d?.asset?.url || "");
        if (url) {
          const dimensions = {
            width: Number(d?.asset?.width) || uploadWidth,
            height: Number(d?.asset?.height) || uploadHeight,
          };
          if (!mediaUrl && content.trim() && !overlayText.trim()) {
            // If someone typed a text-only status before choosing media, keep
            // those words as the new on-media overlay rather than burying them
            // in the separate caption field.
            const carriedText = content;
            setOverlayText((current) => current.trim() ? current : carriedText);
            setContent((current) => current === carriedText ? "" : current);
          }
          mediaLayoutRef.current = DEFAULT_STORY_MEDIA_LAYOUT;
          setMediaLayout(DEFAULT_STORY_MEDIA_LAYOUT);
          mediaRotationRef.current = DEFAULT_STORY_ROTATION;
          setMediaRotation(DEFAULT_STORY_ROTATION);
          mediaDimensionsRef.current = dimensions;
          mediaPointersRef.current.clear();
          mediaGestureRef.current = null;
          setMediaUrl(url);
          setMediaMime(String(d?.asset?.mimeType || ""));
        } else {
          setErrorText("Upload failed \u2014 check your connection");
        }
      } else {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorText(d.error || "Upload failed");
      }
    } catch {
      setErrorText("Upload failed \u2014 check your connection");
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim() && !overlayText.trim() && !mediaUrl) return;
    setSaving(true);
    setErrorText("");
    try {
      const res = await fetch(isEdit ? `/api/stories/${story!.id}` : "/api/stories", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content,
          overlay_text: overlayText,
          text_color: textColor,
          text_font: textFont,
          text_italic: textFormat.italic,
          text_outline: textFormat.outline,
          text_align: textFormat.alignment,
          text_background: textFormat.background,
          text_background_color: textBackgroundColor,
          text_glow: textFormat.glow,
          text_rotation: textRotation,
          media_rotation: mediaRotation,
          bg_color: bgColor,
          media_url: mediaUrl,
          media_mime: mediaMime,
          audience,
          text_x: textLayout.text_x,
          text_y: textLayout.text_y,
          text_scale: textLayout.text_scale,
          media_x: mediaLayout.media_x,
          media_y: mediaLayout.media_y,
          media_scale: mediaLayout.media_scale,
        }),
      });
      if (res.ok) {
        onCreated();
      } else {
        const d = await res.json().catch(() => ({}));
        setErrorText(d.error || `Could not ${isEdit ? "update" : "publish"} your status`);
      }
    } catch {
      setErrorText("Network error \u2014 please try again");
    } finally {
      setSaving(false);
    }
  };

  // Leaving with work on the screen costs a word first: a thumb on Back used
  // to drop a picked photo and its caption without a sound.
  const requestClose = async () => {
    if (dirty) {
      const ok = await confirm({
        title: "Discard this status?",
        body: isEdit
          ? "Your edits will not be saved."
          : "Your text, media, caption, and placement will be lost.",
        confirmLabel: "Discard",
        cancelLabel: "Keep editing",
        tone: "danger",
      });
      if (!ok) return;
    }
    onClose();
  };

  const openPicker = async () => {
    setPickerOpen(true);
    setCfError("");
    if (cfLoadedRef.current) return;
    setCfLoading(true);
    try {
      const [cfRes, foRes] = await Promise.all([
        fetch("/api/close-friends"),
        fetch("/api/users/me/following"),
      ]);
      const cf = cfRes.ok
        ? ((await cfRes.json()) as { friends?: { id: string }[] })
        : { friends: [] };
      const fo = foRes.ok
        ? ((await foRes.json()) as {
            following?: { id: string; username: string; display_name: string; avatar_url?: string }[];
          })
        : { following: [] };
      setPicked(new Set((cf.friends || []).map((f) => f.id)));
      setCandidates(fo.following || []);
      cfLoadedRef.current = true;
    } catch {
      setCfError("Could not load your list \u2014 check your connection");
    } finally {
      setCfLoading(false);
    }
  };

  // The WhatsApp shape: with a list already chosen, the pill selects it in
  // one tap; the first time (or to edit who is on it) the sheet opens.
  const onCfTap = () => {
    if (audience === "close" || !cfLoadedRef.current || picked.size === 0) void openPicker();
    else setAudience("close");
  };

  const savePicker = async () => {
    if (picked.size === 0) return;
    setCfSaving(true);
    setCfError("");
    try {
      const res = await fetch("/api/close-friends", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ friend_ids: [...picked] }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setCfError(d.error || "Could not save your close friends");
        return;
      }
      setAudience("close");
      setPickerOpen(false);
    } catch {
      setCfError("Network error \u2014 please try again");
    } finally {
      setCfSaving(false);
    }
  };

  const focusTarget = () => {
    if (editingText) {
      if (stageText.trim()) {
        setEditingText(false);
        canvasRef.current?.blur();
      } else {
        canvasRef.current?.focus();
      }
    } else {
      setEditingText(true);
      requestAnimationFrame(() => canvasRef.current?.focus());
    }
  };

  const appendSticker = (em: string) => {
    if (mediaUrl) setOverlayText((prev) => `${prev}${prev ? " " : ""}${em}`);
    else setContent((prev) => `${prev}${prev ? " " : ""}${em}`);
  };

  const railBtn =
    "flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/30 text-white shadow-lg backdrop-blur-xl transition hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95";
  const mediaLabel = mediaMime.startsWith("video/") ? "video" : "photo";

  return (
    <form
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("textarea, input[type='text'], input:not([type]), [contenteditable='true']")) return;
        event.preventDefault();
      }}
      onSubmit={submit}
      className="fixed inset-0 z-50 bg-black text-white flex flex-col overflow-hidden"
    >
      {/* Stage: text overlay and photo/video transform are painted here and
          saved, so every gesture survives publishing and viewer rendering. */}
      <div className="relative flex-1 min-h-0 overflow-hidden transition-colors duration-300" style={{ backgroundColor: bgColor }}>
        <div
          ref={textStageRef}
          onPointerDown={(event) => {
            const target = event.target as Element;
            const owner = gestureTargetRef.current ?? (
              mediaUrl && !target.closest("[data-story-text-overlay]") ? "media" : "text"
            );
            if (owner === "media") {
              handleMediaPointerDown(event);
              if (mediaPointersRef.current.has(event.pointerId)) gestureTargetRef.current = "media";
            } else {
              handleStagePointerDown(event);
              if (pointersRef.current.has(event.pointerId)) gestureTargetRef.current = "text";
            }
          }}
          onPointerMove={(event) => {
            handleMediaPointerMove(event);
            handleStagePointerMove(event);
          }}
          onPointerUp={(event) => {
            handleMediaPointerEnd(event);
            handleStagePointerEnd(event);
            if (!mediaPointersRef.current.size && !pointersRef.current.size) gestureTargetRef.current = null;
          }}
          onPointerCancel={(event) => {
            handleMediaPointerEnd(event);
            handleStagePointerEnd(event);
            if (!mediaPointersRef.current.size && !pointersRef.current.size) gestureTargetRef.current = null;
          }}
          role={mediaUrl || (!editingText && stageText.trim()) ? "group" : undefined}
          aria-label={mediaUrl
            ? `Touch the ${mediaLabel} or overlay text: drag to move, pinch to resize, and twist to rotate.`
            : !editingText && stageText.trim()
              ? "Drag the canvas to move status text, pinch to resize, and twist to rotate."
              : undefined}
          style={{
            touchAction: mediaUrl || (!editingText && stageText.trim()) ? "none" : "auto",
          }}
          className={`absolute inset-0 overflow-hidden ${mediaUrl || (!editingText && stageText.trim()) ? "select-none" : ""}`}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[1]"
            style={{ background: "linear-gradient(180deg, rgba(0,0,0,.16), transparent 24%, transparent 76%, rgba(0,0,0,.14))" }}
          />
          {mediaUrl && (
            <>
              <div
                className="absolute inset-0 overflow-hidden"
                style={{ backgroundColor: bgColor }}
              >
                {mediaMime.startsWith("video/") ? (
                  <video
                    ref={mediaVideoPreviewRef}
                    src={mediaUrl}
                    aria-label="Status video preview"
                    muted
                    playsInline
                    controls
                    preload="metadata"
                    onLoadedMetadata={handleMediaLoad}
                    style={{
                      left: `calc(50% + ${mediaLayout.media_x}%)`,
                      top: `calc(50% + ${mediaLayout.media_y}%)`,
                      transform: `translate(-50%, -50%) rotate(${mediaRotation}deg) scale(${mediaLayout.media_scale})`,
                      transformOrigin: "center center",
                    }}
                    className="absolute h-full w-full object-contain bg-black"
                  />
                ) : (
                  <img
                    ref={mediaImagePreviewRef}
                    src={mediaUrl}
                    alt="Status photo preview"
                    draggable={false}
                    onLoad={handleMediaLoad}
                    style={{
                      left: `calc(50% + ${mediaLayout.media_x}%)`,
                      top: `calc(50% + ${mediaLayout.media_y}%)`,
                      transform: `translate(-50%, -50%) rotate(${mediaRotation}deg) scale(${mediaLayout.media_scale})`,
                      transformOrigin: "center center",
                    }}
                    className="pointer-events-none absolute h-full w-full object-contain"
                  />
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (overlayText.trim()) {
                    setContent((current) => [overlayText.trim(), current.trim()].filter(Boolean).join("\n").slice(0, 300));
                    setOverlayText("");
                  }
                  mediaLayoutRef.current = DEFAULT_STORY_MEDIA_LAYOUT;
                  setMediaLayout(DEFAULT_STORY_MEDIA_LAYOUT);
                  mediaRotationRef.current = DEFAULT_STORY_ROTATION;
                  setMediaRotation(DEFAULT_STORY_ROTATION);
                  mediaDimensionsRef.current = { width: 0, height: 0 };
                  mediaPointersRef.current.clear();
                  mediaGestureRef.current = null;
                  setMediaUrl("");
                  setMediaMime("");
                }}
                aria-label={`Remove ${mediaLabel}`}
                className="absolute right-3 top-36 z-20 rounded-full border border-white/20 bg-black/45 px-3 py-2 text-xs font-semibold text-white shadow-sm backdrop-blur-xl transition hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              >
                Remove {mediaLabel}
              </button>
            </>
          )}
          {editingText || (!mediaUrl && !stageText.trim()) ? (
            <textarea
              ref={canvasRef}
              data-story-text-overlay
              value={stageText}
              onChange={(e) => updateStageText(e.target.value)}
              placeholder={mediaUrl ? "Add text over your media..." : "Type your status..."}
              maxLength={300}
              rows={1}
              cols={10}
              aria-label={mediaUrl ? "Text overlay" : "Status text"}
              style={{
                left: `${textLayout.text_x}%`,
                top: `${textLayout.text_y}%`,
                transform: `translate(-50%, -50%) rotate(${textRotation}deg) scale(${textLayout.text_scale})`,
                transformOrigin: "center center",
                color: textColor,
                fontFamily: getStoryTextFontFamily(textFont),
                ...textFormatStyles,
                touchAction: mediaUrl && mediaMime.startsWith("video/") ? "none" : undefined,
              }}
              className="status-text-editor absolute z-10 resize-none select-text bg-transparent px-2 text-3xl font-bold leading-snug placeholder-white/65 outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:text-4xl"
            />
          ) : stageText.trim() ? (
            <div
              ref={textPreviewRef}
              data-story-text-overlay
              tabIndex={0}
              onKeyDown={handleTextNudge}
              aria-label={mediaUrl
                ? "Status text overlay. Drag to move it or use arrow keys; pinch to resize and twist to rotate."
                : "Status text. Drag the canvas or use arrow keys to move it; pinch to resize and twist to rotate."}
              style={{
                left: `${textLayout.text_x}%`,
                top: `${textLayout.text_y}%`,
                transform: `translate(-50%, -50%) rotate(${textRotation}deg) scale(${textLayout.text_scale})`,
                transformOrigin: "center center",
                color: textColor,
                fontFamily: getStoryTextFontFamily(textFont),
                ...textFormatStyles,
                touchAction: mediaUrl && mediaMime.startsWith("video/") ? "none" : undefined,
              }}
              className="absolute z-10 max-w-[88%] max-h-[88%] select-none whitespace-pre-wrap break-words text-2xl font-bold leading-snug outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              {stageText}
            </div>
          ) : null}
          {(mediaUrl || stageText.trim()) && (
            <div className="pointer-events-none absolute bottom-20 left-1/2 z-10 max-w-[92%] -translate-x-1/2 rounded-full bg-black/40 px-3 py-1 text-center text-[10px] font-medium text-white/85 whitespace-normal">
              {editingText && stageText.trim()
                ? mediaUrl
                  ? "Tap Aa to move text · drag, pinch or twist the media"
                  : "Tap Aa to move text · drag, pinch or twist to adjust it"
                : mediaUrl
                  ? "Touch a layer · drag to move · pinch to resize · twist to rotate"
                  : "Drag to move · pinch to resize · twist to rotate"}
            </div>
          )}
        </div>

        {/* Safe-area-aware header; type presets live behind the side-rail toggle. */}
        <div className="absolute inset-x-0 top-0 z-20 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5">
          <div className="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-2">
            <button
              type="button"
              aria-label="Back"
              onClick={() => void requestClose()}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/30 text-white shadow-sm backdrop-blur-xl transition hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0 text-center">
              <p className="truncate text-sm font-semibold tracking-wide">
                {isEdit ? "Edit status" : "Create status"}
              </p>
              <p className="mt-0.5 text-[11px] text-white/65">
                {mediaUrl ? "Photo or video" : "Text, photo or video"}
              </p>
            </div>
            <label className="inline-flex h-11 max-w-[8.75rem] cursor-pointer items-center justify-center gap-2 rounded-full border border-white/20 bg-black/35 px-3 text-xs font-semibold text-white shadow-sm backdrop-blur-xl transition hover:bg-black/55 focus-within:ring-2 focus-within:ring-white/80 active:scale-95">
              <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{uploading ? "Uploading…" : mediaUrl ? "Change media" : "Add media"}</span>
              <input
                type="file"
                accept="image/*,video/mp4,video/webm"
                aria-label="Choose a status photo or video"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadMedia(f);
                  e.target.value = "";
                }}
              />
            </label>
          </div>

          {showTextTools && (
            <div
              id="status-text-presets"
              role="radiogroup"
              aria-label="Text styles"
              className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-1 pt-0.5"
            >
              {STORY_TEXT_FONT_OPTIONS.map((font) => (
                <button
                  key={font.value}
                  type="button"
                  role="radio"
                  aria-label={`Font ${font.label}`}
                  aria-checked={textFont === font.value}
                  tabIndex={textFont === font.value ? 0 : -1}
                  onClick={() => setTextFont(font.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                    event.preventDefault();
                    const currentIndex = STORY_TEXT_FONT_OPTIONS.findIndex((option) => option.value === font.value);
                    const direction = event.key === "ArrowRight" ? 1 : -1;
                    const nextIndex = (currentIndex + direction + STORY_TEXT_FONT_OPTIONS.length) % STORY_TEXT_FONT_OPTIONS.length;
                    setTextFont(STORY_TEXT_FONT_OPTIONS[nextIndex].value);
                    const nextTab = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role=radio]")[nextIndex];
                    nextTab?.focus();
                  }}
                  style={{ fontFamily: font.family }}
                  className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                    textFont === font.value
                      ? "border-white bg-white text-black shadow-md"
                      : "border-white/20 bg-black/30 text-white/90 hover:bg-black/50"
                  }`}
                >
                  {font.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* A small side rail keeps editing tools one tap away without covering the canvas. */}
        <div className="absolute right-3 top-1/2 z-20 flex -translate-y-1/2 flex-col gap-2.5">
          <button
            type="button"
            aria-label="Text tools"
            aria-pressed={showTextTools}
            aria-expanded={showTextTools}
            aria-controls="status-text-presets status-text-toolbar"
            title={showTextTools ? "Hide text tools" : "Show text tools"}
            onClick={() => {
              const next = !showTextTools;
              setShowTextTools(next);
              if (next || panel === "textStyle") setPanel("none");
            }}
            className={`${railBtn} ${showTextTools ? "ring-2 ring-emerald-200" : ""}`}
          >
            <span className="text-sm font-bold tracking-tight">Aa</span>
          </button>
          <button
            type="button"
            aria-label="Stickers"
            aria-pressed={panel === "stickers"}
            title="Add a sticker"
            onClick={() => {
              setShowTextTools(false);
              setPanel((p) => (p === "stickers" ? "none" : "stickers"));
            }}
            className={railBtn}
          >
            <Smile className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label="Background colour"
            aria-pressed={panel === "colors"}
            title="Change background"
            onClick={() => {
              setShowTextTools(false);
              setPanel((p) => (p === "colors" ? "none" : "colors"));
            }}
            className={railBtn}
          >
            <Palette className="h-5 w-5" />
          </button>
        </div>

        {showTextTools && (
          <div
            id="status-text-toolbar"
            role="toolbar"
            aria-label="Text formatting"
            aria-orientation="horizontal"
          className="no-scrollbar absolute bottom-3 left-3 right-3 z-30 mx-auto flex w-fit max-w-full items-center overflow-x-auto rounded-full border border-white/20 bg-[#07110f]/70 p-1.5 shadow-2xl backdrop-blur-xl"
        >
          <div className="flex min-w-max items-center gap-1">
            <button
              type="button"
              aria-label={editingText && stageText.trim() ? "Move text" : mediaUrl && !stageText.trim() ? "Add text" : "Edit text"}
              aria-pressed={editingText}
              title={editingText ? "Finish editing text" : "Edit text"}
              onClick={focusTarget}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95 ${editingText ? "bg-white/25" : "hover:bg-white/15"}`}
            >
              <span className="text-[17px] font-semibold tracking-tight">Aa</span>
            </button>
            <button
              type="button"
              aria-label="Text colour"
              aria-pressed={panel === "textStyle"}
              title="Choose text and highlight colours"
              onClick={() => setPanel((p) => (p === "textStyle" ? "none" : "textStyle"))}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95 ${panel === "textStyle" ? "bg-white/25" : "hover:bg-white/15"}`}
            >
              <span className="relative block h-7 w-7 overflow-hidden rounded-full border-2 border-white shadow" aria-hidden="true">
                <span className="absolute inset-0" style={{ background: "conic-gradient(#ff005d, #ffb000, #19d667, #00aaff, #9b42ff, #ff005d)" }} />
                <span className="absolute inset-[5px] rounded-full border border-black/30" style={{ backgroundColor: textColor }} />
              </span>
            </button>
            <button
              type="button"
              aria-label="Italic text"
              aria-pressed={textFormat.italic}
              title="Italic"
              onClick={() => setTextFormat((current) => ({ ...current, italic: !current.italic }))}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95 ${textFormat.italic ? "bg-white text-zinc-950" : "text-white hover:bg-white/15"}`}
            >
              <span className="font-serif text-2xl font-bold italic">I</span>
            </button>
            <button
              type="button"
              aria-label="Text outline"
              aria-pressed={textFormat.outline}
              title="Text outline"
              onClick={() => setTextFormat((current) => ({ ...current, outline: !current.outline }))}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95 ${textFormat.outline ? "bg-white text-zinc-950" : "text-white hover:bg-white/15"}`}
            >
              <span
                aria-hidden="true"
                className="text-2xl font-black"
                style={{ color: "transparent", WebkitTextStroke: `1px ${textFormat.outline ? "#111827" : "#ffffff"}` }}
              >
                A
              </span>
            </button>
            <button
              type="button"
              aria-label={`Text alignment ${textFormat.alignment}`}
              aria-pressed={textFormat.alignment !== "center"}
              title="Change text alignment"
              onClick={() => setTextFormat((current) => ({
                ...current,
                alignment: current.alignment === "left" ? "center" : current.alignment === "center" ? "right" : "left",
              }))}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95 ${textFormat.alignment !== "center" ? "bg-white/25 text-white" : "text-white hover:bg-white/15"}`}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d={textFormat.alignment === "left" ? "M4 6h16M4 10h11M4 14h16M4 18h11" : textFormat.alignment === "right" ? "M4 6h16M9 10h11M4 14h16M9 18h11" : "M4 6h16M7 10h10M4 14h16M7 18h10"} />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Text background"
              aria-pressed={textFormat.background}
              title="Toggle highlight and choose its colour"
              onClick={() => {
                setTextFormat((current) => ({ ...current, background: !current.background }));
                setPanel("textStyle");
              }}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95 ${textFormat.background ? "bg-white text-zinc-950" : "text-white hover:bg-white/15"}`}
            >
              <span className={`flex h-7 w-7 items-center justify-center rounded-md text-lg font-black ${textFormat.background ? "bg-zinc-950 text-white" : "bg-white text-zinc-950"}`}>A</span>
            </button>
            <button
              type="button"
              aria-label="Text glow"
              aria-pressed={textFormat.glow}
              title="Text glow"
              onClick={() => setTextFormat((current) => ({ ...current, glow: !current.glow }))}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95 ${textFormat.glow ? "bg-white text-zinc-950" : "text-white hover:bg-white/15"}`}
            >
              <span className="relative flex h-7 w-7 items-center justify-center text-xl font-black">
                A
                <Sparkles className="absolute -right-1 -top-1 h-3.5 w-3.5" />
              </span>
            </button>
          </div>
        </div>
        )}
      </div>

      {/* Compact dock: editing tools above, audience and publish action below. */}
      <div className="relative z-20 flex shrink-0 flex-col gap-2.5 border-t border-white/10 bg-[#080b0c]/95 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-xl">
        {panel === "stickers" && (
          <div className="no-scrollbar flex gap-2 overflow-x-auto rounded-2xl border border-white/10 bg-white/[0.06] px-3 py-2.5">
            {stickers.map((em) => (
              <button
                key={em}
                type="button"
                aria-label={`Add sticker ${em}`}
                onClick={() => appendSticker(em)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xl transition hover:bg-white/10 active:scale-95"
              >
                {em}
              </button>
            ))}
          </div>
        )}
        {panel === "textStyle" && (
          <div className="max-h-[24vh] space-y-1.5 overflow-y-auto rounded-2xl border border-white/10 bg-white/[0.06] px-3 py-2">
            <div role="group" aria-label="Text colour" className="flex items-center gap-2">
              <span className="w-20 shrink-0 text-xs font-semibold text-white/75">Text colour</span>
              <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1">
                {STORY_TEXT_COLOR_SWATCHES.map(({ label, value }) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={`Text colour ${label}`}
                    aria-pressed={textColor === value}
                    title={label}
                    onClick={() => setTextColor(value)}
                    style={{ backgroundColor: value }}
                    className={`h-7 w-7 shrink-0 rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${textColor === value ? "border-white ring-2 ring-emerald-400" : "border-white/30"}`}
                  />
                ))}
                <input
                  type="color"
                  aria-label="Custom text colour"
                  value={textColor}
                  onChange={(event) => setTextColor(event.target.value)}
                  className="h-8 w-8 shrink-0 cursor-pointer rounded-full border border-white/30 bg-transparent p-0"
                />
              </div>
            </div>
            <div role="group" aria-label="Text background colour" className="flex items-center gap-2 border-t border-white/10 pt-1.5">
              <span className="w-20 shrink-0 text-xs font-semibold text-white/75">Highlight</span>
              <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1">
                {STORY_TEXT_BACKGROUND_COLOR_SWATCHES.map(({ label, value }) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={`Text background colour ${label}`}
                    aria-pressed={textBackgroundColor === value}
                    title={`${label} highlight`}
                    onClick={() => {
                      setTextBackgroundColor(value);
                      setTextFormat((current) => ({ ...current, background: true }));
                    }}
                    style={{ backgroundColor: value }}
                    className={`h-7 w-7 shrink-0 rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${textBackgroundColor === value ? "border-white ring-2 ring-emerald-400" : "border-white/30"}`}
                  />
                ))}
                <input
                  type="color"
                  aria-label="Custom text background colour"
                  value={textBackgroundColor}
                  onChange={(event) => {
                    setTextBackgroundColor(event.target.value);
                    setTextFormat((current) => ({ ...current, background: true }));
                  }}
                  className="h-8 w-8 shrink-0 cursor-pointer rounded-full border border-white/30 bg-transparent p-0"
                />
              </div>
            </div>
          </div>
        )}
        {panel === "colors" && (
          <div className="no-scrollbar flex items-center gap-3 overflow-x-auto rounded-2xl border border-white/10 bg-white/[0.06] px-3 py-2.5">
            {colors.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Background ${c}`}
                aria-pressed={bgColor === c}
                onClick={() => setBgColor(c)}
                style={{ backgroundColor: c }}
                className={`h-7 w-7 shrink-0 rounded-full border border-white/30 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                  bgColor === c ? "scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#080b0c]" : ""
                }`}
              />
            ))}
          </div>
        )}

        {mediaUrl && (
          <input
            ref={captionRef}
            aria-label="Caption"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Add a caption..."
            maxLength={300}
            className="w-full rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-sm text-white outline-none placeholder:text-white/50 focus:border-emerald-300/60 focus:bg-white/[0.08] focus:ring-2 focus:ring-emerald-300/20"
          />
        )}

        {errorText && <p role="alert" className="text-xs font-medium text-rose-300">{errorText}</p>}

        <div className="flex items-center gap-2">
          <div role="radiogroup" aria-label="Share audience" className="grid min-w-0 flex-1 grid-cols-2 gap-2">
            <button
              type="button"
              role="radio"
              aria-checked={audience === "all"}
              tabIndex={audience === "all" ? 0 : -1}
              onKeyDown={(event) => {
                if (event.key !== "ArrowRight" && event.key !== "ArrowDown") return;
                event.preventDefault();
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role=radio]")[1]?.focus();
                onCfTap();
              }}
              onClick={() => setAudience("all")}
              className={`flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-2xl border px-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 sm:text-sm ${
                audience === "all"
                  ? "border-white bg-white text-zinc-950 shadow-sm"
                  : "border-white/15 bg-white/[0.04] text-white/80 hover:bg-white/[0.08]"
              }`}
            >
              {me && <Avatar name={me.display_name} url={me.avatar_url} size="sm" />}
              Your story
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={audience === "close"}
              tabIndex={audience === "close" ? 0 : -1}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowUp") return;
                event.preventDefault();
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role=radio]")[0]?.focus();
                setAudience("all");
              }}
              onClick={onCfTap}
              className={`flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-2xl border px-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/80 sm:text-sm ${
                audience === "close"
                  ? "border-emerald-300/70 bg-emerald-400/15 text-white shadow-[inset_0_0_0_1px_rgba(110,231,183,.12)]"
                  : "border-white/15 bg-white/[0.04] text-white/80 hover:bg-white/[0.08]"
              }`}
            >
              <Star className={`h-4 w-4 shrink-0 ${audience === "close" ? "fill-current text-emerald-300" : ""}`} />
              Close Friends
            </button>
          </div>
          <button
            type="submit"
            aria-label={isEdit ? "Save status" : "Publish status"}
            title={isEdit ? "Save status" : "Publish status"}
            disabled={uploading || saving || (!content.trim() && !overlayText.trim() && !mediaUrl)}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-emerald-950 shadow-lg shadow-emerald-950/25 transition hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200 focus-visible:ring-offset-2 focus-visible:ring-offset-[#080b0c] disabled:cursor-not-allowed disabled:opacity-40 active:scale-95"
          >
            {saving ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Send className="h-5 w-5" />
            )}
          </button>
        </div>
      </div>

      {/* Close-friends sheet: pick who "Close Friends" means. Done is dead
          until at least one name is on the list — a close status with an
          empty list is a status for nobody, and the server would honour it. */}
      {pickerOpen && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setPickerOpen(false);
          }}
          className="fixed inset-0 z-[60] bg-black/70 flex items-end sm:items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#111b21] border border-[#222e35] p-4 flex flex-col max-h-[82vh]"
          >
            <div className="flex items-center justify-between mb-1">
              <h3 className="font-bold text-sm">Close friends</h3>
              <button type="button" aria-label="Close list" onClick={() => setPickerOpen(false)} className="p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-zinc-400 mb-3">
              Only people on this list see a Close Friends status. They must be accounts you follow.
            </p>

            <div className="flex-1 min-h-0 overflow-y-auto -mx-1">
              {cfLoading ? (
                <p className="text-xs text-zinc-400 px-1 py-3">Loading your list...</p>
              ) : cfError ? (
                <p className="text-xs text-rose-400 px-1 py-3">{cfError}</p>
              ) : candidates.length === 0 ? (
                <p className="text-xs text-zinc-400 px-1 py-3">
                  You are not following anyone yet. Follow people first, then choose them here.
                </p>
              ) : (
                candidates.map((c) => {
                  const on = picked.has(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setPicked((prev) => {
                          const next = new Set(prev);
                          if (next.has(c.id)) next.delete(c.id);
                          else next.add(c.id);
                          return next;
                        })
                      }
                      className="w-full flex items-center gap-3 px-1 py-2.5 rounded-xl hover:bg-white/5 text-left"
                    >
                      <Avatar name={c.display_name} url={c.avatar_url} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold truncate">{c.display_name}</span>
                        <span className="block text-[11px] text-zinc-400 truncate">@{c.username}</span>
                      </span>
                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          on ? "bg-emerald-500 border-emerald-500" : "border-zinc-500"
                        }`}
                      >
                        {on && <Check className="w-3.5 h-3.5 text-white" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex gap-2 pt-3">
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-white/10 text-sm font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void savePicker()}
                disabled={cfSaving || picked.size === 0}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-sm font-bold disabled:opacity-50"
              >
                {cfSaving ? "Saving..." : `Done (${picked.size})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}

function CircleCreateModal({ dark, onClose, onCreated }: { dark: boolean; onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Technology");
  const [err, setErr] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      const res = await fetch("/api/communities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description, category }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErr(d.error || "Could not create the circle");
        return;
      }
      onCreated();
    } catch {
      setErr("Check your connection and try again");
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={(e) => {
            e.stopPropagation();
      if (e.target === e.currentTarget) onClose();
    }}>
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        className={`w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl border p-5 space-y-3 max-h-full sm:max-h-[90vh] overflow-y-auto ${"bg-white border-zinc-200 dark:bg-[#111b21] dark:border-[#222e35] dark:text-zinc-100"}`}
      >
        <div className="flex justify-between items-center">
          <h3 className="font-bold">Create a Circle</h3>
          <button type="button" onClick={onClose}><X className="w-4 h-4" /></button>
        </div>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Circle name (e.g. Abuja Founders)"
          required
          className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm"
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What is this community about?"
          rows={3}
          className="w-full rounded-xl border border-zinc-700 bg-transparent p-3 text-sm"
        />
        <input
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          placeholder="Category"
          className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm"
        />
        <button type="submit" className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold">
          Create Circle
        </button>
        {err && <p className="text-[11px] text-rose-400 font-semibold">{err}</p>}
      </form>
    </div>
  );
}

/** Taxonomy interest picker (IAB-style categories replace free-text keywords). */
function InterestChips({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const selected = value ? value.split(",").filter(Boolean) : [];
  return (
    <div className="flex flex-wrap gap-1">
      {INTEREST_TAXONOMY.map((c) => {
        const on = selected.includes(c.id);
        return (
          <button
            key={c.id}
            type="button"
            onClick={() =>
              onChange(on ? selected.filter((x) => x !== c.id).join(",") : [...selected, c.id].slice(0, 8).join(","))
            }
            className={`text-[9px] rounded-full px-2 py-1 border transition ${
              on
                ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                : "border-zinc-700 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

function platformNameForDraft(raw: string): string {
  return platformName(normalizeSocialUrl(raw) || "https://example.com");
}

/** Exported for tests/crop-refusal-dom.mjs, which mounts the REAL sheet in a
 * real DOM to prove the crop editor survives a refused Save. */
export function EditProfileModal({
  dark,
  user,
  onClose,
  onSaved,
  onDeleteAccount,
  onImageApplied,
}: {
  dark: boolean;
  user: User;
  onClose: () => void;
  onSaved: () => void;
  /** Deletion lives in the shell so the confirmation and cleanup are shared with Settings. */
  onDeleteAccount: () => void;
  /** An uploaded avatar/cover is persisted immediately; the shell swaps every
      copy of it on screen (header, profile page) in the same tick. */
  onImageApplied: (field: "avatar_url" | "cover_url", url: string) => void;
}) {
  const [username, setUsername] = useState(user.username);
  const [usernameSuggestions, setUsernameSuggestions] = useState<string[]>([]);
  const [displayName, setDisplayName] = useState(user.display_name);
  const [bio, setBio] = useState(user.bio);
  const [location, setLocation] = useState(user.location);
  const [gender, setGender] = useState(user.gender || "");
  const [birthDate, setBirthDate] = useState(user.birth_date || "");
  const [personalizedAds, setPersonalizedAds] = useState(Number(user.personalized_ads ?? 1) === 1);
  /** Browser-GPS consent: off by default, asked for TWICE (here and by the
   *  browser's own prompt); opting out deletes only the dedicated GPS fields. */
  const [preciseLocation, setPreciseLocation] = useState(Number(user.share_precise_location ?? 0) === 1);
  const [preciseNote, setPreciseNote] = useState("");

  /** Consent is asked for twice: this box, then the browser's own permission
   *  prompt. A denial keeps Cloudflare's IP-derived request metadata; say so
   *  explicitly rather than implying that disabling GPS disables edge data. */
  const togglePreciseLocation = (on: boolean) => {
    setPreciseLocation(on);
    if (!on) {
      setPreciseNote("Any stored browser-GPS coordinates will be deleted when you save. Cloudflare request metadata is separate.");
      return;
    }
    setPreciseNote("");
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setPreciseNote("This device has no browser geolocation — Cloudflare's IP-derived request metadata is still recorded.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void fetch("/api/telemetry", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            precise: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy },
          }),
          keepalive: true,
        }).catch(() => {});
        setPreciseNote("Position shared — it saves with your settings.");
      },
      () => setPreciseNote("Location permission denied — Elsku will keep network-level location only."),
      { timeout: 10000, maximumAge: 300000 }
    );
  };
  const [billingCurrency, setBillingCurrency] = useState(user.billing_currency || "USD");
  const [businessName, setBusinessName] = useState(user.business_name || "");
  const [taxId, setTaxId] = useState(user.tax_id || "");
  const [billingCountry, setBillingCountry] = useState(user.billing_country || "");
  const [adsOnMyContent, setAdsOnMyContent] = useState(Number(user.ads_on_my_content ?? 1) === 1);
  const [adBlockedCats, setAdBlockedCats] = useState(user.ad_blocked_categories || "");
  const [adConsent, setAdConsent] = useState(Number(user.ad_consent_at || 0) > 0);
  const [links, setLinks] = useState<SocialLink[]>(() => {
    const stored = parseSocialLinks(user.social_links);
    if (stored.length) return stored;
    const legacy = normalizeSocialUrl(user.website || "");
    return legacy ? [{ url: legacy, label: "" }] : [];
  });
  const [avatarUrl, setAvatarUrl] = useState(user.avatar_url || "");
  const [coverUrl, setCoverUrl] = useState(user.cover_url || "");
  const [uploadingField, setUploadingField] = useState<null | "avatar" | "cover">(null);
  // A picked photo opens the crop-and-rotate editor first; the upload starts
  // from the editor's Save, never from the file picker directly.
  const [crop, setCrop] = useState<null | { file: File; kind: "avatar" | "cover" }>(null);
  const [statusMsg, setStatusMsgRaw] = useState("");
  const [statusOk, setStatusOk] = useState(false);
  // Every failure path in this sheet writes to statusMsg — and for a while
  // NOTHING read it: an upload refused by the admin's media switches reached
  // the user as pure silence, the exact report this banner answers. The
  // message now renders as an alert under the header, toned: green for
  // "done", red for "refused", so a disabled surface explains itself.
  const setStatusMsg = (msg: string, ok = false) => {
    setStatusMsgRaw(msg);
    setStatusOk(ok);
  };

  // Is THIS tab the build the server is actually serving? A phone can keep an
  // open tab on a morning-old bundle for hours (the JS heap survives; Chrome
  // even restores it from the bfcache with no document load), and then every
  // fixed bug looks unfixed, so a stale tab deserves an honest verdict. It is
  // NOT the explanation for every "your fix did not work" report, though: the
  // crop editor closing on Save was blamed on this once, and the real cause was
  // the sheet unmounting itself from under the editor on a bubbled click
  // (tests/crop-refusal-dom.mjs reproduces it). The background guard
  // reloads such tabs on wake; this line is the VISIBLE verdict for a human:
  // "up to date", or a red "outdated — tap to update" button that does the
  // reload by hand when the automatic one never got the chance.
  const [buildState, setBuildState] = useState<"checking" | "current" | "stale">("checking");
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch(`/api/build?cb=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const d = (await res.json().catch(() => null)) as { id?: string } | null;
        if (!live || !d?.id) return;
        setBuildState(String(d.id) === BUILD_ID ? "current" : "stale");
      } catch {
        // offline: no verdict is better than a wrong one
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  // The crop editor hands back a JPEG already at upload size (512² avatar,
  // 1280×427 cover), so this path needs no second compression pass — what
  // the frame showed is what uploads, byte for byte.
  const uploadProfileBlob = async (blob: Blob, kind: "avatar" | "cover"): Promise<boolean> => {
    setUploadingField(kind);
    setStatusMsg("");
    try {
      const fd = new FormData();
      fd.append("file", blob, kind === "avatar" ? "avatar.jpg" : "cover.jpg");
      fd.append("purpose", kind);
      const res = await fetch("/api/media/upload", { method: "POST", body: fd });
      // The route answers { asset: { url, mimeType, ... } } — every other
      // upload client in the app reads asset.url. This one used to read a
      // top-level `url` that never existed, so even a SUCCESSFUL upload fell
      // into the failure branch: the photo landed on the server, the phone
      // said nothing, and nothing changed on screen. That misread, plus the
      // unrendered statusMsg, is the whole "failed silently" report.
      const d = (await res.json().catch(() => ({}))) as { error?: string; asset?: { url?: string } };
      const url = String(d.asset?.url || "");
      if (!res.ok || !url) {
        setStatusMsg(d.error || "Image upload failed");
        return false;
      } else {
        // The upload IS the change — apply it in real time. Staging the new
        // URL in the form draft and waiting for Save meant a successful
        // upload changed nothing on screen: the header avatar, the profile
        // page and this sheet all kept showing the old photo until a manual
        // save (or a reload). PATCH /api/users/me merges partial bodies
        // (every absent field falls back to its current value), so persisting
        // just this one field is safe; updating `me` swaps every avatar on
        // screen in the same tick.
        const field = kind === "avatar" ? "avatar_url" : "cover_url";
        const patch = await fetch("/api/users/me", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [field]: url }),
        });
        const pd = await patch.json().catch(() => ({}));
        if (!patch.ok) {
          setStatusMsg(pd.error || "Uploaded, but it could not be saved to your profile");
          return false;
        }
        onImageApplied(field, url);
        if (kind === "avatar") setAvatarUrl(url);
        else setCoverUrl(url);
        setStatusMsg(kind === "avatar" ? "Profile photo updated." : "Cover updated.", true);
        return true;
      }
    } catch {
      setStatusMsg("Network error uploading image");
      return false;
    } finally {
      setUploadingField(null);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg("");
    setUsernameSuggestions([]);
    const cleanedLinks: SocialLink[] = [];
    for (const draft of links) {
      if (!draft.url.trim()) continue;
      const url = normalizeSocialUrl(draft.url);
      if (!url) {
        setStatusMsg(`"${draft.url.trim()}" isn't a valid link — try something like example.com/you`);
        return;
      }
      if (!cleanedLinks.some((l) => l.url === url)) {
        cleanedLinks.push({ url, label: draft.label.trim().slice(0, 40) });
      }
    }
    try {
      const res = await fetch("/api/users/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          display_name: displayName,
          bio,
          location,
          website: cleanedLinks[0]?.url ?? "",
          social_links: cleanedLinks,
          gender,
          birth_date: birthDate,
          personalized_ads: personalizedAds,
          share_precise_location: preciseLocation,
          ad_consent: adConsent,
          billing_currency: billingCurrency,
          business_name: businessName,
          tax_id: taxId,
          billing_country: billingCountry,
          ads_on_my_content: adsOnMyContent,
          ad_blocked_categories: adBlockedCats,
          avatar_url: avatarUrl,
          cover_url: coverUrl,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        onSaved();
      } else {
        setStatusMsg(d.error || "Could not save profile");
        if (Array.isArray(d.suggestions)) setUsernameSuggestions(d.suggestions);
      }
    } catch {
      setStatusMsg("Check your connection and try again");
    }
  };

  // A phone gets the same bottom sheet the rest of the app uses — full width,
  // rounded top, the sheet itself scrolling — instead of a small centred
  // desktop card floating in margins: `items-center` plus `overflow-y-auto`
  // on the BACKDROP is the classic clipped-top trap (the first fields sat
  // above the scrollport, unreachable), and a card that scrolls its backdrop
  // never feels like a mobile surface. Desktop keeps the centred card, capped
  // at 90vh with the same internal scroll.
  return (
    <>
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
                e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        className={`w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl border p-5 space-y-3 max-h-full sm:max-h-[90vh] overflow-y-auto ${"bg-white border-zinc-200 dark:bg-[#111b21] dark:border-[#222e35] dark:text-zinc-100"}`}
      >
        <div className="flex justify-between items-center">
          <h3 className="font-bold">Edit Profile & Settings</h3>
          <button type="button" onClick={onClose}><X className="w-4 h-4" /></button>
        </div>
        {statusMsg && (
          <div
            role="alert"
            className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
              statusOk
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                : "border-rose-500/40 bg-rose-500/10 text-rose-400"
            }`}
          >
            {statusMsg}
          </div>
        )}

        {/* Cover Banner & Profile Photo Uploaders */}
        <div className="space-y-2">
          <div className="relative h-24 rounded-xl overflow-hidden bg-gradient-to-r from-[#075e54] via-[#128c7e] to-[#00a884]">
            {coverUrl && <img src={coverUrl} alt="Cover preview" className="w-full h-full object-cover" />}
            <label className="absolute right-2 bottom-2 px-2.5 py-1 rounded-lg bg-black/65 hover:bg-black/80 text-white text-[11px] font-semibold cursor-pointer">
              {uploadingField === "cover" ? "Uploading..." : "Change Cover"}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) setCrop({ file: f, kind: "cover" });
                }}
              />
            </label>
          </div>
          <div className="flex items-center gap-3">
            <img
              src={avatarUrl || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(username || "elsku")}`}
              alt="Avatar preview"
              className="w-12 h-12 rounded-full object-cover bg-zinc-800 border border-emerald-500/40"
            />
            <label className="px-3 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-xs font-bold cursor-pointer">
              {uploadingField === "avatar" ? "Uploading..." : "Change Profile Photo"}
              <input
                type="file"
                accept="image/*"
                data-avatar-picker
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) setCrop({ file: f, kind: "avatar" });
                }}
              />
            </label>
          </div>
        </div>
        <div className="space-y-1">
          <div className="flex items-center rounded-xl border border-zinc-700 px-3 py-2">
            <span className="text-emerald-400 text-sm font-bold mr-1">@</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
              placeholder="username"
              maxLength={20}
              className="w-full bg-transparent text-sm outline-none"
            />
          </div>
          <p className="text-[10px] text-zinc-400 px-1">
            First change is instant; afterwards you can change @username once every 7 days.
          </p>
        </div>
        <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Display name" className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm" />
        <textarea value={bio} onChange={(e) => setBio(e.target.value)} placeholder="Bio" rows={3} className="w-full rounded-xl border border-zinc-700 bg-transparent p-3 text-sm" />
        <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location" className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm" />
        <div className="space-y-2">
          <div className="text-xs font-bold text-emerald-400">Social links</div>
          {links.map((l, i) => (
            <div key={i} className="space-y-1.5">
              <div className="flex items-center gap-2">
                <PlatformIcon
                  name={platformNameForDraft(l.url)}
                  className="w-4 h-4 shrink-0 text-zinc-400"
                />
                <input
                  value={l.url}
                  onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))}
                  placeholder="instagram.com/yourhandle"
                  className="flex-1 min-w-0 rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setLinks(links.filter((_, j) => j !== i))}
                  aria-label="Remove link"
                  className="p-2 text-zinc-400 hover:text-red-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <input
                value={l.label}
                onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                placeholder="Label (optional) — e.g. My shop"
                className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-1.5 text-xs"
              />
            </div>
          ))}
          {links.length < MAX_SOCIAL_LINKS && (
            <button
              type="button"
              onClick={() => setLinks([...links, { url: "", label: "" }])}
              className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300"
            >
              <Plus className="w-3.5 h-3.5" /> Add link
            </button>
          )}
          <p className="text-[10px] text-zinc-400 px-1">
            Up to {MAX_SOCIAL_LINKS} links. They show on your profile and your public page, like Instagram.
          </p>
        </div>
        <div className="space-y-2">
          <div className="text-xs font-bold text-emerald-400">Ad preferences (private)</div>
          <select
            value={gender}
            onChange={(e) => setGender(e.target.value)}
            className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm"
          >
            <option value="">Gender: prefer not to say</option>
            <option value="female">Female</option>
            <option value="male">Male</option>
            <option value="other">Other</option>
          </select>
          <input
            type="date"
            value={birthDate}
            onChange={(e) => setBirthDate(e.target.value)}
            min="1900-01-01"
            max={new Date().toISOString().slice(0, 10)}
            aria-label="Date of birth"
            className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm dark:[color-scheme:dark]"
          />
          <p className="text-[10px] text-zinc-400 px-1">
            Never shown on your profile. Used only to decide which ads and boosted posts you see.
          </p>
          <label className="flex items-start gap-2 text-xs px-1">
            <input
              type="checkbox"
              checked={adConsent}
              onChange={(e) => setAdConsent(e.target.checked)}
              className="mt-0.5 accent-emerald-500"
            />
            <span>
              I consent to Elsku using these preferences to choose ads I see
              {adConsent && user.ad_consent_version ? ` (consent ${user.ad_consent_version})` : ""}.
            </span>
          </label>
          <label className="flex items-start gap-2 text-xs px-1">
            <input
              type="checkbox"
              checked={personalizedAds}
              onChange={(e) => setPersonalizedAds(e.target.checked)}
              className="mt-0.5 accent-emerald-500"
            />
            <span>Personalised ads — without this you only see untargeted campaigns.</span>
          </label>
          <label className="flex items-start gap-2 text-xs px-1">
            <input
              type="checkbox"
              checked={preciseLocation}
              onChange={(e) => void togglePreciseLocation(e.target.checked)}
              className="mt-0.5 accent-emerald-500"
            />
            <span>
              Browser GPS location — off by default. With this on, Elsku stores your GPS position (rounded to about
              11 metres); switching it off deletes those GPS coordinates. Separately, Cloudflare supplies
              approximate IP-derived location and request/network security properties for platform analytics, which
              may include coordinates, TLS and bot-management metadata. This setting controls browser GPS only.
            </span>
          </label>
          {preciseNote && <p className="text-[11px] text-amber-500 px-1">{preciseNote}</p>}
        </div>
        <div className="space-y-2">
          <div className="text-xs font-bold text-emerald-400">Billing & tax (for ad invoices)</div>
          <select
            value={billingCurrency}
            onChange={(e) => setBillingCurrency(e.target.value)}
            className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm"
          >
            {FUND_CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                Invoice in {c.code} — {c.label}
              </option>
            ))}
          </select>
          <input
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            placeholder="Business name (for invoices)"
            className="w-full rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm"
          />
          {/* Stacked on a phone: two flex-1 inputs share a row only down to
              their intrinsic width (min-width:auto), which on a 360px screen
              pushed "Country" clean off the right edge. Side by side from
              sm up, where the row actually has room for both. */}
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              value={taxId}
              onChange={(e) => setTaxId(e.target.value)}
              placeholder="Tax / VAT ID (optional)"
              className="w-full min-w-0 rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm"
            />
            <input
              value={billingCountry}
              onChange={(e) => setBillingCountry(e.target.value)}
              placeholder="Country"
              className="w-full min-w-0 rounded-xl border border-zinc-700 bg-transparent px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="space-y-2">
          <div className="text-xs font-bold text-emerald-400">Monetisation of my content</div>
          <label className="flex items-start gap-2 text-xs px-1">
            <input
              type="checkbox"
              checked={adsOnMyContent}
              onChange={(e) => setAdsOnMyContent(e.target.checked)}
              className="mt-0.5 accent-emerald-500"
            />
            <span>Allow ads on my posts (you earn the creator share of every verified view).</span>
          </label>
          <div>
            <p className="text-[10px] text-zinc-400 px-1 mb-1">Block these categories from monetising your posts:</p>
            <InterestChips value={adBlockedCats} onChange={setAdBlockedCats} />
          </div>
        </div>
        <button type="submit" className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold">
          Save Profile
        </button>

        <div className="pt-3 border-t border-zinc-800 space-y-2">
          <div className="text-xs font-bold text-emerald-400">Security & Data</div>
          <p className="text-[11px] text-zinc-500 leading-relaxed">
            You sign in with Google, so Elsku never stores a password for your account.
            Password and security settings live in your Google Account.
          </p>

          <div className="flex gap-2 pt-2">
            <a
              href="/api/users/me/export"
              className="flex-1 text-center py-2 rounded-xl border border-zinc-700 text-xs font-semibold"
            >
              Export Data
            </a>
            <button
              type="button"
              onClick={onDeleteAccount}
              className="flex-1 py-2 rounded-xl border border-rose-500/40 text-rose-400 text-xs font-semibold"
            >
              Delete Account
            </button>
          </div>

          <div className={`flex gap-3 pt-1 text-[10px] ${"text-zinc-500"}`}>
            <a href="/legal/terms" className="underline underline-offset-2 hover:text-emerald-400">
              Terms of Service
            </a>
            <a href="/legal/privacy" className="underline underline-offset-2 hover:text-emerald-400">
              Privacy Policy
            </a>
          </div>

          {/* Which bundle this tab is actually running, and whether it is the
              one the server serves. A phone can keep an open tab on an old
              deploy for hours; this line settles "which build am I on" in one
              glance, and the red button is the manual fix when the automatic
              stale-tab reload never got its chance. */}
          <div className="pt-1 text-[10px] text-zinc-600 font-mono break-all flex items-center gap-2">
            <span>build {BUILD_ID}</span>
            {buildState === "stale" ? (
              <button
                type="button"
                data-stale-update
                onClick={() => void forceFreshReload()}
                className="text-rose-400 font-bold underline underline-offset-2"
              >
                outdated — tap to update
              </button>
            ) : buildState === "current" ? (
              <span className="text-zinc-700">• up to date</span>
            ) : null}
          </div>
        </div>
      </form>
    </div>
    {crop && (
      <ImageCropModal
        file={crop.file}
        shape={crop.kind === "avatar" ? "circle" : "rect"}
        aspect={crop.kind === "avatar" ? 1 : 1280 / 427}
        outWidth={crop.kind === "avatar" ? 512 : 1280}
        title="Crop and rotate"
        error={statusMsg && !statusOk ? statusMsg : ""}
        onCancel={() => setCrop(null)}
        onSave={async (blob) => {
          // A refused upload (admin switched the surface off, quota,
          // network) keeps the editor open with the crop intact: losing
          // somebody's framing to an error they can retry is its own kind
          // of silence.
          const ok = await uploadProfileBlob(blob, crop.kind);
          if (ok) setCrop(null);
        }}
      />
    )}
    </>
  );
}
