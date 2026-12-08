import { Suspense } from "react";
import { CompanionsSection } from "@/components/marketing/CompanionsSection";
import { HeroSection } from "@/components/marketing/HeroSection";
import { ImpactCounter, ImpactCounterSkeleton } from "@/components/marketing/ImpactCounter";
import { LoopSection } from "@/components/marketing/LoopSection";
import { NavDock } from "@/components/marketing/NavDock";
import { PlanetSection } from "@/components/marketing/PlanetSection";
import { ArenaSection, FaqSection, FeaturesSection, FinalCta, Footer, PrinciplesSection, TiersSection } from "@/components/marketing/Sections";
import { env } from "@/lib/env";

/** Organization + WebApplication structured data (§9.3). */
function JsonLd() {
  const data = [
    { "@context": "https://schema.org", "@type": "Organization", name: "EcoSpark", url: env.siteUrl, logo: `${env.siteUrl}/icon.svg` },
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "EcoSpark",
      url: env.siteUrl,
      applicationCategory: "LifestyleApplication",
      operatingSystem: "Web",
      description: "Turn verified real-world climate action into Spark and climb a persistent, competitive world.",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    },
  ];
  return (
    <script
      type="application/ld+json"
      // Static, server-generated JSON — no user input.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export default function LandingPage() {
  return (
    <>
      <JsonLd />
      <NavDock />
      <main id="main">
        <HeroSection
          impact={
            <Suspense fallback={<ImpactCounterSkeleton />}>
              <ImpactCounter />
            </Suspense>
          }
        />
        <LoopSection />
        <FeaturesSection />
        <PlanetSection />
        <CompanionsSection />
        <ArenaSection />
        <TiersSection />
        <PrinciplesSection />
        <FaqSection />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
