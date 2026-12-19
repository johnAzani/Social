/**
 * The workflow that ships production, and the two ways it lied this round.
 *
 * `deploy-cloudflare.yml` is the only thing standing between a merge and the
 * app people actually use, so its log has to mean something. Two defects found
 * in one lift, both about a step shouting when it should have been quiet and
 * staying quiet when it should have shouted:
 *
 *   1. **"Bake APK availability canary" killed the whole deploy on a 404.** A 404
 *      is not a failed lookup — it is the answer "this release does not exist
 *      yet", and it is what the first deploy after an APK version bump ALWAYS
 *      sees, because this job and `Build Android APK` start from the same push.
 *      The step exited 1, every later step was skipped, and main was not deployed
 *      at all. Worse, the recovery re-deploy is gated on the APK build
 *      *succeeding* — so a Gradle failure would have meant no web deploy either,
 *      with nothing but two red Xs to explain it. The canary's own documented
 *      promise is "any lookup problem bakes `false` and the dialog stays hidden
 *      rather than offering a missing APK". A canary that can stop the deploy is
 *      not a canary.
 *
 *   2. **"Ensure R2 media bucket exists" cried wolf on every green deploy.** It
 *      ran `r2 bucket create` through the wrangler action with
 *      `continue-on-error: true`. The bucket has existed for months, so the
 *      command failed with Cloudflare code 10004 ("already exists, and you own
 *      it") on every deploy after the first, and the action emitted three
 *      failure-level annotations that `continue-on-error` does not suppress.
 *      Permanent red on the one workflow whose health matters most is how a real
 *      red gets skimmed past (§26.1). And it was blind the other way too: with
 *      continue-on-error, a genuine R2 or auth failure — the case where media has
 *      nowhere to go — looked exactly like the routine one.
 *
 * Both fixes were verified by extracting the step's own shell and RUNNING it
 * against the answers the API can give (§28.4: verify the command against the
 * toolchain that runs it), and both pins here were mutation-tested (§28.6: a pin
 * that has never failed is a comment with an exit code).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const wf = readFileSync(new URL("../.github/workflows/deploy-cloudflare.yml", import.meta.url), "utf8");

/** Pulls one step's `run:` block out by name — the command that RUNS, not prose about it. */
function stepShell(name, nextName) {
  const re = new RegExp(
    `- name: ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n[\\s\\S]*?\\n        run: \\|\\n([\\s\\S]*?)\\n      - name: ${nextName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`
  );
  const m = re.exec(wf);
  return m ? m[1].replace(/^ {10}/gm, "") : "";
}

const canary = stepShell("Bake APK availability canary", "Set up Node");
const r2 = stepShell("Ensure R2 media bucket exists", "Deploy to Cloudflare Workers");

let passed = 0;
let failed = 0;
const check = (label, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${String(err && err.message).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

console.log("\nThe deploy workflow: quiet when routine, loud when it matters, and never stopped by either\n");

check("both steps were extracted from the workflow, not from a comment about it", () => {
  assert.ok(canary.length > 800, `canary step extracted ${canary.length} chars — a rename or a re-indent must not silently empty this`);
  assert.ok(r2.length > 300, `r2 step extracted ${r2.length} chars`);
  assert.match(canary, /app-update\.json/, "and the extraction really is the canary step");
  assert.match(r2, /r2 bucket create kora-media/, "and really is the bucket step");
});

check("a release that does not exist yet bakes false and lets the deploy go on", () => {
  assert.match(canary, /\[ "\$HTTP" != "404" \]/, "404 is kept out of the lookup-failure branch");
  const branch = canary.split('if [ "$HTTP" = "404" ]; then')[1] || "";
  assert.ok(branch.length > 200, "and it has a branch of its own");
  assert.match(branch, /available": false/, "which bakes the documented safe answer");
  assert.match(branch, /exit 0/, "and continues — the first deploy after every version bump depends on it");
});

check("a lookup that genuinely failed still refuses to bake a stale canary", () => {
  // The 404 carve-out must not widen into "any answer is fine": a 5xx or a dead
  // curl cannot be told apart from "not published yet" by an honest reader, and
  // silently baking false on those is how the update dialog went missing before.
  assert.match(canary, /::error::GitHub release lookup failed/, "one loud error");
  assert.match(canary, /--retry 4 --retry-delay 5 --retry-all-errors/, "after four retries");
  const failureBranch = canary.split('::error::GitHub release lookup failed')[1] || "";
  assert.match(failureBranch, /exit 1/, "and that one still stops the job");
});

check("an existing bucket is the expected answer, and says nothing at error level", () => {
  assert.ok(!/continue-on-error/.test(wf.split("- name: Ensure R2 media bucket exists")[1].split("- name: Deploy to Cloudflare Workers")[0]),
    "the step handles its own outcomes now, instead of asking the runner to swallow whatever it emits");
  assert.match(r2, /grep -qE "10004\|already exists"/, "code 10004 — 'already exists, and you own it' — is recognised as success");
  // Bounded to the branch itself: the text after the `if` also contains the
  // error path, so an unbounded split "found" an ::error:: inside the quiet
  // branch and failed for a reason that had nothing to do with the workflow.
  const existsBranch = (r2.split('grep -qE "10004|already exists"; then')[1] || "").split("\nfi")[0];
  assert.ok(existsBranch.length > 20, `the quiet branch is ${existsBranch.length} chars — the split must land inside it`);
  assert.match(existsBranch, /exit 0/, "and exits cleanly");
  assert.ok(!/::error::/.test(existsBranch), "with no error annotation: this is what happens on every deploy for ever, and it must not train anybody to ignore red");
});

check("a real R2 failure is named once, and still does not withhold the app", () => {
  // Everything after the two quiet branches: the failure path starts by dumping
  // what wrangler actually said, which is a sturdier landmark than counting `fi`s.
  const tail = r2.split("head -20")[1] || "";
  assert.ok(tail.length > 50, `the failure path is ${tail.length} chars — the split must land after both quiet branches`);
  assert.match(tail, /::error::R2 bucket check failed/, "one error annotation naming the consequence");
  assert.match(tail, /media may have nowhere to go/, "in words a reader can act on");
  assert.equal((tail.match(/exit 1/g) || []).length, 0, "and no exit 1: a bucket check is not a reason to withhold a deploy — the same coupling that cost main a deploy through the canary");
});

check("the web deploy no longer depends on the APK build having succeeded", () => {
  // The re-deploy after `Build Android APK` is gated on that build succeeding,
  // which is right: it exists to flip the canary to true once the asset is up.
  // It is only SAFE because the push deploy no longer dies when the release is
  // missing. Pin both halves so neither is "simplified" on its own.
  assert.match(wf, /github\.event\.workflow_run\.conclusion == 'success'/, "the re-deploy still waits for a successful APK build");
  assert.match(wf, /workflows: \["Build Android APK"\]/, "and still happens after it");
  // Line-anchored, because the whole-file form matched the two comment lines
  // that explain why continue-on-error was removed — a pin satisfied by the prose
  // about the defect instead of the defect (§28.6).
  assert.ok(!/^\s*continue-on-error:/m.test(wf), "and nothing in this workflow asks the runner to ignore a step's own verdict");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} deploy-hygiene checks passed\nDEPLOY HYGIENE BROKEN`
    : `\n${passed}/${passed + failed} deploy-hygiene checks passed\nDEPLOY HYGIENE VERIFIED`
);
process.exit(failed ? 1 : 0);
