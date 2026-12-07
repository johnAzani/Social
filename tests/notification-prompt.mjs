// Guards the notifications prompt against regressing into a flashing wall.
//
// Regression this test exists for: the prompt was mandatory and its visibility
// was computed inline, with the permission initialised to the string "default".
// Cached user data hydrated on the first paint, so a signed-in user who had
// ALREADY granted notifications got a full-screen panel for one frame, then the
// effect read the real permission and unmounted it. Users saw a dialog flash.
import assert from "node:assert/strict";
import { shouldShowNotificationPrompt } from "../src/lib/notificationPrompt.ts";

let checks = 0;
const expect = (label, actual, wanted) => {
  assert.equal(actual, wanted, `${label}: expected ${wanted}, got ${actual}`);
  checks += 1;
  console.log(`  ${actual === wanted ? "ok" : "FAIL"}  ${label}`);
};

console.log("Notifications prompt — visibility rules");

// The flashing bug itself: permission not read yet must render nothing.
for (const hasUser of [true, false]) {
  expect(
    `unread permission renders nothing (hasUser=${hasUser})`,
    shouldShowNotificationPrompt({ hasUser, meResolved: true, permission: null, dismissed: false }),
    false
  );
}

// Someone who already allowed notifications must never see a prompt, at any stage.
for (const meResolved of [true, false]) {
  expect(
    `granted never prompts (meResolved=${meResolved})`,
    shouldShowNotificationPrompt({ hasUser: true, meResolved, permission: "granted", dismissed: false }),
    false
  );
}

// The denial path: a blocked user gets the "here is how to unblock" copy.
expect(
  "denied prompts a signed-in user",
  shouldShowNotificationPrompt({ hasUser: true, meResolved: true, permission: "denied", dismissed: false }),
  true
);
expect(
  "default (never asked) prompts a signed-in user",
  shouldShowNotificationPrompt({ hasUser: true, meResolved: true, permission: "default", dismissed: false }),
  true
);

// A freshly resolved account that has never been asked still sees it once.
expect(
  "new user is prompted after /me resolves",
  shouldShowNotificationPrompt({ hasUser: true, meResolved: true, permission: "default", dismissed: false }),
  true
);
expect(
  "no prompt before /me resolves",
  shouldShowNotificationPrompt({ hasUser: true, meResolved: false, permission: "default", dismissed: false }),
  false
);

// "Maybe later" sticks for that account, across refreshes.
expect(
  "dismissed stays dismissed",
  shouldShowNotificationPrompt({ hasUser: true, meResolved: true, permission: "default", dismissed: true }),
  false
);
expect(
  "dismissed also suppresses the denied prompt",
  shouldShowNotificationPrompt({ hasUser: true, meResolved: true, permission: "denied", dismissed: true }),
  false
);

// Signed-out visitors are never asked, and browsers without the API are skipped.
expect(
  "anonymous is never prompted",
  shouldShowNotificationPrompt({ hasUser: false, meResolved: true, permission: "default", dismissed: false }),
  false
);
expect(
  "unsupported browser is never prompted",
  shouldShowNotificationPrompt({ hasUser: true, meResolved: true, permission: "unsupported", dismissed: false }),
  false
);

console.log(`\n${checks}/${checks} notification-prompt checks passed`);
