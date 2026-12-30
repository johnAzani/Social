// Elsku Offline-First PWA Service Worker
// v15 (2026-12-30): a phone stayed trapped on the v14-era shell for two days
// because install seeded the cache with whatever the HTTP cache held —
// possibly the old copy itself. The name bump is also the mechanism: phones
// only fetch a new worker when the script bytes change, and trapped copies
// are exactly the ones that must receive this one.
const CACHE_NAME = "elsku-offline-v15";
const SHELL_URLS = ["/", "/manifest.json", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // The shell is fetched past every cache (`reload` bypasses the HTTP
      // cache too, where addAll would not): the fallback copy this worker
      // may answer with tomorrow must be THIS build, not the one the phone
      // happened to hold when the update check ran.
      try {
        const fresh = await fetch("/", { cache: "reload" });
        if (fresh.ok) await cache.put("/", fresh.clone());
        else await cache.addAll(["/"]);
      } catch {
        try { await cache.addAll(["/"]); } catch { /* offline install seeds what it can below */ }
      }
      await cache.addAll(SHELL_URLS.filter((u) => u !== "/"));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Cache-first for immutable Next.js static bundles, network-first for HTML pages
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(event.request).then(
        (cached) =>
          cached ||
          fetch(event.request).then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
            }
            return res;
          })
      )
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
        }
        return res;
      })
      .catch(() =>
        caches.match(event.request).then((m) => {
          const fallback = m || caches.match("/");
          // The network could not answer and a copy from an earlier visit did.
          // Correct offline-first behaviour — and silent, which is how a phone
          // runs last week's bundle while believing it is live. Tell every window
          // so the page can say so out loud and offer a reload.
          self.clients
            .matchAll({ type: "window" })
            .then((cs) => cs.forEach((c) => c.postMessage({ type: "elsku-served-from-cache" })));
          return fallback;
        })
      )
  );
});

// Background Web Push handler (delivers notifications to phone tray even when Elsku is closed)
self.addEventListener("push", (event) => {
  let payload = { title: "Elsku", body: "You have a new update on Elsku", url: "/" };
  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch {
    if (event.data) payload.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || "Elsku", {
      body: payload.body || "New activity on Elsku",
      icon: payload.icon || "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: payload.tag || "elsku-push",
      vibrate: [120, 60, 120],
      timestamp: Date.now(),
      image: payload.image,
      renotify: true,
      data: { url: payload.url || "/" },
    })
  );
});

// Handle tapping a device notification — focus an open Elsku window and tell it
// where the tap meant to go, or open one at the target URL.
//
// Two edges this closes: focusing a client without saying anything left the
// reader on whatever view happened to be open (a chat notification "opening"
// onto the home feed), and a frozen client made focus() reject, which used to
// end the handler with no window opened at all.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clients) {
        if (!("focus" in client)) continue;
        try {
          const focused = await client.focus();
          try {
            focused.postMessage({ type: "elsku-notification-click", url: targetUrl });
          } catch {
            // Client too old to understand the message: the URL param on the
            // next load still routes it.
          }
          return;
        } catch {
          // Frozen or closing client — try the next one instead of giving up.
        }
      }
      if (self.clients.openWindow) {
        try {
          await self.clients.openWindow(targetUrl);
        } catch {
          // Nothing left to try; the notification is already dismissed.
        }
      }
    })()
  );
});

// The push service may rotate or expire a subscription on its own schedule; the
// old one then fails silently and push stays dead until the next visit happens
// to re-subscribe. Re-subscribe immediately so a rotation never costs a missed
// message.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cfgRes = await fetch("/api/push/subscribe");
        if (!cfgRes.ok) return;
        const cfg = await cfgRes.json();
        if (!cfg || !cfg.vapidPublicKey) return;
        const pad = (s) => s.replace(/-/g, "+").replace(/_/g, "/");
        const raw = atob(pad(cfg.vapidPublicKey));
        const key = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) key[i] = raw.charCodeAt(i);
        const subscription = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
        const json = subscription.toJSON();
        if (!json.endpoint || !json.keys) return;
        await fetch("/api/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
        });
      } catch {
        // Best effort: a failed re-subscribe just waits for the next visit.
      }
    })()
  );
});
