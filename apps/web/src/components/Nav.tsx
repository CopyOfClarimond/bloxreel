"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BRAND, SIGNUP_HREF } from "@/lib/site";
import CtaButton from "./CtaButton";
import MotionToggle from "./MotionToggle";

const LINKS = [
  ["How it works", "#how"],
  ["Examples", "#examples"],
  ["Pricing", "#pricing"],
  ["FAQ", "#faq"],
];
const linkCls = "whitespace-nowrap text-[14px] font-medium text-muted transition-colors hover:text-white";

export default function Nav() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 10);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 border-b md:top-[14px] md:border-0 md:bg-transparent md:px-[14px] md:backdrop-blur-none transition-[background-color,border-color,backdrop-filter] duration-200 ${
        scrolled ? "border-line bg-bg/[.72] backdrop-blur-[12px]" : "border-transparent bg-transparent"
      }`}
    >
      <div className="flex h-[68px] w-full items-center justify-between px-4 sm:px-6 md:mx-auto md:h-16 md:max-w-[1120px] md:rounded-2xl md:border-2 md:border-white md:bg-surface md:pl-[22px] md:pr-[10px]">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="block h-[22px] w-[22px] rotate-12 rounded-[2px] bg-white" aria-hidden />
          <span className="font-display text-[18px] font-black text-white">{BRAND}</span>
        </Link>
        <nav aria-label="Main" className="flex items-center gap-3 sm:gap-6">
          <MotionToggle />
          {LINKS.map(([l, h]) => (
            <a key={h} href={h} className={`hidden md:inline ${linkCls}`}>
              {l}
            </a>
          ))}
          <a href="/login" className={linkCls}>
            Log in
          </a>
          <CtaButton href={SIGNUP_HREF} size="sm">
            <span className="sm:hidden">Free video</span>
            <span className="hidden sm:inline">Get your free video</span>
          </CtaButton>
        </nav>
      </div>
    </header>
  );
}
