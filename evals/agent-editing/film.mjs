// 认片：成片的每一段是哪条素材的第几秒。探测和解码也只在这里，评分器量导出文件用的是同一份。
// 解码、缩放全用 FFmpeg；自己写的只有「小灰度帧对帧」「把对上的帧连成段」和数黑帧白帧。
// 为什么自己写：FFmpeg 的 signature 滤镜拿同一个文件和自己比都报 no matching；
// ssim / psnr / xcorrelate 要先知道对第几秒、裁了哪块才能用；感知哈希扛不住裁切。
import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
export const tools = { ffmpeg: require('ffmpeg-static'), ffprobe: require('@ffprobe-installer/ffprobe').path }

export const SAME = 0.90      // 相关系数到这里才算同一画面
const FINE = 0.5             // 边缘和纹理也要对上：真对上的最低 0.66，碰巧相像的最高 0.12
const HINT = 0.75             // 粗看到这里才值得细对
const TIE = 0.02              // 两条不同素材分数差不到这么多，算认不准
const KEEP = 0.01             // 顺着往下放的那一帧只比最好的差这么点，就当是连续播放
const DIM = 0.7              // 前后都认出来了，中间那帧只是变暗或叠了字，按顺放位置比到这里就算接着放
const JUMP = 0.3              // 源时间跳开超过这么多秒，算剪了一刀
const SIDE = 90               // 小图短边像素

// count：真解一遍再数帧，不信文件头写的长度
export function probe(file, { count = false } = {}) {
  const j = JSON.parse(execFileSync(tools.ffprobe, ['-v', 'error', ...(count ? ['-count_frames'] : []), '-show_entries',
    'stream=codec_type,width,height,avg_frame_rate,sample_aspect_ratio,duration,nb_read_frames:stream_tags=rotate:format=format_name,duration', '-of', 'json', file],
  { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] }))
  const v = j.streams?.find(s => s.codec_type === 'video'), a = j.streams?.find(s => s.codec_type === 'audio')
  if (!v) throw Error('文件里没有画面')
  const [n, d] = v.avg_frame_rate.split('/').map(Number)
  const [sn, sd] = (v.sample_aspect_ratio ?? '1:1').split(':').map(Number)
  const turned = Math.abs(v.tags?.rotate ?? 0) % 180 === 90
  const wide = v.width * (sn && sd ? sn / sd : 1) / v.height
  return { width: turned ? v.height : v.width, height: turned ? v.width : v.height, aspect: turned ? 1 / wide : wide, fps: n / d,
    mp4: j.format.format_name.split(',').includes('mp4'), seconds: Number(j.format.duration), hasAudio: Boolean(a), audioSeconds: a ? Number(a.duration) : 0,
    ...(count ? { frames: Number(v.nb_read_frames), audioFrames: Number(a?.nb_read_frames ?? 0) } : {}) }
}

// 解成短边 90 像素的灰度帧
export function decode(file, { fps = null } = {}) {
  const p = probe(file)
  const w = p.aspect >= 1 ? Math.round(SIDE * p.aspect) : SIDE
  const h = p.aspect >= 1 ? SIDE : Math.round(SIDE / p.aspect)
  const r = spawnSync(tools.ffmpeg, ['-v', 'error', '-threads', '2', '-i', file, '-map', '0:v:0', '-vf', `${fps ? `fps=${fps},` : ''}scale=${w}:${h}:flags=area,format=gray,gblur=0.7`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 2 ** 31, encoding: 'buffer' })
  if (r.status !== 0 || !r.stdout?.length) throw Error('解不出画面')
  return { ...p, fps: fps ?? p.fps, w, h, n: Math.floor(r.stdout.length / (w * h)), data: r.stdout }
}

// 空隙帧：整帧几乎没有起伏，不管什么颜色（时间轴露底可能是黑、白、灰、纸色）；98% 以上像素全黑或全白的也算。
// FFmpeg 的 blackdetect 只认黑，日志也分不出反相后的白；帧已经在手里，数一下更省。
export function blankAt(o, f) {
  const n = o.w * o.h; let dark = 0, light = 0, a = 0, aa = 0
  for (let i = f * n, end = i + n; i < end; i++) { const v = o.data[i]; a += v; aa += v * v; if (v < 32) dark++; else if (v > 235) light++ }
  return dark >= 0.98 * n ? '黑' : light >= 0.98 * n ? '白' : aa / n - (a / n) ** 2 < 4 ? '纯色' : null
}
export function blanks(o) {
  const out = []
  for (let f = 0; f < o.n; f++) { const c = blankAt(o, f), last = out.at(-1); if (!c) continue; if (last?.color === c && last.to === f) last.to++; else out.push({ color: c, from: f, to: f + 1 }) }
  return out.map(x => ({ color: x.color, out: [x.from / o.fps, x.to / o.fps], ...faded(o, x.from, x.to) }))
}
// 黑场两侧是不是渐变的，全黑有多久。看画面起伏（标准差）：淡化时一帧一帧收到零、再长回来；硬切时紧挨着黑的那帧起伏还是满的。
// 从最黑的一帧往外走，直到起伏回到平时的六成，中间一步跳过四成就不算渐变（等于少于 3 帧的淡化不算）。
const spread = (o, f) => { const n = o.w * o.h; let a = 0, aa = 0; for (let i = f * n, end = i + n; i < end; i++) { a += o.data[i]; aa += o.data[i] ** 2 } return Math.sqrt(Math.max(0, aa / n - (a / n) ** 2)) }
function faded(o, from, to) {
  const all = Array.from({ length: to - from }, (_, i) => spread(o, from + i)), mid = from + all.indexOf(Math.min(...all)), wide = Math.round(o.fps)
  const side = (step, edge) => {
    const near = []; for (let f = edge; f >= 0 && f < o.n && near.length < wide; f += step) near.push(spread(o, f))
    const full = near.length ? median(near) : 0
    let gentle = full > 0, last = spread(o, mid)
    for (let f = mid + step; gentle && last < 0.6 * full; f += step) { if (f < 0 || f >= o.n) { gentle = false; break } const v = spread(o, f); if (v - last > 0.4 * full) gentle = false; last = v }
    return { full, gentle }
  }
  const before = side(-1, from - 1), after = side(1, to), floor = 0.04 * Math.min(...[before.full, after.full].filter(Boolean), 99)
  return { fadeOut: before.gentle, fadeIn: after.gentle, pure: all.filter(v => v <= floor).length / o.fps }
}

// 取景：成片中心对着素材的 (ax, ay)，成片走 1 个画面高，素材走 kx / ky 个画面高。坐标都以画面高为 1。
const fits = (o, r) => {
  const k = r.aspect / (o.aspect * (o.top ?? 1)), mid = { ax: r.aspect / 2, ay: 0.5 }
  const all = [{ kx: 1, ky: 1, ...mid }, ...(Math.abs(k - 1) > 0.01 ? [{ kx: k, ky: k, ...mid }, { kx: k, ky: 1, ...mid }] : [])], c = o.top ?? 1
  return all.map(g => ({ ...g, kx: g.kx * c, ky: g.ky * c, ay: g.ay - g.ky * (1 - c) / 2 }))
}
const plans = new WeakMap()
function plan(o, r, g, step) {
  const mine = plans.get(g) ?? plans.set(g, []).get(g)
  return mine[step] ??= build(o, r, g, step)
}
function build(o, r, g, step) {
  const pts = []
  for (let y = step >> 1; y < o.h; y += step) for (let x = step >> 1; x < o.w; x += step) {
    const rx = (g.ax + g.kx * ((x + 0.5) / o.w - 0.5) * o.aspect) / r.aspect * r.w - 0.5
    const ry = (g.ay + g.ky * ((y + 0.5) / o.h - 0.5)) * r.h - 0.5
    if (rx < 0 || ry < 0 || rx >= r.w - 1 || ry >= r.h - 1) continue
    const ix = rx | 0, iy = ry | 0, fx = rx - ix, fy = ry - iy
    pts.push(y * o.w + x, iy * r.w + ix, (1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy)
  }
  return { pts: Float32Array.from(pts), w: r.w, cover: pts.length / 6 * step * step / (o.w * o.h) }
}
const refAt = (r, p, base, i) => { const a = base + p.pts[i + 1], d = r.data; return d[a] * p.pts[i + 2] + d[a + 1] * p.pts[i + 3] + d[a + p.w] * p.pts[i + 4] + d[a + p.w + 1] * p.pts[i + 5] }
// 归一化相关：调亮调暗、淡入淡出不影响分数
function ncc(o, of, r, rf, p) {
  if (p.cover < 0.2) return -1
  const A = of * o.w * o.h, B = rf * r.w * r.h, n = p.pts.length / 6
  let a = 0, b = 0, aa = 0, bb = 0, ab = 0
  for (let i = 0; i < p.pts.length; i += 6) { const x = o.data[A + p.pts[i]], y = refAt(r, p, B, i); a += x; b += y; aa += x * x; bb += y * y; ab += x * y }
  const va = aa / n - (a / n) ** 2, vb = bb / n - (b / n) ** 2
  return va < 2 || vb < 2 ? -1 : (ab / n - a / n * b / n) / Math.sqrt(va * vb)
}

// 只比边缘和纹理：每一点减去上下左右隔 3 点的平均，再算相关。大块明暗碰巧相像的（一片天、一张脸对一团火）这里露馅。
function detail(o, of, r, rf, g) {
  const p = plan(o, r, g, 1), A = of * o.w * o.h, B = rf * r.w * r.h, R = new Float32Array(o.w * o.h).fill(NaN)
  for (let i = 0; i < p.pts.length; i += 6) R[p.pts[i]] = refAt(r, p, B, i)
  let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0
  for (let y = 3; y < o.h - 3; y++) for (let x = 3; x < o.w - 3; x++) {
    const i = y * o.w + x, v = R[i] - (R[i - 3] + R[i + 3] + R[i - 3 * o.w] + R[i + 3 * o.w]) / 4
    if (Number.isNaN(v)) continue
    const j = A + i, u = o.data[j] - (o.data[j - 3] + o.data[j + 3] + o.data[j - 3 * o.w] + o.data[j + 3 * o.w]) / 4
    n++; a += u; b += v; aa += u * u; bb += v * v; ab += u * v
  }
  const va = aa / n - (a / n) ** 2, vb = bb / n - (b / n) ** 2
  return n < 50 || va <= 0 || vb <= 0 ? 0 : (ab / n - a / n * b / n) / Math.sqrt(va * vb)
}
// 两帧平均差几级灰度。给了取景就只看素材占的那块，并同时算素材那边差多少
function moved(o, a, b, r, fa, fb, g) {
  const k = o.w * o.h
  if (!r) { let t = 0; for (let i = 0; i < k; i++) t += Math.abs(o.data[a * k + i] - o.data[b * k + i]); return t / k }
  const p = plan(o, r, g, 2), size = r.w * r.h; let film = 0, src = 0
  for (let i = 0; i < p.pts.length; i += 6) { film += Math.abs(o.data[a * k + p.pts[i]] - o.data[b * k + p.pts[i]]); src += Math.abs(refAt(r, p, fa * size, i) - refAt(r, p, fb * size, i)) }
  return [film * 6 / p.pts.length, src * 6 / p.pts.length]
}
// 成片里这两截是不是同一段画面：不靠素材秒数，直接拿成片前后两截互相比（允许错开 0.6 秒以内）
export function replayed(o, p, q) {
  const s0 = Math.max(p.source[0], q.source[0]), s1 = Math.min(p.source[1], q.source[1]), at = (x, s) => Math.round((x.out[0] + (s - x.source[0]) / x.speed) * o.fps), inside = (x, f) => f >= Math.ceil(x.out[0] * o.fps) && f < Math.floor(x.out[1] * o.fps)
  const times = Array.from({ length: 6 }, (_, i) => s0 + (s1 - s0) * (i + 0.5) / 6), pairs = shift => times.map(s => [at(p, s), at(q, s) + shift]).filter(([a, b]) => inside(p, a) && inside(q, b))
  const span = moved(o, at(p, times[0]), at(p, times[5])); let best = 1e9
  for (let shift = -Math.round(o.fps * 0.6); shift <= o.fps * 0.6; shift++) { const use = pairs(shift); if (use.length >= 3) best = Math.min(best, use.reduce((t, [a, b]) => t + moved(o, a, b), 0) / use.length) }
  return span > 2 && best < 0.4 * span
}
const median = a => a.sort((x, y) => x - y)[a.length >> 1]

// 取景未知时的整幅搜索：成片正中一块方形缩成 12x12，在素材里换 17 档大小、逐格滑动找。
const T = 12
const LEVELS = Array.from({ length: 17 }, (_, i) => 0.2 * 1.1 ** i)
function levels(r, f) {
  r.pyr ??= new Map()
  if (r.pyr.has(f)) return r.pyr.get(f)
  const out = LEVELS.map(size => {
    const h = Math.round(T / size), w = Math.round(h * r.aspect), px = new Float32Array(w * h), base = f * r.w * r.h
    const I = new Float64Array((w + 1) * (h + 1)), Q = new Float64Array((w + 1) * (h + 1))
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * r.w / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * r.w / w)), y0 = Math.floor(y * r.h / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * r.h / h))
      let s = 0; for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) s += r.data[base + j * r.w + i]
      const v = px[y * w + x] = s / ((x1 - x0) * (y1 - y0)), k = (y + 1) * (w + 1) + x + 1
      I[k] = v + I[k - 1] + I[k - w - 1] - I[k - w - 2]; Q[k] = v * v + Q[k - 1] + Q[k - w - 1] - Q[k - w - 2]
    }
    return { w, h, px, I, Q }
  })
  r.pyr.set(f, out)
  return out
}
function wideSearch(o, of, refs, every) {
  const side = 0.5 * Math.min(o.aspect, 1), t = new Float64Array(T * T), base = of * o.w * o.h
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const X0 = (0.5 + ((x / T - 0.5) * side) / o.aspect) * o.w, Y0 = (0.5 + (y / T - 0.5) * side) * o.h, s = side / T * o.h
    let a = 0, n = 0; for (let j = Math.floor(Y0); j < Y0 + s; j++) for (let i = Math.floor(X0); i < X0 + s; i++) { a += o.data[base + j * o.w + i]; n++ }
    t[y * T + x] = a / n
  }
  const mean = t.reduce((a, b) => a + b) / t.length
  let e = 0; for (let i = 0; i < t.length; i++) { t[i] -= mean; e += t[i] ** 2 }
  if (e / t.length < 9) return []
  const hits = []
  for (const r of refs) for (let f = 0; f < r.n; f += Math.max(1, Math.round(r.fps * every))) levels(r, f).forEach((L) => {
    let best = -1, bx = 0, by = 0
    for (let y = 0; y + T <= L.h; y++) for (let x = 0; x + T <= L.w; x++) {
      const a = y * (L.w + 1) + x, b = a + T * (L.w + 1), s = L.I[b + T] - L.I[a + T] - L.I[b] + L.I[a], q = L.Q[b + T] - L.Q[a + T] - L.Q[b] + L.Q[a], v = q - s * s / (T * T)
      if (v < 9 * T * T) continue
      let c = 0
      for (let j = 0; j < T; j++) { const row = (y + j) * L.w + x, tr = j * T; for (let i = 0; i < T; i++) c += t[tr + i] * L.px[row + i] }
      c /= Math.sqrt(v * e); if (c > best) { best = c; bx = x; by = y }
    }
    if (best > 0.7) { const k = T / L.h / side; hits.push({ r, f, s: best, g: { kx: k, ky: k, ax: (bx + T / 2) / L.h, ay: (by + T / 2) / L.h } }) }
  })
  return hits.sort((a, b) => b.s - a.s).slice(0, 40)
}

// 从一个大概的位置爬到最准：先调取景，再调第几帧
function refine(o, of, hit, geometry) {
  let { r, f, g } = hit
  const span = Math.ceil(r.fps * 0.3)
  let p = plan(o, r, g, 4), s = ncc(o, of, r, f, p)
  for (let round = 0; round < 3; round++) {
    const was = s
    if (geometry !== 'only') for (let d = -span; d <= span; d++) { const q = hit.f + d; if (q < 0 || q >= r.n) continue; const c = ncc(o, of, r, q, p); if (c > s) { s = c; f = q } }
    if (geometry) for (let m = 0.06; m > 0.004; m /= 2) for (let again = true; again;) {
      again = false
      for (const c of [{ kx: g.kx * (1 + m), ky: g.ky * (1 + m) }, { kx: g.kx / (1 + m), ky: g.ky / (1 + m) }, { ax: g.ax + m }, { ax: g.ax - m }, { ay: g.ay + m }, { ay: g.ay - m }]) {
        const ng = { ...g, ...c }, np = plan(o, r, ng, 4), ns = ncc(o, of, r, f, np)
        if (ns > s + 1e-4) { g = ng; p = np; s = ns; again = true }
      }
    }
    if (s - was < 1e-3) break
  }
  return { r, f, g, s: ncc(o, of, r, f, plan(o, r, g, 2)) }
}

// 字幕一般压在下方：整幅认不全时，只拿上面七成画面、按同一条线再认一遍，哪遍认得多用哪遍。
// 试过「去掉差得最多的两成像素再比」，会把左右翻转的火堆认成原片，没用。
export function identify(o, refs) {
  const lost = x => x.unknown.reduce((a, u) => a + (u.blank ? 0 : u.out[1] - u.out[0]), 0), whole = scan(o, refs)
  if (lost(whole) <= 0.1) return whole
  const h = Math.round(o.h * 0.7), data = Buffer.allocUnsafe(o.n * o.w * h)
  for (let f = 0; f < o.n; f++) o.data.copy(data, f * o.w * h, f * o.w * o.h, f * o.w * o.h + o.w * h)
  const upper = scan({ ...o, h, data, aspect: o.aspect * o.h / h, top: h / o.h }, refs)
  return lost(upper) < lost(whole) ? { ...upper, upper: true } : whole
}
function scan(o, refs) {
  const step = Math.max(1, Math.round(o.fps / 10)), known = [], samples = []
  const remember = (r, g) => { if (!known.some(k => k.r === r && Math.abs(k.g.kx - g.kx) + Math.abs(k.g.ky - g.ky) + Math.abs(k.g.ax - g.ax) + Math.abs(k.g.ay - g.ay) < 0.02)) { known.unshift({ r, g }); const mine = known.filter(k => k.r === r && !k.std); if (mine.length > 5) known.splice(known.indexOf(mine.at(-1)), 1) } }
  for (const r of refs) for (const g of fits(o, r)) known.push({ r, g, std: true })
  const long = refs.reduce((a, r) => a + r.n / r.fps, 0) > 120 // 拿整部母片来认时放稀一点
  const self = plan(o, o, { kx: 1, ky: 1, ax: o.aspect / 2, ay: 0.5 }, 6)
  let prev = null, failed = -1, tries = 0
  for (let of = 0; of < o.n; of += step) {
    // 顺着上一处往下放的那一帧：和上一处一样像，就是接着放，不用再搜
    const nf = prev ? Math.round(prev.f + (of - prev.of) / o.fps * prev.r.fps) : -1, next = prev && nf < prev.r.n ? refine(o, of, { ...prev, f: nf }, false) : null
    if (next && next.s >= 0.93 && next.s >= prev.s - 0.005) { samples.push(prev = { of, best: next.s, ...next }); continue }
    // 已知的取景，全部素材每 0.1 秒看一眼；每条素材留最好的一处细对
    const tops = []
    for (const r of refs) {
      let best = null
      const own = known.filter(k => k.r === r); if (prev && prev.r !== r && Math.abs(prev.r.aspect - r.aspect) < 0.01) own.push({ g: prev.g }) // 同一条成片里，下一镜多半沿用上一镜的取景
      for (const k of own) for (let f = 0; f < r.n; f += Math.max(1, Math.round(r.fps / (long ? 3 : 10)))) { const s = ncc(o, of, r, f, plan(o, r, k.g, 6)); if (!best || s > best.s) best = { r, f, g: k.g, s } }
      if (best?.s > HINT) tops.push(best)
    }
    let found = tops.sort((a, b) => b.s - a.s).slice(0, 3).map(h => refine(o, of, h, false))
    if (next) found.push(next) // 火焰这类画面 0.1 秒就变样，光靠隔帧看会漏掉它
    found.sort((a, b) => b.s - a.s)
    if (found[0] && found[0].s < 0.97) found = found.map((h, i) => i < 2 ? refine(o, of, h, true) : h).sort((a, b) => b.s - a.s)
    if (!(found[0]?.s >= SAME)) {
      // 整幅搜索贵：换了镜头就搜，同一个镜头里隔 1 秒最多再搜两次
      if (failed < 0 || ncc(o, of, o, of - step, self) < 0.6) tries = 0
      if (!tries || (tries < 3 && of - failed >= o.fps)) {
        tries++
        const wide = wideSearch(o, of, refs, long ? 2 : 0.5).map(h => ({ ...h, s: ncc(o, of, h.r, h.f, plan(o, h.r, h.g, 4)) })).sort((a, b) => b.s - a.s).slice(0, 8).map(h => refine(o, of, h, true)).sort((a, b) => b.s - a.s)
        if (wide[0]?.s >= SAME) found = wide
        else { failed = of; if (wide[0] && !(found[0]?.s >= wide[0].s)) found = wide }
      }
    }
    let hit = found[0]
    if (hit?.s >= SAME) {
      remember(hit.r, hit.g)
      const rival = found.find(x => x.r !== hit.r)
      if (rival && rival.s > hit.s - TIE) hit = { s: hit.s, tie: [hit.r.name, rival.r.name] }
      else if (prev?.r === hit.r) {
        const f = Math.round(prev.f + (of - prev.of) / o.fps * hit.r.fps)
        if (f < hit.r.n) { const s = Math.max(...[prev.g, hit.g].map(g => ncc(o, of, hit.r, f, plan(o, hit.r, g, 2)))); if (s >= hit.s - KEEP) hit = { ...hit, f, s } }
      }
    }
    samples.push({ of, best: hit?.s ?? -1, ...(hit?.r && hit.s >= SAME ? hit : { r: null, near: hit?.r?.name, tie: hit?.tie }) })
    if (samples.at(-1).r) prev = samples.at(-1)
  }
  return pieces(o, samples, step)
}

const score = (o, of, r, f, g, step = 2) => f < 0 || f >= r.n ? -1 : ncc(o, of, r, f, plan(o, r, g, step))
const slope = (o, s) => { const x = s.map(q => q.of / o.fps), y = s.map(q => q.f / q.r.fps), n = s.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n; return n < 5 ? 1 : x.reduce((a, v, i) => a + (v - mx) * (y[i] - my), 0) / x.reduce((a, v) => a + (v - mx) ** 2, 0) }

// 整段一起定位。单帧会认错秒数：人坐着不动，前后几十秒长得差不多；摇镜加裁切时「早 0.3 秒」和「往左挪一点」也看着一样。
// 所以先问「一镜连着放、取景不动」能不能解释这一整段：把整段当一把梳子，在素材里从头滑到尾，挑平均最像的位置。
// 解释得通就不算剪过；第二像的位置（隔 0.5 秒以上）要是差不多像，就标明秒数认不准。
const good = (q, s) => 1 - s <= 1.5 * (1 - q.s) + 0.01 || (q.dim && s >= DIM)
function straighten(o, runs) {
  const list = runs.flatMap(x => x.list), r = list[0].r, byLength = [...runs].sort((a, b) => b.list.length - a.list.length).slice(0, 4)
  const picks = list.filter((_, i) => i % Math.ceil(list.length / 24) === 0 || i === list.length - 1), few = picks.filter((_, i) => i % Math.ceil(picks.length / 6) === 0)
  const mean = (qs, f0, g, step, v = 1) => { let t = 0; for (const q of qs) { const f = Math.round(f0 + v * (q.of - list[0].of) / o.fps * r.fps); t += score(o, q.of, r, f >= r.n && f < r.n + 3 ? r.n - 1 : f, g, step) } return t / qs.length }
  const room = r.n + 2 - (list.at(-1).of - list[0].of) / o.fps * r.fps, half = r.fps / 2, spots = []
  // 取景和秒数能互相顶替，所以每个候选秒数各自把取景调到最好再比，不能先认定一个取景
  // 起步的取景可能是在错的秒数上调出来的，所以拿第一轮最好的取景把整条素材再扫两遍
  const seeds = byLength.map(x => x.list[x.list.length >> 1].g)
  if (list.length >= 3) for (let i = 0; i < seeds.length + 2; i++) {
    if (i >= seeds.length && !spots.length) break
    const g0 = seeds[i] ?? spots.reduce((a, b) => b.m > a.m ? b : a).g, curve = []
    for (let f = 0; f < room; f++) curve.push([mean(few, f, g0, seeds[i] ? 6 : 3), f])
    const peaks = []; for (const [c, f] of curve.sort((a, b) => b[0] - a[0])) { if (peaks.length === 8 || c < SAME - 0.2) break; if (peaks.every(q => Math.abs(q - f) > half)) peaks.push(f) }
    for (let f0 of peaks) {
      let g = g0, m = -1
      for (let round = 0; round < 3; round++) {
        const was = m, c0 = f0; for (let f = Math.max(0, Math.round(c0 - half)); f <= c0 + half && f < room; f++) { const c = mean(few, f, g, 4); if (c > m) { m = c; f0 = f } }
        m = mean(few, f0, g, 4)
        for (let d = 0.04; d > 0.002; d /= 2) for (let again = true; again;) {
          again = false
          for (const c of [{ kx: g.kx * (1 + d), ky: g.ky * (1 + d) }, { kx: g.kx / (1 + d), ky: g.ky / (1 + d) }, { ax: g.ax + d }, { ax: g.ax - d }, { ay: g.ay + d }, { ay: g.ay - d }]) { const ng = { ...g, ...c }, ns = mean(few, f0, ng, 4); if (ns > m + 1e-5) { g = ng; m = ns; again = true } }
        }
        if (m - was < 1e-4) break
      }
      spots.push({ g, f0, m: mean(picks, f0, g, 2) })
    }
  }
  spots.sort((a, b) => b.m - a.m)
  if (spots[0]) {
    const { g } = spots[0]; let { f0, m } = spots[0]
    for (let f = Math.max(0, f0 - 3); f <= spots[0].f0 + 3 && f < room; f++) { const c = mean(picks, f, g, 2); if (c > m) { m = c; f0 = f } }
    const at = q => Math.min(r.n - 1, Math.round(f0 + (q.of - list[0].of) / o.fps * r.fps)), rival = spots.find(q => Math.abs(q.f0 - f0) > half)?.m ?? 0
    if (picks.every(q => good(q, score(o, q.of, r, at(q), g)))) return Object.assign(list.map(q => ({ ...q, f: at(q), g, s: score(o, q.of, r, at(q), g) })), { sure: (1 - rival) / Math.max(1e-4, 1 - m) })
  }
  // 变速，或者取景自己在慢慢推拉：时间照直走，取景从中间往两头一帧帧跟，跳一下就不算
  for (const x of byLength) for (const v of new Set([1, +slope(o, x.list).toFixed(2)])) {
    const m = list.indexOf(x.list[x.list.length >> 1]), mid = list[m], at = q => Math.round(mid.f + v * (q.of - mid.of) / o.fps * r.fps), fit = new Array(list.length)
    const follow = (i, g) => {
      const q = list[i], f = at(q); if (f < 0 || f >= r.n) return null
      const h = refine(o, q.of, { r, f, g }, 'only')
      if (!good(q, h.s) || Math.abs(h.g.kx - g.kx) + Math.abs(h.g.ax - g.ax) + Math.abs(h.g.ay - g.ay) > 0.06) return null
      fit[i] = { ...q, f, g: h.g, s: h.s }; return h.g
    }
    let g = mid.g; for (let i = m; g && i < list.length; i++) g = follow(i, g)
    if (g) { g = mid.g; for (let i = m - 1; g && i >= 0; i--) g = follow(i, g) }
    if (g) return fit
  }
  return null
}

function pieces(o, samples, step) {
  // 淡入淡出、叠字让个别帧掉分：挨着认出来的那段、按顺放位置还像，就接上
  const extend = (i, j) => { const a = samples[i], b = samples[j]; if (!a?.r || !b || b.r || b.tie) return; const f = Math.round(a.f + (b.of - a.of) / o.fps * a.r.fps), s = score(o, b.of, a.r, f, a.g); if (s >= DIM) Object.assign(b, { r: a.r, f, g: a.g, s, dim: true }) }
  for (let i = 0; i + 1 < samples.length; i++) extend(i, i + 1)
  for (let i = samples.length - 1; i > 0; i--) extend(i, i - 1)
  let runs = []
  for (const s of samples) {
    const last = runs.at(-1), p = last?.list.at(-1)
    const joined = p && s.r === p.r && (!s.r || Math.abs((s.f - p.f) / s.r.fps - (s.of - p.of) / o.fps) <= JUMP)
    if (joined) last.list.push(s)
    else runs.push({ r: s.r, list: [s] })
  }
  runs = runs.reduce((out, x) => { const g = out.at(-1); if (g && x.r && g[0].r === x.r) g.push(x); else out.push([x]); return out }, [])
    .flatMap(g => {
      const fit = part => { const one = straighten(o, part); return one && { r: g[0].r, list: one, sure: one.sure, sound: true } }
      return !g[0].r ? g : fit(g) ?? (g.length > 1 ? g.map(x => fit([x]) ?? x) : g) // 整段讲不通，就是剪过，再逐截定秒数
    })
  for (const x of runs) if (x.r && (x.detail = median(x.list.map(q => detail(o, q.of, x.r, q.f, q.g)))) < FINE) {
    for (const q of samples) if (q.of >= x.list[0].of && q.of <= x.list.at(-1).of) Object.assign(q, { r: null, near: x.r.name, coarse: true })
    x.r = null
  }
  // 逐帧定剪切点：两边各自顺着放，这一帧更像谁就归谁；谁都不像但两边按比例叠起来像，就是叠化
  const at = (run, s, of) => Math.round(s.f + (of - s.of) / o.fps * run.r.fps)
  const like = (run, s, of) => { const f = at(run, s, of); return f < 0 || f >= run.r.n ? -1 : ncc(o, of, run.r, f, plan(o, run.r, s.g, 2)) }
  const blend = (A, B, of) => {
    const x = A.list.at(-1), y = B.list[0], clamp = (r, f) => Math.min(r.n - 1, Math.max(0, f)), fa = clamp(A.r, at(A, x, of)), fb = clamp(B.r, at(B, y, of))
    const pa = plan(o, A.r, x.g, 3), pb = plan(o, B.r, y.g, 3); if (pa.pts.length !== pb.pts.length) return false
    const v = [[], [], []]; for (let i = 0; i < pa.pts.length; i += 6) { v[0].push(o.data[of * o.w * o.h + pa.pts[i]]); v[1].push(refAt(A.r, pa, fa * A.r.w * A.r.h, i)); v[2].push(refAt(B.r, pb, fb * B.r.w * B.r.h, i)) }
    for (const a of v) { const m = a.reduce((p, q) => p + q) / a.length; a.forEach((q, i) => { a[i] = q - m }) }
    const dot = (a, b) => a.reduce((s, q, i) => s + q * b[i], 0), [z, a, b] = v, aa = dot(a, a), bb = dot(b, b), ab = dot(a, b), za = dot(z, a), zb = dot(z, b), det = aa * bb - ab * ab
    const ca = (za * bb - zb * ab) / det, cb = (zb * aa - za * ab) / det
    return ca > -0.05 && cb > -0.05 && Math.sqrt(Math.max(0, (ca * za + cb * zb) / dot(z, z))) >= 0.95
  }
  const solid = runs.filter(x => x.r)
  for (const x of runs) { x.from = x.list[0].of; x.to = Math.min(o.n, x.list.at(-1).of + step) }
  for (let i = 0; i + 1 < solid.length; i++) {
    const A = solid[i], B = solid[i + 1], a = A.list.at(-1), b = B.list[0]
    if (b.of - a.of > o.fps * 2.1 + step) continue
    let end = a.of, start = b.of
    while (end + 1 < b.of && like(A, a, end + 1) >= SAME && like(A, a, end + 1) > like(B, b, end + 1)) end++
    while (start - 1 > end && like(B, b, start - 1) >= SAME) start--
    let mixed = true
    for (let f = end + 1; f < start; f++) if (!blend(A, B, f)) mixed = false
    A.to = end + 1; B.from = start
    if (start > end + 1 && mixed) { const cut = Math.round((end + 1 + start) / 2); A.to = B.from = cut; A.fadeOut = B.fadeIn = start - end - 1 }
  }
  if (solid[0]) { const x = solid[0]; while (x.from > 0 && x.from > x.list[0].of - step && like(x, x.list[0], x.from - 1) >= DIM) x.from-- }
  const last = solid.at(-1); if (last) while (last.to < o.n && last.to < last.list.at(-1).of + 2 * step && like(last, last.list.at(-1), last.to) >= DIM) last.to++
  const out = solid.map(x => {
    const s = x.list, src = q => q.f / x.r.fps, time = q => q.of / o.fps, n = s.length, mt = s.reduce((a, q) => a + time(q), 0) / n, ms = s.reduce((a, q) => a + src(q), 0) / n, speed = slope(o, s)
    // 定格要两样都占：成片自己从这一刻起没动，而素材接着放本来会动（或者已经放完了）。只凭秒数停住会冤枉人：火箭开头本来就不动
    let still = 0
    for (let i = 0, j; i < n; i = Math.max(j, i + 1)) {
      const pair = k => { const f = Math.round(s[i].f + (time(s[k]) - time(s[i])) * x.r.fps); return [...moved(o, s[i].of, s[k].of, x.r, s[i].f, Math.min(f, x.r.n - 1), s[i].g), f] }
      for (j = i + 1; j < n && pair(j)[0] < 1; j++);
      const len = time(s[--j]) - time(s[i])
      if (len > still) { const [film, source, f] = pair(j); if (f > x.r.n + 2 || source > 3 * Math.max(0.5, film)) still = len }
    }
    return { media: x.r.name, out: [x.from / o.fps, x.to / o.fps], source: [ms + speed * (x.from / o.fps - mt), ms + speed * (x.to / o.fps - mt)], speed, sure: x.sure ?? null, sound: !!x.sound, // sound：整截能用「一镜连着放」讲通，秒数和倍速才可信
      still, dissolve: (x.fadeIn ?? 0) / o.fps, score: Math.min(...s.map(q => q.s)), detail: x.detail, zoom: s[s.length >> 1].g.ky }
  })
  // 没人认领的帧
  const gaps = []; let at0 = 0
  for (const p of [...out, { out: [o.n / o.fps] }]) { if (p.out[0] - at0 > 1.5 / o.fps) gaps.push([at0, p.out[0]]); at0 = Math.max(at0, p.out[1] ?? 0) }
  const unknown = gaps.map(([a, b]) => { const s = samples.filter(q => !q.r && q.of / o.fps >= a - 0.05 && q.of / o.fps < b + 0.05); const tie = s.find(q => q.tie)?.tie; return { out: [a, b], best: Math.max(-1, ...s.map(q => q.best)), near: s.sort((p, q) => q.best - p.best)[0]?.near, coarse: !!s[0]?.coarse, tie, blank: Array.from({ length: Math.min(o.n, Math.round(b * o.fps)) - Math.round(a * o.fps) }, (_, i) => Math.round(a * o.fps) + i).every(f => blankAt(o, f)) } })
  return { pieces: out, unknown }
}
