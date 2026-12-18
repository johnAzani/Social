/**
 * The sentences a pick can deserve.
 *
 * A phone's file picker is not a function call: it is another app, another
 * process, a permission prompt, and — for cloud-only photos — a download the
 * person never sees. Any of those can end with the browser holding nothing, and
 * for two rounds running the composer's answer to that was a bare `return`,
 * which on screen is indistinguishable from "the app ignored my tap".
 *
 * These are the words for each outcome. They live here, not inline, so a test
 * can hold them to two standards: they must not be silence, and they must name
 * the next tap. They are delivered through the sheet's persistent rose alert
 * (or a chat toast) rather than vanished in four seconds, because the diagnosis
 * has to survive long enough to be photographed and sent back.
 */

/** Extension → MIME, for the providers that hand back a File with `type: ""`.
 *  Deliberately short: only what this app accepts or must refuse by name. */
const EXT_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  avif: "image/avif",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  wav: "audio/wav",
  weba: "audio/webm",
  pdf: "application/pdf",
  zip: "application/zip",
  epub: "application/epub+zip",
};

/**
 * The MIME to believe for a picked file. A declared type always wins — the
 * browser's word is better than a guess from a name. An unknown name stays
 * UNKNOWN: inventing `image/*` for "mystery" would stage bytes the server then
 * refuses, one step later and one step quieter.
 */
export function sniffMime(file: { name?: string; type?: string }): string {
  const declared = (file.type || "").trim();
  if (declared) return declared;
  const name = file.name || "";
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) return "";
  return EXT_MIME[name.slice(dot + 1).toLowerCase()] || "";
}

/** How long a pick may go unanswered before the app concludes the picker lost
 *  it. Patient on purpose — browsing a gallery of four thousand photos is not a
 *  failure — but not infinite, because on some Android WebViews the gallery
 *  picker is an overlay in the same task: no visibilitychange, no focus, no
 *  change, no cancel. In that world a timer is the only witness there is. */
export const PICK_WATCHDOG_MS = 25_000;

/**
 * Which door photo picks go through.
 *
 * The APK's WebView shell appends "ElskuApp/<version>" to the user agent, and a
 * fixed APK also exposes window.ElskuBridge.filePickerVersion(). Absent that
 * bridge, the multi-select ferry is the silent one on that device class — a
 * RESULT_OK with empty data, a callback left dangling — while single-select
 * picks carry their URI in Intent data and arrive fine. So inside a bridge-less
 * APK, photos travel the single-select road: the same shape as the video input
 * that provably works on the reporting phone. Multi-select returns the moment a
 * bridge-carrying APK is installed. Browsers were never the broken party.
 */
export function imagePickShape(
  ua: string,
  bridge: { filePickerVersion?: () => number } | null | undefined
): "multi" | "single" {
  if (!/ElskuApp\//.test(ua || "")) return "multi";
  let version = 0;
  try {
    version = typeof bridge?.filePickerVersion === "function" ? Number(bridge.filePickerVersion()) || 0 : 0;
  } catch {
    version = 0;
  }
  return version >= 2 ? "multi" : "single";
}

export type PickIntent = "image" | "video" | "file";

const noun = (intent: PickIntent) => (intent === "image" ? "photo" : intent === "video" ? "video" : "file");

/** The picker opened, answered `change`, and held zero files. */
export function emptyPickMessage(intent: PickIntent): string {
  return (
    `The picker came back with no ${noun(intent)} in it. That usually means a ` +
    `permission was dismissed, or a cloud-only file never finished downloading. ` +
    `Allow it or pick from Gallery, and try again — nothing else here was touched.`
  );
}

/** The picker opened and answered NOTHING: no change, no cancel. */
export function silentPickMessage(intent: PickIntent): string {
  return (
    `The ${noun(intent)} picker opened but handed nothing back — the browser lost ` +
    `it mid-choose, which a low-memory phone does when another app needs the ` +
    `room. Your text is untouched: open the picker again, or pick from Gallery.`
  );
}

/** The handler itself failed while reading the pick. */
export function pickThrewMessage(intent: PickIntent, err: unknown): string {
  const why = err instanceof Error && err.message ? err.message : "the browser refused without saying why";
  return (
    `Reading that ${noun(intent)} failed (${why}). Nothing left this sheet and ` +
    `nothing was uploaded — try the ${noun(intent)} again, or a different one.`
  );
}
