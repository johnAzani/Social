import type { Metadata, Viewport } from "next";
import "./globals.css";
import ClientErrorReporter from "@/components/ClientErrorReporter";
import { themeBootScript } from "@/lib/theme-boot";

export const metadata: Metadata = {
  title: "Elsku — Your voice, your circle, zero noise",
  description: "A fast, mobile-first, data-efficient social media platform built for real communities.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Elsku",
  },
};

export const viewport: Viewport = {
  themeColor: "#00a884",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // `suppressHydrationWarning` is required, not cosmetic: the inline script below
    // writes `data-elsku-theme` and `color-scheme` onto <html> before React hydrates,
    // so the server's markup and the live DOM differ by design on this one element.
    <html lang="en" suppressHydrationWarning>
      {/* The theme is resolved before the first paint — see src/lib/theme-boot.ts for
          why this cannot be an effect or a stylesheet. It is first in <body>, ahead
          of any app markup, so the browser cannot paint the frame before it runs. */}
      {/* The body keeps its dark surface because the always-dark routes (`/post/[id]`,
          `/download`, `/invite/[code]`, the legal pages) paint a `bg-[#0b141a]` frame of
          their own and relied on this as their canvas. Removing it to make `/` start
          light would have restyled five pages nobody asked about — the app frame is
          themed on its own (globals.css), so it does not need the body to change. */}
      <body className="antialiased selection:bg-emerald-500/30 bg-[#0b141a] text-[#e9edef]">
        <script dangerouslySetInnerHTML={{ __html: themeBootScript() }} />
        <ClientErrorReporter />
        {children}
      </body>
    </html>
  );
}
