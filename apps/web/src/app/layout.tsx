import type { Metadata, Viewport } from "next";
import { Inter, Montserrat, Nunito } from "next/font/google";
import { publicEnv } from "@/lib/env";
import { BRAND } from "@/lib/site";
import SmoothScroll from "@/components/SmoothScroll";
import Analytics from "@/components/Analytics";
import "lenis/dist/lenis.css";
import "./globals.css";

// Nunito is the site; Montserrat and Inter only draw inside the phone mockups.
const nunito = Nunito({ variable: "--font-nunito", subsets: ["latin"] });

const montserrat = Montserrat({
  variable: "--font-montserrat",
  subsets: ["latin"],
  weight: ["800", "900"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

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
export const viewport: Viewport = { interactiveWidget: "resizes-content", themeColor: "#ffffff" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${montserrat.variable} ${inter.variable} ${nunito.variable}`}>
      <body>
        <a href="#main" className="skip-link">Skip to content</a>
        <SmoothScroll />
        <Analytics />
        {children}
      </body>
    </html>
  );
}
