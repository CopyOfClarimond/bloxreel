import { Layout, H, P, Btn, type Base } from "./layout";

export type RunwayLowProps = Base & { runOutDate: string; makeMoreUrl: string };

export function RunwayLow({ runOutDate, makeMoreUrl, ...b }: RunwayLowProps) {
  return (
    <Layout {...b} preview={`Your posts run out on ${runOutDate}`} why="You got this because your BloxReel post queue is almost empty.">
      <H>Your posts run out on {runOutDate}</H>
      <P>After that your game goes quiet. Make more videos to keep it posting.</P>
      <P><Btn href={makeMoreUrl}>Make more videos</Btn></P>
    </Layout>
  );
}
