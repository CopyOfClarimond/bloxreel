import type { Metadata } from "next";
import Link from "next/link";
import LegalPage, { Contact } from "@/components/LegalPage";
import { whoWeAre } from "@/lib/company";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Privacy Policy · ${BRAND}`,
  description: `What ${BRAND} collects, who it is shared with, how long it is kept and how to delete it.`,
};

// Keep in step with the code: retention = packages/jobs/src/logic/lifecycle.ts, deletion = app/api/account/delete/route.ts.
const SERVICES: [string, string][] = [
  ["Supabase", "our database, sign-in and file storage: your email, games, videos list, stats and settings, and your clips and videos unless they are stored with Cloudflare."],
  ["Vercel", "runs this website. Like any web host it sees your IP address and browser details."],
  ["Cloudflare", "stores clips and videos (R2) and checks that sign-ins come from people, not bots (Turnstile)."],
  ["Trigger.dev", "runs our background jobs: checking videos, making the free videos, posting on schedule, collecting stats and sending emails."],
  ["Anthropic (Claude)", "the AI that steers the filming, plans the edit, writes titles and captions and studies your stats. See section 4."],
  ["ElevenLabs", "speaks the text of videos with a voice. It gets only the sentences that are said in the video."],
  ["Zernio", "connects your TikTok, YouTube and Instagram accounts, holds the access they give, posts your videos and reads their stats for us."],
  ["YouTube (Google), TikTok and Instagram (Meta)", "receive the videos, titles and captions you post. Their own privacy policies apply there."],
  ["Paddle", "sells the plans and packs, takes payments, handles tax and refunds. We never see your full card number."],
  ["Resend", "delivers our emails, so it gets your email address and the email text."],
  ["PostHog", "counts page views and a few steps without cookies and without linking them to your account."],
  ["Sentry", "gets a report when something breaks. Emails, sign-in codes and private links are removed first."],
  ["Upstash", "counts requests to stop abuse, using your account ID or IP address for a short time."],
  ["Roblox", "we ask Roblox's public API for your game's public name, description and genre. We send only the game's ID."],
];

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="December 28, 2026">
      <h2>1. Who we are</h2>
      <p>
        This policy covers {whoWeAre}: the website, the dashboard and the desktop app. We decide how your data is used, which makes us the
        &quot;controller&quot;. Contact us <Contact />.
      </p>

      <h2>2. What we collect</h2>
      <ul>
        <li><strong>Account:</strong> your email address, when you signed up, and the time you confirmed you are 18 or older if you buy.</li>
        <li><strong>Your game:</strong> its name, ID, public description and genre, your posting and style settings, and the time you confirmed you may promote it.</li>
        <li><strong>Filming:</strong> clips of your game recorded in Roblox Studio, still pictures from them, and notes about what happened in the game, such as names of nearby objects, buttons and in-game numbers. Your footage can show what is on screen in your game, including other players&apos; usernames, for example on a leaderboard. Those pictures are sent to Anthropic and can appear in the videos you post. Check each video before you approve it.</li>
        <li><strong>Your game&apos;s scripts:</strong> before the first video of a game, the app reads its scripts in Studio and sends the parts that matter to Anthropic&apos;s Claude, which looks for rare moments worth filming. We keep only the list of moments, not the code. You can turn this off in the app.</li>
        <li><strong>Your change requests:</strong> what you write to have a video changed, kept as notes about your taste until you remove them in a game&apos;s settings or delete your account. They are sent to Anthropic&apos;s Claude when your videos are planned.</li>
        <li><strong>Your PC:</strong> its name, a random install ID (stored scrambled) and when it was last seen.</li>
        <li><strong>Connected accounts:</strong> the platform, your handle and account ID there, and whether the connection works.</li>
        <li><strong>Results of posts we made:</strong> views, likes, comments and shares as numbers, watch time, how long people kept watching, reach, followers gained and where views came from, when the platform reports them.</li>
        <li><strong>Payments:</strong> your plan, renewal date and Paddle customer number. Card details stay with Paddle.</li>
        <li><strong>Safety records:</strong> a log of actions such as linking a PC, connecting an account or cancelling, with any reason you typed.</li>
      </ul>
      <p>We do not read your private messages or your follower list, and the app never changes, saves or publishes your game.</p>

      <h2>3. Why we use it</h2>
      <ul>
        <li><strong>To do what you signed up for</strong> (our contract with you): make, store, schedule and post videos, show results, bill you and send service emails.</li>
        <li><strong>Because we have a fair reason to</strong> (legitimate interests): stop abuse, fix errors, count visits without cookies, plan better videos from your results, and send the odd email about your own account. Tips, reports and offers have a link at the bottom to turn them off.</li>
        <li><strong>Because the law requires it:</strong> tax and payment records.</li>
      </ul>
      <p>We do not sell your data and we do not show or share it for ads.</p>

      <h2>4. AI</h2>
      <p>
        To plan a video we send Anthropic a few small still pictures from each clip, the notes about what happened, your game&apos;s public
        details and what worked before. To write captions and study results we send text and numbers. For a video with a voice, ElevenLabs gets the sentences to speak; the voice is made by AI and we tell the platforms so when we post. We do not send your email address or payment details to any of them. AI makes mistakes, so you can check
        and change every video and caption before it is posted, unless you turn on autopilot.
      </p>

      <h2>5. Posting for you</h2>
      <p>
        When you approve a video, or turn on autopilot for a game, we post it to the accounts you connected at the times you set. We keep
        reading the numbers of those posts for up to 30 days after they go out.
      </p>

      <h2>6. Who gets your data</h2>
      <p>Only these companies, and only for the job listed:</p>
      <ul className="mt-3">
        {SERVICES.map(([name, what]) => (
          <li key={name}><strong>{name}:</strong> {what}</li>
        ))}
      </ul>
      <p>
        We may also hand over data if the law forces us to. Some of these companies are in the United States or other countries. Where the law
        asks for it, the transfer is covered by safeguards such as the EU&apos;s standard contract terms.
      </p>

      <h2>7. YouTube and Google</h2>
      <p>
        Connecting a YouTube channel uses YouTube API Services, so the{" "}
        <a href="https://www.google.com/policies/privacy" target="_blank" rel="noopener noreferrer">Google Privacy Policy</a> applies too. We use
        YouTube data only to post your videos and show and study their results. You can take back our access at any time on the Socials page
        or in your{" "}
        <a href="https://security.google.com/settings/security/permissions" target="_blank" rel="noopener noreferrer">Google security settings</a>.
        When you disconnect a channel here or delete your account, we delete the YouTube numbers we saved, and the lessons based on them, right
        away and in any case within 7 days. If you take back access in your Google settings instead, we do it within 30 days.
        TikTok and Instagram connections can be removed on the Socials page or in each app&apos;s settings.
      </p>

      <h2>8. How long we keep it</h2>
      <ul>
        <li><strong>Clips and still pictures from them:</strong> deleted 7 days after the newest version of the video.</li>
        <li><strong>Notes about your taste:</strong> until you remove them or your account is deleted.</li>
        <li><strong>Free videos:</strong> each one is deleted 7 days after it is made.</li>
        <li><strong>Finished videos:</strong> 30 days after they are posted. Videos you reject go after about a day. Videos waiting for you stay until you decide.</li>
        <li><strong>Removing a game:</strong> its videos, schedule and lessons are removed at once, and the files within about 2 days.</li>
        <li><strong>Disconnecting an account:</strong> its stats, and the lessons that rest on them, are deleted right away.</li>
        <li><strong>The rest</strong> (stats, lessons, settings): while your account is open.</li>
        <li><strong>After you delete your account:</strong> stats and lessons are deleted right away, everything else after 30 days.</li>
      </ul>
      <p>
        What stays after that: scrambled codes of your email, PC, game ID and network, kept so one person cannot claim the free videos again and again, and
        a safety log without your name or email (with a cancel reason if you typed one). Paddle keeps payment records as tax law requires.
      </p>

      <h2>9. Deleting your account</h2>
      <p>
        Open <Link href="/app/account">Account</Link> and choose &quot;Delete my account&quot;. Your plan is cancelled, your socials and PCs are disconnected and
        scheduled posts stop right away. Post stats and lessons are deleted right away too, and the rest of your data after 30 days. Videos already posted stay on TikTok, YouTube and Instagram until you delete
        them there.
      </p>

      <h2>10. Your rights</h2>
      <p>
        You can ask to see, copy, correct, move or delete your data, and object to how we use it. Depending on where you live, such as the EU, UK,
        Israel or California, these are legal rights, and you can also complain to your privacy regulator. Contact us <Contact />. We will
        answer within a month and never treat you worse for asking.
      </p>

      <h2>11. Security</h2>
      <p>
        Connections are encrypted, video files are private, our keys stay on our servers, and each account can only read its own data. No system
        is perfect. If you find a problem, please tell us.
      </p>

      <h2>12. Age</h2>
      <p>
        {BRAND} is made for people who build Roblox games, not for children. You must be 13 or older to have an account and 18 or older to
        buy. If we learn that a child under 13 signed up, we delete the account. Parents can contact us <Contact />.
      </p>

      <h2>13. Cookies</h2>
      <p>We only use what the service needs to work. The full list is in the <Link href="/cookies">Cookie Statement</Link>.</p>

      <h2>14. Changes</h2>
      <p>If we change something important, we will email you before it applies. The date at the top shows the latest version.</p>
    </LegalPage>
  );
}
