"use client";

import { useState } from "react";
import { Bell, X } from "lucide-react";
import { shouldShowNotificationPrompt } from "@/lib/notificationPrompt";

/**
 * The dismissible "turn on notifications?" card.
 *
 * Extracted from ElskuApp.tsx, whose inline version was a mandatory full-screen
 * wall that flashed on every refresh: it rendered while the permission was still
 * unread, then unmounted a frame later once the real value arrived. The decision
 * now lives in `shouldShowNotificationPrompt()`, which treats an unread
 * permission as "say nothing" instead of "not granted".
 *
 * The card itself is a preference, not a gate — Elsku works without notifications
 * (in-app badges and 5s polling), so it floats above the tab bar and can always
 * be dismissed or deferred.
 */
export interface NotificationsPromptProps {
  /** Is anyone signed in? */
  hasUser: boolean;
  /** Has the first /api/auth/me round-trip settled? */
  meResolved: boolean;
  /** Real browser permission, or null when it has not been read yet. */
  permission: "default" | "denied" | "granted" | "unsupported" | null;
  /** This account already chose "later". */
  dismissed: boolean;
  dark: boolean;
  onDismiss: () => void;
  /** Wired by the app to the browser permission API and the welcome push. */
  onRequestPermission: () => Promise<"default" | "denied" | "granted" | "unsupported">;
  /** Re-read Notification.permission without prompting (for "Check again"). */
  onRecheck: () => "default" | "denied" | "granted" | "unsupported";
}

export default function NotificationsPrompt({
  hasUser,
  meResolved,
  permission,
  dismissed,
  dark,
  onDismiss,
  onRequestPermission,
  onRecheck,
}: NotificationsPromptProps) {
  const [hint, setHint] = useState("");

  const visible = shouldShowNotificationPrompt({ hasUser, meResolved, permission, dismissed });
  if (!visible) return null;

  const handleEnable = async () => {
    try {
      const perm = await onRequestPermission();
      if (perm === "granted") {
        setHint("");
      } else if (perm === "denied") {
        setHint(
          "The browser blocked the prompt. Tap the lock/tune icon next to the address bar → Site settings → Notifications → Allow, then tap Check again."
        );
      } else {
        setHint("Permission not granted yet. Tap Enable to try again.");
      }
    } catch {
      setHint("Couldn't open the prompt on this browser. Allow Elsku in Site settings, then tap Check again.");
    }
  };

  const handleRecheck = () => {
    const perm = onRecheck();
    setHint(
      perm === "granted" ? "" : "Still blocked. Allow Elsku in your browser's Site settings, then tap Check again."
    );
  };

  return (
    <div className="fixed inset-x-0 bottom-16 md:bottom-6 z-[100] px-3 flex justify-center pointer-events-none">
      <div
        role="dialog"
        aria-label="Turn on notifications"
        className={`pointer-events-auto w-full max-w-sm rounded-2xl border p-3.5 shadow-[0_18px_50px_-12px_rgba(0,0,0,0.7)] ${
          "bg-white border-zinc-200 text-zinc-900 dark:bg-[#111b21] dark:border-[#222e35] dark:text-zinc-100"
        }`}
      >
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 shrink-0 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
            <Bell className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold">Turn on notifications?</div>
            <p className={`mt-0.5 text-[11px] leading-relaxed ${"text-zinc-600 dark:text-zinc-400"}`}>
              {permission === "denied"
                ? "They are blocked for Elsku. Allow them in your browser or phone Site settings, then tap Check again."
                : "Get an alert when someone likes, comments or messages you. Everything still works without them."}
            </p>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss"
            className={`p-1 -mt-0.5 -mr-0.5 rounded-full shrink-0 ${
              "hover:bg-zinc-100 text-zinc-400 dark:hover:bg-white/10 dark:text-zinc-500"
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {hint && (
          <p className="mt-2 text-[10px] leading-relaxed text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
            {hint}
          </p>
        )}

        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleEnable()}
            className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
          >
            Enable
          </button>
          <button
            type="button"
            onClick={handleRecheck}
            className={`flex-1 py-2 rounded-xl border text-[11px] font-semibold transition ${
              "border-zinc-300 text-zinc-600 hover:bg-zinc-100 dark:border-[#222e35] dark:text-zinc-300 dark:hover:bg-white/5"
            }`}
          >
            Check again
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className={`px-2 py-2 text-[11px] font-semibold underline underline-offset-2 shrink-0 ${
              "text-zinc-500 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-300"
            }`}
          >
            Later
          </button>
        </div>
      </div>
    </div>
  );
}
