import { Layout, H, P, Btn, type Base } from "./layout";

export type ActivationNudgeProps = Base & { step: "install" | "first_video"; hours: 1 | 24; ctaUrl: string };

const COPY = {
  install: { head: "Install the desktop app", body: "BloxReel records your game on your PC, so the desktop app is the next step. It takes about two minutes.", cta: "Get the desktop app" },
  first_video: { head: "Make your first video", body: "Your desktop app is ready. Pick a game and make your first short video. You approve it before anything posts.", cta: "Make my first video" },
} as const;

export function ActivationNudge({ step, hours, ctaUrl, ...b }: ActivationNudgeProps) {
  const c = COPY[step];
  return (
    <Layout {...b} preview={c.head} why={`You got this because you signed up for BloxReel ${hours === 1 ? "an hour" : "a day"} ago.`}>
      <H>{c.head}</H>
      <P>{c.body}</P>
      <P><Btn href={ctaUrl}>{c.cta}</Btn></P>
    </Layout>
  );
}
