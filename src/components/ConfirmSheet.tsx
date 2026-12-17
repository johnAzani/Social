// The app's own answer to "are you sure?".
//
// Six places asked that question with `window.confirm`, and two more collected
// a reason with `window.prompt`. The browser's grey box is the wrong instrument
// on a phone: it blocks the main thread, cannot be styled, ignores dark mode,
// and iOS Safari offers a "Prevent this page from creating additional dialogs"
// checkbox — tick it once and every confirmation in the app answers FALSE
// forever, silently. A guard the browser can switch off is not a guard.
//
// Worse, the actions that most needed a pause had nothing at all: deleting a
// post, blocking a person, pulling a product, cancelling a poll or a quiz all
// fired on the first tap, and "See less like this" wrote a permanent row into
// the ranking ledger with no way back.
//
// So there are two mechanisms here, and they are deliberately not the same one:
//
//   REVERSIBLE   Act immediately, then offer Undo in the toast. If the app can
//                put things back, a dialogue is friction rather than safety.
//                (ToastLayer owns that half.)
//   IRREVERSIBLE Ask first, in the sheet idiom the rest of the app already
//                speaks (ActionSheet, r183): bottom sheet on a handset, centred
//                card from `sm` up, scrim behind, three ways out.
//
// The shape of the ask is what makes it a guard rather than a speed bump:
//   * the question and its consequence are both on screen — "Delete this post?"
//     AND "This cannot be undone", never a bare "Are you sure?";
//   * focus starts on the SAFE answer, so a thumb that was mid-scroll cannot
//     confirm a deletion just by landing;
//   * the destructive button is dressed as destructive (rose, not primary blue);
//   * the point of no return can demand typed intent (`requireText`) or a
//     written reason (`field`), and the button stays disabled until it is given.
//
// The API is a promise so adoption is a near drop-in for the native call it
// replaces — `if (!window.confirm(x)) return;` becomes
// `if (!(await confirm({ title: x }))) return;`:
//
//   const confirm = useConfirm();       // Promise<boolean>
//   const promptText = usePrompt();     // Promise<string | null>
//
// Both come from one <ConfirmProvider> mounted at the app root. Outside a
// provider they FAIL CLOSED — resolve false and say so on the console — because
// a guard that silently lets the action through is worse than one that does
// nothing.
//
// Contract pinned by tests/confirm-safety.mjs.

import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type ConfirmTone = "danger" | "warn" | "accent";

export type ConfirmOptions = {
  /** The question itself — "Delete this post?", not "Are you sure?". */
  title: string;
  /** The consequence. What is lost, who sees it, whether it comes back. */
  body?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  icon?: React.ReactNode;
  /**
   * Demand typed intent: the exact word, case-sensitive, or the confirm button
   * stays disabled. For the point of no return (deleting an account).
   */
  requireText?: string;
  /** Collect a written reason instead of a yes/no (reporting, ad rejection). */
  field?: {
    label?: string;
    placeholder?: string;
    initial?: string;
    minLength?: number;
  };
  /** Rendered as a bare data attribute so a suite can pin one specific ask. */
  testMarker?: string;
};

type Settled = { ok: boolean; text: string | null };
type Pending = { opts: ConfirmOptions; settle: (ok: boolean, text: string | null) => void };

const ConfirmContext = createContext<((opts: ConfirmOptions) => Promise<Settled>) | null>(null);

const CONFIRM_CLASS: Record<ConfirmTone, string> = {
  danger: "bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white border-transparent",
  warn: "bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-zinc-950 border-transparent",
  accent: "bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white border-transparent",
};

const ICON_TINT: Record<ConfirmTone, string> = {
  danger: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  warn: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  accent: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
};

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  pendingRef.current = pending;

  // Walking away mid-question — a route change, an unmounted sheet — must
  // settle the promise. A caller left awaiting a dialogue that no longer exists
  // would hang forever mid-delete.
  useEffect(
    () => () => {
      pendingRef.current?.settle(false, null);
    },
    []
  );

  const ask = useCallback((opts: ConfirmOptions): Promise<Settled> => {
    return new Promise<Settled>((resolve) => {
      let settled = false;
      const settle = (ok: boolean, text: string | null) => {
        if (settled) return;
        settled = true;
        setPending(null);
        resolve({ ok, text });
      };
      // A second question replaces the first, but the first must still settle —
      // otherwise the earlier caller awaits forever.
      setPending((prev) => {
        if (prev) prev.settle(false, null);
        return { opts, settle };
      });
    });
  }, []);

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      <ConfirmSheet
        open={Boolean(pending)}
        opts={pending?.opts}
        onSettle={(ok, text) => pending?.settle(ok, text)}
      />
    </ConfirmContext.Provider>
  );
}

/** Ask a yes/no question. Resolves false for every way out. */
export function useConfirm() {
  const ask = useContext(ConfirmContext);
  return useCallback(
    async (opts: ConfirmOptions): Promise<boolean> => {
      if (!ask) {
        // Fail closed: never let a destructive action through unasked.
        console.error("[ConfirmSheet] useConfirm() was used outside <ConfirmProvider> — refusing the action.");
        return false;
      }
      return (await ask(opts)).ok;
    },
    [ask]
  );
}

/** Collect a written reason in the same sheet. Resolves null on any way out. */
export function usePrompt() {
  const ask = useContext(ConfirmContext);
  return useCallback(
    async (opts: ConfirmOptions): Promise<string | null> => {
      if (!ask) {
        console.error("[ConfirmSheet] usePrompt() was used outside <ConfirmProvider> — refusing the action.");
        return null;
      }
      const r = await ask(opts);
      return r.ok ? r.text ?? "" : null;
    },
    [ask]
  );
}

export function ConfirmSheet({
  open,
  opts,
  onSettle,
}: {
  open: boolean;
  opts?: ConfirmOptions;
  onSettle: (ok: boolean, text: string | null) => void;
}) {
  const [text, setText] = useState("");
  const cancelRef = useRef<HTMLButtonElement>(null);
  const settleRef = useRef(onSettle);
  settleRef.current = onSettle;
  const titleId = useId();
  const bodyId = useId();
  const inputId = useId();

  const tone = opts?.tone || "danger";
  const requireText = opts?.requireText;
  const field = opts?.field;
  const asksForText = Boolean(requireText || field);

  // Reset the field for each new question, then focus the SAFE answer. Hooks run
  // before the early return so opening and closing never changes their order.
  useEffect(() => {
    if (!open) return;
    setText(field?.initial ?? "");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") settleRef.current(false, null);
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // A thumb that was mid-scroll lands wherever focus is. Land it on Cancel.
    cancelRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, opts?.title]);

  if (!open || !opts) return null;
  if (typeof document === "undefined") return null;

  const exact = Boolean(requireText) && text === requireText;
  const longEnough = Boolean(field) && text.trim().length >= (field?.minLength ?? 1);
  const canConfirm = asksForText ? exact || longEnough : true;

  const confirm = () => {
    if (!canConfirm) return;
    settleRef.current(true, asksForText ? text.trim() : null);
  };

  return createPortal(
    // Containment is part of the app's overlay contract (tests/overlay-composition.mjs,
    // invariant A): a tap inside a full-screen root must never reach whatever is
    // behind it — here, the action sheet that raised the question.
    <div className="fixed inset-0 z-[90]" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        data-confirm-scrim
        aria-label="Close"
        onClick={() => settleRef.current(false, null)}
        className="absolute inset-0 bg-black/60 animate-scrim-in cursor-default"
      />
      <div className="absolute inset-0 flex items-end sm:items-center justify-center sm:p-4 pointer-events-none">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={bodyId}
          data-confirm-sheet
          tabIndex={-1}
          {...(opts.testMarker ? { [opts.testMarker]: true } : null)}
          className={`pointer-events-auto outline-none w-full sm:max-w-sm
            rounded-t-3xl sm:rounded-2xl border shadow-2xl
            bg-white dark:bg-[#202c33] border-zinc-200 dark:border-[#2a3942]
            pb-[env(safe-area-inset-bottom)] animate-sheet-up
            max-h-[90vh] overflow-y-auto overscroll-contain`}
        >
          <div className="flex justify-center pt-3 sm:pt-4">
            <span
              aria-hidden="true"
              className="h-1.5 w-11 rounded-full bg-zinc-300/90 dark:bg-zinc-600/90 sm:hidden"
            />
          </div>

          <div className="px-5 pt-2 pb-4 sm:pt-3">
            <div className="flex items-start gap-3">
              {opts.icon ? (
                <span
                  aria-hidden="true"
                  className={`shrink-0 w-10 h-10 rounded-full flex items-center justify-center ${ICON_TINT[tone]}`}
                >
                  {opts.icon}
                </span>
              ) : null}
              <div className="min-w-0">
                <h2
                  id={titleId}
                  data-confirm-title
                  className="text-[17px] leading-snug font-bold text-zinc-900 dark:text-zinc-100"
                >
                  {opts.title}
                </h2>
                {opts.body ? (
                  <p
                    id={bodyId}
                    data-confirm-body
                    className="mt-1.5 text-[13px] leading-relaxed text-zinc-600 dark:text-zinc-400"
                  >
                    {opts.body}
                  </p>
                ) : null}
              </div>
            </div>

            {asksForText ? (
              <div className="mt-4">
                {field?.label ? (
                  <label htmlFor={inputId} className="block text-[11px] font-bold text-zinc-500 dark:text-zinc-400 mb-1.5">
                    {field.label}
                  </label>
                ) : null}
                {requireText ? (
                  <p className="mb-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Type <span className="font-bold text-rose-500">{requireText}</span> to continue.
                  </p>
                ) : null}
                <input
                  id={inputId}
                  data-confirm-input
                  type="text"
                  value={text}
                  autoComplete="off"
                  autoCapitalize={field ? "off" : "none"}
                  spellCheck={false}
                  placeholder={field?.placeholder}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && canConfirm) confirm();
                  }}
                  className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl text-[15px] outline-none
                    bg-zinc-50 dark:bg-black/20 border
                    focus:border-emerald-500/60 dark:focus:border-emerald-500/50
                    border-zinc-300 dark:border-[#2a3942] text-zinc-900 dark:text-zinc-100`}
                />
              </div>
            ) : null}
          </div>

          <div className="px-4 pb-4 sm:pb-5 flex gap-2.5">
            <button
              ref={cancelRef}
              type="button"
              data-confirm-no
              onClick={() => settleRef.current(false, null)}
              className={`flex-1 min-h-[48px] px-4 rounded-xl border text-[15px] font-bold disabled:opacity-50
                bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white border-transparent`}
            >
              {opts.cancelLabel || "Cancel"}
            </button>
            <button
              type="button"
              data-confirm-yes
              disabled={!canConfirm}
              onClick={confirm}
              className={`flex-1 min-h-[48px] px-4 rounded-xl border text-[15px] font-bold
                disabled:opacity-40 disabled:cursor-not-allowed transition-colors
                ${CONFIRM_CLASS[tone]}`}
            >
              {opts.confirmLabel || "Confirm"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default ConfirmSheet;
