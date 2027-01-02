// 模型页转存短片的唯一 owner：清单形状、R2 键、成片规格、作品墙行规则都只在这里定义。
// 页面生成器、门岗 check-site-works、流水线脚本 scripts/site/clips.mjs 共用这一份，不各写各的。
//
// 清单 marketing/content/clips/<slug>.json 只存「怎么截、截出来是什么」；作者、平台、播放量、发布日
// 不再抄一份，由 workUrl 回到 marketing/content/works/<slug>.json 里取（一处数据一个家）。
import { existsSync, readFileSync } from 'node:fs'

export const CLIPS_DIR = new URL('../../../marketing/content/clips/', import.meta.url)

export const CLIP_MIN_WIDTH = 480
export const CLIP_MIN_SECONDS = 5
export const CLIP_MAX_SECONDS = 10
/** 默认剪成横屏。社媒原片显式指定竖向裁框时，保留 9:16 的人物和产品。 */
export const CLIP_ASPECT = 16 / 9
export const clipAspect = (crop) => crop?.h > crop?.w ? 1 / CLIP_ASPECT : CLIP_ASPECT
/** 点开后画面最宽不超过成片宽的这个倍数，免得糊。 */
export const CLIP_MAX_UPSCALE = 1.25

export const CLIP_ID_RE = /^[a-z0-9][a-z0-9_-]{2,80}$/
export const clipKey = (id) => `clips/${id}.mp4`
export const clipPosterKey = (id) => `clips/${id}.webp`
/** 模型库卡片封面：另挑的一帧干净画面，只有横屏片有。 */
export const clipCoverKey = (id) => `clips/${id}-cover.webp`
/** 自动播放时用无音轨的轻量预览，长边 640。点听或放大时加载有声成片。 */
export const clipPreviewKey = (id) => `clips/${id}.preview.mp4`
/** 预览版的预算（check-site-works 与量具共用）：单条体积上限、宽度。 */
export const CLIP_PREVIEW_WIDTH = 640
export const CLIP_PREVIEW_MAX_BYTES = 450_000
/** 站内地址：由站点 worker 从 R2 按区间回出，见 worker/clipsBucket.ts。 */
export const clipSrc = (id) => `/${clipKey(id)}`
export const clipPosterSrc = (id) => `/${clipPosterKey(id)}`
export const clipCoverSrc = (id) => `/${clipCoverKey(id)}`
export const clipPreviewSrc = (id) => `/${clipPreviewKey(id)}`

export function readClipsDoc(slug, dir = CLIPS_DIR) {
  const fileUrl = new URL(`${slug}.json`, dir)
  if (!existsSync(fileUrl)) return null
  return JSON.parse(readFileSync(fileUrl, 'utf8'))
}

/**
 * 作品墙行规则（方案 A）：行数 = ⌈n÷3⌉，每行条数尽量平均，少的行放上面。
 * 返回每行条数，如 5 → [2, 3]、11 → [2, 3, 3, 3]。任何条数都排得齐、不留空格。
 */
export function wallRowCounts(n) {
  if (!Number.isInteger(n) || n < 1) return []
  const rows = Math.ceil(n / 3)
  const base = Math.floor(n / rows)
  const extra = n % rows
  return Array.from({ length: rows }, (_, r) => base + (r >= rows - extra ? 1 : 0))
}

/** 每格占 6 列网格的几列：一行 2 条各占 3 列，3 条各占 2 列。 */
export const wallSpan = (perRow) => 6 / perRow

/** m:ss（截取区间的显示）。 */
export function formatClock(seconds) {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export function formatClipRange(clip) {
  return `${formatClock(clip.start)}–${formatClock(clip.end)}`
}

/** 大格先给源像素多的片；播放量只决定入选，不决定位置（中英同一组，同一顺序）。 */
export function orderClips(entries) {
  return [...entries].sort((a, b) => {
    const area = b.clip.width * b.clip.height - a.clip.width * a.clip.height
    if (area !== 0) return area
    return a.clip.id < b.clip.id ? -1 : 1
  })
}

/** 选片标准六类（docs/engineering/site-clips.md「选片标准」）；每条清单必须逐类记判定，任一类为 hit 就不许上墙。 */
export const CURATION_CATEGORIES = ['ip', 'music', 'sexual', 'ui', 'celeb', 'weak']
const CURATION_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** curation 字段检查：审核人、日期、六类各自 none（未命中）或 hit（命中）。缺字段、缺类别、任一类 hit 都返回错误。 */
export function validateCuration(curation, at) {
  const errors = []
  if (!curation || typeof curation !== 'object') return [`${at}: 缺 curation（选片审核记录；add 时用 --curation 给出）`]
  if (typeof curation.reviewer !== 'string' || !curation.reviewer.trim()) errors.push(`${at}: curation.reviewer 必须写审核人`)
  if (!CURATION_DATE_RE.test(curation.date ?? '')) errors.push(`${at}: curation.date 必须是 YYYY-MM-DD`)
  for (const key of CURATION_CATEGORIES) {
    const v = curation[key]
    if (v !== 'none' && v !== 'hit') errors.push(`${at}: curation.${key} 必须是 none 或 hit`)
    else if (v === 'hit') errors.push(`${at}: 选片审核判了「${key}」命中，不许上作品墙，请 takedown`)
  }
  return errors
}

/** 清单条目形状检查；页面生成与门岗共用。返回错误文案数组，空数组即通过。 */
export function validateClipEntry(clip, at) {
  const errors = []
  const bad = (msg) => errors.push(`${at}: ${msg}`)
  if (typeof clip?.id !== 'string' || !CLIP_ID_RE.test(clip.id)) bad(`id 不合规范：${clip?.id}`)
  if (typeof clip?.workUrl !== 'string' || !clip.workUrl) bad('缺 workUrl（原帖地址，必须同时是该模型作品文件里的一条）')
  const { start, end } = clip ?? {}
  if (!(Number.isFinite(start) && Number.isFinite(end) && start >= 0)) bad('start / end 必须是秒数')
  else {
    const length = end - start
    if (length < CLIP_MIN_SECONDS - 0.2 || length > CLIP_MAX_SECONDS + 0.2) {
      bad(`截取长度 ${length.toFixed(1)} 秒，必须在 ${CLIP_MIN_SECONDS}–${CLIP_MAX_SECONDS} 秒之间`)
    }
  }
  if (!Number.isInteger(clip?.width) || clip.width < CLIP_MIN_WIDTH) bad(`成片宽 ${clip?.width} 小于 ${CLIP_MIN_WIDTH}`)
  else if (!Number.isInteger(clip.height) || Math.abs(clip.width / clip.height - clipAspect(clip.crop)) > 0.02) {
    bad(`成片与裁框方向不符或比例不对，应为 ${clipAspect(clip.crop) < 1 ? '9:16' : '16:9'}，实际 ${clip.width}×${clip.height}`)
  }
  if (clip?.crop != null) {
    const c = clip.crop
    if (!['x', 'y', 'w', 'h'].every((k) => Number.isInteger(c[k]) && c[k] >= 0)) bad('crop 必须是 {x,y,w,h} 整数像素')
  }
  if (!/^[0-9a-f]{64}$/.test(clip?.sha256 ?? '')) bad('缺 sha256（跑 pnpm run site:clips build 生成）')
  if (!/^[0-9a-f]{64}$/.test(clip?.posterSha256 ?? '')) bad('缺 posterSha256')
  if (!/^[0-9a-f]{64}$/.test(clip?.previewSha256 ?? '')) bad('缺 previewSha256（宫格预览版，重跑 site:clips build）')
  if (!Number.isInteger(clip?.previewBytes) || clip.previewBytes <= 0 || clip.previewBytes > CLIP_PREVIEW_MAX_BYTES) bad(`预览版体积 ${clip?.previewBytes} 超过 ${CLIP_PREVIEW_MAX_BYTES} 字节预算`)
  if (!Number.isInteger(clip?.bytes) || clip.bytes <= 0) bad('缺 bytes')
  if (clip?.width > clip?.height) {
    const cover = clip.cover
    const decided = cover && cover.of === clip.sha256 && (cover.at === null || (Number.isFinite(cover.at) && /^[0-9a-f]{64}$/.test(cover.sha256 ?? '')))
    if (!decided) bad('没挑过卡片封面帧（跑 pnpm run site:clips -- cover）')
  }
  errors.push(...validateCuration(clip?.curation, at))
  return errors
}
