import { Layout, H, P, Btn, type Base } from "./layout";

export type WinBackProps = Base & { resumeUrl: string };

export function WinBack({ resumeUrl, ...b }: WinBackProps) {
  return (
    <Layout {...b} preview="Your games are still here" why="You got this because you cancelled your BloxReel plan.">
      <H>Your games are still here</H>
      <P>Your games and settings are saved. Pick a plan again and BloxReel starts posting where it left off.</P>
      <P><Btn href={resumeUrl}>Come back</Btn></P>
    </Layout>
  );
}
