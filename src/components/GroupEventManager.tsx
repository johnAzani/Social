"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CalendarDays, Plus, Loader2, ChevronDown, ChevronUp, Users2, Link2 } from "lucide-react";
import { useConfirm } from "./ConfirmSheet";

export type EventRow = {
  id: string;
  conversation_id: string;
  created_by: string;
  creator_username: string;
  title: string;
  description: string;
  location: string;
  start_time: number;
  end_time: number;
  price_cents: number;
  total_tickets: number;
  tickets_sold: number;
  sales_open_at: number;
  sales_close_at: number;
  status: string;
  sales_open: boolean;
  created_at: number;
  my_ticket: { id: string; quantity: number; status: string } | null;
};

export type EventPlayInfo = Pick<
  EventRow,
  | "id"
  | "title"
  | "status"
  | "start_time"
  | "price_cents"
  | "total_tickets"
  | "tickets_sold"
  | "sales_open"
  | "location"
  | "my_ticket"
>;

function statusChip(e: EventRow) {
  if (e.status === "open") return { text: "TICKETS ON SALE", cls: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" };
  if (e.status === "scheduled") return { text: "Scheduled", cls: "bg-amber-500/15 text-amber-300 border-amber-500/40" };
  if (e.status === "cancelled") return { text: "Cancelled", cls: "bg-zinc-700/40 text-zinc-400 border-zinc-600/50" };
  return { text: "Ended", cls: "bg-zinc-600/30 text-zinc-300 border-zinc-500/40" };
}

function defaultStartValue(offsetMinutes = 60 * 24 * 3): string {
  const d = new Date(Date.now() + offsetMinutes * 60_000);
  d.setSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const CLOSE_CHOICES = [
  { label: "When the event starts", ms: 0 },
  { label: "1 hour before", ms: 3_600_000 },
  { label: "24 hours before", ms: 86_400_000 },
  { label: "7 days before", ms: 604_800_000 },
];

const DURATION_CHOICES = [
  { label: "No set end", hours: 0 },
  { label: "1 hour", hours: 1 },
  { label: "2 hours", hours: 2 },
  { label: "3 hours", hours: 3 },
  { label: "5 hours", hours: 5 },
  { label: "All day (8h)", hours: 8 },
];

export default function GroupEventManager({
  conversationId,
  isAdmin,
  subtle,
  inputBg,
  showToast,
  onOpenEvent,
}: {
  conversationId: string;
  isAdmin: boolean;
  dark: boolean;
  subtle: string;
  inputBg: string;
  showToast: (msg: string) => void;
  onOpenEvent?: (event: EventPlayInfo) => void;
}) {
  // Destructive actions in this sheet ask first (ConfirmSheet.tsx).
  const confirm = useConfirm();

  const [events, setEvents] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [startValue, setStartValue] = useState(defaultStartValue());
  const [durationIdx, setDurationIdx] = useState(2);
  const [priceDollars, setPriceDollars] = useState("0");
  const [capacity, setCapacity] = useState("0");
  const [salesNow, setSalesNow] = useState(true);
  const [salesOpenValue, setSalesOpenValue] = useState(defaultStartValue(60));
  const [closeIdx, setCloseIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const loadEvents = useCallback(async () => {
    try {
      const res = await fetch(`/api/group-events?conversation_id=${encodeURIComponent(conversationId)}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setEvents((d.events || []) as EventRow[]);
      }
    } catch {
      // offline
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    void loadEvents();
    const t = window.setInterval(loadEvents, 8000);
    return () => window.clearInterval(t);
  }, [loadEvents]);

  const resetForm = () => {
    setTitle("");
    setDescription("");
    setLocation("");
    setStartValue(defaultStartValue());
    setDurationIdx(2);
    setPriceDollars("0");
    setCapacity("0");
    setSalesNow(true);
    setSalesOpenValue(defaultStartValue(60));
    setCloseIdx(0);
    setFormError("");
  };

  const submit = async () => {
    setFormError("");
    const trimmed = title.trim();
    if (trimmed.length < 3) {
      setFormError("Event title must be at least 3 characters");
      return;
    }
    const startMs = new Date(startValue).getTime();
    if (!Number.isFinite(startMs) || startMs < Date.now() + 60_000) {
      setFormError("Pick an event start time in the future");
      return;
    }
    const price = Math.round((Number(priceDollars) || 0) * 100);
    if (price < 0) {
      setFormError("Ticket price can't be negative");
      return;
    }
    const cap = Math.max(0, Math.round(Number(capacity) || 0));
    const salesOpenMs = salesNow ? 0 : new Date(salesOpenValue).getTime();
    if (!salesNow && (!Number.isFinite(salesOpenMs) || salesOpenMs < Date.now() - 30_000)) {
      setFormError("Pick a sales start time in the future (or choose “Now”)");
      return;
    }
    const closeMs = CLOSE_CHOICES[closeIdx]?.ms || 0;
    const salesCloseAt = closeMs > 0 ? startMs - closeMs : 0;
    if (salesCloseAt && salesOpenMs && salesCloseAt <= salesOpenMs) {
      setFormError("Sales would close before they open — pick an earlier close or later start");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/group-events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversation_id: conversationId,
          title: trimmed,
          description: description.trim(),
          location: location.trim(),
          start_time: startMs,
          end_time: (DURATION_CHOICES[durationIdx]?.hours || 0) > 0 ? startMs + DURATION_CHOICES[durationIdx].hours * 3_600_000 : 0,
          price_cents: price,
          total_tickets: cap,
          sales_open_at: salesOpenMs,
          sales_close_at: salesCloseAt,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(d.error || "Could not create the event");
        return;
      }
      showToast(d.status === "scheduled" ? "Event created — ticket sales open on schedule 🎟️" : "Event created — tickets on sale now 🎟️");
      resetForm();
      setFormOpen(false);
      void loadEvents();
    } catch {
      setFormError("Network error — event not saved");
    } finally {
      setSaving(false);
    }
  };

  const act = async (eventId: string, action: "close_sales" | "cancel") => {
    if (action === "cancel") {
      const ok = await confirm({
        title: "Cancel this event?",
        body: "Every ticket is refunded and every member who booked is told the event is off. This cannot be undone.",
        confirmLabel: "Cancel event",
        cancelLabel: "Keep it",
        tone: "danger",
      });
      if (!ok) return;
    }
    const res = await fetch(`/api/group-events/${eventId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(d.error || `Could not ${action.replace("_", " ")} the event`);
      return;
    }
    showToast(action === "close_sales" ? "Ticket sales closed" : "Event cancelled — all tickets refunded");
    void loadEvents();
  };

  const copyLink = async (eventId: string) => {
    const url = `${window.location.origin}/event/${eventId}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Event link copied — paste it anywhere 🔗");
    } catch {
      showToast(url);
    }
  };

  const border = "border-zinc-200 dark:border-[#222e35]";

  return (
    <div className={`px-5 pt-4 pb-2 border-t ${border}`}>
      <div className="flex items-center justify-between gap-2">
        <div className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${subtle}`}>
          <CalendarDays className="w-4 h-4 text-amber-400" /> Events & Tickets
          {events.length > 0 && <span className="text-[9px] normal-case tracking-normal opacity-70">· {events.length}</span>}
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setFormOpen((v) => !v)}
            className="flex items-center gap-1 text-[11px] font-bold text-amber-300 bg-amber-600/20 border border-amber-500/40 rounded-lg px-2.5 py-1.5 active:scale-95 transition"
          >
            {formOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />} New Event
          </button>
        )}
      </div>
      <p className={`text-[10px] mt-1 ${subtle}`}>
        {isAdmin
          ? "Create an event, set a ticket price and capacity, and schedule when sales open. Earnings land in your wallet when the event ends."
          : "Your group admins organise events here — grab a ticket while sales are open."}
      </p>

      {formOpen && isAdmin && (
        <div className={`mt-2 rounded-2xl border ${border} ${inputBg} p-3 space-y-2.5`}>
          {formError && <p className="text-[11px] font-semibold text-rose-400">{formError}</p>}
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={100}
            placeholder="Event title — e.g. December Hangout"
            className="w-full rounded-xl bg-black/20 border border-white/10 px-3 py-2 text-xs font-semibold outline-none placeholder:text-zinc-500"
          />
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={1000}
            rows={2}
            placeholder="What's happening? (optional)"
            className="w-full rounded-xl bg-black/20 border border-white/10 px-3 py-2 text-[11px] outline-none placeholder:text-zinc-500 resize-none"
          />
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            maxLength={140}
            placeholder="Location or meet-up link (optional)"
            className="w-full rounded-xl bg-black/20 border border-white/10 px-3 py-2 text-[11px] outline-none placeholder:text-zinc-500"
          />

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Event starts</span>
              <input
                type="datetime-local"
                value={startValue}
                onChange={(e) => setStartValue(e.target.value)}
                className="mt-0.5 w-full rounded-xl bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none [color-scheme:dark]"
              />
            </label>
            <label className="block">
              <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Runs for</span>
              <select
                value={durationIdx}
                onChange={(e) => setDurationIdx(Number(e.target.value))}
                className="mt-0.5 w-full rounded-xl bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none [color-scheme:dark]"
              >
                {DURATION_CHOICES.map((c, i) => (
                  <option key={c.hours} value={i}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Ticket price ($, 0 = free)</span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={priceDollars}
                onChange={(e) => setPriceDollars(e.target.value)}
                className="mt-0.5 w-full rounded-xl bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none"
              />
            </label>
            <label className="block">
              <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Capacity (0 = unlimited)</span>
              <input
                type="number"
                min={0}
                step={1}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                className="mt-0.5 w-full rounded-xl bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Sales open</span>
              <button
                type="button"
                onClick={() => setSalesNow((v) => !v)}
                className={`w-full rounded-xl border px-2 py-1.5 text-[11px] font-bold transition ${salesNow ? "border-emerald-400 bg-emerald-600/25 text-emerald-200" : "border-zinc-700 text-zinc-300"}`}
              >
                {salesNow ? "⚡ Now" : "⏰ Schedule…"}
              </button>
              {!salesNow && (
                <input
                  type="datetime-local"
                  value={salesOpenValue}
                  onChange={(e) => setSalesOpenValue(e.target.value)}
                  className="w-full rounded-xl bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none [color-scheme:dark]"
                />
              )}
            </div>
            <label className="block">
              <span className="text-[9px] font-bold uppercase tracking-wide opacity-70">Sales close</span>
              <select
                value={closeIdx}
                onChange={(e) => setCloseIdx(Number(e.target.value))}
                className="mt-0.5 w-full rounded-xl bg-black/20 border border-white/10 px-2 py-1.5 text-[11px] outline-none [color-scheme:dark]"
              >
                {CLOSE_CHOICES.map((c, i) => (
                  <option key={c.ms} value={i}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex gap-2 pt-1">
            <button type="button" onClick={() => { setFormOpen(false); resetForm(); }} className="flex-1 py-2 rounded-xl border border-zinc-700 text-[11px] font-bold text-zinc-300">
              Cancel
            </button>
            <button type="button" disabled={saving} onClick={() => void submit()} className="flex-1 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-extrabold uppercase tracking-wide disabled:opacity-50 flex items-center justify-center gap-1.5">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} {salesNow ? "Create event" : "Schedule event"}
            </button>
          </div>
        </div>
      )}

      {!loading && events.length > 0 && (
        <div className="mt-2 space-y-1">
          {events.slice(0, 6).map((e) => {
            const chip = statusChip(e);
            return (
              <div key={e.id} className="flex items-center gap-2 rounded-xl border border-white/5 bg-white/[0.03] px-2.5 py-2">
                <span className={`w-2 h-2 rounded-full shrink-0 ${e.status === "open" ? "bg-emerald-400 animate-pulse" : e.status === "scheduled" ? "bg-amber-400" : e.status === "cancelled" ? "bg-zinc-600" : "bg-zinc-500"}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="text-[11px] font-bold truncate">{e.title}</p>
                    <span className={`text-[8px] font-extrabold uppercase tracking-wide border rounded-full px-1.5 py-0.5 ${chip.cls}`}>{chip.text}</span>
                  </div>
                  <p className={`text-[9px] ${subtle} truncate`}>
                    {new Date(e.start_time).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    {" · "}
                    {e.price_cents > 0 ? `$${(e.price_cents / 100).toFixed(2)}` : "free"}
                    {" · "}
                    {e.tickets_sold}/{e.total_tickets > 0 ? e.total_tickets : "∞"} sold
                    {e.my_ticket && e.my_ticket.status === "valid" ? ` · you have ${e.my_ticket.quantity} ✓` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void copyLink(e.id)}
                  className="p-1.5 text-zinc-400 hover:text-zinc-200 shrink-0"
                  aria-label="Copy event link"
                  title="Copy link"
                >
                  <Link2 className="w-3.5 h-3.5" />
                </button>
                {onOpenEvent && (
                  <button
                    type="button"
                    onClick={() => onOpenEvent(e)}
                    className={`text-[10px] font-extrabold uppercase tracking-wide px-2.5 py-1.5 rounded-lg shrink-0 active:scale-95 transition ${
                      e.sales_open
                        ? "bg-emerald-400 hover:bg-emerald-300 text-black"
                        : "border border-amber-500/40 text-amber-300"
                    }`}
                  >
                    {e.sales_open ? (e.my_ticket?.status === "valid" ? "My ticket" : "Tickets") : "View"}
                  </button>
                )}
                {isAdmin && e.status === "open" && (
                  <button type="button" onClick={() => void act(e.id, "close_sales")} className="text-[10px] font-bold text-amber-400 px-2 py-1 rounded-lg hover:bg-amber-500/10 shrink-0">
                    Close
                  </button>
                )}
                {isAdmin && (e.status === "open" || e.status === "scheduled") && (
                  <button type="button" onClick={() => void act(e.id, "cancel")} className="text-[10px] font-bold text-rose-400 px-2 py-1 rounded-lg hover:bg-rose-500/10 shrink-0">
                    Cancel
                  </button>
                )}
                {isAdmin && (
                  <button type="button" onClick={() => onOpenEvent?.(e)} className="p-1 text-zinc-400 hover:text-zinc-200 shrink-0" aria-label="Guest list">
                    <Users2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {loading && <p className={`text-[10px] py-2 ${subtle}`}>Loading events…</p>}
    </div>
  );
}
