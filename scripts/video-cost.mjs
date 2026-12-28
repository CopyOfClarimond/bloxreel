// Real Claude tokens and list-price cost per video and per batch, read from Claude Code's own logs (subagents included).
//   node scripts/video-cost.mjs log <batch> <video> <sessionId> [--extra 0.21]   extra = other paid services, USD
//   node scripts/video-cost.mjs report [batch]
//   node scripts/video-cost.mjs check <sessionId> <usd>                          compare with total_cost_usd of `claude -p --output-format json`
// Ledger: BLOXREEL_COSTS, else ~/.bloxreel-costs.jsonl. Logging the same batch + video + session again replaces its line.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// USD per million tokens: input, output, cache read, cache write 5 min, cache write 1 h.
// https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-22)
const PRICES = {
  "claude-sonnet-5-6": [2, 10, 0.1, 2.5, 4],
  "claude-sonnet-5-5": [2, 10, 0.1, 2.5, 4],
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125, 0.2],
  "claude-opus-5-6": [4, 20, 0.2, 5, 8],
  "claude-opus-5-5": [4, 20, 0.2, 5, 8],
};
const HAIKU_LONG = [0.5, 2.5, 0.05, 0.625, 1]; // Haiku 5.5, prompt over 100,000 tokens
const SEARCH = 0.01; // per web search
const LEDGER = process.env.BLOXREEL_COSTS ?? join(homedir(), ".bloxreel-costs.jsonl");

function files(id) {
  const root = join(homedir(), ".claude", "projects");
  for (const dir of readdirSync(root)) {
    const main = join(root, dir, `${id}.jsonl`);
    if (!existsSync(main)) continue;
    const sub = join(root, dir, id);
    const subs = existsSync(sub) ? readdirSync(sub, { recursive: true }).filter((f) => f.endsWith(".jsonl")).map((f) => join(sub, f)) : [];
    return [main, ...subs];
  }
  throw new Error(`No log for session ${id}. Was it run with --no-session-persistence?`);
}

function measure(id) {
  const calls = new Map(); // one reply is logged on several lines with the same id: keep the last
  for (const f of files(id)) for (const line of readFileSync(f, "utf8").split("\n")) {
    if (!line.includes('"usage"')) continue;
    let m; try { m = JSON.parse(line).message; } catch { continue; } // half-written last line of a running session
    if (m?.usage && m.id && m.model !== "<synthetic>") calls.set(m.id, m);
  }
  const t = { calls: calls.size, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0, models: {} };
  for (const { model, usage: u } of calls.values()) {
    const read = u.cache_read_input_tokens ?? 0, write = u.cache_creation_input_tokens ?? 0;
    const hour = u.cache_creation?.ephemeral_1h_input_tokens ?? 0, input = u.input_tokens ?? 0, output = u.output_tokens ?? 0;
    const p = model === "claude-haiku-5-5" && input + read + write > 100_000 ? HAIKU_LONG : PRICES[model];
    if (!p) throw new Error(`No price for ${model}: add it to PRICES`);
    const usd = (input * p[0] + output * p[1] + read * p[2] + (write - hour) * p[3] + hour * p[4]) / 1e6 + (u.server_tool_use?.web_search_requests ?? 0) * SEARCH;
    t.input += input; t.output += output; t.cacheRead += read; t.cacheWrite += write; t.usd += usd;
    t.models[model] = (t.models[model] ?? 0) + usd;
  }
  return t;
}

const rows = () => existsSync(LEDGER) ? readFileSync(LEDGER, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const usd = (n) => `$${n.toFixed(4)}`;
const [cmd, a, b, c, ...rest] = process.argv.slice(2);

if (cmd === "log" && c) {
  const extra = rest[0] === "--extra" ? Number(rest[1]) : 0;
  if (!Number.isFinite(extra)) throw new Error("--extra needs a number");
  const row = { at: new Date().toISOString(), batch: a, video: b, session: c, extra, ...measure(c) };
  const keep = rows().filter((r) => !(r.batch === a && r.video === b && r.session === c));
  writeFileSync(LEDGER, [...keep, row].map((r) => JSON.stringify(r)).join("\n") + "\n");
  console.log(`${b}: ${usd(row.usd)} Claude + ${usd(extra)} other, ${row.calls} calls`);
} else if (cmd === "report") {
  const by = Map.groupBy(rows().filter((r) => !a || r.batch === a), (r) => r.batch);
  if (!by.size) console.log("Nothing logged yet.");
  for (const [batch, list] of by) {
    const videos = Map.groupBy(list, (r) => r.video), cost = (l) => l.reduce((s, r) => s + r.usd + r.extra, 0);
    console.log(`\n${batch}`);
    for (const [v, l] of videos) {
      const sum = (k) => l.reduce((s, r) => s + r[k], 0);
      console.log(`  ${v}: ${usd(cost(l))} | in ${sum("input")} out ${sum("output")} cache read ${sum("cacheRead")} cache write ${sum("cacheWrite")}`);
    }
    const all = [...videos.values()].map(cost).sort((x, y) => x - y), total = cost(list);
    console.log(`  TOTAL ${usd(total)} for ${videos.size} videos | average ${usd(total / videos.size)} | cheapest ${usd(all[0])} | dearest ${usd(all.at(-1))}`);
  }
} else if (cmd === "check" && b) {
  const got = measure(a).usd, off = Math.abs(got - Number(b)) / Number(b);
  console.log(`logs ${usd(got)}, Claude says ${usd(Number(b))}, off by ${(off * 100).toFixed(2)}%`);
  if (!(off < 0.01)) process.exitCode = 1;
} else console.log("log <batch> <video> <sessionId> [--extra usd] | report [batch] | check <sessionId> <usd>");
