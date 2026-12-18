import type { Metadata } from "next";
import LegalPage, { Contact } from "@/components/LegalPage";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Accessibility · ${BRAND}`,
  description: `How accessible ${BRAND} is today, what does not work well yet, and how to tell us about a problem.`,
};

export default function AccessibilityPage() {
  return (
    <LegalPage title="Accessibility" updated="December 16, 2026">
      <p className="mt-8">We want everyone to be able to use {BRAND}, including with a keyboard, a screen reader or large text.</p>

      <h2>What we aim for</h2>
      <p>
        Our goal is the Web Content Accessibility Guidelines (WCAG) 2.2, level AA. We check our pages ourselves with the axe testing tool and by hand with
        a keyboard, at phone size and with the page zoomed in. No outside company has audited us, so we describe the site as partly meeting the
        guidelines.
      </p>

      <h2>What we have done</h2>
      <ul>
        <li>Everything can be reached with a keyboard, and you can see where you are.</li>
        <li>The home page has a button at the top that pauses moving pictures. If your device asks for less motion, the animations stay off.</li>
        <li>The 3D scene and the phone pictures are decoration. The same information is in the text.</li>
        <li>Charts come with the same numbers as a table for screen readers.</li>
        <li>Forms have labels and say in words what went wrong.</li>
      </ul>

      <h2>What does not work well yet</h2>
      <ul>
        <li>Videos made by {BRAND} have music and text on screen but no spoken description of the picture.</li>
        <li>The payment window belongs to Paddle and the sign-in check to Cloudflare, so we cannot fix problems inside them.</li>
        <li>The desktop app has not had the same checks as the website.</li>
      </ul>

      <h2>Tell us about a problem</h2>
      <p>
        If something does not work for you, contact us <Contact />. Tell us the page and what you use, such as a screen reader. We will help you get it done and
        fix the cause.
      </p>
    </LegalPage>
  );
}
