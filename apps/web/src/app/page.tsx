import Nav from "@/components/Nav";
import Hero from "@/components/Hero";
import StepsList from "@/components/StepsList";
import Marquee from "@/components/Marquee";
import Examples from "@/components/Examples";
import Features from "@/components/Features";
import Pricing from "@/components/Pricing";
import Faq from "@/components/Faq";
import FinalCta from "@/components/FinalCta";
import Footer from "@/components/Footer";

export default function Home() {
  return (
    <>
      <noscript>
        <style>{`.steps-list{display:block!important}.pinned-only{display:none!important}@media(max-width:1023px){#how{height:auto;min-height:0}#how [data-world]{display:none}}`}</style>
      </noscript>
      <Nav />
      <main id="main" tabIndex={-1}>
        <Hero />
        <StepsList />
        <Marquee />
        <Examples />
        <Features />
        <Pricing />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
