#!/usr/bin/env node
// 选片助手（本机跑，不进 CI）：给一个模型页出「候选片联系表」，人看图挑窗口，再一条命令登记并转码。
//   sheet <slug> [最多几条作品，默认 8]   为排名靠前的视频作品各取 3 个候选窗口（每个 8 秒，看开头 / 中间 / 结尾三帧），拼成一张图
//   pick <slug> <视频号.窗口号> …         把挑中的窗口登记进清单并 build（片源缓存在 $NOMI_CLIPS_WORKDIR/raw，YouTube 直链约 6 小时过期，挑完立刻跑）
// 只收源画面 16:9（±3%）、宽 ≥480 的视频；竖屏和别的比例直接跳过，不裁剪凑数。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readClipsDoc } from '../marketing/library/clips.mjs'
import { resolveFactOwner, selectWorksForLocale } from '../marketing/library/works.mjs'
import { fetchSource, pickYoutubeStreams, sourceRef, tikhubStreams, workdirOf } from './clips-source.mjs'
import { probe } from './clips-media.mjs'

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const WINDOW = 8
const here = path.dirname(fileURLToPath(import.meta.url))

function windowsFor(duration) {
  if (duration < 5.5) return []
  if (duration <= WINDOW + 1) return [[0, Math.min(duration, 10)]]
  return [0.2, 0.5, 0.8].map((f) => {
    const start = Math.max(0, Math.min(duration - WINDOW, duration * f - WINDOW / 2))
    return [Math.round(start * 2) / 2, Math.round(start * 2) / 2 + WINDOW]
  }).filter(([a], i, all) => all.findIndex(([b]) => Math.abs(b - a) < 2) === i)
}

function frame(input, t, out) {
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(t), '-i', input, '-frames:v', '1', '-vf', 'scale=352:-2', out], { stdio: 'ignore', timeout: 90_000 })
    return existsSync(out)
  } catch { return false }
}

async function scoutOne(work, workdir, dir) {
  const ref = sourceRef(work.url)
  let duration
  let input
  let dims
  if (ref.platform === 'youtube') {
    const data = await tikhubStreams(ref.id, workdir)
    const v = pickYoutubeStreams(data)
    const vs = v.video ?? v.combined
    duration = Number(data.length_seconds)
    input = vs.url
    dims = { width: vs.width, height: vs.height }
  } else {
    const { file } = await fetchSource(work.url, { start: 0, end: 10 }, workdir)
    const p = probe(file)
    duration = p.duration
    input = file
    dims = { width: p.width, height: p.height }
  }
  const ok = dims.width && Math.abs(dims.width / dims.height - 16 / 9) < 0.03 * (16 / 9) && dims.width >= 480
  const wins = ok ? windowsFor(duration) : []
  const cells = []
  for (const [wi, [a, b]] of wins.entries()) {
    for (const [fi, t] of [a + 0.5, (a + b) / 2, b - 0.5].entries()) {
      const png = path.join(dir, `${ref.short}-${wi}-${fi}.png`)
      cells.push({ png: frame(input, t, png) ? png : null, t: clock(t), gap: fi === 0 && wi > 0, wi })
    }
  }
  return { work, ref, duration, dims, ok, wins, cells }
}

async function sheet(slug, limit = 8) {
  const workdir = workdirOf()
  const dir = path.join(workdir, 'scout', slug)
  mkdirSync(dir, { recursive: true })
  const { ownerSlug } = resolveFactOwner(slug, { locale: 'zh-CN' })
  const have = new Set((readClipsDoc(ownerSlug)?.clips ?? []).map((c) => c.workUrl))
  const works = selectWorksForLocale(ownerSlug, 'zh-CN').items.filter((w) => ['youtube', 'bilibili', 'x'].includes(w.platform) && !have.has(w.url)).slice(0, limit)
  const out = []
  for (let i = 0; i < works.length; i += 3) {
    out.push(...(await Promise.all(works.slice(i, i + 3).map((w) => scoutOne(w, workdir, dir).catch((e) => ({ work: w, error: String(e.message).slice(0, 80), cells: [], wins: [] }))))))
  }
  const rows = out.map((o, i) => ({
    label: [`#${i} ${o.work.platform} ${o.dims ? `${o.dims.width}x${o.dims.height}` : ''}`, o.error ? `ERR ${o.error}` : `${clock(o.duration ?? 0)} ${o.ok ? '' : 'SKIP 非16:9/窄'}`, String(o.work.readBack ?? '').slice(0, 30), String(o.work.readBack ?? '').slice(30, 60), (o.work.author ?? '').slice(0, 28)],
    cells: o.cells.filter((c) => c.png),
  }))
  const spec = path.join(dir, 'sheet.json')
  const png = path.join(dir, 'sheet.png')
  writeFileSync(spec, JSON.stringify({ out: png, rows }))
  execFileSync('python3', ['-I', path.join(workdir, 'sheet.py'), spec])
  writeFileSync(path.join(dir, 'scout.json'), JSON.stringify(out.map((o) => ({ url: o.work.url, wins: o.wins, ok: o.ok, error: o.error ?? null }))))
  console.log(png)
}

function pick(slug, picks) {
  const workdir = workdirOf()
  const scout = JSON.parse(readFileSync(path.join(workdir, 'scout', slug, 'scout.json'), 'utf8'))
  const { ownerSlug } = resolveFactOwner(slug, { locale: 'zh-CN' })
  for (const spec of picks) {
    const [v, w] = spec.split('.').map(Number)
    const [start, end] = scout[v].wins[w]
    execFileSync('node', [path.join(here, 'clips.mjs'), 'add', ownerSlug, scout[v].url, String(start), String(end)], { stdio: 'inherit' })
  }
  execFileSync('node', [path.join(here, 'clips.mjs'), 'build'], { stdio: 'inherit' })
}

const [cmd, slug, ...rest] = process.argv.slice(2)
if (cmd === 'sheet') await sheet(slug, rest[0] ? Number(rest[0]) : 8)
else if (cmd === 'pick') pick(slug, rest)
else {
  console.error('用法：node scripts/site/clips-scout.mjs <sheet|pick> <slug> …')
  process.exit(2)
}
