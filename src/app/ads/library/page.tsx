import type { Metadata } from "next";
import AdLibraryClient from "./AdLibraryClient";
import { getPublicAdLibrarySnapshot } from "@/lib/public-ad-library";

const description =
  "Browse active and recently ended sponsored campaigns on Elsku. See who's advertising, what they're promoting, and where their ads lead.";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const snapshot = await getPublicAdLibrarySnapshot();
  const hasIndexableContent = snapshot.available && snapshot.ads.length > 0;

  return {
    title: "Ad Transparency Library | Elsku",
    description,
    alternates: { canonical: "/ads/library" },
    robots: hasIndexableContent ? { index: true, follow: true } : { index: false, follow: true },
  };
}

export default async function AdLibraryPage() {
  const snapshot = await getPublicAdLibrarySnapshot();
  return <AdLibraryClient initialAds={snapshot.ads} dataAvailable={snapshot.available} />;
}
