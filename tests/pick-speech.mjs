/**
 * "It still did not work. I have clicked to select the photo but no preview."
 *
 * Screenshot: the Create Post sheet, open, textarea empty, icon row intact — and
 * no preview row AND no rose alert AND no toast. Every failure mode fixed in the
 * two previous rounds leaves words on that sheet: a photo the browser cannot
 * decode prints a sentence (r199), a wrong-kind or over-cap pick prints a rose
 * alert, a full carousel prints a toast. A stall in compression can no longer
 * hide the photo at all, because r200 stages the original bytes before any
 * canvas. A stale tab reloads itself on returning to the foreground.
 *
 * So by elimination the pick never reached staging, and the app's answer was
 * NOTHING. There are exactly three ways that happens on a phone, and all three
 * used to end in a bare `return`:
 *
 *   const picked = Array.from(e.target.files || []);
 *   e.target.value = "";
 *   if (!picked.length) return;          // ← the picker handed back nothing
 *
 * 1. The system picker opens and hands back an EMPTY FileList: a permission
 *    prompt dismissed, a cloud-only photo that failed to materialise, a
 *    content:// URI the WebView could not read. Chrome fires `change` with zero
 *    files; the handler returns; the person stares at an unchanged sheet.
 * 2. The picker opens and fires NEITHER `change` NOR `cancel` — the renderer
 *    process died mid-choose on a low-memory device, or the browser swallowed
 *    the result. The person returns to a sheet that pretends nothing happened.
 * 3. The picker hands back a File whose `type` is the empty string — several
 *    Android file providers do exactly this — and the family check reads "" as
 *    "not an image" and refuses. (That one at least speaks; the other two are
 *    the silence in the screenshot.)
 *
 * And a fourth seam with the same shape: anything that THROWS inside the handler
 * becomes a rejected promise on an async event handler, which is also silence.
 *
 * So this suite pins a pick path in which every outcome has a sentence, and the
 * sentence lands in the sheet's own rose alert — the one element that PERSISTS
 * on screen, so the next screenshot a person takes carries the diagnosis in it.
 * Toasts evaporate before a thumb reaches the button; the alert waits.
 *
 * Run: npm run test:pick-speech   (no server needed)
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const appSource = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const chatSource = readFileSync(new URL("../src/components/WhatsAppChat.tsx", import.meta.url), "utf8");

let passed = 0;
let failed = 0;
const check = async (label, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${String(err && err.message).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const { createDom } = await import("./lib/dom.mjs");
await createDom();

let mod = null;
try {
  mod = await import("../src/lib/pick-speech.ts");
} catch (err) {
  mod = { importError: err };
}

const slice = (src, from, to) => {
  const i = src.indexOf(from);
  assert.ok(i >= 0, `anchor not found: ${from}`);
  const j = to ? src.indexOf(to, i) : -1;
  return src.slice(i, j > 0 ? j : undefined);
};
const pick = slice(appSource, "const handlePickComposerFile = async (", "\n  const togglePollBuilder");
const publish = slice(appSource, "const handleCreatePost = async (", "\n  const handleInteract");
const attach = slice(chatSource, "const handleAttach = async (", "\n  const clearRecInterval");

console.log("\nA pick that always says what happened\n");

// ── sniffing a typeless File ────────────────────────────────────────────────
await check("a File with no MIME is read by its name, not refused as unknown", async () => {
  assert.ok(mod && !mod.importError, `pick-speech.ts must import: ${mod?.importError?.message}`);
  const { sniffMime } = mod;
  assert.equal(sniffMime({ name: "IMG_2041.jpg", type: "" }), "image/jpeg");
  assert.equal(sniffMime({ name: "IMG_2041.jpeg", type: "" }), "image/jpeg");
  assert.equal(sniffMime({ name: "shot.png", type: "" }), "image/png");
  assert.equal(sniffMime({ name: "clip.mp4", type: "" }), "video/mp4");
  assert.equal(sniffMime({ name: "note.mp3", type: "" }), "audio/mpeg");
});

await check("HEIC by name is still named HEIC, so the refusal can say HEIC", async () => {
  const { sniffMime } = mod;
  assert.equal(sniffMime({ name: "IMG_0001.HEIC", type: "" }), "image/heic");
  assert.equal(sniffMime({ name: "IMG_0001.heif", type: "" }), "image/heif");
});

await check("a declared MIME wins; an unknown name stays unknown", async () => {
  const { sniffMime } = mod;
  assert.equal(sniffMime({ name: "x.jpg", type: "image/png" }), "image/png", "the browser's word beats the extension");
  assert.equal(sniffMime({ name: "mystery", type: "" }), "", "unknown must stay unknown, not become image/*");
});

// ── the sentences ───────────────────────────────────────────────────────────
await check("an empty picker has a sentence, and it offers the next tap", async () => {
  const { emptyPickMessage } = mod;
  const msg = emptyPickMessage("image");
  assert.ok(typeof msg === "string" && msg.length > 20, "silence is the bug");
  assert.match(msg, /picker|Gallery|try/i, "and it says what to do next");
});

await check("a picker that answered neither change nor cancel has a sentence", async () => {
  const { silentPickMessage } = mod;
  const msg = silentPickMessage("image");
  assert.ok(typeof msg === "string" && msg.length > 20);
  assert.match(msg, /try|again|Gallery/i);
});

await check("a throw inside the pick has a sentence that keeps the sheet", async () => {
  const { pickThrewMessage } = mod;
  const msg = pickThrewMessage("image", new Error("boom"));
  assert.ok(typeof msg === "string" && msg.length > 20);
  assert.match(msg, /try|again/i);
});

// ── the composer wires them ─────────────────────────────────────────────────
await check("an empty FileList is spoken in the sheet, not returned in silence", async () => {
  const at = pick.indexOf("if (!picked.length) {");
  assert.ok(at !== -1, "the empty-pick branch must exist as a branch, not a bare return");
  const block = pick.slice(at, at + 900);
  assert.match(block, /setComposerUploadError\(emptyPickMessage\(intent\)\)/, `the empty branch must speak; got:\n${block.slice(0, 300)}`);
  assert.ok(!/if \(!picked\.length\) return;/.test(pick), "the bare silent return must be gone");
});

await check("the pick is wrapped so a throw cannot be silence", async () => {
  assert.match(pick, /pickThrewMessage\(intent, err\)/, "the catch must speak");
  const catchAt = pick.indexOf("pickThrewMessage(intent, err)");
  const throwAt = pick.indexOf("try {");
  assert.ok(throwAt !== -1 && throwAt < catchAt, "inside a try, in the pick handler");
});

await check("a typeless File is sniffed before the family check refuses it", async () => {
  const badAt = pick.indexOf("const bad = picked.find");
  assert.ok(badAt !== -1, "the family check still exists");
  const badLine = pick.slice(badAt, badAt + 140);
  assert.match(badLine, /sniffMime\(/, `the family check must read the sniffed MIME; got:\n${badLine}`);
});

await check("a picker that answers neither change nor cancel is noticed on return", async () => {
  // Chrome fires `cancel` when the person backs out; that is a choice, not a
  // failure, and must stay silent. Anything else that leaves the foreground and
  // comes back with no event at all is the renderer having died mid-choose.
  assert.match(appSource, /addEventListener\("cancel"/, "a deliberate cancel is recorded, and stays quiet");
  assert.match(appSource, /silentPickMessage\(/, "and the un-answered pick speaks on return");
  // Anchored on the foreground effect itself: the watchdog above also speaks
  // silentPickMessage, and anchoring on the sentence landed in the wrong block.
  const fg = slice(appSource, "const onReturn = () => {", "\n  const handleCreatePost");
  assert.match(fg.slice(0, 1200), /visibilitychange|"focus"/, "noticed on returning to the foreground");
});

await check("chat's picker gets the same voice", async () => {
  assert.ok(!/if \(!picked\.length \|\| !activeConvId\) return;/.test(attach), "chat's bare silent return must be gone");
  assert.match(attach, /emptyPickMessage\(/, "an empty pick speaks in chat too");
});

await check("the sentence lands where a screenshot will catch it", async () => {
  // The rose alert at the top of the sheet persists until the next action; a
  // toast is gone in four seconds. The diagnosis has to survive long enough to
  // be photographed.
  const alertAt = appSource.indexOf("{composerUploadError && (");
  assert.ok(alertAt !== -1);
  const inputsAt = appSource.indexOf("ref={imageInputRef}");
  assert.ok(alertAt < inputsAt, "the alert renders inside the sheet, above the picker controls");
});

// ── the overlay picker: no change, no cancel, no visibility event ──────────
await check("a picker that drops the result inside an overlay is caught by a watchdog", async () => {
  // The screenshot pair that proved this: a video (single, concrete accept)
  // staged perfectly while a photo (wildcard accept + multiple) left the sheet
  // untouched on build 6e3a389 - no preview AND no rose alert. Some Android
  // WebViews draw the gallery picker as an overlay in the same task: the page
  // never goes hidden, so neither visibilitychange nor focus fires, and a
  // picker that drops the result leaves NO event at all. Only a timer witnesses
  // that world.
  assert.ok(mod && mod.PICK_WATCHDOG_MS >= 10_000, `the watchdog must exist and be patient (>=10s), got ${mod?.PICK_WATCHDOG_MS}`);
  const at = appSource.indexOf("const watchPick = ");
  assert.ok(at !== -1, "watchPick must exist: the watchdog lives where the pick starts");
  const block = appSource.slice(at, at + 1600);
  const openAt = appSource.indexOf("const openPick = ");
  assert.match(appSource.slice(openAt, openAt + 400), /watchPick\(intent\)/, "openPick must arm it");
  assert.match(block, /setTimeout\(/, "openPick must start the watchdog");
  assert.match(block, /silentPickMessage\(pick\.intent\)/, "and speak when it fires");
  assert.match(block, /setPickFallback\(pick\.intent\)/, "and offer the way around it");
  // A pick that answers must disarm it, or a slow gallery gets scolded mid-choose.
  assert.match(pick, /answerPick\(\)/, "the handler disarms the watchdog the moment bytes arrive");
});

await check("the fallback photo input has the shape that works on the broken device", async () => {
  // The video input - concrete accept, single - staged on the very device where
  // the wildcard+multiple image input went silent. The fallback is deliberately
  // that shape: one photo, named formats, no multi-select UI to drop.
  const at = appSource.indexOf("ref={singleImageInputRef}");
  assert.ok(at !== -1, "a single-photo input must exist");
  const block = appSource.slice(at, at + 300);
  assert.match(block, /accept="image\/jpeg,image\/png,image\/webp,image\/gif"/, "concrete formats, not a wildcard");
  assert.ok(!/multiple/.test(block), "and single: the multi-select picker is the one that dropped the result");
});

await check("the alert offers the fallback as a button, not as an apology", async () => {
  const at = appSource.indexOf("{composerUploadError && (");
  const block = appSource.slice(at, at + 1600);
  assert.match(block, /pickFallback === "image"/, "the offer rides the persistent alert");
  assert.match(block, /Pick one photo instead/, "in words a thumb can act on");
  assert.match(block, /pickFallback === "video"/, "and video gets its own way back");
});

await check("a late success clears the offer and the sentence", async () => {
  const flushAt = pick.indexOf("setComposerMediaList((cur) => [...cur, ...staged])");
  assert.ok(flushAt !== -1);
  const block = pick.slice(flushAt, flushAt + 400);
  assert.match(block, /setPickFallback\(null\)/, "staging a photo retires the fallback offer");
  assert.match(block, /setComposerUploadError\(""/, "and the sentence that came with it");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} pick-speech checks passed\nPICK SPEECH BROKEN`
    : `\n${passed}/${passed + failed} pick-speech checks passed\nPICK SPEECH VERIFIED`
);
process.exit(failed ? 1 : 0);
