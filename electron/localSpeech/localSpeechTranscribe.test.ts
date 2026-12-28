import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

// 引擎是假的，切块、量静音、切音频都是真的（ffmpeg）。假引擎从真声音里找响的地方：每响一处当有人说了一个「话」字。
// 坏法照真机上量到的样子：一碰到某种长度的块整个进程就没了，之后谁再找它都连不上；同一段声音重来一次还是一样。
const engine = vi.hoisted(() => ({
  crashesOn: (_seconds: number): boolean => false,
  /** 这几处响是音乐，不是人在说话。 */
  music: false,
  /** 只听到不足两秒时，它认成什么、有几成把握。 */
  short: { language: "chinese", confidence: 1 },
  started: 0, stopped: 0, heard: [] as number[], as: [] as string[],
}));
vi.mock("electron", () => ({ app: { getPath: () => process.env.TMPDIR || "/tmp", isPackaged: false } }));
// 引擎是假的，机器也定成有引擎的那一种：CI 是 Linux，那里本来就没有本机引擎。
vi.mock("../shared/localSpeech/localSpeechAssets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/localSpeech/localSpeechAssets")>();
  return { ...actual, localSpeechEngineForPlatform: () => actual.localSpeechEngineForPlatform("darwin", "arm64") };
});
const FILES = vi.hoisted(() => ({ executablePath: "engine", modelPath: "model", voiceModelPath: "voice", alignmentPreset: "" }));
vi.mock("./localSpeechInstall", () => ({ ensureLocalSpeechReady: async () => FILES }));
vi.mock("./localSpeechServer", () => {
  /** 响的地方（秒）；隔着半秒以内的算一处。 */
  const loud = (pcm: Buffer) => {
    const spans: { start: number; end: number }[] = [];
    for (let at = 0; at + 1600 <= pcm.byteLength; at += 1600) {
      if (![...new Int16Array(new Uint8Array(pcm.subarray(at, at + 1600)).buffer)].some((sample) => Math.abs(sample) > 5)) continue;
      const last = spans.at(-1);
      if (last && at / 32000 - last.end < 0.5) last.end = (at + 1600) / 32000;
      else spans.push({ start: at / 32000, end: (at + 1600) / 32000 });
    }
    return spans;
  };
  return {
    LocalSpeechServer: {
      start: async () => {
        engine.started += 1;
        let dead = false;
        const answer = async <T,>(pcm: Buffer, reply: () => T) => {
          await new Promise((resolve) => setTimeout(resolve, 1));
          if (dead) throw new Error("socket hang up");
          return reply();
        };
        return {
          stop: () => { engine.stopped += 1; },
          voices: (pcm: Buffer) => answer(pcm, () => (engine.music ? [] : loud(pcm))),
          language: (pcm: Buffer) => answer(pcm, () => (pcm.byteLength < 64000 ? engine.short : { language: "chinese", confidence: 1 })),
          listen: (pcm: Buffer, language: string) => answer(pcm, () => {
            const seconds = pcm.byteLength / 32000;
            if (engine.crashesOn(seconds)) { dead = true; throw new Error("socket hang up"); }
            engine.heard.push(seconds);
            engine.as.push(language);
            return loud(pcm).map(({ start }) => (
              { tokens: [{ text: "话", alignedAt: start + 0.4 }, { text: "。", alignedAt: start + 0.4 }] }));
          }),
        };
      },
    },
  };
});

import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { LOCAL_SPEECH_TIERS } from "../shared/localSpeech/localSpeechAssets";
import { withEngine } from "./localSpeechEngine";
import { transcribeLocally } from "./localSpeechTranscribe";

let dir = "";
/** 响 3 秒、静 1 秒、响 3 秒；`db` 是整条录得多轻。 */
function clip(name: string, db: number): string {
  const file = path.join(dir, `${name}.wav`);
  execFileSync(resolveFfmpegPath()!, ["-y", "-f", "lavfi", "-i", "sine=f=300:r=16000:d=7", "-af", `volume=0:enable='between(t,3,4)',volume=${db}dB`, "-c:a", "pcm_s16le", file], { stdio: "ignore" });
  return file;
}
const listen = (audioFilePath: string, signal?: AbortSignal) => transcribeLocally({ audioFilePath, tier: LOCAL_SPEECH_TIERS[0], signal });
/** 开头静 `wait` 秒，然后响一秒。 */
function shot(name: string, wait: number): string {
  const file = path.join(dir, `${name}.wav`);
  execFileSync(resolveFfmpegPath()!, ["-y", "-f", "lavfi", "-i", `sine=f=300:r=16000:d=${wait + 1}`, "-af", `volume=0:enable='lt(t,${wait})'`, "-c:a", "pcm_s16le", file], { stdio: "ignore" });
  return file;
}

beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-listen-test-")); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => Object.assign(engine, { crashesOn: () => false, music: false, short: { language: "chinese", confidence: 1 }, started: 0, stopped: 0, heard: [], as: [] }));

it("引擎听到一半崩了：重起它、从中间没声音的地方分开听，两半都在、时间不错位", async () => {
  engine.crashesOn = (seconds) => seconds > 5;
  const result = await listen(clip("crash", 0));
  expect(result.segments.map((s) => s.text)).toEqual(["话。", "话。"]);
  expect(result.segments[1].start).toBeGreaterThan(3.9);
  expect(result.segments[0].end).toBeLessThan(3.1);
  expect(engine.started).toBeGreaterThan(1);
  await vi.waitFor(() => expect(engine.stopped).toBe(engine.started));
});

it("怎么分都听不成：说清是第几块，不交空稿，引擎也收干净", async () => {
  engine.crashesOn = () => true;
  await expect(listen(clip("broken", 0))).rejects.toMatchObject({ reason: "chunk-failed", message: expect.stringContaining("1/1") });
  await vi.waitFor(() => expect(engine.stopped).toBe(engine.started));
});

it("录得很轻的素材照样听；从头到尾没声音的才不起引擎", async () => {
  expect((await listen(clip("quiet", -45))).text).toContain("话");
  engine.started = 0;
  await expect(listen(clip("silent", -200))).rejects.toMatchObject({ reason: "empty-result" });
  expect(engine.started).toBe(0);
});

it("只有音乐、没人说话：不送去听写，说没听到人说话", async () => {
  engine.music = true;
  await expect(listen(clip("music", 0))).rejects.toMatchObject({ reason: "empty-result" });
  expect(engine.heard).toEqual([]);
});

it("几个短镜头一起听：引擎只开一次，字和时间各归各的，听完就关", async () => {
  const waits = [0, 0.5, 1, 2];
  const results = await withEngine(FILES, undefined, () => Promise.all(waits.map((wait) => listen(shot(`shot-${wait}`, wait)))));
  expect(results.map((result) => result.text)).toEqual(waits.map(() => "话。"));
  for (const [index, wait] of waits.entries()) expect(results[index].segments[0].start).toBeCloseTo(wait, 1);
  expect(engine.heard).toHaveLength(waits.length);
  await vi.waitFor(() => expect([engine.started, engine.stopped]).toEqual([1, 1]));
});

it("一起听的里头停掉一段：它当场就停，别的照样听完", async () => {
  const stop = new AbortController();
  const stopped = listen(shot("stopped", 0), stop.signal);
  const others = [0.5, 1].map((wait) => listen(shot(`others-${wait}`, wait)));
  stop.abort();
  await expect(stopped).rejects.toMatchObject({ reason: "cancelled" });
  expect((await Promise.all(others)).map((r) => r.text)).toEqual(["话。", "话。"]);
  await vi.waitFor(() => expect(engine.stopped).toBe(engine.started));
});

it("开头单说一声「对」、认不准是什么语言：跟着这份素材里后面那一大段听；认得准的不跟；只有这一声的照它自己认的听", async () => {
  /** 响一秒，静十秒，再响三秒。 */
  const file = path.join(dir, "yes.wav");
  execFileSync(resolveFfmpegPath()!, ["-y", "-f", "lavfi", "-i", "sine=f=300:r=16000:d=14", "-af", "volume=0:enable='between(t,1,11)'", "-c:a", "pcm_s16le", file], { stdio: "ignore" });
  engine.short = { language: "english", confidence: 0.5 };
  const result = await listen(file);
  expect(engine.as).toEqual(["chinese", "chinese"]);
  expect(result.language).toBe("chinese");
  // 后听的那一声仍排在前面。
  expect(result.segments.map((s) => Math.round(s.start))).toEqual([0, 11]);
  engine.as = [];
  engine.short = { language: "english", confidence: 1 };
  await listen(file);
  expect(engine.as).toEqual(["english", "chinese"]);
  engine.as = [];
  engine.short = { language: "english", confidence: 0.5 };
  await listen(shot("only", 0));
  expect(engine.as).toEqual(["english"]);
});
