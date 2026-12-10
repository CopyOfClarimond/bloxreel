import { BRAND } from "@/lib/site";

export default function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="flex w-full items-center justify-between px-6 py-8 md:px-10 xl:px-[clamp(40px,5vw,96px)] text-[13px] text-muted">
        <span>© 2026 {BRAND}</span>
        <span className="flex gap-5">
          <a href="/privacy" className="hover:text-white">Privacy</a>
          <a href="/terms" className="hover:text-white">Terms</a>
        </span>
      </div>
    </footer>
  );
}
