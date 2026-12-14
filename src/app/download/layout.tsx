import type { Metadata } from "next";

/**
 * SEO shell for /download. The page itself is a client component (it listens
 * for beforeinstallprompt and probes the APK), and client components cannot
 * export metadata — so the search-facing facts live here: canonical URL,
 * share-card copy, and a SoftwareApplication JSON-LD block that lets Google
 * surface an app rich result ("Elsku — free social app for Android").
 */
export const metadata: Metadata = {
  title: "Download Elsku — fast, light social for Android",
  description:
    "Get the Elsku Android app: a fast, mobile-first, data-efficient social platform built for real communities. Free official APK and PWA install.",
  alternates: { canonical: "/download" },
  openGraph: {
    title: "Download Elsku — fast, light social for Android",
    description:
      "Get the Elsku Android app: fast, mobile-first, and easy on your data. Free official APK.",
    url: "/download",
    siteName: "Elsku",
    type: "website",
    images: [{ url: "/icons/icon-512.png", alt: "Elsku app icon" }],
  },
  twitter: {
    card: "summary",
    title: "Download Elsku — fast, light social for Android",
    description: "Fast, mobile-first social built for real communities. Free official APK.",
    images: ["/icons/icon-512.png"],
  },
};

const JSON_LD = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Elsku",
  applicationCategory: "SocialNetworkingApplication",
  operatingSystem: "Android",
  url: "https://elsku.com/download",
  downloadUrl:
    "https://github.com/johnAzani/Social/releases/download/android-latest/Elsku-Android.apk",
  softwareVersion: "1.4.0",
  fileFormat: "application/vnd.android.package-archive",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD", availability: "https://schema.org/InStock" },
  publisher: {
    "@type": "Organization",
    name: "Elsku",
    url: "https://elsku.com",
    logo: "https://elsku.com/icons/icon-512.png",
  },
};

export default function DownloadLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
      />
      {children}
    </>
  );
}
