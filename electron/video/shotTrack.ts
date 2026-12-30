/**
 * 帧特征轨：把解码出来的 RGB24 小图流式汇总成颜色直方图距离、亮度像素差、变化像素占比与灰度缩略图。
 *
 * Derived from rea-video (`rea_video/shots.py` and `rea_video/media.py`),
 * Copyright 2026 JuneYaooo, licensed under the Apache License, Version 2.0
 * (http://www.apache.org/licenses/LICENSE-2.0).
 * Modified for Nomi: ported from Python/OpenCV to pure TypeScript typed arrays
 * with streaming RGB24 frame ingestion (no Python or OpenCV runtime).
 */

export const THUMB_WIDTH = 96;
/** 画面标准差低于此值视为纯色卡/单色底板，改按 RGB 通道最大差统计变化像素。 */
export const FLAT_STD = 8.0;
const HIST_BINS = 16 * 4 * 4;

export type FrameTrack = {
  width: number;
  height: number;
  fps: number;
  n: number;
  /** 相邻帧 HSV [16,4,4] 直方图的 Bhattacharyya 距离（0..1）。 */
  histDist: Float32Array;
  /** 相邻帧灰度缩略图的平均绝对差 / 255（0..1）。 */
  pixDiff: Float32Array;
  /** 明显变化的像素占比（0..1）。 */
  changed: Float32Array;
  /** 每帧平均亮度（0..255）。 */
  luma: Float32Array;
  /** 灰度缩略图（uint8，用于闪光回弹、叠化、划像与渐进转场校验）。 */
  thumbs: Uint8Array[];
  duration: number;
};

/**
 * 计算缩放后的小图尺寸（偶数宽高，最小 2×2），与 ffmpeg `scale=w:h:flags=area` 一致。
 */
export function scaledThumbSize(
  width?: number,
  height?: number,
  maxWidth = THUMB_WIDTH,
): { width: number; height: number } {
  const hasSource = typeof width === "number" && Number.isFinite(width) && width > 0
    && typeof height === "number" && Number.isFinite(height) && height > 0;
  const srcW = hasSource ? width : 16;
  const srcH = hasSource ? height : 9;
  let w = hasSource ? Math.min(maxWidth, Math.floor(srcW)) : maxWidth;
  w = Math.max(2, w - (w % 2));
  let h = Math.round((srcH * w) / srcW);
  h -= h % 2;
  return { width: w, height: Math.max(2, h) };
}

/**
 * OpenCV 兼容的 RGB24 → HSV [16, 4, 4] L1 归一化直方图（H ∈ [0,180), S/V ∈ [0,256)）。
 */
export function computeHsvHist(rgb: Uint8Array, pixelCount: number): Float32Array {
  const hist = new Float32Array(HIST_BINS);
  if (pixelCount <= 0) return hist;
  for (let i = 0, p = 0; p < pixelCount; p += 1, i += 3) {
    const r = rgb[i];
    const g = rgb[i + 1];
    const b = rgb[i + 2];
    const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const diff = max - min;
    const s = max === 0 ? 0 : Math.round((255 * diff) / max);
    let h = 0;
    if (diff !== 0) {
      if (max === r) h = (30 * (g - b)) / diff;
      else if (max === g) h = 60 + (30 * (b - r)) / diff;
      else h = 120 + (30 * (r - g)) / diff;
      if (h < 0) h += 180;
    }
    let hByte = Math.round(h);
    if (hByte >= 180) hByte = 0;
    const hb = Math.min(15, Math.floor((hByte * 16) / 180));
    const sb = s >> 6;
    const vb = max >> 6;
    hist[(hb << 4) | (sb << 2) | vb] += 1;
  }
  const inv = 1 / pixelCount;
  for (let k = 0; k < HIST_BINS; k += 1) hist[k] *= inv;
  return hist;
}

/** OpenCV `HISTCMP_BHATTACHARYYA`（两条 L1 归一化直方图之间的距离，0..1）。 */
export function bhattacharyyaDistance(a: Float32Array, b: Float32Array): number {
  let bc = 0;
  for (let k = 0; k < HIST_BINS; k += 1) {
    const prod = a[k] * b[k];
    if (prod > 0) bc += Math.sqrt(prod);
  }
  return Math.sqrt(Math.max(0, 1 - bc));
}

function grayStats(gray: Uint8Array): { mean: number; std: number } {
  const n = gray.length;
  if (n === 0) return { mean: 0, std: 0 };
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += gray[i];
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i += 1) {
    const d = gray[i] - mean;
    sq += d * d;
  }
  return { mean, std: Math.sqrt(sq / n) };
}

// 预留原灰度图和裁边副本，另给渐变小图、时间戳和特征列每帧 2 KiB。
// 预算只管检测用帧轨，不代表整个进程的 RSS。长片先缩小分析图，不能跳帧导致联系表错位。
const TRACK_BUDGET_BYTES = 512 * 1024 * 1024;
const MIN_ANALYSIS_WIDTH = 32;

export function planShotTrack(sourceWidth?: number, sourceHeight?: number, expectedFrames = 0) {
  let bound = THUMB_WIDTH;
  for (;;) {
    const { width, height } = scaledThumbSize(sourceWidth, sourceHeight, bound);
    const maxFrames = Math.floor(TRACK_BUDGET_BYTES / (2 * width * height + 2048));
    if (maxFrames >= expectedFrames || bound <= MIN_ANALYSIS_WIDTH) return { width, height, maxFrames };
    bound -= 2;
  }
}

export type FrameTrackBuilder = {
  pushRgbFrame: (rgb: Uint8Array) => void;
  finish: () => FrameTrack;
};

/**
 * 流式构建 FrameTrack：每来一帧 RGB24 当场算完特征，只留单通道灰度小图，不把全片 RGB 攒在内存里。
 */
export function createFrameTrackBuilder(
  width: number,
  height: number,
  fps: number,
  duration: number,
): FrameTrackBuilder {
  const pixelCount = width * height;
  const histD: number[] = [];
  const pixD: number[] = [];
  const chg: number[] = [];
  const luma: number[] = [];
  const thumbs: Uint8Array[] = [];

  let prevHist: Float32Array | null = null;
  let prevGray: Uint8Array | null = null;
  let prevRgb: Uint8Array | null = null;
  let prevStd = 0;

  return {
    pushRgbFrame(rgb: Uint8Array): void {
      const gray = new Uint8Array(pixelCount);
      for (let i = 0, p = 0; p < pixelCount; p += 1, i += 3) {
        gray[p] = Math.round(0.299 * rgb[i] + 0.587 * rgb[i + 1] + 0.114 * rgb[i + 2]);
      }
      const { mean, std } = grayStats(gray);
      const hist = computeHsvHist(rgb, pixelCount);
      if (prevHist === null || prevGray === null || prevRgb === null) {
        histD.push(0);
        pixD.push(0);
        chg.push(0);
      } else {
        let diffSum = 0;
        const thr = Math.max(6.0, 0.35 * Math.min(std, prevStd));
        let changedCount = 0;
        const useColor = std < FLAT_STD || prevStd < FLAT_STD;
        if (useColor) {
          for (let i = 0, p = 0; p < pixelCount; p += 1, i += 3) {
            diffSum += Math.abs(gray[p] - prevGray[p]);
            const dr = Math.abs(rgb[i] - prevRgb[i]);
            const dg = Math.abs(rgb[i + 1] - prevRgb[i + 1]);
            const db = Math.abs(rgb[i + 2] - prevRgb[i + 2]);
            const dc = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
            if (dc > thr) changedCount += 1;
          }
        } else {
          for (let p = 0; p < pixelCount; p += 1) {
            const d = Math.abs(gray[p] - prevGray[p]);
            diffSum += d;
            if (d > thr) changedCount += 1;
          }
        }
        histD.push(bhattacharyyaDistance(prevHist, hist));
        pixD.push(diffSum / (pixelCount * 255));
        chg.push(changedCount / pixelCount);
      }
      luma.push(mean);
      thumbs.push(gray);
      prevHist = hist;
      prevGray = gray;
      prevStd = std;
      if (!prevRgb) prevRgb = new Uint8Array(pixelCount * 3);
      prevRgb.set(rgb.subarray(0, pixelCount * 3));
    },

    finish(): FrameTrack {
      const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
      const n = luma.length;
      const resolvedDuration = Number.isFinite(duration) && duration > 0 ? duration : n / safeFps;
      return {
        width,
        height,
        fps: safeFps,
        n,
        histDist: Float32Array.from(histD),
        pixDiff: Float32Array.from(pixD),
        changed: Float32Array.from(chg),
        luma: Float32Array.from(luma),
        thumbs,
        duration: resolvedDuration,
      };
    },
  };
}
