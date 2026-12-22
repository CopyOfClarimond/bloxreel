import type { Metadata } from "next";
import LegalPage, { Contact } from "@/components/LegalPage";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Cookie Statement · ${BRAND}`,
  description: `The few cookies and browser storage items ${BRAND} uses, and why there is no cookie banner.`,
};

export default function CookiesPage() {
  return (
    <LegalPage title="Cookie Statement" updated="December 16, 2026">
      <h2>The short version</h2>
      <p>
        We only use cookies and browser storage that the service needs to work. No advertising cookies, no tracking pixels and no analytics
        cookies. That is why you do not see a cookie banner.
      </p>

      <h2>Cookies we set</h2>
      <ul>
        <li><strong>sb-…-auth-token</strong> (Supabase): keeps you signed in. It is set when you sign in and removed when you sign out.</li>
        <li><strong>bx_next</strong>: remembers which page to open after you sign in. Lasts up to 1 hour.</li>
        <li><strong>bx_set</strong>: remembers which set of accounts you are connecting. Lasts up to 30 minutes.</li>
      </ul>

      <h2>Storage in your browser</h2>
      <ul>
        <li><strong>Dashboard cache</strong> (local storage): shows your dashboard faster. Cleared when you sign out.</li>
        <li><strong>br_downloaded</strong> (local storage): ticks &quot;Download the app&quot; on your checklist.</li>
        <li><strong>bx-auth-pending and bx-settings-…</strong> (session storage): keep the sign-in step and unsaved settings if the page reloads. Gone when you close the tab.</li>
      </ul>

      <h2>Other companies</h2>
      <ul>
        <li><strong>Cloudflare Turnstile</strong> runs on the sign-in pages to tell people from bots. It is there for security.</li>
        <li><strong>Paddle</strong> loads only when you open the checkout and sets the cookies it needs to take a payment and stop fraud.</li>
        <li><strong>Google</strong> sets its own cookies if you choose &quot;Continue with Google&quot;.</li>
      </ul>

      <h2>Analytics without cookies</h2>
      <p>
        We count page views and a few steps, such as &quot;signed up&quot;, with PostHog. It is set to keep nothing on your device: no cookies,
        no local storage, no screen recordings. Each visit is counted on its own and is not linked to your account.
      </p>

      <h2>Changes</h2>
      <p>If we ever want to use a cookie we do not strictly need, we will ask you first. Questions? Contact us <Contact />.</p>
    </LegalPage>
  );
}
