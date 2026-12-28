import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { check, film, keyChunks } from "./film.mjs";

const tmp = mkdtempSync(join(tmpdir(), "bloxreel-film-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
writeFileSync(join(tmp, "cap.mp4"), "video");

const takes = {
  placeId: 7, outDir: join(tmp, "out"), setup: [{ server: "setup()" }],
  takes: [
    { id: "T1", steps: [{ client: "boom()" }] },
    { id: "T2", steps: [{ keys: [{ key: "E", every: 0.6 }], secs: 1 }] },
  ],
};

function fake(mode = "edit") {
  const calls = [];
  const text = (t) => ({ content: [{ type: "text", text: t }] });
  const line = (t, kind) => JSON.stringify({ t, kind, strength: 1, text: kind });
  const call = async (tool, args) => {
    calls.push([tool, args]);
    if (tool === "list_roblox_studios") return text(JSON.stringify({ studios: [{ id: "s", placeId: 7, mode }] }));
    if (tool === "get_studio_state") return text("Edit, Client, Server");
    if (tool === "video_capture") return text(args.is_start ? "" : JSON.stringify({ artifacts: { video: join(tmp, "cap.mp4") } }));
    if (tool === "execute_luau") {
      if (args.code.endsWith("boom()") && call.fail) throw new Error("boom");
      if (args.code === "return workspace:GetServerTimeNow()") return text("1000.5");
      if (args.code.includes("task.wait(0.5)")) return text(`${line(1003.04, "fail")}\n${line(1000, "action")}\n`);
    }
    return text("ok");
  };
  return { call, calls };
}
const run = (f, extra) => film({ takes, call: f.call, log: () => {}, ...extra });
const short = ([tool, a]) => (tool === "execute_luau" ? `${a.datamodel_type}` : tool === "video_capture" || tool === "start_stop_play" ? `${tool} ${a.is_start}` : tool);

it("calls Studio in order and writes video and events with times from the start of the capture", async () => {
  const f = fake();
  expect(await run(f, { only: ["T1"] })).toEqual({ failed: [] });
  expect(f.calls.map(short)).toEqual([
    "list_roblox_studios", "start_stop_play true", "get_studio_state", "Client", "Server",
    "Client", "Server", "video_capture true", "Client", "Client", "video_capture false", "Client", "start_stop_play false",
  ]);
  expect(f.calls[4][1].code.split("\n")).toHaveLength(1);
  expect(existsSync(join(tmp, "out", "T1.mp4"))).toBe(true);
  expect(JSON.parse(readFileSync(join(tmp, "out", "T1.events.json"), "utf8")).events.map((e) => [e.atS, e.kind])).toEqual([[0, "action"], [2.5, "fail"]]);
});

it("goes on after a failing take and still stops capture and Play", async () => {
  const f = fake();
  f.call.fail = true;
  expect(await run(f)).toEqual({ failed: ["T1"] });
  expect(f.calls.map(short).filter((c) => c.startsWith("video_capture"))).toEqual(["video_capture true", "video_capture false", "video_capture true", "video_capture false"]);
  expect(f.calls.map(short).at(-1)).toBe("start_stop_play false");
  const kept = fake();
  await run(kept, { keepPlaying: true });
  expect(kept.calls.map(short)).not.toContain("start_stop_play false");
});

it("touches nothing when Studio is already playing", async () => {
  const f = fake("play");
  await expect(run(f)).rejects.toThrow("Stop the play test");
  expect(f.calls.map(short)).toEqual(["list_roblox_studios"]);
});

it("refuses the Edit datamodel and unlisted tools", () => {
  expect(() => check("execute_luau", { datamodel_type: "Edit" })).toThrow();
  expect(() => check("user_keyboard_input", { datamodel_type: "Server" })).toThrow();
  expect(() => check("multi_edit", {})).toThrow();
  expect(() => check("execute_luau", { datamodel_type: "Server" })).not.toThrow();
});

it("merges key presses by time in chunks of at most 9 s", () => {
  const chunks = keyChunks([{ key: "E", every: 4 }, { key: "F", every: 6 }], 10);
  expect(chunks.map((c) => c.map((a) => a.key_code ?? a.wait_time_ms))).toEqual([["E", "F", 4000, "E", 2000, "F", 2000, "E", 1000], [1000]]);
});
