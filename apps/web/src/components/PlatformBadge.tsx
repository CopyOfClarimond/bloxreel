import { siInstagram, siTiktok, siYoutubeshorts } from "simple-icons";

const MAP = {
  tiktok: { icon: siTiktok, label: "TikTok" },
  shorts: { icon: siYoutubeshorts, label: "Shorts" },
  reels: { icon: siInstagram, label: "Reels" },
};

export default function PlatformBadge({ platform }: { platform: keyof typeof MAP }) {
  const { icon, label } = MAP[platform];
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/60 px-2 py-1">
      <svg viewBox="0 0 24 24" width={12} height={12} fill="#fff" aria-hidden>
        <path d={icon.path} />
      </svg>
      <span className="text-[11px] font-bold leading-none text-white">{label}</span>
    </span>
  );
}
