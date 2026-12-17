// The toast, and the half of the safety story that reversibility owns.
//
// A confirmation dialogue stops a mistake BEFORE it happens; this stops it
// AFTER. They are not interchangeable, and picking the wrong one is the whole
// design decision: if the app can put things back, asking first is friction
// dressed as safety — so it acts immediately and offers Undo. "See less like
// this" and "block" belong here. Deleting a post, an account or a group does
// not, and lives in ConfirmSheet instead.
//
// Two things had to change for that to be true rather than a slogan:
//
//   1. A toast could only carry a string, so there was nowhere to put Undo.
//      `showToast(msg, { action: { label, onClick } })` now can, and an
//      undoable toast stays up longer (ACTION_MS) — a 3.2s window is not
//      reachable by a thumb that has just read the sentence.
//   2. The old dismissal compared MESSAGE TEXT (`t === msg`), so showing the
//      same message twice in a row let the first timer clear the second toast.
//      Every toast now carries a monotonically increasing id and only its own
//      timer can dismiss it. That bug was invisible until Undo made the toast
//      something a member needs to still be there.
//
// The provider lives at the app root; `useToast()` is the same one-argument call
// every component already made, so nothing that only reports a message changes.
//
// Contract pinned by tests/confirm-safety.mjs.

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type ToastAction = {
  label: string;
  onClick: () => void;
};

export type ToastOptions = {
  /** Reversibility: the way back, shown as a button inside the toast. */
  action?: ToastAction;
  /** How long this one stays up. Defaults to ACTION_MS with an action, else DEFAULT_MS. */
  durationMs?: number;
};

/**
 * The signature every component already receives as a prop. Widened, not
 * changed: `showToast("Post deleted")` still compiles everywhere it did.
 */
export type ShowToast = (msg: string, opts?: ToastOptions) => void;

/** A plain report. Long enough to read, short enough not to loiter. */
export const DEFAULT_MS = 3200;
/**
 * An undoable report. The member has to read the sentence, find the button and
 * reach it with a thumb — under five seconds that is a taunt, not an undo.
 */
export const ACTION_MS = 6000;

type ToastState = {
  id: number;
  msg: string;
  action?: ToastAction;
};

const ToastContext = createContext<ShowToast | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastRef = useRef<ToastState | null>(null);
  toastRef.current = toast;

  const clearTimer = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  // A toast dismissed by navigation must not fire its timer against a toast
  // that has already been replaced.
  useEffect(() => clearTimer, []);

  const showToast = useCallback<ShowToast>((msg, opts) => {
    const id = ++seq.current;
    clearTimer();
    setToast({ id, msg, action: opts?.action });
    const ms = opts?.durationMs ?? (opts?.action ? ACTION_MS : DEFAULT_MS);
    timer.current = setTimeout(() => {
      setToast((t) => (t && t.id === id ? null : t));
    }, ms);
  }, []);

  const dismiss = useCallback(() => {
    clearTimer();
    setToast(null);
  }, []);

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      {toast && typeof document !== "undefined"
        ? createPortal(
            // z-[95]: above the action sheet (80) and the confirm sheet (90).
            // An Undo that sits BEHIND a scrim is not an undo.
            <div
              role="status"
              aria-live="polite"
              data-toast
              className={`fixed bottom-20 md:bottom-6 right-4 z-[95] max-w-[calc(100vw-2rem)]
                flex items-center gap-2.5 px-4 py-2.5 rounded-xl
                bg-emerald-600 text-white text-xs font-semibold shadow-lg animate-toast-in`}
            >
              <span className="min-w-0">{toast.msg}</span>
              {toast.action ? (
                <button
                  type="button"
                  data-toast-action
                  onClick={() => {
                    const act = toastRef.current?.action;
                    // Clear first: Undo must not be tappable twice, and the
                    // toast's job is over the moment the member acts on it.
                    dismiss();
                    act?.onClick();
                  }}
                  className={`shrink-0 min-h-[36px] px-3 rounded-lg text-[11px] font-bold
                    bg-white/20 hover:bg-white/30 active:bg-white/40 text-white
                    uppercase tracking-wide transition-colors`}
                >
                  {toast.action.label}
                </button>
              ) : null}
            </div>,
            document.body
          )
        : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ShowToast {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    // Fail closed but loudly: a component outside the provider still gets a
    // working one-argument function, so nothing crashes — it just cannot undo.
    return (msg: string) => {
      console.error(`[ToastLayer] useToast() outside <ToastProvider> — "${msg}" was not shown.`);
    };
  }
  return ctx;
}

export default ToastProvider;
