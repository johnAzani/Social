import type { Metadata } from "next";
import ElskuApp from "@/components/ElskuApp";

/**
 * Page-level SEO for the shell. Title/description/OG live in the root layout
 * (src/app/layout.tsx); this adds the canonical URL and the machine-readable
 * brand facts — Organization, WebSite and the Android app as a
 * SoftwareApplication — so search engines worldwide can build a knowledge
 * panel and app rich result instead of guessing what Elsku is.
 */
export const metadata: Metadata = {
  alternates: { canonical: "/" },
  keywords: [
    "Elsku",
    "social media app",
    "social network",
    "community app",
    "fast social app",
    "low data social app",
    "Android social app",
    "chat app",
    "Nigeria social app",
    "African social network",
  ],
};

const JSON_LD = [
  {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Elsku",
    url: "https://elsku.com",
    logo: "https://elsku.com/icons/icon-512.png",
    description:
      "A fast, mobile-first, data-efficient social media platform built for real communities.",
  },
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Elsku",
    url: "https://elsku.com",
    publisher: { "@type": "Organization", name: "Elsku", url: "https://elsku.com" },
  },
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Elsku",
    applicationCategory: "SocialNetworkingApplication",
    operatingSystem: "Android",
    url: "https://elsku.com/download",
    downloadUrl:
      "https://github.com/johnAzani/Social/releases/download/android-latest/Elsku-Android.apk",
    softwareVersion: "1.4.0",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    featureList: [
      "Fast, mobile-first feed",
      "Real communities and circles",
      "Low data usage",
      "Chat, events, polls and quizzes",
    ],
  },
];

export default function HomePage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
      />
      <ElskuApp />
    </>
  );
}
