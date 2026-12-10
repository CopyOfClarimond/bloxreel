import { Layout, H, P, Btn, type Base } from "./layout";

export type BatchReadyProps = Base & { count: number; reviewUrl: string };

export function BatchReady({ count, reviewUrl, ...b }: BatchReadyProps) {
  const n = `${count} ${count === 1 ? "video is" : "videos are"}`;
  return (
    <Layout {...b} preview={`${n} waiting for your OK`} why="You got this because new BloxReel videos need your approval.">
      <H>{n} waiting for approval</H>
      <P>Nothing posts until you say yes. It takes about a minute to check them.</P>
      <P><Btn href={reviewUrl}>Review videos</Btn></P>
    </Layout>
  );
}
