/**
 * The pulse: a probe in every part of the app, down to the thin details.
 *
 * "Add probe on every part of the app to the thinnest details so that you
 * literally live in the app and see every single thing that is happening."
 * Five rounds of black video were cured by confessions the device wrote about
 * ONE surface. This is the same discipline made app-wide: a ring buffer of
 * typed events, shipped in batches to /api/diagnostics/pulse, where the ledger
 * keeps them for 48 hours and the courier lifts a digest into a diary issue I
 * can read from the sandbox. Zero taps, zero UI, no bodies, no tokens, no
 * query strings — a path, a status, a kind, a clipped detail.
 *
 * Coverage is bought three ways, cheapest first:
 *   1. generic capture installed ONCE — every tap on a button/link (delegated,
 *      labelled by data-pulse, aria-label or clipped text), every window error
 *      and unhandled rejection, every failed or slow fetch (a wrapper around
 *      window.fetch that touches nothing else), visibility/online lifecycle,
 *      and the service worker's own messages;
 *   2. mirrors at the surfaces that already confess — the media stage's
 *      autopsy notes flow here too, so one diary carries both;
 *   3. named results at the moments money and memory change hands — feed
 *      loads, post submits, uploads, payments, withdrawals.
 *
 * The bus never throws, never blocks a render, and a ship that fails puts its
 * batch back at the head of the ring rather than into a hole. Data saver gets
 * a longer interval and a fuller batch: a metered radio is not a telemetry
 * budget.
 */
import { inAppShell } from "./app-shell";
// Inlined at compile time. Every report this app writes carries the build that
// saw it — the law that ended four rounds of "is this an old screenshot?" — and
// the pulse is a report like any other. Without it a digest cannot say WHICH
// build 500'd, and the first real digest proved the cost: it printed the
// server's build over events from phones running something else.
import { BUILD_ID } from "@/generated/build-id";

export type PulseEvent = {
  /** kind: boot, tap, error, rejection, http, net, slow, sw, feed, post, upload, pay, withdraw, media, view… */
  k: string;
  /** clipped, sanitised detail: a path, a status, a label. Never a body. */
  d?: string;
  at: number;
};

const RING = 240;
const BATCH = 40;
const DETAIL_MAX = 160;
const SHIP_MS = 45_000;
/**
 * One early ship, ~12 s after the probe installs. An Android WebView is often
 * killed outright — no `pagehide`, no `visibilitychange`, no `freeze` — and a
 * 45 s cadence (120 s under data saver) can be longer than the whole session.
 * The boot line and the first taps are the most diagnostic events there are,
 * so they leave before the session can be taken away.
 */
const FIRST_SHIP_MS = 12_000;
const SHIP_MS_SAVER = 120_000;
const SLOW_MS = 8_000;

let ring: PulseEvent[] = [];
let installed = false;
let shipping = false;

const clip = (s: unknown): string => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > DETAIL_MAX ? `${t.slice(0, DETAIL_MAX - 1)}…` : t;
};

/** Only the path: no origin, no query, no token that ever lived in a URL. */
const pathOf = (url: string): string => {
  try {
    const u = new URL(url, typeof location === "undefined" ? "https://elsku.test/" : location.href);
    return u.pathname;
  } catch {
    return clip(url).slice(0, 60);
  }
};

export function pulseRing(): PulseEvent[] {
  return ring.slice();
}

export async function pulseShip(): Promise<number> {
  if (shipping || ring.length === 0) return 0;
  shipping = true;
  const batch = ring;
  ring = [];
  try {
    const res = await fetch("/api/diagnostics/pulse", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ build: BUILD_ID, events: batch }),
      keepalive: true,
    });
    if (!res.ok) {
      // The ledger refused: the batch returns to the head of the ring, never
      // to a hole. A full ring drops its oldest, which is the promise.
      ring = batch.concat(ring).slice(-RING);
    }
    return batch.length;
  } catch {
    ring = batch.concat(ring).slice(-RING);
    return 0;
  } finally {
    shipping = false;
  }
}

export function pulse(kind: string, detail?: string): void {
  ring.push({ k: clip(kind).slice(0, 40), d: detail ? clip(detail) : undefined, at: Date.now() });
  if (ring.length > RING) ring.splice(0, ring.length - RING);
  if (ring.length >= BATCH) void pulseShip();
}

const saverNow = (): boolean => {
  try {
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
    return Boolean(nav.connection?.saveData);
  } catch {
    return false;
  }
};

type Fetchish = (input: unknown, init?: unknown) => Promise<{ ok: boolean; status?: number }>;
/** Any window-like object that can fetch: the real `window.fetch` included. */
type FetchSlot = (...args: never[]) => unknown;

/**
 * The fetch probe, on any window-like object: observes, never interferes.
 * Responses pass through untouched; failures and slownesses become events with
 * a path and a status, never a body, never a query string.
 */
export function installFetchProbe(win: { fetch?: FetchSlot; __pulseFetch?: boolean }): void {
  if (!win || typeof win.fetch !== "function" || win.__pulseFetch) return;
  win.__pulseFetch = true;
  const orig = win.fetch.bind(win) as Fetchish;
  win.fetch = ((input: unknown, init?: { method?: string }) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String((input as { url?: string })?.url || "");
    const method = String(init?.method || (typeof input !== "string" ? (input as { method?: string })?.method : "") || "GET").toUpperCase();
    const t0 = Date.now();
    return orig(input, init).then(
      (res) => {
        // A refusal carries its cost: `500` after 3ms is a thrown exception,
        // `500` after 8200ms is a dependency that hung and then gave up. The
        // first real digest measured eight requests at 8124–8347ms across seven
        // unrelated routes and could not say which of those two it was.
        if (!res.ok) pulse("http", `${method} ${pathOf(url)} ${res.status} ${Date.now() - t0}ms`);
        else if (Date.now() - t0 > SLOW_MS) pulse("slow", `${method} ${pathOf(url)} ${Date.now() - t0}ms`);
        return res;
      },
      (err: unknown) => {
        pulse("net", `${method} ${pathOf(url)} ${clip((err as { name?: string })?.name || "error")} ${Date.now() - t0}ms`);
        throw err;
      }
    );
  }) as FetchSlot;
}

/**
 * Install the generic capture. Idempotent, client-only, and silent about its
 * own failures: a probe that breaks the app is worse than no probe.
 */
export function installPulse(opts?: { firstShipMs?: number }): void {
  if (installed || typeof window === "undefined" || typeof document === "undefined") return;
  installed = true;
  try {
    pulse("boot", `shell=${inAppShell() ? "apk" : "web"} saver=${saverNow()} cores=${navigator.hardwareConcurrency || 0}`);

    // Every tap on anything that acts: the thinnest detail there is.
    document.addEventListener(
      "click",
      (e) => {
        try {
          const t = (e.target as Element | null)?.closest?.("button, a, [role='button'], input[type='submit'], label");
          if (!t) return;
          const el = t as Element;
          const label =
            el.getAttribute("data-pulse") ||
            el.getAttribute("aria-label") ||
            (el.textContent || "").trim().slice(0, 40) ||
            el.tagName.toLowerCase();
          pulse("tap", clip(label));
        } catch {
          /* a probe that fails on a tap must never eat the tap */
        }
      },
      true
    );

    window.addEventListener("error", (e) => {
      pulse("error", `${clip(e.message)} @${String(e.filename || "").split("/").pop()}:${e.lineno}`);
    });
    window.addEventListener("unhandledrejection", (e) => {
      const r = (e as PromiseRejectionEvent).reason as { message?: string } | undefined;
      pulse("rejection", clip(r?.message ?? String((e as PromiseRejectionEvent).reason)));
    });
    document.addEventListener("visibilitychange", () => {
      pulse(document.visibilityState === "hidden" ? "hide" : "show");
      if (document.visibilityState === "hidden") void pulseShip();
    });
    window.addEventListener("pagehide", () => {
      void pulseShip();
    });
    window.addEventListener("online", () => pulse("online"));
    window.addEventListener("offline", () => pulse("offline"));
    // The Page Lifecycle signal a WebView gives before it is frozen or killed:
    // the last honest moment to ship what the session saw.
    window.addEventListener("freeze", () => {
      pulse("freeze");
      void pulseShip();
    });
    window.addEventListener("message", (e) => {
      const t = (e.data as { type?: string } | null)?.type;
      if (t === "elsku-served-from-cache") pulse("sw", "served-from-cache");
      else if (t === "elsku-sw-update") pulse("sw", "update-ready");
    });

    // The fetch wrapper: observes, never interferes.
    installFetchProbe(window);

    window.setTimeout(() => void pulseShip(), opts?.firstShipMs ?? FIRST_SHIP_MS);
    window.setInterval(() => {
      const saver = saverNow();
      if (!saver || ring.length >= RING - BATCH) void pulseShip();
    }, SHIP_MS);
    window.setInterval(() => {
      if (saverNow()) void pulseShip();
    }, SHIP_MS_SAVER);
  } catch {
    /* the probe stays silent rather than breaking the app it watches */
  }
}
