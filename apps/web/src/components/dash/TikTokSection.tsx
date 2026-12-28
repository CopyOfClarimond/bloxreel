"use client";

import type { TikTokPrivacy, TiktokOpts } from "@/lib/data/types";
import { Toggle } from "./ui";

export const DEFAULT_TIKTOK: TiktokOpts = {
  privacy: null, comments: false, duet: false, stitch: false, commercial: { on: false, yourBrand: false, branded: false },
};

/** Our posting service only does public TikToks, so an older saved "friends" or "only me" has to be chosen again. */
export const savedTiktok = (o: TiktokOpts | null): TiktokOpts => {
  const t = o ?? DEFAULT_TIKTOK;
  return { ...t, privacy: t.privacy === "PUBLIC_TO_EVERYONE" ? t.privacy : null };
};

/** No default value on purpose: TikTok requires the creator to choose. */
export function PrivacySelect({ value, onChange, id, className = "" }: { value: TikTokPrivacy | null; onChange: (v: TikTokPrivacy) => void; id: string; className?: string }) {
  return (
    <select id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value as TikTokPrivacy)} className={`field ${className}`}>
      <option value="" disabled>Choose…</option>
      <option value="PUBLIC_TO_EVERYONE">Everyone</option>
    </select>
  );
}

export function commercialInvalid(o: TiktokOpts) {
  return o.commercial.on && !o.commercial.yourBrand && !o.commercial.branded;
}

export default function TikTokSection({ opts, onChange, handle }: { opts: TiktokOpts; onChange: (o: TiktokOpts) => void; handle: string }) {
  const set = (p: Partial<TiktokOpts>) => onChange({ ...opts, ...p });
  const c = opts.commercial;
  const setC = (p: Partial<TiktokOpts["commercial"]>) => set({ commercial: { ...c, ...p } });
  return (
    <section aria-labelledby="tt-h" className="rounded-[16px] border border-line p-4">
      <h3 id="tt-h" className="font-display text-base font-extrabold">TikTok</h3>
      <div className="mt-3 flex items-center gap-2.5">
        <span aria-hidden className="grid size-8 place-items-center rounded-full bg-white/10 text-xs font-black">{handle.replace("@", "")[0]?.toUpperCase()}</span>
        <span className="text-sm font-semibold">{handle}</span>
      </div>
      <label htmlFor="tt-privacy" className="mt-4 block text-sm font-semibold">Who can see this</label>
      <PrivacySelect id="tt-privacy" value={opts.privacy} onChange={(privacy) => set({ privacy })} className="mt-1.5 w-full" />
      <div className="mt-3 divide-y divide-line">
        <Toggle label="Allow comments" checked={opts.comments} onChange={(comments) => set({ comments })} />
        <Toggle label="Allow Duet" checked={opts.duet} onChange={(duet) => set({ duet })} />
        <Toggle label="Allow Stitch" checked={opts.stitch} onChange={(stitch) => set({ stitch })} />
        <Toggle label="Disclose commercial content" checked={c.on} onChange={(on) => setC({ on })} />
      </div>
      {c.on && (
        <div className="mt-2 flex flex-col gap-2 rounded-[12px] bg-white/[0.04] p-3 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={c.yourBrand} onChange={(e) => setC({ yourBrand: e.target.checked })} className="size-4" /> Your brand</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={c.branded} onChange={(e) => setC({ branded: e.target.checked })} className="size-4" /> Branded content</label>
          {commercialInvalid(opts) && <p role="status" className="text-xs text-amber-800">Pick at least one to continue.</p>}
        </div>
      )}
      <p className="mt-3 text-xs text-muted">
        By posting, you agree to TikTok&apos;s{" "}
        {c.on && c.branded && <><a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Branded Content Policy</a> and{" "}</>}
        <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Music Usage Confirmation</a>.
      </p>
    </section>
  );
}
