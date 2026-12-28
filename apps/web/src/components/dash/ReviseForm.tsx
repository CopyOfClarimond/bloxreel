"use client";

import Link from "next/link";
import { useState } from "react";
import { Lock } from "lucide-react";
import { isWish, PLAN_IDS, PLANS, WEB_CHIPS, WISH_MAX } from "@bloxreel/shared";
import { upgradeHref } from "@/lib/data/plan";
import { useDashboard } from "@/lib/data/store";
import type { Video } from "@/lib/data/types";
import { isMaking, versions } from "./freeVideo";
import { useBusy } from "./ui";

/** "Make it again, but...": one text, one request at a time; the text stays when it is refused. */
export default function ReviseForm({ videoId, label }: { videoId: string; label: string }) {
  const d = useDashboard();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, run] = useBusy();
  const id = `wish-${videoId}`;
  const ready = isWish(text);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        void run(async () => {
          setError("");
          const refused = await d.revise(videoId, text);
          if (refused) setError(refused);
          else setText("");
        });
      }}
      className="flex flex-col gap-2"
    >
      <label htmlFor={id} className="font-display text-base font-extrabold">Want it different? Tell us what to change</label>
      <textarea
        id={id} className="field !h-24 w-full resize-y !py-2" maxLength={WISH_MAX} value={text} disabled={busy}
        onChange={(e) => (setText(e.target.value), setError(""))}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
        placeholder="For example: bigger captions and show the shop" aria-describedby={`${id}-n`}
      />
      <p id={`${id}-n`} className="flex flex-wrap justify-between gap-2 text-xs text-muted">
        <span>{ready ? "" : "Write a few words first."}</span>
        <span className="tabular-nums">{text.length} / {WISH_MAX}</span>
      </p>
      <p className="text-xs text-muted">An AI (Claude by Anthropic) reads this to make the new version.</p>
      <div role="group" aria-label="Suggestions" className="flex flex-wrap gap-2">
        {WEB_CHIPS.map((c) => (
          <button key={c} type="button" className="btn btn-quiet" disabled={busy} onClick={() => (setText((t) => (t.trim() ? `${t.trim()}, ${c.toLowerCase()}` : c).slice(0, WISH_MAX)), setError(""))}>{c}</button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm font-semibold">{error}</p>}
      <button type="submit" className="btn btn-block self-start" disabled={!ready || busy}>{busy ? "Sending…" : label}</button>
    </form>
  );
}

/** A paid video that waits for approval: change it, as often as the plan allows. */
export function ChangeSomething({ video }: { video: Video }) {
  const d = useDashboard();
  const [open, setOpen] = useState(false);
  const [now] = useState(Date.now);
  const plan = d.account.plan;
  // The clips a new version is cut from are deleted after 7 days (jobs lifecycle).
  if (!plan || video.isTrial || video.status !== "awaiting_approval" || now - video.createdAt > 7 * 86_400_000) return null;
  const chain = versions(d.videos, video);
  const newest = chain.at(-1)!;
  if (newest.id !== video.id)
    return isMaking(newest) && newest.status !== "ready" ? <p role="status" className="text-sm font-semibold">We&apos;re making the new version. This one stays here until it&apos;s ready.</p> : null;
  const max = PLANS[plan].revisions, left = Math.max(0, max - (chain.length - 1));
  const failed = d.videos.some((v) => v.parentId === video.id && (v.status === "failed" || v.status === "refunded"));
  const next = PLAN_IDS.find((id) => PLANS[id].revisions > max);
  if (!left)
    return next ? (
      <Link href={upgradeHref(plan)} className="btn btn-quiet self-start"><Lock size={14} aria-hidden /> No changes left. {PLANS[next].label} has more</Link>
    ) : (
      <p className="text-sm text-muted">No changes left for this video.</p>
    );
  return (
    <div className="flex flex-col gap-2">
      {failed && <p role="alert" className="text-sm font-semibold">We couldn&apos;t make that change. Nothing was used up, so you can try again.</p>}
      {open ? <ReviseForm videoId={video.id} label="Make the new version" /> : <button type="button" className="btn btn-quiet self-start" onClick={() => setOpen(true)}>Change something</button>}
      <p className="text-xs tabular-nums text-muted">{left} of {max} {max === 1 ? "change" : "changes"} left for this video</p>
    </div>
  );
}
