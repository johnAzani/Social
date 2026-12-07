"use client";

import { useEffect } from "react";

/**
 * Reports browser crashes and unhandled promise rejections to /api/client-errors.
 *
 * Without this, a render error or a rejected promise in someone's browser left a
 * blank screen and produced nothing we could look at — the server-side
 * `onRequestError` hook only sees requests that fail on the server.
 *
 * Limits are deliberate: at most 5 reports per page load, and each message is
 * de-duplicated on the client, so a render loop cannot flood the endpoint.
 */
export default function ClientErrorReporter() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    let sent = 0;
    const seen = new Set<string>();
    const MAX_REPORTS = 5;

    const report = (message: string, detail: string) => {
      if (sent >= MAX_REPORTS) return;
      const key = `${message}|${detail}`.slice(0, 300);
      if (seen.has(key)) return;
      seen.add(key);
      sent += 1;

      try {
        const payload = JSON.stringify({
          message: message.slice(0, 400),
          detail: detail.slice(0, 1000),
          path: window.location.pathname.slice(0, 200),
          ua: navigator.userAgent,
        });
        // sendBeacon survives the page being torn down by the crash itself.
        if (navigator.sendBeacon) {
          const ok = navigator.sendBeacon(
            "/api/client-errors",
            new Blob([payload], { type: "application/json" })
          );
          if (ok) return;
        }
        void fetch("/api/client-errors", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
          keepalive: true,
        }).catch(() => {});
      } catch {
        // reporting must never be the second thing that breaks
      }
    };

    const onError = (event: ErrorEvent) => {
      report(
        event.message || "Unknown browser error",
        event.error instanceof Error && event.error.stack
          ? event.error.stack.split("\n").slice(0, 5).join("\n")
          : `${event.filename || ""}:${event.lineno || 0}`
      );
    };

    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      report(
        reason instanceof Error
          ? `Unhandled rejection: ${reason.message}`
          : `Unhandled rejection: ${String(reason).slice(0, 200)}`,
        reason instanceof Error && reason.stack ? reason.stack.split("\n").slice(0, 5).join("\n") : ""
      );
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
