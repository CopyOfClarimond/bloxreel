"use client";

import { useRef } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { Link2, Video, Scissors, Share2, Power, TrendingUp, type LucideIcon } from "lucide-react";
import { siInstagram, siTiktok, siYoutubeshorts } from "simple-icons";
import { SIGNUP_HREF } from "@/lib/site";
import CtaButton from "./CtaButton";
import ScrollWords from "./ScrollWords";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const CLIP_COLORS = ["#3B82F6", "#EF4444", "#FACC15", "#A855F7", "#4ADE80", "#F97316"];

function VisConnect() {
  return (
    <div className="flex items-center">
      <span className="feat-blk h-8 w-8 rounded-lg bg-white/15" />
      <span className="relative mx-1 h-px flex-1 border-t border-dashed border-white/30">
        <span className="feat-dot absolute -top-[3px] left-0 h-[7px] w-[7px] rounded-full bg-white" />
      </span>
      <span className="feat-blk h-8 w-8 rounded-lg bg-white/15" />
    </div>
  );
}

function VisRec() {
  return (
    <div className="flex items-center gap-3">
      <div className="relative h-[72px] w-[41px] rounded-lg border border-white/25 bg-white/5">
        <span className="feat-rec absolute left-1.5 top-1.5 h-2 w-2 rounded-full bg-[#EF4444]" />
      </div>
      <span className="feat-time text-[13px] font-bold tabular-nums text-white/70">00:12</span>
    </div>
  );
}

function VisTimeline() {
  return (
    <div className="flex h-8 gap-1">
      {CLIP_COLORS.map((c, i) => (
        <span key={c} className="feat-clip rounded-md" style={{ background: c, flex: [2, 3, 2, 4, 2, 3][i] }} />
      ))}
    </div>
  );
}

function VisPlatforms() {
  return (
    <div className="flex gap-4">
      {[siTiktok, siYoutubeshorts, siInstagram].map((s) => (
        <svg key={s.slug} className="feat-plat" viewBox="0 0 24 24" width={22} height={22} fill="#fff" fillOpacity={0.7} aria-label={s.title}>
          <path d={s.path} />
        </svg>
      ))}
    </div>
  );
}

function VisToggle() {
  return (
    <div className="feat-track h-[26px] w-[44px] rounded-full bg-white p-[3px]">
      <span className="feat-knob block h-5 w-5 rounded-full bg-[#0A0A0A]" />
    </div>
  );
}

function VisBars() {
  const h = [30, 42, 36, 55, 48, 72];
  return (
    <div className="relative flex h-[72px] items-end gap-1.5">
      {h.map((v, i) => (
        <span key={i} className={`feat-bar w-3 rounded-sm ${i === 5 ? "bg-white" : "bg-white/25"}`} style={{ height: v }} />
      ))}
      <span className="feat-x absolute -top-5 left-[84px] text-[12px] font-extrabold text-white">3.1×</span>
    </div>
  );
}

const CARDS: { Icon: LucideIcon; title: string; text: string; Vis: () => React.ReactElement }[] = [
  { Icon: Link2, title: "Connect once", text: "Open Studio, click connect. That's the setup.", Vis: VisConnect },
  { Icon: Video, title: "Films real gameplay", text: "Your actual game. No stock footage, no fake clips.", Vis: VisRec },
  { Icon: Scissors, title: "Edits like a pro", text: "Cuts, zooms, captions, music. Hooks in the first two seconds.", Vis: VisTimeline },
  { Icon: Share2, title: "Posts everywhere", text: "TikTok, YouTube Shorts and Reels. Captions written for each.", Vis: VisPlatforms },
  { Icon: Power, title: "Autopilot or approve", text: "Check every video, or let it post on its own.", Vis: VisToggle },
  { Icon: TrendingUp, title: "Learns what goes viral", text: "It studies every video's views and makes the next batch better.", Vis: VisBars },
];

function Card({ Icon, title, text, Vis }: (typeof CARDS)[number]) {
  const ref = useRef<HTMLDivElement>(null);
  const q = useRef<{ rx: (v: number) => void; ry: (v: number) => void } | null>(null);

  const canTilt = () => !window.matchMedia("(hover: none), (prefers-reduced-motion: reduce)").matches;
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || !canTilt()) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
    q.current ??= {
      rx: gsap.quickTo(el, "rotationX", { duration: 0.5, ease: "power3" }),
      ry: gsap.quickTo(el, "rotationY", { duration: 0.5, ease: "power3" }),
    };
    q.current.rx((0.5 - py) * 12);
    q.current.ry((px - 0.5) * 12);
  };
  const leave = () => {
    q.current?.rx(0);
    q.current?.ry(0);
  };

  return (
    <div data-cell className="h-full">
      <div data-feat className="h-full" style={{ perspective: 900 }}>
        <div
          ref={ref}
          onPointerMove={move}
          onPointerLeave={leave}
          className="group relative flex h-full min-h-[240px] flex-col overflow-hidden rounded-[22px] border border-line bg-surface p-6 shadow-card"
          style={{ transformStyle: "preserve-3d" }}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-200 group-hover:opacity-100"
            style={{ background: "radial-gradient(240px circle at var(--mx,50%) var(--my,50%), rgba(255,255,255,.06), transparent)" }}
          />
          <span className="relative flex h-10 w-10 items-center justify-center rounded-[12px] bg-white/[.06]">
            <Icon size={20} className="text-white" />
          </span>
          <h3 className="relative mt-4 font-display text-[18px] font-extrabold text-white">{title}</h3>
          <p className="relative mt-1.5 line-clamp-2 text-[14px] text-muted">{text}</p>
          <div className="relative mt-auto pt-5">
            <Vis />
          </div>
        </div>
      </div>
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

export default function Features() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add({ motion: "(prefers-reduced-motion: no-preference)", reduce: "(prefers-reduced-motion: reduce)" }, (ctx) => {
        const el = root.current;
        if (!el) return;
        const all = (s: string, p: ParentNode = el) => Array.from(p.querySelectorAll<HTMLElement>(s));
        if (!ctx.conditions?.motion) {
          gsap.set(all(".feat-knob"), { x: 18 });
          return;
        }

        gsap.from(all("[data-fade]"), {
          y: 30,
          opacity: 0,
          duration: 0.6,
          ease: "power3.out",
          stagger: 0.08,
          scrollTrigger: { trigger: el, start: "top 85%", once: true },
        });

        const cols = window.innerWidth >= 1024 ? 3 : window.innerWidth >= 768 ? 2 : 1;
        all("[data-cell]").forEach((cell, i) => {
          const off = (i % cols) * 40;
          gsap.fromTo(
            all("[data-feat]", cell),
            { rotateX: 28, y: 120, opacity: 0, scale: 0.92, transformOrigin: "50% 100%", transformPerspective: 1200 },
            {
              rotateX: 0,
              y: 0,
              opacity: 1,
              scale: 1,
              ease: "none",
              scrollTrigger: { trigger: cell, start: `top 90%+=${off}`, end: `top 55%+=${off}`, scrub: 1 },
            },
          );

          const st = { trigger: cell, start: "top 70%", once: true };
          const one = (s: string) => all(s, cell)[0];
          if (i === 0) {
            const dot = one(".feat-dot");
            const [a, b] = all(".feat-blk", cell);
            const travel = (dot.parentElement?.offsetWidth ?? 60) - 7;
            gsap
              .timeline({ scrollTrigger: st })
              .fromTo(dot, { x: 0 }, { x: travel, duration: 1.1, ease: "power1.inOut" })
              .to(a, { scale: 1.2, duration: 0.15, yoyo: true, repeat: 1 }, 0)
              .to(b, { scale: 1.2, duration: 0.15, yoyo: true, repeat: 1 }, ">-0.15");
          } else if (i === 1) {
            const time = one(".feat-time");
            time.textContent = "00:00";
            const blink = gsap.to(one(".feat-rec"), { opacity: 0.2, duration: 0.5, repeat: -1, yoyo: true, ease: "none", paused: true });
            const t = { v: 0 };
            gsap
              .timeline({ scrollTrigger: st })
              .call(() => void blink.play())
              .to(t, { v: 12, duration: 2.4, ease: "none", snap: { v: 1 }, onUpdate: () => void (time.textContent = `00:${pad(t.v)}`) });
          } else if (i === 2) {
            gsap.from(all(".feat-clip", cell), { x: 80, opacity: 0, stagger: 0.12, duration: 0.4, ease: "power3.out", scrollTrigger: st });
          } else if (i === 3) {
            gsap.from(all(".feat-plat", cell), { scale: 0, opacity: 0, stagger: 0.15, duration: 0.45, ease: "back.out(2)", scrollTrigger: st });
          } else if (i === 4) {
            gsap.set(one(".feat-knob"), { x: 18 });
            gsap
              .timeline({ scrollTrigger: st })
              .fromTo(one(".feat-track"), { backgroundColor: "rgba(255,255,255,.2)" }, { backgroundColor: "#fff", duration: 0.3 }, 0.3)
              .fromTo(one(".feat-knob"), { x: 0, backgroundColor: "#fff" }, { x: 18, backgroundColor: "#0A0A0A", duration: 0.3, ease: "back.out(1.5)" }, 0.3);
          } else {
            gsap
              .timeline({ scrollTrigger: st })
              .from(all(".feat-bar", cell), { height: 0, duration: 0.5, stagger: 0.1, ease: "power3.out" })
              .from(one(".feat-x"), { scale: 0, opacity: 0, duration: 0.4, ease: "back.out(2.5)" }, ">-0.1");
          }
        });
      });
    },
    { scope: root },
  );

  return (
    <section ref={root} id="features" className="mx-auto max-w-[1200px] px-6 py-20 md:py-[120px]">
      <ScrollWords
        as="h2"
        text="Everything runs itself."
        className="text-center font-display text-[clamp(32px,4vw,52px)] font-black leading-tight tracking-[-0.03em] text-white"
      />
      <p data-fade className="mx-auto mt-4 max-w-[560px] text-center text-[17px] text-muted">
        You connect your game once. The rest happens without you.
      </p>
      <div data-feat-grid className="mt-14 grid auto-rows-fr grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3" style={{ perspective: 1200 }}>
        {CARDS.map((c) => (
          <Card key={c.title} {...c} />
        ))}
      </div>
      <div data-fade className="mt-12 flex justify-center">
        <CtaButton href={SIGNUP_HREF} size="lg">Get your free video</CtaButton>
      </div>
    </section>
  );
}
