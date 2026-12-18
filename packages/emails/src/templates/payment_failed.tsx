import { Layout, H, P, Btn, type Base } from "./layout";

export type PaymentFailedProps = Base & { updateCardUrl: string };

export function PaymentFailed({ updateCardUrl, ...b }: PaymentFailedProps) {
  return (
    <Layout {...b} preview="Your payment did not go through" why="You got this because a BloxReel payment failed.">
      <H>Your payment didn't go through</H>
      <P>Your card was declined. Posts that are already scheduled still go out. Update your card to keep your plan.</P>
      <P><Btn href={updateCardUrl}>Update card</Btn></P>
    </Layout>
  );
}
