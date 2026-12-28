import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import Shell from "@/components/dash/Shell";
import { dayAnchor } from "@/lib/data/mock";
import { DashboardProvider } from "@/lib/data/store";
import { isDemo } from "@/lib/env";

export const metadata: Metadata = { title: "Dashboard" };

// The dashboard is per-user, so it renders per request (also lets us read the clock here).
async function Dynamic({ children }: { children: ReactNode }) {
  await connection();
  return (
    // The noon-UTC anchor is for the sample data; for real users it moved "Today" by a day in the evening.
    // eslint-disable-next-line react-hooks/purity -- rendered per request (connection above)
    <DashboardProvider now={isDemo ? dayAnchor() : Date.now()}>
      <Shell>{children}</Shell>
    </DashboardProvider>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-dvh" />}>
      <Dynamic>{children}</Dynamic>
    </Suspense>
  );
}
