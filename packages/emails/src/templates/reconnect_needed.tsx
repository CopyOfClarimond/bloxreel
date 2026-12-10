import { Layout, H, P, Btn, type Base } from "./layout";

export type ReconnectNeededProps = Base & { platform: "TikTok" | "YouTube" | "Instagram"; reconnectUrl: string };

export function ReconnectNeeded({ platform, reconnectUrl, ...b }: ReconnectNeededProps) {
  return (
    <Layout {...b} preview={`Reconnect ${platform} to resume posting`} why="You got this because BloxReel lost access to a connected account.">
      <H>Reconnect {platform}</H>
      <P>{platform} stopped letting us post. Your scheduled {platform} posts are paused until you reconnect. Nothing is lost.</P>
      <P><Btn href={reconnectUrl}>Reconnect {platform}</Btn></P>
    </Layout>
  );
}
