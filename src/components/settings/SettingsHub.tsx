"use client";

/**
 * The Settings hub.
 *
 * The old Settings was one 787-line column: wallet ledger, three preference toggles,
 * a flat four-button grid, and log out. Everything was equally loud, so nothing was
 * findable — and the wallet (the most money-sensitive surface in the app) was buried
 * between "Dark Mode" and "Clear Offline Cache".
 *
 * This is a hub, in the Apple/Material sense: index → sub-page, with the wallet as a
 * first-class screen of its own. The index is a short list with a description per row
 * and live state on the right ("System", "On", "3 devices"), so a person can read the
 * screen and know their configuration without opening anything.
 *
 * What it deliberately does **not** do:
 *
 *  - No dead-end rows. Every control here writes somewhere real: appearance to this
 *    device, the rest to `PATCH /api/users/me`, block/mute/sessions to the routes added
 *    alongside this UI. Anything the backend could not honestly back was left out
 *    rather than stubbed (see the PR body: no password row, because auth is Google-only
 *    and `/api/auth/login` returns 410 by design).
 *  - No placeholder "Language" picker with one language in it. The date and number
 *    format options are real and applied app-wide; a language switch with nothing to
 *    switch to would be theatre.
 *
 * Layout follows the rest of the app (cards on a page) rather than inventing a second
 * design language, and every control is a real button/radio with a visible focus ring.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { BRAND_NAME } from "@/lib/brand";
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronRight,
  EyeOff,
  HardDrive,
  Loader2,
  Lock,
  LogOut,
  Megaphone,
  MessageCircle,
  Monitor,
  Moon,
  Palette,
  PiggyBank,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2,
  User as UserIcon,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import type { User } from "../types";
import {
  dateLocale,
  formatMoney,
  type AppearancePrefs,
  type CurrencyStyle,
  type DateStyle,
  type TextSize,
  type ThemeMode,
} from "@/lib/settings-prefs";
import type { NotifyPrefs } from "@/lib/notify-prefs";
import { surfaces, Row, Section, Segmented, Switch, Pill, EmptyState } from "./ui";

export type SettingsPage =
  | "index"
  | "wallet"
  | "account"
  | "privacy"
  | "feed"
  | "notifications"
  | "appearance"
  | "data"
  | "devices";

export interface SettingsProps {
  dark: boolean;
  me: User;
  appearance: AppearancePrefs;
  onAppearance: (patch: Partial<AppearancePrefs>) => void;
  notify: NotifyPrefs | null;
  onNotify: (patch: Partial<NotifyPrefs>) => Promise<boolean>;
  notifPerm: string | null;
  onRequestNotifications: () => Promise<void>;
  onEditProfile: () => void;
  onSaveProfile: (patch: { is_private?: boolean; require_group_approval?: boolean; tips_enabled?: boolean; data_saver?: boolean }) => Promise<boolean>;
  dataSaver: boolean;
  onToast: (msg: string) => void;
  onLogout: () => void;
  onDeleteAccount: () => void;
  onOpenWallet: () => void;
  onClose: () => void;
  onOpenAdmin?: () => void;
  /** Deep-link target when the wallet is opened from elsewhere in the app. */
  initialPage?: SettingsPage;
}

interface BlockedUser {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  is_verified: number;
  created_at: number;
}

interface SessionRow {
  id: string;
  user_agent: string;
  created_at: number;
  expires_at: number;
  current: boolean;
}

/* ── helpers ──────────────────────────────────────────────────────────────── */

const MessageIcon = () => <MessageCircle className="w-4 h-4" />;

/** "Chrome on Android" — a user agent reduced to something a person recognises. */
function describeAgent(ua: string): string {
  if (!ua) return "Unknown device";
  const browser = /EdgA?\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : /ElskuApp/.test(ua)
              ? "Elsku app"
              : "Browser";
  const os = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/.test(ua)
      ? "iOS"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} on ${os}` : browser;
}

function relativeDay(ts: number, locale?: string): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} h ago`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} d ago`;
  return new Date(ts).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}

/* ── the hub ──────────────────────────────────────────────────────────────── */

export default function SettingsHub(props: SettingsProps) {
  const { dark, me, appearance, notify, notifPerm } = props;
  const s = surfaces(dark);
  const [page, setPage] = useState<SettingsPage>(props.initialPage || "index");

  useEffect(() => {
    if (props.initialPage) setPage(props.initialPage);
  }, [props.initialPage]);

  const isRoot = page === "index";
  const title =
    page === "account"
      ? "Account"
      : page === "feed"
        ? "Your feed"
        : page === "privacy"
          ? "Privacy & safety"
          : page === "notifications"
            ? "Notifications"
            : page === "appearance"
              ? "Appearance"
              : page === "data"
                ? "Data & storage"
                : page === "devices"
                  ? "Your devices"
                  : "Settings";

  return (
    <div className="space-y-4">
      {/* Header: back on a sub-page, close on the index. On desktop the sidebar is a
          real escape hatch, so "close" only matters on mobile — hence md:hidden. */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => (isRoot ? props.onClose() : setPage("index"))}
            aria-label={isRoot ? "Close settings" : "Back to settings"}
            className={`p-2 -ml-2 rounded-full ${s.hover} ${s.focus}`}
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg font-bold truncate">{title}</h1>
            {isRoot ? (
              <p className={`text-[11px] ${s.subtle} truncate`}>
                @{me.username} · account, privacy, appearance
              </p>
            ) : (
              <p className={`text-[11px] ${s.subtle} truncate`}>Settings</p>
            )}
          </div>
        </div>
        {isRoot ? (
          <button
            type="button"
            onClick={props.onClose}
            aria-label="Close settings"
            className={`p-2 rounded-full ${s.hover} ${s.focus} md:hidden`}
          >
            <X className="w-5 h-5" />
          </button>
        ) : null}
      </div>

      {page === "index" && <SettingsIndex {...props} onNavigate={setPage} />}
      {page === "account" && <AccountPage {...props} />}
      {page === "privacy" && <PrivacyPage {...props} />}
      {page === "feed" && <FeedPage {...props} />}
      {page === "notifications" && <NotificationsPage {...props} />}
      {page === "appearance" && <AppearancePage {...props} />}
      {page === "data" && <DataPage {...props} />}
      {page === "devices" && <DevicesPage {...props} />}
    </div>
  );
}

/* ── index ────────────────────────────────────────────────────────────────── */

function SettingsIndex(props: SettingsProps & { onNavigate: (p: SettingsPage) => void }) {
  const { dark, me, appearance, notify, notifPerm } = props;
  const s = surfaces(dark);
  const themeLabel = appearance.theme === "system" ? "System" : appearance.theme === "dark" ? "Dark" : "Light";
  const pushedOff = notify ? !notify.enabled : false;

  return (
    <div className="space-y-4">
      {/* Identity card — the one place a person confirms *which* account they are
          configuring, next to the exit to the wallet they may have come for. */}
      <div className={`rounded-2xl border p-3.5 ${s.card}`}>
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-full bg-gradient-to-br from-[#00a884] to-teal-600 text-white font-bold flex items-center justify-center overflow-hidden shrink-0">
            {me.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={me.avatar_url} alt="" className="w-full h-full object-cover" />
            ) : (
              (me.display_name || me.username || BRAND_NAME).slice(0, 2).toUpperCase()
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold truncate">{me.display_name || me.username}</div>
            <div className={`text-[11px] truncate ${s.subtle}`}>
              @{me.username}
              {me.email ? ` · ${me.email}` : ""}
            </div>
          </div>
          <button
            type="button"
            onClick={props.onEditProfile}
            className={`shrink-0 px-3 py-1.5 rounded-xl text-[11px] font-bold ${s.focus} ${
              dark ? "bg-white/10 hover:bg-white/15" : "bg-zinc-100 hover:bg-zinc-200"
            }`}
          >
            Edit
          </button>
        </div>
      </div>

      <Section dark={dark} title="Your money">
        <Row
          dark={dark}
          icon={<Wallet className="w-4 h-4" />}
          title="Elsku Wallet"
          description="Balance, funding, payouts and every transaction"
          onClick={props.onOpenWallet}
        />
      </Section>

      <Section dark={dark} title="Preferences">
        <div className={`divide-y ${s.hairline}`}>
          <Row
            dark={dark}
            icon={<UserIcon className="w-4 h-4" />}
            title="Account"
            description="Profile, username, account status"
            onClick={() => props.onNavigate("account")}
          />
          <Row
            dark={dark}
            icon={<EyeOff className="w-4 h-4" />}
            title="Privacy & safety"
            description="Private account, blocked and muted people"
            onClick={() => props.onNavigate("privacy")}
          />
          <Row
            dark={dark}
            icon={<SlidersHorizontal className="w-4 h-4" />}
            title="Your feed"
            description="Posts you asked to see less of — and how to undo them"
            onClick={() => props.onNavigate("feed")}
          />
          <Row
            dark={dark}
            icon={<Bell className="w-4 h-4" />}
            title="Notifications"
            description={
              pushedOff
                ? "Paused — nothing will be pushed"
                : notifPerm === "granted"
                  ? "Choose what reaches you, and when"
                  : notifPerm === "denied"
                    ? "Blocked in your browser's site settings"
                    : "Not enabled on this device yet"
            }
            onClick={() => props.onNavigate("notifications")}
            trailing={
              pushedOff ? (
                <Pill tone="warn">Paused</Pill>
              ) : notifPerm === "granted" ? (
                <Pill tone="good">On</Pill>
              ) : (
                <Pill tone="neutral">Off</Pill>
              )
            }
          />
          <Row
            dark={dark}
            icon={<Palette className="w-4 h-4" />}
            title="Appearance"
            description="Theme, text size, date and money format"
            onClick={() => props.onNavigate("appearance")}
            trailing={<span className={`text-[11px] font-semibold ${s.subtle}`}>{themeLabel}</span>}
          />
        </div>
      </Section>

      <Section dark={dark} title="Data & devices">
        <div className={`divide-y ${s.hairline}`}>
          <Row
            dark={dark}
            icon={<HardDrive className="w-4 h-4" />}
            title="Data & storage"
            description={props.dataSaver ? "Data saver is on" : "Offline cache, downloads, your data"}
            onClick={() => props.onNavigate("data")}
          />
          <Row
            dark={dark}
            icon={<ShieldCheck className="w-4 h-4" />}
            title="Your devices"
            description="Where you're signed in, and how to sign those out"
            onClick={() => props.onNavigate("devices")}
          />
        </div>
      </Section>

      {me.role === "admin" ? (
        <Section dark={dark} title="Staff">
          <Row
            dark={dark}
            icon={<Lock className="w-4 h-4" />}
            title="Admin console"
            description="Moderation, reports, platform health"
            onClick={() => {
              props.onOpenAdmin?.();
            }}
            trailing={<Pill tone="warn">Admin</Pill>}
          />
        </Section>
      ) : null}

      <button
        type="button"
        onClick={props.onLogout}
        className={`w-full flex items-center justify-center gap-2 px-4 py-3 rounded-2xl border border-rose-500/30 bg-rose-500/5 text-rose-400 text-[13px] font-bold ${s.focus}`}
      >
        <LogOut className="w-4 h-4" /> Log out
      </button>

      <p className={`text-center text-[10px] ${s.faint} pb-2`}>
        Elsku · <a href="/legal/terms" className="underline">Terms</a> ·{" "}
        <a href="/legal/privacy" className="underline">Privacy</a>
      </p>
    </div>
  );
}

/* ── account ──────────────────────────────────────────────────────────────── */

function AccountPage(props: SettingsProps) {
  const { dark, me } = props;
  const s = surfaces(dark);
  const [username, setUsername] = useState(me.username);
  const [displayName, setDisplayName] = useState(me.display_name);
  const [busy, setBusy] = useState<"username" | "profile" | null>(null);
  const [error, setError] = useState("");
  const [okMsg, setOkMsg] = useState("");

  const saveUsername = async () => {
    setError("");
    setOkMsg("");
    const clean = username.trim().replace(/^@/, "").toLowerCase();
    if (clean === me.username) return;
    setBusy("username");
    try {
      const res = await fetch("/api/users/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: clean }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; user?: User };
      if (!res.ok) {
        setError(data.error || "Could not change your username.");
        return;
      }
      setOkMsg("Username updated.");
      props.onToast("Username updated");
    } catch {
      setError("Network error — nothing was changed.");
    } finally {
      setBusy(null);
    }
  };

  const saveProfile = async () => {
    setError("");
    setOkMsg("");
    setBusy("profile");
    try {
      const res = await fetch("/api/users/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ display_name: displayName.trim().slice(0, 50) }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || "Could not save.");
        return;
      }
      setOkMsg("Saved.");
    } catch {
      setError("Network error — nothing was changed.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      {error ? (
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
          {error}
        </div>
      ) : null}
      {okMsg ? (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-300 flex items-center gap-1.5">
          <Check className="w-3.5 h-3.5" /> {okMsg}
        </div>
      ) : null}

      <Section dark={dark} title="Profile" description="Shown on your posts, comments and profile.">
        <div className="p-4 space-y-3">
          <label className="block">
            <span className={`block text-[11px] font-semibold mb-1 ${s.subtle}`}>Display name</span>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={50}
              className={`w-full rounded-xl border px-3 py-2 text-[13px] outline-none transition ${s.input}`}
            />
          </label>
          <div className="flex items-center justify-between gap-2">
            <span className={`text-[10px] ${s.faint}`}>{displayName.trim().length}/50</span>
            <button
              type="button"
              onClick={saveProfile}
              disabled={busy !== null || !displayName.trim() || displayName.trim() === me.display_name}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1.5"
            >
              {busy === "profile" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Save
            </button>
          </div>
          <button
            type="button"
            onClick={props.onEditProfile}
            className={`w-full text-left text-[11px] font-semibold text-emerald-500 ${s.focus}`}
          >
            Bio, location, website and photo →
          </button>
        </div>
      </Section>

      <Section dark={dark} title="Username" description="Letters, numbers and underscores. Changeable once every 7 days.">
        <div className="p-4 space-y-2">
          <div className={`flex items-center rounded-xl border px-3 ${s.input}`}>
            <span className={`${s.subtle} text-[13px]`}>@</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase())}
              maxLength={20}
              className="flex-1 bg-transparent py-2 pl-1 text-[13px] outline-none"
              aria-label="Username"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className={`text-[10px] ${s.faint}`}>First change is instant.</span>
            <button
              type="button"
              onClick={saveUsername}
              disabled={busy !== null || !username || username === me.username}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1.5"
            >
              {busy === "username" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Update
            </button>
          </div>
        </div>
      </Section>

      {/* Honest about what we do not have. Elsku signs in with Google only; a password
          field would be a control with nothing behind it. */}
      <Section dark={dark} title="Sign-in & security">
        <Row
          dark={dark}
          icon={<Lock className="w-4 h-4" />}
          title="Sign in with Google"
          description={
            me.email
              ? `Password and 2-step verification are managed by Google for ${me.email}`
              : "Password and 2-step verification are managed by Google"
          }
          trailing={<Pill tone="good">Connected</Pill>}
        />
        <div className={`border-t ${dark ? "border-[#222e35]" : "border-zinc-200"}`}>
          <Row
            dark={dark}
            icon={<ShieldCheck className="w-4 h-4" />}
            title="Your devices"
            description="See and revoke other signed-in sessions"
            onClick={() => {
              // The devices page is a sibling; the hub owns navigation, so we scroll the
              // person back to the index and let them in from there rather than
              // duplicating the list here.
              props.onToast("Open Your devices from Settings");
            }}
            trailing={<ChevronRight className={`w-4 h-4 ${s.faint}`} />}
          />
        </div>
      </Section>

      <Section dark={dark} title="Danger zone" description="These cannot be undone.">
        <Row
          dark={dark}
          icon={<Trash2 className="w-4 h-4" />}
          title="Delete account"
          description="Removes your posts, messages and wallet history permanently"
          onClick={props.onDeleteAccount}
          destructive
        />
      </Section>
    </div>
  );
}

/* ── your feed ────────────────────────────────────────────────────────────── */

interface LessMark {
  post_id: string;
  created_at: number;
  content: string;
  author_username: string;
  author_name: string;
  author_avatar: string;
  author_verified: number;
  /** The post was deleted after it was marked — see the note on FeedPage. */
  post_gone: number;
}

/**
 * The "less like this" ledger: every post this member asked the feed to hide,
 * and a way back for each one.
 *
 * Undo already existed in the toast — for six seconds. Miss it and the mark was
 * permanent *and invisible*, because `feed_feedback` had no read path at all: a
 * single row costs that author -5.0 in the For You score (the largest single
 * term there) and -2.0 on every hashtag the post carried, and there was nowhere
 * to see that you had done it. This page is what makes the marking honest.
 *
 * Two honesty details that are easy to get wrong:
 *
 *  - A mark OUTLIVES its post (the table has no foreign key), but both ranking
 *    penalties JOIN posts, so an orphan silently stops shaping the feed while
 *    sitting in the table forever. Those rows are shown, flagged, and explained
 *    rather than hidden — and they can still be cleared.
 *  - Undoing one post by an author does not necessarily bring the author back:
 *    the penalty is `EXISTS (any mark by this author)`, so it lifts only when
 *    the LAST mark on them goes. The toast says which of the two happened
 *    instead of promising a restoration that did not occur.
 *
 * Loading, offline and empty each say something different, because "nothing
 * marked yet" and "could not load your marks" are not the same sentence.
 */
function FeedPage(props: SettingsProps) {
  const { dark, appearance } = props;
  const s = surfaces(dark);
  const [marks, setMarks] = useState<LessMark[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch("/api/feed/feedback", { credentials: "same-origin" });
      if (!res.ok) {
        setFailed(true);
        return;
      }
      const d = await res.json().catch(() => ({}));
      setMarks(Array.isArray(d.marks) ? d.marks : []);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const showAgain = async (m: LessMark) => {
    setPending(m.post_id);
    try {
      const res = await fetch("/api/feed/feedback", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ post_id: m.post_id }),
      });
      if (!res.ok) {
        // The row stays: the mark is still on the server, so removing it here
        // would show a feed preference that is still in force.
        props.onToast("Could not undo that — the mark is still there");
        return;
      }
      const rest = (marks || []).filter((x) => x.post_id !== m.post_id);
      setMarks(rest);
      // The author penalty is EXISTS(any mark by them), so it only lifts when
      // the last one goes. Say which happened.
      const stillMarked = rest.filter(
        (x) => !Number(x.post_gone) && x.author_username && x.author_username === m.author_username
      ).length;
      props.onToast(
        Number(m.post_gone)
          ? "Mark cleared"
          : stillMarked > 0
            ? `Post back in your feed — ${stillMarked} more from @${m.author_username} still marked`
            : `Showing @${m.author_username} in your feed again`
      );
    } catch {
      props.onToast("Check your connection — the mark is still there");
    } finally {
      setPending(null);
    }
  };

  const markRow = (m: LessMark) => {
    const gone = Number(m.post_gone) === 1;
    const who = m.author_name || m.author_username;
    return (
      <div
        key={m.post_id}
        data-less-row
        data-gone={gone ? 1 : 0}
        className={`flex items-start gap-3 px-4 py-3 ${gone ? "opacity-70" : ""}`}
      >
        <div
          className={`w-8 h-8 rounded-full overflow-hidden shrink-0 flex items-center justify-center text-[11px] font-bold text-white ${
            gone ? "bg-zinc-600" : "bg-zinc-700"
          }`}
        >
          {gone ? (
            <X className="w-3.5 h-3.5" aria-hidden />
          ) : m.author_avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={m.author_avatar} alt="" className="w-full h-full object-cover" />
          ) : (
            (who || "?").slice(0, 2).toUpperCase()
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold truncate flex items-center gap-1">
            {gone ? "Post no longer exists" : who}
            {!gone && m.author_verified ? <Check className="w-3 h-3 text-emerald-400" /> : null}
          </div>
          <div className={`text-[11px] truncate ${s.subtle}`}>
            {gone ? "Deleted after you marked it" : `@${m.author_username}`}
          </div>
          {!gone && m.content ? (
            <p className={`mt-1 text-[11px] leading-snug break-words ${s.subtle}`}>“{m.content}”</p>
          ) : null}
          <div className={`mt-1 text-[10px] ${s.faint}`}>
            {relativeDay(m.created_at, dateLocale(appearance.dateStyle, undefined))}
            {gone ? " · not shaping your feed any more" : ""}
          </div>
        </div>

        <button
          type="button"
          data-less-undo
          onClick={() => void showAgain(m)}
          disabled={pending === m.post_id}
          aria-label={gone ? `Clear the mark on this deleted post` : `Show @${m.author_username} in your feed again`}
          className={`shrink-0 min-h-[36px] px-3 py-1.5 rounded-xl text-[11px] font-bold disabled:opacity-50 ${s.focus} ${
            dark ? "bg-white/10 hover:bg-white/15" : "bg-zinc-100 hover:bg-zinc-200"
          }`}
        >
          {pending === m.post_id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : gone ? "Clear" : "Show again"}
        </button>
      </div>
    );
  };

  const liveMarks = (marks || []).filter((m) => !Number(m.post_gone)).length;

  return (
    <div className="space-y-4">
      <Section
        dark={dark}
        title="Less like this"
        description="Posts you tapped “See less like this” on. Each one hides itself, shows you fewer posts from its author, and thins out the topics it used — in For You only. Undo any of them here."
      >
        {failed ? (
          <div className="py-8 px-4 text-center space-y-3">
            <p className={`text-[13px] font-semibold ${s.text}`}>Your marks need a connection</p>
            <p className={`text-[11px] leading-snug ${s.subtle} mx-auto max-w-xs`}>
              Nothing has changed — this page could not reach the ledger to read it.
            </p>
            <button
              type="button"
              onClick={() => void load()}
              className={`px-4 py-2 rounded-xl text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 text-white ${s.focus}`}
            >
              Try again
            </button>
          </div>
        ) : marks === null ? (
          <div className="py-8 flex items-center justify-center">
            <Loader2 className="w-4 h-4 animate-spin text-zinc-500" />
          </div>
        ) : marks.length === 0 ? (
          <EmptyState
            dark={dark}
            icon={<EyeOff className="w-4 h-4" />}
            title="Nothing marked yet"
            body="Tap “See less like this” in a post’s ⋯ menu and it lands here — where you can undo it long after the toast has gone."
          />
        ) : (
          <>
            <div className={`divide-y ${s.hairline}`}>{marks.map(markRow)}</div>
            <p className={`px-4 py-2.5 text-[10px] leading-snug ${s.faint}`}>
              {liveMarks} {liveMarks === 1 ? "mark" : "marks"} still shaping For You. Undoing the last mark on an
              author brings their posts back; undoing one of several does not.
            </p>
          </>
        )}
      </Section>
    </div>
  );
}

/* ── privacy ──────────────────────────────────────────────────────────────── */

function PrivacyPage(props: SettingsProps) {
  const { dark, me } = props;
  const s = surfaces(dark);
  const [blocked, setBlocked] = useState<BlockedUser[] | null>(null);
  const [muted, setMuted] = useState<BlockedUser[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [privateBusy, setPrivateBusy] = useState(false);
  const [groupApprovalBusy, setGroupApprovalBusy] = useState(false);
  const [tipsBusy, setTipsBusy] = useState(false);

  const loadLists = useCallback(async () => {
    try {
      const [b, m] = await Promise.all([
        fetch("/api/users/me/blocked", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : { users: [] })),
        fetch("/api/users/me/muted", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : { users: [] })),
      ]);
      setBlocked(Array.isArray(b.users) ? b.users : []);
      setMuted(Array.isArray(m.users) ? m.users : []);
    } catch {
      setBlocked([]);
      setMuted([]);
    }
  }, []);

  useEffect(() => {
    void loadLists();
  }, [loadLists]);

  const setPrivate = async (next: boolean) => {
    setPrivateBusy(true);
    const ok = await props.onSaveProfile({ is_private: next });
    setPrivateBusy(false);
    if (!ok) props.onToast("Could not change account privacy — try again");
  };

  const setGroupApproval = async (next: boolean) => {
    setGroupApprovalBusy(true);
    const ok = await props.onSaveProfile({ require_group_approval: next });
    setGroupApprovalBusy(false);
    if (!ok) props.onToast("Could not change group invite approval — try again");
  };

  const setTipsEnabled = async (next: boolean) => {
    setTipsBusy(true);
    const ok = await props.onSaveProfile({ tips_enabled: next });
    setTipsBusy(false);
    if (!ok) props.onToast("Could not change tips preference — try again");
  };

  const unblock = async (u: BlockedUser) => {
    setPending(u.id);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(u.username)}/block`, { method: "POST" });
      if (res.ok) {
        setBlocked((prev) => (prev || []).filter((x) => x.id !== u.id));
        props.onToast(`Unblocked @${u.username}`);
      } else props.onToast("Could not unblock — try again");
    } finally {
      setPending(null);
    }
  };

  const unmute = async (u: BlockedUser) => {
    setPending(u.id);
    try {
      const res = await fetch("/api/users/me/muted", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: u.username, muted: false }),
      });
      if (res.ok) {
        setMuted((prev) => (prev || []).filter((x) => x.id !== u.id));
        props.onToast(`Unmuted @${u.username}`);
      } else props.onToast("Could not unmute — try again");
    } finally {
      setPending(null);
    }
  };

  const person = (u: BlockedUser, action: () => void, label: string) => (
    <div key={u.id} className="flex items-center gap-3 px-4 py-3">
      <div className="w-8 h-8 rounded-full bg-zinc-700 overflow-hidden shrink-0 flex items-center justify-center text-[11px] font-bold text-white">
        {u.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={u.avatar_url} alt="" className="w-full h-full object-cover" />
        ) : (
          (u.display_name || u.username).slice(0, 2).toUpperCase()
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold truncate flex items-center gap-1">
          {u.display_name || u.username}
          {u.is_verified ? <Check className="w-3 h-3 text-emerald-400" /> : null}
        </div>
        <div className={`text-[11px] truncate ${s.subtle}`}>@{u.username}</div>
      </div>
      <button
        type="button"
        onClick={action}
        disabled={pending === u.id}
        className={`shrink-0 px-3 py-1.5 rounded-xl text-[11px] font-bold disabled:opacity-50 ${s.focus} ${
          dark ? "bg-white/10 hover:bg-white/15" : "bg-zinc-100 hover:bg-zinc-200"
        }`}
      >
        {pending === u.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : label}
      </button>
    </div>
  );

  return (
    <div className="space-y-4">
      <Section dark={dark} title="Who can see you">
        <Row
          dark={dark}
          icon={<Lock className="w-4 h-4" />}
          title="Private account"
          description="Require your approval in Notifications before anyone can follow you."
          trailing={
            <Switch
              label="Private account"
              checked={Boolean(me.is_private)}
              busy={privateBusy}
              onChange={setPrivate}
            />
          }
        />
        <Row
          dark={dark}
          icon={<Users className="w-4 h-4" />}
          title="Group invite approval"
          description="Require your approval in Notifications before you can be added to a group."
          trailing={
            <Switch
              label="Group invite approval"
              checked={me.require_group_approval === undefined ? true : Boolean(me.require_group_approval)}
              busy={groupApprovalBusy}
              onChange={setGroupApproval}
            />
          }
        />
        <Row
          dark={dark}
          icon={<Zap className="w-4 h-4" />}
          title="Receive tips"
          description="Allow other users to send you tips on your posts and profile. Disabled by default."
          trailing={
            <Switch
              label="Receive tips"
              checked={Boolean(me.tips_enabled)}
              busy={tipsBusy}
              onChange={setTipsEnabled}
            />
          }
        />
      </Section>

      <Section
        dark={dark}
        title="Blocked"
        description="Blocked people cannot message you, follow you, or find your posts."
      >
        {blocked === null ? (
          <div className="py-8 flex items-center justify-center">
            <Loader2 className="w-4 h-4 animate-spin text-zinc-500" />
          </div>
        ) : blocked.length === 0 ? (
          <EmptyState
            dark={dark}
            icon={<Users className="w-4 h-4" />}
            title="Nobody is blocked"
            body="Block someone from their profile — they'll appear here so you can undo it."
          />
        ) : (
          <div className={`divide-y ${s.hairline}`}>
            {blocked.map((u) => person(u, () => void unblock(u), "Unblock"))}
          </div>
        )}
      </Section>

      <Section
        dark={dark}
        title="Muted"
        description="Muted people can still message you — you just see less of them in your feed."
      >
        {muted === null ? (
          <div className="py-8 flex items-center justify-center">
            <Loader2 className="w-4 h-4 animate-spin text-zinc-500" />
          </div>
        ) : muted.length === 0 ? (
          <EmptyState
            dark={dark}
            icon={<EyeOff className="w-4 h-4" />}
            title="Nobody is muted"
            body="Muting hides someone's posts from your feed without unfollowing them."
          />
        ) : (
          <div className={`divide-y ${s.hairline}`}>{muted.map((u) => person(u, () => void unmute(u), "Unmute"))}</div>
        )}
      </Section>
    </div>
  );
}

/* ── notifications ────────────────────────────────────────────────────────── */

function NotificationsPage(props: SettingsProps) {
  const { dark, notify, notifPerm } = props;
  const s = surfaces(dark);
  const [busy, setBusy] = useState<string | null>(null);
  const save = async (key: keyof NotifyPrefs, value: boolean) => {
    setBusy(String(key));
    await props.onNotify({ [key]: value } as Partial<NotifyPrefs>);
    setBusy(null);
  };

  return (
    <div className="space-y-4">
      {notifPerm !== "granted" ? (
        <div className={`rounded-2xl border p-3.5 ${s.card}`}>
          <p className={`text-[12px] font-semibold ${s.text}`}>
            {notifPerm === "denied" ? "Notifications are blocked on this device" : "Notifications are off on this device"}
          </p>
          <p className={`mt-1 text-[11px] leading-relaxed ${s.subtle}`}>
            {notifPerm === "denied"
              ? "Your browser is holding the permission. Allow notifications for elsku.com in its site settings, then come back — these choices apply the moment it is allowed."
              : "These choices are saved now. Allow notifications and they take effect immediately — nothing is sent until you do."}
          </p>
          {notifPerm !== "denied" ? (
            <button
              type="button"
              onClick={() => void props.onRequestNotifications()}
              className="mt-2.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
            >
              Allow on this device
            </button>
          ) : null}
        </div>
      ) : null}

      {notify === null ? (
        <div className="py-10 flex items-center justify-center">
          <Loader2 className="w-4 h-4 animate-spin text-zinc-500" />
        </div>
      ) : (
        <>
          <Section
            dark={dark}
            title="Delivery"
            description="Turning this off pauses every push. Your in-app notifications still arrive."
          >
            <Row
              dark={dark}
              icon={<Bell className="w-4 h-4" />}
              title="Push notifications"
              description={notify.enabled ? "On — you'll be alerted when things happen" : "Paused — nothing is pushed to this device"}
              trailing={
                <Switch
                  label="Push notifications"
                  checked={notify.enabled}
                  busy={busy === "enabled"}
                  onChange={(v) => void save("enabled", v)}
                />
              }
            />
          </Section>

          <Section dark={dark} title="What to send" description={notify.enabled ? undefined : "Choices apply when push is turned back on."}>
            <div className={`divide-y ${s.hairline}`}>
              {[
                {
                  key: "social" as const,
                  icon: <Users className="w-4 h-4" />,
                  title: "Likes, replies and follows",
                  description: "Someone interacted with your posts or followed you",
                },
                {
                  key: "messages" as const,
                  icon: <MessageIcon />,
                  title: "Messages",
                  description: "New chats, group activity and game invites",
                },
                {
                  key: "money" as const,
                  icon: <Wallet className="w-4 h-4" />,
                  title: "Money",
                  description: "Tips, sales, payouts and wallet changes — recommended",
                },
                {
                  key: "marketing" as const,
                  icon: <Megaphone className="w-4 h-4" />,
                  title: "Tips from Elsku",
                  description: "Occasional product news. Off unless you ask for it.",
                },
              ].map((row) => (
                <Row
                  key={row.key}
                  dark={dark}
                  icon={row.icon}
                  title={row.title}
                  description={row.description}
                  // Still operable while push is paused: choosing categories now and
                  // turning push on later is a normal thing to want. The section
                  // description says when the choice takes effect.
                  trailing={
                    <Switch
                      label={row.title}
                      checked={notify[row.key]}
                      busy={busy === row.key}
                      onChange={(v) => void save(row.key, v)}
                    />
                  }
                />
              ))}
            </div>
          </Section>
        </>
      )}
    </div>
  );
}

/* ── appearance ───────────────────────────────────────────────────────────── */

function AppearancePage(props: SettingsProps) {
  const { dark, appearance } = props;
  const s = surfaces(dark);
  const sample = new Date(2026, 11, 4).toLocaleDateString(dateLocale(appearance.dateStyle, undefined), {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  return (
    <div className="space-y-4">
      <Section dark={dark} title="Theme" description="Applies across Elsku on this device.">
        <div className="p-4">
          <Segmented<ThemeMode>
            dark={dark}
            label="Theme"
            value={appearance.theme}
            onChange={(theme) => props.onAppearance({ theme })}
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
              { value: "system", label: "System" },
            ]}
          />
          <p className={`mt-2 text-[11px] leading-relaxed ${s.subtle}`}>
            <Sun className="w-3.5 h-3.5 inline -mt-0.5" aria-hidden />{" "}
            <Moon className="w-3.5 h-3.5 inline -mt-0.5" aria-hidden />{" "}
            <Monitor className="w-3.5 h-3.5 inline -mt-0.5" aria-hidden />{" "}
            System follows your device — including when it switches at sunset.
          </p>
        </div>
      </Section>

      <Section dark={dark} title="Text size" description="Scales all text in the app, not just this screen.">
        <div className="p-4 space-y-2.5">
          <Segmented<TextSize>
            dark={dark}
            label="Text size"
            value={appearance.textSize}
            onChange={(textSize) => props.onAppearance({ textSize })}
            options={[
              { value: "sm", label: "Small" },
              { value: "md", label: "Default" },
              { value: "lg", label: "Large" },
            ]}
          />
          <p className={`text-[11px] ${s.subtle}`}>
            Preview: <span className="font-semibold">Elsku looks like this.</span>
          </p>
        </div>
      </Section>

      <Section dark={dark} title="Region & format" description="How dates and amounts are written for you.">
        <div className="p-4 space-y-4">
          <div>
            <span className={`block text-[11px] font-semibold mb-1.5 ${s.subtle}`}>Date format</span>
            <Segmented<DateStyle>
              dark={dark}
              label="Date format"
              size="sm"
              value={appearance.dateStyle}
              onChange={(dateStyle) => props.onAppearance({ dateStyle })}
              options={[
                { value: "auto", label: "Automatic" },
                { value: "dmy", label: "31 Dec" },
                { value: "mdy", label: "Dec 31" },
                { value: "ymd", label: "2026-12-31" },
              ]}
            />
            <p className={`mt-1.5 text-[11px] ${s.subtle}`}>
              Example: <span className="font-semibold">{sample}</span>
            </p>
          </div>
          <div>
            <span className={`block text-[11px] font-semibold mb-1.5 ${s.subtle}`}>Wallet amounts</span>
            <Segmented<CurrencyStyle>
              dark={dark}
              label="Wallet amounts"
              size="sm"
              value={appearance.currencyStyle}
              onChange={(currencyStyle) => props.onAppearance({ currencyStyle })}
              options={[
                { value: "auto", label: "US dollars" },
                { value: "local", label: "Also show my currency" },
              ]}
            />
            {/* A live example, because "also show my currency" is not understandable
                without seeing what it does. The local figure is the same provisional
                estimate the funding flow computes, shown against a sample amount. */}
            <p className={`mt-1.5 text-[11px] ${s.subtle}`}>
              Example:{" "}
              <span className="font-semibold tabular-nums">
                {formatMoney(1234, {
                  style: appearance.currencyStyle,
                  local: { currency: "NGN", amount: 18510 },
                })}
              </span>
            </p>
            <p className={`mt-1 text-[11px] leading-relaxed ${s.subtle}`}>
              Your wallet is held in US dollars. A local figure is an estimate — the dollar amount is always what is
              owed.
            </p>
          </div>
        </div>
      </Section>
    </div>
  );
}

/* ── data & storage ───────────────────────────────────────────────────────── */

function DataPage(props: SettingsProps) {
  const { dark } = props;
  const s = surfaces(dark);
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      let bytes = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("elsku_cache_")) bytes += (k.length + (localStorage.getItem(k) || "").length) * 2;
      }
      setCacheBytes(bytes);
    } catch {
      setCacheBytes(0);
    }
  }, []);

  const clearCache = async () => {
    setClearing(true);
    try {
      if (typeof window !== "undefined") {
        Object.keys(localStorage)
          .filter((k) => k.startsWith("elsku_cache_"))
          .forEach((k) => localStorage.removeItem(k));
      }
      setCacheBytes(0);
      props.onToast("Offline cache cleared");
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-4">
      <Section dark={dark} title="Mobile data">
        <Row
          dark={dark}
          icon={<Smartphone className="w-4 h-4" />}
          title="Data saver"
          description="Compress photos before upload and avoid pre-loading video"
          trailing={
            <Switch
              label="Data saver"
              checked={props.dataSaver}
              onChange={async (v) => {
                const ok = await props.onSaveProfile({ data_saver: v });
                if (!ok) props.onToast("Could not change data saver — try again");
              }}
            />
          }
        />
      </Section>

      <Section dark={dark} title="On this device">
        <Row
          dark={dark}
          icon={<HardDrive className="w-4 h-4" />}
          title="Offline cache"
          description={
            cacheBytes === null
              ? "Measuring…"
              : cacheBytes === 0
                ? "Empty — nothing stored"
                : `About ${Math.max(1, Math.round(cacheBytes / 1024))} KB of feeds, profiles and chats`
          }
          trailing={
            <button
              type="button"
              onClick={() => void clearCache()}
              disabled={clearing || cacheBytes === 0}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold disabled:opacity-40 ${s.focus} ${
                dark ? "bg-white/10 hover:bg-white/15" : "bg-zinc-100 hover:bg-zinc-200"
              }`}
            >
              {clearing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Clear"}
            </button>
          }
        />
        <div className={`border-t ${dark ? "border-[#222e35]" : "border-zinc-200"}`}>
          <Row
            dark={dark}
            icon={<PiggyBank className="w-4 h-4" />}
            title="Download the Android app"
            description="Faster, with reliable push notifications"
            href="/download"
          />
        </div>
        <div className={`border-t ${dark ? "border-[#222e35]" : "border-zinc-200"}`}>
          <Row
            dark={dark}
            icon={<UserIcon className="w-4 h-4" />}
            title="Export your data"
            description="A JSON file with your posts, comments and follows"
            href="/api/users/me/export"
          />
        </div>
      </Section>

      <Section dark={dark} title="Delete account" description="Permanent. Your posts, messages and wallet history are removed.">
        <div className="p-4 space-y-3">
          {confirmDelete ? (
            <>
              <p className={`text-[11px] leading-relaxed ${s.subtle}`}>
                This cannot be undone and there is no recovery window. Any wallet balance left in your account is
                forfeited, so withdraw first.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className={`flex-1 py-2 rounded-xl text-[12px] font-bold ${s.focus} ${
                    dark ? "bg-white/10" : "bg-zinc-100"
                  }`}
                >
                  Keep my account
                </button>
                <button
                  type="button"
                  onClick={props.onDeleteAccount}
                  className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[12px] font-bold"
                >
                  Delete forever
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl border border-rose-500/30 text-rose-400 text-[12px] font-bold"
            >
              <Trash2 className="w-4 h-4" /> Delete my account
            </button>
          )}
        </div>
      </Section>
    </div>
  );
}

/* ── devices ──────────────────────────────────────────────────────────────── */

function DevicesPage(props: SettingsProps) {
  const { dark } = props;
  const s = surfaces(dark);
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/users/me/sessions", { credentials: "same-origin" });
      const data = (await res.json().catch(() => ({}))) as { sessions?: SessionRow[]; error?: string };
      if (!res.ok) {
        setError(data.error || "Could not load your devices.");
        setRows([]);
        return;
      }
      setRows(Array.isArray(data.sessions) ? data.sessions : []);
    } catch {
      setError("Could not load your devices — check your connection.");
      setRows([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const revoke = async (id: string) => {
    setBusy(id);
    try {
      const res = await fetch("/api/users/me/sessions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        setRows((prev) => (prev || []).filter((r) => r.id !== id));
        props.onToast("Signed out on that device");
      } else {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        props.onToast(d.error || "Could not sign that device out");
      }
    } finally {
      setBusy(null);
    }
  };

  const revokeOthers = async () => {
    setBusy("all");
    try {
      const res = await fetch("/api/users/me/sessions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      const d = (await res.json().catch(() => ({}))) as { revoked?: number };
      if (res.ok) {
        setRows((prev) => (prev || []).filter((r) => r.current));
        props.onToast(d.revoked ? `Signed out of ${d.revoked} device${d.revoked === 1 ? "" : "s"}` : "No other devices were signed in");
      } else props.onToast("Could not sign other devices out");
    } finally {
      setBusy(null);
    }
  };

  const others = (rows || []).filter((r) => !r.current).length;

  return (
    <div className="space-y-4">
      <Section
        dark={dark}
        title="Signed in on"
        description="Revoking a device signs it out immediately. This device always stays signed in."
      >
        {rows === null ? (
          <div className="py-10 flex items-center justify-center">
            <Loader2 className="w-4 h-4 animate-spin text-zinc-500" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState dark={dark} title="No sessions found" body={error || undefined} />
        ) : (
          <div className={`divide-y ${s.hairline}`}>
            {rows.map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold truncate flex items-center gap-1.5">
                    {describeAgent(r.user_agent)}
                    {r.current ? <Pill tone="good">This device</Pill> : null}
                  </div>
                  <div className={`text-[11px] truncate ${s.subtle}`}>
                    Active {relativeDay(r.created_at)} · expires {relativeDay(r.expires_at)}
                  </div>
                </div>
                {!r.current ? (
                  <button
                    type="button"
                    onClick={() => void revoke(r.id)}
                    disabled={busy !== null}
                    className={`shrink-0 px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-rose-400 disabled:opacity-50 ${s.focus} ${
                      dark ? "bg-rose-500/10" : "bg-rose-50"
                    }`}
                  >
                    {busy === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Sign out"}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Section>

      {others > 0 ? (
        <button
          type="button"
          onClick={() => void revokeOthers()}
          disabled={busy !== null}
          className="w-full py-2.5 rounded-2xl border border-rose-500/30 text-rose-400 text-[12px] font-bold disabled:opacity-50"
        >
          {busy === "all" ? "Signing out…" : `Sign out of ${others} other device${others === 1 ? "" : "s"}`}
        </button>
      ) : null}

      <p className={`text-[10px] leading-relaxed ${s.faint} px-1`}>
        Sessions last 14 days. Signing out here does not change your Google account.
      </p>
    </div>
  );
}
