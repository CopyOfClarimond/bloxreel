import { Layout, H, P, Btn, type Base } from "./layout";

export type PostFailedProps = Base & { platform: "TikTok" | "YouTube" | "Instagram"; reason: string; postUrl: string };

export function PostFailed({ platform, reason, postUrl, ...b }: PostFailedProps) {
  return (
    <Layout {...b} preview={`A ${platform} post did not go out`} why="You got this because a scheduled BloxReel post failed.">
      <H>A {platform} post didn't go out</H>
      <P>{reason}</P>
      <P>Your video is safe. You can retry it in one click.</P>
      <P><Btn href={postUrl}>Fix and retry</Btn></P>
    </Layout>
  );
}
