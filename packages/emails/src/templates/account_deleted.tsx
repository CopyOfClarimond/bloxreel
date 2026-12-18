import { Layout, H, P, Btn, type Base } from "./layout";

export type AccountDeletedProps = Base & { signUpUrl: string };

export function AccountDeleted({ signUpUrl, ...b }: AccountDeletedProps) {
  return (
    <Layout {...b} preview="Your BloxReel account is deleted" why="You got this because your BloxReel account was deleted.">
      <H>Your account is deleted</H>
      <P>Your plan is cancelled, your socials and PCs are disconnected, and scheduled posts have stopped. Your videos and data are erased after 30 days.</P>
      <P muted>Didn't do this? Reply to this email right away.</P>
      <P><Btn href={signUpUrl}>Start again anytime</Btn></P>
    </Layout>
  );
}
