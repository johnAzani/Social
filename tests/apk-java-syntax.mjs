/**
 * The APK's Java, parsed — before it reaches the only compiler that runs it.
 *
 * Why this suite exists: `android-apk/**` is compiled by `.github/workflows/
 * build-apk.yml`, which triggers on a push to MAIN, not on a pull request. So a
 * syntax error in the notification renderer is invisible to every PR check, and
 * the first thing to notice is a failed Gradle build after the merge — with the
 * published release left one version behind and the update dialog pointing at an
 * APK that was never built. There is no Android SDK in a PR runner either, so
 * "compile it and see" is not available to anybody before main.
 *
 * What this can and cannot prove. `java-parser` is a real Java grammar (the one
 * prettier-plugin-java parses with), so it catches the class of mistake that is
 * easy to make blind in a language nothing here compiles: a missing semicolon, an
 * unbalanced brace, a stray backtick or a misplaced cast. It does NOT resolve
 * symbols — it cannot tell you that `bigLargeIcon` is spelled wrong, or that an
 * API needs a higher minSdk. Those still ride on the Gradle build, which is why
 * the renderer sticks to platform APIs that exist at minSdk 23 and why every
 * decoration is wrapped so a failure costs the picture and never the notification.
 *
 * The suite also refuses to pass by parsing nothing: discovery has to find the
 * files that are known to be there, and a negative control proves the parser
 * actually throws on broken Java rather than being a no-op that reports success.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "java-parser";

const ROOT = "android-apk";

function javaFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (name === "build" || name === ".gradle" || name === "node_modules") continue;
    if (statSync(full).isDirectory()) out.push(...javaFiles(full));
    else if (name.endsWith(".java")) out.push(full);
  }
  return out;
}

let failures = 0;
const check = (label, fn) => {
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${String(err.message).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const files = javaFiles(ROOT).sort();
console.log(`Found ${files.length} Java file(s) under ${ROOT}/`);

check("discovery finds the three files this APK is made of", () => {
  assert.ok(files.length >= 3, `only found ${files.length} — a discovery bug that finds nothing must not read as a clean sweep`);
  for (const expected of ["MainActivity.java", "ElskuMessagingService.java", "AndroidPushBridge.java"]) {
    assert.ok(files.some((f) => f.endsWith(expected)), `${expected} was not discovered`);
  }
});

check("the parser refuses broken Java (a negative control, so 'ok' below means something)", () => {
  const broken = "public class Broken { private static byte[] read() { return new byte[0] } }\n";
  assert.throws(() => parse(broken), /parsing errors|Expecting/i, "java-parser accepted Java with a missing semicolon — this suite would be a no-op");
});

let parseFailures = 0;
for (const file of files) {
  const label = file.replace(`${ROOT}/app/src/main/java/social/kora/app/`, "");
  const before = failures;
  check(`${label} parses as Java`, () => {
    const src = readFileSync(file, "utf8");
    assert.ok(src.length > 200, `${file} is ${src.length} bytes — an empty or truncated file is not a pass`);
    parse(src);
  });
  if (failures > before) parseFailures += 1;
}

console.log("");
if (failures > 0) {
  console.log(`${files.length - parseFailures}/${files.length} apk java files parse`);
  console.log("APK JAVA SYNTAX BROKEN");
  throw new Error(`${failures} APK Java check(s) failed`);
}
console.log(`${files.length}/${files.length} apk java files parse`);
console.log("APK JAVA SYNTAX VERIFIED");
