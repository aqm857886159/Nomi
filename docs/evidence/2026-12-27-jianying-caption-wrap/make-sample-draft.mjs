// 造一份剪映试片草稿：同几句长字幕（开头带编号），每种换行写法一条，打开剪映看哪种对。只用一次的探针，不进产品。
//
//   node_modules/.bin/tsx docs/evidence/2026-12-27-jianying-caption-wrap/make-sample-draft.mjs            → 写到新建的临时文件夹
//   node_modules/.bin/tsx docs/evidence/2026-12-27-jianying-caption-wrap/make-sample-draft.mjs <草稿文件夹> → 写到你给的文件夹
//
// 草稿里的素材是绝对路径，造完别搬：要在剪映里看，就直接把剪映的草稿文件夹当参数。同名草稿已在就报错，不覆盖。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

import { resolveFfmpegPath } from "../../../electron/export/ffmpegRunner";
import { capcutCompileRunner, createStaging, publishDraft } from "../../../electron/export/jianying/jianyingDraft";
import { buildJianyingSpec } from "../../../electron/export/jianying/jianyingSpec";
import { resolveFfprobePath } from "../../../electron/export/mediaProbe";

const NAME = "Nomi试片丁-字幕换行-可删";
const [WIDTH, HEIGHT, FPS, EACH] = [1920, 1080, 30, 90];
const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const SENTENCES = [
  { kind: "中文长句", text: "门开着，地是湿的——她站了很久，才发现柜台后面那张收据。" },
  { kind: "英文长句", text: "She stood in the doorway for a long while before she noticed the receipt left behind the counter." },
  { kind: "手动换行", text: "凌晨两点，没有客人。\n她把灯一盏一盏关掉，然后在门口站了很久很久，才想起那张收据。" },
];
// 现状 = capcut-cli 写死的值：type text、force false、fixed -1、line_max_width 0.82。
const VARIANTS = [
  { id: "现状" },
  { id: "甲 写死换行符", breaks: true },
  { id: "乙1 force", force: true },
  { id: "乙2 force+按Nomi内宽", force: true, innerRatio: true },
  { id: "乙3 subtitle", type: "subtitle" },
  { id: "乙4 fixed", fixed: true },
  { id: "乙5 force+fixed", force: true, fixed: true },
  { id: "乙6 subtitle+force", type: "subtitle", force: true },
  { id: "乙7 subtitle+fixed", type: "subtitle", fixed: true },
  { id: "乙8 subtitle+force+fixed", type: "subtitle", force: true, fixed: true },
];

const cases = SENTENCES.flatMap((sentence) => VARIANTS.map((variant) => ({ sentence, variant })))
  .map((entry, index) => ({ ...entry, number: String(index + 1).padStart(2, "0") }));

/**
 * 断行只量一遍：在无窗口的 Chromium 里跑成片画字幕的原码，行和内宽都问它要。
 */
async function layoutAsNomi() {
  const esbuild = createRequire(require.resolve("tsx/package.json"))("esbuild");
  const bundle = esbuild.buildSync({
    stdin: {
      contents: "export * from './textOverlayPng'; export { textBoxWrapWidthPx } from '../timeline/textOverlayCanvas'",
      resolveDir: path.resolve(here, "../../../src/workbench/export"), loader: "ts",
    },
    bundle: true, write: false, format: "iife", globalName: "nomiText", platform: "browser",
  }).outputFiles[0].text;
  const timeline = {
    textClips: cases.map(({ number, sentence }, index) => ({
      id: number, text: `${number}｜${sentence.text}`, style: "caption", startFrame: index * EACH, endFrame: (index + 1) * EACH,
    })),
  };
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: bundle });
    return await page.evaluate(({ timeline, width, height }) => window.nomiText.layoutTextOverlays(timeline, width, height)
      .map((layout) => ({
        ...layout,
        lines: window.nomiText.measureTextOverlayLines(layout),
        innerPx: window.nomiText.textBoxWrapWidthPx(layout.box),
      })), { timeline, width: WIDTH, height: HEIGHT });
  } finally {
    await browser.close();
  }
}

/** 把各写法的字段写进真 compile 出来的草稿（capcut-cli 的清单表达不了 type / force）。 */
function patchTexts(draftDir, laid) {
  for (const file of fs.readdirSync(draftDir, { recursive: true }).map((name) => path.join(draftDir, String(name)))) {
    if (!file.endsWith(".json") || !fs.statSync(file).isFile()) continue;
    const json = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!json?.materials?.texts?.length) continue;
    for (const material of json.materials.texts) {
      const number = JSON.parse(material.content).text.slice(0, 2);
      const index = cases.findIndex((entry) => entry.number === number);
      const { variant } = cases[index];
      const { innerPx } = laid[index];
      if (variant.type) material.type = variant.type;
      if (variant.force) material.force_apply_line_max_width = true;
      if (variant.innerRatio) material.line_max_width = Math.round((innerPx / WIDTH) * 1000) / 1000;
      if (variant.fixed) material.fixed_width = Math.round(innerPx);
    }
    fs.writeFileSync(file, JSON.stringify(json));
  }
}

const target = process.argv[2];
const draftsDir = target ? path.resolve(target) : path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-caption-wrap-")), "drafts");
if (!target) fs.mkdirSync(draftsDir);
if (!fs.statSync(draftsDir).isDirectory()) throw new Error(`不是文件夹：${draftsDir}`);

const laid = await layoutAsNomi();
const staging = await createStaging(draftsDir);
try {
  const background = path.join(staging, "nomi-gray.png");
  execFileSync(resolveFfmpegPath(), ["-loglevel", "error", "-f", "lavfi", "-i", `color=c=0x444444:s=${WIDTH}x${HEIGHT}`, "-frames:v", "1", background]);
  const durationFrames = cases.length * EACH;
  const manifest = {
    version: 1, projectId: "probe", createdAt: new Date().toISOString(),
    timeline: {
      fps: FPS, durationFrames, range: { startFrame: 0, endFrame: durationFrames },
      tracks: [{ id: "image", type: "image", clips: [{ id: "bg", assetId: "bg", startFrame: 0, endFrame: durationFrames }] }],
    },
    profile: { width: WIDTH, height: HEIGHT },
    assets: { bg: { id: "bg", kind: "image", absolutePath: background } },
  };
  const textLayers = laid.map(({ clip, box, lines }, index) => ({
    id: clip.id, startFrame: clip.startFrame, endFrame: clip.endFrame,
    text: cases[index].variant.breaks ? lines.join("\n") : clip.text,
    lines,
    box,
  }));
  const { spec } = buildJianyingSpec({ name: NAME, manifest, sources: { bg: { width: WIDTH, height: HEIGHT, hasAudio: false } }, textLayers, blackImagePath: background });
  const compile = capcutCompileRunner({
    execPath: process.execPath,
    cliPath: path.join(path.dirname(require.resolve("capcut-cli/package.json")), "dist/index.js"),
    ffprobePath: resolveFfprobePath(),
  });
  const draft = await publishDraft({
    staging, draftsDir, name: NAME, spec, signal: new AbortController().signal,
    compile: async (input) => { await compile(input); patchTexts(input.outDir, laid); },
  });

  // 从造出来的草稿里读回来打表：每种写法真的写进去了，才好说「剪映里看着一样 = 这个字段没用」。
  const written = JSON.parse(fs.readFileSync(path.join(draft, "draft_info.json"), "utf8")).materials.texts
    .map((material) => ({ material, content: JSON.parse(material.content) }));
  console.log("编号 | 时间 | 句子 | 写法 | Nomi 里这一条画成（∥ 分行） | type | force | line_max_width | fixed_width | range | 文字（↵=换行符）");
  cases.forEach(({ number, sentence, variant }, index) => {
    const { material, content } = written.find((entry) => entry.content.text.startsWith(`${number}｜`));
    console.log([number, `${index * (EACH / FPS)}s`, sentence.kind, variant.id, laid[index].lines.join(" ∥ "), material.type,
      material.force_apply_line_max_width, material.line_max_width, material.fixed_width, content.styles[0].range.join("-"),
      content.text.replaceAll("\n", "↵")].join(" | "));
  });
  console.log("\n对照时看这一条自己那一格的分行：编号宽窄不同，同一句在不同编号下可能差一个字。");
  console.log(`\n草稿：${draft}`);
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}
