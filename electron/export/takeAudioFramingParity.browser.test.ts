import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import tailwindConfig from "../../tailwind.config";
import { bundleProduct, openProductPage } from "../../src/design/productPage.testkit";
import { resolveFfmpegPath } from "./ffmpegRunner";
import { compileFfmpegFiltergraph } from "./ffmpegFiltergraph";
import { buildFilmMp4Args } from "./renderFilm";
import { buildJianyingSpec } from "./jianying/jianyingSpec";
import type { NomiRenderManifestV1 } from "./exportManifest";
import { buildRenderManifestRequest } from "../../src/workbench/export/renderManifest";
import type { LocalTimeline } from "../../src/workbench/export/timelineMedia";
import { clipAudioGainAtFrame, decibelsFromPercent, resolvePreviewMediaVolume } from "../../src/workbench/timeline/clipAudio";
import { resolveClipFraming } from "../../src/workbench/timeline/clipFraming";
import { normalizeKernelTimeline } from "../../src/workbench/timeline/kernel/timelineKernel";
import { loadTimeline, saveTimeline, type KernelTimeline } from "../../src/workbench/timeline/kernel/timelineSavedForm";
import { listArrangeableShots } from "../../src/workbench/timeline/arrangeableShots";
import { createTimelineHistory } from "../../src/workbench/history/historyMiddleware";
import { useWorkbenchStore } from "../../src/workbench/workbenchStore";
import type { TimelineClip, TimelineState } from "../../src/workbench/timeline/timelineTypes";
import type { GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";

type ParityWindow = Window & {
  runTakeSwitch: (args: {
    entry: "canvas-switch" | "inspector-take" | "regen-auto";
    aspect: "16:9" | "9:16";
    v2: Record<string, unknown>;
    mediaDimensions?: { width: number; height: number };
    waitFor?: { ratio: number; frameCount: number } | { warn: string };
  }) => Promise<{ timeline: TimelineState; clip: TimelineClip; fit: "contain" | "cover"; hasBarsChoice: boolean; warns: string[] }>;
  startDoubleTakeSwitch: (args: {
    first: Record<string, unknown>;
    second: Record<string, unknown>;
  }) => Promise<{ clip: TimelineClip; warns: string[] }>;
  readDoubleTakeSwitch: () => Promise<{ clip: TimelineClip; warns: string[] }>;
  renderStage: (tl: TimelineState, aspectRatio: "16:9" | "9:16", w: number, h: number, frame?: number) => Promise<void>;
  renderEmptyCover: (shot: unknown, aspectRatio: "9:16", w: number, h: number) => Promise<"contain" | "cover">;
};

const FPS = 30;
const ffmpegPath = resolveFfmpegPath();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-take-audio-framing-parity-"));

function ffmpeg(args: string[], input?: Buffer): { stdout: Buffer; stderr: string } {
  const res = spawnSync(ffmpegPath, ["-hide_banner", "-y", ...args], {
    cwd: root,
    input,
    maxBuffer: 128 * 1024 * 1024,
  });
  expect(res.status, res.stderr.toString("utf8")).toBe(0);
  return { stdout: res.stdout, stderr: res.stderr.toString("utf8") };
}

function makeColorPng(name: string, hex: string, w: number, h: number): string {
  const file = path.join(root, `${name}.png`);
  ffmpeg(["-f", "lavfi", "-i", `color=0x${hex}:size=${w}x${h}`, "-frames:v", "1", file]);
  return file;
}

function makeColorVideo(name: string, hex: string, w: number, h: number, seconds: number): string {
  const file = path.join(root, `${name}.mp4`);
  ffmpeg([
    "-f", "lavfi", "-i", `color=0x${hex}:size=${w}x${h}:rate=${FPS}:duration=${seconds}`,
    "-f", "lavfi", "-i", `aevalsrc=0.9*sin(2*PI*440*t):s=48000:d=${seconds}`,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-shortest", file,
  ]);
  return file;
}

function makeSineWav(name: string, seconds: number, freq = 440): string {
  const file = path.join(root, `${name}.wav`);
  ffmpeg(["-f", "lavfi", "-i", `aevalsrc=0.9*sin(2*PI*${freq}*t):s=48000:d=${seconds}`, file]);
  return file;
}

function decodePngRgb(png: Buffer): Buffer {
  return ffmpeg(["-f", "image2pipe", "-vcodec", "png", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], png).stdout;
}

function measureNonBlackBox(rgb: Buffer, w: number, h: number, threshold = 20) {
  let minX = w, maxX = -1, minY = h, maxY = -1, count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (rgb[i] > threshold || rgb[i + 1] > threshold || rgb[i + 2] > threshold) {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (count === 0) return { left: w, right: 0, top: h, bottom: 0, contentW: 0, contentH: 0 };
  return { left: minX, right: w - 1 - maxX, top: minY, bottom: h - 1 - maxY, contentW: maxX - minX + 1, contentH: maxY - minY + 1 };
}

function exportFrameRgb(manifest: NomiRenderManifestV1, name: string, frameIndex = 0): Buffer {
  const plan = compileFfmpegFiltergraph({ manifest });
  const outMp4 = path.join(root, `${name}.mp4`);
  fs.writeFileSync(path.join(root, "filtergraph.txt"), plan.filterComplex);
  ffmpeg(buildFilmMp4Args({ plan, profile: manifest.profile, outputPath: outMp4 }));
  const raw = ffmpeg(["-i", outMp4, "-fps_mode", "passthrough", "-vf", "format=rgb24", "-f", "rawvideo", "pipe:1"]).stdout;
  const frameSize = manifest.profile.width * manifest.profile.height * 3;
  return raw.subarray(frameIndex * frameSize, (frameIndex + 1) * frameSize);
}

function detectVolumeDb(mp4Path: string, window?: { start: number; end: number }): { mean: number; max: number } {
  const af = window ? `atrim=start=${window.start}:end=${window.end},volumedetect` : "volumedetect";
  const { stderr } = ffmpeg(["-i", mp4Path, "-af", af, "-f", "null", "-"]);
  const mean = Number(stderr.match(/mean_volume:\s*([-\d.]+)\s*dB/)?.[1]);
  const max = Number(stderr.match(/max_volume:\s*([-\d.]+)\s*dB/)?.[1]);
  expect(Number.isFinite(mean), stderr).toBe(true);
  expect(Number.isFinite(max), stderr).toBe(true);
  return { mean, max };
}

describe("剪 2：换版比例时长、0% 真静音、铺满防露黑、空轴封面铺满（真浏览器 + 真 FFmpeg）", () => {
  let browser: Browser;
  let page: Page;
  let files: Record<string, string>;

  beforeAll(async () => {
    files = {
      "v16x9.mp4": makeColorVideo("v16x9", "ff2222", 320, 180, 3),
      "v9x16_5s.mp4": makeColorVideo("v9x16_5s", "2255ff", 180, 320, 5),
      "vNear9x16_5s.mp4": makeColorVideo("vNear9x16_5s", "2255ff", 480, 832, 5),
      "img16x9.png": makeColorPng("img16x9", "ff2222", 640, 360),
      "img480x832.png": makeColorPng("img480x832", "ff6622", 480, 832),
      "sine2s.wav": makeSineWav("sine2s", 2, 440),
      "sine2s_880.wav": makeSineWav("sine2s_880", 2, 880),
    };
    const css = await postcss([
      tailwindcss({ ...tailwindConfig, content: ["src/workbench/preview/*.{ts,tsx}", "src/design/*.tsx"] }),
    ]).process("@tailwind base; @tailwind utilities;", { from: undefined });

    const script = await bundleProduct(`
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { flushSync } from 'react-dom'
      import { PreviewVideoStage } from './src/workbench/preview/PreviewVideoStage'
      import { createPreviewVideoStagePlanner } from './src/workbench/preview/previewVideoStagePlan'
      import { ShotCover } from './src/workbench/preview/ShotCover'
      import { hasFramingBarsChoice, resolveClipFraming } from './src/workbench/timeline/clipFraming'
      import { normalizeKernelTimeline } from './src/workbench/timeline/kernel/timelineKernel'
      import { createTimelineHistory } from './src/workbench/history/historyMiddleware'
      import { useWorkbenchStore } from './src/workbench/workbenchStore'
      import { useGenerationCanvasStore } from './src/workbench/generationCanvas/store/generationCanvasStore'
      import { switchNodeMainVersion } from './src/workbench/generationCanvas/nodes/versionCards/switchNodeMainVersion'
      import { reconcilePrimaryChange } from './src/workbench/generationCanvas/store/canvasTimelineBridge'

      const root = createRoot(document.getElementById('root'))
      let seq = 0

      window.runTakeSwitch = async ({ entry, aspect, v2, mediaDimensions, waitFor }) => {
        const warns = []
        const origWarn = console.warn
        let notifyWarn = () => {}
        console.warn = (...args) => { warns.push(args.map(String).join(' ')); notifyWarn(); origWarn(...args) }
        try {
          const v1 = { id: 'r1', versionNo: 1, type: 'video', url: 'http://localhost/assets/v16x9.mp4', durationSeconds: 3, createdAt: 1 }
          useGenerationCanvasStore.setState({
            nodes: [{
              id: 'n1', kind: 'video', title: '镜头1', prompt: '', position: { x: 0, y: 0 }, status: 'success',
              result: v1, history: [v2, v1],
              meta: { videoWidth: 320, videoHeight: 180, videoAspectRatio: 320 / 180, videoDuration: 3 },
            }],
            edges: [],
          })
          const tl = normalizeKernelTimeline({
            version: 1, fps: 30, scale: 1, playheadFrame: 0, aspects: [aspect],
            tracks: [{
              id: 'videoTrack', type: 'visual', label: 'Video',
              clips: [{
                id: 'c1', type: 'video', sourceNodeId: 'n1', label: '镜头1',
                url: v1.url, startFrame: 0, endFrame: 60, frameCount: 90,
                offsetStartFrame: 0, offsetEndFrame: 30, sourceAspectRatio: 320 / 180,
              }],
            }],
            textClips: [],
          })
          useWorkbenchStore.setState({ timeline: tl, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: ['c1'] })

          if (entry === 'canvas-switch') {
            await switchNodeMainVersion('n1', v2.id)
          } else if (entry === 'inspector-take') {
            useWorkbenchStore.getState().setTimelineClipTake('c1', v2)
          } else {
            useGenerationCanvasStore.setState((s) => ({
              nodes: s.nodes.map((n) => n.id === 'n1' ? { ...n, result: v2 } : n),
            }))
            reconcilePrimaryChange('n1', v2, {
              generated: v1,
              ...(mediaDimensions ? { media: { dimensions: mediaDimensions } } : {}),
            })
          }

          if (waitFor) {
            await new Promise((resolve, reject) => {
              const readClip = () => useWorkbenchStore.getState().timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === 'c1')
              const ready = () => {
                if ('warn' in waitFor) return warns.some((line) => line.includes(waitFor.warn))
                const c = readClip()
                return Boolean(c && c.frameCount === waitFor.frameCount && typeof c.sourceAspectRatio === 'number' && Math.abs(c.sourceAspectRatio - waitFor.ratio) < 1e-3)
              }
              if (ready()) return resolve(undefined)
              const timer = setTimeout(() => { unsub(); notifyWarn = () => {}; reject(new Error('timed out waiting for take measurement result')) }, 5000)
              const check = () => {
                if (!ready()) return
                clearTimeout(timer); unsub(); notifyWarn = () => {}; resolve(undefined)
              }
              const unsub = useWorkbenchStore.subscribe(check)
              notifyWarn = check
            })
          }

          const afterTl = useWorkbenchStore.getState().timeline
          const clip = afterTl.tracks.flatMap((t) => t.clips).find((c) => c.id === 'c1')
          return {
            timeline: afterTl,
            clip,
            fit: resolveClipFraming(clip, aspect).fit,
            hasBarsChoice: hasFramingBarsChoice(clip, aspect),
            warns,
          }
        } finally {
          console.warn = origWarn
        }
      }

      let doubleWarns = []
      const origDoubleWarn = console.warn
      window.startDoubleTakeSwitch = async ({ first, second }) => {
        doubleWarns = []
        console.warn = (...args) => { doubleWarns.push(args.map(String).join(' ')); origDoubleWarn(...args) }
        const v1 = { id: 'r1', versionNo: 1, type: 'video', url: 'http://localhost/assets/v16x9.mp4', durationSeconds: 3, createdAt: 1 }
        const tl = normalizeKernelTimeline({
          version: 1, fps: 30, scale: 1, playheadFrame: 0, aspects: ['9:16'],
          tracks: [{
            id: 'videoTrack', type: 'visual', label: 'Video',
            clips: [{
              id: 'c1', type: 'video', sourceNodeId: 'n1', label: '镜头1',
              url: v1.url, startFrame: 0, endFrame: 60, frameCount: 90,
              offsetStartFrame: 0, offsetEndFrame: 30, sourceAspectRatio: 320 / 180,
            }],
          }],
          textClips: [],
        })
        useWorkbenchStore.setState({ timeline: tl, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: ['c1'] })
        // 先换到第一版（缺比例与时长，后台量测在路上），不等它量完立刻再换到第二版。
        useWorkbenchStore.getState().setTimelineClipTake('c1', first)
        useWorkbenchStore.getState().setTimelineClipTake('c1', second)
        await new Promise((resolve, reject) => {
          const readClip = () => useWorkbenchStore.getState().timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === 'c1')
          const ready = () => {
            const c = readClip()
            return Boolean(c && c.url === second.url && c.frameCount === 150 && typeof c.sourceAspectRatio === 'number' && Math.abs(c.sourceAspectRatio - 480 / 832) < 1e-3)
          }
          if (ready()) return resolve(undefined)
          const timer = setTimeout(() => { unsub(); reject(new Error('timed out waiting for second take')) }, 5000)
          const unsub = useWorkbenchStore.subscribe(() => {
            if (!ready()) return
            clearTimeout(timer); unsub(); resolve(undefined)
          })
        })
        const clip = useWorkbenchStore.getState().timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === 'c1')
        return { clip, warns: [...doubleWarns] }
      }
      window.readDoubleTakeSwitch = async () => {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        console.warn = origDoubleWarn
        const clip = useWorkbenchStore.getState().timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === 'c1')
        return { clip, warns: [...doubleWarns] }
      }

      window.renderStage = async (tl, aspectRatio, w, h, frame = 0) => {
        seq += 1
        const planner = createPreviewVideoStagePlanner(tl)
        const plan = planner(frame, false)
        flushSync(() => {
          root.render(
            <div id="stage" key={seq} style={{ position: 'relative', width: w, height: h, backgroundColor: '#000000', overflow: 'hidden' }}>
              <PreviewVideoStage
                plan={plan}
                aspectRatio={aspectRatio}
                fps={tl.fps}
                seekEpoch={seq}
                stageSize={{ width: w, height: h }}
                volume={1}
                muted={true}
                onPlaybackStop={() => {}}
                onPlaybackResume={() => {}}
              />
            </div>
          )
        })
        const imgs = Array.from(document.querySelectorAll('img'))
        await Promise.all(imgs.map((img) => img.complete ? img.decode().catch(() => {}) : new Promise((r) => {
          const done = () => r(undefined)
          img.addEventListener('load', done, { once: true })
          img.addEventListener('error', done, { once: true })
          setTimeout(done, 2000)
        })))
        const vids = Array.from(document.querySelectorAll('video'))
        await Promise.all(vids.map((v) => v.readyState >= 2 ? Promise.resolve() : new Promise((r) => {
          const done = () => r(undefined)
          v.addEventListener('loadeddata', done, { once: true })
          v.addEventListener('canplay', done, { once: true })
          v.addEventListener('error', done, { once: true })
          setTimeout(done, 2000)
        })))
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      }

      window.renderEmptyCover = async (shot, aspectRatio, w, h) => {
        seq += 1
        const fit = resolveClipFraming({ type: shot.mediaType, sourceAspectRatio: shot.sourceAspectRatio }, aspectRatio).fit
        flushSync(() => {
          root.render(
            <div id="stage" key={seq} style={{ position: 'relative', width: w, height: h, backgroundColor: '#000000', overflow: 'hidden' }}>
              <div className="pointer-events-none absolute inset-0" data-preview-ready-cover="true">
                <ShotCover type={shot.mediaType} url={shot.url} thumbnailUrl={shot.thumbnailUrl} fit={fit} />
              </div>
            </div>
          )
        })
        const imgs = Array.from(document.querySelectorAll('img'))
        await Promise.all(imgs.map((img) => img.complete ? img.decode().catch(() => {}) : new Promise((r) => {
          const done = () => r(undefined)
          img.addEventListener('load', done, { once: true })
          img.addEventListener('error', done, { once: true })
          setTimeout(done, 2000)
        })))
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        return fit
      }
    `);

    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 800, height: 800 }, deviceScaleFactor: 1 });
    await page.route("http://localhost/assets/*", (route) => {
      const name = path.basename(route.request().url());
      const file = files[name];
      if (!file) return route.fulfill({ status: 404, body: "not found" });
      return route.fulfill({ contentType: name.endsWith(".mp4") ? "video/mp4" : "image/png", body: fs.readFileSync(file) });
    });
    await openProductPage(page, { styles: [css.css], scripts: [script] });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("错 2：三个入口换版都更新比例与时长（含新版缺时长经 measureClip 实测补齐）、位置长度不变、读不动保留现状留日志", async () => {
    const entries = ["canvas-switch", "inspector-take", "regen-auto"] as const;
    for (const entry of entries) {
      // 有 durationSeconds 与 width/height
      const withMeta = await page.evaluate(async (args) => (window as unknown as ParityWindow).runTakeSwitch(args), {
        entry,
        aspect: "16:9" as const,
        v2: { id: "r2", versionNo: 2, type: "video", url: "http://localhost/assets/v9x16_5s.mp4", durationSeconds: 5, width: 180, height: 320, createdAt: 2 },
        mediaDimensions: { width: 180, height: 320 },
      });
      expect(withMeta.clip.sourceAspectRatio, `${entry} withMeta ratio`).toBeCloseTo(180 / 320, 4);
      expect(withMeta.clip.frameCount, `${entry} withMeta frameCount`).toBe(150);
      expect([withMeta.clip.startFrame, withMeta.clip.endFrame]).toEqual([0, 60]);
      expect(withMeta.hasBarsChoice, `${entry} withMeta bars choice`).toBe(true);

      // 缺 durationSeconds 且缺 width/height → 复用 measureClip 真测文件补齐，直接等结果本身落位
      const withoutMeta = await page.evaluate(async (args) => (window as unknown as ParityWindow).runTakeSwitch(args), {
        entry,
        aspect: "16:9" as const,
        v2: { id: "r2", versionNo: 2, type: "video", url: "http://localhost/assets/v9x16_5s.mp4", createdAt: 2 },
        waitFor: { ratio: 180 / 320, frameCount: 150 },
      });
      expect(withoutMeta.clip.sourceAspectRatio, `${entry} probed ratio`).toBeCloseTo(180 / 320, 4);
      expect(withoutMeta.clip.frameCount, `${entry} probed frameCount`).toBe(150);
      expect([withoutMeta.clip.startFrame, withoutMeta.clip.endFrame]).toEqual([0, 60]);
      expect(withoutMeta.hasBarsChoice, `${entry} probed bars choice`).toBe(true);
    }

    // 9:16 画幅换近 9:16（480×832）→ 自动铺满，预览与导出均 0 黑边
    const near = await page.evaluate(async (args) => (window as unknown as ParityWindow).runTakeSwitch(args), {
      entry: "canvas-switch" as const,
      aspect: "9:16" as const,
      v2: { id: "r2", versionNo: 2, type: "video", url: "http://localhost/assets/vNear9x16_5s.mp4", durationSeconds: 5, width: 480, height: 832, createdAt: 2 },
    });
    expect(near.clip.sourceAspectRatio).toBeCloseTo(480 / 832, 4);
    expect(near.fit).toBe("cover");
    await page.evaluate(async ([tl]) => { await (window as unknown as ParityWindow).renderStage(tl, "9:16", 180, 320, 10); }, [near.timeline] as const);
    const pBox = measureNonBlackBox(decodePngRgb(await page.locator("#stage").screenshot({ type: "png" })), 180, 320);
    expect([pBox.top, pBox.bottom, pBox.left, pBox.right]).toEqual([0, 0, 0, 0]);

    const req = buildRenderManifestRequest({
      projectId: "bug2-near", timeline: near.timeline as unknown as LocalTimeline, aspectRatio: "9:16", resolution: "720p", quality: "high", preset: "publish",
    });
    const manifest: NomiRenderManifestV1 = {
      ...req,
      profile: { ...req.profile, width: 180, height: 320, fps: FPS },
      assets: Object.fromEntries(Object.entries(req.assets).map(([id, a]) => [id, { id, kind: a.kind, absolutePath: files["vNear9x16_5s.mp4"], hasAudio: true }])),
    } as NomiRenderManifestV1;
    const eBox = measureNonBlackBox(exportFrameRgb(manifest, "bug2-near", 10), 180, 320);
    expect([eBox.top, eBox.bottom, eBox.left, eBox.right]).toEqual([0, 0, 0, 0]);

    // 读不动的文件：不卡住换版、不写成 0、直接等 timeline-take-measure-failed 日志出现
    const broken = await page.evaluate(async (args) => (window as unknown as ParityWindow).runTakeSwitch(args), {
      entry: "inspector-take" as const,
      aspect: "16:9" as const,
      v2: { id: "r-broken", versionNo: 2, type: "video", url: "http://localhost/assets/missing.mp4", createdAt: 2 },
      waitFor: { warn: "timeline-take-measure-failed" },
    });
    expect(broken.clip.url).toBe("http://localhost/assets/missing.mp4");
    expect(broken.clip.frameCount).toBe(90);
    expect([broken.clip.startFrame, broken.clip.endFrame]).toEqual([0, 60]);
    expect(broken.warns.some((line: string) => line.includes("timeline-take-measure-failed"))).toBe(true);

    // 连着换两版：先换到第一版（量测故意扣住晚回来）再立刻换到第二版，晚回来的第一版不盖掉第二版也不冒旧警告（去掉 probeSeqByClipId 会红）
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let firstRequested!: () => void;
    const sawFirstRequest = new Promise<void>((resolve) => { firstRequested = resolve; });
    await page.route("http://localhost/assets/slow-first.mp4", async (route) => {
      firstRequested();
      await firstHeld;
      await route.fulfill({ status: 404, body: "late failure" });
    });
    try {
      const landed = await page.evaluate(async (args) => (window as unknown as ParityWindow).startDoubleTakeSwitch(args), {
        first: { id: "r-slow", versionNo: 2, type: "video", url: "http://localhost/assets/slow-first.mp4", createdAt: 2 },
        second: { id: "r-fast", versionNo: 3, type: "video", url: "http://localhost/assets/vNear9x16_5s.mp4", createdAt: 3 },
      });
      await sawFirstRequest;
      expect(landed.clip.url).toBe("http://localhost/assets/vNear9x16_5s.mp4");
      expect(landed.clip.sourceAspectRatio).toBeCloseTo(480 / 832, 4);
      expect(landed.clip.frameCount).toBe(150);
      const lateResponse = page.waitForResponse("http://localhost/assets/slow-first.mp4");
      releaseFirst();
      await lateResponse;
      const afterLate = await page.evaluate(async () => (window as unknown as ParityWindow).readDoubleTakeSwitch());
      expect(afterLate.clip.url).toBe("http://localhost/assets/vNear9x16_5s.mp4");
      expect(afterLate.clip.sourceAspectRatio).toBeCloseTo(480 / 832, 4);
      expect(afterLate.clip.frameCount).toBe(150);
      expect(afterLate.warns.filter((line) => line.includes("timeline-take-measure-failed"))).toEqual([]);
    } finally {
      releaseFirst();
      await page.unroute("http://localhost/assets/slow-first.mp4");
    }
  }, 60_000);

  it("错 6①：音量 0%（含老项目 -60 dB）预览/导出/剪映三处真静音且存盘不变，1%/50%/100% 不变，混轨不误伤别的声音", () => {
    // 验证老项目 -60 dB 读入再存回逐字节不变
    const legacyLoaded = loadTimeline({
      fps: FPS, aspect: "16:9",
      tracks: [
        { id: "videoTrack", type: "video", clips: [{ id: "v1", type: "image", sourceNodeId: "bg", label: "bg", url: "http://localhost/assets/img16x9.png", startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio: 16 / 9 }] },
        { id: "audioTrack", type: "audio", clips: [{ id: "a1", type: "audio", sourceNodeId: "s1", label: "sine", url: "http://localhost/assets/sine2s.wav", startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, audio: { gainDb: -60, muted: false, fadeInFrames: 0, fadeOutFrames: 0 } }] },
      ],
      textClips: [],
    });
    const saved = saveTimeline(legacyLoaded.timeline, legacyLoaded.unread);
    const savedAudio = (saved.tracks.find((t) => t.id === "audioTrack")?.clips as Array<{ audio?: { gainDb?: number; muted?: boolean } }>)[0]?.audio;
    expect(savedAudio).toEqual({ gainDb: -60, muted: false, fadeInFrames: 0, fadeOutFrames: 0 });

    const expected: Record<number, { gain: number; expectedAudio: boolean; maxRange: [number, number] }> = {
      0: { gain: 0, expectedAudio: false, maxRange: [-95, -90] },
      1: { gain: 0.01, expectedAudio: true, maxRange: [-42, -38] },
      50: { gain: 0.5000345, expectedAudio: true, maxRange: [-8.5, -5] },
      100: { gain: 1, expectedAudio: true, maxRange: [-2.5, 0.5] },
    };

    for (const pct of [0, 1, 50, 100]) {
      const gainDb = decibelsFromPercent(pct);
      const tl = normalizeKernelTimeline({
        version: 1, fps: FPS, scale: 1, playheadFrame: 0, aspects: ["16:9"],
        tracks: [
          { id: "videoTrack", type: "visual", label: "Video", clips: [{ id: "v1", type: "image", sourceNodeId: "bg", label: "bg", url: "http://localhost/assets/img16x9.png", startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio: 16 / 9 }] },
          { id: "audioTrack", type: "audio", label: "Audio", clips: [{ id: "a1", type: "audio", sourceNodeId: "s1", label: "sine", url: "http://localhost/assets/sine2s.wav", startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, audio: { gainDb } }] },
        ],
        textClips: [],
      });
      const aClip = tl.tracks.find((t) => t.type === "audio")!.clips[0]!;
      expect(clipAudioGainAtFrame(aClip, 15)).toBeCloseTo(expected[pct].gain, 5);
      expect(resolvePreviewMediaVolume(aClip, 15, 1, false)).toBeCloseTo(expected[pct].gain, 5);

      const req = buildRenderManifestRequest({
        projectId: `vol-${pct}`, timeline: tl as unknown as LocalTimeline, aspectRatio: "16:9", resolution: "720p", quality: "high", preset: "publish",
      });
      const manifest: NomiRenderManifestV1 = {
        ...req,
        profile: { ...req.profile, width: 320, height: 180, fps: FPS, audioCodec: "aac", audioMode: "mixdown" },
        assets: {
          bg: { id: "bg", kind: "image", absolutePath: files["img16x9.png"] },
          s1: { id: "s1", kind: "audio", absolutePath: files["sine2s.wav"], hasAudio: true },
        },
      } as NomiRenderManifestV1;
      const plan = compileFfmpegFiltergraph({ manifest });
      expect(plan.audioExpected).toBe(expected[pct].expectedAudio);
      const outMp4 = path.join(root, `vol-${pct}.mp4`);
      fs.writeFileSync(path.join(root, "filtergraph.txt"), plan.filterComplex);
      ffmpeg(buildFilmMp4Args({ plan, profile: manifest.profile, outputPath: outMp4 }));
      const db = detectVolumeDb(outMp4);
      expect(db.max, `vol ${pct}% max dB`).toBeGreaterThanOrEqual(expected[pct].maxRange[0]);
      expect(db.max, `vol ${pct}% max dB`).toBeLessThanOrEqual(expected[pct].maxRange[1]);

      const jy = buildJianyingSpec({
        name: `vol-${pct}`, manifest,
        sources: { bg: { width: 640, height: 360, hasAudio: false }, s1: { durationSeconds: 2, hasAudio: true } },
        textLayers: [], blackImagePath: files["img16x9.png"], lastFrames: {},
      });
      const jyVol = jy.spec.tracks.find((t) => t.type === "audio")?.items[0]?.volume ?? 1;
      expect(jyVol).toBeCloseTo(expected[pct].gain, 5);
    }

    // 同一片里前 1 秒 0%、后 1 秒 100%：前 1 秒真静音，后 1 秒照常出声
    const mixed = normalizeKernelTimeline({
      version: 1, fps: FPS, scale: 1, playheadFrame: 0, aspects: ["16:9"],
      tracks: [
        { id: "videoTrack", type: "visual", label: "Video", clips: [{ id: "v1", type: "image", sourceNodeId: "bg", label: "bg", url: "http://localhost/assets/img16x9.png", startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio: 16 / 9 }] },
        { id: "audioTrack", type: "audio", label: "Audio", clips: [
          { id: "a0", type: "audio", sourceNodeId: "s1", label: "zero", url: "http://localhost/assets/sine2s.wav", startFrame: 0, endFrame: 30, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 30, audio: { gainDb: decibelsFromPercent(0) } },
          { id: "a1", type: "audio", sourceNodeId: "s2", label: "full", url: "http://localhost/assets/sine2s_880.wav", startFrame: 30, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 30, audio: { gainDb: decibelsFromPercent(100) } },
        ] },
      ],
      textClips: [],
    });
    const reqMix = buildRenderManifestRequest({
      projectId: "vol-mix", timeline: mixed as unknown as LocalTimeline, aspectRatio: "16:9", resolution: "720p", quality: "high", preset: "publish",
    });
    const manifestMix: NomiRenderManifestV1 = {
      ...reqMix,
      profile: { ...reqMix.profile, width: 320, height: 180, fps: FPS, audioCodec: "aac", audioMode: "mixdown" },
      assets: {
        bg: { id: "bg", kind: "image", absolutePath: files["img16x9.png"] },
        s1: { id: "s1", kind: "audio", absolutePath: files["sine2s.wav"], hasAudio: true },
        s2: { id: "s2", kind: "audio", absolutePath: files["sine2s_880.wav"], hasAudio: true },
      },
    } as NomiRenderManifestV1;
    const planMix = compileFfmpegFiltergraph({ manifest: manifestMix });
    expect(planMix.audioExpected).toBe(true);
    const outMix = path.join(root, "vol-mix.mp4");
    fs.writeFileSync(path.join(root, "filtergraph.txt"), planMix.filterComplex);
    ffmpeg(buildFilmMp4Args({ plan: planMix, profile: manifestMix.profile, outputPath: outMix }));
    expect(detectVolumeDb(outMix, { start: 0.1, end: 0.9 }).max).toBeLessThanOrEqual(-90);
    expect(detectVolumeDb(outMix, { start: 1.1, end: 1.9 }).max).toBeGreaterThan(-3);
  }, 60_000);

  it("错 6②：铺满画面移过头，助手与人手共用内核防露黑（预览与导出均 0 px 黑边），且均可一步撤销回拖之前", async () => {
    const makeBase = (): KernelTimeline => loadTimeline({
      fps: FPS, aspect: "9:16",
      tracks: [{
        id: "imageTrack", type: "image", label: "Image",
        clips: [{
          id: "c1", type: "image", trackId: "videoTrack", sourceNodeId: "bg", label: "wide",
          url: "http://localhost/assets/img16x9.png",
          startFrame: 0, endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0,
          sourceAspectRatio: 640 / 360,
          framing: { fit: "cover", scale: 1, offsetX: 0, offsetY: 0 },
        }],
      }],
      textClips: [],
    }).timeline;

    const limitX = ((640 / 360) / (9 / 16) - 1) / 2;

    // 1) 助手路径（经 commitTimelineBatch → 内核 RULES['clip-framing']）
    useWorkbenchStore.setState({ timeline: makeBase(), timelineHistory: createTimelineHistory(), selectedTimelineClipIds: ["c1"] });
    useWorkbenchStore.getState().commitTimelineBatch([{ kind: "clip-framing", clipId: "c1", framing: { fit: "cover", offsetX: 1.5 } }]);
    const agentTl = useWorkbenchStore.getState().timeline;
    const agentFraming = resolveClipFraming(agentTl.tracks.flatMap((t) => t.clips)[0], "9:16");
    expect(agentFraming.offsetX).toBeCloseTo(limitX, 4);
    useWorkbenchStore.getState().undoTimeline();
    expect(resolveClipFraming(useWorkbenchStore.getState().timeline.tracks.flatMap((t) => t.clips)[0], "9:16").offsetX).toBe(0);

    // 2) 人手路径（手势拖动 → captureTimelineUndo → setTimelineClipFraming → commitTimelineGesture）
    useWorkbenchStore.setState({ timeline: makeBase(), timelineHistory: createTimelineHistory(), selectedTimelineClipIds: ["c1"] });
    const token = useWorkbenchStore.getState().captureTimelineUndo();
    useWorkbenchStore.getState().setTimelineClipFraming(["c1"], { fit: "cover", offsetX: 1.5 });
    useWorkbenchStore.getState().commitTimelineGesture(token);
    useWorkbenchStore.getState().timelineHistory.finishGesture(token);
    const handTl = useWorkbenchStore.getState().timeline;
    const handFraming = resolveClipFraming(handTl.tracks.flatMap((t) => t.clips)[0], "9:16");
    expect(handFraming.offsetX).toBeCloseTo(limitX, 4);
    useWorkbenchStore.getState().undoTimeline();
    expect(resolveClipFraming(useWorkbenchStore.getState().timeline.tracks.flatMap((t) => t.clips)[0], "9:16").offsetX).toBe(0);

    // 真实 Chromium 预览 + 真实 FFmpeg 导出均 0 px 露黑
    for (const [tag, tl] of [["agent", agentTl], ["hand", handTl]] as const) {
      await page.evaluate(async ([t]) => { await (window as unknown as ParityWindow).renderStage(t, "9:16", 360, 640, 0); }, [tl] as const);
      const pBox = measureNonBlackBox(decodePngRgb(await page.locator("#stage").screenshot({ type: "png" })), 360, 640);
      expect([pBox.left, pBox.right, pBox.top, pBox.bottom], `${tag} preview black`).toEqual([0, 0, 0, 0]);

      const req = buildRenderManifestRequest({
        projectId: `bug6b-${tag}`, timeline: tl as unknown as LocalTimeline, aspectRatio: "9:16", resolution: "720p", quality: "high", preset: "publish",
      });
      const manifest: NomiRenderManifestV1 = {
        ...req,
        profile: { ...req.profile, width: 360, height: 640, fps: FPS },
        assets: { bg: { id: "bg", kind: "image", absolutePath: files["img16x9.png"] } },
      } as NomiRenderManifestV1;
      const eBox = measureNonBlackBox(exportFrameRgb(manifest, `bug6b-${tag}`, 0), 360, 640);
      expect([eBox.left, eBox.right, eBox.top, eBox.bottom], `${tag} export black`).toEqual([0, 0, 0, 0]);
    }
  }, 60_000);

  it("错 7②：空时间轴第一镜 480×832 放进 9:16，封面自动铺满四周 0 px 黑边", async () => {
    const emptyTl = loadTimeline({
      fps: FPS, aspect: "9:16",
      tracks: [{ id: "videoTrack", type: "video", label: "Video", clips: [] }],
      textClips: [],
    }).timeline;
    const shotNode: GenerationCanvasNode = {
      id: "n-first", kind: "image", title: "第一镜", prompt: "", position: { x: 0, y: 0 }, status: "success",
      result: { id: "r-first", type: "image", url: "http://localhost/assets/img480x832.png", createdAt: 1 },
      meta: { imageWidth: 480, imageHeight: 832, imageAspectRatio: 480 / 832 },
    } as GenerationCanvasNode;
    const firstReadyShot = listArrangeableShots(
      { nodes: [shotNode], edges: [] },
      { storyboardId: null, storyboards: [], categoryId: "shots", timeline: emptyTl },
    ).shots[0]!;
    expect(firstReadyShot.sourceAspectRatio).toBeCloseTo(480 / 832, 4);

    const fit = await page.evaluate(async ([shot]) => (window as unknown as ParityWindow).renderEmptyCover(shot, "9:16", 360, 640), [firstReadyShot] as const);
    expect(fit).toBe("cover");
    const box = measureNonBlackBox(decodePngRgb(await page.locator("#stage").screenshot({ type: "png" })), 360, 640);
    expect([box.top, box.bottom, box.left, box.right]).toEqual([0, 0, 0, 0]);
  }, 60_000);
});
