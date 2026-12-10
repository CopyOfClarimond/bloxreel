import type { Metadata } from "next";
import { Inter, Montserrat } from "next/font/google";
import { BRAND } from "@/lib/site";
import SmoothScroll from "@/components/SmoothScroll";
import Analytics from "@/components/Analytics";
import "lenis/dist/lenis.css";
import "./globals.css";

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
  title,
  description,
  // TODO og:image
  openGraph: { title, description },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${montserrat.variable} ${inter.variable}`}>
      <body>
        <SmoothScroll />
        <Analytics />
        {children}
      </body>
    </html>
  );
}
