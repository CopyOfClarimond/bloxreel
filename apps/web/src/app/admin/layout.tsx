import type { Metadata } from "next";
import Link from "next/link";
import { isDemo } from "@/lib/env";
import { requireAdmin } from "@/lib/admin/guard";
import AdminNav from "./AdminNav";

export const metadata: Metadata = { title: "BloxReel Admin", robots: { index: false, follow: false } };
export const instant = false; // private admin area, blocking render is fine

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return (
    <div className="min-h-screen bg-bg text-text">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <span className="font-bold tracking-tight">BloxReel Admin</span>
          {isDemo && (
            <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs text-muted">Demo data</span>
          )}
          <AdminNav />
          <Link href="/app" className="ml-auto text-sm text-muted transition-colors hover:text-text">
            Back to app
          </Link>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-8">{children}</main>
    </div>
  );
}
