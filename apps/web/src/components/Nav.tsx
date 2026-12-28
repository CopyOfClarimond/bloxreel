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
      className={`fixed inset-x-0 top-0 z-50 border-b lg:top-[14px] lg:border-0 lg:bg-transparent lg:px-[14px] lg:backdrop-blur-none transition-[background-color,border-color,backdrop-filter] duration-200 ${
        scrolled ? "border-line bg-bg/[.72] backdrop-blur-[12px]" : "border-transparent bg-transparent"
      }`}
    >
      <div className="flex h-[68px] w-full items-center justify-between px-4 sm:px-6 lg:mx-auto lg:h-16 lg:max-w-[1120px] lg:rounded-2xl lg:border-2 lg:border-white lg:bg-surface lg:pl-[22px] lg:pr-[10px]">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="block h-[22px] w-[22px] rotate-12 rounded-[2px] bg-white" aria-hidden />
          <span className="font-display text-[18px] font-black text-white">{BRAND}</span>
        </Link>
        <nav aria-label="Main" className="flex items-center gap-3 sm:gap-6">
          <MotionToggle />
          {LINKS.map(([l, h]) => (
            <span key={h} className="hidden lg:inline">
              {h === "#how" ? (
                // without the pinned story, "How it works" is the list
                <>
                  <a href={h} className={`pinned-only ${linkCls}`}>{l}</a>
                  <a href="#steps" className={`steps-list ${linkCls}`}>{l}</a>
                </>
              ) : (
                <a href={h} className={linkCls}>{l}</a>
              )}
            </span>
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
