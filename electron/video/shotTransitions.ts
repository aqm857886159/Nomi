/**
 * 镜头转场识别与归并：找出无硬切的渐进转场（淡入淡出、叠化、划像、滑动），
 * 把同一处转场产生的多帧连续触发合并成一刀，并剔除纯运镜造成的伪渐进候选。
 *
 * Derived from rea-video (`rea_video/transitions.py`),
 * Copyright 2026 JuneYaooo, licensed under the Apache License, Version 2.0
 * (http://www.apache.org/licenses/LICENSE-2.0).
 * Modified for Nomi: ported from Python/OpenCV to pure TypeScript typed arrays.
 */
import {
  BLOCK_GRID_H,
  BLOCK_GRID_W,
  blockDiff,
  estimateSimilarity,
  madFrames,
  meanOf,
  medianOf,
  motionExplains,
  pearsonCorr,
  percentileOf,
  resizeArea,
  sameStructure,
  stdOf,
} from "./shotFrameOps";

const GRADUAL_SECONDS = [0.2, 0.35, 0.6, 1.0, 1.5] as const;
const PLATEAU = 0.3;
const MIN_CHANGED = 0.5;
const SPAN_PLATEAU = 0.4;
const SPAN_SECONDS = [0.1, 0.2, 0.35, 0.6, 1.0, 1.5] as const;
// 与 detectFades 的黑白场判据同源。纯色不等于黑白场。
export const FADE_BLACK_LIMIT = 10.0;
export const FADE_WHITE_LIMIT = 248;
const MIN_EFFECT_S = 0.25;
const TOUCH_GAP_S = 0.4;
const BURST_GAP_S = 0.6;
const BURST_BUSY = 0.35;
const DIRECTIONS = ["left", "right", "up", "down"] as const;
type Direction = typeof DIRECTIONS[number];
type EdgeMode = "wipe" | "push" | "cover" | "reveal";

const REPLACING = new Set(["fade", "flash", "dissolve", "wipe", "slide"]);
const SPECIFIC = new Set(["fade", "flash", "dissolve", "wipe", "slide", "whip", "zoom", "spin", "blur", "glitch", "shake"]);

export type TransitionDescriptor = {
  type: string;
  startFrame: number;
  endFrame: number;
  direction?: string;
  via?: string;
  mode?: string;
};

export type BoundaryInput = Map<number, { kind: string; strength: number }>;
export type ResolvedBoundaryMap = Map<number, { desc: TransitionDescriptor; strength: number }>;

function linspaceUniqueInt(start: number, end: number, num: number): number[] {
  if (num <= 1) return [Math.trunc(start)];
  const out: number[] = [];
  for (let i = 0; i < num; i += 1) {
    const v = Math.trunc(start + ((end - start) * i) / (num - 1));
    if (out.length === 0 || out[out.length - 1] !== v) out.push(v);
  }
  return out;
}

function progressCurve(T: readonly Uint8Array[], s: number, e: number, lo: number, hi: number): Float32Array {
  const A = T[s];
  const B = T[e];
  const out = new Float32Array(hi - lo + 1);
  for (let k = 0, m = lo; m <= hi; k += 1, m += 1) {
    const M = T[m];
    const da = madFrames(M, A);
    const db = madFrames(M, B);
    out[k] = da / (da + db + 1e-6);
  }
  return out;
}

function tightSpan(u: Float32Array, lo: number): [number, number, number] {
  let half = 0;
  for (let i = 0; i < u.length; i += 1) {
    if (u[i] >= 0.5) { half = i; break; }
  }
  let s = half;
  while (s > 0 && u[s - 1] > 0.12) s -= 1;
  let e = half;
  while (e < u.length - 1 && u[e] < 0.88) e += 1;
  return [lo + Math.max(0, s - 1), lo + e, lo + half];
}

/** 检测内部不含硬切的渐进转场，返回 `[startFrame, endFrame, midFrame]` 列表。 */
export function findGradual(
  T: readonly Uint8Array[],
  w: number,
  h: number,
  fps: number,
  taken: readonly number[],
): Array<[number, number, number]> {
  const n = T.length;
  const small = T.map((t) => resizeArea(t, w, h, 12, 16));
  const found: Array<[number, number, number]> = [];
  for (const sec of GRADUAL_SECONDS) {
    const L = Math.max(4, Math.round(sec * fps));
    const pad = Math.max(3, Math.floor(L / 2));
    const step = Math.max(1, Math.floor(L / 5));
    for (let s = pad; s < n - L - pad; s += step) {
      const e = s + L;
      const center = s + Math.floor(L / 2);
      if (taken.some((b) => b >= s - pad && b <= e + pad)) continue;
      if (found.some(([a, z]) => center >= a - pad && center <= z + pad)) continue;
      const dab = madFrames(small[s], small[e]);
      if (dab < 10) continue;
      if (madFrames(small[s - pad], small[s]) > PLATEAU * dab || madFrames(small[e + pad], small[e]) > PLATEAU * dab) {
        continue;
      }
      const bd = blockDiff(T[s], T[e], w, h);
      const bdThr = Math.max(10.0, 0.5 * medianOf(bd));
      let sigCount = 0;
      for (let i = 0; i < bd.length; i += 1) if (bd[i] > bdThr) sigCount += 1;
      if (sigCount / bd.length < MIN_CHANGED) continue;
      if (sameStructure(T[s], T[e], w, h) || motionExplains(T[s], T[e], w, h)) continue;
      if (Math.min(stdOf(T[s]), stdOf(T[e])) < 12.0) continue;
      const u = progressCurve(T, s, e, s - pad, e + pad);
      let headMax = 0;
      for (let i = 0; i < pad; i += 1) if (u[i] > headMax) headMax = u[i];
      let tailMin = 1;
      for (let i = u.length - pad; i < u.length; i += 1) if (u[i] < tailMin) tailMin = u[i];
      if (headMax > 0.3 || tailMin < 0.7) continue;
      const [a, z, mid] = tightSpan(u, s - pad);
      const halfSpan = Math.max(2, Math.floor((z - a) / 2));
      const ra = Math.max(0, a - halfSpan);
      const rz = Math.min(n - 1, z + halfSpan);
      const d2 = madFrames(T[a], T[z]);
      if (madFrames(T[ra], T[a]) > PLATEAU * d2 || madFrames(T[rz], T[z]) > PLATEAU * d2) continue;
      found.push([a, z, mid]);
    }
  }
  return found;
}

function frameGrad(t: Uint8Array, w: number, h: number): [number, number] {
  let gx = 0;
  let gy = 0;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w - 1; x += 1) gx += Math.abs(t[row + x + 1] - t[row + x]);
  }
  for (let y = 0; y < h - 1; y += 1) {
    const r0 = y * w;
    const r1 = (y + 1) * w;
    for (let x = 0; x < w; x += 1) gy += Math.abs(t[r1 + x] - t[r0 + x]);
  }
  return [gx / Math.max(1, h * (w - 1)), gy / Math.max(1, (h - 1) * w)];
}

function frameDetail(t: Uint8Array, w: number, h: number): number {
  const [gx, gy] = frameGrad(t, w, h);
  return gx + gy;
}

function activeSpan(
  T: readonly Uint8Array[],
  w: number,
  h: number,
  sInit: number,
  eInit: number,
  fps: number,
  lo: number,
  hi: number,
): [number, number] {
  const far = Math.max(2, Math.round(0.2 * fps));
  const reach = Math.round(1.5 * fps);
  const change = (m: number) => madFrames(T[m], T[m - 1]);
  const isFlat = (m: number) => stdOf(T[m]) < 8.0;

  let s = sInit;
  let e = eInit;
  const s0 = s;
  const e0 = e;
  while (s - 1 > lo && s0 - s < reach && isFlat(s)) s -= 1;
  if (isFlat(s)) s = s0;
  while (e + 1 < hi && e - e0 < reach && isFlat(e)) e += 1;
  if (isFlat(e)) e = e0;

  const s1 = s;
  const e1 = e;
  const oldStart = Math.max(lo + 1, s1 + 1 - reach);
  const oldEnd = s1 + 1 - far;
  if (oldEnd - oldStart >= 3) {
    const changes: number[] = [];
    const details: number[] = [];
    for (let m = oldStart; m < oldEnd; m += 1) {
      changes.push(change(m));
      details.push(frameDetail(T[m], w, h));
    }
    const level = medianOf(changes);
    const thr = Math.max(2.5 * level, level + 1.0);
    const soft = 0.6 * medianOf(details);
    while (s - 1 > lo && s1 - s < reach && (change(s) > thr || frameDetail(T[s], w, h) < soft)) s -= 1;
  }

  const newStart = e1 + far + 1;
  const newEnd = Math.min(hi, e1 + reach) + 1;
  if (newEnd - newStart >= 3) {
    const changes: number[] = [];
    const details: number[] = [];
    for (let m = newStart; m < newEnd; m += 1) {
      changes.push(change(m));
      details.push(frameDetail(T[m], w, h));
    }
    const level = medianOf(changes);
    const thr = Math.max(2.5 * level, level + 1.0);
    const soft = 0.6 * medianOf(details);
    while (e + 1 < hi && e - e1 < reach && (change(e + 1) > thr || frameDetail(T[e], w, h) < soft)) e += 1;
  }
  return [Math.max(lo, s), Math.min(hi, e)];
}

function transitionSpan(
  T: readonly Uint8Array[],
  w: number,
  h: number,
  b: number,
  fps: number,
  lo: number,
  hi: number,
  kind: string,
): [number, number] {
  if (kind === "cut" || kind === "jump") return activeSpan(T, w, h, b - 1, b, fps, lo, hi);
  let best: [number, number] | null = null;
  for (const sec of SPAN_SECONDS) {
    const half = Math.max(2, Math.round(sec * fps));
    const s = Math.max(lo, b - half);
    const e = Math.min(hi, b + half - 1);
    const p = Math.max(2, Math.min(half, Math.round(0.2 * fps)));
    const a = Math.max(lo, s - p);
    const z = Math.min(hi, e + p);
    if (s >= e || a === s || z === e) break;
    const dab = madFrames(T[s], T[e]) + 1e-6;
    let preMax = 0;
    for (let i = a; i < s; i += 1) preMax = Math.max(preMax, madFrames(T[i], T[s]));
    let postMax = 0;
    for (let i = e + 1; i <= z; i += 1) postMax = Math.max(postMax, madFrames(T[i], T[e]));
    if (preMax > SPAN_PLATEAU * dab || postMax > SPAN_PLATEAU * dab) continue;
    const inner = progressCurve(T, s, e, s, e);
    let k = 0;
    for (let idx = 0; idx < inner.length; idx += 1) if (inner[idx] >= 0.5) { k = idx; break; }
    let i = k;
    while (i > 0 && inner[i - 1] > 0.12) i -= 1;
    let j = k;
    while (j < inner.length - 1 && inner[j] < 0.88) j += 1;
    best = [s + Math.max(0, i - 1), s + j];
    if (i >= 2 && j <= inner.length - 3) break;
  }
  return best ?? activeSpan(T, w, h, b - 1, b, fps, lo, hi);
}

function composeEdgeError(
  A: Uint8Array,
  B: Uint8Array,
  M: Uint8Array,
  w: number,
  h: number,
  mode: EdgeMode,
  direction: Direction,
  d: number,
): number {
  let sum = 0;
  const moveA = mode === "push" || mode === "reveal";
  const moveB = mode === "push" || mode === "cover";
  if (direction === "left") {
    const split = w - d;
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < split; x += 1) {
        const ax = moveA ? x + d : x;
        sum += Math.abs(M[row + x] - A[row + ax]);
      }
      for (let x = split; x < w; x += 1) {
        const bx = moveB ? x - split : x;
        sum += Math.abs(M[row + x] - B[row + bx]);
      }
    }
  } else if (direction === "right") {
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < d; x += 1) {
        const bx = moveB ? w - d + x : x;
        sum += Math.abs(M[row + x] - B[row + bx]);
      }
      for (let x = d; x < w; x += 1) {
        const ax = moveA ? x - d : x;
        sum += Math.abs(M[row + x] - A[row + ax]);
      }
    }
  } else if (direction === "up") {
    const split = h - d;
    for (let y = 0; y < split; y += 1) {
      const rowM = y * w;
      const rowA = (moveA ? y + d : y) * w;
      for (let x = 0; x < w; x += 1) sum += Math.abs(M[rowM + x] - A[rowA + x]);
    }
    for (let y = split; y < h; y += 1) {
      const rowM = y * w;
      const rowB = (moveB ? y - split : y) * w;
      for (let x = 0; x < w; x += 1) sum += Math.abs(M[rowM + x] - B[rowB + x]);
    }
  } else {
    for (let y = 0; y < d; y += 1) {
      const rowM = y * w;
      const rowB = (moveB ? h - d + y : y) * w;
      for (let x = 0; x < w; x += 1) sum += Math.abs(M[rowM + x] - B[rowB + x]);
    }
    for (let y = d; y < h; y += 1) {
      const rowM = y * w;
      const rowA = (moveA ? y - d : y) * w;
      for (let x = 0; x < w; x += 1) sum += Math.abs(M[rowM + x] - A[rowA + x]);
    }
  }
  return sum / (w * h);
}

function edgeFit(
  A: Uint8Array,
  B: Uint8Array,
  mids: readonly Uint8Array[],
  w: number,
  h: number,
): { mode: EdgeMode; direction: Direction; resid: number } | null {
  const dab = madFrames(A, B) + 1e-6;
  let best: { mode: EdgeMode; direction: Direction; resid: number; pos: number[] } | null = null;
  const modes: readonly EdgeMode[] = ["wipe", "push", "cover", "reveal"];
  for (const direction of DIRECTIONS) {
    const size = direction === "left" || direction === "right" ? w : h;
    const steps = linspaceUniqueInt(0, size, Math.min(size + 1, 33));
    for (const mode of modes) {
      const res: number[] = [];
      const pos: number[] = [];
      for (const M of mids) {
        let bestErr = Infinity;
        let bestStep = 0;
        for (const d of steps) {
          const err = composeEdgeError(A, B, M, w, h, mode, direction, d);
          if (err < bestErr) { bestErr = err; bestStep = d; }
        }
        res.push(bestErr / dab);
        pos.push(bestStep / size);
      }
      const r = medianOf(res);
      const factor = best && best.mode === "wipe" && mode !== "wipe" ? 0.8 : 1.0;
      if (!best || r < best.resid * factor) best = { mode, direction, resid: r, pos };
    }
  }
  if (!best || best.resid > 0.38) return null;
  if (best.pos.length >= 3) {
    const ramp = best.pos.map((_, i) => i);
    if (pearsonCorr(best.pos, ramp) < 0.8 || best.pos[best.pos.length - 1] - best.pos[0] < 0.3) return null;
  }
  return { mode: best.mode, direction: best.direction, resid: best.resid };
}

function blendFit(A: Uint8Array, B: Uint8Array, mids: readonly Uint8Array[]): { resid: number; rising: boolean } {
  const n = A.length;
  let denom = 0;
  let absD = 0;
  for (let i = 0; i < n; i += 1) {
    const d = B[i] - A[i];
    denom += d * d;
    absD += Math.abs(d);
  }
  const safeDenom = denom + 1e-6;
  const scale = absD / Math.max(1, n) + 1e-6;
  const res: number[] = [];
  const alphas: number[] = [];
  for (const M of mids) {
    let dot = 0;
    for (let i = 0; i < n; i += 1) dot += (M[i] - A[i]) * (B[i] - A[i]);
    const alpha = dot / safeDenom;
    alphas.push(alpha);
    let err = 0;
    for (let i = 0; i < n; i += 1) err += Math.abs(M[i] - (A[i] + alpha * (B[i] - A[i])));
    res.push(err / (Math.max(1, n) * scale));
  }
  const ramp = alphas.map((_, i) => i);
  const rising = alphas.length < 3
    || (pearsonCorr(alphas, ramp) > 0.85 && alphas[0] < 0.6 && alphas[alphas.length - 1] > 0.4);
  return { resid: medianOf(res), rising };
}

function regionFit(
  A: Uint8Array,
  B: Uint8Array,
  mids: readonly Uint8Array[],
  w: number,
  h: number,
): { direction: string; pure: number } | null {
  if (mids.length < 2) return null;
  const dab = blockDiff(A, B, w, h);
  const thr = Math.max(10.0, 0.5 * medianOf(dab));
  const sigIdx: number[] = [];
  for (let k = 0; k < dab.length; k += 1) if (dab[k] > thr) sigIdx.push(k);
  if (sigIdx.length / dab.length < 0.4) return null;

  const pure: number[] = [];
  const share: number[] = [];
  const newFlags: Uint8Array[] = [];
  for (const M of mids) {
    const da = blockDiff(M, A, w, h);
    const db = blockDiff(M, B, w, h);
    let pureCnt = 0;
    let newCnt = 0;
    const flags = new Uint8Array(dab.length);
    for (let k = 0; k < dab.length; k += 1) if (db[k] < da[k]) flags[k] = 1;
    for (const k of sigIdx) {
      if (Math.min(da[k], db[k]) < 0.4 * dab[k]) pureCnt += 1;
      if (flags[k]) newCnt += 1;
    }
    pure.push(pureCnt / sigIdx.length);
    share.push(newCnt / sigIdx.length);
    newFlags.push(flags);
  }
  const central = pure.filter((_, i) => share[i] > 0.2 && share[i] < 0.8);
  const judge = central.length ? central : pure;
  if (Math.min(...judge) < 0.6 || percentileOf(pure, 20) < 0.7 || share[share.length - 1] - share[0] < 0.3) {
    return null;
  }
  let flippedBack = 0;
  for (const k of sigIdx) {
    for (let t = 1; t < newFlags.length; t += 1) {
      if (newFlags[t][k] < newFlags[t - 1][k]) { flippedBack += 1; break; }
    }
  }
  if (flippedBack / sigIdx.length > 0.2) return null;

  const when = new Float32Array(sigIdx.length);
  const xs = new Float32Array(sigIdx.length);
  const ys = new Float32Array(sigIdx.length);
  const rad = new Float32Array(sigIdx.length);
  for (let i = 0; i < sigIdx.length; i += 1) {
    const k = sigIdx[i];
    let first = mids.length;
    for (let t = 0; t < newFlags.length; t += 1) if (newFlags[t][k]) { first = t; break; }
    when[i] = first;
    const gx = k % BLOCK_GRID_W;
    const gy = Math.floor(k / BLOCK_GRID_W);
    xs[i] = gx;
    ys[i] = gy;
    rad[i] = Math.hypot((gx - (BLOCK_GRID_W - 1) / 2) / BLOCK_GRID_W, (gy - (BLOCK_GRID_H - 1) / 2) / BLOCK_GRID_H);
  }
  const cx = pearsonCorr(when, xs);
  const cy = pearsonCorr(when, ys);
  const cr = pearsonCorr(when, rad);
  let direction = "";
  if (Math.max(Math.abs(cx), Math.abs(cy), Math.abs(cr)) >= 0.55) {
    if (Math.abs(cr) >= Math.max(Math.abs(cx), Math.abs(cy))) direction = cr > 0 ? "center_out" : "edges_in";
    else if (Math.min(Math.abs(cx), Math.abs(cy)) >= 0.45) direction = "diagonal";
    else if (Math.abs(cx) > Math.abs(cy)) direction = cx > 0 ? "right" : "left";
    else direction = cy > 0 ? "down" : "up";
  }
  return { direction, pure: medianOf(pure) };
}

type MotionFeatures = {
  rx: number;
  ry: number;
  zoom: number;
  rot: number;
  turn: number;
  path: number;
  net: number;
  tracked: number;
  heading: Direction;
  back: number;
  jumps: number;
  softBoth: boolean;
};

function motionFeatures(T: readonly Uint8Array[], w: number, h: number, s: number, e: number): MotionFeatures {
  const n = T.length;
  const outside: number[] = [];
  for (let i = Math.max(0, s - 6); i < s; i += 1) outside.push(i);
  for (let i = e + 1; i < Math.min(n, e + 7); i += 1) outside.push(i);
  if (outside.length === 0) outside.push(s, e);
  const gxs: number[] = [];
  const gys: number[] = [];
  for (const i of outside) {
    const [gx, gy] = frameGrad(T[i], w, h);
    gxs.push(gx);
    gys.push(gy);
  }
  const gx0 = medianOf(gxs) + 1e-6;
  const gy0 = medianOf(gys) + 1e-6;
  const inside: number[] = [];
  for (let i = s + 1; i < e; i += 1) inside.push(i);
  if (inside.length === 0) inside.push(s);
  let minGx = Infinity;
  let minGy = Infinity;
  for (const i of inside) {
    const [gx, gy] = frameGrad(T[i], w, h);
    if (gx < minGx) minGx = gx;
    if (gy < minGy) minGy = gy;
  }

  let zoom = 0;
  let rot = 0;
  let turn = 0;
  let pathLen = 0;
  let tracked = 0;
  let netX = 0;
  let netY = 0;
  for (let i = Math.max(0, s - 1); i < Math.min(n - 1, e + 1); i += 1) {
    const m = estimateSimilarity(T[i], T[i + 1], w, h);
    if (!m) continue;
    tracked += 1;
    zoom += Math.abs(m.logScale);
    rot += Math.abs(m.rotDeg);
    turn += m.rotDeg;
    pathLen += Math.hypot(m.dxFrac, m.dyFrac);
    netX += m.dxFrac;
    netY += m.dyFrac;
  }
  const net = Math.hypot(netX, netY);
  const heading: Direction = Math.abs(netX) > Math.abs(netY)
    ? (netX < 0 ? "left" : "right")
    : (netY < 0 ? "up" : "down");

  const prog = progressCurve(T, s, e, s, e);
  let back = 0;
  for (let i = 1; i < prog.length; i += 1) if (prog[i] - prog[i - 1] < -0.25) back += 1;
  const whole = madFrames(T[s], T[e]) + 1e-6;
  let jumps = 0;
  for (let m = s + 1; m <= e; m += 1) if (madFrames(T[m], T[m - 1]) > 0.5 * whole) jumps += 1;

  const half = Math.max(1, Math.floor(inside.length / 2));
  const base = gx0 + gy0;
  let firstMin = Infinity;
  for (let i = 0; i < half; i += 1) firstMin = Math.min(firstMin, frameDetail(T[inside[i]], w, h));
  let secondMin = Infinity;
  const secondStart = half < inside.length ? half : inside.length - 1;
  for (let i = secondStart; i < inside.length; i += 1) secondMin = Math.min(secondMin, frameDetail(T[inside[i]], w, h));

  return {
    rx: minGx / gx0,
    ry: minGy / gy0,
    zoom,
    rot,
    turn,
    path: pathLen,
    net,
    tracked,
    heading,
    back,
    jumps,
    softBoth: firstMin < 0.6 * base && secondMin < 0.6 * base,
  };
}

function movingKind(f: MotionFeatures): { type: string; direction?: string } | null {
  const calm = f.path < 0.3 && f.zoom < 0.3 && f.rot < 20;
  if ((f.back >= 2 || (f.back >= 1 && f.jumps >= 2)) && calm) return { type: "glitch" };
  if (f.rot >= 25 && Math.abs(f.turn) >= 0.7 * f.rot) return { type: "spin" };
  if (f.zoom >= 0.5) return { type: "zoom" };
  if (f.net >= 0.3 && f.path < 1.5 * f.net && Math.min(f.rx, f.ry) < 0.7) return { type: "whip", direction: f.heading };
  if (f.path >= 0.4 && f.path > 3 * f.net && f.tracked >= 3) return { type: "shake" };
  return null;
}

type ClassifiedTransition = { type: string; direction?: string; via?: string; mode?: string };

function classifyFlatOrFlash(
  A: Uint8Array,
  B: Uint8Array,
  mids: readonly Uint8Array[],
  flat: readonly Uint8Array[],
  w: number,
  h: number,
  spanLen: number,
  fps: number,
  foundAs: string,
): ClassifiedTransition | null {
  const level = flat.length ? meanOf(flat.map((M) => meanOf(M))) : 128.0;
  if (flat.length && (level < 45 || level > 210) && stdOf(A) > 12 && stdOf(B) > 12) {
    const ramp = mids.filter((M) => stdOf(M) >= 12.0);
    const kept = ramp.filter((M) => sameStructure(M, A, w, h) || sameStructure(M, B, w, h)).length;
    if (!ramp.length || kept >= 0.5 * ramp.length || foundAs === "fade") {
      return { type: "fade", via: level > 210 ? "white" : "black" };
    }
  } else if (foundAs === "fade") {
    return { type: "fade", via: level > 210 ? "white" : "black" };
  }
  let peak = 0;
  for (const M of mids) peak = Math.max(peak, meanOf(M));
  if (spanLen >= 0.15 * fps && peak > 170 && peak > Math.max(meanOf(A), meanOf(B)) + 50) {
    return { type: "flash" };
  }
  if ((foundAs === "cut" || foundAs === "jump" || foundAs === "burst") && spanLen < MIN_EFFECT_S * fps) {
    return { type: foundAs !== "burst" ? foundAs : "cut" };
  }
  return null;
}

function classifyTransition(
  T: readonly Uint8Array[],
  w: number,
  h: number,
  s: number,
  e: number,
  fps: number,
  foundAs: string,
): ClassifiedTransition {
  const A = T[s];
  const B = T[e];
  const innerCount = e - s - 1;
  if (innerCount < 2) return { type: foundAs !== "gradual" ? foundAs : "cut" };
  const mids = linspaceUniqueInt(0, innerCount - 1, Math.min(9, innerCount)).map((o) => T[s + 1 + o]);
  const flat = mids.filter((M) => stdOf(M) < 8.0);
  const early = classifyFlatOrFlash(A, B, mids, flat, w, h, e - s, fps, foundAs);
  if (early) return early;

  const edge = edgeFit(A, B, mids, w, h);
  const { resid, rising } = blendFit(A, B, mids);
  const edged = () => (edge!.mode === "wipe"
    ? { type: "wipe", direction: edge!.direction }
    : { type: "slide", mode: edge!.mode, direction: edge!.direction });

  const region = regionFit(A, B, mids, w, h);
  const iris = Boolean(region) && (region!.direction === "center_out" || region!.direction === "edges_in");
  if (iris && !(edge && edge.resid < 0.1)) return { type: "wipe", direction: region!.direction };
  if (edge && edge.resid < 0.25 && edge.resid < 0.6 * resid) return edged();

  const f = motionFeatures(T, w, h, s, e);
  const m = movingKind(f);
  if (m) return m;
  if (Math.max(f.rx, f.ry) < 0.5 && f.softBoth) return { type: "blur" };
  if (region) {
    if (edge && edge.resid < 0.8 * resid && !region.direction) return edged();
    return region.direction ? { type: "wipe", direction: region.direction } : { type: "wipe" };
  }
  if (resid < 0.25 && rising && (!edge || resid <= edge.resid)) return { type: "dissolve" };
  if (edge && edge.resid < 0.8 * resid) return edged();
  if (f.back >= 1 && f.path < 0.3 && f.zoom < 0.3) return { type: "glitch" };
  if (flat.length || (Math.min(f.rx, f.ry) < 0.35 && f.softBoth)) return { type: "blur" };
  if (foundAs === "cut" || foundAs === "jump" || foundAs === "dissolve" || foundAs === "wipe") {
    return { type: foundAs };
  }
  return { type: foundAs === "burst" ? "cut" : "effect" };
}

function oneMove(T: readonly Uint8Array[], w: number, h: number, s: number, e: number): boolean {
  const picks = linspaceUniqueInt(s, e, Math.min(8, e - s + 1));
  for (let i = 0; i < picks.length - 1; i += 1) {
    const a = T[picks[i]];
    const b = T[picks[i + 1]];
    if (madFrames(a, b) >= 1.5 && !motionExplains(a, b, w, h)) return false;
  }
  return true;
}

function burstLink(T: readonly Uint8Array[], fps: number, first: number, prev: number, b: number): boolean {
  const gap = b - prev;
  if (gap < 2 || gap > BURST_GAP_S * fps) return gap === 1;
  const whole = madFrames(T[Math.max(0, first - 1)], T[b]) + 1e-6;
  let minStep = Infinity;
  for (let m = prev + 1; m < b; m += 1) minStep = Math.min(minStep, madFrames(T[m], T[m - 1]));
  return minStep > BURST_BUSY * whole;
}

type ChainItem = {
  b: number;
  kind: string;
  strength: number;
  s: number;
  e: number;
  gradual: boolean;
  link?: "flat" | "burst" | "touching";
};

function buildTransitionChains(
  T: readonly Uint8Array[],
  w: number,
  h: number,
  fps: number,
  boundaries: BoundaryInput,
  spans: ReadonlyMap<number, [number, number]>,
): ChainItem[][] {
  const n = T.length;
  const order = [...boundaries.keys()].sort((a, b) => a - b);
  const items: ChainItem[] = [];
  for (let i = 0; i < order.length; i += 1) {
    const b = order[i];
    const { kind, strength } = boundaries.get(b)!;
    const lo = i > 0 ? order[i - 1] : 0;
    const hi = i + 1 < order.length ? order[i + 1] - 1 : n - 1;
    let s: number;
    let e: number;
    if (kind === "cut" || kind === "jump") {
      const near = TOUCH_GAP_S * fps;
      let farLo = 0;
      for (let j = 0; j < i; j += 1) if (b - order[j] > near) farLo = order[j];
      let farHi = n;
      for (let j = i + 1; j < order.length; j += 1) if (order[j] - b > near) { farHi = order[j]; break; }
      [s, e] = activeSpan(T, w, h, b - 1, b, fps, farLo, farHi - 1);
    } else {
      [s, e] = spans.get(b) ?? transitionSpan(T, w, h, b, fps, lo, hi, kind);
    }
    items.push({ b, kind, strength, s: Math.max(0, s), e: Math.min(n - 1, e), gradual: spans.has(b) });
  }

  const chains: ChainItem[][] = [];
  for (const it of items) {
    if (chains.length > 0) {
      const c = chains[chains.length - 1];
      const p = c[c.length - 1];
      const cuts = (p.kind === "cut" || p.kind === "jump") && (it.kind === "cut" || it.kind === "jump");
      const burst = cuts && burstLink(T, fps, c[0].b, p.b, it.b);
      const touching = it.s <= p.e + 1
        && (p.e - p.s > 1 || it.e - it.s > 1)
        && it.b - p.b <= TOUCH_GAP_S * fps;
      const flat = !touching && it.s > p.e && it.s - p.e <= 2.5 * fps
        && (stdOf(T[Math.max(0, p.b - 1)]) >= 8.0 || stdOf(T[it.b]) >= 8.0)
        && isFlatBridge(T, p.e, it.s, cuts);
      if (burst || touching || flat) {
        it.link = flat ? "flat" : (burst ? "burst" : "touching");
        c.push(it);
        continue;
      }
    }
    chains.push([it]);
  }
  return chains;
}

function isFlatBridge(T: readonly Uint8Array[], from: number, to: number, betweenCuts: boolean): boolean {
  // 两刀间的纯色画面也可能是独立镜头。只有经过黑白场才据此把两刀合成一次淡变。
  let hasFadeFrame = false;
  for (let k = from; k <= to; k += 1) {
    if (stdOf(T[k]) >= 8.0) return false;
    if (betweenCuts && !hasFadeFrame) {
      const level = meanOf(T[k]);
      hasFadeFrame = level < FADE_BLACK_LIMIT || level > FADE_WHITE_LIMIT;
    }
  }
  return !betweenCuts || hasFadeFrame;
}

function takeoverFrame(T: readonly Uint8Array[], type: string, s: number, e: number, b: number): number {
  if (e - s <= 2) return b;
  if (type === "fade") {
    let lastFlat = -1;
    for (let k = s; k <= e; k += 1) if (stdOf(T[k]) < 8.0) lastFlat = k;
    return lastFlat >= 0 ? Math.min(e, lastFlat + 1) : b;
  }
  const prog = progressCurve(T, s, e, s, e);
  let half = 0;
  for (let i = 0; i < prog.length; i += 1) if (prog[i] >= 0.5) { half = i; break; }
  return Math.min(Math.max(s + half, s + 1), e);
}

/** 合并同一次转场的多帧候选，并剔除纯运镜造成的伪渐进切点。 */
export function resolveTransitions(
  T: readonly Uint8Array[],
  w: number,
  h: number,
  fps: number,
  boundaries: BoundaryInput,
  spans: ReadonlyMap<number, [number, number]>,
): ResolvedBoundaryMap {
  const n = T.length;
  const chains = buildTransitionChains(T, w, h, fps, boundaries, spans);
  const out: ResolvedBoundaryMap = new Map();
  const emit = (b: number, d: ClassifiedTransition, s: number, e: number, strength: number) => {
    out.set(b, { desc: { ...d, startFrame: Math.min(s, b - 1), endFrame: Math.max(e, b) }, strength });
  };

  for (let ci = 0; ci < chains.length; ci += 1) {
    const c = chains[ci];
    const lo = ci > 0 ? chains[ci - 1][chains[ci - 1].length - 1].b : 0;
    const hi = ci + 1 < chains.length ? chains[ci + 1][0].b - 1 : n - 1;
    if (c.length > 1) {
      let s = c[0].s;
      let e = Math.max(...c.map((x) => x.e));
      if (c.some((x) => x.link === "burst")) {
        [s, e] = activeSpan(T, w, h, Math.min(s, c[0].b - 1), Math.max(e, c[c.length - 1].b), fps, lo, hi);
      }
      s = Math.max(s, lo);
      e = Math.min(e, hi);
      const throughFlat = c.some((x) => x.link === "flat" || x.kind === "fade");
      const ramps = c.some((x) => x.kind !== "cut" && x.kind !== "jump");
      let d = classifyTransition(T, w, h, s, e, fps, throughFlat ? "fade" : (ramps ? "gradual" : "burst"));
      if (!REPLACING.has(d.type) && d.type !== "glitch") {
        const whole = madFrames(T[s], T[e]) + 1e-6;
        let hardJumps = 0;
        for (let m = s + 1; m <= e; m += 1) if (madFrames(T[m], T[m - 1]) > 0.5 * whole) hardJumps += 1;
        if (hardJumps >= 2) d = { type: "cut" };
      }
      if (SPECIFIC.has(d.type)) {
        emit(takeoverFrame(T, d.type, s, e, c[c.length - 1].b), d, s, e, Math.max(...c.map((x) => x.strength)));
        continue;
      }
    }
    for (let k = 0; k < c.length; k += 1) {
      const x = c[k];
      const itemLo = k > 0 ? c[k - 1].b : lo;
      const itemHi = k + 1 < c.length ? c[k + 1].b - 1 : hi;
      const d = classifyTransition(T, w, h, x.s, x.e, fps, x.kind);
      if (x.gradual && (!REPLACING.has(d.type) || ((d.type === "wipe" || d.type === "dissolve") && oneMove(T, w, h, x.s, x.e)))) {
        continue;
      }
      let sx = Math.min(Math.max(x.s, itemLo), x.b - 1);
      let ex = Math.max(Math.min(x.e, itemHi), x.b);
      if (!SPECIFIC.has(d.type) && (x.kind === "cut" || x.kind === "jump") && ex - sx > 1) {
        sx = x.b - 1;
        ex = x.b;
      }
      emit(x.b, d, sx, ex, x.strength);
    }
  }
  return out;
}
