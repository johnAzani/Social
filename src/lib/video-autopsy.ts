/**
 * The automatic autopsy: the probe the person never has to run.
 *
 * "I want you to automatically get the probe, I don't need to click any thing."
 * Six rounds of hand-carried screenshots named two video diseases; the next
 * answer must not depend on a person remembering to tap a link and photograph
 * a page. So the stage performs its own autopsy the moment the disease shows —
 * a stall, an error, or a tap that never becomes playback — and posts the
 * confession to /api/diagnostics/video-report, where the ledger keeps it until
 * a scheduled GitHub workflow lifts it into the repo's inbox issue: the one
 * place this sandbox can read. Zero taps, zero screenshots, forever.
 *
 * The confession spans every hop at once, because that is what ended the last
 * war: the element's attributes and COMPUTED opacity (a class list can lie),
 * its event ring with readyState/networkState, a programmatic play() attempt
 * with the WebView's own refusal name, a tap audit naming whatever receives
 * the finger at the stage's centre, and the three range probes (head, tail,
 * cache-busted) that acquitted a server once already.
 *
 * Restraint, because an autopsy that spams is a worse disease than the one it
 * reports: one report per trigger per clip per session, a session-less guard
 * for servers, every failure swallowed — the feed must never crash because its
 * witness stumbled.
 */
import { BUILD_ID } from "@/generated/build-id";

/** The event ring per clip: what the element felt, in order, capped. */
const rings = new Map<string, string[]>();
const fired = new Set<string>();

export function autopsyNote(url: string, line: string) {
  const ring = rings.get(url) || [];
  ring.push(line);
  if (ring.length > 40) ring.shift();
  rings.set(url, ring);
}

const sessionStore = typeof sessionStorage !== "undefined" ? sessionStorage : null;

async function rangeProbe(url: string, headers: Record<string, string>) {
  try {
    const r = await fetch(url, { headers, cache: "no-store" });
    return `${r.status} cr=${r.headers.get("content-range")} ar=${r.headers.get("accept-ranges")}`;
  } catch (err) {
    return `ERR ${err instanceof Error ? err.message : String(err)}`;
  }
}

/**
 * Ask the decoder what it is actually outputting, bypassing the screen: draw
 * the current frame to a 16×16 canvas and read the pixels back. "black" means
 * uniform darkness (mean luminance < 6, spread < 6) — a decoder yielding
 * night; "dark-varied" means dark but structured (a genuinely dark scene,
 * which is not a disease); "painted" means light enough to be a picture.
 * Never throws: a witness that stumbled says "tainted" or "none".
 */
export function probePaint(video: HTMLVideoElement): string {
  try {
    if (typeof document === "undefined") return "none";
    const c = document.createElement("canvas");
    c.width = 16;
    c.height = 16;
    const ctx = c.getContext("2d");
    if (!ctx || typeof (ctx as CanvasRenderingContext2D).getImageData !== "function") return "none";
    ctx.drawImage(video, 0, 0, 16, 16);
    const d = (ctx as CanvasRenderingContext2D).getImageData(0, 0, 16, 16).data;
    let sum = 0;
    let max = 0;
    let min = 255;
    for (let i = 0; i < d.length; i += 4) {
      const l = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      sum += l;
      if (l > max) max = l;
      if (l < min) min = l;
    }
    const mean = sum / Math.max(1, d.length / 4);
    if (mean < 6 && max - min < 6) return "black";
    if (mean < 6) return "dark-varied";
    return "painted";
  } catch {
    return "tainted";
  }
}

/**
 * Sustained night: the evidence a single black sample cannot give.
 *
 * One `probePaint` read-back of "black" while a clip plays cannot tell a
 * decoder yielding night from one sampled frame — a fade to black, a black
 * opening, a dark scene crossing the mean-luminance threshold for an
 * instant. The 2026-12-28 inbox report (rep__aaf0c3fff96c2c07db63) is the
 * measure: a clip that played for sixty seconds across seven bursts, 1,857
 * frames presented, stepped down and declared blind on one sample —
 * `presenter: pixels are night, canvas stepped down`, paint=black in the
 * confession taken at that same instant.
 *
 * So the accusation needs sustained black at ADVANCING playback times:
 * `NIGHT_STRIKES` black samples, each at least `NIGHT_STEP_S` of playback
 * time from the last counted one. A stalled clip parked on one black frame
 * counts once, however often it is probed — the stall path owns stalls. Any
 * non-black verdict (painted, dark-varied, or unmeasurable) clears the
 * strikes: the picture answered, and the answer is believed.
 */
export interface NightEvidence {
  strikes: number;
  firstTime: number | null;
  lastTime: number | null;
}

export const NIGHT_STRIKES = 3;
export const NIGHT_STEP_S = 0.25;

/** Fold one paint verdict into the night evidence. True only when sustained. */
export function noteNightProbe(ev: NightEvidence, paint: string, currentTime: number): boolean {
  if (paint !== "black") {
    ev.strikes = 0;
    ev.firstTime = null;
    ev.lastTime = null;
    return false;
  }
  if (ev.lastTime === null || Math.abs(currentTime - ev.lastTime) >= NIGHT_STEP_S) {
    ev.strikes += 1;
    ev.lastTime = currentTime;
    if (ev.firstTime === null) ev.firstTime = currentTime;
  }
  return ev.strikes >= NIGHT_STRIKES;
}

/**
 * Name the first video codec FourCC in a byte window. The moov box sits where
 * the phone parked it, so callers sniff both ends. Pure bytes, no lies: no
 * mark found means "unknown".
 */
export function sniffCodecBytes(bytes: Uint8Array, from: number, to: number): string {
  const marks = ["hvc1", "hev1", "av01", "avc1", "mp4v", "vp09"];
  const start = Math.max(0, from);
  const end = Math.min(bytes.length, to);
  let s = "";
  for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
  return marks.find((m) => s.includes(m)) || "unknown";
}

export function sniffCodecBuffer(buffer: Uint8Array): string {
  const win = 262144;
  const head = sniffCodecBytes(buffer, 0, win);
  if (head !== "unknown") return head;
  return sniffCodecBytes(buffer, Math.max(0, buffer.length - win), buffer.length);
}

export async function sniffCodec(url: string): Promise<string> {
  // Ranged reads of both ends: the FourCC lives in the moov box, which a
  // phone may park at either end of the file. A sniff that fails says
  // "unknown", never a lie.
  try {
    for (const range of ["bytes=0-32767", "bytes=-32768"]) {
      const r = await fetch(url, { headers: { Range: range }, cache: "no-store" });
      if (!r.ok || typeof r.arrayBuffer !== "function") continue;
      const buf = new Uint8Array(await r.arrayBuffer());
      const hit = sniffCodecBytes(buf, 0, buf.length);
      if (hit !== "unknown") return hit;
    }
  } catch {
    /* silence here is not a reason to stay silent elsewhere */
  }
  return "unknown";
}

export interface AutopsyOpts {
  url: string;
  dataSaver: boolean;
  stage: HTMLElement | null;
  /**
   * The refusal the stage already witnessed (an autoplay play() the WebView
   * rejected, a tap that named its own error). When the element itself said
   * no, its words are the truth — the probe must not overwrite them with a
   * second attempt that might, by luck, succeed.
   */
  refusal?: string;
}

/**
 * Perform and post one autopsy. Never throws: a witness that stumbled must not
 * take the feed with it.
 */
export async function maybeAutopsy(
  trigger: "stall" | "error" | "tapped-no-play" | "autoplay-refused" | "playing-blind" | "canvas-presenting",
  opts: AutopsyOpts
) {
  const { url, dataSaver, stage, refusal } = opts;
  const key = `elsku.autopsy:${trigger}:${url}`;
  if (fired.has(key)) return;
  if (sessionStore && sessionStore.getItem(key)) return;
  fired.add(key);
  try {
    if (sessionStore) sessionStore.setItem(key, "1");
  } catch {
    /* a full session store is not a reason to skip the confession */
  }

  const confession: Record<string, unknown> = {};
  let playProbe = "no-element";
  if (refusal) playProbe = refusal;
  try {
    const video = stage ? stage.querySelector("video") : null;
    if (video) {
      const cs = typeof getComputedStyle !== "undefined" ? getComputedStyle(video) : null;
      confession.preload = video.getAttribute("preload");
      confession.controls = video.hasAttribute("controls");
      confession.opacity = cs ? cs.opacity : "unknown";
      confession.visibility = cs ? cs.visibility : "unknown";
      confession.readyState = video.readyState;
      confession.networkState = video.networkState;
      confession.currentTime = Number(video.currentTime) || 0;
      confession.paused = video.paused;
      confession.events = rings.get(url) || [];
      if (stage) {
        try {
          const r = stage.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) as HTMLElement | null;
          confession.tapAudit = hit
            ? `<${hit.tagName.toLowerCase()}${hit.className ? ` class="${String(hit.className).slice(0, 60)}"` : ""}>`
            : "nothing";
        } catch {
          confession.tapAudit = "unknown";
        }
      }
      // The three eyes that see past the screen: does the platform promise
      // frame callbacks at all, what do the playback quality counters say,
      // and what does the decoder's own canvas output look like. Together
      // they split "black cover" into decoder-silent, decoder-black and
      // compositor-blind — the three diseases one screenshot cannot tell apart.
      confession.rVFC =
        typeof (video as HTMLVideoElement & { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback ===
        "function"
          ? "yes"
          : "no";
      try {
        const q = (
          video as HTMLVideoElement & { getVideoPlaybackQuality?: () => { totalVideoFrames: number; droppedVideoFrames: number } }
        ).getVideoPlaybackQuality?.();
        confession.frames = q ? `total=${q.totalVideoFrames} dropped=${q.droppedVideoFrames}` : "none";
      } catch {
        confession.frames = "unknown";
      }
      confession.paint = probePaint(video);
      if (!refusal)
        try {
          const p = video.play() as unknown as Promise<void> | undefined;
        if (p && typeof p.catch === "function") {
          playProbe = "pending";
          p.then(() => {
            /* accepted: the report already flew; the ring remembers */
            autopsyNote(url, "playProbe accepted");
          }).catch((err: unknown) => {
            const e = err as { name?: string; message?: string };
            autopsyNote(url, `playProbe REFUSED ${e?.name || "unknown"}: ${e?.message || ""}`);
          });
        } else {
          playProbe = "no-promise";
        }
      } catch (err) {
        playProbe = `threw:${err instanceof Error ? err.name : "unknown"}`;
      }
    }
  } catch {
    /* a confession that fails mid-sentence still sends what it has */
  }

  const ranges = [
    `head:${await rangeProbe(url, { range: "bytes=0-99" })}`,
    `tail:${await rangeProbe(url, { range: "bytes=-64" })}`,
    `nocache:${await rangeProbe(`${url}${url.includes("?") ? "&" : "?"}cb=${Date.now()}`, { range: "bytes=0-99" })}`,
  ];

  confession.codec = await sniffCodec(url);

  try {
    await fetch("/api/diagnostics/video-report", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        trigger,
        url,
        dataSaver,
        ua: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
        stamp: BUILD_ID,
        confession,
        playProbe,
        ranges,
      }).slice(0, 8000),
    });
  } catch {
    // A radio that refuses the report is the same radio that refused the
    // video. Silence here is survival, not loss: the next session retries.
  }
}
