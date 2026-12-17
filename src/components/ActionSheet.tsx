// The mobile idiom for "what can I do with this thing": a sheet that rises
// from the bottom edge — iOS's action sheet, Android's modal bottom sheet.
//
// It replaces the desktop context menu that used to float over post cards: a
// 176px popover with 28px rows of 12px type, `hover:` as the only pressed
// feedback, no scrim and no thumb-reachable way out. On a handset that reads
// as a website pretending; this reads as the platform.
//
// The contract (pinned by tests/action-sheet.mjs):
//   * a real dialog — role, aria-modal, and three ways out a finger or a key
//     already knows: the scrim, Cancel, Escape. Choosing an action dismisses
//     too; the thumb is done when it has chosen.
//   * rows are tap targets: >=52px, 15px type, pressed feedback from `active:`
//     (a finger, not a cursor), tones that say what the action costs.
//   * it locks the page scroll while up and gives it back after.
//   * it clears the home-indicator area with env(safe-area-inset-bottom).
//   * it rises (a 220ms translate), and prefers-reduced-motion gets no ride.
//
// Portalled to document.body on purpose: a `fixed` sheet inside a card that
// has a transform or a filter would anchor to the card, not the viewport. The
// portal makes the stacking context ours, everywhere.

import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export type ActionSheetTone = "default" | "accent" | "destructive" | "warn";

export type ActionSheetItem = {
  id: string;
  label: string;
  icon?: React.ReactNode;
  tone?: ActionSheetTone;
  onSelect: () => void;
  /** Rendered as a bare data attribute, so suites can pin a specific row. */
  testMarker?: string;
  /**
   * Fences the row under a small header of its own, separating it from the
   * rows above. Exists for one reason: a row that is a *different kind of
   * act* — a moderator removing somebody else's content, say — must not sit
   * in the same undifferentiated list as the member's own actions, because
   * an unlabelled power in a member's menu gets used by someone who did not
   * know they were exercising it. Consecutive items sharing a group render
   * under one header; ungrouped items render as before, above any group.
   */
  group?: string;
};

const TONE_CLASS: Record<ActionSheetTone, string> = {
  default: "text-zinc-800 dark:text-zinc-100",
  accent: "text-emerald-600 dark:text-emerald-400",
  destructive: "text-rose-600 dark:text-rose-400",
  warn: "text-amber-600 dark:text-amber-400",
};

export function ActionSheet({
  open,
  onClose,
  items,
  title,
  subtitle,
  label = "Options",
}: {
  open: boolean;
  onClose: () => void;
  items: ActionSheetItem[];
  /** What these options belong to — "Post options", "Your status". */
  title?: string;
  /** One line of context under the title, e.g. the author's handle. */
  subtitle?: string;
  /** aria-label for the dialog and its menu. */
  label?: string;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Hooks run before the early return below, so opening and closing never
  // changes their order.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheetRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!open) return null;
  if (typeof document === "undefined") return null;

  return createPortal(
    // Containment is part of the app's overlay contract (tests/overlay-
    // composition.mjs, invariant A): a tap inside a full-screen root must never
    // reach whatever is behind it. The sheet is portalled to body, so the host
    // is not an ancestor — but document-level handlers are, and the contract
    // does not care why a tap escapes.
    <div className="fixed inset-0 z-[80]" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        data-sheet-scrim
        aria-label="Close menu"
        onClick={onClose}
        className="absolute inset-0 bg-black/60 animate-scrim-in cursor-default"
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        data-action-sheet
        tabIndex={-1}
        className={`absolute inset-x-0 bottom-0 mx-auto w-full sm:max-w-md outline-none
          rounded-t-3xl sm:rounded-2xl border shadow-2xl
          bg-white dark:bg-[#202c33] border-zinc-200 dark:border-[#2a3942]
          pb-[env(safe-area-inset-bottom)] animate-sheet-up
          max-h-[85vh] overflow-y-auto overscroll-contain`}
      >
        {/* The grabber: the whole sheet in one gesture-shaped hint. */}
        <div className="flex justify-center pt-3 pb-1.5">
          <span
            data-sheet-grabber
            aria-hidden="true"
            className="h-1.5 w-11 rounded-full bg-zinc-300/90 dark:bg-zinc-600/90"
          />
        </div>

        {(title || subtitle) && (
          <div className="px-5 pb-2 pt-0.5 text-center">
            {title ? <div className="text-[15px] font-bold text-zinc-900 dark:text-zinc-100">{title}</div> : null}
            {subtitle ? <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400 truncate">{subtitle}</div> : null}
          </div>
        )}

        <div role="menu" aria-label={label} className="px-2.5 pb-1.5 pt-1">
          {/* Ungrouped rows first, then one headed block per group, in the
              order the groups first appear — a member's own actions lead,
              anything fenced off follows. */}
          {sectionsOf(items).map((section) => (
            <div
              key={section.name || "__rows"}
              role={section.name ? "group" : undefined}
              aria-label={section.name || undefined}
              className={section.name ? "pt-2" : ""}
            >
              {section.name ? (
                <div
                  data-sheet-group
                  aria-hidden="true"
                  className="px-3.5 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-500 dark:text-zinc-400"
                >
                  {section.name}
                </div>
              ) : null}
              <div className="space-y-1">
                {section.items.map((item) => (
                  <SheetRow key={item.id} item={item} onClose={onClose} />
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="px-2.5 pb-2.5 pt-1.5 border-t border-zinc-200/80 dark:border-white/10">
          <button
            type="button"
            data-sheet-cancel
            onClick={onClose}
            className={`w-full min-h-[48px] px-3.5 rounded-2xl text-[15px] font-bold text-center
              text-zinc-600 dark:text-zinc-300
              hover:bg-zinc-900/5 dark:hover:bg-white/5 active:bg-zinc-900/10 dark:active:bg-white/10`}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Consecutive items sharing a `group`, with the ungrouped rows as one headless section. */
function sectionsOf(items: ActionSheetItem[]): Array<{ name: string | null; items: ActionSheetItem[] }> {
  const sections: Array<{ name: string | null; items: ActionSheetItem[] }> = [];
  for (const item of items) {
    const name = item.group || null;
    const last = sections[sections.length - 1];
    if (last && last.name === name) last.items.push(item);
    else sections.push({ name, items: [item] });
  }
  return sections;
}

function SheetRow({ item, onClose }: { item: ActionSheetItem; onClose: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      data-sheet-item
      data-tone={item.tone || "default"}
      {...(item.testMarker ? { [item.testMarker]: true } : null)}
      onClick={() => {
        item.onSelect();
        onClose();
      }}
      className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl flex items-center gap-3 text-left
        text-[15px] font-semibold transition-colors
        hover:bg-zinc-900/5 dark:hover:bg-white/5 active:bg-zinc-900/10 dark:active:bg-white/10
        ${TONE_CLASS[item.tone || "default"]}`}
    >
      {item.icon ? <span className="shrink-0 w-6 flex items-center justify-center">{item.icon}</span> : null}
      <span className="min-w-0 truncate">{item.label}</span>
    </button>
  );
}

export default ActionSheet;
