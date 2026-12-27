import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

// 引擎是假的，切块、量静音、切音频都是真的（ffmpeg）。假引擎照真机上量到的样子坏：
// 一碰到某种长度的块整个进程就没了，之后谁再找它都连不上；同一段声音重来一次还是一样。
const engine = vi.hoisted(() => ({ crashesOn: (_seconds: number): boolean => false, started: 0, stopped: 0, heard: [] as number[] }));
vi.mock("electron", () => ({ app: { getPath: () => process.env.TMPDIR || "/tmp", isPackaged: false } }));
// 引擎是假的，机器也定成有引擎的那一种：CI 是 Linux，那里本来就没有本机引擎。
vi.mock("../shared/localSpeech/localSpeechAssets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/localSpeech/localSpeechAssets")>();
  return { ...actual, localSpeechEngineForPlatform: () => actual.localSpeechEngineForPlatform("darwin", "arm64") };
});
vi.mock("./localSpeechInstall", () => ({ ensureLocalSpeechReady: async () => ({ executablePath: "engine", modelPath: "model" }) }));
vi.mock("./localSpeechServer", () => ({
  LocalSpeechServer: {
    start: async () => {
      engine.started += 1;
      let dead = false;
      return {
        stop: () => { engine.stopped += 1; },
        transcribeWav: async (wav: string) => {
          const seconds = (fs.statSync(wav).size - 44) / 32000;
          if (engine.crashesOn(seconds)) dead = true;
          if (dead) throw new Error("socket hang up");
          engine.heard.push(seconds);
          return {
            segments: [{ start: 0.2, end: 1, tokens: [{ text: "话", alignedAt: 0.6 }, { text: "。", alignedAt: 0.6 }] }],
            detectedLanguage: "zh", detectedLanguageProbability: 0.9,
          };
        },
      };
    },
  },
}));

import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { LOCAL_SPEECH_TIERS } from "../shared/localSpeech/localSpeechAssets";
import { transcribeLocally } from "./localSpeechTranscribe";

let dir = "";
/** 响 3 秒、静 1 秒、响 3 秒；`db` 是整条录得多轻。 */
function clip(name: string, db: number): string {
  const file = path.join(dir, `${name}.wav`);
  execFileSync(resolveFfmpegPath()!, ["-y", "-f", "lavfi", "-i", "sine=f=300:r=16000:d=7", "-af", `volume=0:enable='between(t,3,4)',volume=${db}dB`, "-c:a", "pcm_s16le", file], { stdio: "ignore" });
  return file;
}
const listen = (audioFilePath: string) => transcribeLocally({ audioFilePath, tier: LOCAL_SPEECH_TIERS[0] });

beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-listen-test-")); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => Object.assign(engine, { crashesOn: () => false, started: 0, stopped: 0, heard: [] }));

it("引擎听到一半崩了：重起它、从中间没声音的地方分开听，两半都在、时间不错位", async () => {
  engine.crashesOn = (seconds) => seconds > 5;
  const result = await listen(clip("crash", 0));
  expect(result.segments.map((s) => s.text)).toEqual(["话。", "话。"]);
  expect(result.segments[1].start).toBeGreaterThan(3.9);
  expect(result.segments[0].end).toBeLessThan(3.1);
  expect(engine.started).toBe(2);
  expect(engine.stopped).toBe(engine.started);
});

it("怎么分都听不成：说清是第几块，不交空稿，引擎也收干净", async () => {
  engine.crashesOn = () => true;
  await expect(listen(clip("broken", 0))).rejects.toMatchObject({ reason: "chunk-failed", message: expect.stringContaining("1/1") });
  expect(engine.stopped).toBe(engine.started);
});

it("录得很轻的素材照样听；从头到尾没声音的才不起引擎", async () => {
  expect((await listen(clip("quiet", -45))).text).toContain("话");
  engine.started = 0;
  await expect(listen(clip("silent", -200))).rejects.toMatchObject({ reason: "empty-result" });
  expect(engine.started).toBe(0);
});
