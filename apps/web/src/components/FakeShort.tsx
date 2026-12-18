"use client";

import { useEffect, useRef } from "react";
import { useMotionPaused } from "@/lib/motionPause";

type Scene = "obby" | "simulator" | "tycoon";
type Pose = "stand" | "jump" | "wind" | "punch";

const W = 360;
const H = 640;
const OUT = "rgba(0,0,0,.35)";

// Deterministic pseudo-random so every frame is a pure function of t.
const rnd = (i: number, k = 0) => {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const fmt = (n: number) => Math.floor(n).toLocaleString("en-US");

function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, c: string) {
  ctx.fillStyle = c;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = OUT;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
}

function sky(ctx: CanvasRenderingContext2D, a: string, b: string) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// The real bacon avatar, rendered from the same model as the 3D island: four 288 px cells, feet near the bottom centre.
const POSES: Pose[] = ["stand", "jump", "wind", "punch"];
const CELL = 288;
let sheet: HTMLImageElement | undefined;
const bacon = () => {
  if (!sheet) {
    sheet = new Image();
    sheet.src = "/models/bacon-poses.webp";
  }
  return sheet;
};

// x,y = feet center; size = cell size in scene units (the body is about 0.8 of it).
function drawAvatar(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, pose: Pose) {
  const img = bacon();
  if (!img.complete || !img.naturalWidth) return;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, POSES.indexOf(pose) * CELL, 0, CELL, CELL, x - size / 2, y - size * 0.975, size, size);
}

function floatText(
  ctx: CanvasRenderingContext2D,
  fam: string,
  str: string,
  x: number,
  y: number,
  size: number,
  fill: string,
  alpha = 1,
  scale = 1,
) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.font = `900 ${size}px ${fam}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 5;
  ctx.strokeStyle = "#000";
  ctx.strokeText(str, 0, 0);
  ctx.fillStyle = fill;
  ctx.fillText(str, 0, 0);
  ctx.restore();
}

function obby(ctx: CanvasRenderingContext2D, t: number) {
  sky(ctx, "#6EC6FF", "#CDEFFF");
  for (let i = 0; i < 3; i++) {
    const cx = (((i * 170 - t * 12) % 510) + 510) % 510 - 90;
    const cy = 90 + i * 70;
    ctx.fillStyle = "rgba(255,255,255,.9)";
    ctx.fillRect(cx, cy, 80, 22);
    ctx.fillRect(cx + 14, cy - 14, 40, 16);
  }
  // lava
  const g = ctx.createLinearGradient(0, 520, 0, H);
  g.addColorStop(0, "#FF5A1F");
  g.addColorStop(1, "#B81D0F");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 10) ctx.lineTo(x, 520 + Math.sin(x / 28 + t * 3) * 6);
  ctx.lineTo(W, H);
  ctx.fill();
  // platforms
  const colors = ["#FF4D4D", "#FFD23F", "#4ADE80", "#A78BFA", "#38BDF8"];
  const ys = [430, 400, 450];
  const off = t * 140;
  const j0 = Math.floor(off / 110) - 1;
  for (let j = j0; j < j0 + 5; j++) {
    const jj = ((j % 15) + 15) % 15;
    box(ctx, j * 110 - off, ys[jj % 3], 70, 18, colors[jj % 5]);
  }
  // avatar + landing puffs
  const ts = t % 0.8;
  const ph = ts / 0.8;
  const h = 70 * 4 * ph * (1 - ph);
  drawAvatar(ctx, 120, 432 - h, 110, h > 8 ? "jump" : "stand");
  if (ts < 0.3) {
    ctx.fillStyle = `rgba(255,255,255,${1 - ts / 0.3})`;
    for (let k = 0; k < 4; k++) {
      const d = (k < 2 ? -1 : 1) * (6 + ts * 60) * (k % 2 ? 1.5 : 1);
      ctx.fillRect(120 + d, 428 - ts * 20 * (k % 2 ? 1.4 : 1), 4, 4);
    }
  }
}

function simulator(ctx: CanvasRenderingContext2D, fam: string, t: number) {
  sky(ctx, "#6D4AFF", "#FF7AD9");
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 15; c++) {
      ctx.fillStyle = (r + c) % 2 ? "#34C759" : "#2FB350";
      ctx.fillRect(c * 24, 470 + r * 24, 24, 24);
    }
  // the rock: every hit chips it, at 0 HP it bursts and the next one drops in
  const tt = t % 4;
  const hp = Math.max(0, 1 - Math.floor(tt / 0.5) / 7);
  const k = (tt % 0.5) / 0.5;
  const broken = hp === 0;
  if (!broken) {
    const sc = (tt < 0.15 ? 0.9 + (tt / 0.15) * 0.1 : 1) * (tt > 0.5 ? 1 - 0.07 * Math.max(0, 1 - k * 3) : 1);
    ctx.save();
    ctx.translate(250, 474);
    ctx.scale(sc, sc);
    box(ctx, -62, -112, 124, 112, "#8B93A1");
    box(ctx, -44, -138, 76, 28, "#A2AAB7");
    ctx.strokeStyle = "#2B303A";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-40, -112);
    ctx.lineTo(-22, -82);
    ctx.lineTo(-36, -58);
    if (hp < 0.6) {
      ctx.lineTo(-8, -34);
      ctx.moveTo(44, -112);
      ctx.lineTo(24, -70);
      ctx.lineTo(40, -44);
    }
    if (hp < 0.3) {
      ctx.lineTo(16, 0);
      ctx.moveTo(-8, -34);
      ctx.lineTo(-20, 0);
    }
    ctx.stroke();
    ctx.restore();
  }
  drawAvatar(ctx, 118, 478, 170, !broken && k < 0.35 ? "punch" : broken ? "jump" : "wind");
  // HP bar
  ctx.fillStyle = "#000";
  ctx.fillRect(176, 306, 148, 22);
  ctx.fillStyle = "#3A3F4A";
  ctx.fillRect(180, 310, 140, 14);
  ctx.fillStyle = "#FF5A5F";
  ctx.fillRect(180, 310, 140 * hp, 14);
  if (broken) {
    const u = tt - 3.5;
    floatText(ctx, fam, "PATH OPEN", W / 2, 285, 40, "#fff", 1, Math.min(1, 0.7 + u * 3));
    ctx.globalAlpha = 1 - u / 0.5;
    for (let n = 0; n < 18; n++) {
      const a = rnd(n, 5) * Math.PI * 2;
      const v = 120 + rnd(n, 6) * 180;
      ctx.fillStyle = n % 2 ? "#8B93A1" : "#A2AAB7";
      ctx.fillRect(250 + Math.cos(a) * v * u, 410 + Math.sin(a) * v * u + 300 * u * u, 14, 14);
    }
    ctx.globalAlpha = 1;
  }
}

const DROP_X = [60, 140, 220];
const CUBE = ["#FACC15", "#22D3EE", "#F472B6"];
const FALL = Math.sqrt((2 * 38) / 1200);

function tycoon(ctx: CanvasRenderingContext2D, fam: string, t: number) {
  sky(ctx, "#FFB86B", "#FFE3A3");
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 12; c++) {
      ctx.fillStyle = (r + c) % 2 ? "#9CA3AF" : "#A8AEB9";
      ctx.fillRect(c * 32, 500 + r * 32, 32, 32);
    }
  box(ctx, 0, 400, 300, 30, "#374151");
  ctx.fillStyle = "#4B5563";
  for (let x = -20 + ((t * 60) % 20); x < 300; x += 20) ctx.fillRect(Math.max(0, x), 403, Math.min(4, 300 - x), 24);
  // furnace
  box(ctx, 300, 360, 50, 70, "#1F2937");
  ctx.fillStyle = `rgba(251,146,60,${0.7 + 0.3 * Math.sin(t * 17) * Math.sin(t * 5.3)})`;
  ctx.fillRect(310, 392, 30, 28);
  // droppers
  DROP_X.forEach((x) => {
    box(ctx, x, 300, 40, 40, "#6B7280");
    box(ctx, x + 14, 340, 12, 10, "#374151");
  });
  // cubes + money
  let money = 500;
  DROP_X.forEach((x, d) => {
    const cx = x + 20;
    const life = FALL + (296 - cx) / 60;
    const base = t - d * 0.2;
    const nmax = Math.floor(base / 0.6);
    const nmin = Math.max(0, Math.floor((base - life) / 0.6));
    if (base - life >= 0) money += 500 * (Math.floor((base - life) / 0.6) + 1);
    for (let n = nmin; n <= nmax; n++) {
      const a = base - n * 0.6;
      if (a < 0) continue;
      if (a < FALL) {
        box(ctx, cx - 6, 350 + 0.5 * 1200 * a * a, 12, 12, CUBE[d]);
      } else {
        const px = cx + 60 * (a - FALL);
        if (px < 296) box(ctx, px - 6, 388, 12, 12, CUBE[d]);
        else {
          const age = a - life;
          if (age < 0.8) floatText(ctx, fam, "+$500", 320, 340 - 60 * (age / 0.8), 24, "#4ADE80", 1 - age / 0.8);
        }
      }
    }
  });
  floatText(ctx, fam, "$" + fmt(money), 130, 466, 34, "#fff");
}

function cinematic(ctx: CanvasRenderingContext2D, u: number, drawScene: () => void) {
  const p = u / 2.4;
  const z = 1.35 - 0.35 * (1 - Math.pow(1 - p, 3));
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(z, z);
  ctx.translate(-W / 2, -H / 2);
  drawScene();
  ctx.restore();
  const v = ctx.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, 450);
  v.addColorStop(0, "rgba(0,0,0,0)");
  v.addColorStop(1, "rgba(0,0,0,.65)");
  ctx.fillStyle = v;
  // no letterbox bars: on a phone mockup they read as dead space
  ctx.fillRect(0, 0, W, H);
}

export default function FakeShort({
  scene,
  cinematicIntro,
  paused: pausedProp = false,
}: {
  scene: Scene;
  cinematicIntro?: boolean;
  paused?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const paused = useMotionPaused() || pausedProp;
  // refs, so toggling pause never rebuilds the canvas or resets scene time
  const pausedRef = useRef(paused);
  const syncRef = useRef<() => void>(null);

  useEffect(() => {
    pausedRef.current = paused;
    syncRef.current?.();
  }, [paused]);

  useEffect(() => {
    const canvas = ref.current;
    const parent = canvas?.parentElement;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !parent || !ctx) return;

    const fam = `${getComputedStyle(document.documentElement).getPropertyValue("--font-montserrat").trim() || "sans-serif"}, sans-serif`;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let dpr = 1;
    let vw = 1;
    let vh = 1;

    const draw = (t: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#14141a"; // never transparent
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const s = Math.max(vw / W, vh / H) * dpr;
      ctx.setTransform(s, 0, 0, s, (canvas.width - W * s) / 2, (canvas.height - H * s) / 2);
      const sc = () => {
        if (scene === "obby") obby(ctx, t);
        else if (scene === "simulator") simulator(ctx, fam, t);
        else tycoon(ctx, fam, t);
      };
      if (cinematicIntro && t % 9 < 2.4) cinematic(ctx, t % 9, sc);
      else sc();
    };

    let cur = reduce ? 1.5 : 0;
    let fresh = false;
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      vw = parent.clientWidth || 1;
      vh = parent.clientHeight || 1;
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      draw(cur); // resizing wipes the bitmap; repaint at once
      fresh = true;
    };

    let raf = 0;
    let last = 0;
    let visible = true;
    let skip = false;
    const frame = (now: number) => {
      cur += Math.min((now - last) / 1000, 0.1);
      last = now;
      skip = !skip;
      if (!(skip && vw < 260 && !fresh)) draw(cur); // 30fps on small phones
      fresh = false;
      raf = requestAnimationFrame(frame);
    };
    const sync = () => {
      const run = visible && !document.hidden && !reduce && !pausedRef.current;
      if (run && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      } else if (!run && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    // the sheet may arrive after the first paint (and reduced motion paints only once)
    const img = bacon();
    const onImg = () => draw(cur);
    img.addEventListener("load", onImg);

    const ro = new ResizeObserver(resize);
    ro.observe(parent);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      sync();
    });
    io.observe(canvas);
    document.addEventListener("visibilitychange", sync);
    resize();
    syncRef.current = sync;
    sync();

    return () => {
      syncRef.current = null;
      cancelAnimationFrame(raf);
      img.removeEventListener("load", onImg);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [scene, cinematicIntro]);

  return <canvas ref={ref} aria-hidden className="absolute inset-0 h-full w-full" />;
}
