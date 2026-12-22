// Test mode only: runs our real prompts through the Claude Code installed on this computer instead of the paid API key.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { WRITER_MODEL, type BrainClient } from "@bloxreel/brain";

type Params = { model?: string; system?: string | { text: string }[]; messages: { role: string; content: unknown }[]; output_config?: { effort?: string; format?: { schema?: unknown } } };
type Block = { type: string; text?: string };
export type ClaudeState = "ok" | "missing" | "login";

/** Full path of the Claude Code program. A double-clicked launcher can have a shorter PATH than the user's own Terminal. */
export function findClaude(): string | undefined {
  const home = homedir(), win = process.platform === "win32";
  const dirs = [...(process.env.PATH ?? "").split(delimiter), join(home, ".local/bin"), join(home, ".claude/local"), join(home, ".claude/local/node_modules/.bin"),
    "/opt/homebrew/bin", "/usr/local/bin", join(home, ".npm-global/bin"), join(home, ".bun/bin"), join(home, ".volta/bin")];
  // On Windows only the real .exe: Node cannot start claude.cmd without a shell.
  return [process.env.CLAUDE_BIN, ...dirs.filter(Boolean).map((d) => join(d, win ? "claude.exe" : "claude"))].find((p) => {
    try { accessSync(p!, constants.X_OK); return statSync(p!).isFile(); } catch { return false; }
  });
}

function run(args: string[], input: string, timeoutMs: number): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((res, rej) => {
    const bin = findClaude();
    if (!bin) return rej(new Error("claude is not installed"));
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: [process.env.PATH, dirname(bin), dirname(process.execPath)].join(delimiter) };
    // Started from inside a Claude Code session, the child would refuse to run.
    delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT;
    // Always the user's Claude plan, never a paid key.
    delete env.ANTHROPIC_API_KEY; delete env.ANTHROPIC_AUTH_TOKEN;
    // cwd = temp folder and no settings, tools or MCP servers: a plain text call, nothing from the user's projects.
    const p = spawn(bin, args, { cwd: tmpdir(), env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "", err = "";
    const t = setTimeout(() => { p.kill("SIGKILL"); rej(new Error("claude took too long")); }, timeoutMs);
    p.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    p.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
    p.on("error", (e) => { clearTimeout(t); rej(e); });
    p.on("close", (code) => { clearTimeout(t); res({ code, out, err }); });
    p.stdin.on("error", () => {}); // it quit before reading (login error): the exit code tells why
    p.stdin.end(input);
  });
}

/** Installed and logged in? Asks the program itself; no AI call. */
export async function claudeState(): Promise<ClaudeState> {
  if (!findClaude()) return "missing";
  try {
    const { out } = await run(["auth", "status"], "", 20_000);
    return (JSON.parse(out) as { loggedIn?: boolean }).loggedIn === false ? "login" : "ok";
  } catch { return "ok"; } // an older version without this command: the first real call will tell
}

export const isLoginError = (msg: string) => /\/login|not logged in|log ?in again|invalid api key|authenticat|oauth|\b401\b/i.test(msg);
export const isLimitError = (msg: string) => /\blimit\b.*(reach|reset)|(hit|reached).*\blimit\b|\b429\b/i.test(msg);

export function cliClient(o: { onRun?: (r: { session: string; model: string; usd?: number }) => void } = {}): BrainClient {
  return {
    messages: {
      async create(p: Params, opts?: { timeout?: number }) {
        const system = typeof p.system === "string" ? p.system : (p.system ?? []).map((s) => s.text).join("\n\n");
        // One user turn: earlier turns (the repair round) are folded into it as text, images stay images.
        const content = p.messages.flatMap((m, i): unknown[] => {
          const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content as Block[]);
          const text = blocks.map((b) => b.text ?? "").join("");
          return i === 0 ? blocks : [{ type: "text", text: m.role === "assistant" ? `Your previous answer:\n${text}` : text }];
        }).map((b) => { const { cache_control: _c, ...rest } = b as Record<string, unknown>; return rest; });
        const schema = p.output_config?.format?.schema, effort = p.output_config?.effort;
        if (!findClaude()) throw new Error("claude is not installed");
        // Its own session id, so the run's log stays on disk and can be measured even if the run is killed.
        const session = randomUUID(), model = p.model ?? WRITER_MODEL;
        let usd: number | undefined;
        try {
          const { code, out, err } = await run(
            ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--session-id", session, "--setting-sources", "", "--strict-mcp-config", "--disable-slash-commands",
              "--tools", "", "--model", model, ...(effort ? ["--effort", effort] : []),
              "--system-prompt", system, ...(schema ? ["--json-schema", JSON.stringify(schema)] : [])],
            JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n", Math.min(opts?.timeout ?? 240_000, 240_000));
          const r = out.split("\n").map((l) => { try { return JSON.parse(l) as Record<string, unknown>; } catch { return null; } }).filter((j) => j?.type === "result").at(-1);
          if (typeof r?.total_cost_usd === "number") usd = r.total_cost_usd;
          if (!r || r.is_error) throw new Error(`claude: ${String(r?.result ?? ((err || out).slice(-300) || `exit ${code}`)).slice(0, 300)}`);
          const text = r.structured_output ? JSON.stringify(r.structured_output) : String(r.result ?? "");
          const u = (r.usage ?? {}) as Record<string, number | undefined> & { cache_creation?: Record<string, number> };
          return {
            content: [{ type: "text", text }], stop_reason: "end_turn",
            usage: {
              input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0,
              cache_read_input_tokens: u.cache_read_input_tokens ?? 0, cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0, cache_creation: u.cache_creation,
            },
          };
        } finally {
          o.onRun?.({ session, model, usd });
        }
      },
    },
  };
}
