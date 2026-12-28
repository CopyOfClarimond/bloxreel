import type { Metadata } from "next";
import LegalPage, { Contact } from "@/components/LegalPage";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Refund Policy · ${BRAND}`,
  description: `How cancelling, refunds and returned video credits work at ${BRAND}.`,
};

export default function RefundsPage() {
  return (
    <LegalPage title="Refund Policy" updated="December 28, 2026">
      <h2>The short version</h2>
      <ul>
        <li>Before you pay anything you get 1 free video of your own game, then 2 better versions of it: you say what to change, we remake it.</li>
        <li>You can cancel online at any time. You keep your plan until the end of the period you paid for.</li>
        <li>If a video fails, its credit comes back to your account by itself.</li>
        <li>Payments are sold and refunded by Paddle, our reseller, under Paddle&apos;s refund policy and the law where you live.</li>
      </ul>

      <h2>Cancelling</h2>
      <p>
        Go to Billing, then &quot;Cancel plan&quot;. No call and no email needed. The plan ends on the date shown there and you are not charged
        again. Posts that are already scheduled still go out. Cancelling on its own does not refund the current period.
      </p>

      <h2>Getting money back</h2>
      <p>
        Paddle is the seller on your receipt, so Paddle decides and pays refunds. Ask through the link on your receipt or at{" "}
        <a href="https://paddle.net" target="_blank" rel="noopener noreferrer">paddle.net</a>. Their rules are in the{" "}
        <a href="https://www.paddle.com/legal/refund-policy" target="_blank" rel="noopener noreferrer">Paddle Refund Policy</a>: payments are
        normally not refundable, but Paddle looks at requests made within 14 days of a payment case by case.
      </p>
      <p>
        <strong>Your legal rights come first.</strong> If you are a consumer in the EU, EEA, UK, Switzerland, Israel or another place with a
        cooling-off period, you may have 14 days to change your mind after you buy. Nothing on this page takes that away.
      </p>
      <p>When a payment is refunded in full, the unused videos from that payment are removed from your account.</p>

      <h2>Switching plans</h2>
      <p>
        A bigger plan costs the difference for the days left, and its extra videos for those days arrive right away. On a yearly plan you can switch to a smaller plan only in the last month of the year you paid for. A smaller plan starts right
        away without a charge. It does not refund the current period, and you keep the videos you have left that month.
      </p>

      <h2>Videos that fail</h2>
      <p>
        Each video uses one credit. If making it fails, the credit is returned automatically. To stop abuse there is a limit for videos that
        stop on your PC after we have already planned the edit: up to 5 of those credits are returned per day. Videos that fail on our side
        have no limit. A video you reject because you do not like it is not returned.
      </p>

      <h2>Video packs</h2>
      <p>Packs are one-time purchases and do not renew. Unused pack videos do not expire while your account is open.</p>

      <h2>If something went wrong</h2>
      <p>
        Charged twice, or the service did not work? Contact us <Contact /> and we will help you sort it out with Paddle.
      </p>
    </LegalPage>
  );
}
