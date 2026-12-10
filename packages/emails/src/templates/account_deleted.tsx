import { Layout, H, P, Btn, type Base } from "./layout";

export type AccountDeletedProps = Base & { signUpUrl: string };

export function AccountDeleted({ signUpUrl, ...b }: AccountDeletedProps) {
  return (
    <Layout {...b} preview="Your BloxReel account is deleted" why="You got this because your BloxReel account was deleted.">
      <H>Your account is deleted</H>
      <P>We removed your videos, connections and settings. Nothing else will be emailed to you.</P>
      <P muted>Didn't do this? Reply to this email right away.</P>
      <P><Btn href={signUpUrl}>Start again anytime</Btn></P>
    </Layout>
  );
}
