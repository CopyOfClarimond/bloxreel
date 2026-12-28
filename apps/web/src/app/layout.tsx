import type { Metadata, Viewport } from "next";
import { Barlow, Barlow_Condensed, Bricolage_Grotesque, Inter, Montserrat, Nunito, Rubik } from "next/font/google";
import { publicEnv } from "@/lib/env";
import { BRAND } from "@/lib/site";
import SmoothScroll from "@/components/SmoothScroll";
import Analytics from "@/components/Analytics";
import "lenis/dist/lenis.css";
import "./globals.css";
import "./looks.css";

const montserrat = Montserrat({
  variable: "--font-montserrat",
  subsets: ["latin"],
  weight: ["800", "900"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

// only used by the ?look= previews, so never preloaded
const nunito = Nunito({ variable: "--font-nunito", subsets: ["latin"], preload: false });
const barlow = Barlow({ variable: "--font-barlow", subsets: ["latin"], weight: ["500", "600", "700"], preload: false });
const barlowCondensed = Barlow_Condensed({ variable: "--font-barlow-condensed", subsets: ["latin"], weight: ["800"], preload: false });
const bricolage = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"], preload: false });
const rubik = Rubik({ variable: "--font-rubik", subsets: ["latin"], preload: false });

const title = `${BRAND} — Your Roblox game, posted daily`;
const description =
  "Connect your Roblox game once. We record it, edit it into shorts and post one every day to TikTok, YouTube Shorts and Reels.";

export const metadata: Metadata = {
  metadataBase: new URL(publicEnv.NEXT_PUBLIC_SITE_URL),
  title,
  description,
  openGraph: { title, description, type: "website", siteName: BRAND, url: "/" },
  twitter: { card: "summary_large_image" },
};

// The on-screen keyboard shrinks the page instead of covering the field being typed in.
export const viewport: Viewport = { interactiveWidget: "resizes-content" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${montserrat.variable} ${inter.variable} ${nunito.variable} ${barlow.variable} ${barlowCondensed.variable} ${bricolage.variable} ${rubik.variable}`}>
      <body>
        <a href="#main" className="skip-link">Skip to content</a>
        <SmoothScroll />
        <Analytics />
        {children}
      </body>
    </html>
  );
}
