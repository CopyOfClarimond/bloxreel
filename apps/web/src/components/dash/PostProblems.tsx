"use client";

import Link from "next/link";
import { PLATFORM_RULES } from "@bloxreel/shared";
import { useDashboard } from "@/lib/data/store";
import type { Post } from "@/lib/data/types";
import { Chip, useBusy } from "./ui";

const names = (ps: Post[]) => ps.map((p) => PLATFORM_RULES[p.platform].label).join(", ");

/** What went wrong with a video's posts, each with its way out. Nothing when all is well. */
export default function PostProblems({ posts }: { posts: Post[] }) {
  const d = useDashboard();
  const [busy, run] = useBusy();
  const failed = posts.filter((p) => p.status === "failed");
  const dead = posts.filter((p) => p.status === "needs_reconnect");
  if (!failed.length && !dead.length) return null;
  return (
    <div className="flex w-full flex-col items-start gap-2 p-1">
      {failed.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone="red">Didn&apos;t post to {names(failed)}</Chip>
          <button type="button" className="btn btn-quiet !h-8 !px-3 text-xs" disabled={busy} onClick={() => void run(() => d.postNow(failed[0].id))}>
            {busy ? "Trying…" : "Try again"}
          </button>
        </div>
      )}
      {dead.length > 0 && <Link href="/app/socials"><Chip tone="amber" className="underline">Reconnect {names(dead)} to post this</Chip></Link>}
    </div>
  );
}
