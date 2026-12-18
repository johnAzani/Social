"use client";

/**
 * The video probe: the instrument that ends the guessing.
 *
 * "The video on post is still not playing" — after the server learned Range,
 * after the stage learned to speak, a phone still showed a feed box wearing
 * its blur with nothing to play, and every theory left about lives OUTSIDE
 * this sandbox: the CDN edge's cache, the Workers runtime's ranged R2 read,
 * the WebView's media pipeline. Four rounds of reasoned fixes without device
 * confirmation were rejected as a method; the picker war ended the day an
 * instrument wrote its evidence to the screen and one screenshot carried it
 * home. This is that instrument, for video.
 *
 * One tap: it finds the newest video post in the reader's own feed, then asks
 * for it exactly the ways the feed does — a head range, a tail (suffix) range,
 * a head range with a cache-buster, and finally two live <video> elements
 * (plain and cache-busted) whose every event is written down with the element's
 * readyState and networkState. Every answer lands as a persistent line of
 * words, stamped with the build, because a screenshot of this page is the
 * whole diagnosis: which hop lies, which hop stalls, which hop is silent.
 */

import React, { useState } from "react";
import { BUILD_ID } from "@/generated/build-id";

type Line = string;

export default function VideoDiagnosticsPage() {
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);

  const add = (line: Line) => setLines((cur) => [...cur, `${new Date().toISOString().slice(11, 19)} ${line}`]);

  const probeFetch = async (label: string, url: string, headers: Record<string, string>) => {
    const t0 = Date.now();
    try {
      const r = await fetch(url, { headers, cache: "no-store" });
      const buf = await r.arrayBuffer();
      add(
        `${label}: ${r.status} bytes=${buf.byteLength} cr=${r.headers.get("content-range")} ar=${r.headers.get(
          "accept-ranges"
        )} cl=${r.headers.get("content-length")} ct=${r.headers.get("content-type")} in=${Date.now() - t0}ms`
      );
    } catch (err) {
      add(`${label}: ERR ${err instanceof Error ? err.message : String(err)} in=${Date.now() - t0}ms`);
    }
  };

  const probeElement = (label: string, src: string) =>
    new Promise<void>((resolve) => {
      const t0 = Date.now();
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      v.playsInline = true;
      const state = () => `rs=${v.readyState} ns=${v.networkState} dur=${Number(v.duration) || 0}`;
      for (const ev of ["loadedmetadata", "loadeddata", "canplay", "error", "stalled", "suspend", "waiting", "seeked"]) {
        v.addEventListener(ev, () => add(`${label} ev:${ev} ${state()} in=${Date.now() - t0}ms`));
      }
      v.onloadedmetadata = () => {
        // Park where the feed parks, so the probe walks the same path.
        try {
          v.currentTime = Math.max(0.1, (Number(v.duration) || 0) / 2);
        } catch {
          /* metadata-only */
        }
      };
      const timer = setTimeout(() => {
        add(`${label} TIMEOUT ${state()} in=${Date.now() - t0}ms`);
        v.removeAttribute("src");
        resolve();
      }, 12000);
      v.onloadeddata = () => {
        clearTimeout(timer);
        add(`${label} READY ${state()} in=${Date.now() - t0}ms`);
        resolve();
      };
      v.onerror = () => {
        clearTimeout(timer);
        add(`${label} ERROR ${state()} in=${Date.now() - t0}ms`);
        resolve();
      };
      v.src = src;
    });

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setLines([]);
    add(`stamp ${BUILD_ID}`);
    add(`ua ${navigator.userAgent}`);
    try {
      const feed = await fetch("/api/feed?tab=foryou&limit=10", { cache: "no-store" });
      const data = (await feed.json()) as { posts?: Array<Record<string, unknown>> };
      const post = (data.posts || []).find((p) => String(p.media_mime || "").startsWith("video/"));
      const url = post ? String(post.media_url || "") : "";
      if (!url) {
        add("no video post in the first page of the feed — post one, then run again");
        setBusy(false);
        return;
      }
      add(`target ${url}`);
      await probeFetch("range-head", url, { range: "bytes=0-99" });
      await probeFetch("range-tail", url, { range: "bytes=-64" });
      await probeFetch("range-head-nocache", `${url}${url.includes("?") ? "&" : "?"}cb=${Date.now()}`, {
        range: "bytes=0-99",
      });
      await probeElement("element", url);
      await probeElement("element-nocache", `${url}${url.includes("?") ? "&" : "?"}cb=${Date.now()}`);
      add("done — screenshot this page, stamp and all");
    } catch (err) {
      add(`run ERR ${err instanceof Error ? err.message : String(err)}`);
    }
    setBusy(false);
  };

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 p-4 font-mono text-[11px] leading-relaxed">
      <h1 className="text-sm font-semibold mb-1">Video diagnostics</h1>
      <p className="text-zinc-400 mb-3">
        Finds the newest video in your feed and asks for it exactly the ways the feed does. Every answer is written
        here. Screenshot the whole page when it says done.
      </p>
      <button
        type="button"
        data-probe-run
        onClick={() => void run()}
        disabled={busy}
        className="rounded-full bg-emerald-500 text-zinc-950 font-semibold px-4 py-2 mb-3 disabled:opacity-50"
      >
        {busy ? "Running…" : "Run the probe"}
      </button>
      <div data-probe-stamp className="text-zinc-500 mb-2">build {BUILD_ID}</div>
      <pre data-probe-log className="whitespace-pre-wrap break-all text-emerald-200">
        {lines.join("\n")}
      </pre>
    </main>
  );
}
