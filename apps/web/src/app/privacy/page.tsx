import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";
import { BRAND } from "@/lib/site";

export const metadata: Metadata = {
  title: `Privacy Policy · ${BRAND}`,
  description: `How ${BRAND} collects, uses and protects your data.`,
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="December 6, 2026">
      <h2>1. Who we are</h2>
      <p>
        {BRAND} is run by [Company name], [Company address]. You can contact us at [support email].
      </p>

      <h2>2. What we collect</h2>
      <ul>
        <li>Your account email.</li>
        <li>Roblox game details you connect: place name, ID and public info.</li>
        <li>Gameplay clips our desktop app records from Roblox Studio on your PC, only while you run it.</li>
        <li>Access tokens for the social accounts you connect (TikTok, YouTube, Instagram) and post analytics such as views, likes and watch time.</li>
        <li>Payments are handled by Paddle, our reseller and merchant of record. We never see full card numbers.</li>
        <li>Basic usage logs.</li>
      </ul>
      <p className="mt-3">We do not read or change your game&apos;s scripts, and we never save or publish your place.</p>

      <h2>3. How we use it</h2>
      <p>
        We use your data to make and edit videos, post them where and when you choose, study post analytics to improve your next videos,
        handle billing and support, and keep the service secure and free of abuse. We do not sell personal data.
      </p>

      <h2>4. AI processing</h2>
      <p>
        We send gameplay frames, clips and post stats to AI providers only to make your videos: Anthropic for planning and analysis, and
        Higgsfield for AI video clips on Pro. AI-generated clips are labelled the way each platform requires.
      </p>

      <h2>5. Services we use</h2>
      <ul>
        <li>Supabase (database, auth)</li>
        <li>Vercel (hosting)</li>
        <li>Paddle (payments, merchant of record)</li>
        <li>Anthropic (AI)</li>
        <li>Higgsfield (AI video, Pro)</li>
        <li>Trigger.dev (scheduled posting)</li>
        <li>Resend (email)</li>
        <li>Cloudflare (DNS, security, video storage)</li>
        <li>PostHog (product analytics, no ad tracking)</li>
        <li>Google/YouTube, TikTok, Meta/Instagram (posting and analytics on accounts you connect)</li>
      </ul>

      <h2>6. Social platforms</h2>
      <p>
        Our use of YouTube data follows the YouTube API Services Terms and the{" "}
        <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">
          Google Privacy Policy
        </a>
        . You can revoke our access at{" "}
        <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">
          myaccount.google.com/permissions
        </a>
        . TikTok and Instagram can be disconnected in Settings or in each app.
      </p>

      <h2>7. How long we keep it</h2>
      <p>
        Raw clips are deleted after [30] days. Finished videos and analytics stay while your account is open. Everything is deleted within
        [30] days after you delete your account, except billing records the law requires us to keep.
      </p>

      <h2>8. Your choices and rights</h2>
      <p>
        You can access, export, correct or delete your data. &quot;Delete my account&quot; in Settings removes your data and revokes
        social tokens. You can also email [support email].
      </p>

      <h2>9. Security</h2>
      <p>
        Tokens are encrypted, keys stay on our servers, and access is controlled. No system is perfect. If you find a problem, tell us at
        [support email].
      </p>

      <h2>10. Age</h2>
      <p>{BRAND} is for people 18 and older only.</p>

      <h2>11. Cookies</h2>
      <p>We use only essential cookies for sign-in and no ad tracking. If that changes, we will ask first.</p>

      <h2>12. Changes</h2>
      <p>We will email you about important changes to this policy.</p>
    </LegalPage>
  );
}
