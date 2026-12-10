import { Layout, H, P, Btn, type Base } from "./layout";

export type RenewalReminderProps = Base & { plan: string; amount: string; date: string; manageUrl: string; cancelUrl: string };

export function RenewalReminder({ plan, amount, date, manageUrl, cancelUrl, ...b }: RenewalReminderProps) {
  return (
    <Layout {...b} preview={`${plan} renews on ${date} for ${amount}`} why="You got this because we email everyone 3 days before each renewal.">
      <H>Your plan renews on {date}</H>
      <P>{plan}: {amount}, charged to your card on file.</P>
      <P><Btn href={manageUrl}>Manage subscription</Btn></P>
      <P muted>
        Don't want it? <a href={cancelUrl} style={{ color: "#18181b" }}>Cancel in one click</a>. No questions asked.
      </P>
    </Layout>
  );
}
