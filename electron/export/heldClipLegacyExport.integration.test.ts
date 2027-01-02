/**
 * 老项目里早就有「剪点比素材长」的片段（v0.25.1 及以前往外拖视频左边就能造出来）。
 * 期望值是 v0.26.0 对同一份项目的真实导出（画面放到素材文件尽头，原声放到素材窗口尽头）：逐格画面、逐段有无声都不许变，预览取的也是同一格。
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import { projectDirById } from "../projects/repository";
import { executeProductionRunExport } from "./exportJobs";
import { resolveFfmpegPath } from "./ffmpegRunner";
import { buildRenderManifestRequest } from "../../src/workbench/export/renderManifest";
import { createPreviewVideoStagePlanner } from "../../src/workbench/preview/previewVideoStagePlan";
import { resolveVideoClipMediaTimeSeconds } from "../../src/workbench/player/timelinePlayback";
import { loadTimeline } from "../../src/workbench/timeline/kernel/timelineSavedForm";

const projectId = "held-legacy";
const fps = 30, width = 160, height = 90;
const tones = { shot: 1200, tail: 600, voice: 2100 } as const;
const clip = (id: string, type: "video" | "audio", startFrame: number, endFrame: number, frameCount: number, offsetEndFrame = 0) => ({
  id, label: id, sourceNodeId: id, type, url: `nomi-local://asset/${projectId}/assets/imported/${id}.${type === "video" ? "mp4" : "wav"}`,
  startFrame, endFrame, frameCount, offsetStartFrame: 0, offsetEndFrame,
});
const project = (shot: ReturnType<typeof clip>, voice = false) => ({
  version: 1, fps,
  tracks: [
    { id: "videoTrack", type: "video", clips: [shot, clip("tail", "video", 210, 240, 30)] },
    ...(voice ? [{ id: "audioTrack", type: "audio", clips: [clip("voice", "audio", 20, 120, 100)] }] : []),
  ],
  textClips: [],
});

// 150 帧的素材。三份都是 v0.25.1 真动作存下来的形状：拖左边 60 帧、拖 10 帧、先裁右边 40 帧再拖左边 60 帧。
const cases = [
  {
    name: "剪点比素材长 60 帧", saved: project(clip("shot", "video", 0, 210, 150)),
    picture: ["0-149 shot 从0走", "150-209 shot 停149", "210-239 tail 从0走"],
    sound: { shot: ["0-149"], tail: ["210-239"], voice: [] as string[] },
  },
  {
    name: "剪点只长 10 帧，前面空着", saved: project(clip("shot", "video", 50, 210, 150)),
    picture: ["0-49 黑", "50-199 shot 从0走", "200-209 shot 停149", "210-239 tail 从0走"],
    sound: { shot: ["50-199"], tail: ["210-239"], voice: [] },
  },
  {
    name: "右边裁过再往左拖，带配音轨", saved: project(clip("shot", "video", 0, 170, 150, 40), true),
    picture: ["0-149 shot 从0走", "150-169 shot 停149", "170-209 黑", "210-239 tail 从0走"],
    sound: { shot: ["0-109"], tail: ["210-239"], voice: ["20-119"] },
  },
];

function ffmpeg(...args: string[]) {
  const result = spawnSync(resolveFfmpegPath(), ["-v", "error", "-y", ...args], { maxBuffer: 64 * 1024 * 1024 });
  expect(result.status, String(result.stderr)).toBe(0);
  return result.stdout;
}

let projectDir: string;
let restore: () => void;
beforeAll(() => {
  const world = buildWorld({ builtinSeeds: false, projects: [{ id: projectId, name: "Held" }] });
  const deactivate = world.activate();
  restore = () => { deactivate(); world.cleanup(); };
  projectDir = projectDirById(projectId)!;
  const imported = path.join(projectDir, "assets", "imported");
  fs.mkdirSync(imported, { recursive: true });
  // 画面左四格的亮度标出帧号（四进制），第五格标出镜头。
  for (const [name, id, frames] of [["shot", 1, 150], ["tail", 2, 30]] as const) {
    const cell = "floor(X*5/W)";
    const code = `40+50*if(eq(${cell},4),${id},mod(floor(N/pow(4,${cell})),4))`;
    ffmpeg("-f", "lavfi", "-i", `color=black:size=${width}x${height}:rate=${fps}:duration=${frames / fps},format=gray,geq=lum='${code}'`,
      "-f", "lavfi", "-i", `sine=frequency=${tones[name]}:sample_rate=48000:duration=${frames / fps}`, "-c:a", "aac",
      "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", path.join(imported, name + ".mp4"));
  }
  ffmpeg("-f", "lavfi", "-i", `sine=frequency=${tones.voice}:sample_rate=48000:duration=${100 / fps}`, path.join(imported, "voice.wav"));
});
afterAll(() => restore());

/** 连续的帧并成一段。 */
function spans<T>(values: T[], same: (a: T, b: T) => boolean) {
  const out: { from: number; to: number; first: T }[] = [];
  values.forEach((value, n) => {
    const last = out.at(-1);
    if (last && same(values[n - 1], value)) last.to = n;
    else out.push({ from: n, to: n, first: value });
  });
  return out;
}

type Shown = { id: string; frame: number };
function describePicture(frames: Shown[]) {
  const holds = (n: number) => frames[n].frame === frames[n - 1]?.frame && frames[n].id === frames[n - 1]?.id;
  const keyed = frames.map((shown, n) => ({
    ...shown, mode: shown.id === "黑" ? "" : holds(n) ? "停" : "走",
  }));
  return spans(keyed, (a, b) => a.id === b.id && a.mode === b.mode && (b.mode !== "走" || b.frame === a.frame + 1))
    .map(({ from, to, first }) => `${from}-${to} ${first.id}${first.mode ? ` ${first.mode === "走" ? "从" : "停"}${first.frame}${first.mode === "走" ? "走" : ""}` : ""}`);
}

// 听每一帧中间 20 ms 的一个频点，避开 AAC 在片段两端的瞬态。
function heard(samples: Buffer, frequency: number, n: number) {
  let re = 0, im = 0;
  for (let i = 0; i < 960; i++) {
    const at = (n * 1600 + 320 + i) * 2;
    const v = at + 2 <= samples.length ? samples.readInt16LE(at) : 0;
    re += v * Math.cos(2 * Math.PI * frequency * i / 48000);
    im += v * Math.sin(2 * Math.PI * frequency * i / 48000);
  }
  return Math.hypot(re, im) / 960 > 600;
}

describe("老项目导出和 v0.26.0 一样", () => {
  it.each(cases)("$name", async ({ saved, picture, sound }) => {
    vi.stubEnv("NOMI_EXPORT_ENCODER", "software");
    const { timeline } = loadTimeline(saved);
    const manifest = buildRenderManifestRequest({ timeline, projectId, aspectRatio: "16:9", resolution: "720p", quality: "high", preset: "publish" });
    Object.assign(manifest.profile, { width, height });
    const name = `held-${cases.findIndex((item) => item.saved === saved)}`;
    const result = await executeProductionRunExport({ projectId, runId: name, outputName: name, manifest });
    const file = path.join(projectDir, result.relativePath);

    const pixels = ffmpeg("-i", file, "-fps_mode", "passthrough", "-vf", "format=gray", "-f", "rawvideo", "-");
    const shown = Array.from({ length: pixels.length / (width * height) }, (_, n): Shown => {
      const luma = (x: number) => pixels[(n * height + 20) * width + x];
      if (luma(144) < 20) return { id: "黑", frame: 0 };
      const digit = (i: number) => Math.round((luma(16 + i * 32) - 40) / 50);
      return { id: digit(4) === 1 ? "shot" : "tail", frame: [0, 1, 2, 3].reduce((sum, i) => sum + digit(i) * 4 ** i, 0) };
    });
    expect(describePicture(shown)).toEqual(picture);

    const samples = ffmpeg("-i", file, "-vn", "-ac", "1", "-ar", "48000", "-f", "s16le", "-");
    const audible = Object.fromEntries(Object.entries(tones).map(([tone, frequency]) => [tone,
      spans(shown.map((_, n) => heard(samples, frequency, n)), (a, b) => a === b)
        .filter((span) => span.first).map(({ from, to }) => `${from}-${to}`)]));
    expect(audible).toEqual(sound);

    const preview = createPreviewVideoStagePlanner(timeline);
    const previewed = shown.map((_, n): Shown => {
      const active = preview(n, true).rows[0]?.activeSlot;
      if (!active) return { id: "黑", frame: 0 };
      return { id: active.clip.id, frame: Math.floor(resolveVideoClipMediaTimeSeconds({ clip: active.clip, playheadFrame: n, fps }) * fps + 1e-6) };
    });
    expect(describePicture(previewed)).toEqual(picture);
  });
});
