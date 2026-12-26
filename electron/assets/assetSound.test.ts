import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { buildWorld, type World } from "../../tests/world";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { projectDirById } from "../projects/repository";
import { modelFacingToolSpecs } from "../shared/agentCapabilities/modelFacingToolRegistry";
import { localAssetUrl } from "./assetPaths";
import { ASSET_SOUND_TIME_LIMIT_MS, readAssetSound } from "./assetSound";

vi.mock("electron", () => ({ app: { getPath: () => world.userDataDir, getAppPath: () => process.cwd() } }));

let world: World;
let leave = () => {};
let projectId = "";
let folder = "";
const never = new AbortController().signal;

/** 真编码一条素材；`sounding` 是有声的那几段（秒），别处全静。 */
function film(name: string, seconds: number, sounding: readonly (readonly [number, number])[] | "no-track", soundSeconds = seconds): string {
  const file = path.join(folder, "assets", name);
  const on = sounding === "no-track" ? "0" : sounding.map(([from, to]) => `between(t,${from},${to})`).join("+") || "0";
  const result = spawnSync(resolveFfmpegPath(), ["-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `color=black:size=64x64:rate=30:duration=${seconds}`,
    ...(sounding === "no-track" ? [] : ["-f", "lavfi", "-i", `aevalsrc='0.3*sin(880*PI*t)*(${on})':s=48000:d=${soundSeconds}`, "-c:a", "aac"]),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", file]);
  expect(result.status, String(result.stderr)).toBe(0);
  return localAssetUrl(projectId, `assets/${name}`);
}
const spansOf = async (url: string, range?: { startSeconds: number; endSeconds: number }) => {
  const sound = await readAssetSound({ projectId, url, range }, never);
  if ("notMeasured" in sound) throw new Error(sound.notMeasured);
  return sound.spans.map(({ start, end }) => [Number(start.toFixed(1)), Number(end.toFixed(1))]);
};

beforeAll(() => {
  world = buildWorld({ builtinSeeds: false, projects: [{ name: "sound" }] });
  leave = world.activate();
  projectId = String((world.projects[0] as { id: string }).id);
  folder = projectDirById(projectId)!;
  fs.mkdirSync(path.join(folder, "assets"), { recursive: true });
});
afterAll(() => { leave(); world.cleanup(); });

describe("一条素材哪几段有声", () => {
  it("头尾和中间的空当都量得出，说话时的小停顿并在一段里", async () => {
    const url = film("talk.mp4", 5, [[0.5, 1.2], [1.4, 2], [3, 4.2]]);
    expect(await spansOf(url)).toEqual([[0.5, 2], [3, 4.2]]);
    expect(await spansOf(url, { startSeconds: 2.5, endSeconds: 3.5 })).toEqual([[3, 3.5]]);
  });

  it("整条没声、没有音轨都是一段也没有；声音比画面先完的，后面不算有声", async () => {
    expect(await spansOf(film("quiet.mp4", 2, []))).toEqual([]);
    expect(await spansOf(film("no-track.mp4", 2, "no-track"))).toEqual([]);
    expect(await spansOf(film("short-sound.mp4", 4, [[0, 1]], 1))).toEqual([[0, 1]]);
  });

  it("读不了、来不及都说没量成，不说成没声；按了停就照停抛出去", async () => {
    const url = film("limits.mp4", 2, [[0, 2]]);
    fs.writeFileSync(path.join(folder, "assets", "broken.mp4"), "x");
    expect(await readAssetSound({ projectId, url: localAssetUrl(projectId, "assets/broken.mp4") }, never)).toEqual({ notMeasured: "unreadable" });
    expect(await readAssetSound({ projectId, url: "https://cdn.example.com/a.mp4" }, never)).toEqual({ notMeasured: "unreadable" });
    expect(await readAssetSound({ projectId, url }, never, 1)).toEqual({ notMeasured: "too_long" });
    await expect(readAssetSound({ projectId, url }, AbortSignal.abort())).rejects.toBeDefined();
  });

  it("量声音的期限留在助手读素材的期限里面，到点回得出「没量完」", () => {
    for (const spec of modelFacingToolSpecs("internal").filter((item) => item.contractId === "asset.read")) {
      expect(ASSET_SOUND_TIME_LIMIT_MS).toBeLessThan(spec.execution.timeoutMs);
    }
  });
});
