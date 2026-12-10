import { Layout, H, P, Btn, type Base } from "./layout";

export type FreeVideoReadyProps = Base & { watchUrl: string; upgradeUrl: string };

export function FreeVideoReady({ watchUrl, upgradeUrl, ...b }: FreeVideoReadyProps) {
  return (
    <Layout {...b} preview="Your free video is ready to watch" why="You got this because your free BloxReel video finished.">
      <H>Your free video is ready</H>
      <P>We made it from your own gameplay. Watch it, then post it.</P>
      <P><Btn href={watchUrl}>Watch my video</Btn></P>
      <P muted>Want a new video every day? <a href={upgradeUrl} style={{ color: "#18181b" }}>See plans</a>.</P>
    </Layout>
  );
}
