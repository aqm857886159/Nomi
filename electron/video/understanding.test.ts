import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";
import { admitApprovedRequest, approvedRequestDigest } from "../productionRun/runApprovedAdmission";
import type { TaskRequest } from "../taskTypes";

const state = vi.hoisted(() => ({
  locale: "en" as "zh" | "en",
  extractCalls: 0,
  audioTaskCalls: [] as unknown[],
  nextTrack: { url: "nomi-local://cache/audio.mp3", hasAudio: true, durationSeconds: 12 },
  nextRaw: {
    text: "Hello world Price is fifty",
    language: "en",
    segments: [
      { start: 0, end: 2.5, text: "Hello world" },
      { start: 2.5, end: 5.0, text: "Price is fifty dollars" },
      { start: 5.5, end: 8.0, text: "Buy now at low price" },
    ],
  } as Record<string, unknown>,
  nextError: null as Error | null,
  // 本机引擎每一句都带词的时间；关掉 = 云端那种只有句子的稿。
  timed: true,
}));
const withWords = vi.hoisted(() => (raw: Record<string, unknown>) => ({
  ...raw,
  segments: (raw.segments as { start: number; end: number; text: string }[]).map((s) => ({ words: [{ start: s.start, end: s.end, text: s.text }], ...s })),
}));

vi.mock("electron", () => ({
  app: {
    getPath: () => process.env.NOMI_PROJECTS_DIR || "",
    isPackaged: false,
  },
}));

vi.mock("../i18n", () => ({
  getDesktopLocale: () => state.locale,
  desktopT: (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));

vi.mock("../logging/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../logging/logger")>()),
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("../localSpeech/localSpeechProgressBus", () => ({
  registerLocalSpeechProgressSink: vi.fn(() => () => {}),
}));

vi.mock("./extractAudioTrack", () => ({
  extractAudioTrack: vi.fn(async () => {
    state.extractCalls += 1;
    return { ...state.nextTrack };
  }),
}));

vi.mock("./detectShotCuts", () => ({
  detectShotCuts: vi.fn(async () => ({
    cuts: [{ seconds: 4, score: 0.9 }],
    durationSeconds: 8,
    coverage: { capped: false, totalCuts: 1, keptCuts: 1, coveredSeconds: 4, durationSeconds: 8 },
  })),
}));

vi.mock("./extractVideoFrame", () => ({
  resolveVideoLocalPath: vi.fn(async (videoUrl: string, projectId: string) => {
    const projectsRoot = process.env.NOMI_PROJECTS_DIR || "";
    const clean = videoUrl.replace(/^nomi-local:\/\/projects\/[^/]+\//, "");
    const filePath = path.join(projectsRoot, projectId, clean.startsWith("assets/") ? clean : path.join("assets", path.basename(clean)));
    return { filePath, cleanup: () => undefined };
  }),
  extractVideoFrameToAsset: vi.fn(async ({ which, projectId }: { which: number; projectId: string }) => ({
    url: `nomi-local://asset/${projectId}/assets/frame-${which}.jpg`,
  })),
}));

vi.mock("../export/mediaProbe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../export/mediaProbe")>()),
  probeMediaMetadata: vi.fn(async () => ({ durationSeconds: 8, hasAudio: state.nextTrack.hasAudio })),
}));

vi.mock("../audioTaskRunner", () => ({
  runAudioTask: vi.fn(async (input: unknown) => {
    state.audioTaskCalls.push(input);
    if (state.nextError) throw state.nextError;
    return { id: "task-audio-1", kind: "transcribe", status: "succeeded", assets: [], raw: state.timed ? withWords(state.nextRaw) : state.nextRaw };
  }),
}));

vi.mock("../textTaskRunner", () => ({
  executeTextTask: vi.fn(async () => ({
    id: "task-vision-1", kind: "image_to_prompt", status: "succeeded", assets: [],
    raw: {
      choices: [
        {
          message: {
            content: JSON.stringify({
              shotSize: "中景",
              mood: "明亮",
              visual: "讲师出镜",
              onScreenText: "",
              imagePrompt: "presenter",
              motionPrompt: "static",
            }),
          },
        },
      ],
    },
  })),
}));

import { writeAsset } from "../assets/projectAssetStore";
import { projectDirById, readProject, saveProject } from "../projects/repository";
import { readTranscriptResultSchema } from "../shared/agentCapabilities/transcriptRead";
import { deconstructVideo } from "./deconstructVideo";
import { TranscriptServiceError, findTranscript, readTranscript, resetTranscriptCacheForTests, runTranscription, transcribeVideo } from "./understanding";
import { persistCachedTranscriptAsset, projectTranscriptSegments, secondsToFrame } from "./transcriptCache";

const LEG = { vendorKey: "local-speech", modelKey: "whisper-cpp-local" };
/** 已经点过头的那一单：发这一份，照真的准入走一遍。 */
const sendApproved = (projectId: string) => async (file: string) => {
  const payload = { vendor: LEG.vendorKey, request: { kind: "transcribe", prompt: "", extras: { projectId, file, modelKey: LEG.modelKey } } as TaskRequest };
  return { kind: "answered" as const, reply: await runTranscription(payload, admitApprovedRequest(approvedRequestDigest(payload))) };
};

let world: World | null = null;
let deactivateWorld: (() => void) | null = null;

function setupProjectWorld() {
  world = buildWorld({
    builtinSeeds: true,
    catalog: {
      vendors: [{ key: "test-vision", name: "Test Vision", enabled: true, authType: "none" }],
      models: [
        {
          vendorKey: "test-vision",
          modelKey: "test-vlm",
          label: "Test VLM",
          kind: "text",
          enabled: true,
          selectable: true,
          modes: [{ id: "default", label: "Default", taskKind: "image_to_prompt", capabilities: ["vision"] }],
        },
      ],
    },
    projects: [{ name: "Test Video Project" }],
  });
  deactivateWorld = world.activate();
  const project = world.projects[0] as { id: string };
  return project;
}

async function setProjectFps(projectId: string, fps: number) {
  const existing = readProject(projectId)!;
  await saveProject(projectId, {
    kind: "content", baseRevision: existing.revision ?? 0,
    payload: {
      ...((existing.payload ?? {}) as Record<string, unknown>),
      timeline: { fps, tracks: [] },
    },
  });
}

function writeVideoAsset(projectId: string, name: string, bytes: string): { id: string; url: string; absolutePath: string } {
  const result = writeAsset(
    projectId,
    Buffer.from(bytes, "utf8"),
    name,
    "video/mp4",
    { kind: "video", durationSeconds: 10 },
  ) as { id: string; data: { url: string; absolutePath: string } };
  return { id: result.id, url: result.data.url, absolutePath: result.data.absolutePath };
}

beforeEach(() => {
  resetTranscriptCacheForTests();
  state.locale = "en";
  state.extractCalls = 0;
  state.audioTaskCalls = [];
  state.nextTrack = { url: "nomi-local://cache/audio.mp3", hasAudio: true, durationSeconds: 12 };
  state.nextError = null;
  state.timed = true;
  state.nextRaw = {
    text: "Hello world Price is fifty",
    language: "en",
    segments: [
      { start: 0, end: 2.5, text: "Hello world" },
      { start: 2.5, end: 5.0, text: "Price is fifty dollars" },
      { start: 5.5, end: 8.0, text: "Buy now at low price" },
    ],
  };
});

afterEach(() => {
  deactivateWorld?.();
  deactivateWorld = null;
  world?.cleanup();
  world = null;
});

describe("understanding.ts · single transcription owner", () => {
  it("keeps the seconds -> frame conversion consistent across frame rates", () => {
    expect(secondsToFrame(2.5, 30)).toBe(75);
    expect(secondsToFrame(2.5, 24)).toBe(60);
    expect(secondsToFrame(-1, 30)).toBe(0);

    const projected = projectTranscriptSegments(
      [{ start: 1.0, end: 1.01, text: "Brief" }],
      24,
    );
    expect(projected[0]).toEqual({
      index: 0,
      start: 1,
      end: 1.01,
      startFrame: 24,
      endFrame: 24,
      text: "Brief",
    });
  });

  it("handles missing audio honestly (hasAudio: false) without calling ASR and caches the result", async () => {
    const project = setupProjectWorld();
    await setProjectFps(project.id, 30);
    const video = writeVideoAsset(project.id, "silent.mp4", "silent-video-bytes");
    state.nextTrack = { url: "", hasAudio: false, durationSeconds: 6 };

    const controller = new AbortController();
    const outcome = await transcribeVideo({
      projectId: project.id,
      videoUrl: video.url,
      sourceAssetId: video.id,
      leg: LEG,
      send: sendApproved(project.id),
      signal: controller.signal,
    });

    expect(outcome.hasAudio).toBe(false);
    expect(outcome.asset.status).toBe("no_audio");
    expect(outcome.asset.complete).toBe(true);
    expect(outcome.segments).toEqual([]);
    expect(state.extractCalls).toBe(1);
    expect(state.audioTaskCalls).toHaveLength(0);

    const readRes = readTranscript({ projectId: project.id, sourceAssetId: video.id });
    expect(readRes).toMatchObject({
      operation: "read_transcript",
      status: "no_audio",
      complete: true,
      hasAudio: false,
      segments: [],
    });

    const second = await transcribeVideo({
      projectId: project.id,
      videoUrl: video.url,
      sourceAssetId: video.id,
      leg: LEG,
      send: sendApproved(project.id),
      signal: controller.signal,
    });
    expect(second.fromCache).toBe(true);
    expect(second.hasAudio).toBe(false);
    expect(state.extractCalls).toBe(1);
  });

  it("persists TranscriptAsset under .nomi/cache/transcripts, projects at project fps, and invalidates on source change", async () => {
    const project = setupProjectWorld();
    await setProjectFps(project.id, 30);
    const video = writeVideoAsset(project.id, "talk.mp4", "initial-video-bytes-v1");

    const controller = new AbortController();
    const transcribe = () => transcribeVideo({
      projectId: project.id,
      videoUrl: video.url,
      sourceAssetId: video.id,
      leg: LEG,
      send: sendApproved(project.id),
      signal: controller.signal,
    });
    const first = await transcribe();

    expect(first.fromCache).toBe(false);
    expect(first.hasAudio).toBe(true);
    expect(first.asset.status).toBe("complete");
    expect(fs.readdirSync(path.join(projectDirById(project.id)!, ".nomi", "cache", "transcripts"))).not.toEqual([]);

    await setProjectFps(project.id, 60);
    const at60fps = readTranscript({ projectId: project.id, sourceAssetId: video.id });
    expect(at60fps.fps).toBe(60);
    expect(at60fps.segments[0].endFrame).toBe(150);
    expect(state.audioTaskCalls).toHaveLength(1);

    // Mutate underlying video file -> cache fingerprint invalidates immediately.
    fs.writeFileSync(video.absolutePath, "updated-video-bytes-much-longer-v2", "utf8");
    const afterMutation = readTranscript({ projectId: project.id, sourceAssetId: video.id });
    expect(afterMutation.status).toBe("untranscribed");
    expect(afterMutation.complete).toBe(false);
    expect(afterMutation.hasAudio).toBeNull();
    expect(afterMutation.segments).toEqual([]);

    state.nextRaw = {
      text: "Updated dialogue",
      language: "en",
      segments: [{ start: 0, end: 1.5, text: "Updated dialogue" }],
    };
    const recomputed = await transcribe();
    expect(recomputed.fromCache).toBe(false);
    expect(recomputed.segments[0].text).toBe("Updated dialogue");
    expect(state.audioTaskCalls).toHaveLength(2);
  });

  it("a transcript that was paid for is handed over even when the cache cannot be written", async () => {
    const project = setupProjectWorld();
    await setProjectFps(project.id, 30);
    const video = writeVideoAsset(project.id, "talk.mp4", "video-bytes");
    // The cache folder cannot be created: a file sits where the folder should be.
    const cacheRoot = path.join(projectDirById(project.id)!, ".nomi", "cache");
    fs.mkdirSync(cacheRoot, { recursive: true });
    fs.writeFileSync(path.join(cacheRoot, "transcripts"), "in the way");

    const ask = () => transcribeVideo({
      projectId: project.id,
      videoUrl: video.url,
      sourceAssetId: video.id,
      leg: LEG,
      send: sendApproved(project.id),
      signal: new AbortController().signal,
    });
    const first = await ask();
    expect(first.asset.status).toBe("complete");
    expect(first.segments.length).toBeGreaterThan(0);
    // Asking again must not pay again.
    expect((await ask()).fromCache).toBe(true);
    expect(state.audioTaskCalls).toHaveLength(1);
  });

  it("never pretends untimed ASR output is complete and reports failure state honestly", async () => {
    const project = setupProjectWorld();
    const video = writeVideoAsset(project.id, "untimed.mp4", "untimed-video-bytes");
    state.nextRaw = { text: "Untimed words without timestamps", segments: [] };

    const controller = new AbortController();
    const outcome = await transcribeVideo({
      projectId: project.id,
      videoUrl: video.url,
      sourceAssetId: video.id,
      leg: LEG,
      send: sendApproved(project.id),
      signal: controller.signal,
    });

    expect(outcome.asset.status).toBe("partial");
    expect(outcome.asset.complete).toBe(false);
    expect(outcome.hasAudio).toBe(true);
    expect(outcome.segments).toEqual([]);
    expect(outcome.asset.failureReason).toContain("deconstruct.transcriptUntimed");

    const readRes = readTranscript({ projectId: project.id, sourceAssetId: video.id });
    expect(readRes.status).toBe("untranscribed");
    expect(readRes.complete).toBe(false);
  });

  it("supports frame-range slicing, pagination, find_transcript search, and anti-example validation", async () => {
    const project = setupProjectWorld();
    const video = writeVideoAsset(project.id, "long.mp4", "long-video-bytes");
    state.nextRaw = {
      language: "en",
      segments: [
        { start: 0, end: 1, text: "Intro welcome" },
        { start: 1, end: 3, text: "Special price today" },
        { start: 3, end: 5, text: "Feature demo" },
        { start: 5, end: 7, text: "Discount price code" },
      ],
    };

    const controller = new AbortController();
    await transcribeVideo({
      projectId: project.id,
      videoUrl: video.url,
      sourceAssetId: video.id,
      leg: LEG,
      send: sendApproved(project.id),
      signal: controller.signal,
    });

    const sliced = readTranscript({ projectId: project.id, fromFrame: 30, toFrame: 150 });
    expect(sliced.status).toBe("complete");
    expect(sliced.segments.map((s) => s.index)).toEqual([1, 2]);
    expect(sliced.truncated).toBe(false);

    const page1 = readTranscript({ projectId: project.id, maxSegments: 2 });
    expect(page1.truncated).toBe(true);
    expect(page1.segments).toHaveLength(2);
    expect(page1.nextFromFrame).toBe(90);
    const page2 = readTranscript({ projectId: project.id, fromFrame: page1.nextFromFrame, maxSegments: 2 });
    expect(page2.segments.map((s) => s.index)).toEqual([2, 3]);
    expect(page2.truncated).toBe(false);

    const found = findTranscript({ projectId: project.id, query: "PRICE" });
    expect(found.totalMatches).toBe(2);
    expect(found.matches.map((m) => ({ index: m.index, startFrame: m.startFrame, endFrame: m.endFrame }))).toEqual([
      { index: 1, startFrame: 30, endFrame: 90 },
      { index: 3, startFrame: 150, endFrame: 210 },
    ]);

    const capped = findTranscript({ projectId: project.id, query: "price", maxMatches: 1 });
    expect(capped.truncated).toBe(true);
    expect(capped.matches).toHaveLength(1);
    expect(capped.hint).toBeTruthy();

    const none = findTranscript({ projectId: project.id, query: "nonexistent-keyword" });
    expect(none.totalMatches).toBe(0);
    expect(none.matches).toEqual([]);

    expect(() => readTranscript({ projectId: project.id, fromFrame: 100, toFrame: 100 })).toThrow(TranscriptServiceError);
    expect(() => findTranscript({ projectId: project.id, query: "   " })).toThrow(TranscriptServiceError);

    const image = writeAsset(
      project.id,
      Buffer.from("png"),
      "poster.png",
      "image/png",
      { kind: "image" },
    ) as { id: string };
    expect(() => readTranscript({ projectId: project.id, sourceAssetId: image.id })).toThrow(TranscriptServiceError);
  });

  it.each([
    ["本机旧版听的稿时间不准：当没听过，重听", "local-speech", "untranscribed", 0],
    ["云端的稿本来就没有词：照用", "openai", "complete", 1],
  ])("一个词的时间都没有的稿：%s", async (_what, vendorKey, status, count) => {
    const project = setupProjectWorld();
    const video = writeVideoAsset(project.id, "old.mp4", "old-bytes");
    state.timed = false;
    state.nextRaw = { language: "zh", segments: [{ start: 2, end: 3, text: "只有句子" }] };
    const { asset } = await transcribeVideo({
      projectId: project.id, videoUrl: video.url, sourceAssetId: video.id,
      leg: LEG, send: sendApproved(project.id), signal: new AbortController().signal,
    });
    persistCachedTranscriptAsset(project.id, { ...asset, vendorKey });
    expect(readTranscript({ projectId: project.id, sourceAssetId: video.id })).toMatchObject({ status, totalSegments: count });
    resetTranscriptCacheForTests();
    expect(readTranscript({ projectId: project.id, sourceAssetId: video.id })).toMatchObject({ status, totalSegments: count });
  });

  it("两边同时要同一份：先来的停了，还要的那边照样拿到稿", async () => {
    const project = setupProjectWorld();
    const video = writeVideoAsset(project.id, "shared.mp4", "shared-bytes");
    const ask = (signal: AbortSignal) => transcribeVideo({
      projectId: project.id, videoUrl: video.url, sourceAssetId: video.id,
      leg: LEG, send: sendApproved(project.id), signal,
    });
    const stop = new AbortController();
    const stopped = ask(stop.signal);
    const wanted = ask(new AbortController().signal);
    stop.abort();
    await expect(stopped).rejects.toThrow();
    await expect(wanted).resolves.toMatchObject({ hasAudio: true, segments: [{ text: "Hello world" }, {}, {}] });
  });

  it("每个词的时间一路存进素材的稿、重开后还在；缺了词的那句照样不丢", async () => {
    const project = setupProjectWorld();
    await setProjectFps(project.id, 30);
    const video = writeVideoAsset(project.id, "talk.mp4", "talk-bytes");
    const words = [{ start: 0.5, end: 0.8, text: "先" }, { start: 0.8, end: 1.1, text: "听。" }];
    state.nextRaw = { language: "zh", segments: [{ start: 0.5, end: 1.1, text: "先听。", words }, { start: 2, end: 3, text: "旧稿这句没有词" }] };
    state.timed = false;
    await transcribeVideo({
      projectId: project.id, videoUrl: video.url, sourceAssetId: video.id,
      leg: LEG, send: sendApproved(project.id), signal: new AbortController().signal,
    });
    const kept = path.join(projectDirById(project.id)!, ".nomi", "cache", "transcripts");
    const stored = JSON.parse(fs.readFileSync(path.join(kept, fs.readdirSync(kept)[0]), "utf8"));
    // 版本号不动、只多一个字段：0.25.1 照样打得开新稿。
    expect(stored).toMatchObject({ version: 1, status: "complete", segments: [{ text: "先听。", words }, { text: "旧稿这句没有词" }] });

    resetTranscriptCacheForTests();
    const read = readTranscript({ projectId: project.id, sourceAssetId: video.id });
    expect(read.segments.map((s) => [s.text, s.words])).toEqual([["先听。", "先@15-24 听。@24-33"], ["旧稿这句没有词", undefined]]);
    expect(readTranscriptResultSchema.safeParse(read).success).toBe(true);
  });

  it("一次读太多句时不带词的时间，并告诉助手怎么拿到", async () => {
    const project = setupProjectWorld();
    const video = writeVideoAsset(project.id, "hour.mp4", "hour-bytes");
    state.nextRaw = { language: "zh", segments: Array.from({ length: 41 }, (_, i) => ({ start: i, end: i + 1, text: "句。", words: [{ start: i, end: i + 1, text: "句。" }] })) };
    await transcribeVideo({
      projectId: project.id, videoUrl: video.url, sourceAssetId: video.id,
      leg: LEG, send: sendApproved(project.id), signal: new AbortController().signal,
    });
    const all = readTranscript({ projectId: project.id });
    expect(all.segments).toHaveLength(41);
    expect(all.segments.some((s) => s.words)).toBe(false);
    expect(all.note).toContain("40");
    expect(readTranscript({ projectId: project.id, maxSegments: 5 }).segments[4].words).toBe("句。@120-150");
  });

  it("shares the single transcription owner cleanly with deconstructVideo", async () => {
    const project = setupProjectWorld();
    const video = writeVideoAsset(project.id, "deconstruct.mp4", "deconstruct-video-bytes");
    state.nextTrack = { ...state.nextTrack, url: `nomi-local://asset/${project.id}/assets/audio.mp3` };
    state.nextRaw = {
      language: "en",
      segments: [
        { start: 0.5, end: 3.0, text: "Opening line" },
        { start: 4.5, end: 7.5, text: "Closing line" },
      ],
    };

    const result = await deconstructVideo(
      {
        videoUrl: video.url,
        projectId: project.id,
        nodeId: "node-deconstruct",
        vision: { vendorKey: "test-vision", modelKey: "test-vlm" },
      },
      {
        signal: new AbortController().signal,
        origin: { kind: "nomi-ui-click" },
      },
    );

    expect(result.hasAudio).toBe(true);
    expect(result.shots).toHaveLength(2);
    expect(result.shots[0].dialogue).toBe("Opening line");
    expect(result.shots[1].dialogue).toBe("Closing line");

    const fromTools = findTranscript({ projectId: project.id, query: "Closing" });
    expect(fromTools.totalMatches).toBe(1);
    expect(fromTools.matches[0].startFrame).toBe(135);
    expect(fromTools.matches[0].endFrame).toBe(225);
  });
});
