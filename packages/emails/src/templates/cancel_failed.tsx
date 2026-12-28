import { Layout, H, P, type Base } from "./layout";

export type CancelFailedProps = Base & { count: number };

export function CancelFailed({ count, ...b }: CancelFailedProps) {
  const what = `${count} ${count === 1 ? "subscription" : "subscriptions"} of deleted accounts could not be cancelled`;
  return (
    <Layout {...b} preview={what} why="Ops alert from the daily cleanup job. Sent to the team only.">
      <H>Cancel failed</H>
      <P>{what}. They can still be charged. Check the job log and Paddle. The job tries again tomorrow.</P>
    </Layout>
  );
}
