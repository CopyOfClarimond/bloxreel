import { company } from "@/lib/company";
import { BRAND } from "@/lib/site";

const LINKS = [
  ["Terms", "/terms"],
  ["Privacy", "/privacy"],
  ["Refunds", "/refunds"],
  ["Cookies", "/cookies"],
  ["Accessibility", "/accessibility"],
  ["Licenses", "/licenses"],
];

export default function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="w-full px-6 py-8 text-[13px] text-muted md:px-10 xl:px-[clamp(40px,5vw,96px)]">
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
          <span>© 2026 {company.name ?? BRAND}</span>
          <nav aria-label="Legal" className="flex flex-wrap gap-x-5 gap-y-1">
            {LINKS.map(([label, href]) => (
              <a key={href} href={href} className="py-1 hover:text-white">{label}</a>
            ))}
            {company.email && <a href={`mailto:${company.email}`} className="py-1 hover:text-white">Contact</a>}
          </nav>
        </div>
        <p className="mt-4 max-w-[720px]">
          {BRAND} is not affiliated with, endorsed or sponsored by Roblox Corporation. Roblox is a trademark of Roblox Corporation. TikTok,
          YouTube and Instagram are trademarks of their owners.
        </p>
      </div>
    </footer>
  );
}
