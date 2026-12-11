import { Layout, H, P, Btn, type Base } from "./layout";

export type NewSignInProps = Base & { device: string; time: string; secureUrl: string };

export function NewSignIn({ device, time, secureUrl, ...b }: NewSignInProps) {
  return (
    <Layout {...b} preview="Was this you?" why="You got this because someone signed in to your BloxReel account.">
      <H>Was this you?</H>
      <P>New sign-in on {device}, {time}.</P>
      <P muted>If it was you, there's nothing to do. If not, sign out everywhere and secure your account.</P>
      <P><Btn href={secureUrl}>Secure my account</Btn></P>
    </Layout>
  );
}
