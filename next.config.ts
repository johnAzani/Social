import type { NextConfig } from "next";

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
