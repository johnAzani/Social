import type { Metadata, Viewport } from "next";
import "./globals.css";
import ClientErrorReporter from "@/components/ClientErrorReporter";

export const metadata: Metadata = {
  title: "Kora — Your voice, your circle, zero noise",
  description: "A fast, mobile-first, data-efficient social media platform built for real communities.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Kora",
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
    <html lang="en">
      <body className="antialiased selection:bg-emerald-500/30 bg-[#0b141a] text-[#e9edef]">
        <ClientErrorReporter />
        {children}
      </body>
    </html>
  );
}
