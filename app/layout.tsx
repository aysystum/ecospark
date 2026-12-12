import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Lexend } from "next/font/google";
import { env } from "@/lib/env";
import { APPEARANCE_BOOT_SCRIPT } from "@/components/shell/AppearanceApplier";
import "./globals.css";
import "../components/arena/stake/stake.css";

// Lexend carries the identity (display, headings, UI labels). IBM Plex Sans is
// the reading face: a rigorous grotesque with true tabular figures, because
// every number in EcoSpark is meant to be audited. Plex Mono appears only
// where the content is genuinely code — seeds, hashes, nonces.
const lexend = Lexend({ variable: "--font-lexend", subsets: ["latin"], display: "swap" });
const plexSans = IBM_Plex_Sans({ variable: "--font-body", subsets: ["latin"], display: "swap", axes: ["wdth"] });
const plexMono = IBM_Plex_Mono({ variable: "--font-code", subsets: ["latin"], weight: ["400", "500"], display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(env.siteUrl),
  title: {
    default: "EcoSpark — every good act grows something",
    template: "%s · EcoSpark",
  },
  description:
    "EcoSpark turns verified real-world climate action into Spark — the currency of a persistent, competitive world. Act, prove it, earn, climb.",
  applicationName: "EcoSpark",
  keywords: ["sustainability", "habit tracker", "climate action", "gamification", "carbon footprint"],
  openGraph: {
    type: "website",
    siteName: "EcoSpark",
    title: "EcoSpark — every good act grows something",
    description: "A sustainability habit tracker with the retention mechanics of a live-service game.",
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: "#030605",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning className={`${lexend.variable} ${plexSans.variable} ${plexMono.variable}`}>
      <head>
        {/* Runs before the first paint so a saved theme never flashes the default. */}
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_BOOT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
