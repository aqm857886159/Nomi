// 文字叠加链（字幕 / 标题卡）。从 ffmpegFiltergraph.ts 拆出来的一块：
// 视觉链、过渡链、音频链各管各的，文字链的特殊之处是它的输入不来自时间轴素材，
// 而是渲染好的全画幅透明 PNG —— 也正是 2026-09-21 那条「导出慢几十倍」的根因所在。

import { BT709_SETPARAMS, buildTextOverlayColorFilter } from "./colorNormalize";
import {
  FfmpegFiltergraphError,
  placeOnTimeline,
  type FfmpegFiltergraphPlanInput,
} from "./ffmpegGraphPrimitives";

/** 字幕/标题卡叠加：已渲染成全画幅透明 PNG 的文件（渲染时才写进工作目录，这里是相对它的名字）+ 可见区间。 */
export type FfmpegTextOverlayInput = {
  path: string;
  startFrame: number;
  endFrame: number;
};

/**
 * 每条 overlay PNG 作为新输入，只读一次：先单帧转为 BT.709 `yuva420p`（消除默认 BT.601 偏移且不重复转克隆帧），
 * 再由 `placeOnTimeline` 停住并落到 [startFrame, endFrame)，和预览 `resolveActiveTextClipsAtFrame` 同一批帧。
 * PNG 是全画幅透明 → overlay=0:0 对齐。接在视觉链尾（最上层）。返回新增滤镜行 + 输入 + 最终视频 label。
 */
export function buildTextOverlayGraph(
  textOverlays: FfmpegTextOverlayInput[],
  assetInputCount: number,
  baseVideoLabel: string,
  fps: number,
  pixelFormat: string,
): { filters: string[]; inputs: FfmpegFiltergraphPlanInput[]; videoLabel: string } {
  const filters: string[] = [];
  const inputs: FfmpegFiltergraphPlanInput[] = [];
  let label = baseVideoLabel;
  textOverlays.forEach((overlay, index) => {
    if (
      !Number.isFinite(overlay.startFrame)
      || !Number.isFinite(overlay.endFrame)
      || overlay.endFrame <= overlay.startFrame
    ) {
      throw new FfmpegFiltergraphError(
        "invalid_manifest",
        `Text overlay ${index} needs endFrame > startFrame, got ${overlay.startFrame}..${overlay.endFrame}`,
      );
    }
    const inputIndex = assetInputCount + index;
    inputs.push({ assetId: `text_overlay_${index}`, path: overlay.path, kind: "image", inputArgs: [] });
    const colorLabel = `vtxtcolor${index}`;
    const placedLabel = `vtxtsrc${index}`;
    filters.push(`[${inputIndex}:v]${buildTextOverlayColorFilter()}[${colorLabel}]`);
    filters.push(placeOnTimeline(overlay, `[${colorLabel}]`, fps, placedLabel));
    const isLast = index === textOverlays.length - 1;
    const out = isLast ? "voutfinal" : `vtxt${index}`;
    const formatSuffix = isLast ? `,format=${pixelFormat},${BT709_SETPARAMS}` : "";
    filters.push(`[${label}][${placedLabel}]overlay=0:0:eof_action=pass${formatSuffix}[${out}]`);
    label = out;
  });
  return { filters, inputs, videoLabel: `[${label}]` };
}
