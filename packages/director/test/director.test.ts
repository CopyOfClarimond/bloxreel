import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { MOMENT_SIGNALS } from "../../shared/src/formats";
import names from "../../shared/src/deny-names.json";
import { DENY_PARTS, DENY_WORDS } from "../../shared/src/highlights";
import { FORBIDDEN_TOKENS, scanForbidden } from "../src/forbidden";

const tpl = readFileSync(new URL("../src/director.luau", import.meta.url), "utf8");
const nextTpl = readFileSync(new URL("../src/next.luau", import.meta.url), "utf8");
const triggerTpl = readFileSync(new URL("../src/trigger.luau", import.meta.url), "utf8");

describe("forbidden scan", () => {
  it("passes on all templates", () => {
    expect(scanForbidden(tpl)).toEqual([]);
    expect(scanForbidden(nextTpl)).toEqual([]);
    expect(scanForbidden(triggerTpl)).toEqual([]);
  });
  it.each(FORBIDDEN_TOKENS)("catches %s", (tok) => {
    expect(scanForbidden(`${tpl}\n-- ${tok}`)).toContain(tok);
  });
});

it("the Director only reports signals the server knows", () => {
  const kinds = [...tpl.matchAll(/emitEvent\("(\w+)"/g)].map((m) => m[1]);
  expect(kinds.length).toBeGreaterThan(3);
  for (const k of kinds) expect(MOMENT_SIGNALS).toContain(k);
});

// No Luau runtime here: the lists and the string.gsub patterns are read from trigger.luau and run as JavaScript.
describe("the deny list in trigger.luau", () => {
  const list = (name: string) => [...new RegExp(`local ${name} = \\{([^}]*)\\}`).exec(triggerTpl)![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  const body = /local function denied\(s\)([\s\S]*?)\nend/.exec(triggerTpl)![1]!;
  const gsubs = [...body.matchAll(/string\.gsub\(\w+, "([^"]+)", "([^"]+)"\)/g)].map((m) => ({
    re: new RegExp(m[1]!.replace(/\[\^%a\]/g, "[^A-Za-z]").replace(/%l/g, "[a-z]").replace(/%u/g, "[A-Z]"), "g"), to: m[2]!.replace(/%(\d)/g, "$$$1"),
  }));
  const denied = (s: string) => {
    const words = ` ${gsubs.reduce((x, g) => x.replace(g.re, g.to), s).toLowerCase()} `;
    return list("DENY_PARTS").some((w) => s.toLowerCase().includes(w)) || list("DENY_WORDS").some((w) => words.includes(` ${w} `));
  };
  it("has the same words as TypeScript", () => {
    expect(list("DENY_PARTS")).toEqual(DENY_PARTS);
    expect(list("DENY_WORDS")).toEqual(DENY_WORDS);
    expect(gsubs).toHaveLength(3);
    for (const g of gsubs) expect(g.re.source).not.toContain("%");
  });
  it.each(names.allowed)("allows %s", (n) => expect(denied(n)).toBe(false));
  it.each(names.refused)("refuses %s", (n) => expect(denied(n)).toBe(true));
});

it("stays under Luau's limit of 200 top-level locals", () => {
  const names = [...tpl.matchAll(/^local (function \w+|[\w, ]+)/gm)].reduce((n, m) => n + (m[1]!.startsWith("function") ? 1 : m[1]!.split(",").length), 0);
  expect(names).toBeLessThan(192);
});

it("leaves the game's own camera alone: cut returns before any shot line", () => {
  const body = /\n\tcut = function\(name, dur, target, hud\)\r?\n([\s\S]*?)\r?\n\tend\r?\n/.exec(tpl)![1]!;
  expect(body).toMatch(/^\t\tif gameCam then\r?\n\t\t\treturn\b/);
  expect(body.indexOf("return")).toBeLessThan(body.indexOf("shotLine("));
});

it("mutes the game's music by sound, never by SoundGroup", () => {
  const block = /-- The game's own music is off[\s\S]*?\r?\nend\r?\n/.exec(tpl)![0];
  expect(block).toContain("d.Volume = 0");
  expect(block).toContain('GetPropertyChangedSignal("Volume")');
  expect(block).not.toMatch(/SoundGroup\.Volume|:Stop\(|:Destroy\(/);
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

it("an always-own camera is no game view, and no menu for ever", () => {
  expect(tpl).toContain("_G.BLOXREEL_NORMALCAM = nil");
  expect(tpl).toMatch(/normalCamS >= 5 then\s+_G\.BLOXREEL_NORMALCAM = true/);
  expect(triggerTpl).toMatch(/return _G\.BLOXREEL_NORMALCAM and cam and [^\n]*"ok game view"/);
  expect(triggerTpl).toContain("_G.BLOXREEL_NORMALCAM and w.camera or 0");
  expect(tpl).toMatch(/now\(\) - \(_G\.BLOXREEL_CHARAT or math\.huge\) > 45 then\s+return false/);
  for (const w of ['"join"', '" new game "', '" slot 1 "']) expect(tpl).toContain(w);
  expect(tpl).toContain("notReadySince = not held() and notReadySince or os.clock()");
});

it("a button is also found, and refused, by its label child", () => {
  const block = /elseif kind == "button" then[\s\S]*?error: no button/.exec(triggerTpl)![0];
  expect(block).toContain('l:IsA("TextLabel")');
  expect(block).toContain("denied(l.Text)");
  expect(block).toContain("hit and not bad");
});
