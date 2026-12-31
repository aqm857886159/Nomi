/**
 * 镜头切点检测内核：综合颜色直方图距离、亮度像素差与局部中位数基线，
 * 抑制快摇/闪光/频闪带来的误切，并补齐黑/白场淡入淡出、慢叠化、划像与渐进转场。
 *
 * Derived from rea-video (`rea_video/shots.py`),
 * Copyright 2026 JuneYaooo, licensed under the Apache License, Version 2.0
 * (http://www.apache.org/licenses/LICENSE-2.0).
 * Modified for Nomi: ported from Python/OpenCV to pure TypeScript typed arrays.
 */
import type { FrameTrack } from "./shotTrack";
import {
  BLOCK_GRID_H,
  BLOCK_GRID_W,
  blockDiff,
  cropBox,
  cropThumbs,
  laplacianMeanAbs,
  madFrames,
  medianOf,
  motionExplains,
  percentileOf,
  resizeArea,
  sameStructure,
  stdOf,
} from "./shotFrameOps";
import {
  FADE_BLACK_LIMIT,
  FADE_WHITE_LIMIT,
  findGradual,
  resolveTransitions,
  type BoundaryInput,
  type ResolvedBoundaryMap,
} from "./shotTransitions";

const JUMP_MIN_CHANGED = 0.17;
const JUMP_RATIO = 2.5;
const JUMP_QUIET = 2;
const JUMP_MIN_RETURN = 0.7;
const SHORT_SHOT_S = 0.12;
const LOCKED_MAX_FPS = 18.0;
const LOCKED_REST = 3.0;
const LOCKED_JUMP = 10.0;
const LOCKED_MIN_REST = 0.4;
const LOCKED_BREAK = 0.2;
const LOCKED_ROWS = 0.45;
const LOCKED_COLS = 0.4;
const WIPE_SECONDS = [0.3, 0.6, 1.0, 1.6] as const;
const WIPE_MIN_TEXTURE = 4.0;

export const DEFAULT_MIN_SHOT_SECONDS = 0.35;
export const DEFAULT_CUT_THRESHOLD = 0.30;

export type DetectedShotBoundary = {
  /** 切点所在的 0-based 解码帧号（新镜的第一帧）。 */
  frame: number;
  /** 边界置信/强度分（0..1）。 */
  score: number;
  /** 切入类型：cut / jump / fade / flash / dissolve / wipe / slide / whip / zoom / spin / blur / glitch / shake。 */
  kind: string;
};

function localMedian(x: Float32Array, radius: number): Float32Array {
  const n = x.length;
  const out = new Float32Array(n);
  const win = new Float64Array(Math.min(n, 2 * radius + 1));
  for (let i = 0; i < n; i += 1) {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(n, i + radius + 1);
    let len = 0;
    if (hi - lo > 1) {
      for (let j = lo; j < hi; j += 1) {
        if (j !== i) { win[len] = x[j]; len += 1; }
      }
    } else if (hi - lo === 1) {
      win[0] = x[lo];
      len = 1;
    }
    out[i] = len > 0 ? medianOf(win, len) : 0;
  }
  return out;
}

function returnsRatio(thumbs: readonly Uint8Array[], i: number, span = 4): number {
  const n = thumbs.length;
  if (i < 1 || i + 1 >= n) return 1.0;
  const cur = thumbs[i];
  const first = madFrames(cur, thumbs[i - 1]) + 1e-6;
  let best = Infinity;
  for (let j = Math.max(0, i - 3); j < i; j += 1) {
    const a = thumbs[j];
    const jump = madFrames(cur, a) + 1e-6;
    if (jump < 0.2 * first) continue;
    let later = Infinity;
    for (let k = i + 1; k < Math.min(n, i + 1 + span); k += 1) {
      const d = madFrames(thumbs[k], a);
      if (d < later) later = d;
    }
    const ratio = later / jump;
    if (ratio < best) best = ratio;
  }
  return best === Infinity ? 1.0 : best;
}

function isBriefFlash(track: FrameTrack, i: number): boolean {
  let pre = Infinity;
  for (let j = Math.max(0, i - 3); j < i; j += 1) if (track.luma[j] < pre) pre = track.luma[j];
  const rise = track.luma[i] - pre;
  if (rise <= 5.0 || i + 2 >= track.n) return false;
  return track.luma[i + 2] - pre < 0.5 * rise && returnsRatio(track.thumbs, i) < 0.6;
}

function isBackToBefore(thumbs: readonly Uint8Array[], i: number): boolean {
  if (i < 3) return false;
  const cur = thumbs[i];
  const first = madFrames(cur, thumbs[i - 1]);
  if (first < 0.5) return false;
  return Math.min(madFrames(cur, thumbs[i - 3]), madFrames(cur, thumbs[i - 2])) < 0.3 * first;
}

function isJumpCut(track: FrameTrack, i: number): boolean {
  const n = track.n;
  if (i < 4 || i + 4 > n) return false;
  const c = track.changed;
  const d = track.pixDiff;
  if (c[i] < JUMP_MIN_CHANGED) return false;
  const sideC = Math.max(medianOf(c.subarray(Math.max(0, i - 6), i)), medianOf(c.subarray(i + 1, Math.min(n, i + 7))));
  const sideD = Math.max(medianOf(d.subarray(Math.max(0, i - 6), i)), medianOf(d.subarray(i + 1, Math.min(n, i + 7))));
  if (c[i] < JUMP_RATIO * (sideC + 0.02) || d[i] < 2.0 * (sideD + 0.004)) return false;
  let nearMax = 0;
  for (let j = i - JUMP_QUIET; j < i; j += 1) nearMax = Math.max(nearMax, c[j]);
  for (let j = i + 1; j < i + 1 + JUMP_QUIET; j += 1) nearMax = Math.max(nearMax, c[j]);
  if (nearMax > 0.5 * c[i]) return false;
  return returnsRatio(track.thumbs, i) >= JUMP_MIN_RETURN;
}

type RestBreak = { share: number; rest: number; rows: number; cols: number };

function computeRestBreaks(track: FrameTrack, radius: number): RestBreak[] {
  const n = track.n;
  const out: RestBreak[] = Array.from({ length: n }, () => ({ share: 0, rest: 0, rows: 0, cols: 0 }));
  if (n === 0 || track.thumbs.length === 0) return out;
  const gridW = track.height >= track.width ? 10 : 14;
  const gridH = track.height >= track.width ? 14 : 10;
  const cells = gridW * gridH;
  const B = track.thumbs.map((t) => resizeArea(t, track.width, track.height, gridW, gridH));
  const D: Float32Array[] = [new Float32Array(cells)];
  for (let i = 1; i < n; i += 1) {
    const diff = new Float32Array(cells);
    for (let k = 0; k < cells; k += 1) diff[k] = Math.abs(B[i][k] - B[i - 1][k]);
    D.push(diff);
  }
  const vals = new Float64Array(Math.min(n, 2 * radius + 1));
  for (let i = 1; i < n; i += 1) {
    const around: number[] = [];
    for (let j = Math.max(1, i - radius); j < Math.min(n, i + radius + 1); j += 1) {
      if (j !== i) around.push(j);
    }
    if (around.length < 3) continue;
    let restCnt = 0;
    let hitCnt = 0;
    const rowHit = new Uint8Array(gridH);
    const colHit = new Uint8Array(gridW);
    for (let k = 0; k < cells; k += 1) {
      for (let a = 0; a < around.length; a += 1) vals[a] = D[around[a]][k];
      if (medianOf(vals, around.length) < LOCKED_REST) {
        restCnt += 1;
        if (D[i][k] > LOCKED_JUMP) {
          hitCnt += 1;
          rowHit[Math.floor(k / gridW)] = 1;
          colHit[k % gridW] = 1;
        }
      }
    }
    if (hitCnt > 0 && restCnt > 0) {
      let rows = 0;
      for (let r = 0; r < gridH; r += 1) rows += rowHit[r];
      let cols = 0;
      for (let c = 0; c < gridW; c += 1) cols += colHit[c];
      out[i] = { share: hitCnt / restCnt, rest: restCnt / cells, rows: rows / gridH, cols: cols / gridW };
    }
  }
  return out;
}

function isLockedJump(track: FrameTrack, breaks: readonly RestBreak[], i: number): boolean {
  if (i < 4 || i + 3 >= track.n || track.changed[i] < JUMP_MIN_CHANGED) return false;
  const { share, rest, rows, cols } = breaks[i];
  if (share < LOCKED_BREAK || rest < LOCKED_MIN_REST || rows < LOCKED_ROWS || cols < LOCKED_COLS) return false;
  let nearMax = 0;
  for (let j = Math.max(0, i - 2); j < Math.min(track.n, i + 3); j += 1) {
    if (j !== i && breaks[j].rest >= LOCKED_MIN_REST && breaks[j].share > nearMax) nearMax = breaks[j].share;
  }
  return nearMax <= 0.5 * share && returnsRatio(track.thumbs, i) >= JUMP_MIN_RETURN;
}

function isSteadyMorph(thumbs: readonly Uint8Array[], i: number, k: number): boolean {
  const n = thumbs.length;
  const rate = (aRaw: number, bRaw: number): number | null => {
    const a = Math.max(0, aRaw);
    const b = Math.min(n - 1, bRaw);
    if (b - a < k) return null;
    return (madFrames(thumbs[b], thumbs[a]) * (2 * k)) / (b - a);
  };
  const mid = rate(i - k, i + k);
  if (mid === null) return false;
  const around = [rate(i - 3 * k, i - k), rate(i + k, i + 3 * k)].filter((v): v is number => v !== null);
  return around.length > 0 && mid < 1.3 * Math.max(...around);
}

function detectWipes(
  track: FrameTrack,
  T: readonly Uint8Array[],
  w: number,
  h: number,
  score: Float32Array,
  cutThreshold: number,
  boundaries: BoundaryInput,
): Array<[number, number]> {
  const n = track.n;
  const fps = track.fps;
  const tiny = T.map((t) => resizeArea(t, w, h, BLOCK_GRID_W, BLOCK_GRID_H));
  const taken = [...boundaries.keys()].sort((a, b) => a - b);
  const found: Array<[number, number]> = [];
  const qs = [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875] as const;

  for (const sec of WIPE_SECONDS) {
    const L = Math.max(6, Math.round(sec * fps));
    const step = Math.max(1, Math.floor(L / 6));
    for (let s = 0; s < n - L; s += step) {
      const e = s + L;
      const halfL = Math.floor(L / 2);
      if (taken.some((b) => b >= s - halfL && b <= e + halfL)) continue;
      if (found.some(([idx]) => Math.abs(s + halfL - idx) <= L)) continue;
      if (madFrames(tiny[s], tiny[e]) < 14) continue;
      let maxScore = 0;
      for (let j = s + 1; j <= e; j += 1) if (score[j] > maxScore) maxScore = score[j];
      if (maxScore >= cutThreshold) continue;

      const dab = blockDiff(T[s], T[e], w, h);
      const thr = Math.max(12.0, 0.5 * medianOf(dab));
      const sigIdx: number[] = [];
      for (let k = 0; k < dab.length; k += 1) if (dab[k] > thr) sigIdx.push(k);
      if (sigIdx.length / dab.length < 0.75) continue;
      if (Math.min(laplacianMeanAbs(T[s], w, h), laplacianMeanAbs(T[e], w, h)) < WIPE_MIN_TEXTURE) continue;

      const us: number[] = [];
      const fits: number[] = [];
      const newFlags: Uint8Array[] = [];
      for (const q of qs) {
        const m = T[s + Math.round(q * L)];
        const da = blockDiff(m, T[s], w, h);
        const db = blockDiff(m, T[e], w, h);
        let fitCnt = 0;
        let newCnt = 0;
        const flags = new Uint8Array(sigIdx.length);
        for (let si = 0; si < sigIdx.length; si += 1) {
          const k = sigIdx[si];
          if (Math.min(da[k], db[k]) < 0.4 * dab[k] || da[k] + db[k] < 1.2 * dab[k]) fitCnt += 1;
          if (db[k] < da[k]) { flags[si] = 1; newCnt += 1; }
        }
        fits.push(fitCnt / sigIdx.length);
        newFlags.push(flags);
        us.push(newCnt / sigIdx.length);
      }
      const midFitsMin = Math.min(...fits.slice(1, -1));
      if (midFitsMin < 0.75 || !(us[1] < us[3] && us[3] < us[5]) || us[1] > 0.45 || us[5] < 0.55 || us[5] - us[1] < 0.35) {
        continue;
      }
      let flipped = 0;
      for (let si = 0; si < sigIdx.length; si += 1) {
        for (let t = 1; t < newFlags.length; t += 1) {
          if (newFlags[t][si] < newFlags[t - 1][si]) { flipped += 1; break; }
        }
      }
      if (flipped / sigIdx.length > 0.15) continue;

      let prevB = 0;
      for (const b of taken) if (b <= s) prevB = b;
      let nextB = n - 1;
      for (const b of taken) if (b >= e) { nextB = b; break; }
      const around: number[] = [];
      for (const [a, b] of [[Math.max(prevB, s - L), s], [e, Math.min(nextB, e + L)]] as const) {
        if (b - a >= Math.max(3, Math.floor(L / 3))) {
          const bd = blockDiff(T[a], T[b], w, h);
          let sum = 0;
          for (const k of sigIdx) sum += bd[k];
          around.push(((sum / sigIdx.length) * L) / (b - a));
        }
      }
      let dabMean = 0;
      for (const k of sigIdx) dabMean += dab[k];
      dabMean /= sigIdx.length;
      if (around.length > 0 && dabMean < 2.0 * Math.max(...around)) continue;
      if (motionExplains(T[s], T[e], w, h)) continue;

      let mid = s + halfL;
      for (let j = s + 1; j < e; j += 1) {
        const db = blockDiff(T[j], T[e], w, h);
        const da = blockDiff(T[j], T[s], w, h);
        let cnt = 0;
        for (const k of sigIdx) if (db[k] < da[k]) cnt += 1;
        if (cnt / sigIdx.length >= 0.5) { mid = j; break; }
      }
      found.push([mid, Math.round(Math.min(...fits) * 1000) / 1000]);
    }
  }
  return found;
}

function isCleanCut(boundaries: BoundaryInput, b: number): boolean {
  const entry = boundaries.get(b);
  return Boolean(entry && (entry.kind === "cut" || entry.kind === "jump") && entry.strength >= 0.35);
}

function flashDecaySeconds(luma: Float32Array, start: number, end: number, fps: number): number {
  if (start < 1 || end - start < 3) return 0;
  const before = medianOf(luma.subarray(Math.max(0, start - 3), start));
  const tailLen = Math.max(1, Math.min(end - start - 1, Math.floor(fps)));
  const settle = medianOf(luma.subarray(end - tailLen, end));
  const jump = luma[start] - Math.max(before, settle);
  if (jump < 40) return 0;
  let k = start;
  while (k + 1 < end && luma[k + 1] - settle > 0.2 * jump) k += 1;
  if (k === start || k - start > fps * 1.5) return 0;
  return (k + 1 - start) / fps;
}

function maxSlice(arr: Float32Array, from: number, to: number): number {
  let best = 0;
  for (let i = from; i < to; i += 1) if (arr[i] > best) best = arr[i];
  return best;
}

function detectHardCuts(
  track: FrameTrack,
  score: Float32Array,
  base: Float32Array,
  chgBase: Float32Array,
  radius: number,
  cutThreshold: number,
  boundaries: BoundaryInput,
): void {
  const chg = track.changed;
  const restBreaks = track.fps <= LOCKED_MAX_FPS ? computeRestBreaks(track, radius) : null;
  for (let i = 1; i < track.n; i += 1) {
    const s = score[i];
    const strong = s > cutThreshold && s > base[i] * 2.5 + 0.06 && chg[i] > 0.25;
    const relative = chg[i] > 0.45 && chg[i] > chgBase[i] * 3 + 0.2 && s > base[i] * 4 + 0.03;
    const stillSwap = s > cutThreshold && track.histDist[i] > 0.25 && chg[i] > 0.18 && chgBase[i] < 0.01
      && s > base[i] * 5 + 0.1 && i >= 3 && maxSlice(track.pixDiff, i - 3, i) < 1e-3;
    const jump = isJumpCut(track, i) || (restBreaks !== null && isLockedJump(track, restBreaks, i));
    if (!strong && !relative && !stillSwap && !jump) continue;
    if (isBriefFlash(track, i) || isBackToBefore(track.thumbs, i)) continue;
    const sameTake = jump && track.histDist[i] < 0.4 && chg[i] < 0.5;
    boundaries.set(i, { kind: sameTake ? "jump" : "cut", strength: Math.max(s, chg[i]) });
  }
}

function detectFades(track: FrameTrack, radius: number, boundaries: BoundaryInput): void {
  const n = track.n;
  const loLuma = Math.min(FADE_BLACK_LIMIT, percentileOf(track.luma, 50) * 0.35);
  for (let i = 0; i < n;) {
    if (track.luma[i] >= loLuma && track.luma[i] <= FADE_WHITE_LIMIT) { i += 1; continue; }
    let j = i;
    while (j < n && (track.luma[j] < loLuma || track.luma[j] > FADE_WHITE_LIMIT)) j += 1;
    let minStd = Infinity;
    for (let k = i; k < j; k += 1) minStd = Math.min(minStd, stdOf(track.thumbs[k]));
    if (i > 0 && j < n && j - i <= track.fps * 2.5 && minStd < 4.0) {
      const briefSameScene = j - i <= 3 && (
        madFrames(track.thumbs[i - 1], track.thumbs[j]) < 0.3 * (madFrames(track.thumbs[i], track.thumbs[i - 1]) + 1e-6)
        || sameStructure(track.thumbs[i - 1], track.thumbs[j], track.width, track.height)
      );
      const near = [...boundaries.keys()].some((b) => Math.abs(j - b) < radius);
      if (!near && !briefSameScene) boundaries.set(j, { kind: "fade", strength: 0.5 });
    }
    i = j;
  }
}

function evalDissolveCandidate(
  T: readonly Uint8Array[],
  tw: number,
  th: number,
  i: number,
  k: number,
): number | null {
  const A = T[i - k];
  const B = T[i + k];
  const M = T[i];
  const pix = tw * th;
  const thr = Math.max(6.0, 0.35 * Math.min(stdOf(A), stdOf(B)));
  let farCnt = 0;
  let denom = 0;
  let dot = 0;
  let absD = 0;
  for (let p = 0; p < pix; p += 1) {
    const d = B[p] - A[p];
    const ad = Math.abs(d);
    if (ad > thr) farCnt += 1;
    denom += d * d;
    dot += (M[p] - A[p]) * d;
    absD += ad;
  }
  if (farCnt / pix < 0.15 || denom <= 0) return null;
  const alpha = dot / denom;
  if (alpha < 0.2 || alpha > 0.8) return null;
  let errSum = 0;
  for (let p = 0; p < pix; p += 1) errSum += Math.abs(M[p] - (A[p] + alpha * (B[p] - A[p])));
  const resid = errSum / (absD + 1e-6);
  if (resid >= 0.20 || isSteadyMorph(T, i, k) || motionExplains(A, B, tw, th) || sameStructure(A, B, tw, th)) {
    return null;
  }
  return resid;
}

function detectDissolves(
  T: readonly Uint8Array[],
  tw: number,
  th: number,
  fps: number,
  score: Float32Array,
  cutThreshold: number,
  boundaries: BoundaryInput,
): void {
  const n = T.length;
  const ks = [...new Set([
    Math.max(2, Math.round(fps * 0.12)),
    Math.max(3, Math.round(fps * 0.2)),
    Math.max(5, Math.round(fps * 0.45)),
  ])].sort((a, b) => a - b);
  for (const k of ks) {
    const cand: Array<{ i: number; resid: number }> = [];
    for (let i = k; i < n - k; i += 1) {
      if (maxSlice(score, i - k + 1, i + k + 1) >= cutThreshold) continue;
      const resid = evalDissolveCandidate(T, tw, th, i, k);
      if (resid !== null) cand.push({ i, resid });
    }
    cand.sort((a, b) => a.resid - b.resid);
    for (const { i, resid } of cand) {
      if ([...boundaries.keys()].every((bnd) => Math.abs(i - bnd) > 2 * k)) {
        boundaries.set(i, { kind: "dissolve", strength: Math.round((1 - resid) * 1000) / 1000 });
      }
    }
  }
}

function enforceMinShotLength(track: FrameTrack, resolved: BoundaryInput, minShotS: number): number[] {
  const minLen = Math.max(1, Math.round(minShotS * track.fps));
  const shortLen = Math.max(1, Math.round(SHORT_SHOT_S * track.fps));
  const kept: number[] = [];
  for (const b of [...resolved.keys()].sort((a, b) => a - b)) {
    const prev = kept.length ? kept[kept.length - 1] : 0;
    const gap = b - prev;
    const heldInsert = gap >= shortLen && isCleanCut(resolved, b) && (kept.length === 0 || isCleanCut(resolved, prev))
      && maxSlice(track.changed, prev + 1, b) < 0.3;
    if (gap >= minLen || heldInsert) {
      kept.push(b);
    } else if (
      kept.length > 0
      && resolved.get(b)!.strength > resolved.get(prev)!.strength
      && b - (kept.length > 1 ? kept[kept.length - 2] : 0) >= shortLen
    ) {
      kept[kept.length - 1] = b;
    }
  }
  if (kept.length > 0 && track.n - kept[kept.length - 1] < minLen) {
    const last = kept[kept.length - 1];
    const tailHeld = track.n - last >= shortLen && isCleanCut(resolved, last) && maxSlice(track.changed, last + 1, track.n) < 0.3;
    if (!tailHeld) kept.pop();
  }
  return kept;
}

/**
 * 从帧特征轨检测镜头切点（不含第 0 帧片头；N 个切点将片子分成 N+1 镜）。
 */
export function detectShotBoundaries(
  track: FrameTrack,
  options: { minShotSeconds?: number; cutThreshold?: number; dissolve?: boolean } = {},
): DetectedShotBoundary[] {
  const n = track.n;
  if (n < 2) return [];
  const fps = track.fps;
  const minShotS = options.minShotSeconds ?? DEFAULT_MIN_SHOT_SECONDS;
  const cutThreshold = options.cutThreshold ?? DEFAULT_CUT_THRESHOLD;
  const dissolve = options.dissolve ?? true;

  const score = new Float32Array(n);
  for (let i = 1; i < n; i += 1) {
    score[i] = 0.6 * track.histDist[i] + 0.4 * Math.min(1, Math.max(0, track.pixDiff[i] * 4.0));
  }
  const radius = Math.max(4, Math.round(fps * 0.5));
  const base = localMedian(score, radius);
  const chgBase = localMedian(track.changed, radius);
  const boundaries: BoundaryInput = new Map();

  // 1) 硬切 / 跳切 / 静止切换 + 2) 黑白场淡入淡出
  detectHardCuts(track, score, base, chgBase, radius, cutThreshold, boundaries);
  detectFades(track, radius, boundaries);

  // 裁去静态黑边，再检测叠化、划像与渐进转场
  let cutCount = 0;
  for (const v of boundaries.values()) if (v.kind === "cut") cutCount += 1;
  const box = cropBox(track.thumbs, track.width, track.height, cutCount);
  const { thumbs: T, width: tw, height: th } = cropThumbs(track.thumbs, track.width, track.height, box);

  const spans = new Map<number, [number, number]>();
  if (dissolve && n > 2 * fps) {
    detectDissolves(T, tw, th, fps, score, cutThreshold, boundaries);
    for (const [idx, strength] of detectWipes(track, T, tw, th, score, cutThreshold, boundaries)) {
      boundaries.set(idx, { kind: "wipe", strength });
    }
    const taken = [...boundaries.keys()].sort((a, b) => a - b);
    for (const [a, z, mid] of findGradual(T, tw, th, fps, taken)) {
      if (maxSlice(score, a + 1, z + 1) < cutThreshold || z - a > 2) {
        boundaries.set(mid, { kind: "gradual", strength: 0.5 });
        spans.set(mid, [a, z]);
      }
    }
  }

  let described: ResolvedBoundaryMap;
  if (dissolve) {
    described = resolveTransitions(T, tw, th, fps, boundaries, spans);
  } else {
    described = new Map();
    for (const [b, v] of boundaries.entries()) {
      described.set(b, { desc: { type: v.kind, startFrame: b - 1, endFrame: b }, strength: v.strength });
    }
  }
  const resolved: BoundaryInput = new Map();
  for (const [b, { desc, strength }] of described.entries()) resolved.set(b, { kind: desc.type, strength });

  const kept = enforceMinShotLength(track, resolved, minShotS);
  return kept.map((frame, idx) => {
    const nextEnd = idx + 1 < kept.length ? kept[idx + 1] : n;
    const entry = resolved.get(frame)!;
    let kind = entry.kind;
    if ((kind === "cut" || kind === "flash") && flashDecaySeconds(track.luma, frame, nextEnd, fps) > 0) {
      kind = "flash";
    }
    return {
      frame,
      score: Math.round(Math.min(1, Math.max(0, entry.strength)) * 1000) / 1000,
      kind,
    };
  });
}
