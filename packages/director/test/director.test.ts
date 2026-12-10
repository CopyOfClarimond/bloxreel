import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { MOMENT_SIGNALS } from "../../shared/src/formats";
import {
  buildDirectorScript, buildNextScript, DIRECTOR_TEMPLATE_SHA256, isAllowedLuau, parseDirectorLine,
} from "../src/index";
import { FORBIDDEN_TOKENS, scanForbidden } from "../src/forbidden";

const tpl = readFileSync(new URL("../src/director.luau", import.meta.url), "utf8");
const nextTpl = readFileSync(new URL("../src/next.luau", import.meta.url), "utf8");

describe("forbidden scan", () => {
  it("passes on both templates", () => {
    expect(scanForbidden(tpl)).toEqual([]);
    expect(scanForbidden(nextTpl)).toEqual([]);
  });
  it.each(FORBIDDEN_TOKENS)("catches %s", (tok) => {
    expect(scanForbidden(`${tpl}\n-- ${tok}`)).toContain(tok);
  });
});

describe("config injection", () => {
  it("cannot break out", () => {
    const evil = "]] end os.exit() -- \n\"]=====] x";
    expect(() => buildDirectorScript({ goal: evil })).toThrow();
    const ok = buildDirectorScript({ goal: "a]]--b=c\"d\\e", rarityWords: ["x]=====]y"] });
    const injected = ok.source.split("\n").find((l) => l.startsWith("CONFIG = "))!;
    expect(injected).not.toMatch(/[\]\[(;]/);
    expect(ok.source.split("\n").length).toBe(tpl.split("\n").length);
    expect(isAllowedLuau(ok.source)).toBe(true);
  });
  it("rejects bad config", () => {
    expect(() => buildDirectorScript({ maxSeconds: 999 })).toThrow();
    expect(() => buildDirectorScript({ allowed: ["os" as never] })).toThrow();
    expect(() => buildNextScript({ seq: 1, kind: "goTo", x: Number.NaN })).toThrow();
  });
  it("hash is stable", () => {
    const a = buildDirectorScript({ seed: 5 });
    expect(buildDirectorScript({ seed: 5 }).sha256).toBe(a.sha256);
    expect(a.sha256).not.toBe(buildDirectorScript({ seed: 6 }).sha256);
    expect(DIRECTOR_TEMPLATE_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("isAllowedLuau", () => {
  const d = buildDirectorScript({}).source;
  const n = buildNextScript({ seq: 2, kind: "goTo", target: 3 }).source;
  it("accepts built scripts", () => {
    expect(isAllowedLuau(d)).toBe(true);
    expect(isAllowedLuau(n)).toBe(true);
    expect(isAllowedLuau(buildNextScript({ seq: 3, kind: "stop" }).source)).toBe(true);
  });
  it("rejects tampering", () => {
    expect(isAllowedLuau(`${d}\nprint(1)`)).toBe(false);
    expect(isAllowedLuau(d.replace("CONFIG = {", "CONFIG = (os.exit()) or {"))).toBe(false);
    expect(isAllowedLuau(n.replace("ACTION = {", "ACTION = {kind=\"x\"};print(1) --{"))).toBe(false);
    expect(isAllowedLuau("print('hi')")).toBe(false);
    expect(isAllowedLuau(tpl)).toBe(false);
  });
});

describe("parseDirectorLine", () => {
  const P = "[BLOXREEL]";
  it.each(MOMENT_SIGNALS)("accepts kind %s", (kind) => {
    const l = `${P}{"type":"event","t":12.30,"kind":"${kind}","strength":0.55,"detail":"coins: 1.2K -> 450K"}`;
    expect(parseDirectorLine(l)).toMatchObject({ type: "event", kind });
  });
  it("accepts state and done in the encoder's exact format", () => {
    const s = `${P}{"type":"state","t":2.01,"pos":[10,3,-40],"poi":[{"id":4,"kind":"egg","dist":12,"name":"EggStand"}],"actions":["goTo:Shop","look"]}`;
    expect(parseDirectorLine(s)?.type).toBe("state");
    expect(parseDirectorLine(`${P}{"type":"state","t":2.00,"pos":[0,0,0],"poi":[],"actions":[]}`)?.type).toBe("state");
    expect(parseDirectorLine(`${P}{"type":"done","t":60.00,"reason":"time"}`)?.type).toBe("done");
  });
  it("keeps detail as plain text", () => {
    const r = parseDirectorLine(`${P}{"type":"event","t":1.00,"kind":"rarity_popup","strength":1.00,"detail":"<script>\\"x\\"\\u0001"}`);
    expect(r && r.type === "event" && typeof r.detail).toBe("string");
  });
  it("rejects bad lines", () => {
    const ok = `{"type":"event","t":1.00,"kind":"number_jump","strength":0.5,"detail":"x"}`;
    expect(parseDirectorLine(ok)).toBeNull();
    expect(parseDirectorLine(`${P}{"type":"event","t":1,"kind":"hack","strength":0.5,"detail":"x"}`)).toBeNull();
    expect(parseDirectorLine(`${P}{"type":"event","t":1,"kind":"number_jump","strength":2,"detail":"x"}`)).toBeNull();
    expect(parseDirectorLine(`${P}{"type":"event","t":1,"kind":"number_jump","strength":0.5,"detail":"x","extra":1}`)).toBeNull();
    expect(parseDirectorLine(`${P}{"type":"event","t":1,"kind":"number_jump","strength":0.5,"detail":"${"a".repeat(81)}"}`)).toBeNull();
    expect(parseDirectorLine(`${P}{"type":"event","t":1,"kind":"number_jump","strength":0.5,"detail":"${"a".repeat(2100)}"}`)).toBeNull();
    expect(parseDirectorLine(`${P}not json`)).toBeNull();
  });
});

describe("luau analyzer", () => {
  it("runs luau-analyze if present", () => {
    try {
      execFileSync("luau-analyze", [new URL("../src/director.luau", import.meta.url).pathname.replace(/^\/(\w:)/, "$1")], { stdio: "pipe" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return; // not installed
      throw e;
    }
  });
});
