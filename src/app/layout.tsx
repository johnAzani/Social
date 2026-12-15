import type { Metadata, Viewport } from "next";
import "./globals.css";
import ClientErrorReporter from "@/components/ClientErrorReporter";
import { themeBootScript } from "@/lib/theme-boot";

export const metadata: Metadata = {
  // Registered 2026-12-13 (Verisign handle 3181149972_DOMAIN_COM-VRSN). Crawlers
  // and share-card scrapers do not send a Host header we can trust, so Open
  // Graph URLs need an absolute base; this is it. The deployed host still wins
  // at runtime for everything else via KORA_PUBLIC_HOST until cutover.
  metadataBase: new URL("https://elsku.com"),
  title: "Elsku — Your voice, your circle, zero noise",
  description: "A fast, mobile-first, data-efficient social media platform built for real communities.",
  openGraph: {
    type: "website",
    siteName: "Elsku",
    title: "Elsku — Your voice, your circle, zero noise",
    description: "A fast, mobile-first, data-efficient social media platform built for real communities.",
    url: "/",
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512, alt: "Elsku app icon" }],
  },
  twitter: {
    card: "summary",
    title: "Elsku — Your voice, your circle, zero noise",
    description: "A fast, mobile-first, data-efficient social media platform built for real communities.",
    images: ["/icons/icon-512.png"],
  },
  manifest: "/manifest.json",
  // The favicon contract for crawlers — the little logo beside a result in
  // Google is fetched from these links, and until now the page offered
  // nothing explicit: only Next's app-dir file convention, which ships a
  // content-hashed query URL (/icon.png?<hash>) that changes on every
  // re-encode, plus no /favicon.ico at the domain root at all, so a crawler
  // falling back to the root found a 404 and Google served its generic globe.
  // These are plain, stable, crawlable public/ URLs (robots allows them),
  // square and >= 48px, offered at three sizes so the crawler picks sharp:
  // 96 for lists, 192/512 for anything larger, .ico for legacy root probes.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icons/icon-96.png", sizes: "96x96", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-180.png", sizes: "180x180", type: "image/png" }],
  },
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
