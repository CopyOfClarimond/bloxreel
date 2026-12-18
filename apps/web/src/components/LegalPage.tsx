import type { ReactNode } from "react";
import { company } from "@/lib/company";
import Footer from "./Footer";
import SimpleHeader from "./SimpleHeader";

/** Follows "contact us": the support address when SUPPORT_EMAIL is set; without it, the one channel that already works. */
export function Contact() {
  return company.email ? <>at <a href={`mailto:${company.email}`}>{company.email}</a></> : <>by replying to any email we sent you</>;
}

export default function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <>
      <SimpleHeader />
      <main id="main" tabIndex={-1} className="mx-auto max-w-[720px] px-6 py-16 outline-none">
        <h1 className="font-display text-[clamp(32px,5vw,52px)] font-black leading-tight text-white">{title}</h1>
        <p className="mt-3 text-[14px] text-muted">Last updated {updated}</p>
        <div className="mt-2 break-words [&_a]:underline [&_h2]:mb-3 [&_h2]:mt-10 [&_h2]:font-display [&_h2]:text-[22px] [&_h2]:font-extrabold [&_h2]:text-white [&_li]:text-[15px] [&_li]:leading-7 [&_li]:text-[#D4D4D8] [&_p+p]:mt-3 [&_p]:text-[15px] [&_p]:leading-7 [&_p]:text-[#D4D4D8] [&_strong]:text-white [&_ul+p]:mt-3 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
          {children}
        </div>
      </main>
      <Footer />
    </>
  );
}
