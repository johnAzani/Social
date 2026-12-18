"use client";

/**
 * The video probe, v2: the instrument that looks at the UI itself.
 *
 * v1 acquitted the network on the reporting phone: 206s in ~400ms, edge
 * identical, a bare element READY in 47ms. Then a phone showed a PURE BLACK
 * box — the blur lifted, so metadata now lands — and still nothing played.
 * The remaining suspects live inside the rendered stage: an overlay stealing
 * the tap, a play() the WebView rejects with a named error, a parked seek that
 * never paints, controls hidden behind an opacity the class list lies about.
 *
 * "Is there a way you remotely see what is happening in the UI?" No live eye
 * exists — the phone talks to production, and the sandbox cannot. So the probe
 * stops interviewing the network and starts interviewing the STAGE: it mounts
 * the real PostMedia component, twice (data saver on and off, because that flag
 * once starved a phone for thirty-two minutes), on the newest video post in the
 * reader's own feed, and makes each stage confess:
 *
 *   - its element's attributes (preload, controls) and COMPUTED opacity,
 *   - every event it feels, with readyState/networkState/currentTime,
 *   - a programmatic play() attempt and, if refused, the refusal's name,
 *   - and a tap audit: document.elementFromPoint at the stage's centre, naming
 *     whatever actually receives the finger.
 *
 * Plus v1's fetch probes (head range, tail range, cache-busted). One screenshot
 * of this page is me looking over the shoulder of the phone.
 */

import React, { useEffect, useRef, useState } from "react";
import { BUILD_ID } from "@/generated/build-id";
import PostMedia from "@/components/PostMedia";

type Line = string;

interface TargetPost {
  url: string;
  mime: string;
  width: number;
  height: number;
  bg: string;
  lqip: string;
}

function StageWitness({
  label,
  target,
  dataSaver,
  add,
}: {
  label: string;
  target: TargetPost;
  dataSaver: boolean;
  add: (line: Line) => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    doneRef.current = false;
    const host = hostRef.current;
    if (!host) return;
    const t0 = Date.now();
    const ms = () => Date.now() - t0;
    const video = host.querySelector("video");
    if (!video) {
      add(`${label}: NO VIDEO ELEMENT in the mounted stage`);
      return;
    }
    add(
      `${label}: mounted preload=${video.getAttribute("preload")} controls=${video.hasAttribute("controls")} ds=${
        dataSaver ? "on" : "off"
      }`
    );
    const state = () =>
      `rs=${video.readyState} ns=${video.networkState} t=${Number(video.currentTime).toFixed(1)} paused=${video.paused}`;
    for (const ev of [
      "loadedmetadata",
      "loadeddata",
      "canplay",
      "play",
      "playing",
      "seeked",
      "error",
      "stalled",
      "suspend",
      "waiting",
    ]) {
      video.addEventListener(ev, () => add(`${label} ev:${ev} ${state()} in=${ms()}ms`));
    }
    const audit = setTimeout(() => {
      if (doneRef.current) return;
      const cs = getComputedStyle(video);
      add(`${label} audit opacity=${cs.opacity} display=${cs.display} visibility=${cs.visibility} ${state()}`);
      // The tap audit: whatever elementFromPoint names at the stage's centre is
      // whatever actually receives the finger. An overlay stealing taps has
      // nowhere to hide.
      const r = host.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) as HTMLElement | null;
      add(
        `${label} tap-audit centre hits <${hit ? hit.tagName.toLowerCase() : "nothing"}${
          hit && hit.className ? ` class="${String(hit.className).slice(0, 60)}"` : ""
        }>`
      );
      // The refusal testimony: play() returns a promise, and a WebView that
      // refuses names its reason. This line is the whole diagnosis when taps
      // do nothing.
      video
        .play()
        .then(() => add(`${label} play() ACCEPTED ${state()} in=${ms()}ms`))
        .catch((err: unknown) => {
          const e = err as { name?: string; message?: string };
          add(`${label} play() REFUSED ${e?.name || "unknown"}: ${e?.message || ""} ${state()} in=${ms()}ms`);
        });
    }, 6000);
    return () => {
      doneRef.current = true;
      clearTimeout(audit);
    };
  }, [label, target, dataSaver, add]);

  return (
    <div ref={hostRef} data-probe-stage={label} className="max-w-[240px]">
      <div className="text-zinc-400 mb-1">
        {label} (data saver {dataSaver ? "ON" : "off"})
      </div>
      <PostMedia
        url={target.url}
        mime={target.mime}
        width={target.width}
        height={target.height}
        bgColor={target.bg}
        lqip={target.lqip}
        dataSaver={dataSaver}
      />
    </div>
  );
}

export default function VideoDiagnosticsPage() {
  const [lines, setLines] = useState<Line[]>([]);
  const [target, setTarget] = useState<TargetPost | null>(null);
  const [busy, setBusy] = useState(false);
  const startedRef = useRef(false);

  const add = (line: Line) =>
    setLines((cur) => [...cur, `${new Date().toISOString().slice(11, 19)} ${line}`]);

  const probeFetch = async (label: string, url: string, headers: Record<string, string>) => {
    const t0 = Date.now();
    try {
      const r = await fetch(url, { headers, cache: "no-store" });
      const buf = await r.arrayBuffer();
      add(
        `${label}: ${r.status} bytes=${buf.byteLength} cr=${r.headers.get("content-range")} ar=${r.headers.get(
          "accept-ranges"
        )} ct=${r.headers.get("content-type")} in=${Date.now() - t0}ms`
      );
    } catch (err) {
      add(`${label}: ERR ${err instanceof Error ? err.message : String(err)} in=${Date.now() - t0}ms`);
    }
  };

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setLines([]);
    setTarget(null);
    add(`stamp ${BUILD_ID}`);
    add(`ua ${navigator.userAgent}`);
    try {
      const feed = await fetch("/api/feed?tab=foryou&limit=10", { cache: "no-store" });
      const data = (await feed.json()) as { posts?: Array<Record<string, unknown>> };
      const found = (data.posts || []).find((p) => String(p.media_mime || "").startsWith("video/"));
      const url = found ? String(found.media_url || "") : "";
      if (!found || !url) {
        add("no video post in the first page of the feed — post one, then run again");
        setBusy(false);
        return;
      }
      const post = found;
      add(`target ${url} lqip=${post.media_lqip ? "yes" : "no"} bg=${post.media_bg_color || "-"}`);
      await probeFetch("range-head", url, { range: "bytes=0-99" });
      await probeFetch("range-tail", url, { range: "bytes=-64" });
      await probeFetch("range-head-nocache", `${url}${url.includes("?") ? "&" : "?"}cb=${Date.now()}`, {
        range: "bytes=0-99",
      });
      setTarget({
        url,
        mime: String(post.media_mime || "video/mp4"),
        width: Number(post.media_width || 0),
        height: Number(post.media_height || 0),
        bg: String(post.media_bg_color || ""),
        lqip: String(post.media_lqip || ""),
      });
      add("stages mounted below — their confessions follow, then done");
    } catch (err) {
      add(`run ERR ${err instanceof Error ? err.message : String(err)}`);
    }
    setBusy(false);
  };

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 p-4 font-mono text-[11px] leading-relaxed">
      <h1 className="text-sm font-semibold mb-1">Video diagnostics</h1>
      <p className="text-zinc-400 mb-3">
        Asks for the newest video in your feed the ways the feed does, then mounts the REAL feed stage twice (data
        saver on and off) and makes it confess: events, opacity, who receives your tap, and whether play() is refused
        and why. Screenshot the whole page when it says done.
      </p>
      <button
        type="button"
        data-probe-run
        onClick={() => void run()}
        disabled={busy}
        className="rounded-full bg-emerald-500 text-zinc-950 font-semibold px-4 py-2 mb-3 disabled:opacity-50"
      >
        {busy ? "Running…" : "Run the probe again"}
      </button>
      <div data-probe-stamp className="text-zinc-500 mb-2">build {BUILD_ID}</div>
      {target && (
        <div className="flex gap-3 mb-3">
          <StageWitness label="stageA" target={target} dataSaver={false} add={add} />
          <StageWitness label="stageB" target={target} dataSaver={true} add={add} />
        </div>
      )}
      <pre data-probe-log className="whitespace-pre-wrap break-all text-emerald-200">
        {lines.join("\n")}
        {lines.length > 0 ? "\ndone — screenshot this page, stamp and all" : ""}
      </pre>
    </main>
  );
}
