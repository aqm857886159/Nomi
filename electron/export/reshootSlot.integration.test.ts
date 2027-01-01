import React from "react";
import path from "node:path";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import { projectDirById } from "../projects/repository";
import { executeProductionRunExport } from "./exportJobs";
import { resolveFfmpegPath } from "./ffmpegRunner";
import { buildRenderManifestRequest } from "../../src/workbench/export/renderManifest";
import { createPreviewVideoStagePlanner } from "../../src/workbench/preview/previewVideoStagePlan";
import { resolveVideoClipMediaTimeSeconds } from "../../src/workbench/player/timelinePlayback";
import { resolveActiveTextClipsAtFrame } from "../../src/workbench/timeline/timelineMath";
import { RemakeTakeCard } from "../../src/workbench/ai/pointer/RemakeFilmCards";
import { createReactTestRenderer } from "../../src/workbench/ai/v4/testReactRenderer";
import { clearHistory } from "../../src/workbench/generationCanvas/events/canvasPatchHistory";
import type { GenerationCanvasNode, GenerationNodeResult } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { switchNodeMainVersion } from "../../src/workbench/generationCanvas/nodes/versionCards/switchNodeMainVersion";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { createTimelineHistory } from "../../src/workbench/history/historyMiddleware";
import { loadTimeline } from "../../src/workbench/timeline/kernel/timelineSavedForm";
import type { TimelineClip, TimelineState } from "../../src/workbench/timeline/timelineTypes";
import { useWorkbenchStore } from "../../src/workbench/workbenchStore";

const projectId = "reshoot";
const fps = 30, slot = 120, start = 30, end = start + slot;
const width = 160, height = 90;
const url = (name: string) => `nomi-local://asset/${projectId}/assets/imported/${name}`;
type Entry = "canvas" | "assistant";
const clip = (id: string, startFrame: number, frameCount: number, type: "video" | "audio" = "video"): TimelineClip => ({
  id, label: id, sourceNodeId: id, type, url: url(id + (type === "video" ? ".mp4" : ".wav")),
  startFrame, endFrame: startFrame + frameCount, frameCount, offsetStartFrame: 0, offsetEndFrame: 0,
});

function putInFilm() {
  const buttons: Record<string, unknown>[] = [];
  const renderer = createReactTestRenderer({ createInstance(type, props) {
    if (type === "button" && !props["aria-label"]) buttons.push(props);
    return { props };
  } });
  try {
    renderer.render(React.createElement(RemakeTakeCard, { nodeId: "shot" }));
    renderer.flushPassiveEffects();
    expect(buttons).toHaveLength(2);
    (buttons[1].onClick as () => void)();
  } finally { renderer.close(); }
}

async function reshoot(entry: Entry, middle: boolean, frames: number) {
  clearHistory();
  const tail = middle ? 30 : 0;
  const before = loadTimeline({
    fps,
    tracks: [
      { id: "videoTrack", type: "video", clips: [clip("intro", 0, start), clip("shot", start, slot), ...(middle ? [clip("outro", end, 30)] : [])] },
      { id: "audioTrack", type: "audio", audioRole: "bgm", clips: [clip("music", 14, 130 + tail, "audio")] },
      { id: "voice", type: "audio", audioRole: "voiceover", clips: [clip("voice", 102 + tail, 45, "audio")] },
    ],
    textClips: [{ id: "caption", text: "Hi", style: "caption", startFrame: 106 + tail, endFrame: 148 + tail }],
  }).timeline;
  const old: GenerationNodeResult = { id: "old", type: "video", url: url("shot.mp4"), durationSeconds: slot / fps, createdAt: 1 };
  const fresh = { ...old, id: "new", url: url(`new-${frames}.mp4`), durationSeconds: frames / fps, raw: { width, height }, createdAt: 2 };
  const node: GenerationCanvasNode = {
    id: "shot", kind: "video", title: "shot", prompt: "", position: { x: 0, y: 0 }, status: "success",
    shotIndex: 1, categoryId: "shots", meta: { learnedFrom: { tableNodeId: "table", rowIds: [] }, aspect_ratio: "16:9" },
    result: entry === "canvas" ? old : fresh, history: [fresh, old],
  };
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [] }, projectId);
  useWorkbenchStore.setState({ timeline: before, timelineHistory: createTimelineHistory(), timelinePlayheadFrame: 0 });
  if (entry === "canvas") expect(await switchNodeMainVersion(node.id, fresh.id)).toBe(true);
  else putInFilm();
  const after = useWorkbenchStore.getState().timeline;
  const shot = after.tracks.flatMap(track => track.clips).find(item => item.id === "shot")!;
  expect(shot).toMatchObject({ url: fresh.url, frameCount: frames, startFrame: start, sourceAspectRatio: width / height });
  const others = (timeline: TimelineState) => timeline.tracks.flatMap(track => track.clips.filter(item => item.id !== "shot"));
  expect(others(after)).toEqual(others(before));
  expect(after.textClips).toEqual(before.textClips);
  return { after, shot };
}

const cases = [
  { frames: slot, rate: 1, hold: 0 },
  { frames: slot - 1, rate: 119 / 120, hold: 0 },
  { frames: slot - fps, rate: 1, hold: 30 },
  { frames: slot / 2, rate: 1, hold: 60 },
  { frames: slot + fps, rate: 1, hold: 0 },
  { frames: 108, rate: 0.9, hold: 0 },
];
const matrix = (["canvas", "assistant"] as const).flatMap(entry =>
  (["middle", "last"] as const).flatMap(position => cases.map(spec => ({ entry, position, ...spec }))),
);

function ffmpeg(...args: string[]) {
  const result = spawnSync(resolveFfmpegPath(), ["-v", "error", "-y", ...args], { maxBuffer: 16 * 1024 * 1024 });
  expect(result.status, String(result.stderr)).toBe(0);
  return result.stdout;
}

let projectDir: string;
let caption: string;
beforeAll(() => {
  const world = buildWorld({ builtinSeeds: false, projects: [{ id: projectId, name: "Reshoot" }] });
  const restore = world.activate();
  projectDir = projectDirById(projectId)!;
  const imported = path.join(projectDir, "assets", "imported");
  fs.mkdirSync(imported, { recursive: true });
  const size = `${width}x${height}`;
  // 画面左四格的亮度标出帧号（四进制），第五格标出镜头，左下角留给字幕。
  function video(name: string, id: number, frames: number, sound = false) {
    const cell = "floor(X*5/W)";
    const code = `40+50*if(eq(${cell},4),${id},mod(floor(N/pow(4,${cell})),4))`;
    const duration = frames / fps;
    ffmpeg("-f", "lavfi", "-i", `color=black:size=${size}:rate=${fps}:duration=${duration},format=gray,geq=lum='${code}'`,
      ...(sound ? ["-f", "lavfi", "-i", `sine=frequency=1200:sample_rate=48000:duration=${duration}`, "-c:a", "aac"] : []),
      "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", path.join(imported, name + ".mp4"));
  }
  video("intro", 0, start);
  video("shot", 1, slot);
  video("outro", 3, 30);
  for (const { frames } of cases) video(`new-${frames}`, 2, frames, true);
  for (const [name, frequency] of [["music", 600], ["voice", 2100]]) {
    ffmpeg("-f", "lavfi", "-i", `sine=frequency=${frequency}:sample_rate=48000:duration=6`, path.join(imported, name + ".wav"));
  }
  caption = ffmpeg("-f", "lavfi", "-i", `color=black@0:size=${size},format=rgba,drawbox=x=0:y=60:w=32:h=30:color=white:t=fill:replace=1`,
    "-frames:v", "1", "-c:v", "png", "-f", "image2pipe", "-").toString("base64");
  return () => { restore(); world.cleanup(); };
});

async function exportMp4(timeline: TimelineState, name: string) {
  vi.stubEnv("NOMI_EXPORT_ENCODER", "software");
  const manifest = buildRenderManifestRequest({ timeline, projectId, aspectRatio: "16:9", resolution: "720p", quality: "high", preset: "publish" });
  Object.assign(manifest.profile, { width, height });
  manifest.textOverlays = timeline.textClips.map(({ id, startFrame, endFrame }) => ({ id, startFrame, endFrame, pngBase64: caption }));
  const result = await executeProductionRunExport({ projectId, runId: name, outputName: name, manifest });
  return path.join(projectDir, result.relativePath);
}

// 听每一帧中间 20 ms 的三个频点，避开 AAC 在片段两端的瞬态。原声、配乐、配音能同时分辨。
function toneAt(samples: Buffer, frequency: number) {
  const size = 960;
  const sin = Array.from({ length: size }, (_, i) => Math.sin(2 * Math.PI * frequency * i / 48000));
  const cos = Array.from({ length: size }, (_, i) => Math.cos(2 * Math.PI * frequency * i / 48000));
  return (frame: number) => {
    const startSample = frame * 1600 + 320;
    let re = 0, im = 0;
    for (let i = 0; i < size; i++) {
      const v = samples.readInt16LE((startSample + i) * 2);
      re += v * cos[i];
      im += v * sin[i];
    }
    return Math.hypot(re, im) / size > 600;
  };
}

const original = useWorkbenchStore.getState();
afterAll(() => {
  clearHistory();
  useWorkbenchStore.setState(original);
});

describe("reshoot MP4 and preview", () => {
  it.each(matrix)("$entry $position $frames frames", async ({ entry, position, frames, rate, hold }) => {
    const middle = position === "middle";
    const { after, shot } = await reshoot(entry, middle, frames);
    const name = `${entry}-${position}-${frames}`;
    const file = await exportMp4(after, name);
    const count = middle ? 180 : 150;
    const pixels = ffmpeg("-i", file, "-fps_mode", "passthrough", "-vf", "format=gray", "-f", "rawvideo", "-");
    const decoded = pixels.length / (width * height);
    const luma = (n: number, x: number, y = 20) => pixels[(n * height + y) * width + x];
    // 每帧的镜头格都是实心且不被字幕覆盖；出现黑底或丢画面都能识别。
    const black = Array.from({ length: decoded }, (_, n) => n).filter(n => luma(n, 144) < 20);
    expect(black, `uncovered frames in ${name}`).toEqual([]);
    expect(decoded).toBe(count);
    expect(shot.endFrame).toBe(end);
    const probe = spawnSync(ffprobeInstaller.path, ["-v", "error", "-show_entries", "format=duration:stream=codec_type,start_time,duration", "-of", "json", file], { encoding: "utf8" });
    expect(probe.status, probe.stderr).toBe(0);
    const metadata = JSON.parse(probe.stdout);
    expect(Number(metadata.format.duration)).toBe(count / fps);
    expect(metadata.streams).toEqual(["video", "audio"].map(codec_type => ({
      codec_type, start_time: "0.000000", duration: (count / fps).toFixed(6),
    })));
    const samples = ffmpeg("-i", file, "-vn", "-ac", "1", "-ar", "48000", "-f", "s16le", "-");
    const music = toneAt(samples, 600), voice = toneAt(samples, 2100), source = toneAt(samples, 1200);
    const preview = createPreviewVideoStagePlanner(after);
    for (let n = 0; n < count; n++) {
      const active = preview(n, true).rows[0].activeSlot!;
      const which = n < start ? "intro" : n < end ? "shot" : "outro";
      const elapsed = n - (which === "intro" ? 0 : which === "shot" ? start : end);
      const expected = which === "shot" ? Math.min(frames - 1, Math.floor(elapsed * rate + 1e-6)) : elapsed;
      const digit = (i: number) => Math.round((luma(n, 16 + i * 32) - 40) / 50);
      const picture = [0, 1, 2, 3].reduce((sum, i) => sum + digit(i) * 4 ** i, 0);
      const time = resolveVideoClipMediaTimeSeconds({ clip: active.clip, playheadFrame: n, fps });
      expect([digit(4), picture], `MP4 frame ${n}`).toEqual([{ intro: 0, shot: 2, outro: 3 }[which], expected]);
      expect([active.clip.id, Math.floor(time * fps + 1e-6), active.playing], `preview frame ${n}`).toEqual([which, expected, n < end - hold || n >= end]);
      const captioned = resolveActiveTextClipsAtFrame(after, n).length > 0;
      const hasCaption = n >= count - 44 && n < count - 2;
      expect([captioned, luma(n, 16, 76) > 220], `caption frame ${n}`).toEqual([hasCaption, hasCaption]);
      expect([music(n), voice(n), source(n)], `audio frame ${n}`).toEqual([n >= 14 && n < count - 6, n >= count - 48 && n < count - 3, n >= start && n < end - hold]);
    }
    console.info([name, decoded, count / fps, rate, hold, black.length].join(" | "));
  });
});
