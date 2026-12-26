// 抽取折行函数前后，同一批字幕画出来的行和像素是否一样。
//   node_modules/.bin/tsx docs/evidence/2026-12-27-jianying-caption-wrap/wrap-unchanged.mjs <输出.json>
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const bundle = createRequire(require.resolve("tsx/package.json"))("esbuild").buildSync({
  entryPoints: [path.resolve(here, "../../../src/workbench/export/textOverlayPng.ts")],
  bundle: true, write: false, format: "iife", globalName: "nomiText", platform: "browser",
}).outputFiles[0].text;

const CASES = [
  ["短句", { text: "她回头" }],
  ["31 字长句", { text: "门开着，地是湿的——她站了很久，才发现柜台后面那张收据。" }],
  ["中英混排", { text: "第 3 天 the receipt 还在柜台后面，她 did not notice it until closing time 那一刻" }],
  ["带换行符", { text: "凌晨两点，没有客人。\n\n她把灯一盏一盏关掉，然后在门口站了很久很久，才想起那张收据。" }],
  ["窄框", { text: "门开着，地是湿的——supercalifragilisticexpialidocious 她站了很久", scale: 0.3 }],
  ["标题卡", { text: "雨夜里的最后一班车，和一张没有人认领的收据", style: "title" }],
  ["只有空白", { text: "   " }],
];
const browser = await chromium.launch();
const results = [];
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle });
  for (const [width, height] of [[1920, 1080], [1080, 1920]]) {
    for (const [label, extra] of CASES) {
      const out = await page.evaluate(({ clip, width, height }) => {
        const drawn = [];
        const original = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (line, ...rest) { drawn.push(line); return original.call(this, line, ...rest); };
        const canvas = window.nomiText.drawTextOverlay(clip, width, height);
        CanvasRenderingContext2D.prototype.fillText = original;
        return { lines: drawn, png: canvas ? canvas.toDataURL("image/png") : "" };
      }, { clip: { id: "c", style: "caption", startFrame: 0, endFrame: 30, ...extra }, width, height });
      results.push({ case: `${label} ${width}x${height}`, lines: out.lines, png: createHash("sha256").update(out.png).digest("hex").slice(0, 16) });
    }
  }
} finally {
  await browser.close();
}
fs.writeFileSync(process.argv[2], `${JSON.stringify(results, null, 1)}\n`);
for (const row of results) console.log(`${row.case} | ${row.lines.length} 行 | ${row.png} | ${row.lines.join(" ∥ ")}`);
