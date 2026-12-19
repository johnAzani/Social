/**
 * Are we inside the Elsku APK's WebView shell?
 *
 * Two phones, both wearing `ElskuApp/1.5.0` in their agent — a CPH2217 on
 * Android 13 and an SM-N960U1 on Android 10 — reported the same disease in
 * their own measurements: the video element visible (`opacity: "1"`,
 * `visibility: "visible"`), ready (`readyState: 4`), playing, audible, its
 * `loadedmetadata` delivered and its frames presented… and the rectangle it
 * occupied stayed black. The clip itself was H.264, 1,648,543 bytes of
 * `ftyp isom/iso2`, measured by ffprobe on a runner: the format every paint
 * path trusts.
 *
 * That leaves the one thing a page cannot see and cannot accuse: the WebView
 * composites video on a hardware overlay of its own, and when that overlay
 * lies, every measurement available to JavaScript says the picture is fine.
 * So the shell gets a presenter that does not depend on the overlay at all — a
 * canvas, proved pixel by pixel — and a door back to the phone's own player,
 * because a cure the person cannot refuse is not a cure.
 *
 * Safe on the server: no window, no navigator, no opinion.
 */
export function inAppShell(nav?: { userAgent?: string }): boolean {
  try {
    const w =
      typeof window === "undefined"
        ? undefined
        : (window as unknown as Record<string, unknown>);
    // The APK injects its bridges; either one is proof enough.
    if (w && (w.ElskuBridge || w.AndroidPush)) return true;
    const n = nav || (typeof navigator === "undefined" ? undefined : navigator);
    const ua = (n && n.userAgent) || "";
    return /ElskuApp\//.test(ua);
  } catch {
    return false;
  }
}

/** Where the person's choice of presenter is remembered between visits. */
export const PRESENTER_KEY = "elsku.video-presenter";

type WebStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

/**
 * The stores, reached through `window`. A bare `localStorage` is a
 * ReferenceError in any environment that installs a window without installing
 * the globals that shadow it — the DOM harness does exactly that, and a
 * swallowed error there meant a choice the person made was quietly forgotten,
 * which is the one thing this app promises never to do.
 */
function store(kind: "localStorage" | "sessionStorage"): WebStore | null {
  try {
    const w =
      typeof window === "undefined"
        ? undefined
        : (window as unknown as Record<string, unknown>);
    const throughWindow = w ? (w[kind] as WebStore | undefined) : undefined;
    if (throughWindow) return throughWindow;
    if (kind === "localStorage") return typeof localStorage === "undefined" ? null : localStorage;
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/**
 * The person's own verdict, if they have given one. `"native"` means they
 * handed the picture back to their phone's player; an empty answer means no
 * opinion yet, which is not the same as consent.
 */
export function presenterPreference(): "" | "native" | "canvas" {
  const session = store("sessionStorage");
  const local = store("localStorage");
  const v = (session && session.getItem(PRESENTER_KEY)) || (local && local.getItem(PRESENTER_KEY)) || "";
  return v === "native" || v === "canvas" ? v : "";
}

export function rememberPresenter(choice: "native" | "canvas"): void {
  const local = store("localStorage");
  if (!local) return;
  try {
    local.setItem(PRESENTER_KEY, choice);
  } catch {
    /* a store that refuses is a store that forgets; the choice still applies now */
  }
}

/**
 * Set a one-shot session note. True for the caller that set it, false for every
 * later one — so an evidence note is sent once a session rather than once a
 * scroll, and the inbox stays for evidence instead of noise.
 */
export function noteOnce(key: string): boolean {
  const session = store("sessionStorage");
  if (!session) return true;
  try {
    if (session.getItem(key)) return false;
    session.setItem(key, "1");
    return true;
  } catch {
    return true;
  }
}
