import { Layout, H, P, Btn, type Base } from "./layout";

export type WeeklyReportProps = Base & {
  totalViews: number;
  bestVideoTitle: string;
  bestVideoViews: number;
  postsThisWeek: number;
  scheduledNextWeek: number;
  dashboardUrl: string;
};

export function WeeklyReport(p: WeeklyReportProps) {
  const { totalViews, bestVideoTitle, bestVideoViews, postsThisWeek, scheduledNextWeek, dashboardUrl, ...b } = p;
  const f = (n: number) => n.toLocaleString("en-US");
  return (
    <Layout {...b} preview={`${f(totalViews)} views this week`} why="You got this because BloxReel sends a results email every week.">
      <H>{f(totalViews)} views this week</H>
      <P>Best video: {bestVideoTitle} ({f(bestVideoViews)} views).</P>
      <P>Posts this week: {f(postsThisWeek)}. Scheduled for next week: {f(scheduledNextWeek)}.</P>
      <P><Btn href={dashboardUrl}>See full results</Btn></P>
    </Layout>
  );
}
