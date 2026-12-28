"use client";

import { useState } from "react";
import { retryPost } from "../actions";
import { fmtTime, type FailedPost } from "@/lib/admin/mock";
import { btn, card } from "../ui";

const filters = ["All", "TikTok", "YouTube Shorts", "Instagram Reels"] as const;

export default function PostsTable({ posts }: { posts: FailedPost[] }) {
  const [f, setF] = useState<(typeof filters)[number]>("All");
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<Record<string, Awaited<ReturnType<typeof retryPost>>>>({});
  const rows = posts.filter((p) => f === "All" || p.platform === f);

  async function retry(id: string) {
    setBusy(id);
    const r = await retryPost({ postId: id }).catch(() => ({ ok: false as const, message: "Couldn't reach the server" }));
    setRes((s) => ({ ...s, [id]: r }));
    setBusy(null);
  }

  return (
    <>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Platform filter">
        {filters.map((x) => (
          <button key={x} aria-pressed={f === x} onClick={() => setF(x)} className={`${btn} ${f === x ? "bg-white/10" : ""}`}>{x}</button>
        ))}
      </div>
      <div className={`${card} relative overflow-x-auto`}>
        <table className="w-full text-left text-sm">
          <thead className="text-muted"><tr>{["Platform", "User", "Error", "Time", ""].map((h) => <th key={h} scope="col" className="px-4 py-3 font-medium">{h || <span className="sr-only">Action</span>}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3">{p.platform}</td>
                <td className="min-w-[14ch] wrap-anywhere px-4 py-3 text-muted">{p.user}</td>
                <td className="min-w-[14ch] wrap-anywhere px-4 py-3">{p.error}</td>
                <td className="px-4 py-3 tabular-nums text-muted">{fmtTime(p.time)}</td>
                <td className="px-4 py-3 text-right">
                  <button className={btn} disabled={!!busy || res[p.id]?.ok} onClick={() => retry(p.id)}>{busy === p.id ? "Retrying..." : res[p.id]?.ok ? res[p.id].message : "Retry"}</button>
                  {res[p.id] && !res[p.id].ok && <p role="alert" className="mt-1 text-xs text-red-700">{res[p.id].message}</p>}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="px-4 py-6 text-center text-muted">No failed posts.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
