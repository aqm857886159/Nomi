#!/usr/bin/env node
// 模型页转存短片流水线（本机跑，不进 CI）：
//   add <slug> <原帖地址> <起秒> <止秒> [x,y,w,h] --curation '<JSON>'   在清单里登记一条（还没转码）；--curation 必填：{reviewer,date,ip,music,sexual,ui,celeb,weak}，后六项各 none/hit
//   build [id ...]                                    下载 → 截取 → 转码 → 认画面上的字，写回清单（缺 sha256 的，或指定 id）；认出别的模型名就报错
//   read-screen [id ...]                              只认画面上的字（本机没有成片就从官网取，核对指纹）。一条短片必须从头到尾是同一个模型
//   cover [id ...] [--at 秒|none]                     横屏片挑模型库卡片封面帧（没字没黑边）；build 会自动做
//   upload [id ...]                                   传到 R2（内容一样就跳过）
//   upload-films <本机目录> [id ...] [--dry-run]      按 marketing/content/site-films.json 上传官网影片和整包到 R2（内容一样就跳过、传完核校验和；写了 id 就只传那几条）
//   takedown <id> [原因]                              下架：删 R2 对象 + 删所有清单里的条目，并记进 _takedowns.json（之后不许再登记）
// 中间文件放 $NOMI_CLIPS_WORKDIR（仓库之外）。怎么用、下架流程见 docs/engineering/site-clips.md。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateClipScreen } from '../marketing/library/clip-screen.mjs'
import { CLIPS_DIR, validateCuration, clipKey, clipCoverKey, clipPosterKey, clipPreviewKey } from '../marketing/library/clips.mjs'
import { readSiteFilmsManifest, siteDownloadKey, siteFilmKey, validateSiteDownloadEntry, validateSiteFilmEntry } from '../marketing/site-films-manifest.mjs'
import { makeCover } from './clips-cover.mjs'
import { readClipScreen } from './clips-screen.mjs'
import { cutClip, sha256File } from './clips-media.mjs'
import { deleteObject, uploadObject } from './clips-r2.mjs'
import { fetchSource, sourceRef, workdirOf } from './clips-source.mjs'

const dirPath = fileURLToPath(CLIPS_DIR)
const manifestFile = (slug) => path.join(dirPath, `${slug}.json`)

function readManifest(slug) {
  return existsSync(manifestFile(slug)) ? JSON.parse(readFileSync(manifestFile(slug), 'utf8')) : { slug, clips: [] }
}
const writeManifest = (doc) => writeFileSync(manifestFile(doc.slug), `${JSON.stringify(doc, null, 2)}\n`)
const allManifests = () => (existsSync(dirPath) ? readdirSync(dirPath).filter((f) => f.endsWith('.json') && !f.startsWith('_')).map((f) => readManifest(f.slice(0, -5))) : [])

/** id 由原帖和起点秒数决定：同一段不会登记两次；换模型页复用同一段时，同一个 id、同一个 R2 对象。 */
export const clipIdFor = (workUrl, start) => `${sourceRef(workUrl).short}-${Math.floor(start)}`.toLowerCase()

function selected(ids) {
  const all = allManifests().flatMap((doc) => doc.clips.map((clip) => ({ doc, clip })))
  return ids.length ? all.filter(({ clip }) => ids.includes(clip.id)) : all
}

async function build(ids, workdir) {
  const todo = selected(ids).filter(({ clip }) => ids.length || !clip.sha256 || !clip.previewSha256)
  for (const { doc, clip } of todo) {
    console.log(`build ${clip.id}`)
    const { file, offset } = await fetchSource(clip.workUrl, clip, workdir)
    const out = cutClip({ sourceFile: file, offset, clip, crop: clip.crop, outDir: path.join(workdir, 'out') })
    const fields = { ...out }
    delete fields.files
    Object.assign(clip, fields, { durationSec: Number((clip.end - clip.start).toFixed(2)) })
    clip.screen = readClipScreen(out.files.mp4, workdir)
    if (clip.width > clip.height) clip.cover = makeCover(out.files.mp4, { id: clip.id, outDir: path.join(workdir, 'out'), workdir })
    writeManifest(doc)
    console.log(`  ${out.width}x${out.height} ${(out.bytes / 1e6).toFixed(2)}MB`)
  }
  assertOneModel(todo)
}

function assertOneModel(todo) {
  const errors = todo.flatMap(({ doc, clip }) => validateClipScreen(clip, doc.slug, `${doc.slug}.json`))
  if (errors.length) throw new Error(`画面上的字没过（选片标准：从头到尾是同一个模型）：\n${errors.join('\n')}`)
}

/** 本机的成片；没有就从官网取，指纹要和清单一致。 */
function localClip(clip, dir) {
  const file = path.join(dir, `${clip.id}.mp4`)
  if (!existsSync(file) || sha256File(file) !== clip.sha256) {
    execFileSync('curl', ['-fsS', '--retry', '5', '--retry-all-errors', '--max-time', '120', '-o', file, `https://nomiaqm.com/${clipKey(clip.id)}`])
  }
  if (sha256File(file) !== clip.sha256) throw new Error(`${clip.id}: 本机成片和清单指纹不一样`)
  return file
}

function covers(args, workdir) {
  const at = args.indexOf('--at')
  const ids = at >= 0 ? args.filter((_, i) => i !== at && i !== at + 1) : args
  if (at >= 0 && ids.length !== 1) throw new Error('用法：cover <id> --at <秒|none>')
  const dir = path.join(workdir, 'out')
  mkdirSync(dir, { recursive: true })
  const todo = selected(ids).filter(({ clip }) => clip.width > clip.height && (ids.length || clip.cover?.of !== clip.sha256))
  for (const { doc, clip } of todo) {
    clip.cover = makeCover(localClip(clip, dir), { id: clip.id, outDir: dir, workdir, ...(at >= 0 ? { at: args[at + 1] === 'none' ? null : Number(args[at + 1]) } : {}) })
    // 同一份清单在 selected 里各读一次，写之前重读，只改这一条。
    const fresh = readManifest(doc.slug)
    fresh.clips.find((item) => item.id === clip.id).cover = clip.cover
    writeManifest(fresh)
    console.log(`cover ${clip.id}: ${clip.cover.at === null ? '整条没有干净的帧' : `${clip.cover.at}s`}`)
  }
}

async function readScreens(ids, workdir) {
  const todo = selected(ids).filter(({ clip }) => ids.length || clip.screen?.sha256 !== clip.sha256)
  const dir = path.join(workdir, 'out')
  mkdirSync(dir, { recursive: true })
  for (const { doc, clip } of todo) {
    clip.screen = readClipScreen(localClip(clip, dir), workdir)
    writeManifest(doc)
    console.log(`read-screen ${clip.id}: ${clip.screen.names.map(([, line]) => line).join(' | ') || '没有模型名'}`)
  }
  assertOneModel(todo)
}

function upload(ids, workdir) {
  for (const { clip } of selected(ids)) {
    if (!clip.sha256) throw new Error(`${clip.id} 还没 build`)
    const dir = path.join(workdir, 'out')
    const mp4 = uploadObject({ key: clipKey(clip.id), file: path.join(dir, `${clip.id}.mp4`), contentType: 'video/mp4', sha256: clip.sha256 })
    const webp = uploadObject({ key: clipPosterKey(clip.id), file: path.join(dir, `${clip.id}.webp`), contentType: 'image/webp', sha256: clip.posterSha256 })
    const preview = uploadObject({ key: clipPreviewKey(clip.id), file: path.join(dir, `${clip.id}.preview.mp4`), contentType: 'video/mp4', sha256: clip.previewSha256 })
    const cover = clip.cover?.sha256
      ? uploadObject({ key: clipCoverKey(clip.id), file: path.join(dir, `${clip.id}-cover.webp`), contentType: 'image/webp', sha256: clip.cover.sha256 })
      : '无'
    console.log(`upload ${clip.id}: mp4 ${mp4}, webp ${webp}, preview ${preview}, cover ${cover}`)
  }
}

const takedownFile = path.join(dirPath, '_takedowns.json')
const readTakedowns = () => (existsSync(takedownFile) ? JSON.parse(readFileSync(takedownFile, 'utf8')) : [])

function takedown(id, reason = '') {
  if (!id) throw new Error('用法：takedown <id>')
  deleteObject(clipKey(id))
  deleteObject(clipPosterKey(id))
  deleteObject(clipPreviewKey(id))
  if (allManifests().some((doc) => doc.clips.some((c) => c.id === id && c.cover?.sha256))) deleteObject(clipCoverKey(id))
  let removed = 0
  for (const doc of allManifests()) {
    const kept = doc.clips.filter((c) => c.id !== id)
    if (kept.length !== doc.clips.length) {
      removed += doc.clips.length - kept.length
      writeManifest({ ...doc, clips: kept })
    }
  }
  writeFileSync(takedownFile, `${JSON.stringify([...readTakedowns().filter((t) => t.id !== id), { id, date: new Date().toISOString().slice(0, 10), reason }], null, 2)}\n`)
  console.log(`takedown ${id}: R2 对象已删，清单里删了 ${removed} 条。重新构建并发布官网后，格子才会从页面消失。`)
}

function add(args) {
  const at = args.indexOf('--curation')
  const curation = at >= 0 ? JSON.parse(args[at + 1] ?? 'null') : undefined
  const [slug, workUrl, start, end, crop] = at >= 0 ? args.filter((_, i) => i !== at && i !== at + 1) : args
  const curationErrors = validateCuration(curation, 'add')
  if (curationErrors.length) throw new Error(`选片审核不通过，拒绝登记：\n${curationErrors.join('\n')}`)
  const doc = readManifest(slug)
  const id = clipIdFor(workUrl, Number(start))
  if (readTakedowns().some((t) => t.id === id)) throw new Error(`已下架过，不许再登记：${id}`)
  if (doc.clips.some((c) => c.id === id)) throw new Error(`已登记：${id}`)
  const [x, y, w, h] = crop ? crop.split(',').map(Number) : []
  doc.clips.push({ id, workUrl, start: Number(start), end: Number(end), ...(crop ? { crop: { x, y, w, h } } : {}), curation })
  writeManifest(doc)
  console.log(`added ${id}`)
}

function uploadFilms(args) {
  const dryRun = args.includes('--dry-run')
  const [dir, ...ids] = args.filter((arg) => !arg.startsWith('--'))
  if (!dir) throw new Error('用法：pnpm run site:clips -- upload-films <本机视频目录> [id ...] [--dry-run]')
  const manifest = readSiteFilmsManifest()
  const all = [
    ...(manifest.items ?? []).map((item) => ({ ...item, ext: 'mp4', contentType: 'video/mp4', key: siteFilmKey(item.id), validate: validateSiteFilmEntry })),
    ...(manifest.downloads ?? []).map((item) => ({ ...item, ext: 'zip', contentType: 'application/zip', key: siteDownloadKey(item.id), validate: validateSiteDownloadEntry })),
  ]
  const unknown = ids.filter((id) => !all.some((item) => item.id === id))
  if (unknown.length) throw new Error(`清单里没有：${unknown.join('、')}`)
  const items = ids.length ? all.filter((item) => ids.includes(item.id)) : all
  if (!items.length) throw new Error('marketing/content/site-films.json 清单为空')
  let uploaded = 0
  let skipped = 0
  for (const [index, item] of items.entries()) {
    const errors = item.validate(item, item.id ?? `#${index}`)
    if (errors.length) throw new Error(`清单格式有误：\n${errors.join('\n')}`)
    const file = path.join(dir, `${item.id}.${item.ext}`)
    if (!existsSync(file)) throw new Error(`缺少本地文件：${file}`)
    const size = statSync(file).size
    if (size !== item.bytes) throw new Error(`${item.id}.${item.ext} 体积不符：本地 ${size}，清单 ${item.bytes}`)
    const actualSha = sha256File(file)
    if (actualSha !== item.sha256) throw new Error(`${item.id}.${item.ext} sha256 不符：本地 ${actualSha}，清单 ${item.sha256}`)
    const { key, contentType } = item
    if (dryRun) {
      console.log(`[${index + 1}/${items.length}] ${key}: verified local sha256 (${(size / 1e6).toFixed(2)} MB)`)
      continue
    }
    const status = uploadObject({ key, file, contentType, sha256: item.sha256 })
    if (status === 'uploaded') uploaded += 1
    else skipped += 1
    console.log(`[${index + 1}/${items.length}] ${key}: ${status}`)
  }
  if (dryRun) console.log(`dry-run 完成：${items.length} 个文件全部通过本地大小与 sha256 校验`)
  else console.log(`upload-films 完成：上传 ${uploaded} 个，跳过 ${skipped} 个，共 ${items.length} 个（全部已核对远端 sha256）`)
}

const [cmd, ...rest] = process.argv.slice(2).filter((arg, index) => !(index === 0 && arg === '--'))
if (cmd === 'add') add(rest)
else if (cmd === 'build') await build(rest, workdirOf())
else if (cmd === 'read-screen') await readScreens(rest, workdirOf())
else if (cmd === 'upload') upload(rest, workdirOf())
else if (cmd === 'cover') covers(rest, workdirOf())
else if (cmd === 'upload-films') uploadFilms(rest)
else if (cmd === 'takedown') takedown(rest[0], rest.slice(1).join(' '))
else {
  console.error('用法：pnpm run site:clips <add|build|read-screen|cover|upload|upload-films|takedown> …（见 docs/engineering/site-clips.md）')
  process.exit(2)
}
