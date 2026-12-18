// Shared keyframes and the one chunky Roblox-flavoured CTA. Motion is 120-200ms and off under reduced-motion.
export default function ObStyles() {
  return (
    <style>{`
.ob-cta{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:3px solid #000;border-radius:14px;padding:13px 24px;font-weight:800;font-size:16px;color:#0a0a0a;background:linear-gradient(180deg,#daff7a,#b6ff2e 50%,#9ae619);box-shadow:4px 4px 0 var(--accent-shadow);transition:transform 160ms cubic-bezier(.34,1.56,.64,1),box-shadow 160ms;cursor:pointer;text-decoration:none}
@media (hover:hover){.ob-cta:hover:not(:disabled){transform:translate(-1px,-1px) scale(1.03)}}
.ob-cta:active:not(:disabled){transform:translate(3px,3px);box-shadow:1px 1px 0 var(--accent-shadow)}
.ob-cta:focus-visible{outline:2px solid #fff;outline-offset:3px}
.ob-cta:disabled{opacity:.65;cursor:default}
@keyframes ob-rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes ob-pop{0%{transform:scale(0)}70%{transform:scale(1.25)}100%{transform:scale(1)}}
@keyframes ob-ring{0%{transform:scale(1);opacity:.9}100%{transform:scale(1.6);opacity:0}}
@keyframes ob-dot{0%,100%{opacity:.35;transform:scale(.8)}50%{opacity:1;transform:scale(1.15)}}
@keyframes ob-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}
.ob-rise{animation:ob-rise 200ms cubic-bezier(.2,.8,.2,1) both}
.ob-pop{animation:ob-pop 200ms cubic-bezier(.34,1.56,.64,1) both}
.ob-ring{animation:ob-ring 1.4s ease-out infinite}
.ob-dot{animation:ob-dot 1.2s ease-in-out infinite}
.ob-bob{animation:ob-bob 2.4s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){.ob-rise,.ob-pop,.ob-ring,.ob-dot,.ob-bob{animation:none!important}.ob-cta{transition:none}}
`}</style>
  );
}

export const card = "rounded-[20px] border border-line bg-surface shadow-card";
export const btn =
  "inline-flex items-center justify-center gap-2 rounded-[10px] border border-line bg-white/5 px-4 py-2.5 text-[14px] font-semibold text-text transition-[transform,background-color] duration-150 active:scale-[0.97] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white [@media(hover:hover)]:hover:bg-white/10";
export const btnSolid =
  "inline-flex items-center justify-center gap-2 rounded-[10px] bg-white px-4 py-2.5 text-[14px] font-bold text-black transition-[transform,background-color] duration-150 active:scale-[0.97] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white [@media(hover:hover)]:hover:bg-white/85";
export const btnDanger =
  "inline-flex items-center justify-center gap-2 rounded-[10px] border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-[14px] font-semibold text-red-300 transition-[transform,background-color] duration-150 active:scale-[0.97] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-300 [@media(hover:hover)]:hover:bg-red-500/20";
