import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import tailwindConfig from "../../../tailwind.config";
import { bundleProduct, openProductPage } from "../../design/productPage.testkit";
import { resolveFfmpegPath } from "../../../electron/export/ffmpegRunner";
import { compileFfmpegFiltergraph } from "../../../electron/export/ffmpegFiltergraph";
import { buildFilmMp4Args } from "../../../electron/export/renderFilm";
import { buildJianyingSpec, sourceFrames } from "../../../electron/export/jianying/jianyingSpec";
import type { NomiRenderManifestV1 } from "../../../electron/export/exportManifest";
import { buildRenderManifestRequest } from "../export/renderManifest";
import type { LocalTimeline } from "../export/timelineMedia";
import { normalizeKernelTimeline } from "../timeline/kernel/timelineKernel";
import { availableSourceFrames } from "../../../electron/shared/timeline/mediaFrames";
import type { TimelineState } from "../timeline/timelineTypes";

type MeasuredBox = {
  w: number;
  h: number;
  count: number;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  px: { minX: number; minY: number; maxX: number; maxY: number; bw: number; bh: number } | null;
};

type AudioReading = {
  found: boolean;
  muted?: boolean;
  elementVolume?: number;
  hasAudioGraph?: boolean;
  graphGain?: number | null;
  effectiveGain?: number;
};

type ParityWindow = Window & {
  mountBug4: () => Promise<TimelineState>;
  seekStore: (frame: number) => Promise<void>;
  inspectBug4Dom: () => {
    bigTextCanvases: number;
    miniTextCanvases: number;
    bigRect: DOMRectInit | null;
    miniRect: DOMRectInit | null;
  };
  mountBug5_1: (frame: number, withGap?: boolean) => Promise<{
    clipActiveId: string | null;
    clipHasImg: boolean;
    bigHasImg: boolean;
    clipNotice: string | null;
    bigNotice: string | null;
  }>;
  mountBug5_2: (frame: number) => Promise<{ clipMutedAttr: string | null; clipAudio: AudioReading; bigAudio: AudioReading }>;
  runBug5_3: () => Promise<{
    afterSwitchClipUrl: string | undefined;
    afterSwitchRange: [number | undefined, number | undefined];
    afterUndoClipUrl: string | undefined;
    afterUndoUpstreamUrl: string | undefined;
    afterRedoClipUrl: string | undefined;
    afterRegenClipUrl: string | undefined;
    afterRegenRange: [number | undefined, number | undefined];
  }>;
  runBug5_4: () => Promise<{
    mainFromNodeSec: number | null;
    mainFromAssetSec: number | null;
    dropFromNodeSec: number | null;
    pickFromAssetSec: number | null;
    wiredClipSec: number | null;
    legacyDurationSec: number | undefined;
    legacyTimelineEndFrame: number | undefined;
    legacyRevisionUnchanged: boolean;
    legacyJsonUnchanged: boolean;
  }>;
  runSwitchDuringPlayback: () => Promise<{
    miniTimeSec: number;
    bigTimeSec: number;
    backToMiniTimeSec: number;
    playheadFrame: number;
  }>;
  mountSimultaneousMiniAndClipNode: () => Promise<void>;
  scrubSimultaneousMain: (frame: number) => Promise<void>;
  testSimultaneousPlaybackExclusion: () => Promise<{
    clipPlayingMainPaused: boolean;
    clipPlayingAudibleCount: number;
    mainPlayingClipPaused: boolean;
    mainPlayingAudibleCount: number;
  }>;
  runMultiNodeIdleCheck: () => Promise<{
    initialPreviews: number;
    initialVideos: number;
    initialCanvases: number;
    idleRendersBeforeOtherEdit: number;
    idleRendersAfterOtherEdit: number;
  }>;
  renderTextPngDataUrl: (tl: TimelineState, w: number, h: number) => string;
};

const FPS = 30;
const ffmpegPath = resolveFfmpegPath();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-mini-clip-parity-"));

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

/** 前 1 秒（0..29 帧）纯红，后 1 秒（30..59 帧）纯蓝，带音轨，按像素即可区分第 20 帧与第 50 帧。 */
function makeSplitColorVideo(name: string, firstHex: string, secondHex: string, w: number, h: number): string {
  const file = path.join(root, `${name}.mp4`);
  ffmpeg([
    "-f", "lavfi", "-i", `color=0x${firstHex}:size=${w}x${h}:rate=${FPS}:duration=1`,
    "-f", "lavfi", "-i", `color=0x${secondHex}:size=${w}x${h}:rate=${FPS}:duration=1`,
    "-f", "lavfi", "-i", "aevalsrc=0.9*sin(2*PI*440*t):s=48000:d=2",
    "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
    "-map", "[v]", "-map", "2:a",
    "-c:v", "libx264", "-g", "10", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-shortest", file,
  ]);
  return file;
}

function decodePngRgb(png: Buffer): { rgb: Buffer; width: number; height: number } {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const rgb = ffmpeg(["-f", "image2pipe", "-vcodec", "png", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], png).stdout;
  return { rgb, width, height };
}

function measureColorBox(
  decoded: { rgb: Buffer; width: number; height: number },
  pred: (r: number, g: number, b: number, x: number, y: number, w: number, h: number) => boolean,
  /** 截图的像素密度：边沿换回 CSS 像素（密度越高，量得越细）。 */
  perCss = 1,
): MeasuredBox {
  const { rgb, width: w, height: h } = decoded;
  let minX = w, maxX = -1, minY = h, maxY = -1, count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (pred(rgb[i], rgb[i + 1], rgb[i + 2], x, y, w, h)) {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (count === 0) return { w, h, count: 0, leftPct: 0, topPct: 0, widthPct: 0, heightPct: 0, px: null };
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  return {
    w, h, count,
    leftPct: Number(((minX / w) * 100).toFixed(2)),
    topPct: Number(((minY / h) * 100).toFixed(2)),
    widthPct: Number(((bw / w) * 100).toFixed(2)),
    heightPct: Number(((bh / h) * 100).toFixed(2)),
    px: { minX: minX / perCss, minY: minY / perCss, maxX: (maxX + 1) / perCss - 1, maxY: (maxY + 1) / perCss - 1, bw: bw / perCss, bh: bh / perCss },
  };
}

function exportFrameRgb(
  manifest: NomiRenderManifestV1,
  name: string,
  frameIndex: number,
  textOverlays?: Array<{ path: string; startFrame: number; endFrame: number }>,
): { rgb: Buffer; width: number; height: number } {
  const plan = compileFfmpegFiltergraph({ manifest, textOverlays });
  const outMp4 = path.join(root, `${name}.mp4`);
  fs.writeFileSync(path.join(root, "filtergraph.txt"), plan.filterComplex);
  ffmpeg(buildFilmMp4Args({ plan, profile: manifest.profile, outputPath: outMp4 }));
  const raw = ffmpeg([
    "-i", outMp4,
    "-vf", `select=eq(n\\,${frameIndex}),format=rgb24`,
    "-vsync", "0",
    "-frames:v", "1",
    "-f", "rawvideo", "pipe:1",
  ]).stdout;
  return {
    rgb: raw,
    width: manifest.profile.width,
    height: manifest.profile.height,
  };
}

/** 按比例把另一个舞台（大预览或成片）上的四条边投影到当前舞台尺寸，每条边误差不超过 1 像素。 */
function expectBoxMatchWithinOnePixel(
  actual: MeasuredBox,
  reference: MeasuredBox,
  label: string,
  actualRect?: { left?: number; top?: number; width?: number; height?: number },
  refRect?: { left?: number; top?: number; width?: number; height?: number },
): void {
  expect(actual.px, `${label}: actual missing`).not.toBeNull();
  expect(reference.px, `${label}: reference missing`).not.toBeNull();
  const a = actual.px!;
  const r = reference.px!;
  // Playwright 对亚像素坐标元素截屏时按 floor(left)/floor(top) 取整，扣回半像素偏移再按舞台真尺寸比。
  const aOffX = actualRect?.left !== undefined ? actualRect.left - Math.floor(actualRect.left) : 0;
  const aOffY = actualRect?.top !== undefined ? actualRect.top - Math.floor(actualRect.top) : 0;
  const rOffX = refRect?.left !== undefined ? refRect.left - Math.floor(refRect.left) : 0;
  const rOffY = refRect?.top !== undefined ? refRect.top - Math.floor(refRect.top) : 0;
  const aW = actualRect?.width ?? actual.w;
  const aH = actualRect?.height ?? actual.h;
  const rW = refRect?.width ?? reference.w;
  const rH = refRect?.height ?? reference.h;
  const scaleX = aW / rW;
  const scaleY = aH / rH;
  expect(Math.abs((a.minX - aOffX) - (r.minX - rOffX) * scaleX), `${label} minX`).toBeLessThanOrEqual(1.0);
  expect(Math.abs((a.minY - aOffY) - (r.minY - rOffY) * scaleY), `${label} minY`).toBeLessThanOrEqual(1.0);
  expect(Math.abs((a.maxX + 1 - aOffX) - (r.maxX + 1 - rOffX) * scaleX), `${label} right`).toBeLessThanOrEqual(1.0);
  expect(Math.abs((a.maxY + 1 - aOffY) - (r.maxY + 1 - rOffY) * scaleY), `${label} bottom`).toBeLessThanOrEqual(1.0);
}

const isRed = (r: number, g: number, b: number) => r > 170 && g < 70 && b < 70;
const isGreen = (r: number, g: number, b: number) => g > 160 && r < 80 && b < 80;
const isBlue = (r: number, g: number, b: number) => b > 170 && r < 70 && g < 110;
const isSubtitleWhite = (r: number, g: number, b: number, x: number, y: number, w: number, h: number) =>
  r > 200 && g > 200 && b > 200 && x > w * 0.1 && x < w * 0.9 && y > h * 0.65 && y < h * 0.95;

describe("剪 3：单一放映组件、小窗与剪辑节点同帧同听、统一换版与默认时长（真浏览器 + 真 FFmpeg）", () => {
  let browser: Browser;
  let page: Page;
  let openParityPage: (deviceScaleFactor: number) => Promise<Page>;
  let files: Record<string, string>;

  beforeAll(async () => {
    files = {
      "red16x9.png": makeColorPng("red16x9", "e62222", 640, 360),
      "green16x9.png": makeColorPng("green16x9", "22cc44", 640, 360),
      "blue4x3.png": makeColorPng("blue4x3", "2244ee", 480, 360),
      "red9x16.png": makeColorPng("red9x16", "e62222", 360, 640),
      "sine2s.mp4": makeColorVideo("sine2s", "22aa66", 320, 180, 2),
      "split2s.mp4": makeSplitColorVideo("split2s", "e62222", "2244ee", 320, 180),
    };
    const css = await postcss([
      tailwindcss({
        ...tailwindConfig,
        content: [
          "src/workbench/preview/*.{ts,tsx}",
          "src/workbench/timeline/*.{ts,tsx}",
          "src/workbench/generationCanvas/nodes/*.{ts,tsx}",
          "src/design/*.tsx",
        ],
      }),
    ]).process("@tailwind base; @tailwind utilities;", { from: undefined });

    const script = await bundleProduct(`
      import React, { Profiler } from 'react'
      import { createRoot } from 'react-dom/client'
      import { flushSync } from 'react-dom'
      import { MantineProvider } from '@mantine/core'
      import { ReactFlowProvider } from '@xyflow/react'
      import TimelinePreview from './src/workbench/preview/TimelinePreview'
      import TimelineMiniPreview from './src/workbench/timeline/TimelineMiniPreview'
      import ClipNodePreview from './src/workbench/generationCanvas/nodes/ClipNodePreview'
      import ClipNode from './src/workbench/generationCanvas/nodes/ClipNode'
      import { writeDockCollapsed } from './src/workbench/generation/dockCollapsePrefs'
      import { useWorkbenchStore } from './src/workbench/workbenchStore'
      import { useGenerationCanvasStore } from './src/workbench/generationCanvas/store/generationCanvasStore'
      import { createTimelineHistory } from './src/workbench/history/historyMiddleware'
      import { clearHistory } from './src/workbench/generationCanvas/events/canvasPatchHistory'
      import { normalizeKernelTimeline } from './src/workbench/timeline/kernel/timelineKernel'
      import { decibelsFromPercent } from './src/workbench/timeline/clipAudio'
      import { drawnTextClips, drawTextBox } from './src/workbench/timeline/textOverlayCanvas'
      import { buildClipFromGenerationNode } from './src/workbench/generationCanvas/model/buildClipFromGenerationNode'
      import { buildClipFromAssetRef } from './src/workbench/timeline/buildClipFromAssetRef'
      import { clipNodeSourceFromGenerationNode } from './src/workbench/generationCanvas/nodes/clipNodeDrop'
      import { clipNodeSourceFromAsset, clipNodeTimeline, readClipNodeMeta } from './src/workbench/generationCanvas/nodes/clipNodeModel'
      import { switchNodeMainVersion } from './src/workbench/generationCanvas/nodes/versionCards/switchNodeMainVersion'
      import { reconcilePrimaryChange } from './src/workbench/generationCanvas/store/canvasTimelineBridge'

      const gainByElement = new WeakMap()
      const OrigCreateSource = AudioContext.prototype.createMediaElementSource
      AudioContext.prototype.createMediaElementSource = function(media) {
        const src = OrigCreateSource.call(this, media)
        const origConnect = src.connect.bind(src)
        src.connect = function(dest, ...rest) {
          if (dest && dest.gain) gainByElement.set(media, dest)
          return origConnect(dest, ...rest)
        }
        return src
      }
      const readGainOfElement = (el) => {
        if (!el) return { found: false }
        const gNode = gainByElement.get(el)
        return {
          found: true,
          muted: el.muted,
          elementVolume: el.volume,
          hasAudioGraph: Boolean(gNode),
          graphGain: gNode ? gNode.gain.value : null,
          effectiveGain: gNode ? (el.muted ? 0 : gNode.gain.value) : (el.muted ? 0 : el.volume),
        }
      }
      const readEffectiveGain = (selector) => readGainOfElement(document.querySelector(selector))

      const root = createRoot(document.getElementById('root'))

      async function settleMedia() {
        await new Promise((r) => setTimeout(r, 80))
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
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))
      }

      window.mountBug4 = async () => {
        writeDockCollapsed('timelineMiniPreview', false)
        const tl = normalizeKernelTimeline({
          version: 1, fps: 30, scale: 1, playheadFrame: 15, aspects: ['16:9'], resolution: '720p',
          tracks: [{
            id: 'videoTrack', type: 'visual', label: 'Video',
            clips: [
              {
                id: 'c-pan', type: 'image', sourceNodeId: 'n-pan', label: '平移红图',
                url: 'http://localhost/assets/red16x9.png',
                startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
                sourceAspectRatio: 640 / 360,
                framings: { '16:9': { fit: 'contain', scale: 1, offsetX: 0.2, offsetY: -0.1 } },
              },
              {
                id: 'c-cover-shrink', type: 'image', sourceNodeId: 'n-shrink', label: '铺满缩0.8蓝图',
                url: 'http://localhost/assets/blue4x3.png',
                startFrame: 60, endFrame: 120, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
                sourceAspectRatio: 480 / 360,
                framings: { '16:9': { fit: 'cover', scale: 0.8, offsetX: 0, offsetY: 0 } },
              },
            ],
          }],
          textClips: [{ id: 't1', style: 'caption', text: '测试字幕 SUBTITLE', startFrame: 0, endFrame: 60 }],
        })
        useWorkbenchStore.setState({
          timeline: tl,
          timelineHistory: createTimelineHistory(),
          timelinePlayheadFrame: 15,
          timelinePlaying: false,
          timelineTrimFrame: null,
          selectedTimelineClipIds: [],
        })
        function Host() {
          const timeline = useWorkbenchStore((s) => s.timeline)
          const frame = useWorkbenchStore((s) => s.timelinePlayheadFrame)
          return (
            <MantineProvider>
              <div style={{ display: 'flex', gap: 24, padding: 16, background: '#222' }}>
                <div id="big-host" style={{ width: 664, height: 440 }}>
                  <TimelinePreview aspectRatio="16:9" fps={30} playheadFrame={frame} timeline={timeline} />
                </div>
                <div id="mini-host" style={{ width: 260, height: 220 }}>
                  <TimelineMiniPreview active />
                </div>
              </div>
            </MantineProvider>
          )
        }
        flushSync(() => root.render(<Host />))
        await settleMedia()
        return tl
      }

      window.seekStore = async (frame) => {
        flushSync(() => useWorkbenchStore.getState().setTimelinePlayhead(frame))
        await settleMedia()
      }

      window.inspectBug4Dom = () => {
        const bigStage = document.querySelector('#big-host .workbench-preview-player__stage')
        const miniStage = document.querySelector('#mini-host .workbench-timeline-minipreview [style*="aspect-ratio"]')
        return {
          bigTextCanvases: bigStage?.querySelectorAll('canvas').length ?? 0,
          miniTextCanvases: miniStage?.querySelectorAll('canvas').length ?? 0,
          bigRect: bigStage?.getBoundingClientRect().toJSON() ?? null,
          miniRect: miniStage?.getBoundingClientRect().toJSON() ?? null,
        }
      }

      window.renderTextPngDataUrl = (tl, w, h) => {
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        const drawn = drawnTextClips({ tracks: tl.tracks, textClips: tl.textClips }, w, h)
        for (const clip of drawn) drawTextBox(ctx, clip, w, h)
        return canvas.toDataURL('image/png')
      }

      window.mountBug5_1 = async (frame, withGap = false) => {
        const clips = withGap
          ? [
              { id: 'clip-1', type: 'image', sourceNodeId: 'n1', label: '红图', url: 'http://localhost/assets/red16x9.png', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio: 640 / 360 },
              { id: 'clip-2', type: 'image', sourceNodeId: 'n2', label: '绿图', url: 'http://localhost/assets/green16x9.png', startFrame: 120, endFrame: 180, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio: 640 / 360 },
            ]
          : [
              { id: 'clip-1', type: 'image', sourceNodeId: 'n1', label: '红图', url: 'http://localhost/assets/red16x9.png', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio: 640 / 360 },
            ]
        const tl = normalizeKernelTimeline({
          version: 1, fps: 30, scale: 1, playheadFrame: frame, aspects: ['16:9'],
          tracks: [{ id: 'clipTrack', type: 'visual', label: 'Video', clips }],
          textClips: [],
        })
        useWorkbenchStore.setState({ timeline: tl, timelinePlayheadFrame: frame, timelinePlaying: false })
        flushSync(() => root.render(
          <MantineProvider>
            <div style={{ display: 'flex', gap: 24, padding: 16, background: '#222' }}>
              <div id="big51" style={{ width: 460, height: 340 }}>
                <TimelinePreview aspectRatio="16:9" fps={30} playheadFrame={frame} timeline={tl} />
              </div>
              <div id="clip51">
                <ClipNodePreview timeline={tl} playheadFrame={frame} playing={false} onPlayingChange={() => {}} onPlayheadChange={() => {}} onClose={() => {}} />
              </div>
            </div>
          </MantineProvider>
        ))
        await settleMedia()
        return {
          clipActiveId: document.querySelector('#clip51 [data-testid="clip-node-preview"]')?.getAttribute('data-active-clip-id') ?? null,
          clipHasImg: Boolean(document.querySelector('#clip51 img')),
          bigHasImg: Boolean(document.querySelector('#big51 img')),
          clipNotice: document.querySelector('#clip51 [data-playhead-notice]')?.getAttribute('data-playhead-notice') ?? null,
          bigNotice: document.querySelector('#big51 [data-playhead-notice]')?.getAttribute('data-playhead-notice') ?? null,
        }
      }

      window.mountBug5_2 = async (frame) => {
        const tl = normalizeKernelTimeline({
          version: 1, fps: 30, scale: 1, playheadFrame: frame, aspects: ['16:9'],
          tracks: [{
            id: 'clipTrack', type: 'visual', label: 'Video',
            clips: [
              {
                id: 'c-cover', type: 'image', sourceNodeId: 'n-cover', label: '竖图铺满',
                url: 'http://localhost/assets/red9x16.png',
                startFrame: 0, endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0,
                sourceAspectRatio: 360 / 640,
                framings: { '16:9': { fit: 'cover', scale: 1, offsetX: 0, offsetY: 0 } },
              },
              {
                id: 'c-vol0', type: 'video', sourceNodeId: 'n-vol0', label: '音量0',
                url: 'http://localhost/assets/sine2s.mp4',
                startFrame: 30, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 30,
                sourceAspectRatio: 320 / 180,
                audio: { gainDb: decibelsFromPercent(0), muted: false },
              },
              {
                id: 'c-vol50', type: 'video', sourceNodeId: 'n-vol50', label: '音量50',
                url: 'http://localhost/assets/sine2s.mp4',
                startFrame: 60, endFrame: 90, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 30,
                sourceAspectRatio: 320 / 180,
                audio: { gainDb: decibelsFromPercent(50), muted: false },
              },
            ],
          }],
          textClips: [],
        })
        useWorkbenchStore.setState({ timeline: tl, timelinePlayheadFrame: frame, timelinePlaying: false })
        flushSync(() => root.render(
          <MantineProvider>
            <div style={{ display: 'flex', gap: 24, padding: 16, background: '#222' }}>
              <div id="big52" style={{ width: 460, height: 340 }}>
                <TimelinePreview aspectRatio="16:9" fps={30} playheadFrame={frame} timeline={tl} />
              </div>
              <div id="clip52">
                <ClipNodePreview timeline={tl} playheadFrame={frame} playing={false} onPlayingChange={() => {}} onPlayheadChange={() => {}} onClose={() => {}} />
              </div>
            </div>
          </MantineProvider>
        ))
        await settleMedia()
        const section = document.querySelector('#clip52 [data-testid="clip-node-preview"]')
        if (section?.getAttribute('data-muted') === 'true') {
          section.querySelectorAll('button')[2]?.click()
          await settleMedia()
        }
        return {
          clipMutedAttr: section?.getAttribute('data-muted') ?? null,
          clipAudio: readEffectiveGain('#clip52 video[data-preview-stage-role="visible"]'),
          bigAudio: readEffectiveGain('#big52 video[data-preview-stage-role="visible"]'),
        }
      }

      window.runBug5_3 = async () => {
        clearHistory()
        const v1 = { id: 'v1', versionNo: 1, type: 'image', url: 'http://localhost/assets/red16x9.png', thumbnailUrl: 'http://localhost/assets/red16x9.png', createdAt: 1 }
        const v2 = { id: 'v2', versionNo: 2, type: 'image', url: 'http://localhost/assets/green16x9.png', thumbnailUrl: 'http://localhost/assets/green16x9.png', createdAt: 2 }
        const upstreamNode = {
          id: 'up-img', kind: 'image', title: '上游图', prompt: '', position: { x: 0, y: 0 }, status: 'success',
          result: v1, history: [v2, v1],
        }
        const clipNode = {
          id: 'clip-node-1', kind: 'clip', title: '剪辑', prompt: '', position: { x: 400, y: 0 }, status: 'idle',
          meta: {
            clip: {
              nodeRole: 'clip',
              sourceNodeIds: ['up-img'],
              selectedClipId: 'up-img',
              clips: [{
                id: 'up-img', sourceNodeId: 'up-img', type: 'image', label: '上游图',
                url: v1.url, thumbnailUrl: v1.url, durationSeconds: 3, trimStart: 0, trimEnd: 3,
                timelineStartFrame: 30, timelineEndFrame: 90, offsetStartFrame: 0, offsetEndFrame: 0,
              }],
            },
          },
        }
        useGenerationCanvasStore.getState().restoreSnapshot({
          nodes: [upstreamNode, clipNode],
          edges: [{ id: 'e1', source: 'up-img', target: 'clip-node-1' }],
          groups: [],
        })

        const readClip = () => readClipNodeMeta(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'clip-node-1')?.meta).clips[0]
        await switchNodeMainVersion('up-img', 'v2')
        const afterSwitch = readClip()

        useGenerationCanvasStore.getState().undo()
        const afterUndo = readClip()
        const afterUndoUpstreamUrl = useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'up-img')?.result?.url

        useGenerationCanvasStore.getState().redo()
        const afterRedo = readClip()

        const v3 = { id: 'v3', versionNo: 3, type: 'image', url: 'http://localhost/assets/blue4x3.png', thumbnailUrl: 'http://localhost/assets/blue4x3.png', createdAt: 3 }
        useGenerationCanvasStore.setState((s) => ({
          nodes: s.nodes.map((n) => n.id === 'up-img' ? { ...n, result: v3, history: [v3, v2, v1] } : n),
        }))
        reconcilePrimaryChange('up-img', v3, { generated: v2 })
        const afterRegen = readClip()

        return {
          afterSwitchClipUrl: afterSwitch?.url,
          afterSwitchRange: [afterSwitch?.timelineStartFrame, afterSwitch?.timelineEndFrame],
          afterUndoClipUrl: afterUndo?.url,
          afterUndoUpstreamUrl,
          afterRedoClipUrl: afterRedo?.url,
          afterRegenClipUrl: afterRegen?.url,
          afterRegenRange: [afterRegen?.timelineStartFrame, afterRegen?.timelineEndFrame],
        }
      }

      window.runBug5_4 = async () => {
        const imgNode = {
          id: 'img-src', kind: 'image', title: '测试图', prompt: '', position: { x: 0, y: 0 }, status: 'success',
          result: { id: 'r-img', type: 'image', url: 'http://localhost/assets/red16x9.png', createdAt: 1 },
        }
        const imgAsset = {
          id: 'asset-img', kind: 'image', name: '测试图', renderUrl: 'http://localhost/assets/red16x9.png',
          source: 'project', origin: { source: 'project', projectId: 'p', relativePath: 'red16x9.png' },
        }
        const mainFromNode = buildClipFromGenerationNode(imgNode, { fps: 30 })
        const mainFromAsset = buildClipFromAssetRef(imgAsset, { fps: 30, startFrame: 0 })
        const dropFromNode = await clipNodeSourceFromGenerationNode(imgNode)
        const pickFromAsset = clipNodeSourceFromAsset(imgAsset)

        const emptyClipNode = {
          id: 'clip-wire', kind: 'clip', title: '剪辑', prompt: '', position: { x: 300, y: 0 }, status: 'idle',
          meta: { clip: { nodeRole: 'clip', sourceNodeIds: [], clips: [] } },
        }
        useGenerationCanvasStore.setState({
          nodes: [imgNode, emptyClipNode],
          edges: [{ id: 'e-wire', source: 'img-src', target: 'clip-wire' }],
        })
        function WireHost() {
          const n = useGenerationCanvasStore((s) => s.nodes.find((x) => x.id === 'clip-wire'))
          if (!n) return null
          return <MantineProvider><ReactFlowProvider><ClipNode node={n} selected={false} /></ReactFlowProvider></MantineProvider>
        }
        flushSync(() => root.render(<WireHost />))
        await new Promise((r) => setTimeout(r, 150))
        const wiredNode = useGenerationCanvasStore.getState().nodes.find((x) => x.id === 'clip-wire')
        const wiredClip = readClipNodeMeta(wiredNode?.meta).clips[0]

        // 老项目（剪辑节点里已存着 6 秒的图）：打开、挂载真 ClipNode 后，时长不变且不写回项目文件
        const legacyDoc = {
          nodes: [
            imgNode,
            {
              id: 'clip-legacy', kind: 'clip', title: '老剪辑', prompt: '', position: { x: 300, y: 0 }, status: 'idle',
              meta: {
                clip: {
                  nodeRole: 'clip',
                  sourceNodeIds: ['img-src'],
                  clips: [{
                    id: 'img-src', sourceNodeId: 'img-src', type: 'image', label: '老图6秒',
                    url: 'http://localhost/assets/red16x9.png', durationSeconds: 6, trimStart: 0, trimEnd: 6,
                  }],
                },
              },
            },
          ],
          edges: [{ id: 'e-legacy', source: 'img-src', target: 'clip-legacy' }],
          groups: [],
        }
        useGenerationCanvasStore.getState().restoreSnapshot(legacyDoc)
        const beforeRev = useGenerationCanvasStore.getState().persistRevision
        const beforeJson = JSON.stringify(useGenerationCanvasStore.getState().readDocumentSnapshot())
        function LegacyHost() {
          const n = useGenerationCanvasStore((s) => s.nodes.find((x) => x.id === 'clip-legacy'))
          if (!n) return null
          return <MantineProvider><ReactFlowProvider><ClipNode node={n} selected={false} /></ReactFlowProvider></MantineProvider>
        }
        flushSync(() => root.render(<LegacyHost />))
        await new Promise((r) => setTimeout(r, 150))
        const afterRev = useGenerationCanvasStore.getState().persistRevision
        const afterJson = JSON.stringify(useGenerationCanvasStore.getState().readDocumentSnapshot())
        const legacyNode = useGenerationCanvasStore.getState().nodes.find((x) => x.id === 'clip-legacy')
        const legacyMeta = readClipNodeMeta(legacyNode?.meta)
        const legacyTl = clipNodeTimeline(legacyMeta)

        return {
          mainFromNodeSec: mainFromNode ? mainFromNode.frameCount / 30 : null,
          mainFromAssetSec: mainFromAsset ? mainFromAsset.frameCount / 30 : null,
          dropFromNodeSec: dropFromNode?.durationSeconds ?? null,
          pickFromAssetSec: pickFromAsset?.durationSeconds ?? null,
          wiredClipSec: wiredClip?.durationSeconds ?? null,
          legacyDurationSec: legacyMeta.clips[0]?.durationSeconds,
          legacyTimelineEndFrame: legacyTl.tracks[0]?.clips[0]?.endFrame,
          legacyRevisionUnchanged: afterRev === beforeRev,
          legacyJsonUnchanged: afterJson === beforeJson,
        }
      }

      // 播放中切换小窗和大预览，画面停在同一帧（第 42 帧 = 1.40s）
      window.runSwitchDuringPlayback = async () => {
        writeDockCollapsed('timelineMiniPreview', false)
        const tl = normalizeKernelTimeline({
          version: 1, fps: 30, scale: 1, playheadFrame: 42, aspects: ['16:9'],
          tracks: [{
            id: 'videoTrack', type: 'visual', label: 'Video',
            clips: [{
              id: 'v-play', type: 'video', sourceNodeId: 'n-play', label: '视频',
              url: 'http://localhost/assets/sine2s.mp4',
              startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
              sourceAspectRatio: 320 / 180,
            }],
          }],
          textClips: [],
        })
        useWorkbenchStore.setState({ timeline: tl, timelinePlayheadFrame: 42, timelinePlaying: true, timelinePlayheadSeekEpoch: 1 })
        let setPageMode = null
        function SwitchHost() {
          const [mode, setMode] = React.useState('mini')
          setPageMode = setMode
          const timeline = useWorkbenchStore((s) => s.timeline)
          const frame = useWorkbenchStore((s) => s.timelinePlayheadFrame)
          const epoch = useWorkbenchStore((s) => s.timelinePlayheadSeekEpoch)
          return (
            <MantineProvider>
              {mode === 'mini' ? (
                <div style={{ width: 260, height: 220 }}><TimelineMiniPreview active /></div>
              ) : (
                <div style={{ width: 664, height: 440 }}><TimelinePreview aspectRatio="16:9" fps={30} playheadFrame={frame} seekEpoch={epoch} timeline={timeline} /></div>
              )}
            </MantineProvider>
          )
        }
        flushSync(() => root.render(<SwitchHost />))
        await settleMedia()
        const miniTimeSec = document.querySelector('video[data-preview-stage-role="visible"]')?.currentTime ?? -1

        flushSync(() => setPageMode('big'))
        await settleMedia()
        const bigTimeSec = document.querySelector('video[data-preview-stage-role="visible"]')?.currentTime ?? -1

        flushSync(() => setPageMode('mini'))
        await settleMedia()
        const backToMiniTimeSec = document.querySelector('video[data-preview-stage-role="visible"]')?.currentTime ?? -1

        useWorkbenchStore.setState({ timelinePlaying: false })
        return {
          miniTimeSec,
          bigTimeSec,
          backToMiniTimeSec,
          playheadFrame: useWorkbenchStore.getState().timelinePlayheadFrame,
        }
      }

      // 一屏同时放着小窗和剪辑节点：主时间轴停着拖播放头时小窗画真帧（不退化成封面图），起播互相停下且小窗始终静音
      let dualControls = null
      async function settleSeek(selector) {
        const vids = Array.from(document.querySelectorAll(selector + ' video'))
        await Promise.all(vids.map((v) => {
          if (!v.seeking && v.readyState >= 2) return Promise.resolve()
          return new Promise((r) => {
            const done = () => r(undefined)
            v.addEventListener('seeked', done, { once: true })
            v.addEventListener('loadeddata', done, { once: true })
            v.addEventListener('error', done, { once: true })
            setTimeout(done, 2000)
          })
        }))
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))
      }

      window.mountSimultaneousMiniAndClipNode = async () => {
        writeDockCollapsed('timelineMiniPreview', false)
        const sharedVideoTl = normalizeKernelTimeline({
          version: 1, fps: 30, scale: 1, playheadFrame: 20, aspects: ['16:9'],
          tracks: [{
            id: 'videoTrack', type: 'visual', label: 'Video',
            clips: [{
              id: 'v-shared', type: 'video', sourceNodeId: 'n-shared', label: '同段视频',
              url: 'http://localhost/assets/split2s.mp4',
              // 故意配绿色封面：若小窗错误退回封面图，像素检查会直接暴露绿像素
              thumbnailUrl: 'http://localhost/assets/green16x9.png',
              startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
              sourceAspectRatio: 320 / 180,
            }],
          }],
          textClips: [],
        })
        useWorkbenchStore.setState({ timeline: sharedVideoTl, timelinePlayheadFrame: 20, timelinePlaying: false })
        function DualHost() {
          const [clipPlaying, setClipPlaying] = React.useState(false)
          dualControls = { setClipPlaying, getClipPlaying: () => clipPlaying }
          return (
            <MantineProvider>
              <div style={{ display: 'flex', gap: 24, padding: 16 }}>
                <div id="dual-mini" style={{ width: 260, height: 220 }}>
                  <TimelineMiniPreview active />
                </div>
                <div id="dual-clip">
                  <ClipNodePreview
                    timeline={sharedVideoTl}
                    playheadFrame={10}
                    playing={clipPlaying}
                    onPlayingChange={setClipPlaying}
                    onPlayheadChange={() => {}}
                    onClose={() => {}}
                  />
                </div>
              </div>
            </MantineProvider>
          )
        }
        flushSync(() => root.render(<DualHost />))
        await settleMedia()
        await settleSeek('#dual-mini')
        const clipSection = document.querySelector('#dual-clip [data-testid="clip-node-preview"]')
        if (clipSection?.getAttribute('data-muted') === 'true') {
          clipSection.querySelectorAll('button')[2]?.click()
          await settleMedia()
        }
      }

      window.scrubSimultaneousMain = async (frame) => {
        flushSync(() => useWorkbenchStore.getState().setTimelinePlayhead(frame))
        await settleSeek('#dual-mini')
      }

      window.testSimultaneousPlaybackExclusion = async () => {
        const countAudible = () => Array.from(document.querySelectorAll('video')).filter((v) => {
          const g = readGainOfElement(v)
          return g.found && !g.muted && (g.effectiveGain ?? 0) > 0 && !v.paused
        }).length

        // 1) 主时间轴开播后，再点剪辑节点起播 → 主时间轴自动停下，仅剪辑节点播且出声
        flushSync(() => useWorkbenchStore.getState().setTimelinePlaying(true))
        await settleMedia()
        flushSync(() => dualControls.setClipPlaying(true))
        await settleMedia()
        const clipPlayingMainPaused = !useWorkbenchStore.getState().timelinePlaying
        const clipPlayingAudibleCount = countAudible()

        // 2) 主时间轴重新起播 → 剪辑节点自动停播，小窗始终静音（0 个出声）
        flushSync(() => useWorkbenchStore.getState().setTimelinePlaying(true))
        await settleMedia()
        const mainPlayingClipPaused = !dualControls.getClipPlaying()
        const mainPlayingAudibleCount = countAudible()

        flushSync(() => useWorkbenchStore.getState().setTimelinePlaying(false))
        return {
          clipPlayingMainPaused,
          clipPlayingAudibleCount,
          mainPlayingClipPaused,
          mainPlayingAudibleCount,
        }
      }

      window.runMultiNodeIdleCheck = async () => {
        const makeClipNode = (id, x) => ({
          id, kind: 'clip', title: id, prompt: '', position: { x, y: 0 }, status: 'idle',
          meta: {
            clip: {
              nodeRole: 'clip',
              sourceNodeIds: ['s1'],
              selectedClipId: 's1',
              clips: [{
                id: 's1', sourceNodeId: 's1', type: 'video', label: 'v',
                url: 'http://localhost/assets/sine2s.mp4', durationSeconds: 2, trimStart: 0, trimEnd: 2,
              }],
            },
          },
        })
        const other = { id: 'other-node', kind: 'text', title: 't', prompt: '', position: { x: 0, y: 300 }, status: 'idle' }
        const clipNodes = [makeClipNode('cn-1', 0), makeClipNode('cn-2', 400), makeClipNode('cn-3', 800)]
        useGenerationCanvasStore.setState({ nodes: [...clipNodes, other], edges: [] })
        let idleRenders = 0
        function MultiHost() {
          return (
            <MantineProvider>
              <ReactFlowProvider>
                {clipNodes.map((n) => (
                  <Profiler key={n.id} id={n.id} onRender={() => { idleRenders += 1 }}>
                    <ClipNode node={n} selected={false} />
                  </Profiler>
                ))}
              </ReactFlowProvider>
            </MantineProvider>
          )
        }
        flushSync(() => root.render(<MultiHost />))
        await settleMedia()
        const initialPreviews = document.querySelectorAll('[data-testid="clip-node-preview"]').length
        const initialVideos = document.querySelectorAll('video').length
        const initialCanvases = document.querySelectorAll('canvas').length
        const before = idleRenders
        flushSync(() => useGenerationCanvasStore.getState().moveNode('other-node', { x: 50, y: 350 }))
        flushSync(() => useGenerationCanvasStore.getState().moveNode('other-node', { x: 120, y: 420 }))
        return {
          initialPreviews,
          initialVideos,
          initialCanvases,
          idleRendersBeforeOtherEdit: before,
          idleRendersAfterOtherEdit: idleRenders,
        }
      }
    `);

    browser = await chromium.launch();
    openParityPage = async (deviceScaleFactor) => {
      const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, deviceScaleFactor });
      page.on("pageerror", (err) => console.error("[PAGEERROR]", err));
      page.on("console", (msg) => { if (msg.type() === "error") console.error("[CONSOLE.ERROR]", msg.text()); });
      await page.route("http://localhost/assets/*", (route) => {
        const name = path.basename(route.request().url());
        const file = files[name];
        if (!file) return route.fulfill({ status: 404, body: "not found" });
        const data = fs.readFileSync(file);
        const contentType = name.endsWith(".mp4") ? "video/mp4" : "image/png";
        const range = route.request().headers()["range"];
        if (range && contentType === "video/mp4") {
          const match = /bytes=(\d+)-(\d*)/.exec(range);
          if (match) {
            const start = Number(match[1]);
            const end = match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1;
            return route.fulfill({
              status: 206,
              headers: {
                "Content-Type": contentType,
                "Accept-Ranges": "bytes",
                "Content-Range": `bytes ${start}-${end}/${data.length}`,
                "Content-Length": String(end - start + 1),
              },
              body: data.subarray(start, end + 1),
            });
          }
        }
        return route.fulfill({
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Accept-Ranges": "bytes",
            "Content-Length": String(data.length),
          },
          body: data,
        });
      });
      await openProductPage(page, { styles: [css.css], scripts: [script] });
      return page;
    };
    page = await openParityPage(1);
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("错 4：生成页底部小窗与大预览、成片同帧同位（含字幕、平移、铺满缩小 0.8），误差 ≤ 1 像素", async () => {
    // 小窗只有 245 宽，一个 CSS 像素吃掉成片画布 5 个像素，字尖过不过亮度门槛就能差出一整个像素；
    // 所以这一条用 4 倍像素密度截图量边（换回 CSS 像素后判），判据仍是 1。
    const DENSITY = 4;
    const page = await openParityPage(DENSITY);
    const tl = await page.evaluate(() => (window as unknown as ParityWindow).mountBug4());
    // 舞台落在半个像素上时，浏览器会把画面吸到整像素，凭空多出半像素的差；先把小窗舞台挪到整像素上。
    await page.evaluate(() => {
      const stage = document.querySelector<HTMLElement>('#mini-host .workbench-timeline-minipreview [style*="aspect-ratio"]')!;
      const { left, top } = stage.getBoundingClientRect();
      const host = document.querySelector<HTMLElement>("#mini-host")!;
      Object.assign(host.style, { position: "relative", left: `${Math.round(left) - left}px`, top: `${Math.round(top) - top}px` });
    });
    const dom15 = await page.evaluate(() => (window as unknown as ParityWindow).inspectBug4Dom());
    expect(dom15.bigTextCanvases).toBe(1);
    expect(dom15.miniTextCanvases).toBe(1);

    const big15 = decodePngRgb(await page.locator("#big-host .workbench-preview-player__stage").screenshot({ type: "png" }));
    const mini15 = decodePngRgb(await page.locator('#mini-host .workbench-timeline-minipreview [style*="aspect-ratio"]').screenshot({ type: "png" }));
    const bigRed15 = measureColorBox(big15, isRed, DENSITY);
    const miniRed15 = measureColorBox(mini15, isRed, DENSITY);
    const bigSub15 = measureColorBox(big15, isSubtitleWhite, DENSITY);
    const miniSub15 = measureColorBox(mini15, isSubtitleWhite, DENSITY);

    const bigStageSize15 = dom15.bigRect!;
    const miniStageSize15 = dom15.miniRect!;
    expectBoxMatchWithinOnePixel(miniRed15, bigRed15, "mini vs big panned red (f15)", miniStageSize15, bigStageSize15);
    expectBoxMatchWithinOnePixel(miniSub15, bigSub15, "mini vs big subtitle (f15)", miniStageSize15, bigStageSize15);

    // 反例：小窗的字真的偏 1.5 像素（左右各一次），这把尺子要红。
    for (const offset of [1.5, -1.5]) {
      const nudge = await page.addStyleTag({ content: `#mini-host .workbench-preview-player__text-layer { transform: translateX(${offset}px); }` });
      const shifted = decodePngRgb(await page.locator('#mini-host .workbench-timeline-minipreview [style*="aspect-ratio"]').screenshot({ type: "png" }));
      expect(() => expectBoxMatchWithinOnePixel(measureColorBox(shifted, isSubtitleWhite, DENSITY), bigSub15, "nudged", miniStageSize15, bigStageSize15)).toThrow(/nudged/);
      await nudge.evaluate((node) => (node as Element).remove());
    }

    // 对照真实 FFmpeg 导出成片（与预览同一 720p = 1280×720 分辨率 drawTextBox 字幕 PNG）
    const subDataUrl = await page.evaluate(([t]) => (window as unknown as ParityWindow).renderTextPngDataUrl(t, 1280, 720), [tl] as const);
    const subPngPath = path.join(root, "sub-t1.png");
    fs.writeFileSync(subPngPath, Buffer.from(subDataUrl.replace(/^data:image\/png;base64,/, ""), "base64"));
    const req = buildRenderManifestRequest({
      projectId: "bug4-export", timeline: tl as unknown as LocalTimeline, aspectRatio: "16:9", resolution: "720p", quality: "high", preset: "publish",
    });
    const textOverlays = [{ path: subPngPath, startFrame: 0, endFrame: 60 }];
    const manifest: NomiRenderManifestV1 = {
      ...req,
      profile: { ...req.profile, width: 1280, height: 720, fps: FPS },
      assets: {
        "n-pan": { id: "n-pan", kind: "image", absolutePath: files["red16x9.png"] },
        "n-shrink": { id: "n-shrink", kind: "image", absolutePath: files["blue4x3.png"] },
      },
    } as NomiRenderManifestV1;
    const exp15 = exportFrameRgb(manifest, "bug4-film", 15, textOverlays);
    expectBoxMatchWithinOnePixel(miniRed15, measureColorBox(exp15, isRed), "mini vs export panned red (f15)", miniStageSize15);
    expectBoxMatchWithinOnePixel(miniSub15, measureColorBox(exp15, isSubtitleWhite), "mini vs export subtitle (f15)", miniStageSize15);

    // 第 75 帧：铺满缩 0.8 蓝图，上下仍铺满无黑边，与大预览、成片误差 ≤ 1 像素
    await page.evaluate(() => (window as unknown as ParityWindow).seekStore(75));
    const big75 = decodePngRgb(await page.locator("#big-host .workbench-preview-player__stage").screenshot({ type: "png" }));
    const mini75 = decodePngRgb(await page.locator('#mini-host .workbench-timeline-minipreview [style*="aspect-ratio"]').screenshot({ type: "png" }));
    const bigBlue75 = measureColorBox(big75, isBlue, DENSITY);
    const miniBlue75 = measureColorBox(mini75, isBlue, DENSITY);
    expectBoxMatchWithinOnePixel(miniBlue75, bigBlue75, "mini vs big cover-0.8 blue (f75)", miniStageSize15, bigStageSize15);

    const exp75 = exportFrameRgb(manifest, "bug4-film-75", 75);
    expectBoxMatchWithinOnePixel(miniBlue75, measureColorBox(exp75, isBlue), "mini vs export cover-0.8 blue (f75)", miniStageSize15);
    await page.close();
  }, 60_000);

  it("错 5① + 空档规则：剪辑节点末帧与片尾停住不黑屏；两段之间空档照大预览显示空隙提示、不冻住", async () => {
    const dom59 = await page.evaluate(() => (window as unknown as ParityWindow).mountBug5_1(59));
    expect(dom59).toMatchObject({ clipActiveId: "clip-1", clipHasImg: true, bigHasImg: true });
    const big59 = measureColorBox(decodePngRgb(await page.locator("#big51 .workbench-preview-player__stage").screenshot({ type: "png" })), isRed);
    const clip59 = measureColorBox(decodePngRgb(await page.locator('#clip51 [data-testid="clip-node-preview"] [style*="aspect-ratio"]').screenshot({ type: "png" })), isRed);
    expectBoxMatchWithinOnePixel(clip59, big59, "clipNode vs big (f59)");

    const dom60 = await page.evaluate(() => (window as unknown as ParityWindow).mountBug5_1(60));
    expect(dom60).toMatchObject({ clipActiveId: "clip-1", clipHasImg: true, bigHasImg: true });
    const big60 = measureColorBox(decodePngRgb(await page.locator("#big51 .workbench-preview-player__stage").screenshot({ type: "png" })), isRed);
    const clip60 = measureColorBox(decodePngRgb(await page.locator('#clip51 [data-testid="clip-node-preview"] [style*="aspect-ratio"]').screenshot({ type: "png" })), isRed);
    expect(clip60.count).toBeGreaterThan(90_000);
    expectBoxMatchWithinOnePixel(clip60, big60, "clipNode vs big (f60 end hold)");

    // 两段之间的空档（[0,60) 与 [120,180) 之间的第 90 帧）：不冻在上一帧，和大预览一样显示 gap 提示
    const domGap = await page.evaluate(() => (window as unknown as ParityWindow).mountBug5_1(90, true));
    expect(domGap).toMatchObject({
      clipActiveId: "",
      clipNotice: "gap",
      bigNotice: "gap",
    });
    const clipGapImg = decodePngRgb(await page.locator('#clip51 [data-testid="clip-node-preview"] [style*="aspect-ratio"]').screenshot({ type: "png" }));
    const bigGapImg = decodePngRgb(await page.locator("#big51 .workbench-preview-player__stage").screenshot({ type: "png" }));
    expect(measureColorBox(clipGapImg, isRed).count).toBe(0);
    expect(measureColorBox(bigGapImg, isRed).count).toBe(0);
  }, 60_000);

  it("错 5②：剪辑节点听取景（竖图铺满 0 黑边）与音量（0% 真静音、50% 对应 0.50），与大预览一致", async () => {
    await page.evaluate(() => (window as unknown as ParityWindow).mountBug5_2(10));
    const bigCover = measureColorBox(decodePngRgb(await page.locator("#big52 .workbench-preview-player__stage").screenshot({ type: "png" })), isRed);
    const clipCover = measureColorBox(decodePngRgb(await page.locator('#clip52 [data-testid="clip-node-preview"] [style*="aspect-ratio"]').screenshot({ type: "png" })), isRed);
    expect(clipCover.widthPct).toBeGreaterThanOrEqual(99);
    expectBoxMatchWithinOnePixel(clipCover, bigCover, "clipNode vs big cover (f10)");

    const vol0 = await page.evaluate(() => (window as unknown as ParityWindow).mountBug5_2(45));
    expect(vol0.clipMutedAttr).toBe("false");
    expect(vol0.clipAudio.hasAudioGraph).toBe(true);
    expect(vol0.clipAudio.effectiveGain).toBe(0);
    expect(vol0.bigAudio.effectiveGain).toBe(0);

    const vol50 = await page.evaluate(() => (window as unknown as ParityWindow).mountBug5_2(75));
    expect(vol50.clipMutedAttr).toBe("false");
    expect(vol50.clipAudio.hasAudioGraph).toBe(true);
    expect(vol50.clipAudio.effectiveGain).toBeCloseTo(0.5, 3);
    expect(vol50.bigAudio.effectiveGain).toBeCloseTo(0.5, 3);
  }, 60_000);

  it("错 5③：上游换版（切主图与重生成）经统一换版入口同步更新剪辑节点，位置与露出时长不变且撤销重做原子同步", async () => {
    const res = await page.evaluate(() => (window as unknown as ParityWindow).runBug5_3());
    expect(res.afterSwitchClipUrl).toBe("http://localhost/assets/green16x9.png");
    expect(res.afterSwitchRange).toEqual([30, 90]);
    expect(res.afterUndoUpstreamUrl).toBe("http://localhost/assets/red16x9.png");
    expect(res.afterUndoClipUrl).toBe("http://localhost/assets/red16x9.png");
    expect(res.afterRedoClipUrl).toBe("http://localhost/assets/green16x9.png");
    expect(res.afterRegenClipUrl).toBe("http://localhost/assets/blue4x3.png");
    expect(res.afterRegenRange).toEqual([30, 90]);
  }, 60_000);

  it("错 5④ + 老项目保护：同一张图三处统一 3 秒；老项目 6 秒图打开后时长不变、不写回项目文件", async () => {
    const res = await page.evaluate(() => (window as unknown as ParityWindow).runBug5_4());
    expect(res.mainFromNodeSec).toBe(3);
    expect(res.mainFromAssetSec).toBe(3);
    expect(res.dropFromNodeSec).toBe(3);
    expect(res.pickFromAssetSec).toBe(3);
    expect(res.wiredClipSec).toBe(3);
    expect(res.legacyDurationSec).toBe(6);
    expect(res.legacyTimelineEndFrame).toBe(180);
    expect(res.legacyRevisionUnchanged).toBe(true);
    expect(res.legacyJsonUnchanged).toBe(true);
  }, 60_000);

  it("播放中切换小窗和大预览，画面停在同一帧", async () => {
    const res = await page.evaluate(() => (window as unknown as ParityWindow).runSwitchDuringPlayback());
    expect(res.playheadFrame).toBe(42);
    // 42 / 30 = 1.40s；播放态切页时视频定位到同一帧（允许播放推进极小误差 < 0.25s）
    expect(res.miniTimeSec).toBeGreaterThanOrEqual(1.35);
    expect(Math.abs(res.bigTimeSec - res.miniTimeSec)).toBeLessThan(0.25);
    expect(Math.abs(res.backToMiniTimeSec - res.bigTimeSec)).toBeLessThan(0.25);
  }, 60_000);

  it("一屏同时放着小窗和剪辑节点时：拖播放头到第 20 帧和第 50 帧小窗按像素显示真帧（不退化成封面），起播一处另一处停", async () => {
    await page.evaluate(() => (window as unknown as ParityWindow).mountSimultaneousMiniAndClipNode());
    const miniStage = page.locator('#dual-mini .workbench-timeline-minipreview [style*="aspect-ratio"]');

    // 第 20 帧（红段）：按真像素判断，不能显示绿色封面
    await page.evaluate(() => (window as unknown as ParityWindow).scrubSimultaneousMain(20));
    const f20 = decodePngRgb(await miniStage.screenshot({ type: "png" }));
    expect(measureColorBox(f20, isRed).count, "frame 20 red pixels").toBeGreaterThan(20_000);
    expect(measureColorBox(f20, isBlue).count, "frame 20 blue pixels").toBe(0);
    expect(measureColorBox(f20, isGreen).count, "frame 20 poster green pixels").toBe(0);

    // 第 50 帧（蓝段）：按真像素判断，随播放头切到蓝帧
    await page.evaluate(() => (window as unknown as ParityWindow).scrubSimultaneousMain(50));
    const f50 = decodePngRgb(await miniStage.screenshot({ type: "png" }));
    expect(measureColorBox(f50, isBlue).count, "frame 50 blue pixels").toBeGreaterThan(20_000);
    expect(measureColorBox(f50, isRed).count, "frame 50 red pixels").toBe(0);
    expect(measureColorBox(f50, isGreen).count, "frame 50 poster green pixels").toBe(0);

    // 起播互斥：起播一处，另一处停下；小窗始终静音
    const excl = await page.evaluate(() => (window as unknown as ParityWindow).testSimultaneousPlaybackExclusion());
    expect(excl, JSON.stringify(excl)).toEqual({
      clipPlayingMainPaused: true,
      clipPlayingAudibleCount: 1,
      mainPlayingClipPaused: true,
      mainPlayingAudibleCount: 0,
    });
  }, 60_000);

  it("多节点性能与素材可用帧数口径：画布多个闲置剪辑节点零预览挂载，3.018s 音频剪映裁到 90 帧且不误报 audioShort", async () => {
    const idle = await page.evaluate(() => (window as unknown as ParityWindow).runMultiNodeIdleCheck());
    expect(idle.initialPreviews).toBe(0);
    expect(idle.initialVideos).toBe(0);
    expect(idle.initialCanvases).toBe(0);
    expect(idle.idleRendersAfterOtherEdit).toBe(idle.idleRendersBeforeOtherEdit);

    expect(availableSourceFrames(3.018, 30)).toBe(91);
    // 剪映从文件里能切出的上限必须向下取整，防 capcut-cli 整条拒绝；提醒短素材仍按四舍五入的 availableSourceFrames 判
    expect(sourceFrames("audio", { durationSeconds: 3.018, hasAudio: true }, 30)).toBe(90);
    const tl = normalizeKernelTimeline({
      version: 1, fps: 30, scale: 1, playheadFrame: 0, aspects: ["16:9"],
      tracks: [
        { id: "videoTrack", type: "visual", label: "Video", clips: [{ id: "v1", type: "image", sourceNodeId: "bg", label: "bg", url: "http://localhost/assets/red16x9.png", startFrame: 0, endFrame: 91, frameCount: 91, offsetStartFrame: 0, offsetEndFrame: 0 }] },
        { id: "audioTrack", type: "audio", label: "Audio", clips: [{ id: "a1", type: "audio", sourceNodeId: "aud", label: "bgm", url: "http://localhost/assets/sine2s.mp4", startFrame: 0, endFrame: 91, frameCount: 91, offsetStartFrame: 0, offsetEndFrame: 0 }] },
      ],
      textClips: [],
    });
    const req = buildRenderManifestRequest({
      projectId: "frames-parity", timeline: tl as unknown as LocalTimeline, aspectRatio: "16:9", resolution: "720p", quality: "high", preset: "publish",
    });
    const manifest: NomiRenderManifestV1 = {
      ...req,
      profile: { ...req.profile, width: 320, height: 180, fps: 30 },
      assets: {
        bg: { id: "bg", kind: "image", absolutePath: files["red16x9.png"] },
        aud: { id: "aud", kind: "audio", absolutePath: files["sine2s.mp4"], hasAudio: true },
      },
    } as NomiRenderManifestV1;
    const jy = buildJianyingSpec({
      name: "frames-parity",
      manifest,
      sources: { bg: { width: 640, height: 360, hasAudio: false }, aud: { durationSeconds: 3.018, hasAudio: true } },
      textLayers: [],
      blackImagePath: files["red16x9.png"],
      lastFrames: {},
    });
    const audioTrack = jy.spec.tracks.find((track) => track.type === "audio");
    expect(audioTrack?.items[0]?.duration).toBe(3);
    expect(jy.differences.find((d) => d.code === "audioShort")).toBeUndefined();
  }, 60_000);
});
