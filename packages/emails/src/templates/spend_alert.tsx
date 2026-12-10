import { Layout, H, P, Btn, type Base } from "./layout";

export type SpendAlertProps = Base & { spentUsd: number; limitUsd: number; dashboardUrl: string };

export function SpendAlert({ spentUsd, limitUsd, dashboardUrl, ...b }: SpendAlertProps) {
  const usd = (n: number) => `$${n.toFixed(2)}`;
  return (
    <Layout {...b} preview={`AI spend ${usd(spentUsd)} of ${usd(limitUsd)}`} why="Ops alert from the spend-watch job. Sent to the team only.">
      <H>AI spend alert</H>
      <P>Today's AI spend is {usd(spentUsd)} against a limit of {usd(limitUsd)}.</P>
      <P><Btn href={dashboardUrl}>Open spend dashboard</Btn></P>
    </Layout>
  );
}
