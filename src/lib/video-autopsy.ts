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
  trigger: "stall" | "error" | "tapped-no-play" | "autoplay-refused" | "playing-no-frame",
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
