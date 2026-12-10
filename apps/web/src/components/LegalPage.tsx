import Link from "next/link";
import type { ReactNode } from "react";
import { FileText } from "lucide-react";
import SimpleHeader from "./SimpleHeader";

export default function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <>
      <SimpleHeader />
      <main className="mx-auto max-w-[720px] px-6 py-16">
        <h1 className="font-display text-[clamp(36px,5vw,52px)] font-black leading-tight text-white">{title}</h1>
        <p className="mt-3 text-[14px] text-muted">Last updated {updated}</p>
        <p className="mt-6 flex items-start gap-2.5 rounded-xl border border-line p-4 text-[14px] text-muted">
          <FileText size={16} aria-hidden className="mt-0.5 shrink-0" />
          Draft. This page will be reviewed before launch. Bracketed details are filled in then.
        </p>
        <div className="mt-2 [&_a]:underline [&_h2]:mb-3 [&_h2]:mt-10 [&_h2]:font-display [&_h2]:text-[22px] [&_h2]:font-extrabold [&_h2]:text-white [&_li]:text-[15px] [&_li]:leading-7 [&_li]:text-[#D4D4D8] [&_p]:text-[15px] [&_p]:leading-7 [&_p]:text-[#D4D4D8] [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
          {children}
        </div>
        <nav aria-label="Footer" className="mt-16 flex gap-5 border-t border-line pt-6 text-[13px] text-muted">
          <Link href="/" className="hover:text-white">Home</Link>
          <Link href="/privacy" className="hover:text-white">Privacy</Link>
          <Link href="/terms" className="hover:text-white">Terms</Link>
        </nav>
      </main>
    </>
  );
}
