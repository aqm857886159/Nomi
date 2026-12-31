/**
 * 灰度小图上的纯 TypeScript 图像运算：区域缩放、黑边裁切、块差、结构一致、运动补偿与相似度追踪。
 *
 * Derived from rea-video (`rea_video/transitions.py` and `rea_video/shots.py`),
 * Copyright 2026 JuneYaooo, licensed under the Apache License, Version 2.0
 * (http://www.apache.org/licenses/LICENSE-2.0).
 * Modified for Nomi: ported from Python/OpenCV to pure TypeScript typed arrays
 * (Farneback optical flow and LK/RANSAC similarity replaced with compact block-matching
 * motion estimation and Shi-Tomasi + RANSAC 2D similarity on 96px thumbnails).
 */

export const BLOCK_GRID_W = 6;
export const BLOCK_GRID_H = 8;

export type CropBox = { y0: number; y1: number; x0: number; x1: number };
export type SimilarityMotion = { logScale: number; rotDeg: number; dxFrac: number; dyFrac: number };

export function medianOf(values: ArrayLike<number>, length = values.length): number {
  if (length <= 0) return 0;
  const copy = new Float64Array(length);
  for (let i = 0; i < length; i += 1) copy[i] = values[i];
  copy.sort();
  const mid = length >> 1;
  return length % 2 === 1 ? copy[mid] : 0.5 * (copy[mid - 1] + copy[mid]);
}

export function percentileOf(values: ArrayLike<number>, pct: number): number {
  const n = values.length;
  if (n <= 0) return 0;
  const copy = new Float64Array(n);
  for (let i = 0; i < n; i += 1) copy[i] = values[i];
  copy.sort();
  const pos = (Math.max(0, Math.min(100, pct)) / 100) * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, Math.ceil(pos));
  return copy[lo] + (copy[hi] - copy[lo]) * (pos - lo);
}

export function meanOf(a: ArrayLike<number>): number {
  const n = a.length;
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += a[i];
  return sum / n;
}

export function stdOf(a: ArrayLike<number>): number {
  const n = a.length;
  if (n === 0) return 0;
  const m = meanOf(a);
  let sq = 0;
  for (let i = 0; i < n; i += 1) {
    const d = a[i] - m;
    sq += d * d;
  }
  return Math.sqrt(sq / n);
}

export function madFrames(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / n;
}

export function pearsonCorr(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  if (n < 2) return 0;
  const ma = meanOf(a);
  const mb = meanOf(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i += 1) {
    const va = a[i] - ma;
    const vb = b[i] - mb;
    num += va * vb;
    da += va * va;
    db += vb * vb;
  }
  const denom = Math.sqrt(da * db);
  return denom > 1e-12 ? num / denom : 0;
}

/** 精确区域平均缩放（等价于 `cv2.resize(..., interpolation=cv2.INTER_AREA)`）。 */
export function resizeArea(
  src: ArrayLike<number>,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Float32Array {
  const out = new Float32Array(dstW * dstH);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let dy = 0; dy < dstH; dy += 1) {
    const y0 = dy * scaleY;
    const y1 = Math.min(srcH, (dy + 1) * scaleY);
    const iy0 = Math.floor(y0);
    const iy1 = Math.min(srcH - 1, Math.ceil(y1) - 1);
    for (let dx = 0; dx < dstW; dx += 1) {
      const x0 = dx * scaleX;
      const x1 = Math.min(srcW, (dx + 1) * scaleX);
      const ix0 = Math.floor(x0);
      const ix1 = Math.min(srcW - 1, Math.ceil(x1) - 1);
      let sum = 0;
      let area = 0;
      for (let sy = iy0; sy <= iy1; sy += 1) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
        if (wy <= 0) continue;
        const row = sy * srcW;
        for (let sx = ix0; sx <= ix1; sx += 1) {
          const wx = Math.min(sx + 1, x1) - Math.max(sx, x0);
          if (wx <= 0) continue;
          const w = wx * wy;
          sum += src[row + sx] * w;
          area += w;
        }
      }
      out[dy * dstW + dx] = area > 0 ? sum / area : 0;
    }
  }
  return out;
}

/** 裁去上下左右黑边/固定横幅，使转场与叠化只在真实画面区域上度量。 */
export function cropBox(thumbs: readonly Uint8Array[], w: number, h: number, cuts = 0, samples = 48): CropBox {
  const n = thumbs.length;
  if (n < 8 || w < 24 || h < 24) return { y0: 0, y1: h, x0: 0, x1: w };
  const count = Math.min(samples, n);
  const mins = new Uint8Array(w * h).fill(255);
  const maxs = new Uint8Array(w * h);
  for (let s = 0; s < count; s += 1) {
    const idx = count === 1 ? 0 : Math.floor((s * (n - 1)) / (count - 1));
    const t = thumbs[idx];
    for (let p = 0; p < t.length; p += 1) {
      if (t[p] < mins[p]) mins[p] = t[p];
      if (t[p] > maxs[p]) maxs[p] = t[p];
    }
  }
  const rows = new Uint8Array(h);
  const cols = new Uint8Array(w);
  for (let y = 0; y < h; y += 1) {
    let moving = 0;
    const row = y * w;
    for (let x = 0; x < w; x += 1) if (maxs[row + x] - mins[row + x] > 16) moving += 1;
    if (moving / w > 0.08) rows[y] = 1;
  }
  for (let x = 0; x < w; x += 1) {
    let moving = 0;
    for (let y = 0; y < h; y += 1) if (maxs[y * w + x] - mins[y * w + x] > 16) moving += 1;
    if (moving / h > 0.08) cols[x] = 1;
  }
  if (cuts < 3) {
    const mid = thumbs[n >> 1];
    for (let y = 0; y < h; y += 1) {
      if (!rows[y] && stdOf(mid.subarray(y * w, (y + 1) * w)) >= 8.0) rows[y] = 1;
    }
    const colBuf = new Uint8Array(h);
    for (let x = 0; x < w; x += 1) {
      if (cols[x]) continue;
      for (let y = 0; y < h; y += 1) colBuf[y] = mid[y * w + x];
      if (stdOf(colBuf) >= 8.0) cols[x] = 1;
    }
  }
  let y0 = 0;
  while (y0 < h && !rows[y0]) y0 += 1;
  let y1 = h;
  while (y1 > y0 && !rows[y1 - 1]) y1 -= 1;
  let x0 = 0;
  while (x0 < w && !cols[x0]) x0 += 1;
  let x1 = w;
  while (x1 > x0 && !cols[x1 - 1]) x1 -= 1;
  if (y0 >= y1 || x0 >= x1) return { y0: 0, y1: h, x0: 0, x1: w };
  const ch = y1 - y0;
  const cw = x1 - x0;
  if (ch < 0.15 * h || cw < 0.3 * w || ch < 24 || cw < 24) return { y0: 0, y1: h, x0: 0, x1: w };
  return { y0, y1, x0, x1 };
}

export function cropThumbs(
  thumbs: readonly Uint8Array[],
  w: number,
  h: number,
  box: CropBox,
): { thumbs: Uint8Array[]; width: number; height: number } {
  if (box.y0 === 0 && box.x0 === 0 && box.y1 === h && box.x1 === w) {
    return { thumbs: thumbs as Uint8Array[], width: w, height: h };
  }
  const cw = box.x1 - box.x0;
  const ch = box.y1 - box.y0;
  const out = thumbs.map((t) => {
    const cropped = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y += 1) {
      const srcOff = (box.y0 + y) * w + box.x0;
      cropped.set(t.subarray(srcOff, srcOff + cw), y * cw);
    }
    return cropped;
  });
  return { thumbs: out, width: cw, height: ch };
}

/** 分块绝对差（6×8 网格），在 ±shift 像素小平移里取最小，忽略镜头内普通微移。 */
export function blockDiff(a: ArrayLike<number>, b: ArrayLike<number>, w: number, h: number, shift = 2): Float32Array {
  const s = Math.min(shift, Math.floor((Math.min(w, h) - 2) / 2));
  if (s <= 0) {
    const diff = new Float32Array(w * h);
    for (let i = 0; i < diff.length; i += 1) diff[i] = Math.abs(a[i] - b[i]);
    return resizeArea(diff, w, h, BLOCK_GRID_W, BLOCK_GRID_H);
  }
  const iw = w - 2 * s;
  const ih = h - 2 * s;
  const buf = new Float32Array(iw * ih);
  const shifts: readonly [number, number][] = [[0, 0], [s, 0], [-s, 0], [0, s], [0, -s]];
  let best: Float32Array | null = null;
  for (const [dx, dy] of shifts) {
    let idx = 0;
    for (let y = s; y < h - s; y += 1) {
      const rowA = y * w;
      const rowB = (y - dy) * w - dx;
      for (let x = s; x < w - s; x += 1) {
        buf[idx] = Math.abs(a[rowA + x] - b[rowB + x]);
        idx += 1;
      }
    }
    const grid = resizeArea(buf, iw, ih, BLOCK_GRID_W, BLOCK_GRID_H);
    if (!best) best = grid;
    else for (let k = 0; k < grid.length; k += 1) if (grid[k] < best[k]) best[k] = grid[k];
  }
  return best ?? new Float32Array(BLOCK_GRID_W * BLOCK_GRID_H);
}

/** 去亮度后逐块纹理仍对齐（开灯、曝光渐变、色光闪过不是换景）。 */
export function sameStructure(a: ArrayLike<number>, b: ArrayLike<number>, w: number, h: number): boolean {
  const by = Math.max(4, Math.floor(h / BLOCK_GRID_H));
  const bx = Math.max(4, Math.floor(w / BLOCK_GRID_W));
  const patchSize = bx * by;
  const pa = new Float32Array(patchSize);
  const pb = new Float32Array(patchSize);
  let good = 0;
  let total = 0;
  for (let y = 0; y <= h - by; y += by) {
    for (let x = 0; x <= w - bx; x += bx) {
      let idx = 0;
      for (let py = 0; py < by; py += 1) {
        const row = (y + py) * w + x;
        for (let px = 0; px < bx; px += 1) {
          pa[idx] = a[row + px];
          pb[idx] = b[row + px];
          idx += 1;
        }
      }
      const sa = stdOf(pa);
      const sb = stdOf(pb);
      if (sa < 4 || sb < 4) continue;
      total += 1;
      if (pearsonCorr(pa, pb) > 0.6) good += 1;
    }
  }
  return total >= 6 && good / total > 0.5;
}

export function frameGrad(t: Uint8Array, w: number, h: number): [number, number] {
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

export function frameDetail(t: Uint8Array, w: number, h: number): number {
  const [gx, gy] = frameGrad(t, w, h);
  return gx + gy;
}

/** 3×3 拉普拉斯平均绝对值（实拍画面纹理高，平滑渐变低）。 */
export function laplacianMeanAbs(g: ArrayLike<number>, w: number, h: number): number {
  if (w < 3 || h < 3) return 0;
  const reflect = (i: number, max: number) => (i < 0 ? -i : i >= max ? 2 * max - 2 - i : i);
  let sum = 0;
  for (let y = 0; y < h; y += 1) {
    const ym = reflect(y - 1, h) * w;
    const y0 = y * w;
    const yp = reflect(y + 1, h) * w;
    for (let x = 0; x < w; x += 1) {
      const xm = reflect(x - 1, w);
      const xp = reflect(x + 1, w);
      const lap = g[ym + x] + g[yp + x] + g[y0 + xm] + g[y0 + xp] - 4 * g[y0 + x];
      sum += Math.abs(lap);
    }
  }
  return sum / (w * h);
}

function reflectCoord(v: number, limit: number): number {
  if (limit <= 1) return 0;
  let c = v;
  while (c < 0 || c >= limit) {
    if (c < 0) c = -c;
    if (c >= limit) c = 2 * limit - 2 - c;
  }
  return c;
}

function sampleBilinear(img: ArrayLike<number>, w: number, h: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const rx0 = reflectCoord(x0, w);
  const rx1 = reflectCoord(x0 + 1, w);
  const ry0 = reflectCoord(y0, h) * w;
  const ry1 = reflectCoord(y0 + 1, h) * w;
  const top = img[ry0 + rx0] * (1 - fx) + img[ry0 + rx1] * fx;
  const bot = img[ry1 + rx0] * (1 - fx) + img[ry1 + rx1] * fx;
  return top * (1 - fy) + bot * fy;
}

/**
 * 运动能否解释从 a 到 b 的变化（推拉摇移/主体移动而非换画面）。
 * 用「全局平移 + 粗网格平滑块匹配 + 双线性回扭」在 96px 小图上替代 OpenCV Farneback。
 */
export function motionExplains(a: ArrayLike<number>, b: ArrayLike<number>, w: number, h: number): boolean {
  const m = Math.min(4, Math.floor(Math.min(w, h) / 6));
  if (w - 2 * m < 4 || h - 2 * m < 4) return false;
  let beforeSum = 0;
  let count = 0;
  for (let y = m; y < h - m; y += 1) {
    const row = y * w;
    for (let x = m; x < w - m; x += 1) {
      beforeSum += Math.abs(b[row + x] - a[row + x]);
      count += 1;
    }
  }
  const before = beforeSum / Math.max(1, count);
  if (before < 1e-6) return true;

  // 1) 全局平移粗搜 → 细搜
  const globalCost = (dx: number, dy: number): number => {
    let s = 0;
    let c = 0;
    for (let y = m; y < h - m; y += 2) {
      const sy = y + dy;
      if (sy < 0 || sy >= h) continue;
      const rowA = y * w;
      const rowB = sy * w;
      for (let x = m; x < w - m; x += 2) {
        const sx = x + dx;
        if (sx < 0 || sx >= w) continue;
        s += Math.abs(b[rowB + sx] - a[rowA + x]);
        c += 1;
      }
    }
    return c > 0 ? s / c : 1e9;
  };
  let gx0 = 0;
  let gy0 = 0;
  let bestGlobal = globalCost(0, 0);
  const maxShift = Math.min(12, Math.floor(Math.min(w, h) / 3));
  for (let dy = -maxShift; dy <= maxShift; dy += 3) {
    for (let dx = -maxShift; dx <= maxShift; dx += 3) {
      const cost = globalCost(dx, dy);
      if (cost < bestGlobal) { bestGlobal = cost; gx0 = dx; gy0 = dy; }
    }
  }
  for (let dy = gy0 - 2; dy <= gy0 + 2; dy += 1) {
    for (let dx = gx0 - 2; dx <= gx0 + 2; dx += 1) {
      const cost = globalCost(dx, dy);
      if (cost < bestGlobal) { bestGlobal = cost; gx0 = dx; gy0 = dy; }
    }
  }

  // 2) 粗网格局部块流（step=8, 9×9 块，平滑正则防止在两张无关画面上过拟合）
  const step = 8;
  const r = 4;
  const gw = Math.max(2, Math.ceil(w / step));
  const gh = Math.max(2, Math.ceil(h / step));
  const fx = new Float32Array(gw * gh);
  const fy = new Float32Array(gw * gh);
  const localR = 5;
  const patchCost = (cx: number, cy: number, dx: number, dy: number): number => {
    let s = 0;
    let c = 0;
    for (let py = -r; py <= r; py += 2) {
      const ay = cy + py;
      const by = ay + dy;
      if (ay < 0 || ay >= h || by < 0 || by >= h) continue;
      for (let px = -r; px <= r; px += 2) {
        const ax = cx + px;
        const bx = ax + dx;
        if (ax < 0 || ax >= w || bx < 0 || bx >= w) continue;
        s += Math.abs(b[by * w + bx] - a[ay * w + ax]);
        c += 1;
      }
    }
    if (c < 9) return 1e9;
    return s / c + 0.6 * (Math.abs(dx - gx0) + Math.abs(dy - gy0));
  };
  for (let gy = 0; gy < gh; gy += 1) {
    const cy = Math.min(h - 1, Math.round((gy + 0.5) * (h / gh)));
    for (let gx = 0; gx < gw; gx += 1) {
      const cx = Math.min(w - 1, Math.round((gx + 0.5) * (w / gw)));
      let bdx = gx0;
      let bdy = gy0;
      let best = patchCost(cx, cy, gx0, gy0);
      for (let dy = gy0 - localR; dy <= gy0 + localR; dy += 2) {
        for (let dx = gx0 - localR; dx <= gx0 + localR; dx += 2) {
          const cost = patchCost(cx, cy, dx, dy);
          if (cost < best) { best = cost; bdx = dx; bdy = dy; }
        }
      }
      for (let dy = bdy - 1; dy <= bdy + 1; dy += 1) {
        for (let dx = bdx - 1; dx <= bdx + 1; dx += 1) {
          const cost = patchCost(cx, cy, dx, dy);
          if (cost < best) { best = cost; bdx = dx; bdy = dy; }
        }
      }
      fx[gy * gw + gx] = bdx;
      fy[gy * gw + gx] = bdy;
    }
  }

  // 3) 3×3 平滑流场，避免无关纹理靠碎块凑低残差
  const sfx = new Float32Array(gw * gh);
  const sfy = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) {
    for (let gx = 0; gx < gw; gx += 1) {
      let sx = 0;
      let sy = 0;
      let cnt = 0;
      for (let oy = -1; oy <= 1; oy += 1) {
        const ny = gy + oy;
        if (ny < 0 || ny >= gh) continue;
        for (let ox = -1; ox <= 1; ox += 1) {
          const nx = gx + ox;
          if (nx < 0 || nx >= gw) continue;
          sx += fx[ny * gw + nx];
          sy += fy[ny * gw + nx];
          cnt += 1;
        }
      }
      sfx[gy * gw + gx] = sx / cnt;
      sfy[gy * gw + gx] = sy / cnt;
    }
  }

  // 4) 双线性插值流场并回扭 b，对照 a 算残差
  let afterSum = 0;
  for (let y = m; y < h - m; y += 1) {
    const gyf = (y / h) * gh - 0.5;
    const row = y * w;
    for (let x = m; x < w - m; x += 1) {
      const gxf = (x / w) * gw - 0.5;
      const vx = sampleBilinear(sfx, gw, gh, Math.max(0, Math.min(gw - 1, gxf)), Math.max(0, Math.min(gh - 1, gyf)));
      const vy = sampleBilinear(sfy, gw, gh, Math.max(0, Math.min(gw - 1, gxf)), Math.max(0, Math.min(gh - 1, gyf)));
      const warped = sampleBilinear(b, w, h, x + vx, y + vy);
      afterSum += Math.abs(warped - a[row + x]);
    }
  }
  const after = afterSum / Math.max(1, count);
  return after < 0.45 * before;
}

/**
 * 估计相邻两帧之间的相机相似变换（缩放、旋转、平移），供转场分类区分甩镜/推拉/旋转/抖动。
 */
export function estimateSimilarity(a: Uint8Array, b: Uint8Array, w: number, h: number): SimilarityMotion | null {
  if (w < 16 || h < 16) return null;
  const margin = 5;
  const resp: Array<{ x: number; y: number; score: number }> = [];
  let maxScore = 0;
  for (let y = margin; y < h - margin; y += 1) {
    for (let x = margin; x < w - margin; x += 1) {
      let sxx = 0;
      let syy = 0;
      let sxy = 0;
      for (let py = -1; py <= 1; py += 1) {
        const r0 = (y + py) * w;
        const rm = (y + py - 1) * w;
        const rp = (y + py + 1) * w;
        for (let px = -1; px <= 1; px += 1) {
          const ix = (a[r0 + x + px + 1] - a[r0 + x + px - 1]) * 0.5;
          const iy = (a[rp + x + px] - a[rm + x + px]) * 0.5;
          sxx += ix * ix;
          syy += iy * iy;
          sxy += ix * iy;
        }
      }
      const trace = sxx + syy;
      const disc = Math.sqrt(Math.max(0, (sxx - syy) * (sxx - syy) + 4 * sxy * sxy));
      const minEig = 0.5 * (trace - disc);
      if (minEig > 20) {
        resp.push({ x, y, score: minEig });
        if (minEig > maxScore) maxScore = minEig;
      }
    }
  }
  if (resp.length < 10) return null;
  const thr = 0.01 * maxScore;
  resp.sort((u, v) => v.score - u.score);
  const corners: Array<{ x: number; y: number }> = [];
  for (const cand of resp) {
    if (cand.score < thr) break;
    let tooClose = false;
    for (const kept of corners) {
      const dx = cand.x - kept.x;
      const dy = cand.y - kept.y;
      if (dx * dx + dy * dy < 16) { tooClose = true; break; }
    }
    if (!tooClose) {
      corners.push({ x: cand.x, y: cand.y });
      if (corners.length >= 80) break;
    }
  }
  if (corners.length < 10) return null;

  // 块匹配追踪角点（9×9 窗口，搜索半径 12px）
  const r = 4;
  const search = Math.min(12, Math.floor(Math.min(w, h) / 3));
  const pairs: Array<{ ax: number; ay: number; bx: number; by: number }> = [];
  for (const pt of corners) {
    let bestCost = 1e9;
    let bestDx = 0;
    let bestDy = 0;
    const evalShift = (dx: number, dy: number): number => {
      const bx0 = pt.x + dx;
      const by0 = pt.y + dy;
      if (bx0 < r || bx0 >= w - r || by0 < r || by0 >= h - r) return 1e9;
      let sum = 0;
      for (let py = -r; py <= r; py += 2) {
        const ra = (pt.y + py) * w + pt.x;
        const rb = (by0 + py) * w + bx0;
        for (let px = -r; px <= r; px += 2) sum += Math.abs(a[ra + px] - b[rb + px]);
      }
      return sum / 25;
    };
    for (let dy = -search; dy <= search; dy += 2) {
      for (let dx = -search; dx <= search; dx += 2) {
        const c = evalShift(dx, dy);
        if (c < bestCost) { bestCost = c; bestDx = dx; bestDy = dy; }
      }
    }
    for (let dy = bestDy - 1; dy <= bestDy + 1; dy += 1) {
      for (let dx = bestDx - 1; dx <= bestDx + 1; dx += 1) {
        const c = evalShift(dx, dy);
        if (c < bestCost) { bestCost = c; bestDx = dx; bestDy = dy; }
      }
    }
    if (bestCost < 28) pairs.push({ ax: pt.x, ay: pt.y, bx: pt.x + bestDx, by: pt.y + bestDy });
  }
  if (pairs.length < 10) return null;

  // 确定性 RANSAC 拟合二维相似变换 [c, -s, tx; s, c, ty]
  let bestInliers: number[] = [];
  const stride = Math.max(1, Math.floor(pairs.length / 10));
  for (let i = 0; i < pairs.length; i += stride) {
    for (let j = i + 1; j < pairs.length; j += stride) {
      const p1 = pairs[i];
      const p2 = pairs[j];
      const dax = p2.ax - p1.ax;
      const day = p2.ay - p1.ay;
      const denom = dax * dax + day * day;
      if (denom < 16) continue;
      const dbx = p2.bx - p1.bx;
      const dby = p2.by - p1.by;
      const c = (dax * dbx + day * dby) / denom;
      const s = (dax * dby - day * dbx) / denom;
      const tx = p1.bx - (c * p1.ax - s * p1.ay);
      const ty = p1.by - (s * p1.ax + c * p1.ay);
      const inliers: number[] = [];
      for (let k = 0; k < pairs.length; k += 1) {
        const p = pairs[k];
        const ex = c * p.ax - s * p.ay + tx - p.bx;
        const ey = s * p.ax + c * p.ay + ty - p.by;
        if (ex * ex + ey * ey <= 4.0) inliers.push(k);
      }
      if (inliers.length > bestInliers.length) bestInliers = inliers;
    }
  }
  if (bestInliers.length / pairs.length < 0.5 || bestInliers.length < 4) return null;

  // 内点最小二乘重拟合
  let meanAx = 0;
  let meanAy = 0;
  let meanBx = 0;
  let meanBy = 0;
  for (const k of bestInliers) {
    meanAx += pairs[k].ax;
    meanAy += pairs[k].ay;
    meanBx += pairs[k].bx;
    meanBy += pairs[k].by;
  }
  const m = bestInliers.length;
  meanAx /= m;
  meanAy /= m;
  meanBx /= m;
  meanBy /= m;
  let numC = 0;
  let numS = 0;
  let den = 0;
  for (const k of bestInliers) {
    const ax = pairs[k].ax - meanAx;
    const ay = pairs[k].ay - meanAy;
    const bx = pairs[k].bx - meanBx;
    const by = pairs[k].by - meanBy;
    numC += ax * bx + ay * by;
    numS += ax * by - ay * bx;
    den += ax * ax + ay * ay;
  }
  if (den < 1e-6) return null;
  const c = numC / den;
  const s = numS / den;
  const tx = meanBx - (c * meanAx - s * meanAy);
  const ty = meanBy - (s * meanAx + c * meanAy);
  const cx = w / 2;
  const cy = h / 2;
  const mx = c * cx - s * cy + tx;
  const my = s * cx + c * cy + ty;
  return {
    logScale: Math.log(Math.hypot(c, s) + 1e-9),
    rotDeg: Math.atan2(s, c) * (180 / Math.PI),
    dxFrac: (mx - cx) / w,
    dyFrac: (my - cy) / h,
  };
}
