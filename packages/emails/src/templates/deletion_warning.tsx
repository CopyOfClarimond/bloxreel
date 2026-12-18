import { Layout, H, P, Btn, type Base } from "./layout";

export type DeletionWarningProps = Base & { deleteDate: string; keepUrl: string };

export function DeletionWarning({ deleteDate, keepUrl, ...b }: DeletionWarningProps) {
  return (
    <Layout {...b} preview={`Free videos are deleted on ${deleteDate}`} why="You got this because free BloxReel videos are kept for 7 days.">
      <H>Free videos are deleted on {deleteDate}</H>
      <P>We keep each free video for 7 days. Download it before then, or pick a plan to keep it without the watermark and post it. Your account and your games stay either way.</P>
      <P><Btn href={keepUrl}>Keep my videos</Btn></P>
    </Layout>
  );
}
