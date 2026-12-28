import type { Metadata } from "next";
import Link from "next/link";
import LegalPage, { Contact } from "@/components/LegalPage";
import { whoWeAre } from "@/lib/company";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Terms of Service · ${BRAND}`,
  description: `The rules for using ${BRAND}: your game, your videos, posting, plans and cancelling.`,
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="December 28, 2026">
      <h2>1. The agreement</h2>
      <p>
        These terms are between you and {whoWeAre}. By making an account you accept them. If you do not agree, please do not use the
        service.
      </p>

      <h2>2. Who can use it</h2>
      <p>
        You must be 13 or older to make an account. If you are under 18, you need a parent or guardian&apos;s permission, and you can only use
        the free videos. You must be 18 or older to buy a plan or a video pack, and you confirm this before checkout.
      </p>

      <h2>3. What the service does</h2>
      <p>
        Our desktop app plays your game in Roblox Studio and films it. We turn the clips into short videos, write captions and post them to the
        TikTok, YouTube and Instagram accounts you connect. The app never edits, saves or publishes your game. You need a Windows PC with Roblox
        Studio.
      </p>

      <h2>4. Your game</h2>
      <p>
        Only connect a game that you own or have permission to promote. You confirm this when you add a game. You are responsible for what is
        in it, including its music, images and names.
      </p>
      <p>
        Your footage can show what is on screen in your game, including other players&apos; usernames, for example on a leaderboard. Those pictures are sent to Anthropic and can appear in the videos you post. Check each video before you approve it.
      </p>

      <h2>5. Who owns the videos</h2>
      <p>
        Your game stays yours. Once you have paid for a video you can use it anywhere, for as long as you like, also after you cancel. You let us record,
        store, edit and post your game and videos only to run the service for you. The music and fonts in the videos come with licenses that
        allow this; see <Link href="/licenses">Licenses</Link>. Roblox&apos;s own rights, such as its name and characters, stay with Roblox.
      </p>

      <h2>6. Posting to your accounts</h2>
      <p>
        You can connect accounts once you have bought a plan or a video pack. By connecting an account you let us post to it for you and read the results. By default every video waits for your approval. If you turn
        on autopilot for a game, new videos are posted by themselves at your times, without asking first. You can turn it off, unschedule a
        post or disconnect an account at any time.
      </p>
      <p>
        They are your accounts, so you are responsible for what is posted there and for following the rules of{" "}
        <a href="https://www.tiktok.com/legal/terms-of-service" target="_blank" rel="noopener noreferrer">TikTok</a>,{" "}
        <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube</a>,{" "}
        <a href="https://help.instagram.com/581066165581870" target="_blank" rel="noopener noreferrer">Instagram</a> and Roblox. If you connect a
        YouTube channel you also agree to the YouTube Terms of Service. Platforms can limit or remove posts and accounts, and we do not control that.
      </p>

      <h2>7. AI</h2>
      <p>
        AI helps steer the filming, plan the edit and write captions. It can get things wrong, so check videos before you approve them. AI reads your change requests, and some videos use an AI-made voice. If you post a video
        yourself, label it as AI where the platform asks.
       
      </p>

      <h2>8. Free videos</h2>
      <p>
        You get 1 free video, then 2 better versions of it: you say what to change, we remake it. That is 3 finished videos of your game, without a
        card. You can watch and download them. They have a watermark, each is kept for 7 days, and we do not post them. Posting, without the
        watermark, needs a plan or a video pack. The free videos are once per person, PC and game.
      </p>

      <h2>9. Plans and payment</h2>
      <ul>
        <li>Plans renew by themselves, every month or every year, at the price shown when you buy, until you cancel.</li>
        <li>We email you about 3 days before each renewal, and before a paused plan starts again.</li>
        <li>Each plan has a number of videos per month, of games, of posts per day, of changes per video and of connected social accounts, and its own features (learning from your stats, weekly video ideas, your own ideas), as shown on the pricing page when you buy. All your games share the videos.</li>
        <li>Changes share your plan&apos;s monthly AI budget. We always keep enough for the videos you have left.</li>
        <li>You can switch plans at any time. For a bigger plan you pay the difference for the days left and get the extra videos for those days. On a yearly plan you can switch to a smaller plan only in the last month of the year you paid for. A smaller plan starts right away, without a charge and without money back for the current period; you keep the videos you have left that month. Games over the smaller plan&apos;s limit stay in your account but cannot film, and a second set of accounts stops getting new posts.</li>
        <li>Plan videos are for that month and do not roll over. Pack videos are bought once and do not expire while your account is open.</li>
        <li>A pause of 1, 2 or 3 months begins on your next renewal date. The plan then starts again, and you are charged, on the date shown when you pause.</li>
        <li>Paddle.com is our reseller and the seller on your receipt. It takes the payment, adds tax where it applies, and its buyer terms apply to the payment.</li>
        <li>If we raise a price, we tell you before it applies so you can cancel first.</li>
      </ul>

      <h2>10. Cancelling and refunds</h2>
      <p>
        Cancel online at any time: Billing, then &quot;Cancel plan&quot;. You keep the plan until the end of the period you paid for. If making a video fails, its
        credit comes back. Money refunds go through Paddle. The details and your cooling-off rights are in the{" "}
        <Link href="/refunds">Refund Policy</Link>.
      </p>

      <h2>11. No promise of results</h2>
      <p>
        Nobody can promise views, players or a viral video, and we do not. The numbers we show come from the platforms and can be late or
        incomplete.
      </p>

      <h2>12. What is not allowed</h2>
      <ul>
        <li>Games or content you have no right to use, or that break the law, Roblox&apos;s rules or a platform&apos;s rules.</li>
        <li>Spam, scams, hate, sexual content, or anything that harms children.</li>
        <li>Getting around limits, making extra accounts for free videos, or attacking, copying or reselling the service.</li>
      </ul>
      <p>If you break these rules we may stop posts or suspend the account. We tell you why when we can.</p>

      <h2>13. Copyright complaints</h2>
      <p>
        If a video made here uses your work without permission, contact us <Contact />. Say what the work is, where the video is, how to reach
        you, and that what you say is true. We remove content that breaks copyright and close accounts that keep doing it.
      </p>

      <h2>14. If something goes wrong</h2>
      <p>
        We work to keep the service running but cannot promise it is always available or free of errors. As far as the law allows, we are not
        responsible for lost profit, lost views or actions by other platforms, and the most we owe you is what you paid in the last 3 months.
        Nothing here limits rights that the law says cannot be limited, including your rights as a consumer.
      </p>

      <h2>15. Ending</h2>
      <p>
        You can delete your account at any time on the <Link href="/app/account">Account</Link> page. If we ever close the service, we will tell you
        ahead of time by email.
      </p>

      <h2>16. Changes and contact</h2>
      <p>
        If we change these terms in an important way we email you before it applies, and you can cancel if you do not agree. Questions? Contact us <Contact />.
      </p>
      <p>{BRAND} is not affiliated with, endorsed or sponsored by Roblox Corporation, TikTok, Google or Meta.</p>
    </LegalPage>
  );
}
