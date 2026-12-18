import { Layout, H, P, Btn, type Base } from "./layout";

export type RenewalReminderProps = Base & { plan: string; amount: string; date: string; manageUrl: string; cancelUrl: string; /** A paused plan that starts again. */ resumes?: boolean };

export function RenewalReminder({ plan, amount, date, manageUrl, cancelUrl, resumes, ...b }: RenewalReminderProps) {
  const what = resumes ? "starts again" : "renews";
  return (
    <Layout {...b} preview={`${plan} ${what} on ${date} for ${amount}`} why="You got this because we email everyone 3 days before we charge them.">
      <H>Your {resumes ? "paused plan starts again" : "plan renews"} on {date}</H>
      <P>{plan}: {amount} plus any tax, charged to your card on file.</P>
      <P><Btn href={manageUrl}>Manage subscription</Btn></P>
      <P muted>
        Don't want it? <a href={cancelUrl} style={{ color: "#18181b" }}>Cancel online</a>. It takes less than a minute.
      </P>
    </Layout>
  );
}
