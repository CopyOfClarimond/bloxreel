import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Terms of Service · ${BRAND}`,
  description: `The terms for using ${BRAND}.`,
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="December 6, 2026">
      <h2>1. Agreement</h2>
      <p>
        By using {BRAND} you accept these terms. The service is provided by [Company name], [Country].
      </p>

      <h2>2. Who can use it</h2>
      <p>You must be 18 or older. You confirm this at checkout.</p>

      <h2>3. Your game and content</h2>
      <p>
        You must own the Roblox game you connect, or have permission to promote it. You keep ownership of your game and your videos. You
        give us permission to record, edit and post them for you, only as needed to run the service.
      </p>

      <h2>4. What the app does on your PC</h2>
      <p>
        The desktop app opens Roblox Studio, plays your game and films it. It never saves, publishes or edits your place.
      </p>

      <h2>5. Posting</h2>
      <p>
        You are responsible for what is posted to your accounts. With approval on, you review each video. With autopilot on, we post
        automatically. You must follow each platform&apos;s rules (TikTok, YouTube, Instagram) and Roblox&apos;s Terms of Use. We are not
        affiliated with Roblox Corporation, TikTok, Google or Meta.
      </p>

      <h2>6. Plans, free video and billing</h2>
      <p>
        Your first video is free, no card needed. Plans renew monthly until cancelled. Video packs are one-time purchases. Prices are
        shown before you pay, and taxes may apply.
      </p>

      <h2>7. Cancelling and refunds</h2>
      <p>
        You can cancel anytime in Settings and keep access until the end of the period. [Refund details.] Video credits that failed to
        generate are returned automatically.
      </p>

      <h2>8. No guarantees on results</h2>
      <p>We cannot promise views or virality. The analytics shown come from the platforms.</p>

      <h2>9. Fair use</h2>
      <p>
        Do not use the service for games you do not own, for spam or misleading content, or to misuse our AI or APIs. We may suspend
        accounts that do.
      </p>

      <h2>10. AI content</h2>
      <p>Some clips (Pro) are AI-generated and labelled as such.</p>

      <h2>11. Liability</h2>
      <p>
        The service is provided as is. To the extent the law allows, our liability is limited to what you paid in the last 3 months.
      </p>

      <h2>12. Changes and contact</h2>
      <p>We will email you about important changes. Contact us at [support email].</p>
    </LegalPage>
  );
}
