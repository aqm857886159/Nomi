// 取景基础公式（唯一真相源）：清洗、缩放夹取 [0.25, 4]、目标矩形与可见占比。
// 预览（src/workbench/timeline/clipFraming.ts）、MP4 导出（exportSegmentPlan.ts / ffmpegFiltergraph.ts）、
// 剪映草稿（jianyingSpec.ts）与看片检测（filmFindings.ts）共用同一套算法，不再各自抄写。
import { FRAMING_SCALE_MAX, FRAMING_SCALE_MIN } from "../agentCapabilities/timelineVisuals";

export type ClipFit = "contain" | "cover";

export type ClipFraming = {
  /** contain=适应（整画面内缩、留白边）/ cover=填充（铺满、裁边）。基准 fit。 */
  fit: ClipFit;
  /** 在基准 fit 之上的额外缩放倍数（1 = 原样）。绕中心缩放。 */
  scale: number;
  /** 平移：帧宽的归一化分数（非像素，正=右）。stage 尺寸≠导出分辨率，钉死像素会跨分辨率漂移。 */
  offsetX: number;
  /** 平移：帧高的归一化分数（正=下）。 */
  offsetY: number;
};

export type FramedRect = { x: number; y: number; width: number; height: number };

export const DEFAULT_CLIP_FRAMING: ClipFraming = { fit: "contain", scale: 1, offsetX: 0, offsetY: 0 };

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function clampFramingScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(FRAMING_SCALE_MIN, Math.min(FRAMING_SCALE_MAX, value));
}

/** 缺的补默认，大小收进 [0.25, 4]。可接受部分取景或导出清单的 raw transform 对象。 */
export function cleanFraming(framing: Partial<ClipFraming> | Record<string, unknown> | null | undefined): ClipFraming {
  if (!framing || typeof framing !== "object") return { ...DEFAULT_CLIP_FRAMING };
  const raw = framing as Record<string, unknown>;
  return {
    fit: raw.fit === "cover" ? "cover" : "contain",
    scale: clampFramingScale(finiteOr(raw.scale, DEFAULT_CLIP_FRAMING.scale)),
    offsetX: finiteOr(raw.offsetX, DEFAULT_CLIP_FRAMING.offsetX),
    offsetY: finiteOr(raw.offsetY, DEFAULT_CLIP_FRAMING.offsetY),
  };
}

export function isSimpleFraming(framing: ClipFraming): boolean {
  return framing.scale === 1 && framing.offsetX === 0 && framing.offsetY === 0;
}

/**
 * 把源 sourceW×sourceH 按 framing 摆进帧 frameW×frameH，返回目标矩形（可超出帧边，由调用方裁切）。
 * factor = (contain? min : max)(frameW/sw, frameH/sh) × scale；居中后加 offset（帧尺寸的分数）。
 */
export function computeFramedRect(
  framing: ClipFraming,
  frameW: number,
  frameH: number,
  sourceW: number,
  sourceH: number,
): FramedRect {
  if (sourceW <= 0 || sourceH <= 0 || frameW <= 0 || frameH <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const fitFactor = framing.fit === "cover"
    ? Math.max(frameW / sourceW, frameH / sourceH)
    : Math.min(frameW / sourceW, frameH / sourceH);
  const factor = fitFactor * framing.scale;
  const width = sourceW * factor;
  const height = sourceH * factor;
  const x = (frameW - width) / 2 + framing.offsetX * frameW;
  const y = (frameH - height) / 2 + framing.offsetY * frameH;
  return { x, y, width, height };
}

/** 画面实际铺住目标画幅的面积占比（0..1），包含缩放与偏移导致的露边。 */
export function framedVisibleFraction(
  framing: ClipFraming,
  frameW: number,
  frameH: number,
  sourceW: number,
  sourceH: number,
): number {
  if (frameW <= 0 || frameH <= 0 || sourceW <= 0 || sourceH <= 0) return 0;
  const rect = computeFramedRect(framing, frameW, frameH, sourceW, sourceH);
  const visibleW = Math.max(0, Math.min(frameW, rect.x + rect.width) - Math.max(0, rect.x));
  const visibleH = Math.max(0, Math.min(frameH, rect.y + rect.height) - Math.max(0, rect.y));
  return (visibleW * visibleH) / (frameW * frameH);
}
