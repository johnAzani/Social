/**
 * Quick-join from the Discover Circles rail.
 *
 * Before this tranche, joining a Circle meant opening its page first —
 * even for an open Circle you fully intend to join sight-unseen. The
 * Discover cards now carry a Join button (open policy) or a Request to
 * join button (approval policy) that acts in place:
 *
 *   - instant join for open Circles, request for approval ones — the
 *     same POST /api/communities/:id/join the Circle page already uses,
 *     so policy, bans, invites and the request rate limit all apply
 *     identically; invite-only, archived, already-member, pending-
 *     request and pending-invite cards get NO button (nothing honest
 *     to offer in place)
 *   - the card updates in place from the server's answer: joined →
 *     is_member (the derived sections move it to "Circles you've
 *     joined", member_count +1 unless already_member), requested →
 *     pending_request (the amber Requested badge appears, button goes)
 *   - failures speak: server refusal reason on !ok, connection copy on
 *     drop, offline guard up front — the button never fails in silence
 *   - joining never navigates: onOpenFeed stays out of the handler;
 *     tapping the card is still the only way into the feed
 *
 * Run: npm run test:circle-quick-join   (source pins; no server needed)
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HUB = readFileSync(new URL("../src/components/CirclesHub.tsx", import.meta.url), "utf8");

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${name}\n        ${String(err?.message || err).split("\n").join("\n        ")}`);
  }
}

function handlerSlice() {
  const start = HUB.indexOf("const quickJoin");
  assert.ok(start >= 0, "quickJoin handler not found in CirclesHub");
  const rest = HUB.slice(start);
  const end = rest.indexOf("\n  const ", 10);
  return end > 0 ? rest.slice(0, end) : rest;
}

console.log("\nCircle quick-join (Discover rail)");

check("a quickJoin handler posts to the same join endpoint the Circle page uses", () => {
  const h = handlerSlice();
  assert.match(h, /fetch\(`\/api\/communities\/\$\{encodeURIComponent\(circle\.id\)\}\/join`/, "quick join must hit the policy-enforcing join route");
  assert.match(h, /body: JSON\.stringify\(\{ action: "join" \}\)/, "quick join must send the join action");
  assert.match(h, /credentials: "same-origin"/, "quick join must carry the session cookie");
});

check("open-policy joins land in place: is_member + member_count move the card to Joined", () => {
  const h = handlerSlice();
  assert.match(h, /data\.joined/, "the handler must read the server's joined verdict");
  assert.match(h, /is_member: true/, "a joined card must become a member card in place");
  assert.match(h, /already_member \? 0 : 1/, "member_count only grows when the server says we actually joined");
  assert.match(h, /setCircles/, "the list state must be updated so the derived sections re-place the card");
});

check("approval-policy requests flip the card to its Requested badge state", () => {
  const h = handlerSlice();
  assert.match(h, /data\.requested/, "the handler must read the server's requested verdict (202)");
  assert.match(h, /pending_request:/, "a sent request must mark the card pending_request");
  assert.match(h, /request_id/, "the server-issued request id is the pending marker");
});

check("failures are never silent: refusal reason, drop copy, and the offline guard", () => {
  const h = handlerSlice();
  assert.match(h, /if \(!online\) return onToast\(/, "offline quick-join must refuse up front, like the Circle page");
  assert.match(h, /onToast\(data\.error \|\| "Could not update Circle membership\."\)/, "an HTTP refusal must speak the server's reason");
  assert.match(h, /Connection failed — Circle membership was not changed\./, "a dropped connection must say nothing changed");
  assert.match(h, /if \(!me\) return onRequireLogin\(\)/, "a signed-out tap routes to sign-in, never a dead button");
});

check("joining from the rail never navigates into the feed", () => {
  const h = handlerSlice();
  assert.doesNotMatch(h, /onOpenFeed\(/, "quick join stays on the list — opening is the card tap's job");
  assert.doesNotMatch(h, /openCircleProfile\(/, "quick join must not open the profile either");
});

check("the button appears only where joining is actually possible from the rail", () => {
  assert.match(HUB, /const showQuickJoin = Boolean\(/, "the quick-join visibility must be a named, auditable condition");
  assert.match(HUB, /!circle\.is_member && !circle\.pending_request && !circle\.pending_invite && !circle\.archived_at/, "members, pending requests/invites and archived Circles get no button");
  assert.match(HUB, /circle\.join_policy === "open" \|\| circle\.join_policy === "approval"/, "only open and approval policies offer a rail action (invite-only has nothing to tap)");
});

check("labels match the policy: Join for open, Request to join for approval", () => {
  assert.match(HUB, /circle\.join_policy === "approval" \? "Request to join" : "Join"/, "the button must not promise instant membership where approval is required");
  assert.match(HUB, /aria-label=\{circle\.join_policy === "approval" \? `Request to join \$\{circle\.name\}` : `Join \$\{circle\.name\}`\}/, "the action must be named for its Circle");
});

check("the button disables itself per-circle while its request is in flight", () => {
  assert.match(HUB, /const \[joiningCircleId, setJoiningCircleId\] = useState/, "in-flight state must be per-circle, not a global lockout");
  assert.match(HUB, /disabled=\{joiningCircleId === circle\.id\}/, "the tapped card's button disables until the server answers");
  assert.match(HUB, /setJoiningCircleId\(null\)/, "the in-flight marker must clear in a finally so a failure cannot wedge the button");
});

console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log("\nCIRCLE QUICK JOIN BROKEN");
  process.exit(1);
}
console.log("\nCIRCLE QUICK JOIN VERIFIED");
