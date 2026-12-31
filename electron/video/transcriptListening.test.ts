/**
 * 「没听过就自己去听」。判据让两种偷懒都过不了：什么都不做（读没听过的素材只回「先去转写」）
 * 和全部拦下（一律说不能听）——第一条要的是同一次读拿到台词。
 */
import fs from "node:fs";
import path from "node:path";
import { projectDirById } from "../projects/repository";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";

const state = vi.hoisted(() => ({
  modelCached: true,
  asr: 0,
  gate: null as null | Promise<void>,
  fail: null as Error | null,
  stopped: 0,
}));

vi.mock("electron", () => ({
  app: { getPath: () => process.env.NOMI_PROJECTS_DIR || "", isPackaged: false },
}));
vi.mock("../localSpeech/localSpeechInstall", () => ({
  isLocalSpeechModelCached: () => state.modelCached,
  pendingLocalSpeechBytes: () => 575_000_000,
}));
// 引擎是假的，机器也定成有引擎的那一种：CI 是 Linux，那里本来就没有本机引擎。
vi.mock("../shared/localSpeech/localSpeechAssets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/localSpeech/localSpeechAssets")>();
  return { ...actual, localSpeechEngineForPlatform: () => actual.localSpeechEngineForPlatform("darwin", "arm64") };
});
vi.mock("./extractAudioTrack", () => ({
  extractAudioTrack: vi.fn(async () => ({ url: "nomi-local://cache/audio.mp3", hasAudio: true, durationSeconds: 3060 })),
}));
vi.mock("../export/mediaProbe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../export/mediaProbe")>()),
  probeMediaMetadata: async () => ({ durationSeconds: 8, hasAudio: true }),
}));
// 只假掉本机引擎那一下；任务执行、付费闸、价目、缓存都是生产的那一套。
vi.mock("../localSpeech/localSpeechTaskBridge", () => ({
  runLocalSpeechTranscription: async ({ progressKey }: { progressKey: string }) => {
    const signal = localSpeechStopSignal(progressKey);
    if (signal?.aborted) { state.stopped += 1; throw new Error("cancelled"); }
    state.asr += 1;
    await Promise.race([state.gate, new Promise((_, reject) => signal?.addEventListener("abort", () => { state.stopped += 1; reject(new Error("cancelled")); }, { once: true }))]);
    if (state.fail) throw state.fail;
    return { text: "先听一遍素材。", language: "zh", segments: [HEARD] };
  },
}));

import { localSpeechStopSignal } from "../localSpeech/localSpeechProgressBus";
import { writeAsset } from "../assets/projectAssetStore";
import { LOCAL_ONLY_ADMISSION } from "../productionRun/runApprovedAdmission";
import { dispatchTranscriptRead, executeTranscriptReadCapability } from "../capabilityCore/transcriptReadTransportAdapters";
import { extractAudioTrack } from "./extractAudioTrack";
import { listenToProjectAsset, resetTranscriptListeningForTests } from "./transcriptListening";
import { hasTranscript, resetTranscriptCacheForTests } from "./understanding";
import { NOTHING_PAUSED } from "../shared/contracts/pausedFeatures";
import { adoptPausedList } from "../update/pausedFeatures";
import { desktopT } from "../desktopStrings";

const HEARD = { start: 1, end: 2.5, text: "先听一遍素材。", words: [{ start: 1, end: 1.6, text: "先听" }, { start: 1.6, end: 2.5, text: "一遍素材。" }] };

let world: World | null = null;
let deactivate: (() => void) | null = null;

function setup(fileName = "talk.mp4", data: Record<string, unknown> = {}): { projectId: string; assetId: string; url: string } {
  world = buildWorld({ catalog: { vendors: [], models: [] }, projects: [{ name: "Listen" }] });
  deactivate = world.activate();
  const projectId = (world.projects[0] as { id: string }).id;
  const asset = writeAsset(projectId, Buffer.from("bytes"), fileName, "video/mp4", { kind: "video", durationSeconds: 8, ...data }) as { id: string; data: { url: string } };
  return { projectId, assetId: asset.id, url: asset.data.url };
}

const read = (projectId: string, extra: { allowDownload?: boolean } = {}) =>
  executeTranscriptReadCapability(projectId, { operation: "read_transcript", ...extra });

beforeEach(async () => {
  resetTranscriptCacheForTests();
  await resetTranscriptListeningForTests();
  Object.assign(state, { modelCached: true, asr: 0, gate: null, fail: null, stopped: 0 });
});
afterEach(async () => {
  await resetTranscriptListeningForTests();
  deactivate?.();
  world?.cleanup();
  deactivate = null;
  world = null;
});

describe("reading an unlistened asset listens to it", () => {
  it("returns the sentences with their seconds from the same call, for both the lane and external agents", async () => {
    const { projectId } = setup();
    const result = await read(projectId);
    expect(extractAudioTrack).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ enforceCloudDurationLimit: false }));
    expect(result).toMatchObject({ status: "complete", segments: [{ start: 1, end: 2.5, text: "先听一遍素材。" }] });
    await expect(dispatchTranscriptRead(projectId, { operation: "read_transcript" })).resolves.toMatchObject({ status: "complete" });
    expect(state.asr).toBe(1);
  });

  it("listens once when two readers arrive together", async () => {
    const { projectId } = setup();
    await Promise.all([read(projectId), read(projectId)]);
    expect(state.asr).toBe(1);
  });

  it("answers 'listening' with the time left instead of holding the call, then hands over the transcript", async () => {
    const { projectId } = setup();
    let release!: () => void;
    state.gate = new Promise<void>((resolve) => { release = resolve; });
    const notes: string[] = [];
    const first = await listenToProjectAsset({ projectId, waitMs: 20, onNote: (note) => notes.push(note) });
    expect(first.state).toBe("listening");
    expect(notes[0]).toMatch(/talk\.mp4.*\d+/);
    release();
    await expect(listenToProjectAsset({ projectId })).resolves.toEqual({ state: "heard", segments: [HEARD] });
    expect(state.asr).toBe(1);
  });

  it("keeps the time left on the line when the file name is long", async () => {
    const { projectId, assetId } = setup("海边采访第三次补录完整版口播终稿.mp4");
    let release!: () => void;
    state.gate = new Promise<void>((resolve) => { release = resolve; });
    const notes: string[] = [];
    await listenToProjectAsset({ projectId, sourceAssetId: assetId, waitMs: 20, onNote: (note) => notes.push(note) });
    expect(notes[0]).toMatch(/海边采访第三次补录完整版…，.*\d+/);
    expect(notes[0]).not.toContain("终稿");
    release();
    await listenToProjectAsset({ projectId, sourceAssetId: assetId });
  });

  it.each([
    ["the lane", read],
    ["external agents", (projectId: string, extra: { allowDownload?: boolean } = {}) => dispatchTranscriptRead(projectId, { operation: "read_transcript", ...extra })],
  ])("does not download the recognition file for %s until the creator agreed, and never claims silence", async (_who, readAs) => {
    const { projectId } = setup();
    state.modelCached = false;
    const asked = await readAs(projectId);
    expect(asked).toMatchObject({ status: "untranscribed" });
    expect((asked as { note?: string }).note).toMatch(/do not claim there is no speech.*575 MB.*Ask the user once.*allowDownload: true/s);
    expect(state.asr).toBe(0);
    await expect(readAs(projectId, { allowDownload: true })).resolves.toMatchObject({ status: "complete" });
    expect(state.asr).toBe(1);
  });

  it("while listening is paused: starts nothing and hands the assistant the creator's sentence; a run already going still lands", async () => {
    const { projectId } = setup();
    const pause = (on: boolean) => adoptPausedList({ ...NOTHING_PAUSED, pausedFeatures: on ? ["listen"] : [] }, Date.now());
    try {
      pause(true);
      const asked = await read(projectId);
      expect(asked).toMatchObject({ status: "untranscribed" });
      expect((asked as { note?: string }).note).toContain(desktopT("feature.paused"));
      expect((asked as { note?: string }).note).toContain("do not claim there is no speech");
      expect(state.asr).toBe(0);

      pause(false);
      let release!: () => void;
      state.gate = new Promise<void>((resolve) => { release = resolve; });
      expect((await listenToProjectAsset({ projectId, waitMs: 20 })).state).toBe("listening");
      pause(true);
      release();
      await expect(listenToProjectAsset({ projectId })).resolves.toEqual({ state: "heard", segments: [HEARD] });
      await expect(read(projectId)).resolves.toMatchObject({ status: "complete" });
    } finally {
      adoptPausedList(NOTHING_PAUSED, Date.now());
    }
  });

  it("says what went wrong and listens again next time", async () => {
    const { projectId } = setup();
    state.fail = new Error("engine-start-failed");
    const failed = await read(projectId);
    expect((failed as { note?: string }).note).toContain("engine-start-failed");
    state.fail = null;
    await expect(read(projectId)).resolves.toMatchObject({ status: "complete" });
    expect(state.asr).toBe(2);
  });

  it("remembers 'nobody speaks' instead of listening again", async () => {
    const { projectId } = setup();
    state.fail = Object.assign(new Error("no text"), { name: "LocalSpeechError", reason: "empty-result" });
    for (let index = 0; index < 2; index += 1) {
      await expect(read(projectId)).resolves.toMatchObject({ status: "complete", totalSegments: 0, note: expect.stringContaining("nobody speaks") });
    }
    expect(state.asr).toBe(1);
  });

  describe("自动字幕问同一扇门", () => {
    it("按时间轴上那一段的地址认素材：本机地址和它原来的网页链接都认；助手听过的不再听，识别文件不在了也照给", async () => {
      const web = "https://cdn.example.com/talk.mp4";
      const { projectId, url } = setup("talk.mp4", { originalUrl: web });
      await read(projectId);
      state.modelCached = false;
      for (const clipUrl of [url, web]) await expect(listenToProjectAsset({ projectId, clipUrl })).resolves.toEqual({ state: "heard", segments: [HEARD] });
      expect(state.asr).toBe(1);
      await expect(listenToProjectAsset({ projectId, clipUrl: "https://cdn.example.com/other.mp4" })).resolves.toMatchObject({ state: "failed" });
    });

    it("按「停」真的停下引擎；再点一次从头听、拿得到稿", async () => {
      const { projectId, url } = setup();
      state.gate = new Promise<void>(() => {});
      const stop = new AbortController();
      const asked = listenToProjectAsset({ projectId, clipUrl: url, signal: stop.signal });
      await vi.waitFor(() => expect(state.asr).toBe(1));
      stop.abort();
      await asked;
      await vi.waitFor(() => expect(state.stopped).toBe(1));
      state.gate = null;
      await expect(listenToProjectAsset({ projectId, clipUrl: url })).resolves.toMatchObject({ state: "heard" });
      expect(state.asr).toBe(2);
    });

    it("引擎还没起就按了「停」：不起", async () => {
      const { projectId, url } = setup();
      await expect(listenToProjectAsset({ projectId, clipUrl: url, signal: AbortSignal.abort() })).rejects.toThrow();
      expect(state.asr).toBe(0);
    });

    it("助手也在等同一份时，剪辑页的「停」不许把它的也停掉", async () => {
      const { projectId, url } = setup();
      let release!: () => void;
      state.gate = new Promise<void>((resolve) => { release = resolve; });
      const stop = new AbortController();
      const asked = listenToProjectAsset({ projectId, clipUrl: url, signal: stop.signal });
      await vi.waitFor(() => expect(state.asr).toBe(1));
      await listenToProjectAsset({ projectId, waitMs: 20 });
      stop.abort();
      await asked;
      release();
      await expect(listenToProjectAsset({ projectId })).resolves.toMatchObject({ state: "heard" });
      expect(state).toMatchObject({ asr: 1, stopped: 0 });
    });
    it("两个窗口共享听写时只取消第一个", async () => {
      const { projectId, url } = setup();
      let release!: () => void;
      state.gate = new Promise<void>((resolve) => { release = resolve; });
      const stop = new AbortController();
      const asked = listenToProjectAsset({ projectId, clipUrl: url, signal: stop.signal });
      await vi.waitFor(() => expect(state.asr).toBe(1));
      const second = listenToProjectAsset({ projectId, clipUrl: url });
      stop.abort();
      await asked;
      release();
      await expect(second).resolves.toMatchObject({ state: "heard" });
      expect(state).toMatchObject({ asr: 1, stopped: 0 });
    });
  });

  it("passes the spend gate without an approval only because the local engine is priced as local", async () => {
    setup();
    const request = { kind: "transcribe" as const, prompt: "", extras: {} };
    await expect(LOCAL_ONLY_ADMISSION.spendGate({ vendorKey: "local-speech", modelKey: "local-speech/whisper-cpp-local", request })).resolves.toBeUndefined();
    await expect(LOCAL_ONLY_ADMISSION.spendGate({ vendorKey: "openai", modelKey: "whisper-1", request })).rejects.toThrow();
  });
});

it("does not join a previous file's listening job after replacement at the same URL", async () => {
  const { projectId, url } = setup();
  let release!: () => void;
  state.gate = new Promise<void>(resolve => { release = resolve; });
  try {
    expect((await listenToProjectAsset({ projectId, waitMs: 10 })).state).toBe("listening");
    await vi.waitFor(() => expect(state.asr).toBe(1));
    fs.writeFileSync(absolutePathFromLocalAssetUrl(url, projectId)!, "replacement bytes");
    state.gate = null;
    expect((await listenToProjectAsset({ projectId, waitMs: 1000 })).state).toBe("heard");
    expect(state.asr).toBe(2);
  } finally {
    release();
  }
});

it("evicts successful jobs even when the only listener timed out", async () => {
  const { projectId, url } = setup();
  let release!: () => void;
  state.gate = new Promise<void>(resolve => { release = resolve; });
  const first = await listenToProjectAsset({ projectId, waitMs: 10 });
  release();
  expect(first.state).toBe("listening");
  await vi.waitFor(() => expect(hasTranscript(projectId, url)).toBe(true));
  // Remove the isolated world's cache so a retained job cannot hide behind a cache hit.
  resetTranscriptCacheForTests();
  const dir = path.join(projectDirById(projectId)!, ".nomi", "cache", "transcripts");
  fs.renameSync(dir, dir + "-old");
  expect((await listenToProjectAsset({ projectId })).state).toBe("heard");
  expect(state.asr).toBe(2);
});
