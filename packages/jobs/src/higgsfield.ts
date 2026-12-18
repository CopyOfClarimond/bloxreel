// Small client for the Higgsfield API. Sources and prices: docs/HIGGSFIELD.md
import { lookup } from "node:dns/promises";
import { writeFile } from "node:fs/promises";
import { BlockList } from "node:net";

const BASE = "https://api.higgsfield.ai";
const MODEL = "kling-video/v3.0/std/image-to-video";
const CLIP_S = 3; // the shortest this model makes
const LIST_USD = 0.0714 * CLIP_S; // sound off, checked 2026-12-16; used only when the estimate call fails
const MAX_CLIP_BYTES = 100 * 1024 * 1024;

const PRIVATE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const) PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10]] as const) PRIVATE.addSubnet(net, bits, "ipv6");
/** True when a name points into our own network ("localhost.", 127.0.0.1.nip.io). Mapped IPv4 (::ffff:10.0.0.1) counts too. */
export const isPrivateHost = async (host: string) => (await lookup(host, { all: true })).some((a) => PRIVATE.check(a.address, a.family === 6 ? "ipv6" : "ipv4"));

export type ClipInput = { prompt: string; imageUrl: string };
export type ClipStatus = { status: "working" | "failed" | "nsfw" } | { status: "completed"; url: string };
export interface Higgsfield {
  model: string;
  clipS: number;
  estimateUsd(i: ClipInput): Promise<number>;
  /** Safe to repeat with the same key and input: never a second clip or charge. */
  submit(i: ClipInput, idempotencyKey: string): Promise<string>;
  status(requestId: string): Promise<ClipStatus>;
  /** True = it never started, so it costs nothing. */
  cancel(requestId: string): Promise<boolean>;
  download(url: string, dest: string): Promise<void>;
}

export class HiggsfieldError extends Error {
  constructor(message: string, readonly retry: boolean) { super(message); }
}

export function createHiggsfield(key: string, secret: string, baseUrl = BASE): Higgsfield {
  const input = (i: ClipInput) => ({ prompt: i.prompt, image_url: i.imageUrl, duration: CLIP_S, sound: "off" });
  const call = async (method: "GET" | "POST", path: string, body?: object, headers: Record<string, string> = {}) => {
    let res: Response;
    try {
      res = await fetch(`${baseUrl}/${path}`, {
        method, redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Key ${key}:${secret}`, ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
        body: body && JSON.stringify(body),
      });
    } catch (e) {
      throw new HiggsfieldError(`Higgsfield unreachable: ${e instanceof Error ? e.message : String(e)}`, true);
    }
    const text = await res.text();
    if (!res.ok) throw new HiggsfieldError(`Higgsfield ${res.status}: ${text.slice(0, 200)}`, res.status >= 500 || res.status === 429);
    return (text ? JSON.parse(text) : {}) as Record<string, unknown>;
  };
  const reqPath = (id: string, what: string) => `requests/${encodeURIComponent(id)}/${what}`;

  return {
    model: MODEL,
    clipS: CLIP_S,
    async estimateUsd(i) {
      const usd = Number((await call("POST", `estimate/${MODEL}`, input(i)).catch(() => ({ usd: NaN }))).usd);
      return Number.isFinite(usd) && usd > 0 ? usd : LIST_USD;
    },
    async submit(i, idempotencyKey) {
      const id = (await call("POST", MODEL, input(i), { "Idempotency-Key": idempotencyKey })).request_id;
      if (typeof id !== "string" || !id) throw new HiggsfieldError("Higgsfield sent no request id", false);
      return id;
    },
    async status(id) {
      const r = await call("GET", reqPath(id, "status"));
      if (r.status === "completed") {
        const url = (r.video as { url?: unknown } | undefined)?.url;
        return typeof url === "string" ? { status: "completed", url } : { status: "failed" };
      }
      return { status: r.status === "nsfw" ? "nsfw" : r.status === "failed" || r.status === "canceled" ? "failed" : "working" };
    },
    cancel: (id) => call("POST", reqPath(id, "cancel")).then(() => true, () => false),
    async download(url, dest) {
      const u = new URL(url);
      // The address comes from Higgsfield's own signed-in answer; still never follow it into a private network.
      const open = u.protocol === "https:" && u.hostname.includes(".") && !/^[\d.]+$|:|\.(local|internal|localhost)$/.test(u.hostname);
      if (!open && u.origin !== new URL(baseUrl).origin) throw new HiggsfieldError("unexpected clip address", false);
      if (u.origin !== new URL(baseUrl).origin && (await isPrivateHost(u.hostname))) throw new HiggsfieldError("unexpected clip address", false);
      const res = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(60_000) });
      if (!res.ok || !res.body) throw new HiggsfieldError(`clip download ${res.status}`, res.status >= 500);
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
        if ((size += c.length) > MAX_CLIP_BYTES) throw new HiggsfieldError("clip too large", false);
        chunks.push(c);
      }
      await writeFile(dest, Buffer.concat(chunks));
    },
  };
}

/** null without keys: every video is then finished without an intro. */
export function higgsfieldFromEnv(env: NodeJS.ProcessEnv = process.env): Higgsfield | null {
  return env.HIGGSFIELD_KEY && env.HIGGSFIELD_SECRET ? createHiggsfield(env.HIGGSFIELD_KEY, env.HIGGSFIELD_SECRET) : null;
}
