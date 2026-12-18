import { Layout, H, P, Btn, type Base } from "./layout";

export type DownloadLinkProps = Base & { windowsUrl: string; macUrl?: string };

export function DownloadLink({ windowsUrl, macUrl, ...b }: DownloadLinkProps) {
  return (
    <Layout {...b} preview="Open this on your PC to finish setup" why="You asked us to email you the BloxReel download link.">
      <H>Open this on your PC</H>
      <P>BloxReel records your game on your computer. Download the app there and sign in.</P>
      <P><Btn href={windowsUrl}>Download for Windows</Btn></P>
      {macUrl && <P><Btn href={macUrl}>Download for Mac</Btn></P>}
      <P muted>Roblox Studio must be installed on that computer.</P>
    </Layout>
  );
}
