# Device Knowledge — locked in, paid for, not to be relearned

> "It is now working. Please always know all this things so I don't waste my
> time." — the user, the day multi-photo picks finally staged on device
> (2026-12-18, build `5a32dbc`, APK 1.5.0, composer showing "2 of 7 photos").

Read this **before touching**: the photo/video picker, media previews, the APK
bridge, the update dialog, or any upload path. Every line below cost a
user-reported round. `tests/apk-bridge.mjs` pins the mechanical half of these
rules and pins the existence of this document; deleting either fails CI.

---

## 0. The eyes open first — every round, before anything else

> "Always look at the report from the inbox, your eyes in the app, on every
> ping. Lock it in, never forget." — the user, 2026-12-19.

The app writes down what happens to it on real phones, and GitHub is the one
channel this sandbox can read. So **no round begins with a theory**. It begins
by opening the eyes, in this order:

```bash
gh issue view 341 --json comments --jq '.comments[-1].body'   # video autopsies
gh issue view 357 --json comments --jq '.comments[-1].body'   # app pulse digest
gh run list --workflow=diagnostics-inbox.yml --limit 3 \
  --json databaseId,event,status,conclusion,headSha,createdAt
gh api repos/johnAzani/Social/check-runs/<job-id>/annotations  # what the courier saw
```

- **#341 "Device diagnostics inbox"** — the media stage's own confessions:
  every stall, error, refused play, blind paint and tap that never became
  playback, with the clip, the build id, the UA, the range checks and the
  event trail. This is where five rounds of black video were diagnosed.
- **#357 "App pulse diary (auto-lifted)"** — the app-wide digest: counts by
  kind, then the loud ones (`error`, `rejection`, `net`, `http`, `slow`), then
  the moments (feed, post, upload, pay, withdraw, media, view).
- **The courier's annotations** — what the lift itself saw, including
  `reports=N`, `fetch attempt=N code=…` and `nothing new in the pulse since
  the last lift`. An empty diary is itself a finding: it means no phone has
  shipped a batch, which is a statement about the probe, not about the app.

Then, and only then, decide the round. Three laws follow from this:

1. **A report outranks a theory.** If the inbox names a disease, that disease
   is the round's target — no speculative fix first (r204).
2. **Silence is a finding, not a shrug.** An inbox that stops speaking while
   phones keep using the app means the eyes closed. Find out why before
   anything else. That is exactly how §23 was found.
3. **Every round lifts.** Every merge appends to `docs/PROGRESS.md`, and the
   courier watches that path, so each round's merge triggers a fresh lift —
   the cron is load-skipped by GitHub often enough that the timer alone left
   the diary hours stale. A round that edits the workflow lifts twice.

`tests/app-pulse.mjs` pins the ritual: this section, the two issue numbers, the
every-round trigger path, and the probe's ungated install. Deleting any of
them fails CI, which is what "never forget" means in a repository.

---

## 1. The device truth

- The reporting device runs the **Android APK WebView shell**, not a plain
  browser. Its user agent carries `ElskuApp/<version>`. Picker behaviour is
  therefore `MainActivity.onShowFileChooser` + `onActivityResult` ferrying URIs
  into the WebView, plus whatever the OEM gallery does — browser-side theory
  alone looked at the wrong machine for four rounds.
- **Confirmed working on device, 2026-12-18:** multi-select photo picks stage
  multiple thumbnails ("2 of 7 photos — the photo icon adds more") on build
  `5a32dbc` / APK 1.5.0 (versionCode 7, bridge v2). The six-round picker war is
  closed. Do not reopen it.
- **The video path was never broken.** Single-select inputs carry their URI in
  `Intent.getData()` and arrive fine; the photo input is the multi-select one.
  Keep video untouched.
- Every screenshot must identify its own build: the composer renders
  `data-build-stamp` (working on device since r203). Stamps self-date shots — a
  "new" screenshot without a new stamp is a re-send.

## 2. Picker ferry semantics (`android-apk/.../MainActivity.java`)

- **Every path out of the picker must answer `filePathCallback`**: success with
  URIs, cancel with null, failure with null. A path that returns without
  answering is silence for ever — no change event, no cancel event, nothing.
  This single fact was the bug for five rounds. The three silent paths, all
  fixed in r205:
  1. the `catch` around `startActivityForResult(params.createIntent())`
     returned false **without answering the callback**;
  2. `RESULT_OK` with empty data (what a misbehaving OEM gallery returns for
     `EXTRA_ALLOW_MULTIPLE`) parsed to null, and the WebView turns a null
     callback into a silent cancel — now: read `clipData` items, then
     `data.getData()`, and if still empty tell the page;
  3. an activity recreated while the picker was up found `filePathCallback`
     null and dropped the result — now it reports empty instead of swallowing.
- When a pick dies in transit the ferry calls `window.__elskuPickEmpty()` via
  `evaluateJavascript`; the composer hears it as a persistent rose alert plus
  the single-photo offer. Silence is never an acceptable outcome.
- `ElskuBridge.filePickerVersion()` is the ferry's behaviour generation (2 as
  of r205). **Bump it whenever ferry behaviour changes** — the web half gates
  on it.

## 3. Web gating rules

- Gate media behaviour on **capability, never on version strings**:
  `imagePickShape(ua, bridge)` in `src/lib/pick-speech.ts` — no `ElskuApp/` in
  the UA → multi; bridge `filePickerVersion()` ≥ 2 → multi; older bridge-less
  APK → single (the shape that provably works today).
- **Never gate photos behind an APK update.** Already-installed old APKs must
  degrade to a path that works now. Capability gate ≠ update-prompt gate (see
  §5) — confusing the two shipped a fixed bridge under an unchanged version.
- React `onCancel` on `<input type="file">` **never fires** — bind `cancel`
  natively. `visibilitychange` fires on `document`, not `window` (dispatch on
  `dom.window.document` in tests).
- An overlay picker world fires no focus/blur/visibility event at all; that is
  why r203 added the 25 s pick watchdog and the single-photo fallback instead
  of trusting return-events.

## 4. Speech rules (non-negotiable)

- **Every pick outcome speaks in persistent on-screen words** — the composer's
  rose alert, never a toast, never a silent blank preview. A preview shows the
  real photo or says in words why it cannot.
- Refusals (too large, wrong type, undecodable bytes) say why, in words, on
  screen, and **keep the staged pick** — never remove staged media behind the
  person's back, never silently lose user data.
- Watchdog: if neither change nor cancel arrives within `PICK_WATCHDOG_MS`
  (25 000), speak the fallback ("Pick one photo instead…").
- Fixes stay **backward compatible**, and are verified fail-first: write the
  check, watch it go RED with the sentence that names the bug, then fix to
  GREEN — against a real production server (`npm run build` + `next start`),
  not markup alone.

## 5. Update-dialog locked rules ("always bring up the update in that apk")

- The update prompt **must always come up** when a newer APK exists. The user
  locked this in; forgetting it once already shipped a silent fix.
- **Any APK change bumps `versionCode` AND `versionName` in BOTH
  `android-apk/app/build.gradle` and `src/lib/appConfig.ts`**, together, tag
  `android-v<versionName>` (`test:apk-contract` enforces the pairing). Installs
  compare versions and *equal is silent* — an unchanged version is an
  inaudible release. Never again reason "no bump needed because the gate is
  capability-based": that applies to the capability gate only.
- The dialog gate stays **strictly `running < published`** — never `<=`, which
  would hide an update from the very build that needs it.
- "Later" dismissal stays **`sessionStorage`-scoped** so every new session
  brings the update back up. `localStorage` would bury a security fix under
  one impatient tap, for ever.
- `src/generated/app-update.json` is a canary: `{available:false}` in git; the
  deploy step **"Bake APK availability canary"** writes the true value after
  the tagged release asset exists. Consequently **the first deploy run after a
  version bump fails at that step by design** (the race guard refuses to bake a
  stale canary); `build-apk` then publishes the release and the next deploy run
  succeeds. One red run is expected, not a regression — check *which step*
  failed before reacting.

## 6. Verification method

- Fail-first, always: RED with the naming sentence, then GREEN.
- Verify against a real production build/server. **`.next` and `/tmp` do not
  survive round boundaries** — rebuild (`npm run build`) before `next start`
  every round; regenerate `/tmp` battery lists from `pr-checks.yml`.
- When device behaviour is unknown and prior instruments saw nothing: ship a
  minimal self-reporting instrument (`/diagnostics/pick`) and ask for **ONE
  screenshot**. No speculative composer fix first. Four rounds of reasoned
  fixes without device confirmation were rejected as a method; the instrument
  plus one screenshot ended the war.
- Suite map: `tests/apk-bridge.mjs` (ferry + gating + update rules + this doc),
  `tests/pick-speech.mjs` (speech/watchdog), `tests/pick-probe.mjs` (probe
  page), `tests/stale-shell.mjs` (stale shell + build stamp),
  `tests/image-preview.mjs`, `tests/preview-decode.mjs`,
  `tests/composer-preview.mjs` (do not append — new concern, new suite file).

## 7. Dead ends — do not retry

- Service-worker stale-HTML pinning, stale tabs, broken input wiring, and
  "overlay pickers fire focus/visibility events" as explanations (r201 ruled
  them out; the ferry was the disease).
- Reading raw GitHub workflow logs from this sandbox (EOF from the log host);
  use check-runs, `gh run list --json status,conclusion`, the jobs API, and the
  Releases API instead.
- `git reset --hard`; JSON imports in ESM; a named `ImageCropModal` import;
  `/tmp` scratch importing the tsx-loader; `assert.equal(node, null)` on DOM
  nodes (OOMs — use `assert.ok(!node, …)`).
- Re-investigating why photos failed before r205. The answer is §2. It was
  confirmed on device. It is finished.

## 8. Videos load instantly: the frame travels with the post

- A video's first paint in any feed is a preview OF the video, exactly like a
  photo's: at pick time `readMediaGeometry` SEEKS the staged clip and measures
  colour plus the 24px blur-up into the same ledger columns photos use. The
  seek runs on bytes the phone already holds; no radio involved.
- The frame is the MIDDLE of the clip (`representativeVideoTime`, one exported
  formula): the starting frame is a title page — intro cards, logo slabs, black
  fades — and a phone staged one and said, correctly, "the starting frame is
  not looking good." Halfway in is almost always the content.
- Every surface that shows a still (feed stage, viewer, the composer's staged
  card) parks the paused element on that same middle frame once metadata lands,
  and the FIRST play rewinds to the top: a face is a face, not a surprise
  start. A pause-and-resume mid-clip afterwards is the person's own business.
- The 8 s guard (`VIDEO_FRAME_TIMEOUT_MS`) resolves with what it has: a clip
  that never seeks costs a skeleton, never a post and never a hung publish.
- Posts that predate the measurement heal themselves: the first time a bare
  stage decodes a frame, the OWNER's device posts the measured frame to
  `/api/media/placeholder`, which fills every empty copy (media_assets, posts,
  post_media, messages, stories). Uploader-only (403 else), empty-only (a later
  frame never overwrites a sooner one), once per stage. Viewers never write.
- Playback stays tap-to-play. `preload` is ALWAYS "metadata", including in
  data saver: the metadata is kilobytes that buy the frame, the duration and
  VISIBLE controls; the megabytes wait for the tap, which is what "manual
  play" always meant. The probe proved the cost of starving it: a data-saver
  phone sat a blind blur for thirty-two minutes with invisible controls while
  an unstarved element on the same phone readied in 47ms. Pinned by
  `tests/video-instant.mjs` (in CI): "data saver starves the megabytes, never
  the metadata."

## 9. Videos play only if the server speaks Range

- "The video is not playing", from a phone whose feed box sat wearing its blur
  placeholder twenty seconds in: the media route answered EVERY request, ranged
  or not, with 200 and the whole body — no Accept-Ranges, no 206, no
  Content-Range. Photos never notice; a video player asks for the byte ranges
  holding the MP4's metadata atom (often at the TAIL of a phone recording) and
  waits for ever — or never starts — when the server cannot answer.
- `/api/media/[id]` now answers: Accept-Ranges on every response, 206 with exact
  Content-Range and byte-exact slices for head/tail/open-ended ranges, 416 with
  `bytes */size` for impossible ones. A ranged answer allocates only its slice.
- Content-Length is NOT the contract and must not be pinned: an HTTP/1.1 server
  may transfer-chunk a route response, where the header is illegal and dropped.
  Content-Range plus the bytes themselves are the contract; the transfer
  encoding belongs to the runtime. (A stream body also loses the header on
  Node — which is why whole GETs buffer exactly as they always have.)
- A video the radio still cannot deliver must say so: PostMedia's stage shows
  persistent rose words and a Try-again tap on the element's error event.
  Silence plus a dead tap is the old disease. Pinned by tests/media-range.mjs
  (live) and tests/video-instant.mjs (dom).
- A stall that is not (yet) an error is still silence: after VIDEO_STALL_MS
  (20 s) without metadata the stage says "Still loading…" and hands over a link
  to /diagnostics/video — the probe page that asks for the clip exactly the
  ways the feed does (head range, tail range, cache-busted range, two live
  elements with every event written down). The APK shell has no address bar:
  that link is the only door to the instrument, and one screenshot of the probe
  is the whole diagnosis. Never guess across the sandbox/device boundary again.

---

*History: rounds r192–r206 fought this war; r207 (2026-12-18) recorded the
device confirmation and consolidated the knowledge here. Round-by-round detail
lives in `docs/PROGRESS.md`.*
## 10. The feed plays like the big apps: muted, in view, no tap asked

Every big feed (TikTok, Instagram, Reels, X) starts a video **muted** the
moment it enters the view, pauses it when it scrolls away, and leaves the
sound one tap away. Muted playback is the one flavour of play() no
Chrome-family WebView may refuse — it needs no user gesture anywhere Chrome's
autoplay policy runs. Our old tap-to-play gate was OUR choice, not the
platform's: it turned any WebView quirk around gestured play() into a black
box that said nothing. Since r215 the stage:

- starts muted by itself at ≥60% visibility (IntersectionObserver),
- pauses when it leaves the view (the radio is never spent behind your back),
- plays WITH SOUND on a tap of a paused stage; a tap of a playing stage pauses,
- wears a speaker glyph (data-media-sound) that lifts or returns the mute
  without pausing,
- keeps the tap gate ONLY where the person chose it: Settings → Data Saver
  literally promises "Manual Play", so dataSaver disables autoplay.

Two new zero-tap confessions close the black-box silence for good:
`autoplay-refused` (the WebView names its refusal of even muted playback) and
`playing-no-frame` ("playing" fires but requestVideoFrameCallback never paints
— sound maybe, picture never; the exact disease six screenshots carried).

## 11. The courier must be born intact, and run on main

The zero-tap inbox (.github/workflows/diagnostics-inbox.yml) was dead on
arrival in r214: it was generated by a Python f-string, which ate one brace
pair of `${{ github.token }}`, leaving `${ github.token }` — an invalid
expression GitHub never queues, silently, with the workflow still listed
"active". A schedule that never ran looks exactly like a device that never
reported. Laws born of it:

- generate workflow YAML with plain strings or doubled braces; pin
  `${{ github.token }}` in tests/video-autopsy.mjs,
- a schedule proves nothing until a RUN exists: `gh run list --workflow
  diagnostics-inbox.yml`; the workflow now also fires on push-to-main of its
  own file so a merge proves the loop immediately,
- the sandbox cannot reach elsuku.com or the workers.dev host at all
  (outbound allowlist); GitHub is the ONLY channel — never design evidence
  that needs a direct curl to production.
## 12. The first zero-tap testimony, and how to read it

Issue #341 "Device diagnostics inbox" holds the first reports the phones sent
with no tap and no screenshot (2026-12-18, two different devices, same clip).
How they read:

- `ranges` all 206 with exact Content-Range ⇒ server, edge and radio acquitted
  again; never suspect the bytes first.
- `opacity: 1, visibility: visible` + `tapAudit` naming the stage div ⇒ no
  overlay stole the finger; a tapAudit of "nothing" means the stage centre was
  simply off-screen when the report fired.
- `readyState 4` + `paused: true` + `currentTime` at the parked middle ⇒ the
  element held a frame and sat still: nothing had asked it to play.
- The event ring is the story: `tap, tap, tap` with NO playing after them,
  then `playProbe accepted, playing` ⇒ the clip plays the instant anything
  calls play(); the old build's stage tap armed only the autopsy, playback
  lived on the thin native control bar. That is the exact gap muted autoplay
  (r215) closes — the big apps play on sight, and so do we now.
- `build:` stamps which shell the phone ran. A report can arrive from an OLD
  shell (service-worker lag): check the stamp against the deploy sha before
  believing a report describes the current build.
- Two devices in one inbox means a behaviour disease, not a phone disease.

Courier birth defects, fixed and pinned: an f-string ate `${{ github.token }}`
(schedule never queued); `gh issue create` has no `--json` flag (parse the URL
tail); without a checkout gh needs `--repo "$GITHUB_REPOSITORY"` on every
issue call; a 30 s curl cap turned a slow D1 wake into a silent zero (now two
60 s attempts at elsku.com only — the workers.dev subdomain times out from
runners, kora.social is dead in DNS, both kept only in the probe table).
Multiline ::notice never registered; percent-encode (%0A) into one line.
Run logs are UNREADABLE from the sandbox (results-receiver host outside the
allowlist): annotations and the inbox issue are the only diaries.
## 13. The black cover: sound yes, picture no — three diseases, one screenshot

"I hear the video playing but the black is covering it." Audio runs, the
element says playing, a black sheet sits over the picture. The page can see
two of the three flavours; the third it can only apologise for:

1. **decoder-silent**: no frame is ever presented. Detect via
   requestVideoFrameCallback silence over the grace window.
2. **decoder-black**: frames ARE presented, but a 16x16 canvas read-back of
   the decoder output is uniform night (mean luminance < 6, spread < 6).
   "dark-varied" (dark but structured) is a genuinely dark scene — NOT a
   disease; never accuse it.
3. **compositor-blind**: canvas painted, screen black. No page can observe
   the screen. The standing apology is the layer nudge every video wears
   (`transform: translateZ(0)`), which forces a composite layer of its own
   and skips the WebView bug where a video inside a rounded, overflow-hidden
   ancestor composites as a black sheet.

All three report as trigger `playing-blind`, and the confession now carries
the three eyes that see past the screen: `rVFC` (yes/no), `frames`
(getVideoPlaybackQuality counters), `paint` (black/dark-varied/painted/
tainted/none), plus `codec` — the FourCC (hvc1/hev1/av01/avc1/mp4v/vp09)
sniffed from ranged reads of both ends of the file, because moov sits where
the phone parked it. hvc1/hev1 (HEVC, Oppo's recorder loves it) is the prime
suspect for decoder-black on WebViews without the hardware path.

When blindness fires the stage SPEAKS (data-media-blind): "Sound yes, picture
no…" with three doors — Open in another player (target _blank), Save the file
(download), Try repaint (fresh element, fresh layer, checks re-armed). Words
plus doors, never a spinner, never silence.

Prevention lives at the camera: a clip recorded with HEVC/"high efficiency"
on is a clip some WebViews can only hear. Until upload-time transcoding
exists, the owner-side warning at compose time is the next round's job.

## 14. Cron is a maybe; the push trigger is the promise

GitHub's */15 schedule revived once (23:54Z) and then went quiet for hours
under load — schedules are best-effort. The courier therefore also runs on
push-to-main of its own file, so EVERY merge proves the lift end to end. Keep
touching the workflow comment on rounds that ship device-side changes. Run
logs remain unreadable from the sandbox (results-receiver outside the
allowlist); annotations (single-line, percent-encoded) and the inbox issue are
the only diaries.
## 15. The cure: every clip becomes H.264, and the canvas paints what GPUs refuse

The black cover's final form: HEVC (hvc1/hev1, the phone recorder's "high
efficiency" format) decodes for the canvas and the ears, and the WebView's
hardware paint path composites a black sheet. Two cures, shipped together:

1. **Server-side conversion** (.github/workflows/media-transcode.yml, hourly
   cron + push-on-own-file): lists video assets whose codec is not avc1 and
   whose key is not in media_transcoded, pulls each from R2 through wrangler,
   re-encodes with `ffmpeg -c:v libx264 -preset veryfast -crf 23 -pix_fmt
   yuv420p -c:a aac -movflags +faststart`, proves the output with ffprobe,
   backs the original at `<key>.orig`, puts the conversion back under the
   SAME key (every existing post, share and offline copy keeps working), and
   records the deed. Idempotent by table; 10 clips per run; 400 MB ceiling;
   non-r2 and unsafe keys skipped; every stage annotated because run logs
   are unreadable from the sandbox. The conversion is shell-independent:
   even an old APK paints H.264.
2. **Client canvas painter** (PostMedia): codecs in hvc1/hev1/av01/vp09 are
   presented through a <canvas> drawn on requestVideoFrameCallback (rAF
   fallback) while the video element decodes heard-but-not-seen. The codec
   comes from the ledger when it has it (media_assets.codec, sniffed at
   upload from bytes already in hand) and otherwise from a once-per-session
   ranged sniff cached in sessionStorage. H.264 keeps the native layer.

Upload sniffing lives in saveUploadedMedia (sniffCodecBuffer over the first
and last 256 KB); the FourCC mark list lives in video-autopsy.ts beside the
confession that reports it. media_transcoded(key, codec_before, codec_after,
at) is the deed record; the codec column rides on media_assets.
## 16. A workflow that cannot read its own logs must speak through annotations

The transcode run's first death taught the last lesson of the series:
`stage=list` was all the sandbox could see, because the Actions log receiver
is unreachable from here (results-receiver.actions.githubusercontent.com
answers EOF). So every Cloudflare call in that workflow now writes its own
stderr to a file and repeats the first bytes of it in an `::error::`
annotation, and refusals are counted — a run that converted nothing exits 1,
because a green tick is read as "your videos are fixed".

Three instruments came out of it:

1. `npx wrangler whoami` runs first and its scope lines are annotated. A
   token that can only edit Workers says so in words, before any R2 or D1
   call can be misread as a syntax bug. The token value is never printed.
2. The workflow lays down its own table and column (`media_transcoded`,
   `media_assets.codec`) and proves it by reading `PRAGMA table_info` back.
   It never assumes the app happened to migrate the ledger first.
3. `workflow_dispatch` takes a `clip` media id. Posted media is public, so
   the runner reads that clip's first 64 KB over
   `$origin/api/media/<id>` and names its FourCC marks — evidence that needs
   no Cloudflare scope at all. With D1 reachable it then resolves the clip's
   real R2 key from the ledger (never guessing an extension) and converts
   just that clip.

Ordering law for destructive steps: the `.orig` backup is put before the
overwrite, and a refused backup skips the clip — no silent loss, even when
the refusal comes from a permission rather than a bug. Reading has a
fallback (public route); writing does not, because there is no honest way to
write into somebody's bucket without being allowed to.

### 16.1 What the first speaking run actually said

The instrument earned its keep in one run. Its annotations named three facts
that no amount of reading the YAML would have predicted:

1. `wrangler r2 object get` without `--remote` reads an empty LOCAL bucket, so
   it answered "The specified key does not exist" for a clip that the public
   route was serving happily at the same moment. D1 calls had `--remote` and
   worked. Every R2 call in the repo now says `--remote`.
2. The ubuntu-latest runner had no ffmpeg at all: `line 132: ffmpeg: command
   not found`, which ffprobe's absence dressed up as `codec unknown`. A
   converter must prove its tools before it blames a clip, so the workflow now
   installs ffmpeg and annotates `ffmpeg -version`.
3. The ledger held exactly one untrusted clip, and it was
   `med_02f76d8f502f1c7827fb` — the same id the device confessions named four
   rounds running. The candidate list and the witness agree.

Hence the rule now pinned: describe the bytes that arrive (size, magic hex,
ffprobe codec_name and codec_tag_string) before converting them, and refuse to
feed ffmpeg anything ffprobe cannot read — a page served in a video's place
must be named as a page.
## 17. The black cover was never the codec: it was one dropped event

The converter's own ffprobe settled it on the runner, in bytes nobody could
argue with: the Drum line clip `med_02f76d8f502f1c7827fb.mp4` is 1,648,543
bytes of `ftyp isom/iso2` with `codec=h264 tag=avc1`. H.264 is the format every
paint path trusts. So five rounds of "this phone cannot paint this clip's
picture format" were wrong, and the black cover had a much plainer cause:

`loaded` was the child of ONE event. `onLoadedMetadata` set it, and `loaded`
decided two things at once — whether the video wore `opacity-0`, and whether
the placeholder (blur-up or skeleton over the dominant-colour wash) stood in
front of the picture. A WebView that delivers `loadedmetadata` before React
hangs its listener, or drops it, leaves the stage in this exact state: audio
running, frames decoded, element invisible, placeholder on top, speaker glyph
smiling over the dark. "I hear the video playing but the black is covering it."

It also explains the silence that confused r216/r217: the blindness detector
found frames presented and a canvas read-back that was not black, so it had
nothing to accuse. The picture was fine; the stage just did not believe it.

The cure is to stop believing events and start believing the element:

- `proveLoaded()` reads `readyState`/`videoWidth`/`paused` and shows the
  picture when any of them proves one exists — HAVE_FUTURE_DATA, or
  HAVE_CURRENT_DATA with a frame size, or playback already running. It is
  called from every media event the stage hangs (canplay, canplaythrough,
  durationchange, progress, timeupdate, play, playing, loadeddata) and from a
  250 ms poll that runs only while the proof is still missing, so a page that
  delivers no events at all still uncovers its own picture.
- Blindness is now remedied before it is reported: the canvas painter engages
  on what the stage can SEE, not on what the ledger says the codec is (the
  ledger was wrong once already). The amber words and their three doors come
  only if the canvas cannot prove pixels either.
- A `requestVideoFrameCallback` that answers synchronously — a stub, or a
  WebView in a mood — used to recurse the painter to death ("Maximum call stack
  size exceeded", caught by the autopsy suite). The painter now notices the
  answer arriving while its own request is still on the stack and hands the
  driving to a timer, which is always async.

Law: an element's own state is evidence; an event is a rumour. Anything that
decides whether a person can SEE their media must be provable from the element,
with the events as a shortcut, never as the only door.
## 18. The shell's video layer lies, and a page cannot catch it in the act

Two phones, both `ElskuApp/1.5.0` — a CPH2217 on Android 13 and an SM-N960U1 on
Android 10 — described the same rectangle in their own measurements:

    opacity: "1"   visibility: "visible"   readyState: 4   networkState: 1
    events: loadedmetadata rs=4, loadeddata rs=1, tap, tap, tap, playing,
            playProbe accepted, waiting, playing
    ranges: head 206 bytes 0-99/1648543, tail 206 bytes 1648479-1648542/1648543
    tapAudit: <div class="relative w-full overflow-hidden bg-zinc-900/70 ">

Visible. Ready. Playing. Audible. Bytes served exactly. And black. The clip was
H.264 — ffprobe on a runner: `codec=h264 tag=avc1`, 1,648,543 bytes,
`ftyp isom/iso2`. So every theory that blames the file, the server, the range
answers, the dropped event or the placeholder is dead, measured dead by the
device itself.

What is left is the one thing JavaScript cannot see: the WebView composites
video on a hardware overlay of its own. When that overlay lies, `readyState`,
`videoWidth`, the frame callback and even a canvas read-back of the decoder all
say the picture is fine — because they are. The picture exists; the layer that
was supposed to put it on glass does not.

So the shell stops depending on that layer:

- **Inside the shell** (`ElskuApp/` in the agent, or `window.ElskuBridge` /
  `window.AndroidPush` present) a canvas wears the picture from the moment the
  stage has one — paused first frame included — and the video element keeps
  decoding underneath at `opacity-0`. The canvas is a different compositing
  path: it is the page's own surface, not an overlay.
- **The canvas must prove its pixels.** Every `paintProbeMs` (700 ms) the stage
  asks `probePaint`: `painted` or `dark-varied` keeps the canvas up; `black`
  means the decoder itself yields night, so the canvas steps DOWN (a canvas over
  night is a second black sheet), the phone's own layer gets the picture back,
  and the person is told with three doors. `dark-varied` is never accused — a
  night scene is a night scene, not a fault. And one `black` sample accuses
  nobody: since rep__aaf0c3fff96c2c07db63 (a clip that played sixty seconds
  and 1,857 frames, then stepped down on a single read-back) the verdict is
  SUSTAINED night — `noteNightProbe` counts black samples only at advancing
  playback times (≥0.25 s apart) and needs three; a stalled black frame
  counts once, however often it is probed, and any non-black answer clears
  the strikes. The step-down note carries the span it was convicted on.
- **A door hands the picture back**: "Use my phone's player" / "Repaint in the
  app", remembered in `elsku.video-presenter`. A cure the person cannot refuse
  is not a cure, and the native layer keeps the phone's own controls.
- The canvas wears `pointer-events-none`, so taps still reach the stage and
  tap-to-play still works.
- The stage carries `data-media-shell`, `data-media-presenter` and
  `data-media-paint`, so every confession and every screenshot says which
  surface was wearing the picture and what the pixels answered.

Note discipline: the presenter speaks (`canvas-presenting`) only when the
pixels are provable, once a session, and never on a clip already accused of
blindness — the inbox is for evidence, and the rate limit is six an hour.

Reach the stores through `window`: a bare `localStorage` is a ReferenceError in
an environment that installs a window without the shadowing globals (the DOM
harness), and a swallowed error there silently forgot a choice the person made.
## 19. The stage was fighting the person's own tap

The lift after r220 brought two fresh confessions, and they were not about
paint at all. CPH2217, build f43c249, `ElskuApp/1.5.0`:

    playProbe: play() REFUSED AbortError: The play() request was interrupted
               by a call to pause()
    events: tap: play with sound, waiting, loadedmetadata rs=1, tap: pause,
            tap play REFUSED AbortError (interrupted by a call to pause),
            loadeddata rs=4
    readyState 1, currentTime 0, paused true, frames total=0, rVFC yes

And SM-N960U1, build 03971ba: twenty-five events of
`in view: muted autoplay attempt` → `playing` → `left view: paused` → attempt
again, ending in the same AbortError, `opacity "0"`, `readyState 0`.

Read plainly: a person taps a black rectangle, the tap toggles play, the next
tap toggles pause, the third tap's play() is aborted by our own pause, and the
stage ends where it began — paused at zero, no frames, nothing on the glass.
Meanwhile the view manager runs the same fight on its own: it pauses whatever
leaves the view and restarts it MUTED, so a clip the person started by hand,
with sound, comes back silent. The AbortError we then reported as
`autoplay-refused` was our own pause, not the phone's refusal — the instrument
was blaming the device for the app's behaviour.

Two more lessons hide in those numbers:

- `frames: total=0` and `paint: "black"` were measured on a paused element at
  currentTime 0. A canvas read-back of a clip that has not presented a frame
  measures nothing, so a presenter that judges pixels must only judge a clip
  that is actually running (`!paused && readyState >= 2`). Otherwise it steps
  itself down for a clip that never started and accuses the decoder of night.
- A refusal is only evidence when the phone caused it. An AbortError whose
  message names a pause is our own bookkeeping: retry the intent once, note it,
  and do not spend the six-an-hour inbox on it.

The laws now pinned in the stage:

1. A tap means **play** until playback has actually been proved (`playing`
   seen). Only a proved, running playback may be paused by a tap.
2. Play and pause are serialized behind one intent; our own interruption
   retries once instead of ending the person's request at zero.
3. Autoplay that is refused twice for a clip **backs off** and the stage says
   so in words (`data-media-tap-to-play`): a radio is not spent asking a
   WebView that has already said no.
4. Once the person takes control (`manualRef`), the automatic manager stops
   treating the clip as its own: it never restarts it silent, and resuming a
   hand-started clip keeps the sound they chose. *(This law originally also
   said the manager must not pause their clip when it scrolls out of view. The
   person reversed that half in r224 — see §22: scrolling away stops it.)*
## 20. The picture painted — and the bands around it

2026-12-19 08:14, the person's own screenshot, five words: "Yes it is working
now." The Drum line frame is on the glass — drummer mid-stroke, cymbals, the
clip's own watermark — inside the app shell, and the stage wears the door
("Use my phone's player"), which only renders when the canvas presenter is
wearing the picture. So the cure that landed is the one designed for a layer
that lies: the shell's hardware overlay was refused, and a canvas that proves
its own pixels took the job. The presenter's own report (`canvas-presenting`,
with `data-media-presenter` and `data-media-paint` on the stage) travels with
zero taps on the next lift.

The same screenshot carries the last cosmetic wound: two black bands as tall as
the picture. That clip's ledger row predates dimension measurement, so the
stage reserved a box from the fallback ratio and letterboxed a landscape frame
inside a portrait hole. Two cures, both pinned:

- the stage adopts the clip's own ratio the moment it learns one
  (`videoWidth/videoHeight` at metadata, at the proof poll, at the first
  decoded frame; `naturalWidth/naturalHeight` for photos), clamped through the
  same `mediaAspectRatio` gate every known dimension already passes — so the
  box is right on THIS scroll, on every surface, before any ledger write lands;
- the owner's device heals the ledger's shape the way it heals the blur-up: the
  first decoded frame offers `width`/`height` to `/api/media/placeholder`, and
  the route fills ONLY rows whose width is still empty, in media_assets, posts
  and post_media, behind the same owner guard. A dims-only heal is a heal: a
  stage can be clothed and still be the wrong shape. Clothed AND shaped sends
  nothing at all — a heal is a kindness, not a rewrite.

CSS note for whoever reads the assertion next: `style.aspectRatio` serialises a
bare number as `"1.77778 / 1"`. Parse before the slash.

### 20.1 A FourCC is a rumour; ffprobe is the evidence

The lift that carried the success report also carried an `error` confession for
a DIFFERENT clip (`med_8e9d1912…`, 6,660,546 bytes): `networkState 3`,
`readyState 0`, `playProbe REFUSED NotSupportedError: The element has no
supported sources` — while the ledger row for it says `avc1`. A container's
mark can lie about the stream inside it, and a sweep that filters its worklist
by the ledger's codec skips exactly the clips whose mark lied.

So the sweep no longer filters by codec at all: it lists every video the deed
table has not verified yet, ffprobes each one, records the h264 ones untouched
and converts the liars. Ten clips an hour, once each, forever gated by
media_transcoded.

## 21. Living in the app: a probe on every surface, and a view that means something

2026-12-19, two asks in one breath: "add probe on every part of the app to the
thinnest details so that you literally live in the app and see every single
thing that is happening", and "I want you to add views to videos in feed".
They are the same ask twice. Five rounds of black video were cured because ONE
surface — the media stage — wrote down what it saw. Everything else was dark:
a tap that went nowhere, a feed request that 500'd, a payment that never
initialised, a service worker that served a stale shell. The second ask is the
first one pointed at a number: a view counter is a probe whose verdict a person
can see.

### 21.1 What a probe may cost

Coverage was bought cheapest-first, and the order matters more than the code:

1. **Generic capture, installed once** (`src/lib/pulse.ts`, `installPulse()`
   beside the service-worker registration). A delegated `click` listener names
   every tap on `button, a, [role=button], input[type=submit], label` by
   `data-pulse`, then `aria-label`, then its own clipped words; `error` and
   `unhandledrejection`; visibility, `pagehide`, online/offline; the shell's
   two service-worker messages; and a wrapper around `window.fetch` that only
   observes. No surface has to opt in, so no surface can be forgotten.
2. **Mirrors where confessions already exist.** The media stage's autopsy
   moments (playing, error, presenter wearing the picture, step-down) pulse
   too, so one diary carries both the app and the clip.
3. **Named results where money and memory change hands.** Feed load
   (`view/tab n=count`), post submit, upload, payment init, withdrawal: each
   says `ok` or `refused <status>`.

The laws that keep a probe from becoming the disease it reports:

- **Never throw, never block a render.** Every listener body is wrapped; a
  failed ship returns its batch to the head of the ring (`ring = batch.concat(ring)`)
  rather than into a hole — no silent loss, the standing rule, applied to
  telemetry itself.
- **Bounded by construction.** Ring 240, batch 40, kind 40 chars, detail 160.
  A day of taps cannot grow the buffer, and a runaway client cannot grow the
  ledger: the door re-clips and caps at 240 events, because a client that
  forgot to clip must not become a storage bill.
- **Kinds and clipped details only.** A path, a status, a label. Never a body,
  never a token, never a query string — `pathOf()` keeps `u.pathname`, and the
  read door selects `kind, detail, at` and leaves `user_id` in the ledger. A
  diary lifted into a public issue must not name its witnesses.
- **A metered radio is not a telemetry budget.** 45 s ships normally, 120 s
  under `navigator.connection.saveData`, with a fuller batch; a hide or a
  `pagehide` ships immediately, because the last thing a dying tab saw is the
  most interesting thing it saw.
- **Retention prunes itself.** 48 hours, deleted by the next POST that lands.
  No cron, no janitor, no table that grows forever.
- **A probe nobody can read does not exist.** The courier workflow grew a
  second job: it asks the keyed door for everything since its last comment,
  digests by kind (counts, then the loud ones — `error`, `rejection`, `net`,
  `http`, `slow`, then the moments), and posts to its own diary issue. The
  build id travels with every lift; a report without a build is a rumour.

TypeScript note for whoever widens the next wrapper: a probe that accepts a
synthetic window must also accept the real one. `(input: unknown) => …` is NOT
assignable from `window.fetch` — parameter positions are contravariant under
`strictFunctionTypes`. Declare the slot as `(...args: never[]) => unknown` and
cast inside.

### 21.2 A view is two seconds of playback in front of a person

The easy way to build this feature is the lie: count impressions, or count
`play()` calls, or count requests. A phone that autoplays a clip nobody
watched would inflate it; a retry after a stall would double it; a loop would
own it. So the definition was written first and the code made to obey it:

- **the client** counts at `currentTime >= 2` inside `onTimeUpdate`, once per
  mount (`viewedRef`), and remembers the day in `sessionStorage` under
  `elsku.view:<url>:<day>` so a second visit in the same session asks nothing;
- **the ledger** keeps `media_views` with `UNIQUE(media_id, viewer_id, day)` —
  signed-out phones share the empty viewer id, so they count once a day like
  everybody else — and increments `media_assets.views` and
  `posts.video_views` only when a NEW row lands;
- **the door** rate-limits 30 claims an hour per viewer per clip (429, which
  the stage swallows silently), 404s an id that is not an id, and 404s a clip
  it has never heard of, so nothing reaches a query;
- **the number** rides home for free: the feed already does `SELECT p.*`, so a
  new post column arrives without touching a single query, and the card wears
  it as `1.2K` / `12K` / `1.2M` (`formatViews`), with the exact count in
  `aria-label`. A fresh clip wears no lonely zero — zero views is not
  information, it is an empty slot.

The count is people-days, not requests. That is the whole design, and it is
why the number can be shown to a person without apologising for it.

## 22. Scrolling away is not watching: a law the person reversed

2026-12-19, one sentence: "When I scroll away from a video that is playing it
is supposed to stop on its own."

§19 law 4 said the opposite, and it was not a mistake — it was an over-general
cure. A CPH2217 had measured the manager pausing a clip the person was
watching and restarting it silent, in a loop neither of them could win, so the
manager was told to step out of a hand-started clip entirely:
`if (manualRef.current) { "left view: the person's own playback stays"; continue; }`.
That fixed the fight and created the complaint: sound kept coming from a card
nobody could see, which is the radio being spent for nobody — the one thing
every round since r215 has agreed on.

The distinction the old law missed is **who is being served**:

- pausing a clip the person is WATCHING is a fight, and stays forbidden;
- pausing a clip the person has LEFT is a kindness, and is now required.

So the rule is written as one gate that decides both directions —
`VIEW_RESUME_RATIO = 0.6`, exported, the same 60% of the stage on screen that
already decides whether a clip may start. Above it the person is watching; at
or below it they have scrolled away, and a playing clip stops, hand-started or
not.

Two promises from §19 survive untouched, because they were the part that was
actually about the person:

1. **never restarted silent.** A hand-started clip that comes back into view
   resumes with the sound the person chose (`askPlay(manualRef.current, "view")`).
2. **the manager only resumes what the manager stopped.** `leftPausedRef`
   records that WE paused it on the way out. A clip the person paused with
   their own finger — a tap on a proved playback, or the player's own controls
   — stays paused when they scroll back. Without that ref, the cure would have
   re-created the exact disease it was written for: our pause, followed by our
   unrequested play.

And it is written down, in both diaries: `autopsyNote` now distinguishes
`left view: paused` (the manager's own autoplay) from `left view: paused the
person's own clip`, and the r223 pulse hears every scroll-stop
(`pulse("media", "left view: paused <clip>")`), so the diary will show how
often this fires on real phones and whether a device ever reports a
pause/resume loop around the 60% line.

The lesson for the next law: a rule born from one measurement must record WHICH
measurement it answers. "Never pause their clip" was true of a clip being
watched and false of a clip being left, and the pin that encoded it was
**reversed, not deleted** — `tests/video-instant.mjs` now pins the pause, the
60% gate, the sound on the way back, the surviving finger-pause, and the
manager's unchanged ownership of its own autoplay. §19 law 4 points here.

## 23. The eyes were open only for signed-in, push-capable browsers

2026-12-19, found by doing §0 properly: the pulse diary (#357) had **zero**
comments and the courier's annotation said `fetch attempt=1 code=200 bytes=64`
— a 200 carrying an empty `events` array — while #341 kept receiving video
autopsies from a CPH2217 running the very build the pulse shipped in
(`84ce3ae`, `dataSaver: True`, inside the APK shell). Phones were using the
app. The probe was not watching.

The cause was one line in the wrong place. `installPulse()` had been put
beside the service-worker registration, which lives inside the Web Push
effect — so the probe inherited four gates it was never meant to have:

```ts
useEffect(() => {
  if (!me || typeof window === "undefined") return;                    // signed in
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;  // push-capable
  …
  const res = await fetch("/api/push/subscribe", …);
  if (!res.ok) return;                                                 // subscribe answered ok
  const { vapidPublicKey } = await res.json();
  if (!vapidPublicKey) return;                                         // VAPID configured
  installPulse();                                                      // ← the eyes, four gates deep
```

Any one of them closes the eyes completely: a signed-out phone browsing the
feed, a WebView without `PushManager`, a subscribe that 401s, a deploy with no
VAPID key. Placing a witness next to a feature makes the witness conditional
on that feature — and the whole promise of the pulse is that it watches
*everything*, especially the paths nobody thought to instrument.

Two cures, both pinned:

1. **The probe installs at boot, ungated**, in its own `useEffect(() => {
   installPulse(); }, [])`. It is idempotent and client-guarded inside, it
   never throws, and it has no business depending on push, on a session, or on
   a key. The service worker stays where it was: *it* legitimately needs those
   gates.
2. **A session that dies early still leaves its boot line.** An Android WebView
   is often killed outright — no `pagehide`, no `visibilitychange`, sometimes
   no `freeze` — and 45 s (120 s under data saver) can be longer than the whole
   session. So the probe ships once ~12 s after it installs
   (`FIRST_SHIP_MS`), and listens for `freeze` as the last honest moment. The
   boot line and the first taps are the most diagnostic events there are; they
   must not be the ones a short session loses.

And the channel itself was made per-round: the courier's push trigger now
watches `docs/PROGRESS.md`, which every round appends to before merging, so
every merge lifts the inbox whether or not GitHub's cron fires. The last
scheduled lift before this was `03971ba` at 04:14 — four hours and six merges
earlier. A timer that is load-skipped is not a promise.

## 24. A 500 on a range request was a thrown exception, not a verdict

Found by §0 on its first honest round. A CPH2217 (Android 13, APK shell,
`dataSaver: True`) on build `44c2fff`, 2026-12-19 09:53:42, measured its own
clip and wrote this into the autopsy:

```
ranges: head:500 cr=null ar=null, tail:500 cr=null ar=null,
        nocache:206 cr=bytes 0-99/1648543 ar=bytes
```

Two ranged reads of `med_02f76d8f…` answered **500** with no `Content-Range`
and no `Accept-Ranges`, while a cache-busted range of the same clip answered
206 — and the next report from the same phone, thirty seconds later, measured
206/206/206. The clip still painted (`frames total=24 dropped=0`), so this
phone recovered. The reason it matters anyway: `bytes=0-99` and the tail range
are the **first two requests a video player makes**, the ones that fetch the
`ftyp` and the `moov` atom. A phone on a worse radio does not recover from
those; it gets a clip that never starts, and the stage says nothing more
specific than "the video could not load".

The cause was one unguarded line in `src/app/api/media/[id]/route.ts`:

```ts
const obj = range ? await bucket.get(key, { range: … }) : await bucket.get(key);
…
return new NextResponse(await obj.arrayBuffer(), { status, headers });
```

No `try` anywhere near it. A transient R2 or subrequest blip escaped the
handler, and Next answered a bare **500** — the one status that tells a client
*do not ask again*, for a failure that means *ask again in a moment*. The
range contract spent three rounds learning to speak 206 and 416 correctly and
had no word at all for "storage blinked".

The cure, in `src/lib/r2-read.ts`:

- **one retry** after ~120 ms, inside `readR2Object`, because a transient
  upstream is the textbook case for exactly one more ask — and two more is a
  stall the person can feel;
- **the helper never throws out**: it returns `{ok:false, error, attempts}`,
  so the caller decides what the person sees;
- **a missing object is an answer, not a failure** — `missing:true`, one
  attempt, still a 404. Retrying a thing that is not there only spends radio;
- **attempts are capped at four** whatever a caller asks, so no future caller
  can turn a blip into a hang;
- the route answers **503 with `Retry-After: 1`** and keeps
  `Accept-Ranges: bytes` on that answer, because the range contract is not a
  fair-weather promise; and it writes the failure to the error ledger
  (`logError`, `source: "request"`) with the attempt count and the error's own
  name, so the next reader learns the cause from a row rather than from a
  status code.

The general law: **every status a route can answer is a sentence, and 500 is
the one that says "this is my fault, permanently".** An upstream that blinked
is 503. A thing that is not there is 404. A range that cannot be satisfied is
416. Anything thrown out of a handler is a status nobody chose.

## 25. "Manual Play" governs starting a clip, never stopping one

2026-12-19, the person's words: **"It is not pausing on its own as I scroll
away from the video."** — one round after §22 made scrolling away stop the
clip, on the same feature, from the same phone.

§0 first. No new lift had run since 10:24, so the freshest device evidence was
the inbox's last comment: three reports from the CPH2217 (Android 13, APK
shell) on build `44c2fff` — which already carried the r224 cure — and every
one of them carrying `dataSaver: True`. Read the trail of the 09:54 report:

```
events: loadedmetadata rs=1, loadeddata rs=4, tap: play with sound, playing,
        waiting, frame presented, playing,
        presenter: canvas wearing the picture, paint=painted,
        playProbe accepted, presenter: handed back to the phone's player
```

The diagnosis is an **absence**: there is no `left view:` line anywhere in it,
on a phone whose person was scrolling a feed. The stage writes a note for
every transition it makes, so a missing note means the code that would have
written it never ran.

It never ran because of one gate at the top of the effect:

```ts
React.useEffect(() => {
  if (!isVideo || dataSaver || videoFailed) return;   // ← both halves, silenced
```

The whole view manager — the autoplay half *and* the pause half — was gated on
the data-saver setting. The autoplay half was gated on purpose: Settings says
**"Data Saver: Manual Play"** in words, and a saver phone must never be
auto-started (pinned since r215). But a gate at the top of an effect does not
ask which half it is silencing. A data-saver phone therefore had no manager at
all: nothing started by itself (correct) and nothing stopped when the person
scrolled away (the disease), so a tapped clip kept playing — with sound — to
nobody, all the way down the feed.

The law, written where the gate now lives:

> **A setting that says "Manual Play" governs *starting* playback. Stopping is
> the half that saves the radio.** A pause is never a spend; sound from an
> off-screen card is.

So the manager now installs for every video that has not failed, and the saver
gate sits **inside the start half** of the callback, one line above the
autoplay-backoff gate. Manual Play still holds in both directions — a saver
phone is never auto-started on the way in and never auto-resumed on the way
back; the person taps and the clip continues from the frame it paused on
(`currentTime` is untouched). What a saver phone now also gets is the pause.

Two lessons worth more than the fix:

1. **An event trail can convict by omission, but only if every transition is
   written down.** The stage notes `left view: paused`, `left view: paused the
   person's own clip`, `in view: …`, `tap: …`. If it only recorded what
   happened and never what it decided to skip, this round would have needed a
   screenshot and a guess instead of one missing line.
2. **A law pinned only on the default path is pinned on one path.** All five
   r224 pins mounted `PostMedia` without `dataSaver`, so the suite was green
   while the reporting phone — whose every report says `dataSaver: True` — was
   running a different code path entirely. From here, every playback law gets
   pinned under data saver too, and the pins say so in their names.

## 26. The eyes must say which build saw it — and what a refusal cost

The first real pulse digest landed at 11:01 on 2026-12-19, eleven minutes
after the ungated probe went live: **76 events from a working phone**. It
immediately earned its keep, and immediately showed two holes in itself.

What it said:

```
kinds: slow=18, http=15, media=14, tap=8, hide=5, view=4, boot=3, net=3, feed=3
http:  GET /api/feed 500 · GET /api/ads/serve 500 (×3) · GET /api/users/me 500
       GET /api/media/med_02f76d8f… 500 · GET /api/notifications 500 · GET /api/stories 500
slow:  /api/ads/serve 8139ms · /api/conversations 8124ms · /api/auth/me 8347ms
       /api/feed 8192ms · /api/notifications 8200ms · POST /api/telemetry 8194ms
net:   GET /api/feed AbortError (×3)
moments: feed: home/foryou n=9 · media: playing med_02f76d8f… · view: med_8e9d1912…
```

Seven unrelated routes answering 500, eight requests all costing 8124–8347ms,
three feed requests aborted. That is not eight bugs; that is one shared
dependency hanging for about eight seconds and then failing — and every route
that touches it in that window dies with it. (For the record: nothing in this
repo has an 8-second timeout. `src/lib/net.ts` says `NET_TIMEOUT_MS = 25_000`,
so the ceiling is upstream of us, not ours.) Opening the app in that window
looks like "everything is broken", which is exactly the kind of round this
diary exists to prevent.

The two holes it showed in itself:

1. **The digest printed `build 903cfb6` — the build serving the lift, not the
   build that saw the events.** So the wall of 500s could not be attributed:
   was it the new deploy misbehaving, or an old cached shell reporting old
   behaviour? The repo already has a law about this — *every screenshot must
   identify its own build* (r199–r204, the round that ended "is this an old
   screenshot?"). A pulse batch is a report like any other. The batch now
   carries `BUILD_ID`, the ledger stores it per event
   (`pulse_events.build`), the door returns it, and the digest opens with
   `seen by builds: aaa1111=2, bbb2222=3` and prefixes every loud line. An
   unattributed event is worse than no event: it invites blaming the wrong
   deploy.
2. **A refusal carried no cost.** `http GET /api/feed 500` cannot distinguish
   a thrown exception (3ms) from a dependency that hung and then gave up
   (8192ms) — which is precisely the question the wall of 500s asks. `http`
   and `net` details now end with the elapsed milliseconds.

Both are instrument fixes, not app fixes, and they come first on purpose: §0's
second law says silence is a finding, and its first says a report outranks a
theory. A report that cannot say who saw it, or how long it took, is halfway
to a theory.

**The named next target, with its evidence and without a guess:** the ~8.2 s
wall. What is known: seven routes, uniform 8.1–8.3 s, 500s plus AbortErrors on
`/api/feed`, one phone, one session, build attribution pending. What is not
known: which dependency hangs (D1 waking? R2? a cold worker? the radio
itself?), whether it correlates with a cold start after idle, and whether the
500s arrive fast or slow — which is exactly what the milliseconds now record.
The next digest answers it. No speculative fix before then.

### 26.1 A diary that repeats itself is noise, and noise is where findings hide

The second lift of the same day posted the **same 76 events again**. The
annotation said why: `since=0`. The pulse job derived its window from the
diary's newest comment timestamp —

```sh
last=$(gh issue view … --jq '[.comments[].createdAt] | last // ""')
since_ms=$(date -u -d "$last" +%s000 2>/dev/null || echo 0)
```

— and in the runner that came back empty, so `since_ms` fell to `0`, and `0`
means "everything in the 48-hour ledger". One failed timestamp parse silently
widened the window to the whole diary. Nobody would have noticed except by
reading the same wall of 500s twice and wondering whether it was a new wall.

Two rules came out of it, both pinned:

1. **A lift's memory lives in the lift's own output.** Each digest ends with
   `<!-- pulse-since: <newest event's at> -->`, and the next lift greps that
   marker out of the newest comment. Reading our own marker needs no timestamp
   conversion, no second API shape, and no trust in a runner's `date`. The
   marker is the newest event's own moment, so nothing is lifted twice and
   nothing is skipped.
2. **A failed extraction must fail SMALL.** With no marker, the window falls
   back to twenty minutes — the cron's own cadence — never to the whole
   ledger, and the annotation says which path it took (`src=marker` or
   `src=fallback-20min`). A default that widens on error turns one hiccup into
   a duplicate of everything; a default that narrows on error costs at most
   one lift's worth of detail, and the ledger still holds it for 48 hours.

The general shape, worth more than this job: **when a machine reads its own
history to decide what to do next, the history it reads should be the history
it wrote** — a marker in its own comment, not a field somebody else's API
happens to expose in a format somebody else chose. And every fallback must be
chosen by asking which direction is safe: here, narrower.

### 26.2 A digest must say what kind of phone woke up

The attributed digest answered the build question on its first run —
`seen by builds: 35dbd67=158, unattri=8`: one hundred and fifty-eight events
from the build deployed eleven minutes earlier, eight from an older cached
shell (which also proved the route tolerates a payload with no `build` at all —
`clip(body.build, 40)` → `""` → `unattri` — so old shells were not broken by the
new column). Then it exposed the next gap: it could not say **what kind of
phone** those events came from.

That matters because the app forks on device facts. `dataSaver` decides which
half of the view manager runs (§25: Manual Play gates *starting* a clip, never
*stopping* one). `inAppShell()` decides whether the canvas presenter wears the
picture (§18). Cores and connection type decide how much work is polite. A cure
aimed at one fork is unverified until the diary can say which fork the events
came from.

So the digest prints a `sessions:` section — the boot lines, each wearing the
build that saw it:

```
sessions:
- 35dbd67 shell=apk saver=true cores=8
- 35dbd67 shell=apk saver=false cores=4
```

Two lines that turn "the pause fired on a phone" into "the pause fired on a
**data-saver** phone" — the phone that reported the disease.

The rule: **a report must carry the facts that decide which code ran.** A build
id says which code was shipped; the boot line says which branch of it executed.
Either one alone leaves the reader guessing, and guessing is what §0 exists to
prevent.

**Amendment, 2026-12-30 — the stamp said which build, and the phone still
could not leave it.** The owner's 07:19 screenshot showed the 2026-12-18
banner wording ("offline copy … from an earlier visit"): the phone was
running a two-week-old bundle two days after the deploy that fixed the very
notices it displayed, *with* §26's build stamp and the #278 stale-tab reload
already inside that bundle. The reload was the trap's accomplice:
`location.reload()` navigates through the worker, whose network-first fetch
falls back to its cached "/" when the radio is still waking — so the escape
reproduced the prison, throttle included, launch after launch. Three links
closed: the worker (v15) now seeds its shell with a `cache: "reload"` fetch
past the HTTP cache instead of `addAll` re-caching whatever the phone held;
the stale reload (automatic and the Settings tap alike) goes through
`forceFreshReload` — guard armed, worker unregistered, every cache purged,
*then* reload — which is safe precisely because it only runs after a
successful build verdict proved the network up; and every `/api/build`
verdict is cache-busted (`?cb=`) so no intermediary answering despite
`no-store` can pronounce an old copy "current" forever. The rule this adds
to §26: **a recovery path must not route through the layer that caused the
stuck state** — not the worker for a stale shell, not the cache for a
verdict.

## 27. The wall, timed — and the server's own words

The attributed digest (§26) closed both holes it was built for, and immediately
showed what was still missing.

**What a refusal cost.** The 500s are *slow*:

```
http:
- 35dbd67 GET /api/feed 500 7562ms
- 35dbd67 POST /api/push/subscribe 500 7566ms
- 35dbd67 GET /api/stories 500 7679ms
- 35dbd67 GET /api/media/med_8e9d1912f61f5aad2fa4 500 7574ms
- 35dbd67 GET /api/ads/serve 500 7571ms
- 35dbd67 GET /api/auth/me 500 7693ms
- 35dbd67 GET /api/ads/serve 500 7589ms
- 35dbd67 GET /api/users/me 500 7548ms
slow:
- 35dbd67 GET /api/ads/serve 9123ms   …up to 9319ms
- 35dbd67 GET /api/notifications 9229ms
- 35dbd67 GET /api/conversations 9252ms
```

Ten unrelated routes, one phone, one session, all refusing at **7548–7693 ms**,
all slow ones landing at **8156–9319 ms**. That spread is the diagnosis the
instrument was built for: a thrown exception answers in single-digit
milliseconds. Seven and a half seconds is something **waiting on a dependency
that never answered** — and when the dependency is shared, every route fails at
once, which is exactly this shape. Nothing in this repo has a 7.5 s ceiling
(`src/lib/net.ts` is `NET_TIMEOUT_MS = 25_000`), so it is upstream. The
client-side `AbortError`s on `/api/feed` (144–342 ms) are our own retry logic
giving up *before* the wall, not the wall itself.

**What was still missing: the server's own words.** `src/instrumentation.ts`
`onRequestError` fires for *every* unhandled error thrown while serving a
request — these 500s included — and writes the message plus a stack head into
`error_events` via `logError`. So the sentence "which dependency hung" was
almost certainly already recorded. But its only readers were `/api/admin/errors`
and `/api/admin/overview`, both admin-gated: the courier cannot sign in. The
eyes could read what the phone saw and never what the server said, and a report
with one side of the conversation missing invites a theory where a sentence
should be.

So r227 opened that door: `GET /api/diagnostics/errors?key=…&since=…`, the same
SHA-256 key check as the pulse and video doors (one cleartext key, three
hash-checked readers), and the courier now lifts a `server said:` section into
the diary beside the timings:

```
server said:
- server GET /api/feed hits=9 open :: D1_ERROR: the query timed out
      stack: at GET (/api/feed/route.ts:88:12) | at handle
- no server note for: GET /api/stories
      (the failure and the failure to record it are the same failure: logError writes through getDb())
```

Four rules it was built under, all pinned:

1. **Absence is printed, never skipped** (§0 law 2). A 500 with no matching
   server note is named — because `logError` writes through `getDb()`, so if the
   database is the dependency that hung, the failure to answer and the failure
   to record are the *same* failure. That silence is the strongest evidence
   available, and skipping it would hide the answer.
2. **But the inference is drawn only when the door answered.** If the read door
   itself refused, the digest prints `the error door refused (503)` and stops
   there: blaming the server for a note that a closed read door could not have
   delivered would be a theory wearing a report's clothes.
3. **`hits` and `last_seen_at` travel.** `error_events` collapses repeats by
   fingerprint into one row with a counter, so one row saying `hits=9` *is* the
   wall; nine rows saying `hits=1` would be a different disease. And the window
   filters on `last_seen_at`, not `created_at` — a group opened twenty hours ago
   whose hits climbed inside this window belongs to this window.
4. **Identity never travels.** `user_id` is not selected; `detail` is a stack
   *head* (two frames, clipped at 220 chars); the path loses its query string so
   the digest can match a 500 to its sentence.

Proven fail-first at base `890f0e9`: `app-pulse` **19/21** (the sessions pin and
the whole errors-door check fail), `pulse-live` **11/14** (all three door checks
fail — at base the path 404s, so 403/403/200 cannot be reached). After the
round: 21/21 and 14/14, battery 70/70.

Still unknown, and now answerable by the next digest rather than by a guess:
*which* shared dependency hangs for 7.5 s, and whether the server managed to
write its own note while it hung. No fix attempted — §0 law 1: a report outranks
a theory, and the report is one lift away.

Measured on `35dbd67`/`890f0e9`, 2026-12-19, one phone (SM-N960U1, Android 10,
`dataSaver: False`, `ElskuApp/1.5.0`), 166 events.

## 28. Three defects the instruments found in themselves

r227's first lift posted a digest, and reading it was worth more than writing
it: three of the numbers in it were wrong in ways that only another instrument
could catch. All three are the same species — **a measurement that does not say
what it measured** — and §0 law 2 applies to our own tools exactly as it applies
to the app.

### 28.1 Wall clock lies on a phone

```
slow:
- 890f0e9 GET /api/notifications 1248687ms
```

Twenty minutes for a notifications call. That is not a dependency that hung —
it is a request opened before the person locked the screen, measured across the
suspension. `Date.now() - t0` counts parked time as network time.

The damage is not the wrong number; it is the numbers beside it. The same digest
said `GET /api/feed 500 7562ms`, which is believable and matters. **One
unbelievable number in a report costs the belief of every believable one next to
it**, and a diary nobody trusts is a diary nobody reads.

So the probe keeps its own tally of the time the page was away — fed by
`visibilitychange`, `freeze` and `resume` — subtracts it, and *says that it did*:

```
GET /api/notifications 1240ms (page away 1247447ms)
```

Three rules inside that one line:

1. the slowness threshold is applied to the **same number the reader is shown**
   (`s.awake > SLOW_MS`), so the test and the report can never disagree;
2. a reconstructed number **names itself** — `(page away …)` — because a
   reconstructed number that looks measured is a guess with units on it;
3. `resume` is the other half of the pair. Discounting a park that never ends
   would make every later request look impossibly fast, which is the same lie
   wearing the opposite sign.

Two suites had to learn the same lesson: the freeze check and the hide check
each left the probe believing the page was still parked, which from r227 on
would have discounted every request measured by every check after them. **A
test that leaves shared state dirty does not fail — it corrupts its
neighbours**, so both now close their own suspension.

### 28.2 A door added by this merge 404s until this merge deploys

```
notice|pulse stage=errors errors fetch code=404 bytes=12133
```

The pulse door is asked three times with waits between, because a
push-triggered lift starts before the new build is serving. The errors door —
added by that very merge — was asked **once**, so the instrument built to read
the server's own words was blind on the first lift it ever existed for. The
asymmetry is the trap: the old door answers from the *old* build, so its retry
loop never fires, and the new door looks like the only one that needs patience
right up to the moment it does not get any. Four attempts, 45 s apart (measured:
the deploy landed 128 s after the courier started), and a refusal that survives
them reports `%s after %d attempts` so a lost race with a deploy is
distinguishable from a broken door.

### 28.3 A fallback that cannot explain itself cannot be trusted

```
notice|pulse stage=since since=1797680810000 src=fallback-20min marker=none
```

`marker=none` — but the previous comment carried
`<!-- pulse-since: 1797679777797 -->`, and the same pipeline run by hand found
it. The `gh` read must have failed once, and `2>/dev/null || true` threw the
reason away, so a transient API hiccup and a genuinely lost marker printed the
same two words. That is precisely the disease §26.1 cured on the timestamp side,
still alive on the read side.

Now the read is one function, retried once, and the annotation carries
`body_bytes` and `gh_err`: **0 bytes means the read failed; a real number with
no marker means the diary genuinely lost it.** Those are different findings and
they must not share a word.

The general law, worth more than any of the three: **every fallback must report
which branch it took and why.** A silent default does not merely hide a failure,
it launders one into a plausible-looking number — and the round that trusts that
number is the round that fixes the wrong thing.

### 28.4 A command verified on one toolchain is not verified on the one that runs it

§28.3's fix — make the fallback carry its own reason — found the real cause on
the very next lift, and the cause was not a transient hiccup:

```
notice|pulse stage=since since=1797681931000 src=fallback-20min marker=none
        body_bytes=0 gh_err=retry exit=1 specify only one of --comments or --json
```

`body_bytes=0` says the read returned nothing; `gh_err` says why. The marker
read was written as

```sh
gh issue view "$num" --comments --json comments --jq '.comments[-1].body // ""'
```

and the runner's `gh` **rejects that flag combination**. The sandbox's `gh` is
2.23.0 (2023, Debian) and accepts it happily — which is why the command was
"verified" twice by hand and never worked once in CI. Every lift since §26.1
silently fell back to twenty minutes, and the diary looked incremental anyway,
because a twenty-minute window usually contains roughly what a marker window
would have.

The fix is one flag: `--json comments` alone, the form both toolchains accept.

Three laws came out of it, in descending order of how much they cost:

1. **A command verified on one toolchain is not verified on the one that runs
   it.** The sandbox and the runner disagree about `gh` versions, Python
   versions, `date` flags and shell builtins. Where a shape matters, prefer the
   form that does not depend on the version — or make the failure carry its
   stderr, which is what turned an invisible two-month-old bug into one line of
   annotation.
2. **Pin the command that runs, not the file it lives in.** The first version of
   the new pin grepped the whole workflow for `--comments --json` and failed on
   the *comment explaining why that form is forbidden*. A source-shape pin must
   extract the executable line (`read_body() { … }`) and assert on that.
3. **A fallback that works "well enough" hides its own failure.** The
   twenty-minute window was never empty, so nothing looked broken. The only
   reason this surfaced is that §28.3 made the fallback print `body_bytes=0` —
   a number that cannot be argued with.

### 28.5 A window that opens mid-session must still say what kind of phone it was

The same lift posted eleven events and no `sessions:` section at all:

```
pulse digest: 11 events since the last lift
seen by builds: 890f0e9=11
kinds: media=8, tap=1, feed=1, hide=1
```

Not a bug in §26.2 — a gap in it. A boot line is written **once per session**,
so any window that opens after the boot carries none, and the digest could say
which build the events came from but not whether that phone was a data-saver
phone, which is the fact the app forks on (§25). The section that was added to
answer exactly that question answered it only for the one window in twenty that
happens to contain a boot.

So the pulse door now returns the six most recent boot lines from the whole
48-hour retention window as an additive `sessions` field, and the digest falls
back to them **and says so**:

```
sessions: (last known — this window opened mid-session)
- 890f0e9 shell=apk saver=true cores=8
```

Labelled, never passed off as this window's own — because a device fact from an
hour ago is still a device fact, but a reader who believes it describes *these*
events will draw the wrong conclusion from a correct sentence. An old door
without the field is handled too: no section, no crash.

### 28.6 A pin that matches a definition is satisfied by code nothing calls

Six pins were added for the APK's push renderer, and four mutations were run
against them to find out whether they could fail. Three were caught. The fourth
— deleting the `handlePushExtrasIntent(getIntent())` **call** from `onCreate` —
sailed through green, because the pin asserted that MainActivity *contains*
`handlePushExtrasIntent`, and the method definition still did.

A dead handler and a wired one satisfy the same whole-file grep. This is §28.5's
cousin and the same discipline: **pin the call, not the name.** The pin is now
`/!handlePushExtrasIntent\(getIntent\(\)\)\)/` for `onCreate` plus
`/handlePushExtrasIntent\(intent\);/` for `onNewIntent`, and the mutation was
re-run to watch it fail.

The general form, worth keeping: after adding source pins, mutate the source the
way a careless future edit would and confirm the suite goes red. A pin that has
never failed is a comment with an exit code.

### 28.7 A diary that cannot carry a whole window must say it was cut

The pulse suite went red on a database two battery runs had dirtied, and the
reason was worth more than the failure. The read door is
`WHERE at > ? ORDER BY at ASC LIMIT 400` — **oldest first**, on purpose: the
courier's marker advances to the newest event it was *handed*, so a window wider
than 400 is carried into the next lift rather than dropped. But a caller who asks
with no `since` at all gets the default window (the whole 48-hour retention) and
therefore the **earliest** 400 events of the last two days. Once the ledger passed
400 rows, a run's own freshly-posted events were exactly the ones that fell off
the end. On a fresh database — which is what CI starts from every time — the suite
could never see this.

Two fixes, because two things were wrong:

- **The suite read the door the way no caller does.** It now passes `since`, the
  way the courier passes its marker, and the read-back is stable on a dirty
  database.
- **The door could not tell a reader that it had cut anything.** It now asks for
  `LIMIT + 1` rows — so "the window overflowed" is *measured* by the extra row
  rather than inferred from a count that might happen to equal the limit — throws
  the extra away, and returns an additive `window: { since, limit, returned,
  truncated, oldest_at, newest_at, order }`. The digest prints
  `window cut at 400 events — the ledger holds more than one lift can carry, and
  the next lift starts where this one stopped` when `truncated` is true, and an
  older courier that reads only `events` is unaffected.

`order: "asc"` is in that payload for the reader who expects "the latest": the
shape is right for a diary and wrong for a dashboard, and the only honest way to
serve both is to say which one it is.

The pins that guarded the old query broke, and one deserved to: `LIMIT 400` was a
pin on the *string the implementation wore*, so making the query more honest
failed it (§28.6's cousin — pin the fact, a bound and a measured overflow, not the
SQL text). Fail-first against the pre-fix door: **pulse-live 14/16**, both
failures "Cannot read properties of undefined" on `window` — the door described
nothing about its own slice. After: **16/16**, including a live flood of 480
strictly-increasing events proving `returned: 400`, `truncated: true`,
`newest_at` at the 400th, the head present and the tail carried.

## 29. A push has three renderers, and only one of them is ours

One funnel writes every notification (`createNotification` in `src/lib/auth.ts`),
and three different artists draw it. They do not share slots, they do not share
rules, and a picture that is exactly right for one is *nothing* for another:

| the app is | who draws it | where the face goes | where the photo goes |
|---|---|---|---|
| open in a browser | Chrome, from `public/sw.js` | `icon` | `image` |
| closed, on the APK | FCM's own system tray | nowhere — see below | `notification.image` |
| open, on the APK | our `ElskuMessagingService` | `setLargeIcon` | `BigPictureStyle` |

Both URLs must be **absolute https**. A push service's fetcher — Chrome's, and
Google's — has no session, no cookies and no idea what our origin is, so
`/api/media/med_…` is a picture nobody can retrieve. `absoluteMediaUrl()` in
`src/lib/push-visuals.ts` does the gluing, and refuses `data:` (too big for a
payload and unreachable from a fetcher), plain `http:`, and any scheme it does
not recognise. It also refuses `//host/path`: a protocol-relative URL starts
with `/` too, so the naive branch produced
`https://elsku.com//cdn.example.com/x.png` — a dead image with our name on it.
The suite tests that case *before* the rooted-path case, because the bug is
shaped like the fix.

### 29.1 FCM's icon field is a resource name, so the face cannot ride in it

The first guess was `notification.icon = <avatar URL>`. FCM resolves
`notification.icon` and `android.notification.icon` as the **name of a drawable
resource inside the APK** (`getIdentifier(name, "drawable", pkg)`); a URL there
resolves to nothing and the tray silently falls back to the app icon. So:

- `notification.image` **and** `android.notification.image` carry the post's
  photo — the first for the system tray when the app is closed, the second for
  the Android-specific block. Both, because they are read by different versions
  of the same renderer.
- `data.icon` carries the sender's face, and `ElskuMessagingService` is the only
  thing that can wear it.
- `data.url` and `data.tag` carry the deep link and the per-event tag.

Four keys, two languages, no compiler in common. Renaming one side breaks every
picture on every phone for ever and fails nothing — so
`tests/apk-bridge.mjs` asserts both sides name the same four.

### 29.2 The small icon is a silhouette, and the phone in the diary is an APK

The system flattens a small icon to a monochrome silhouette. A photograph in
that slot is a grey blob — worse than the glyph it replaced. The face belongs in
`setLargeIcon`, which is where WhatsApp and Telegram put a contact's face, and
the photo in `BigPictureStyle` with `bigLargeIcon((Bitmap) null)` so the expanded
view shows the picture instead of crowding it with a second one.

This mattered more than it looks. Until this round `ElskuMessagingService` read
the title and the body and **threw everything else away**: a stock
`android.R.drawable.ic_dialog_info` for the icon, no face, no photo, no deep link
(the tap landed on the home feed, so "Ama liked your post" opened a feed you had
to search), and `System.currentTimeMillis() % 100000` as the notification id, so
two unrelated alerts could not find each other to replace one another. The pulse
diary says which phone is out there — `shell=apk` — and the video autopsy reports
wear `ElskuApp/1.5.0`. **The richest payload in the fleet was being drawn by the
poorest renderer, on the only phone we have reports from.** A server-side feature
is not delivered until the renderer that meets it can draw it.

The tap has two cases, and they arrive differently:

- **App in foreground** — our builder runs. The intent is *explicit*
  (`new Intent(this, MainActivity.class)`) with the URL as its data, so it can
  never be answered by a browser or a disambiguation sheet, and MainActivity's
  existing `handleWebLinkIntent` loads it.
- **App closed** — FCM draws the notification itself and hands the tap to the
  launcher activity with the data payload in the intent **EXTRAS**, not as intent
  data. No data-URI handler ever sees it. `handlePushExtrasIntent` reads
  `getStringExtra("url")`, host-checks it like every other inbound link, and
  loads `APP_URL + path`.

Decoration is bounded twice over, because FCM gives a message handler a
background thread and not unlimited time: a 6 s budget for both fetches
(`DECORATION_BUDGET_MS`), 1.5 s connect / 2.5 s read each, 6 MB refused outright,
and `inSampleSize` decoding down to what a tray can show (1024 for the photo, 192
for the face) rather than paying for a 4000 px upload. Every failure path returns
`null` and the notification still posts with the words. **A push that arrives
plain is a push that arrived. A push that waits for a picture that never comes is
neither.**

### 29.3 A video post offers no picture, and that is not a compromise to unwind

There is no server-side poster frame in this repo. Thumbnails are made *on the
phone* at pick time and stored as an LQIP data URL of ≤1600 characters
(`src/lib/lqip.ts`) — not a fetchable image, and far too small to put in a tray.
Handing Chrome or FCM an MP4 URL as `image` decodes to nothing: a hole exactly
where the picture was promised. A blurred placeholder would be worse — it
promises a preview and delivers fog.

So a video push wears the sender's face and says what it is, and offers no
picture. `postImageUrl()` returns `""` for `video/%` on purpose, and both
`tests/push-visuals.mjs` and the wire suites pin it. If a transcode sweep ever
writes real poster frames, the rule becomes "the poster frame, if one exists" —
not "start guessing".

### 29.4 Nothing that compiles the APK runs on a pull request

`android-apk/**` is built by `.github/workflows/build-apk.yml`, which triggers on
a push to **main**. There is no Android SDK in a PR runner and none here. So a
syntax error in the notification renderer is invisible to every PR check and
first appears as a failed Gradle build *after* the merge — with the published
release left a version behind and the update dialog pointing at an APK that was
never built.

`tests/apk-java-syntax.mjs` parses every `.java` under `android-apk/` with a real
Java grammar (`java-parser`, the one prettier-plugin-java uses) and reports a line
and column. It carries a negative control — deliberately broken Java must be
refused — because a syntax check that cannot fail checks nothing, and it asserts
discovery found the three files the APK is made of, because a discovery bug that
finds nothing reads as a clean sweep.

What it **cannot** do is resolve symbols: it will not tell you `bigLargeIcon` is
misspelled, or that an API needs a higher minSdk. That half still rides on
Gradle, which is why the renderer keeps to platform APIs that exist at minSdk 23
(no NotificationCompat — this APK carries no appcompat dependency), reads the
launcher icon from `getApplicationInfo().icon` instead of naming a resource id
that only exists once CI has generated `res/`, and wraps every decoration so a
missing API costs the picture and never the notification.

Shipping the renderer *is* shipping an APK, so the version triple moves in the
same commit (`docs/APK-RELEASE-CONTRACT.md`): `versionCode 7 → 8`,
`versionName 1.5.0 → 1.6.0`, `APK_UPDATE` tag and downloadUrl with it, and
"What's new" notes that say what the phone actually gets.

### 29.5 A table two modules read must not be created by one route

`push_subscriptions` was `CREATE TABLE IF NOT EXISTS`-ed lazily inside
`POST /api/push/subscribe`. On a fresh database — which is what a first deploy to
an empty D1 is — the table does not exist until somebody subscribes, and every
other reader hits `no such table`: `sendWebPush`, `/api/push/status`, and this
round's re-engagement candidate query.

The failure mode was silence, not an error, because `sendWebPush` swallows its
exceptions: pushes simply never arrived, and the log said `ok`. **Any table two
modules read belongs where the schema lives** (`src/lib/db.ts`), next to
`push_tokens`, with its index. The lazy `CREATE` is gone and the reason is left
as a comment where somebody will be tempted to put it back.

## 30. Waking somebody who left: the version that can be said out loud

> "Send notification to inactive users maybe of post that is trending or they
> might like you know now big brands do it."

They do, and most of it is a dark pattern: a push that implies somebody is
talking to you when what actually happened is a growth team needed a reason to
interrupt you. These are the rules that make ours defensible, each one pinned by
a check in `tests/reengage-live.mjs`.

1. **Away is measured, never assumed.** `lastActivityFor` takes the `MAX` of four
   signals: `users.last_seen_at`, the newest `sessions.created_at`, the newest
   `post_views.last_seen_at`, the newest `analytics_events.created_at`. Not the
   first one alone, and this is not caution — `users.last_seen_at` is bumped by
   exactly one route in the whole app (`GET /api/conversations`, on a 20 s
   throttle). A person who scrolls the feed for an hour without opening a chat
   has `last_seen_at = 0`. Telling them they left is the failure that ends in an
   uninstall, and it is invisible from the server: every report would look fine.
   Zero means *never seen*, which counts as away, because a person with no
   signal anywhere has genuinely not been here.
2. **One nudge per fortnight per person, and the cap is a record they can see.**
   The cooldown lives in the candidate query as `NOT EXISTS` a `comeback_*`
   notification newer than fourteen days — proved by the bell row itself, not by
   a hidden counter. So a run that happens twice in a day sends nothing the
   second time, and a day GitHub's cron skips is picked up by the next run.
3. **The switch that would carry the nudge decides which nudge is chosen.** A
   followed author's post rides `notify_social`; a stranger's trending post rides
   `notify_marketing`, which is **off by default**. Picking a nudge the person
   has switched off is the worst of the three outcomes, and the suite caught it
   fail-first at 13/14: `createNotification` writes the bell row (so the
   fortnight is spent), `shouldPush` then refuses the push (so nothing rings),
   and the report counts the person as told. A person with social off and
   marketing on is offered the trending post or nothing.
4. **The copy says what happened and nothing more.** `Ama posted something new`
   for somebody they follow. `Trending: Ama's post is getting a lot of attention`
   for a stranger — the word "Trending" out loud, in the bell row as well as the
   push, never dressed up as something personal. No "someone mentioned you", no
   "people are talking about you", no invented social debt.
5. **Never about:** their own post, a post they already saw (`post_views`), a
   blocked author, a muted author, a private account's post, a suspended author,
   or to a suspended recipient. Each exclusion is in the SQL, not in a filter
   applied afterwards, because a filter that forgets one caller leaks.
6. **No channel, no nudge.** A person with neither a `push_subscriptions` row nor
   a `push_tokens` row cannot be reached, and counting them as reached would make
   every report of "how many we woke" a lie. They are excluded from `candidates`,
   not skipped after it.
7. **Bounded, in the query.** `MAX_PER_RUN = 50`, ordered by the longest absence
   first so a run cut short by the fuse cuts the *recently* away;
   `POST_MAX_AGE_MS = 7 days`, because a month-old post is not news;
   `CANDIDATES_PER_PERSON = 12` posts considered per person. The door adds a
   30/hour fuse for a leaked key or a retry loop — the real protections are the
   cooldown and `MAX_PER_RUN`.
8. **"Trending" means one thing in the whole app.** Candidates are scored with
   `computeFeedScore` from `src/lib/ranking.ts`, the same transparent formula the
   feed uses, not a private definition invented for the growth job.
9. **Auditable, or it did not happen.** A daily workflow at 09:00 UTC — 10:00 in
   Lagos, because a growth job that wakes somebody at 3 am is itself the kind of
   thing that ends in an uninstall — with `workflow_dispatch` inputs for `dry`
   and `limit`; three attempts thirty seconds apart; `::error::` naming the
   attempt count and the codes when the door refuses (§28.2: a door added by a
   merge 404s until that merge deploys, and a read that fails quietly looks
   exactly like an empty week); `logError` inside the door, so a job that dies is
   in the ledger the courier reads; and a permanent diary issue that every run
   comments on, listing candidates, who was told what, and every skip reason.
   `dry=1` computes the whole report and writes nothing, which is how a first
   look in production answers "who would this have interrupted, and about what?"
   before anybody is interrupted.

**One thing the sandbox cannot do:** trigger it by hand. `gh workflow run
reengagement.yml --ref main -f dry=1` answers
`HTTP 403: Resource not accessible by integration` — the same wall
`diagnostics-inbox.yml` dispatches hit, because the token here has no
`actions:write`. So the job's first production run is the scheduled one, and a
dry run before it needs a human token: **Actions → Re-engagement → Run workflow →
`dry` = 1**. GitHub also registers a new cron lazily and load-skips often, so the
first entry in the diary issue may be a day late; that is survivable here and
would not be for a deadline, because candidates are chosen by how long a person
has been away rather than by "today" (§30.2).

## 31. A deploy that died on an expected answer, and one that cried wolf on a green run

Merging r229 bumped the APK version, which is what exposed both of these. They
are the same defect wearing two faces: a step that cannot tell an *expected*
answer from a *bad* one.

**The canary killed the deploy.** `Build Android APK` and `Deploy to Cloudflare
Workers` start from the same push, so the first deploy after any version bump
asks the Releases API for a tag that cannot exist yet. It answered `404`, and the
step treated that as "GitHub release lookup failed … refusing to bake a stale
canary" and exited 1. Run `50504431838`: step 3 failure, **steps 4–10 skipped** —
no type-check, no build, no deploy. Main was not shipped at all.

The recovery path worked (the re-deploy that `Build Android APK` triggers on
completion shipped it), which is exactly why this would have survived: a red run
that fixes itself in ten minutes gets read as a flake. But the re-deploy is gated
on the APK build **succeeding**, so the coupling ran further than the race — a
Gradle failure in the APK would have meant *no web deploy either*, with two red Xs
and no explanation. A canary whose documented promise is "any lookup problem
bakes `false` and the dialog stays hidden rather than offering a missing APK"
must never be the thing that stops the deploy. **A 404 is an answer** — "not
published yet" — and it bakes the safe value with a `::warning::` naming the tag.
A 5xx, a 403 or a dead curl still exits 1 after four retries, because those
cannot be told apart from "not published" by an honest reader, and silently baking
`false` on them is how the update dialog went missing in the first place.

**The bucket step cried wolf on every green deploy.** `Ensure R2 media bucket
exists` ran `r2 bucket create kora-media` through the wrangler action with
`continue-on-error: true`. The bucket has existed for months, so the command
failed with Cloudflare code **10004** — "The bucket you tried to create already
exists, and you own it" — on every deploy after the first, and the action emitted
three **failure-level annotations** that `continue-on-error` does not suppress.
Confirmed on the green run `50504553523`: job conclusion `success`, all ten steps
`success`, three red annotations. Permanent red on the one workflow whose health
matters most is how a real red gets skimmed past (§26.1).

It was blind in the other direction too: with `continue-on-error`, a genuine R2 or
auth failure — the case where media has nowhere to go — was indistinguishable from
the routine one. The step now handles its own three outcomes and names each:
created, already exists (quiet), anything else (one `::error::` saying "media may
have nowhere to go") — and still exits 0, because a bucket check is not a reason
to withhold the app. That is the same law the canary broke: **no routine check
may hold the deploy hostage.**

Both fixes were verified by extracting each step's own shell and *running* it
against the answers the API can give (§28.4), not by reading it: the canary against
404 / 200-with-asset / 200-asset-still-uploading / 200-no-assets / 500 / 403, and
the bucket step against created / 10004 / auth failure. `tests/deploy-hygiene.mjs`
pins both, and four mutations against it were each caught — including two pins
that first failed for the wrong reason, one satisfied by the *prose* explaining
`continue-on-error` and one by an unbounded string split (§28.6).

### 31.1 What the next deploy said

The proof of a workflow fix is the next run of it, and it arrived ten minutes
later on `7974c23`:

```
1  success  Set up job            6  success  Generate build id
2  success  Checkout              7  success  Type-check
3  success  Bake APK availability canary      8  success  Build for Cloudflare
4  success  Set up Node           9  success  Ensure R2 media bucket exists
5  success  Install dependencies 10  success  Deploy to Cloudflare Workers
annotations on the green deploy: (none)
```

One push, one deploy, no re-deploy needed — the canary found `android-v1.6.0`
because the release now exists — and **zero annotations** where every green deploy
before it carried three red ones.

The courier that ran behind it confirmed two older laws without being asked. The
errors door answered `code=000` on attempts 1 and 2 and `code=200 bytes=90` on
attempt 3: the deploy race §28.2 describes, absorbed by the retry ladder that was
built for it, with the attempt count in the annotation so a reader can see the
race happened rather than infer it. And the pulse lift found nothing new
(`stage=since src=marker marker=1797691571118 gh_err=none`, then
`stage=digest nothing new in the pulse since the last lift`) and posted **no
comment at all** rather than repeating yesterday's digest — labelled silence in
the annotations, which is what §0's "silence is a finding, not a shrug" looks like
when it is implemented rather than intended.

## 32. What the 272-event lift said: refusals no route in this app can emit

The biggest digest yet, and the first one whose `http:` section outweighed
everything else:

```
pulse digest: 272 events since the last lift
seen by builds: 72839b4=231, 35dbd67=41
kinds: http=81, media=61, net=44, slow=29, tap=29, feed=7, boot=6, view=6, hide=4, online=3, offline=1, show=1
sessions: 35dbd67 shell=apk saver=false cores=8 … 72839b4 shell=apk saver=false cores=8 (×6)
http:
- 72839b4 GET  /api/conversations/cnv_24f21d83b661462cbb9b/messages 503 320ms
- 72839b4 GET  /api/conversations 503 296ms   … eight of these, 263–456ms
- 72839b4 POST /api/conversations/cnv_24f21d83b661462cbb9b/messages 503 307ms
net:
- 35dbd67 GET /api/auth/me TypeError 43ms   … eight, all 43–82ms, all on 35dbd67
slow:
- 72839b4 GET /api/ads/serve 8119ms … 29 rows, 8119–8759ms, six unrelated routes
server said:
- the server logged nothing in this window
- no server note for: GET /api/users/me, GET /api/ads/serve, POST /api/telemetry, …
```

**The 503s cannot have come from this application.** Ten routes in the whole of
`src/` can emit a 503 — `cron/settle-payments`, `fx/rate`, `media/[id]`, two
`payments/flutterwave`, `stores/products/[id]/purchase`, two `wallet`, and that is
the list. **Not one of them is under `/api/conversations`.** So the refusal came
from below the handler: the platform answered, our code never ran to completion,
and that is why the error ledger holds nothing. The courier's own parenthetical —
"the failure and the failure to record it are the same failure: `logError` writes
through `getDb()`" — is close but too kind to us. It is not that the ledger could
not write; it is that there was **nothing to write from**. A witness inside the
house cannot testify to somebody being turned away at the gate.

Which settles the shape of the instrument that is still owed. Two open leads — the
uniform ~8.5 s latency across six unrelated routes with zero errors, and these
fast platform 503s — are answered by the *same* addition: **stamp every response
the application actually produces.** A duration header (`x-elsku-ms`) plus a build
header on the way out means:

- a response **with** the stamp and a huge duration is our slowness, and the
  number says how much of the 8.5 s is server-side;
- a response **without** the stamp — a 503 in 300 ms, or anything else — is proved
  not to have come from our code, and stops being a mystery argued about from the
  client side.

Until then, the client is the only witness that can see a platform refusal at all,
and it did: the pulse `http` kind carries the status *and* the duration, which is
what makes "503 in 296 ms" a finding rather than a shrug. Silence is a finding
(§0); so is a status code no route can emit.

Two smaller facts from the same window, both worth keeping:

- **The `net:` TypeErrors are all on one build and all fast.** Eight of them,
  43–82 ms, every one on `35dbd67`, every one a `TypeError` rather than a timeout,
  and the window also holds `online=3, offline=1`. A fetch that fails in 43 ms with
  a TypeError is a fetch that never left the phone — the radio, not the server.
  Note also that `35dbd67` is a build id no deploy of main ever produced, so a
  second shell was in play; identifying it is part of the provenance work above.
- **A media probe 500 does not mean the clip failed.** `#341`'s newest report
  (SM-N960U1, Android 10, `dataSaver: False`) carries `ranges: head:500 cr=null
  ar=null, tail:206 …, nocache:500 cr=null ar=null` — two 500s on the same clip
  whose tail probe answered 206, and whose playback then ran `readyState 4`,
  `frames total=24 dropped=0`, `paint=painted`. The probes are the instrument's
  own; the person's video played. Read a range-probe 500 as "this probe shape was
  refused once", never as "this clip is broken" — and the two shapes refused here
  (first-bytes and no-cache) while `tail` succeeded is the lead to pull if it
  repeats.

One defect in the autopsy's own output: `tapAudit` printed
`<svg class="[object SVGAnimatedString]">`. An SVG element's `className` is an
`SVGAnimatedString`, not a string, so the audit that exists to say *what was
actually under the finger* degrades exactly on the taps that hit an icon. The fix
is one attribute read (`getAttribute("class")`), and it belongs with the next
instrument round, not smuggled into a feature one.

## 33. The reader's position is a fact, and a poll must not overrule it

Asked for the chat page to behave "even better like big brands like whatsapp",
the first instinct is to look for a missing feature. There wasn't one. What was
there is a page that took the reader's position as a suggestion — three separate
places, each written for a good reason, each deciding on its own that the newest
message is more important than whatever the reader was doing.

The thread polls every 3.5s. The follow scroll fired on "the message count
changed", so a reader who had scrolled up into last week's history was dragged to
the bottom by somebody else's message — mid-sentence, every few seconds, with no
way to hold your place. A `ResizeObserver` pinned to the bottom on *any* reflow,
which means an image decoding three screens above a reading reader moved them.
The mobile keyboard lock pinned on every viewport resize. None of the three knew
the others existed, and none of them asked where the reader was.

The fourth was the quietest and the oldest. The one-time landing is a layout
effect — it runs before paint, which is what cured "it scrolls when I come in".
The per-conversation reset was a passive effect, so on mount the order was: land,
then null the record of having landed. The next commit found no landing on record
and landed *again*. That commit is the first poll, three and a half seconds after
the reader opened the chat and settled wherever they were reading, and it brought
them to the bottom whether or not anything had arrived. `initialScrollDoneFor`
already stores *which* conversation landed, so the reset never added anything and
only ever cost a yank. A record that names its own subject does not need clearing
when the subject is unchanged.

**The rule that follows.** Position is measured once, in the scroller's `onScroll`,
and every consumer reads that one number through one threshold: the follow
decision, the reflow pin, the keyboard pin and the pill's visibility. Two
thresholds here produce a reader who is simultaneously "away" (pill showing) and
"near" (being followed), which is the yank with extra steps. `NEAR_BOTTOM_PX = 240`
is the pill's old number, promoted rather than reinvented.

**Measure before the commit, never during it.** The gap a follow decision reads is
the one taken *before* the arriving messages were appended. Measuring inside the
effect counts the new content, so a reader parked at the bottom looks 300px away
and gets badged for the message they were already waiting for. This is why the
number lives in a ref and not in the effect.

**What an arrival may do** (`src/lib/chatScroll.ts`): the landing outranks
everything; your own message outranks your position, because watching your send
land off-screen is worse than losing your place and you know exactly why you
moved; your position outranks somebody else's message. What you missed becomes a
count on the pill, and the pill is the only thing that moves you. Membership
notices are not counted — "3 new" that turns out to be two joins is a lie.

**Why the policy is a module and not a component branch.** `react-dom/server`
cannot lay out a scroller, so a rendered-component test can only ever prove JSX
exists; and a jsdom test that asserts on source regexes proves the words are in
the file. Both were true of the follow scroll while it yanked. The decision is
pure, so a test can drive it, and the DOM half of `tests/chat-follow.mjs` mounts
the real component with a scroller whose geometry is handed to it and records
every `scrollIntoView` and every write to `scrollTop`.

That DOM half paid for itself immediately. The double-landing in the fourth
paragraph was invisible to the policy tests — the policy was correct and the
component was landing twice around it — and it was invisible to every render suite
in the repo. It showed up as one number in one assertion: `top: 3000` after a
render that had no business moving anything.

Two lessons about writing that half, both learned by watching a check pass when it
should have failed:

- A test that hands the component *the same array* tests nothing. A poll parses a
  fresh array every 3.5s whether or not anything changed, and it is that new
  identity which re-ran the landing. The regression check passed under the very
  mutation it was written for until it was made faithful (`chatProps([...THREAD])`).
- A pin on a badge's *strings* does not prove the badge renders. `{false && (<span
  data-new-arrivals=…>)` contains every string a loose pin looks for. The condition
  has to be pinned to the element it guards.

Fourteen mutations were run against the suite; all fourteen are caught, including
the two that escaped until the checks above were fixed.

**Not changed this round, deliberately.** The plain `GET` on a conversation's
messages advances `last_read_at` as a side effect, so a poll marks an arrival read
while the reader is still three screens away — the peer's ticks turn blue for a
message nobody has seen. Making read state follow the reader's *eyes* rather than
the open pane is a server-contract change with consequences for unread counts,
receipts and notifications, and it deserves its own round and its own proof rather
than a ride along with a scroll fix.

## 34. Whose response is this: the stamp that ends an unanswerable argument

§32 recorded eight `503`s on `/api/conversations` — a status no chat route in this
repo can emit — beside an empty error ledger for the same window, and 29 requests
at 8.1–8.8s across six unrelated routes with zero errors. Neither could be
argued, because the only witness was the client, and a witness inside the house
cannot testify to somebody being turned away at the gate.

Every response this application produces now wears `x-elsku-build`
(`src/middleware.ts`), and the fetch probe copies it into its `http` and `slow`
lines as `srv=<build>`. A diary row carrying a build id came from our code and can
be argued about in our code; a row carrying `srv=-` did not come from us at all.
Provenance went first because it is the half that is always knowable: a refusal
that never reaches us can still be proved not-ours by its silence.

Three details that are the difference between a stamp and a decoration:

- **Appended last, always.** The courier splits the detail and reads `parts[2]` as
  the status, which is how a 500 is matched against the server's own note about
  it. A stamp inserted earlier would have silently broken that matching and turned
  the loudest line in the diary quiet.
- **An unreadable header is `-`, not an exception.** Opaque responses, cross-origin
  reads and body-less errors all fail `headers.get()`. A probe that throws inside
  the caller's `fetch` is worse than no probe.
- **The matcher's clauses must each be able to fail a test.** An `icons/` clause
  was written first and then deleted: removing it changed nothing, because
  `/icons/icon-192.png` is already excluded by carrying a dot. Both surviving
  clauses now have a path that only they exclude (`/_next/image` for `_next/`, the
  dotted files for the extension clause). A clause no test can fail is a clause
  lying about being needed.

**What this deliberately does not ship: handling time.** A header named
`x-elsku-ms` was written, built, deployed to a local server and measured — and it
said `1` while the route it forwarded to slept 250ms. `NextResponse.next()`
returns before the handler runs, so a number taken in middleware is middleware
overhead wearing the name "server time". The only way to see the handler's cost
from there is to `await fetch()` it downstream, which re-enters the chain and
buffers the body — a real cost on an app whose chat page polls every 3.5s. The
header was deleted rather than renamed, because §28.4 is not about avoiding a
wrong number, it is about not shipping one that reads like a right one. The
~8.5s wall stays measured end-to-end by the client, which is the number the reader
actually waits for.

The `Fetchish` response type grew an optional `headers` member rather than the
stamp being reached through a cast: a real `Response` has always had headers, and
a type that hides them forces a lie at every call site to work around it.

### 34.1 The last unstamped window, read the same hour the stamp deployed

The courier lifted 98 events at 17:37 UTC, minutes after `96cf9fa` went out. Every
line in it is build `097a2bf` — the build *before* the stamp — so this is the last
window that cannot say whose refusals they were. Read it as the baseline the next
lift will be measured against, not as a verdict on the stamp:

- `http:` eight `500`s at **9.3–19.1s** across six unrelated routes (`/api/stories`,
  `/api/notifications`, `/api/media/…`, `/api/telemetry`, `/api/ads/serve`,
  `/api/analytics`) — and beside them, `server said: the server logged nothing in
  this window`, with "no server note for" every one of the six. That is §32's shape
  repeating exactly: the failure and the failure to record it are the same failure,
  because `logError` writes through the `getDb()` the request already needed.
- `net:` eight `TypeError`s at **4650–4955ms** plus one `AbortError 300ms`. The
  spread is the finding: unrelated routes dying inside a 300ms band of each other
  is a connection failing once, not six handlers breaking independently.
- `slow:` **`GET /api/conversations 8885ms`** — the chat route itself, inside the
  same ~8.5s wall. This is the lead to pull next, and it is now measurable from
  both ends: the client's number is in the diary, and the response it came from
  will carry `srv=` saying whether our code spent it.

No `503`s this window, where §32's had eight on `/api/conversations`.

**What the next lift must be asked.** Whether its `http:` and `slow:` lines carry
`srv=<build>`. If a 9-second `500` arrives stamped, the time was spent in our code
and the route is the subject. If it arrives `srv=-`, our code never ran, and reading
our source for it — as §32 did for two rounds — was the wrong instrument pointed at
the right mystery. Either answer ends an argument; only the stamp can.

The video inbox, the same hour: `rep__68d499d3` on CPH2217, Android 13,
**dataSaver True**, ElskuApp/1.6.0, build `097a2bf` — `head:206 tail:206
nocache:206`, all with `cr=bytes … ar=bytes`; `tap: play with sound` → `playing` →
`frame presented` → `presenter: canvas wearing the picture, paint=painted`;
`currentTime 0.403`, `readyState 4`. A picture that played on a data-saver phone,
which is the r224→r226 fix holding on a real device rather than in a theory. The
one soft spot is `playProbe: pending`, and it is soft in every recent report: the
probe that exists to name the *reason* a picture did not start has nothing to say
when the picture did start, which is a probe with no vocabulary for success.

## 35. The stamp answered its first question, and the answer was a map

§34.1 asked the next lift one question: do its `http:` and `slow:` lines carry
`srv=<build>`? The lift of 213 events at 19:16 UTC answered it on every line —
`73af12f` throughout — and with the answer came the locus: the slowest lines in
the window were this app's own chat routes, on the chat list's 4-second poll:

    slow: GET /api/conversations 15487ms   srv=73af12f…
    slow: GET /api/conversations 12523ms   srv=73af12f…
    slow: GET /api/conversations/…/messages 12129ms   srv=73af12f…
    slow: POST /api/conversations/…/typing 19884ms   srv=73af12f…

Provenance said our code spent the time. The route's shape said how: after one
good main SELECT, the enrichment ran **two queries per 1:1 conversation** — the
peer's row, then the count of their unviewed statuses — inside a
`Promise.all(convs.map(…))`. The list cost `1 + 2N` round trips, every four
seconds, per active reader.

**Why no local test ever flinched, and what that obliges.** Against SQLite each
of those queries costs microseconds; the whole enrichment finishes before a
human could notice, so every suite that ever touched the route was green. In
production each query is a D1 network hop, and thirty-one hops queued behind
each other is what fifteen seconds looks like from a phone. The defect lived
entirely in the *cost model of the database it ran against*, which is the one
thing a local run cannot reproduce. §28.4 says verify the command against the
toolchain that runs it; when the toolchain that runs it is remote and expensive
per call, the honest local proxy is **the number of calls**. Hence the counting
querier: `src/lib/conversationRows.ts` takes a db-shaped interface, and
`tests/conversation-rows.mjs` hands it a fake that counts, pinning two round
trips for N=1, 3 and 9 alike. Batching turned `1+2N` into `3` and the contract
did not move a field.

**A counter blind to half the interface is not a counter.** The first counting
fake counted only `all`. Mutating the library to add a `db.get` per row — the
*exact shape of the original defect* — left every check green, because the old
code's per-row calls were `get`s. The mutation escaped until the fake counted
both verbs. An instrument that cannot see the failure it was built for is worse
than no instrument, because it prints a clean number while the defect walks past.

**The composer's single text was a mis-send, not an inconvenience.** The list's
own page held one piece of draft text for the whole app: switch conversations and
the half-written message travelled to the next chat's input box — a note to one
person sitting in another person's composer, one mis-tap from being sent. The old
code knew drafts were dangerous and answered by abandoning them; WhatsApp's
answer is better and is now this one: every chat keeps its draft, the composer
restores it on return, the cache holds it across a restart scoped per reader
(the outbox's rule for shared phones), and the row prints `Draft:` in
WhatsApp's red so the list itself says which chat still owes somebody a reply.
A live typer outranks your own unsent text on the row; sending spends it;
emptying the box empties it.

**A check that can run only once is not a check.** The pulse suite's flood check
posts 480 events and asserts the door cuts the window at 400, oldest first. It
passed on a clean ledger. Re-run minutes later it failed by exactly one event —
and then by more each run, 1440 flood rows deep — because the door's oldest-400
window now began inside the *previous run's* flood. The check was measuring its
own residue and calling it the door's behaviour. The fix is one `DELETE` before
the flood: a suite that leaves the ledger where it found it can fail for the
reason it was written for, every time, which is the only kind of failure a check
is allowed to have.

## 36. The home feed: grey boxes over a known answer, and three hops per poll

The round's screenshot was the home page: the statuses tray showing the
reader's own "Add status" tile and then **two blank grey cards**, the For You /
Trending switch, and a post whose portrait poster ran past the fold. Two of
those are defects with mechanisms; the third is a design question this round
deliberately did not touch (below).

**The grey boxes were placeholders for a question the phone had already
answered.** The rail's gate was `storiesLoading && !hasStories` — placeholders
whenever a load was in flight over an empty tray. But an empty tray is very
often the SETTLED answer: statuses expire after a day, so most mornings nobody
in the reader's world has a live one, and the previous fetch had already written
that empty list to the cache. `cacheGet` reads a stored empty list and a missing
key back identically, and the old warm-paint (`if (cached.length > 0)
setStories(cached)`) threw the negative cache away — so every cold start repainted
four grey boxes promising rings the phone's own storage knew were not coming,
for the whole round trip. Two fixes, both small, both pinned: `cacheHas(key)`
— presence, not content, is what separates "known empty" from "never asked" —
and state initialisers that paint the cached answer on the FIRST frame, because
an effect runs after the frame it was meant to save. The rail's placeholder gate
is now `storiesLoading && !storiesKnown`: true ignorance still gets placeholders
(a first-run reader staring at a bare tile is worse), known emptiness refreshes
in silence. A non-empty tray implies knowledge, which is why every old rail
check's props stayed honest without editing them.

**The feed paid three round trips per poll post, per page, twice.** The home
page's enrichment ran, for every served row of type `poll`, three queries inside
`Promise.all(rows.map(enrichRow))`: the poll row, its options with per-option
vote counts, and the reader's own vote. The same family as the chat list's 1+2N
(§35) on the page the reader opens first — and the home page prefetches BOTH
ranked tabs shortly after paint, doubling whatever a page costs. Now
`src/lib/feedPolls.ts` loads every poll on a page in three queries whatever P
is (the per-option vote count stays a correlated subquery INSIDE the options
statement, where the database answers it without a hop), two when nobody is
signed in, zero when the page carries no poll; the discovery blend gets its own
batch only when it actually runs. A counting querier pins the count constant in
P — and counts `get` as well as `all`, because this family's original defect
lived in per-row `get`s and a counter blind to `get` is a counter that watches
the bug walk past and prints a clean number.

**A latched source error was a verdict, not a retry.** The courier lift of
21:15 UTC carried rep__c5239978: a CPH2217 on data saver, trigger `stall`,
whose trail runs `error` → readyState 0, networkState 3 → and then THREE taps,
each answered `play REFUSED NotSupportedError: The element has no supported
sources` — while the same report's byte-range probes answered 206 and the same
clip played fine eight seconds later on the same model with the saver off. One
dropped fetch mid-preload latches a media element's error, and nothing in the
app ran the media load algorithm again: every later finger fall met a corpse.
Worse, the failure panel's "Try again" recovered by remounting via
`key={retryKey}` — a remount the APK shell never sees, because there the
presenter owns the element, so on exactly the phones that report, the retry
cleared the panel and left the dead element exactly as dead. The fix is one
verb at three doors: `load()` re-runs resource selection and clears the latch.
`askPlay` reloads before asking when `v.error` is set (a tap on a dead clip IS
a retry, in the person's own words); the panel's button reloads the living
element beside its remount; and `onPlaying` clears a failure panel that
playback has contradicted. Two doors carry DOM proof in tests/video-recovery.mjs
(own suite, own jsdom — joined to the autopsy's thirteen mounts in one process
the document outgrew the runner's memory); the third is pinned, because in
jsdom its DOM proof spins the frame-repair path past the runner in the mutated
state only, which would make the check unable to report its own verdict — a
check that cannot say "I failed" is not a check, so the pin says it instead.

**Considered and left, with reasons.** The portrait poster running past the
fold (so a post's like/comment row sits below a thousand pixels of image) is
real, but capping feed media means changing the aspect reservation inside the
most battle-scarred component in the app — the video presenter whose pause,
canvas and data-saver behaviour took rounds r224–r226 to settle — and the big
brands do not agree with each other on the cap (Instagram crops at 4:5, X and
Facebook differ again). A design argument is not a defect proof; it waits for
its own round. Likewise the media route's `node:fs` fallback, which the previous
window stamped as two production 500s on post media: on Workers the disk it
reads does not exist, so guarding the fallback changes the error, not the
outcome — the fix is in how uploads are stored, which is an architecture round.

## 37. "Comments (5)" over three rows: a headcount must equal its thread

The round's screenshot titled the comments sheet "Comments (5)" above three
visible rows. A number on a page is a report (§28.5), and this one reported a
thread nobody could read. Two mechanisms, one lie:

**Orphans.** Removing one comment removes its replies with it — the DELETE
route says so, and it is the only sane policy: a reply to a removed comment is
a sentence in a conversation that no longer exists. Account deletion
disagreed. It removed the leaver's comments but not the replies other people
had written under them, leaving rows whose `parent_id` points at nothing. An
orphan is neither a root (it has a parent) nor a reply to any rendered root
(its parent is gone), so no sheet ever draws one — while every
`COUNT(*) FROM comments` counts it. Five rows in the table, three drawable,
header five.

**A stale number resurrected.** The header read
`Math.max(post.comment_count, comments.length)`. The post object arrives from
the feed and the feed arrives from cache, so a count fetched minutes ago
outranked the thread on screen; max(), meant as a safety net ("never show
fewer than the post claims"), was a machine for printing stale numbers over
fresh ones. Either mechanism alone reproduces the screenshot; both were live.

The fix is one clause in one place — `renderableCommentClause(alias)` in
`src/lib/commentThreads.ts`: a comment is renderable, and therefore countable,
if it is a root or its parent still exists. The thread query and every
reader-facing per-post count (the served feed count, the ranking signal, the
post route, the author's insights, the re-engagement scorer) read through it,
so the header, the feed bubble, "View all N comments" and the thread cannot
drift apart again (§29.5). Account deletion now cascades replies so no new
orphans are born; the clause heals the old ones by silence. The admin activity
meter keeps its raw count on purpose: it counts work that happened, not a
thread a person can read. And the sheet's header counts the rows it can draw —
roots plus replies whose parent is in the payload — so even a payload that
somehow carries an orphan counts and draws the same three.

**While the sheet was open, nothing happened.** The chat live-polls; the
comments sheet fetched once on open and again never, so a friend's reply
arrived only on reopen. The sheet now refreshes on an interval while it is
open: silently (no loading state, no scroll yank — the list is replaced where
it stands), skipped while the tab is hidden so a background sheet spends
nobody's radio, dead with the sheet, and it closes an edit or a reply target
the server no longer has rather than letting a person type into a ghost.

Tests: `tests/comment-thread.mjs` — the header equals the drawable thread over
a payload carrying orphans and a post object claiming more; an arriving reply
appears mid-draft without touching the draft; the poll dies with the sheet and
sleeps in a hidden tab; the clause, the cascade and the honest header pinned
at their sites; and a live check that inserts an orphan into a running
server's ledger and watches the thread query refuse to return it. Four
mutations caught: the stale header back (4 failures), the poll removed (4),
the clause out of the thread query (1), the cascade out of account deletion
(1).

## 38. The banner waited for a thumb: one flight per init, and a witness that outlives the victim

The screenshot that opened this round carried two honest notices on the home
page — an amber "Elsku didn't send this back. Your connection is fine — try
again in a moment." over the dead stories rail, and a grey "Showing the last
copy that loaded" over the cached feed — each with a Retry button, each
waiting for a thumb. The copy was right. The waiting was the defect: the
pulse diary had already stamped the episode twice, on two consecutive
deploys. Eight 500s inside 12.7 seconds on `b95d1aa`; eight inside 6.3
seconds on `ad4b29d`. Every route family at once — wallet, feed, ads,
onboarding, conversations — no shape but "all of them, for a few seconds,
right after a wake". And under both windows the same sentence: *the server
logged nothing*, because `logError`'s first await was `getDb()` — the witness
died with the victim. The previous round called it infrastructure and noted
it without chasing. It came back on the very next deploy, which is the
standing test between "episode" and "pattern".

**The race was a code shape after all.** `getDb()` guarded schema init with
a boolean that flips only *after* a dozens-of-hops chain (`initSchema` +
`seedIfEmpty`) finishes. A wake burst — the home page alone fires feed,
stories, conversations, ads, wallet and onboarding in parallel — arrives
while the flag is still false, and *every* caller starts its own stream of
DDL against the same D1 database. N concurrent `ALTER TABLE` streams is lock
contention wearing a route handler, for exactly as long as the init takes:
the 6–13 second all-route 500 window is the init's own duration. The local
branch had the identical shape (`localDbClient` assigned post-init).

**One flight, N−1 riders.** Both branches now keep a single in-flight init
promise; concurrent callers collapse onto it and receive the same client.
A failed flight clears its own slot — the next caller gets a fresh attempt,
never a cached rejection — so the server self-heals with no human tap, and
the failure is pushed to the ring before it propagates. The reruns are safe
by construction: `runMigrations` already tolerated duplicate columns and
deferred missing tables, and the USD one-off is gated by `elsku_migrations`.
The flight counters (`initRuns`, `flightsCollapsed`, `lastInitMs`) ride out
through the diagnostics door, so a burst that ever doubles again names
itself in the diary instead of inferring itself from 500s.

**A witness that outlives the victim.** `src/lib/serverRing.ts` is a bounded
in-isolate ring — two hundred entries, push never touches the database and
never throws. `logError` rings *first* and writes to the database second;
when the database write fails, that failure is itself a ring entry
(`error-log-db-unreachable`), so the mute episode can never be mute all the
way down. The courier's keyed door used to call `getDb()` before it could
say anything — during the very windows it exists to describe it 500'd like
everything else and the courier lifted silence. It now answers 200 no matter
what: reports when the ledger is reachable, and *always* the last forty ring
entries, the init stats, and an honest `dbNote` saying why the ledger part is
empty (§28.5: an empty section must say why it is empty). The courier counts
the ring beside the reports, lifts ring-only windows, and dedups entries by
their millisecond stamps.

**The ladder behind the banner.** A `server`-class failure — the stamped
transient episode — now retries itself: 4s, 8s, 16s, doubling with a second
of jitter so a fleet never knocks in unison, capped at five minutes. A
success clears the notice through the surface's own loader (the only honest
way for a banner to disappear) and resets the ladder. A hidden tab sleeps
and wakes into an *immediate* retry — the human is back, the episode has had
its whole dark window to end, and making them wait another rung is the
archaeology this round exists to prevent. An offline phone does not poll:
it waits for its own network event, because polling a radio that is off is
a battery, not a retry. The shell rides the ladder on exactly the two
surfaces in the screenshot — `feedFailure`/`loadFeed` and
`storiesFailure`/`loadStories` — and the Retry buttons stay: self-heal
shortens the wait, it does not confiscate the choice.

Tests: `tests/db-init.mjs` — a six-deep burst on the real modules runs one
init flight (five collapse, same client); a broken local path rejects every
rider, rings, and self-heals with no reset; a locked-D1 burst starts exactly
*one* schema stream and a poisoned slot is caught by the fresh-flight retry;
`logError` rings before it touches the database; and a live call into the
real door handler — with the database down — answers 200 carrying the ring,
the stats and the `dbNote` (the door's secret key is stood in for by a
scoped test double; the key check itself is pinned and proven in production
by every courier lift). `tests/failure-retry.mjs` — the ladder fires and
climbs with no thumb; success clears and resets it; offline never polls, a
hidden tab sleeps, waking retries immediately; only `server`/`unknown` are
retryable and a real 500 from a live socket classifies as `server`; the
backoff math is exponential, jittered and capped; the shell's two hook lines
pinned. Nine mutations caught across the two suites (naive `getDb`, poisoned
local slot, de-ringed `logError`, door-speaks-last; non-retryable server,
flat ladder, dropped stories hook, sleeping wake, un-reset success), and the
courier formatter proven three ways offline: fresh lift, deduped lift, and a
ring-only lift with every report already carried.

**Amendment, 2026-12-29 — the network event the ladder never listened for, and
three notices for one outage.** The owner's next screenshot arrived with the
internet already back (4G lit) and FOUR notices stacked on the home screen:
the offline-copy banner fixed over the header, the connection banner clipped
mid-sentence underneath it, the stories rail's "Couldn't reach Elsku…" panel,
and the feed's stale strip — all for one launch-moment drop. Three defects,
each now pinned: (1) `network`/`offline`/`timeout` failures refused the
ladder (rightly — no polling a dead radio) but nothing re-asked when the
radio returned, despite this section's own "waits for its own network event"
promise having no listener behind it; `useFailureAutoRetry` now subscribes to
`online` and to waking into view for exactly those classes, once per event,
never while hidden. (2) The notices stacked because each layer spoke
independently: the shell now computes one `noticeCovered` (offline copy
served OR connection trouble) and home panels under it go `quiet` — retry
button and a screen-reader-only sentence, no visible repetition — while a
`panel` that owns an empty content area is never hushed. (3) The offline-copy
banner was a `fixed` overlay that covered the sticky header (and, in the
build the screenshot ran, clipped the banner beneath it): it now renders
in flow inside the header, in the connection banner's own slot family, and
it clears itself when `/api/build` proves the served copy IS the current
build — the worker knows only that the network failed, never the copy's age,
so a launch blip no longer latches an "older copy" alarm until Reload.

## 39. "Comments (5)" over three rows, again — one reply deeper than we looked

The r234 screenshot titled a sheet "Comments (5)" over three rows, and r234
fixed it by making the headcount *the thread the sheet can draw*. This
round's screenshot put the same lie back on the owner's phone: "Comments
(5)" — two roots and one reply drawn. The fix had a hole exactly one reply
deep. The count asked "is my parent in the payload?" and a reply-to-a-reply
answers yes. The renderer asked nothing: it mapped roots and, under each,
`repliesOf(root)` — one level, forever. So depth-2 replies were counted by
the header and drawn by nobody. The orphan test that proved r234 could not
see it: an orphan fails *both* questions together, which is consistent; a
depth-2 reply passes the count's question and fails the renderer's, which
is the bug wearing a passing test.

**Two truths can disagree; one walk cannot.** The sheet now builds rows and
headcount from a single depth-first walk: roots in payload order, each
root's children in payload order beneath it, grandchildren beneath them, a
seen-set as cycle guard. What the walk visits is drawn; the headcount is
what the walk visited — not a filter over the payload that happens to
resemble it. A comment the walk cannot reach (an orphan, which the server
clause already excludes from the query) is still neither drawn nor counted,
together, exactly as r234 promised.

**A phone is 360px wide.** A reply indents once (`pl-9`), a reply-to-a-reply
twice (`pl-14`), and depth three and beyond sit at the same second indent:
a thread five deep must still leave room for the sentence. WhatsApp-grade
threading on a narrow screen is capped indentation plus every voice
visible, not infinite nesting.

**The optimistic cut takes the server's subtree.** `DELETE /api/comments/:id`
cascades replies-of-replies since r234; the sheet's optimistic removal used
to drop only direct replies, leaving grandchildren on screen whose parent
the server had just buried. The client now marks the whole doomed subtree
before cutting, so the rollback snapshot and the success state agree with
the ledger.

Tests: `tests/comment-thread-depth.mjs` — a four-deep chain draws every row
in walk order with the header equal to the rows and the indent capped at
two; an orphan in a deep payload is neither drawn nor counted; a real tap
path (options menu → Delete comment → confirm) removes a mid-chain comment
with its whole subtree and the count follows; source pins keep the walk,
the cap, the subtree cut and the cycle guard in place; and a live probe
inserts root→reply→reply-to-reply into a running server's ledger and reads
the thread endpoint to prove the query hands the walk the whole chain. The
r234 suite still passes untouched (6/6). Four mutations caught: the walk
stopping at depth 1 (the r234 hole, 3 failures), the headcount reading the
payload length (3), the optimistic cut dropping only direct replies (2), and
the indent cap removed (3).

## 40. The diary's one constant line was our own hand: the feed aborting itself

Read every pulse digest since the diary began and one line is always there,
on every build, in every window: `GET /api/feed AbortError` at ~200-270ms.
Not the network failing — the app aborting its own in-flight feed load.
`loadFeed` opened with `feedAbortRef.current?.abort()` on *every* call, so a
poll tick, a retry-ladder attempt or a refresh landing while a load was
still in flight killed that load a fifth of a second in: radio spent for
nothing, a response never arriving, and an error line in the diary that
reads as failure and is bookkeeping. On a data-saver phone that is not
noise, it is battery and bytes burned to produce a lie in the one channel
the sandbox can read. The messages loader already knew better — it aborts
only `if (switching || opts?.force)` — and the feed never learned the
lesson.

**Join, don't kill.** `src/lib/feedFlight.ts` holds one in-flight flight per
key. A trigger on the key already in flight returns the same promise: the
data coming back is fresher than a second request's would be, and the
second request would only have aborted the first. A trigger on a
*different* key cancels the in-flight one, because a tab the reader left is
radio spent on posts they will not see. When a flight settles — success or
failure — the slot clears, so the next trigger is a real request again and
the retry ladder can never join a ghost. The `reqId` guard already made
stale *responses* harmless; the abort was never protecting the screen, only
killing the wire.

The owner's eyes verified the r236 thread on a phone ("Comments (5)" over
five rows, both reply-to-a-reply voices drawn at the capped indent), and
this round re-verified it with the repository's own: the exact thread shape
seeded into a running server's ledger, read back through the real endpoint,
and rendered by the real sheet in a real DOM — header five, rows five,
indents root/root/reply/deep/deep. §0 says report outranks theory; a fix
nobody has looked at is a claim, not a fix.

The other standing probe family — the CPH2217 mid-stream `error` at
currentTime 33 with healthy 206 ranges and a play refused by our own pause —
is triple-handled already (tap-means-play-until-proved, one retry when our
own pause interrupts, autoplay backing off to a tap after two refusals, and
r233's `load()` for latched source errors), and #341 has carried nothing new
since the builds that contain all of it. Silence where a defect used to
speak is a finding (§0): noted, not chased, and the next report that names
it reopens it.

Tests: `tests/feed-flight.mjs` — a same-key re-trigger joins (one start,
zero aborts, identical promise); a different key cancels exactly the stale
request and the new flight lands; a settled flight clears its slot and the
same key fetches again; a failed flight clears its slot and every joiner
feels the failure; pins keep the join, the cross-key cancel, the
settle-clear, the routed `loadFeed`, the absent `feedAbortRef` and the
messages loader's switch-or-force discipline in place. Four mutations
caught (join removed 1, cancel removed 4, settle-clear removed 4, bare
self-abort restored 3).

---

## 41. The tabs counted a source nothing filled: Posts (0) over People (7)

A phone opened Search and the screenshot made the diagnosis before any code
was read: "PEOPLE YOU MAY KNOW" with real rows and "TOPICS NEAR YOUR LIKES"
with a real chip sat directly above tabs reading **Posts (0) / People (0) /
Topics (0)** and a Trending Topics pane apologising "No topics yet" — while
the suggestions above them had no trouble at all.

Two sources on one screen, disagreeing. The suggestions fill from their own
effect (`view === "discover" && me && !discoverLoaded`), so they worked. The
tabs, the "People on Elsku" and "Latest Posts" panes and the Trending Topics
chips all read `searchRes` — and `searchRes` had exactly one intended loader:
a `void loadSearch("")` in the mount effect. `loadSearch` opens with
`if (!me) return;` (correct: the route 401s anonymous queries), and at mount
`me` is always null. The call was a permanent no-op wearing the costume of a
loader, and nothing ever re-fired it. The door was never the problem — a live
probe of `GET /api/search?q=` answered 200 with people, posts and nine
trending tags the whole time. The client simply never asked.

The fix is the pattern the suggestions pane already had: an effect beside
`loadSearch` that fires once per entry into Search with a member signed in,
re-armed on leave so counts don't go stale between visits, with a ref keeping
`me`/query identity churn from re-firing mid-session. The dead mount call is
deleted and the spot says why, so the next reader cannot "restore" it and
believe the page loads. The `if (!me) return;` gate stays for the debounce
path — a signed-out tab must never fire search queries.

Verified with the repository's own eyes against a running seeded server: the
script mounts the real app, signs a member in, accepts the Terms gate, taps
the Search tab and reads the screen. Pre-fix it FAILED seven checks
reproducing the phone exactly (tabs `["All","Posts (0)","People (0)",
"Topics (0)"]`, zero `/api/search` calls, the apology over nine tags);
post-fix it passes with Posts (4), People (5), Topics (9) and the chips
drawn. `tests/search-load.mjs` 5/5 pins both halves — the effect that fills
`searchRes`, and the labels and panes that read it — plus the route's
empty-query branch; five mutations caught (fire neutered, a count pointed at
`discoverPeople`, the route's users emptied, the mount loader restored, a
pane gated on suggestions).

The battery then caught a defect of our own from the last round: r237b
raised the courier's errors ladder from four attempts to six and pinned it
in `db-init`, but `tests/app-pulse.mjs` still pinned `-lt 4` — r237b ran
db-init and never ran app-pulse. The pin now names six, and the workflow's
own stale "four attempts with 45s" comment tail went with it,
mutation-proved. The lesson is older than the fix: a pin moved in one file
is a pin orphaned in another; the battery is the instrument that reads every
file at once.

Probes on the inbox: `POST /api/media/upload 403` on build `38579ff` is a
designed refusal with an explanatory body (uploads off for the platform, the
account, or documents-as-products only), and the call site already shows
that sentence to the member — a status line in the digest, not a defect. The
newest #341 report is a healthy canvas control (painted, 30 frames, playProbe
accepted, ranges 206 head/tail/nocache): positive evidence for the
triple-handled media family, nothing to chase.

---

## 42. The status composer is the screen, and Close Friends is a wall

The owner's screenshot: WhatsApp's status compose — full-bleed preview, a
caption field, "Your story" / "Close Friends", one send. Ours was a centred
card that promised three things the viewer never did: text drawn ON the
photo (the viewer renders `content` as a caption BELOW it), font buttons
that were never sent to any server, and no audience at all — every status
went to every follower.

The composer is now the full screen: Back (which costs a discard-confirm
when there is work on the screen), the preview the way every viewer will see
it (contained, never cropped, over the status colour that fills the
letterbox), a caption field that maps to the field the viewer renders, and
the bottom bar — Your story, Close Friends, one send. The tool rail carries
only tools that survive the trip: Aa focuses the caption, stickers land in
it, the palette is the background the viewer paints. Icons with no engine
behind them (music, effects) are not drawn: a dead button on a compose
screen is a promise the app cannot keep.

Close Friends is a wall, not a pill:

  * `stories.audience` ('all' for every existing row via the migration) and
    `close_friends (user_id, friend_id)` — both in `db.ts` beside the other
    shared tables;
  * `GET /api/stories` AND the chat-row rings filter: the author, or a
    listed friend who ALSO follows — the list narrows the feed, never
    widens it;
  * POST and PATCH validate the audience: an unknown value is a 400, never
    a silent widening of who can read the status;
  * `POST /api/stories/[id]/view` refuses a viewer the feed would hide —
    otherwise "who viewed" would name strangers who never saw it, and an id
    probe would become an existence oracle (gone/expired answers ok, no
    oracle either);
  * `/api/close-friends` accepts only people the member follows, capped at
    50 — the picker offers the same source, so a hand-crafted request
    cannot add names the sheet never showed;
  * account deletion drops close-friends rows BOTH ways — D1 enforces no
    foreign keys, so the cascade that would have done it for free has to be
    written down (`OWNED_ROWS`).

Verification: `tests/status-compose.mjs` 9/9 pins the surface, the payload
and every server clause — nine mutations caught, one per check.
`tests/api-e2e.mjs` 13b proves it LIVE against the running server: the mate
sees both statuses, the stranger never sees the close one, the stranger's
view is refused (403) while the mate's records and names him, flipping the
audience flips who sees it, both validations 400, and all three accounts
delete themselves afterwards. `tests/conversation-rows.mjs` 10/10 with the
ring query re-pinned at eight args / eight marks and a runtime
`close_friends` match — a green dot over a hidden status is a ring that
lies. Eyes-on against the running server: 17/17 — tray → full screen →
chrome → picker (Done dead at zero names) → type → publish → live in the
feed with `audience: all`. Battery 81/7 (88 suites); the five server-down
suites verified with it down.

---

## 43. Text on a status canvas is an object, not a fixed caption

The screenshot is a text-only status — a green canvas and “Happy birthday to
you” near the top — with the ask: move the text anywhere on that canvas and
scale it. The r239 composer could type the words, but its textarea stayed in
one place and the viewer had no geometry to paint. A position control that
only moved a preview would be another promise the publish path could not keep.

Aa now switches between editing and arranging. In arrange mode, dragging the
canvas moves the text (not just the glyph, so a thumb can grab it from
anywhere); a two-finger pinch moves and scales together. The Text size range
and +/- buttons provide exact, accessible sizing, and arrow keys nudge the
focused text by one percentage point (Shift = five). A short hint states the
gesture. The composer clamps the displayed text box inside the canvas and
marks a changed position or scale as dirty, so Back still asks before losing
work.

The placement travels end to end: `stories.text_x` / `text_y` are normalized
canvas percentages (default 50 / 18); `text_scale` is a multiplier (default
1, bounded to 0.5–3). The additive migration gives old statuses that default.
POST validates finite numbers and stores the normalized layout; PATCH
validates too and inherits omitted geometry from the current row, so changing
a caption or audience does not reset placement. Stories GET carries the
columns, and the text-only viewer paints those same coordinates and scale.
Photo captions remain below the contained photo, per the earlier compose /
viewer contract; this ask was the text-only canvas in the screenshot.

Eyes first: #341's latest reports are still on the prior production build and
show a painted canvas with head/tail/nocache ranges all 206 — healthy controls,
no media incident to chase. #357's latest 277-event lift also contains no
fresh 500 cluster; its events are attributed to the older `2da7327` and
`b95d1aa` builds, with one `video-report` 401 on the session-required door.
It does not say whether that request had a session. No boot for the new
`f2d908c` deploy has appeared in the diary yet; watch for it in the next lift.

Verification: `tests/story-text-layout.mjs` 9/9, M1–M9 each caught by exactly
its own check and the five source files restored byte-identically. The live
api-e2e round-trips POST (72, 31, 2.2), PATCH (19, 84, 0.7), and GET; a
content-only PATCH preserves that layout, while a string coordinate is a
400. Eyes-on in the real DOM: type → drag → two-finger pinch → slider →
publish → stored row → viewer paints the same x/y/scale. `test:status-compose`
remains 9/9. Battery **82/7** (89 `test:*` keys; the known seven only:
`backnav:legacy`, `fcm`, `payment`, `withdraw`, `settle`, `money`, `all`);
the five server-down suites pass. Type-check and production build are clean.

---

## 44. Photo statuses can be zoomed out and moved around the canvas

The photo-status screenshot asked for Instagram-style framing: zoom out and
reposition the image, not only the text-only status from §43. The composer
shows the full contained photo at 100%; dragging pans it, and a two-pointer
pinch pans and zooms together. Photo zoom has an accessible 25–400% range,
+/− buttons and a Reset control. The clip stays fixed to the canvas; zooming
out exposes the selected status background. The caption remains below the
image, outside its transform.

`stories.media_x` / `media_y` are percentages of the canvas offset from its
center; `media_scale` is the fit-size multiplier. A shared validator bounds
untrusted input; the composer further clamps the image against the visible
canvas from the decoded dimensions. POST persists the normalized transform,
PATCH inherits omitted values, GET carries the columns, and the viewer paints
the same layout. Status uploads send width / height hints so the viewer can
reserve the photo's real shape. Existing rows migrate to centered fit.

Verification: the story-media-layout suite is **10/10** (defaults/clamping,
validation, gesture contract, controls, bounds, upload dimensions, viewer, schema
and API persistence); the actual composer DOM flow is **4/4** (drag, pinch,
zoom-out, and saved PATCH payload). Story-text-layout and status-compose remain
**9/9**; api-e2e passes **14/14**, including photo create/edit/read and
caption-only layout preservation; TypeScript and production build are clean.

---

## 45. A new text-only status opens with its prompt centred

The latest composer screenshot placed “Type your status...” near the top of
the canvas. The request is to put it at the centre. Text-only statuses now
start at 50% / 50% by default, so the empty prompt and the text typed into it
share the same centred anchor. This is only the starting position: statuses
with saved custom coordinates keep their existing placement.

Verification: story-text-layout **9/9**, real composer DOM **2/2**, API E2E
**14/14**, and TypeScript / production build pass.

---

## 46. Statuses accept video and can carry text over photo or video

The status picker now selects supported photos or MP4/WebM video. Images keep
using the on-device compressor; clips upload unchanged through the existing
story media endpoint (its server-owned video cap is 25 MB). The composer shows
a native inline video player and keeps measured width/height hints so the status
viewer can reserve the clip's frame shape. The viewer already routes either
MIME through `PostMedia`, including its playback/recovery behavior.

Aa edits a new, optional `overlay_text` value, shown above the chosen media.
The existing `content` field stays a distinct below-media caption, so older
photo statuses keep their captions and a new status can use both. The overlay
shares the existing text position/scale (`text_x`, `text_y`, `text_scale`),
which are persisted on create/edit and painted by the viewer. The additive
`stories.overlay_text` migration defaults legacy rows to no overlay. Removing
media carries any overlay words back into the text-only status instead of
silently discarding them.

Verification: story-media-layout **11/11**, composer photo/video overlay DOM
**7/7** (video upload and preview, independent overlay drag, photo
pan/pinch/zoom, video player, caption, and saved PATCH payload), story-text-layout **9/9**, centered prompt DOM **2/2**,
status-compose **10/10**, API E2E **14/14** with photo/video overlay persistence,
TypeScript and production build clean.

---

## 47. Status text overlays support custom colour, font presets, and formatting

The status editor has a horizontal font preset selector (Signature, Editor,
Poster, Bubble, Deco, and Typewriter) plus a text toolbar for colour, italic,
outline, left/center/right alignment, a text background, and glow. Each control
updates the canvas preview immediately. Colour, font, and formatting values are
saved with the status and restored by the viewer for both text-only statuses and
photo/video overlays; the separate media caption is not restyled.

Existing font IDs remain compatible: `classic` is displayed as Editor, `serif`
as Poster, and `cursive` as Signature. New Bubble and Deco IDs join the safe
font allowlist. Additive formatting columns default to plain, centered text; the
API validates all controls and PATCH preserves values it does not change.

Verification: story-text-style **9/9**, photo/video composer DOM **11/11**
including keyboard preset navigation, real toolbar interaction and saved payload, API E2E round-tripping,
TypeScript and production build.

---

## 48. Status media and overlay text rotate independently

The status composer gives text and photo/video media separate angle sliders,
15-degree rotate buttons, and reset actions. The preview rotates each layer
around its own centre, and the saved angle is restored while editing and applied
in the published viewer. Rotated text/media dimensions are included in canvas
position bounds. The below-media caption remains a separate, unrotated field.

`text_rotation` and `media_rotation` are additive story columns with a 0°
default for existing statuses. The API validates finite numeric values bounded
to -180°…180°; editing only a caption preserves both angles.

Verification: story-rotation **6/6**, photo/video composer DOM **8/8**,
story-media-layout **11/11**, story-text-layout **9/9**, status-compose
**10/10**, TypeScript and production build. Focused rotation API integration
passed create/edit/readback, caption-only preservation, validation, and delete.
The broader API E2E was blocked because the local D1 runtime could not see its
`amara_dev` fixture before reaching its workflows.

---

## 49. The home Stories rail paints a video's first frame

A video status card used to ignore `media_lqip`, so it showed only the chosen
background colour, the author's avatar and a play glyph. The status upload now
captures frame zero from the local video bytes without seeking or playing it,
then sends that compact thumbnail through the existing validated media upload.
The story API inherits dimensions and thumbnail from the asset on create and
re-reads them when media is replaced during edit, preventing a stale frame from
surviving a video change. The story list returns those fields, and the rail
paints the saved frame behind the play affordance; text statuses and videos
without a valid thumbnail keep the colour fallback.

The status-only capture uses a clearer 64px edge (with smaller retries under
the existing 1,600-character LQIP cap) because the normal 24px blur-up reads
as a wash when stretched across a 104px story tile. Existing feed videos keep
their established midpoint frame behavior; no remote video is fetched just to
paint the rail. Older statuses that have no saved thumbnail retain the
background fallback until a newly measured upload is available or they expire.

Rule 4 fail-first: the real-DOM rail test failed because no frame image was
rendered (**1 failure**), the composer upload test failed because no `lqip` was
sent (**1 failure**), and the API replacement-media test failed because PATCH
kept the old thumbnail (**1 failure**). After the fix, the rail DOM test passed
**1/1**, status media composer DOM **12/12**, video-instant **45/45**, LQIP API
integration **20/20** (asset-to-status inheritance and replacement),
media-polish **19/19**, API E2E **14/14**, DB-init checks, TypeScript and diff
checks, and the production build (**86/86** static pages).

---

## 50. Your uploads shows the selected video's frame, even in Data Saver

A selected status file and a published status are separate records. The status
composer currently uploads the selected media asset to `/api/media/upload`
(`purpose=story`) while staging it, then creates the `stories` row only when
Publish is tapped. Before that POST, the asset is legitimately in **Your
uploads** and marked **Not in use**; that label means no post/story references
it yet, not that the video is missing or the status was published.

The frame was already stored as the small, validated `media_assets.lqip` when
the status video was selected, but the profile-media endpoint omitted that
column. In Data Saver the gallery also deliberately skipped the `<video>`
element to avoid fetching clip bytes, leaving only a generic play icon. The
endpoint now returns the validated LQIP under the same owner/public visibility
rules as the asset, and the gallery paints that still frame in Data Saver. In
regular mode it is the video element's `poster`, so the frame appears before
metadata/frame decode. Both paths retain the play badge; Data Saver never has
to fetch the full video to paint a tile. Older assets with no stored frame keep
the existing icon fallback.

Verification: profile-media **25/25** proves the validated thumbnail survives
into both allowed owner and public API results; the real-DOM gallery checks Data
Saver renders that frame without a `<video>` and regular mode uses it as `poster`
while keeping `preload=metadata`. Story media composer DOM **12/12**, status
compose **10/10**, story media layout **10/10**, LQIP API integration **20/20**,
TypeScript, production build (**86/86** pages), and `git diff --check` also pass.