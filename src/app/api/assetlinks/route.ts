import { NextResponse } from "next/server";

// App Links domain verification for the Android app (package social.kora.app).
// Android fetches https://elsku.com/.well-known/assetlinks.json (rewritten here
// in next.config.ts because the Worker's static-asset layer skips dot-dirs).
// The fingerprint is the release signing certificate SHA-256, printed by
// build-apk.yml on every signed build (source: Build Android APK #13).
const ASSET_LINKS = [
  {
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: "social.kora.app",
      sha256_cert_fingerprints: [
        "9C:89:3E:B5:1A:B6:B1:12:5F:C0:3C:A3:22:AD:9E:E9:E4:3B:2D:DF:40:23:A9:10:3F:49:EA:FB:46:07:49:0F",
      ],
    },
  },
];

export async function GET() {
  return NextResponse.json(ASSET_LINKS, {
    headers: {
      "content-type": "application/json",
      "cache-control": "public, max-age=86400",
    },
  });
}
