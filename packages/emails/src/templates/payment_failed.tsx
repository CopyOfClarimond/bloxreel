import { Layout, H, P, Btn, type Base } from "./layout";

export type PaymentFailedProps = Base & { updateCardUrl: string };

export function PaymentFailed({ updateCardUrl, ...b }: PaymentFailedProps) {
  return (
    <Layout {...b} preview="Your payment did not go through" why="You got this because a BloxReel payment failed.">
      <H>Your payment didn't go through</H>
      <P>Your card was declined. We'll retry a few times, and your posts keep going for 7 days meanwhile. Update your card to fix it now.</P>
      <P><Btn href={updateCardUrl}>Update card</Btn></P>
    </Layout>
  );
}
