# Hero brief (decided 2026-12-06)

| Topic | Choice |
|---|---|
| Visual | 2–3 phone mockups looping Roblox-style shorts, live-ticking view counters, TikTok / Shorts / Reels badges |
| Headline angle | Outcome: players. e.g. "Your Roblox game, posted daily. Players on autopilot." |
| Colours | Near-black + white base, **Roblox-y lime** accent on the CTA only |
| Primary CTA | "Get your free video" → sign up. Microcopy: "No credit card". Ghost button: "See examples" |
| Motion | Full scroll experience: cinematic GSAP entrance, then the hero pins and the phones fan out into a "how it works" sequence (connect game → record → post → learn) |
| Videos | Placeholders that look like real shorts: animated blocky game scenes, bold captions, platform UI chrome. Swap in real videos after M0 |
| Code | Real Next.js app: `apps/web` in the monorepo (Next.js + Tailwind + GSAP) |

## Rules
- Follows the `production-app-craft` skill (2+1 colours, transform-only animation, reduced-motion, fixed 9:16 aspect ratio on the phones).
- Mobile: the scroll sequence simplifies to a stacked version; no scroll-jacking on phones.
- Load fast: hero text paints first, videos lazy-load muted + `playsinline`, posters reserve space.
- Roblox flavour: chunky outline + hard offset shadow on the CTA, small bounce on press. The rest stays clean.
- No fake social proof (no made-up user counts or reviews). The view counters are clearly a demo.
