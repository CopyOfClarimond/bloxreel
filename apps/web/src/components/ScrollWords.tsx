"use client";

import { useRef, type ElementType } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(ScrollTrigger, useGSAP);

// "\n" in text = line break. lineClassNames[i] is added to every word of line i.
export default function ScrollWords({
  as = "h2",
  text,
  className,
  lineClassNames = [],
}: {
  as?: "h1" | "h2" | "h3" | "p";
  text: string;
  className?: string;
  lineClassNames?: string[];
}) {
  const ref = useRef<HTMLElement>(null);
  const Tag = as as ElementType;

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add({ motion: "(prefers-reduced-motion: no-preference)", reduce: "(prefers-reduced-motion: reduce)" }, (ctx) => {
        if (!ctx.conditions?.motion) return;
        gsap.fromTo(
          ".sw-word",
          { opacity: 0.15 },
          {
            opacity: 1,
            ease: "none",
            stagger: 0.1,
            scrollTrigger: { trigger: ref.current, start: "top 85%", end: "top 40%", scrub: true },
          },
        );
      });
    },
    { scope: ref },
  );

  return (
    <Tag ref={ref} aria-label={text.replace("\n", " ")} className={className}>
      {text.split("\n").map((line, li) => (
        <span key={li} aria-hidden className="contents">
          {li > 0 && <br />}
          {line.split(" ").map((w, wi) => (
            <span key={wi} className="contents">
              {wi > 0 && " "}
              <span className={`sw-word inline-block ${lineClassNames[li] ?? ""}`}>{w}</span>
            </span>
          ))}
        </span>
      ))}
    </Tag>
  );
}
