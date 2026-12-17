"use client";

import React, { useCallback, useEffect, useState } from "react";
import { X, CalendarDays, MapPin, Ticket, Minus, Plus, Users2, Link2 } from "lucide-react";
import { useConfirm } from "./ConfirmSheet";

type EventDetail = {
  id: string;
  title: string;
  description: string;
  location: string;
  creator_username: string;
  start_time: number;
  end_time: number;
  price_cents: number;
  total_tickets: number;
  tickets_sold: number;
  sales_open_at: number;
  sales_close_at: number;
  revenue_held_cents: number;
  status: string;
  sales_open: boolean;
};

type Attendee = {
  ticket_id: string;
  user_id: string;
  username: string;
  display_name: string;
  quantity: number;
  total_paid_cents: number;
  status: string;
  created_at: number;
};

type Detail = {
  event: EventDetail;
  i_am_admin: boolean;
  my_wallet_cents: number;
  my_ticket: { id: string; quantity: number; status: string; created_at: number } | null;
  attendees: Attendee[];
};

function fmtClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${pad(h)}:${pad(m)}:${pad(s)}`;
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

const money = (cents: number) => `$${(Math.max(0, cents) / 100).toFixed(2)}`;

export default function EventModal({
  eventId,
  dark,
  onClose,
  showToast,
}: {
  eventId: string;
  dark: boolean;
  onClose: () => void;
  showToast: (msg: string) => void;
}) {
  // Destructive actions in this sheet ask first (ConfirmSheet.tsx).
  const confirm = useConfirm();

  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState<number>(() => Date.now());
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);

  const copyLink = async () => {
    const url = `${window.location.origin}/event/${eventId}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Event link copied — paste it anywhere 🔗");
    } catch {
      showToast(url);
    }
  };

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/group-events/${eventId}`, { cache: "no-store" });
      if (!res.ok) {
        setError("Event not found");
        return;
      }
      setDetail((await res.json()) as Detail);
      setError("");
    } catch {
      // offline — keep last state
    }
  }, [eventId]);

  useEffect(() => {
    void load();
    const t = window.setInterval(load, 4000);
    return () => window.clearInterval(t);
  }, [load]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const g = detail?.event || null;
  const isAdmin = Boolean(detail?.i_am_admin);
  const myTicket = detail?.my_ticket || null;
  const canBuy = Boolean(g?.sales_open && (!myTicket || myTicket.status === "refunded"));
  const total = (g?.price_cents || 0) * qty;
  const wallet = detail?.my_wallet_cents || 0;
  const salesCloseAt = g ? (g.sales_close_at > 0 ? Math.min(g.sales_close_at, g.start_time) : g.start_time) : 0;

  const buy = async () => {
    if (!g) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/group-events/${g.id}/tickets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quantity: qty }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not buy tickets");
        return;
      }
      showToast(g.price_cents > 0 ? `Tickets bought for ${money(d.total_paid_cents || total)} 🎟️` : "You're on the list 🎟️");
      setQty(1);
      void load();
    } catch {
      showToast("Network error — purchase failed");
    } finally {
      setBusy(false);
    }
  };

  const refundMine = async () => {
    if (!g) return;
    const ok = await confirm({
      title: "Refund your ticket?",
      body: "Your place is released to anyone waiting and the money goes back to your wallet.",
      confirmLabel: "Refund",
      cancelLabel: "Keep my ticket",
      tone: "warn",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/group-events/${g.id}/tickets`, { method: "DELETE" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not refund");
        return;
      }
      showToast((d.refunded_cents || 0) > 0 ? `Refunded ${money(d.refunded_cents)} to your wallet` : "Ticket released");
      void load();
    } catch {
      showToast("Check your connection and try again");
    } finally {
      setBusy(false);
    }
  };

  const adminAct = async (action: "close_sales" | "cancel") => {
    if (!g) return;
    if (action === "cancel") {
      const ok = await confirm({
        title: "Cancel this event?",
        body: "Every ticket is refunded and every attendee is told the event is off. This cannot be undone.",
        confirmLabel: "Cancel event",
        cancelLabel: "Keep it",
        tone: "danger",
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/group-events/${g.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(d.error || "Could not update the event");
        return;
      }
      showToast(action === "close_sales" ? "Ticket sales closed" : "Event cancelled — tickets refunded");
      void load();
    } catch {
      showToast("Check your connection and try again");
    } finally {
      setBusy(false);
    }
  };

  const checkIn = async (ticketId: string) => {
    if (!g) return;
    const res = await fetch(`/api/group-events/${g.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "check_in", ticket_id: ticketId }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(d.error || "Could not update check-in");
      return;
    }
    showToast(d.status === "checked_in" ? "Checked in ✓" : "Check-in undone");
    void load();
  };

  const card = `rounded-xl border p-3 ${dark ? "bg-zinc-900/60 border-zinc-800" : "bg-zinc-50 border-zinc-200"}`;
  const faint = dark ? "text-zinc-400" : "text-zinc-500";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={(e) => {
      e.stopPropagation();
      if (e.target === e.currentTarget) onClose();
    }}>
      <div
        className={`w-full max-w-sm rounded-2xl border p-4 space-y-3 shadow-2xl max-h-[88vh] overflow-y-auto ${
          dark ? "bg-zinc-900 border-zinc-800" : "bg-white border-zinc-200"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] uppercase font-bold tracking-[0.2em] text-amber-400 flex items-center gap-1.5">
              <CalendarDays className="w-3.5 h-3.5" />
              {g?.status === "open" ? "Tickets on sale" : g?.status === "scheduled" ? "Event scheduled" : g?.status === "cancelled" ? "Event cancelled" : "Event ended"}
            </div>
            <h3 className={`text-sm font-bold mt-1 break-words ${dark ? "text-zinc-100" : "text-zinc-900"}`}>{g?.title || "Loading event…"}</h3>
            {g && <p className={`text-[10px] mt-0.5 ${faint}`}>by @{g.creator_username}</p>}
          </div>
          <button type="button" onClick={() => void copyLink()} className={`p-1 rounded-lg ${faint}`} aria-label="Copy event link" title="Copy link">
            <Link2 className="w-4 h-4" />
          </button>
          <button type="button" onClick={onClose} className={`p-1 rounded-lg ${faint}`} aria-label="Close event">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && <p className="text-[11px] font-semibold text-rose-400">{error}</p>}

        {g && (
          <div className={`text-[11px] space-y-1 ${faint}`}>
            <div>
              🗓 {new Date(g.start_time).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
              {g.end_time > 0 ? ` – ${new Date(g.end_time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
            </div>
            {g.location && (
              <div className="flex items-center gap-1">
                <MapPin className="w-3 h-3 shrink-0" /> <span className="truncate">{g.location}</span>
              </div>
            )}
            {g.description && <div className={`pt-1 whitespace-pre-wrap break-words ${dark ? "text-zinc-300" : "text-zinc-700"}`}>{g.description}</div>}
          </div>
        )}

        {g && g.status === "scheduled" && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-center">
            <div className="text-[10px] uppercase font-bold tracking-[0.2em] text-amber-300">Ticket sales open in</div>
            <div className="text-4xl font-black tabular-nums tracking-tight mt-1">{fmtClock(g.sales_open_at - now)}</div>
          </div>
        )}

        {g && g.status === "open" && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 text-center space-y-1">
            <div className="text-[10px] uppercase font-bold tracking-[0.2em] text-emerald-300">Event starts in</div>
            <div className="text-3xl font-black tabular-nums tracking-tight">{fmtClock(g.start_time - now)}</div>
            {salesCloseAt < g.start_time && <div className={`text-[10px] ${faint}`}>Sales close in {fmtClock(salesCloseAt - now)}</div>}
          </div>
        )}

        {g && (
          <div className={card}>
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className="flex items-center gap-1.5">
                <Ticket className="w-3.5 h-3.5 text-amber-400" />
                {g.tickets_sold}/{g.total_tickets > 0 ? g.total_tickets : "∞"} tickets
              </span>
              <span>{g.price_cents > 0 ? `${money(g.price_cents)} each` : "Free entry"}</span>
            </div>
            {g.total_tickets > 0 && (
              <div className={`mt-2 h-1.5 rounded-full overflow-hidden ${dark ? "bg-zinc-800" : "bg-zinc-200"}`}>
                <div className="h-full bg-amber-400" style={{ width: `${Math.min(100, (g.tickets_sold / g.total_tickets) * 100)}%` }} />
              </div>
            )}
          </div>
        )}

        {canBuy && g && (
          <div className={card}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} className={`p-1.5 rounded-lg border ${dark ? "border-zinc-700" : "border-zinc-300"}`} aria-label="Fewer tickets">
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="text-sm font-black tabular-nums w-6 text-center">{qty}</span>
                <button type="button" onClick={() => setQty((q) => Math.min(10, q + 1))} className={`p-1.5 rounded-lg border ${dark ? "border-zinc-700" : "border-zinc-300"}`} aria-label="More tickets">
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="text-right">
                <div className="text-sm font-black">{g.price_cents > 0 ? money(total) : "Free"}</div>
                {g.price_cents > 0 && <div className={`text-[9px] ${faint}`}>wallet: {money(wallet)}</div>}
              </div>
            </div>
            <button
              type="button"
              disabled={busy || (g.price_cents > 0 && wallet < total)}
              onClick={() => void buy()}
              className="mt-2 w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-extrabold uppercase tracking-wide disabled:opacity-50"
            >
              {g.price_cents > 0 ? (wallet < total ? "Insufficient wallet balance" : `Buy ${qty} ticket${qty === 1 ? "" : "s"}`) : "Get free ticket"}
            </button>
            {g.price_cents > 0 && wallet < total && (
              <p className={`text-[10px] mt-1 text-center ${faint}`}>Fund your wallet from Settings → Wallet first.</p>
            )}
          </div>
        )}

        {myTicket && myTicket.status !== "refunded" && g && (
          <div className={card}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-bold flex items-center gap-1.5">
                  <Ticket className="w-3.5 h-3.5 text-emerald-400" />
                  Your ticket{myTicket.quantity > 1 ? `s ×${myTicket.quantity}` : ""}
                </div>
                <div className={`text-[9px] mt-0.5 ${faint}`}>
                  code {myTicket.id.slice(-8).toUpperCase()} · {myTicket.status === "checked_in" ? "checked in ✓" : "valid"}
                </div>
              </div>
              {myTicket.status === "valid" && g.status !== "ended" && g.status !== "cancelled" && (
                <button type="button" disabled={busy} onClick={() => void refundMine()} className="text-[10px] font-bold text-rose-400 px-2 py-1.5 rounded-lg border border-rose-500/40 shrink-0">
                  Refund
                </button>
              )}
            </div>
          </div>
        )}

        {isAdmin && g && (
          <div className={card}>
            <div className="text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 text-amber-300">
              <Users2 className="w-3.5 h-3.5" /> Organiser tools
            </div>
            <div className={`text-[10px] mt-1 ${faint}`}>
              {g.status === "ended" || g.status === "cancelled"
                ? g.revenue_held_cents > 0
                  ? `Held: ${money(g.revenue_held_cents)} (settling…)`
                  : "Earnings settled to your wallet."
                : `Held in escrow: ${money(g.revenue_held_cents)} — paid to you when the event ends.`}
            </div>
            <div className="mt-2 space-y-1 max-h-44 overflow-y-auto pr-0.5">
              {(detail?.attendees || []).length === 0 && <p className={`text-[10px] ${faint}`}>No tickets sold yet.</p>}
              {(detail?.attendees || []).map((a) => (
                <div key={a.ticket_id} className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="min-w-0 truncate">
                    <span className="font-bold">{a.display_name || a.username}</span>
                    <span className={faint}> ×{a.quantity} · {a.total_paid_cents > 0 ? money(a.total_paid_cents) : "free"} · {a.status}</span>
                  </span>
                  {a.status !== "refunded" && (
                    <button
                      type="button"
                      onClick={() => void checkIn(a.ticket_id)}
                      className={`px-2 py-1 rounded-lg border shrink-0 font-bold ${a.status === "checked_in" ? "border-emerald-500/50 text-emerald-300" : dark ? "border-zinc-700 text-zinc-300" : "border-zinc-300 text-zinc-600"}`}
                    >
                      {a.status === "checked_in" ? "Undo" : "Check in"}
                    </button>
                  )}
                </div>
              ))}
            </div>
            {(g.status === "open" || g.status === "scheduled") && (
              <div className="flex gap-2 mt-2">
                {g.status === "open" && (
                  <button type="button" disabled={busy} onClick={() => void adminAct("close_sales")} className="flex-1 py-1.5 rounded-xl border border-amber-500/40 text-[10px] font-bold text-amber-300">
                    Close sales
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => void adminAct("cancel")} className="flex-1 py-1.5 rounded-xl border border-rose-500/40 text-[10px] font-bold text-rose-400">
                  Cancel event
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
