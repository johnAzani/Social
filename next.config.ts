import type { NextConfig } from "next";
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";

// Stamp this build with a unique id (src/generated/build-id.ts), imported by
// both the client guard and /api/build so a tab can tell it is running an older
// bundle than the server and reload itself. Regenerate on every build/dev and
// whenever the file is absent (fresh CI/CF checkout, whatever the build CLI
// shape), but NEVER while serving: `next start` must answer with the id that
// was compiled into the bundles, not a fresh one (see scripts/gen-build-id.mjs).
const nextCmd = process.argv[2] || "";
const phase = process.env.NEXT_PHASE || "";
const building =
  nextCmd === "build" ||
  nextCmd === "dev" ||
  phase === "phase-production-build" ||
  phase === "phase-development-server" ||
  !existsSync("src/generated/build-id.ts");
if (building) {
  execSync("node scripts/gen-build-id.mjs", { stdio: "inherit" });
}

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [
      // OpenNext's static-asset layer skips dot-directories, so the App Links
      // file in public/.well-known/ never reaches the Worker's ASSETS binding.
      // Route it through the router instead; Android's verifier requires this
      // exact URL with application/json.
      { source: "/.well-known/assetlinks.json", destination: "/api/assetlinks" },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
