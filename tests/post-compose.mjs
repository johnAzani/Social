// Regression coverage for the immersive Create Post composer and its unsaved-draft Back flow.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const appSource = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const { hasPostComposerDraft } = await import("../src/lib/post-composer.ts");

let passed = 0;
let failed = 0;
const check = (label, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ok  ${label}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL  ${label}\n        ${String(error?.message || error).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const blank = {
  content: "",
  communityId: "",
  mediaCount: 0,
  asideMediaCount: 0,
  pollOpen: false,
  pollOptions: ["", ""],
  hasVoicePreview: false,
  recording: false,
};

check("an untouched composer does not trigger a discard prompt", () => {
  assert.equal(hasPostComposerDraft(blank), false);
  assert.equal(hasPostComposerDraft({ ...blank, content: "  \n  ", pollOptions: [" ", ""] }), false);
});

check("text, community choice, media, poll, and voice work each count as a draft", () => {
  const drafts = [
    { ...blank, content: "hello" },
    { ...blank, communityId: "community-1" },
    { ...blank, mediaCount: 1 },
    { ...blank, asideMediaCount: 1 },
    { ...blank, pollOpen: true },
    { ...blank, pollOptions: ["Yes", ""] },
    { ...blank, hasVoicePreview: true },
    { ...blank, recording: true },
  ];
  for (const draft of drafts) assert.equal(hasPostComposerDraft(draft), true);
});

const composerStart = appSource.indexOf("{composerModalOpen && (");
assert.ok(composerStart >= 0, "Create Post composer render anchor must exist");
const formEnd = appSource.indexOf("</form>", composerStart);
assert.ok(formEnd > composerStart, "Create Post form must close");
const composer = appSource.slice(composerStart, formEnd);

check("Create Post is a true full-screen surface with its own scroll region and bottom dock", () => {
  assert.match(composer, /className="fixed inset-0 z-50 flex flex-col overscroll-contain bg-white text-zinc-900 dark:/);
  assert.match(composer, /aria-label="Create Post composer"/);
  assert.match(composer, /onClick=\{\(e\) => e\.stopPropagation\(\)\}/, "the full-screen root contains its own clicks");
  assert.match(composer, /data-post-composer-scroll className="[^"]*min-h-0 flex-1 overflow-y-auto/);
  assert.match(composer, /<footer\s+data-post-composer-dock/);
  assert.ok(!composer.includes("sm:max-w-lg"), "the former modal card must not return");
  assert.ok(!composer.includes("bg-black/75 flex items-end"), "the former backdrop sheet must not return");
});

check("Back follows the status composer discard-confirm pattern", () => {
  assert.match(composer, /aria-label="Back"/);
  assert.match(composer, /onClick=\{\(\) => void requestComposerClose\(\)\}/);
  const closeAt = appSource.indexOf("const requestComposerClose = async () => {");
  const closeEnd = appSource.indexOf("/** Fetch the just-published post", closeAt);
  assert.ok(closeAt >= 0 && closeEnd > closeAt);
  const close = appSource.slice(closeAt, closeEnd);
  assert.match(close, /hasPostComposerDraft\(/);
  assert.match(close, /title: "Discard this post\?"/);
  assert.match(close, /confirmLabel: "Discard"/);
  assert.match(close, /cancelLabel: "Keep editing"/);
  assert.match(close, /if \(!ok\) return/);
  assert.match(close, /if \(posting \|\| voiceBusy\) return/);
});

check("discard releases staged media, voice previews, and an active microphone take", () => {
  const discardAt = appSource.indexOf("const discardComposerDraft = () => {");
  const discardEnd = appSource.indexOf("const requestComposerClose", discardAt);
  assert.ok(discardAt >= 0 && discardEnd > discardAt);
  const discard = appSource.slice(discardAt, discardEnd);
  assert.match(discard, /discardedVoiceRecordersRef\.current\.add\(recorder\)/);
  assert.match(discard, /recorder\.stop\(\)/);
  assert.match(discard, /URL\.revokeObjectURL\(voicePreview\.url\)/);
  assert.match(discard, /setComposerText\(""\)/);
  assert.match(discard, /setPollOptions\(\["", ""\]\)/);
  const stop = appSource.slice(appSource.indexOf("mr.onstop = () => {"), appSource.indexOf("\n      };", appSource.indexOf("mr.onstop = () => {")));
  assert.match(stop, /discardedVoiceRecordersRef\.current\.has\(mr\)/);
  assert.ok(stop.indexOf("discardedVoiceRecordersRef.current.has(mr)") < stop.indexOf("setVoicePreview"), "a discarded recording must not reappear as a preview");
});

check("the full-screen layout keeps the post-specific creation tools and diagnostics", () => {
  for (const marker of [
    "hashtag",
    "composerUploadError",
    "<AttachmentPreview",
    "MAX_CAROUSEL_SLIDES",
    "toggleVoiceRecord",
    "showPollBuilder",
    "queuedPosts",
    "retryOfflinePost",
    "handleCreatePost",
    "data-build-stamp",
    "/diagnostics/video",
  ]) {
    assert.ok(composer.includes(marker), `missing existing post flow: ${marker}`);
  }
  assert.match(appSource, /queueOfflinePost\(/, "offline posting must remain wired through the queue");
});

console.log(`\n${passed}/${passed + failed} post-compose checks passed`);
if (failed) process.exit(1);
