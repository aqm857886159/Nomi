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
import type { NomiRenderManifestV1 } from "./exportManifest";
import { buildRenderManifestRequest } from "../../src/workbench/export/renderManifest";
import type { LocalTimeline } from "../../src/workbench/export/timelineMedia";
import type { TimelineClip, TimelineState } from "../../src/workbench/timeline/timelineTypes";

const W = 320;
const H = 180;
const FPS = 30;
const SAMPLE_FRAMES = [0, 10, 19, 20, 22, 25, 27, 29, 30, 35];
const MAX_CHANNEL_DIFF = 5;

const ffmpegPath = resolveFfmpegPath();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-preview-export-parity-"));

function ffmpeg(args: string[], input?: Buffer): Buffer {
  const res = spawnSync(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    cwd: root,
    input,
    maxBuffer: 128 * 1024 * 1024,
  });
  expect(res.status, String(res.stderr)).toBe(0);
  return res.stdout;
}

function makeColorPng(name: string, hex: string, w: number, h: number): string {
  const file = path.join(root, `${name}.png`);
  ffmpeg(["-f", "lavfi", "-i", `color=0x${hex}:size=${w}x${h}`, "-frames:v", "1", file]);
  return file;
}

function decodePngRgb(png: Buffer): Buffer {
  return ffmpeg(["-f", "image2pipe", "-vcodec", "png", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], png);
}

function pixelAt(rgbFrame: Buffer, x: number, y: number): [number, number, number] {
  const i = (y * W + x) * 3;
  return [rgbFrame[i], rgbFrame[i + 1], rgbFrame[i + 2]];
}

function expectRgbClose(actual: [number, number, number], expected: [number, number, number], label: string): void {
  const maxDiff = Math.max(
    Math.abs(actual[0] - expected[0]),
    Math.abs(actual[1] - expected[1]),
    Math.abs(actual[2] - expected[2]),
  );
  expect(maxDiff, `${label}: actual=${actual.join(",")} expected=${expected.join(",")}`).toBeLessThanOrEqual(MAX_CHANNEL_DIFF);
}

function makeClip(id: string, assetKey: string, startFrame: number, endFrame: number, width: number, height: number): TimelineClip {
  return {
    id,
    type: "image",
    sourceNodeId: assetKey,
    label: id,
    url: `http://localhost/assets/${assetKey}.png`,
    startFrame,
    endFrame,
    frameCount: endFrame - startFrame,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
    sourceAspectRatio: width / height,
    framings: { "16:9": { fit: "contain", scale: 1, offsetX: 0, offsetY: 0 } },
  };
}

describe("预览、导出与联系表逐帧像素一致", () => {
  let browser: Browser;
  let page: Page;
  let assetFiles: Record<string, string>;

  function makeManifest(timeline: TimelineState): NomiRenderManifestV1 {
    const req = buildRenderManifestRequest({
      projectId: "parity",
      timeline: timeline as LocalTimeline,
      aspectRatio: "16:9",
      resolution: "720p",
      quality: "high",
      preset: "publish",
    });
    const assets = Object.fromEntries(
      Object.entries(req.assets).map(([id, asset]) => [id, { id, kind: asset.kind, absolutePath: assetFiles[id] }]),
    );
    return { ...req, profile: { ...req.profile, width: W, height: H, fps: FPS }, assets } as NomiRenderManifestV1;
  }

  function exportFullFrames(manifest: NomiRenderManifestV1, name: string): Buffer[] {
    const plan = compileFfmpegFiltergraph({ manifest });
    const outMp4 = path.join(root, `${name}.mp4`);
    fs.writeFileSync(path.join(root, "filtergraph.txt"), plan.filterComplex);
    ffmpeg(buildFilmMp4Args({ plan, profile: manifest.profile, outputPath: outMp4 }));
    const raw = ffmpeg(["-i", outMp4, "-fps_mode", "passthrough", "-vf", "format=rgb24", "-f", "rawvideo", "pipe:1"]);
    const frameSize = W * H * 3;
    return Array.from({ length: raw.length / frameSize }, (_, i) => raw.subarray(i * frameSize, (i + 1) * frameSize));
  }

  function exportSheetFrames(manifest: NomiRenderManifestV1, frames: number[]): Buffer[] {
    const plan = compileFfmpegFiltergraph({ manifest, frames });
    const raw = ffmpeg([
      "-filter_complex_threads", "2", "-copyts", "-start_at_zero",
      ...plan.inputs.flatMap((each) => ["-threads", "2", ...each.inputArgs, "-i", each.path]),
      "-filter_complex", `${plan.filterComplex};${plan.videoOutputLabel}format=rgb24[sheetrgb]`,
      "-map", "[sheetrgb]", "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1",
    ]);
    const frameSize = W * H * 3;
    return frames.map((_, i) => raw.subarray(i * frameSize, (i + 1) * frameSize));
  }

  async function renderPreviewFrames(timeline: TimelineState, frames: number[]): Promise<Buffer[]> {
    const out: Buffer[] = [];
    await page.evaluate((tl) => {
      (window as unknown as { setTimeline: (t: TimelineState) => void }).setTimeline(tl);
    }, timeline);
    for (const frame of frames) {
      await page.evaluate(async (f) => {
        await (window as unknown as { showFrame: (frame: number) => Promise<void> }).showFrame(f);
      }, frame);
      out.push(decodePngRgb(await page.locator("#stage").screenshot({ type: "png" })));
    }
    return out;
  }

  beforeAll(async () => {
    assetFiles = {
      green: makeColorPng("green", "00ff00", W, H),
      redNarrow: makeColorPng("redNarrow", "ff0000", 100, H),
      blueNarrow: makeColorPng("blueNarrow", "0000ff", 100, H),
      redFull: makeColorPng("redFull", "ff0000", W, H),
      blueFull: makeColorPng("blueFull", "0000ff", W, H),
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
      const root = createRoot(document.getElementById('root'))
      let planner = null
      window.setTimeline = (tl) => { planner = createPreviewVideoStagePlanner(tl) }
      window.showFrame = async (frame) => {
        const plan = planner(frame, false)
        flushSync(() => {
          root.render(
            <div id="stage" style={{ position: 'relative', width: 320, height: 180, backgroundColor: 'black', overflow: 'hidden' }}>
              <PreviewVideoStage
                plan={plan}
                aspectRatio="16:9"
                fps={30}
                seekEpoch={0}
                stageSize={{ width: 320, height: 180 }}
                volume={1}
                muted={true}
                onPlaybackStop={() => {}}
                onPlaybackResume={() => {}}
              />
            </div>
          )
        })
        const imgs = Array.from(document.querySelectorAll('img'))
        await Promise.all(imgs.map((img) => img.complete ? img.decode().catch(() => {}) : new Promise((r) => { img.onload = r; img.onerror = r })))
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      }
    `);
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: 1 });
    await page.route("http://localhost/assets/*.png", (route) => {
      const name = path.basename(route.request().url(), ".png");
      const file = assetFiles[name];
      return file ? route.fulfill({ contentType: "image/png", body: fs.readFileSync(file) }) : route.abort();
    });
    await openProductPage(page, { styles: [css.css], scripts: [script] });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("主行下垫背景层加叠化或淡黑转场，预览与导出每一帧都透出绿色背景且画面一致", async () => {
    for (const type of ["dissolve", "fade"] as const) {
      const timeline: TimelineState = {
        version: 1, fps: FPS, scale: 1, playheadFrame: 0, textClips: [],
        tracks: [
          { id: "underTrack", type: "visual", label: "Under", clips: [makeClip("bg", "green", 0, 40, W, H)] },
          { id: "videoTrack", type: "visual", label: "Main", clips: [makeClip("red", "redNarrow", 0, 20, 100, H), makeClip("blue", "blueNarrow", 20, 40, 100, H)] },
        ],
        transitions: [{ fromClipId: "red", toClipId: "blue", type, durationFrames: 10 }],
      };
      const preview = await renderPreviewFrames(timeline, SAMPLE_FRAMES);
      const exported = exportFullFrames(makeManifest(timeline), `bug1-${type}`);

      SAMPLE_FRAMES.forEach((frame, i) => {
        const pCorner = pixelAt(preview[i], 20, 20);
        const eCorner = pixelAt(exported[frame], 20, 20);
        expectRgbClose(pCorner, eCorner, `bug1-${type} frame ${frame} corner`);
        expect(pCorner[1], `bug1-${type} frame ${frame} preview corner should stay green`).toBeGreaterThan(240);
        expect(eCorner[1], `bug1-${type} frame ${frame} export corner should stay green`).toBeGreaterThan(240);
        expectRgbClose(pixelAt(preview[i], 160, 90), pixelAt(exported[frame], 160, 90), `bug1-${type} frame ${frame} center`);
      });
    }
  }, 60_000);

  it("上层轨加叠化（片段数组倒序存放）时，联系表抽帧与预览、整片导出逐帧一致，不退化成硬切", async () => {
    const timeline: TimelineState = {
      version: 1, fps: FPS, scale: 1, playheadFrame: 0, textClips: [],
      tracks: [
        { id: "videoTrack", type: "visual", label: "Main", clips: [makeClip("bg", "green", 0, 40, W, H)] },
        // 故意倒序存放 [blue, red]，确保相邻与转场按时间顺序而非数组下标判定
        { id: "videoTrack-2", type: "visual", label: "Over", clips: [makeClip("blue", "blueNarrow", 20, 40, 100, H), makeClip("red", "redNarrow", 0, 20, 100, H)] },
      ],
      transitions: [{ fromClipId: "red", toClipId: "blue", type: "dissolve", durationFrames: 10 }],
    };
    const manifest = makeManifest(timeline);
    const preview = await renderPreviewFrames(timeline, SAMPLE_FRAMES);
    const exported = exportFullFrames(manifest, "bug3");
    const sheet = exportSheetFrames(manifest, SAMPLE_FRAMES);

    SAMPLE_FRAMES.forEach((frame, i) => {
      expectRgbClose(pixelAt(sheet[i], 160, 90), pixelAt(exported[frame], 160, 90), `bug3 frame ${frame} sheet vs export center`);
      expectRgbClose(pixelAt(sheet[i], 160, 90), pixelAt(preview[i], 160, 90), `bug3 frame ${frame} sheet vs preview center`);
      expectRgbClose(pixelAt(sheet[i], 20, 20), pixelAt(preview[i], 20, 20), `bug3 frame ${frame} sheet vs preview corner`);
    });
    const mid = pixelAt(sheet[SAMPLE_FRAMES.indexOf(25)], 160, 90);
    expect(mid[0]).toBeGreaterThan(100);
    expect(mid[2]).toBeGreaterThan(100);
  }, 60_000);

  it("同轨中间夹着重叠段时，预览、导出与联系表都保留首尾相接的叠化，叠着的那段照旧盖在上面", async () => {
    const timeline: TimelineState = {
      version: 1, fps: FPS, scale: 1, playheadFrame: 0, textClips: [],
      tracks: [
        {
          id: "videoTrack", type: "visual", label: "Main",
          clips: [
            makeClip("a", "redFull", 0, 20, W, H),
            makeClip("b", "green", 5, 15, W, H),
            makeClip("c", "blueFull", 20, 40, W, H),
          ],
        },
      ],
      transitions: [{ fromClipId: "a", toClipId: "c", type: "dissolve", durationFrames: 10 }],
    };
    const manifest = makeManifest(timeline);
    const preview = await renderPreviewFrames(timeline, SAMPLE_FRAMES);
    const exported = exportFullFrames(manifest, "bug7");
    const sheet = exportSheetFrames(manifest, SAMPLE_FRAMES);

    SAMPLE_FRAMES.forEach((frame, i) => {
      expectRgbClose(pixelAt(preview[i], 160, 90), pixelAt(exported[frame], 160, 90), `bug7 frame ${frame} preview vs export`);
      expectRgbClose(pixelAt(sheet[i], 160, 90), pixelAt(exported[frame], 160, 90), `bug7 frame ${frame} sheet vs export`);
    });
    // 第 10 帧叠着的绿段照旧盖在上面；第 25 帧三端均处于红→蓝叠化中点
    expect(pixelAt(preview[SAMPLE_FRAMES.indexOf(10)], 160, 90)[1]).toBeGreaterThan(240);
    expect(pixelAt(exported[10], 160, 90)[1]).toBeGreaterThan(240);
    for (const [label, px] of [
      ["preview", pixelAt(preview[SAMPLE_FRAMES.indexOf(25)], 160, 90)],
      ["export", pixelAt(exported[25], 160, 90)],
      ["sheet", pixelAt(sheet[SAMPLE_FRAMES.indexOf(25)], 160, 90)],
    ] as const) {
      expect(px[0], `bug7 mid ${label} red`).toBeGreaterThan(100);
      expect(px[2], `bug7 mid ${label} blue`).toBeGreaterThan(100);
    }
  }, 60_000);
});
