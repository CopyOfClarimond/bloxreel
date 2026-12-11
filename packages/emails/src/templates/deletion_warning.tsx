import { Layout, H, P, Btn, type Base } from "./layout";

export type DeletionWarningProps = Base & { deleteDate: string; keepUrl: string };

export function DeletionWarning({ deleteDate, keepUrl, ...b }: DeletionWarningProps) {
  return (
    <Layout {...b} preview={`Your account will be deleted on ${deleteDate}`} why="You got this because your BloxReel account is scheduled for deletion.">
      <H>Your account will be deleted on {deleteDate}</H>
      <P>Your videos, connections and settings will be removed then, and this can't be undone. Want to stay? Sign in before that date.</P>
      <P><Btn href={keepUrl}>Keep my account</Btn></P>
    </Layout>
  );
}
