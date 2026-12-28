"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { planLabel, type AdminUserRow } from "@/lib/admin/mock";
import { btn, card, Pill } from "../ui";
import UserSheet from "./UserSheet";

const chips = ["All", "Paying", "Past due", "Blocked"] as const;
type SortKey = "joined" | "spend" | "videos";
const PAGE = 20;

export default function UsersTable({ users }: { users: AdminUserRow[] }) {
  const [rows, setRows] = useState(users);
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [chip, setChip] = useState<(typeof chips)[number]>("All");
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "joined", dir: -1 });
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => { setDq(q.trim().toLowerCase()); setPage(0); }, 150);
    return () => clearTimeout(t);
  }, [q]);

  const list = useMemo(() => {
    const f = rows.filter((u) =>
      (!dq || u.email.toLowerCase().includes(dq)) &&
      (chip === "All" || (chip === "Paying" ? u.plan !== "none" : chip === "Past due" ? u.status === "past_due" : u.status === "blocked")));
    return f.sort((a, b) => (a[sort.k] > b[sort.k] ? 1 : a[sort.k] < b[sort.k] ? -1 : 0) * sort.dir);
  }, [rows, dq, chip, sort]);

  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const shown = list.slice(page * PAGE, page * PAGE + PAGE);
  const close = useCallback(() => setOpenId(null), []); // stable, or the sheet grabs focus again on every update
  const open = rows.find((u) => u.id === openId) ?? null;
  const th = (k: SortKey, label: string) => (
    <th className="px-4 py-3 font-medium" aria-sort={sort.k === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button onClick={() => setSort((s) => ({ k, dir: s.k === k ? (-s.dir as 1 | -1) : -1 }))} className="hover:text-text">
        {label} {sort.k === k ? (sort.dir === 1 ? "↑" : "↓") : ""}
      </button>
    </th>
  );
  const tone = { active: "ok", past_due: "warn", blocked: "bad" } as const;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search email"
          aria-label="Search users by email"
          className="w-64 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-white"
        />
        <div className="flex gap-2" role="group" aria-label="Filter">
          {chips.map((c) => (
            <button key={c} aria-pressed={chip === c} onClick={() => { setChip(c); setPage(0); }} className={`${btn} ${chip === c ? "bg-white/10" : ""}`}>{c}</button>
          ))}
        </div>
      </div>
      <div className={`${card} overflow-x-auto`}>
        <table className="w-full text-left text-sm">
          <thead className="text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Email</th>
              <th className="px-4 py-3 font-medium">Plan</th>
              <th className="px-4 py-3 font-medium">Status</th>
              {th("videos", "Videos")}
              {th("spend", "AI spend")}
              {th("joined", "Joined")}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map((u) => (
              <tr key={u.id} onClick={() => setOpenId(u.id)} className="cursor-pointer transition-colors [@media(hover:hover)]:hover:bg-white/5">
                <td className="px-4 py-3">
                  <button onClick={() => setOpenId(u.id)} className="min-w-[16ch] wrap-anywhere text-left hover:underline">{u.email}</button>
                </td>
                <td className="px-4 py-3 text-muted">{planLabel(u.plan)}</td>
                <td className="px-4 py-3"><Pill tone={tone[u.status]}>{u.status.replace("_", " ")}</Pill></td>
                <td className="px-4 py-3 tabular-nums">{u.videos}</td>
                <td className="px-4 py-3 tabular-nums">${u.spend.toFixed(2)}</td>
                <td className="px-4 py-3 tabular-nums text-muted">{u.joined}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-muted">No users match.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-sm text-muted">
        <span className="tabular-nums">{list.length} users</span>
        <div className="flex items-center gap-2">
          <button className={btn} disabled={page === 0} onClick={() => setPage(page - 1)}>Prev</button>
          <span className="tabular-nums">{page + 1} / {pages}</span>
          <button className={btn} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </div>
      {open && (
        <UserSheet
          user={open}
          onClose={close}
          onBlocked={(blocked) => setRows((rs) => rs.map((r) => (r.id === open.id ? { ...r, status: blocked ? "blocked" : "active" } : r)))}
        />
      )}
    </>
  );
}
