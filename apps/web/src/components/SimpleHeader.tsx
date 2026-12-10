import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BRAND } from "@/lib/site";

export default function SimpleHeader() {
  return (
    <header className="border-b border-line">
      <div className="flex h-[68px] w-full items-center justify-between px-6 md:px-10 xl:px-[clamp(40px,5vw,96px)]">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="block h-[22px] w-[22px] rotate-12 rounded-[2px] bg-white" aria-hidden />
          <span className="font-display text-[18px] font-black text-white">{BRAND}</span>
        </Link>
        <Link href="/" className="flex items-center gap-1.5 text-[14px] text-muted transition-colors hover:text-white">
          <ArrowLeft size={14} aria-hidden />
          Back to home
        </Link>
      </div>
    </header>
  );
}
