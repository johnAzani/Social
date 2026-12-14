import { NextResponse } from "next/server";
import { APK_UPDATE } from "@/lib/appConfig";

/**
 * Public, non-personal app configuration. The Android WebView APK reads this
 * to decide whether to show the "update available" dialog.
 *
 * `available` comes from a canary baked in at deploy-build time
 * (src/generated/app-update.json, written by deploy-cloudflare.yml from the
 * authenticated GitHub API on the runner). The Worker deliberately makes NO
 * request-time probe of GitHub: shared Cloudflare egress IPs get rate-limited
 * or blocked there, which silently kept the dialog hidden even when the
 * asset existed. The canary flips true on the re-deploy that follows each
 * successful APK build (workflow_run trigger), so users are never offered an
 * asset that does not exist yet.
 */
import canary from "@/generated/app-update.json";

export async function GET() {
  const available = canary.available === true;
  return NextResponse.json(
    { update: { ...APK_UPDATE, available } },
    {
      headers: {
        // Clients may cache briefly; the canary only changes on deploys.
        "Cache-Control": "public, max-age=120",
      },
    }
  );
}
