#!/usr/bin/env node
// 门岗：官网模型作品数据（marketing/content/works/<slug>.json）形状、作者排除名单、日期与媒体来源检查。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateClipScreen } from './marketing/library/clip-screen.mjs'
import { validateClipEntry } from './marketing/library/clips.mjs'
import { readSiteFilmsManifest, validateSiteDownloadEntry, validateSiteFilmEntry } from './marketing/site-films-manifest.mjs'
import { catalogEligibleModels } from './marketing/library/data.mjs'
import {
  ALLOWED_REPO_MEDIA_LICENSES,
  WORK_URL_SHAPES,
  isExcludedWorkAuthor,
  isExcludedWorkUrl,
  validateRepoMedia,
} from './marketing/library/works.mjs'

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
function resolveRootArg(argv = process.argv.slice(2)) {
  const idx = argv.indexOf('--root')
  return idx >= 0 && argv[idx + 1] ? path.resolve(argv[idx + 1]) : DEFAULT_ROOT
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MEDIA_EXT_RE = /\.(?:mp4|gif|webm|mov|m4v|jpg|jpeg|png|webp|avif)(?:[?#"'\s]|$)/i
const FORBIDDEN_MEDIA_HOST_RE =
  /(?:^|\/\/|\.)(?:r2\.dev|pbs\.twimg\.com|video\.twimg\.com|hdslb\.com|akamaized\.net|ytimg\.com|ggpht\.com)(?:\/|$)/i

function loadEligibleSlugs(root) {
  const siteDataPath = path.join(root, 'marketing/data/site-data.json')
  const siteData = JSON.parse(fs.readFileSync(siteDataPath, 'utf8'))
  return new Set(catalogEligibleModels(siteData).map((m) => m.slug))
}

function collectForbiddenMediaStrings(work, allowValidRepoMedia) {
  const copy = structuredClone(work)
  if (allowValidRepoMedia && copy.media && typeof copy.media === 'object') {
    delete copy.media.url
  }
  const findings = []
  const visit = (val, at) => {
    if (typeof val === 'string') {
      if (MEDIA_EXT_RE.test(val) || FORBIDDEN_MEDIA_HOST_RE.test(val)) {
        findings.push(`${at}: ${val}`)
      }
      return
    }
    if (Array.isArray(val)) {
      val.forEach((item, idx) => visit(item, `${at}[${idx}]`))
      return
    }
    if (val && typeof val === 'object') {
      for (const [k, v] of Object.entries(val)) {
        visit(v, `${at}.${k}`)
      }
    }
  }
  visit(copy, 'work')
  return findings
}

export function validateWorksDirectory({ worksDir, eligibleSlugs }) {
  const errors = []
  if (!fs.existsSync(worksDir)) {
    return { errors, fileCount: 0, workCount: 0 }
  }
  const files = fs
    .readdirSync(worksDir)
    .filter((name) => name.endsWith('.json'))
    .sort()

  const docsBySlug = new Map()
  for (const file of files) {
    const slug = file.replace(/\.json$/, '')
    const abs = path.join(worksDir, file)
    let doc
    try {
      doc = JSON.parse(fs.readFileSync(abs, 'utf8'))
    } catch (error) {
      errors.push(`${file}: JSON 解析失败（${error.message}）`)
      continue
    }
    docsBySlug.set(slug, { file, doc })
  }

  let workCount = 0
  for (const [slug, { file, doc }] of docsBySlug.entries()) {
    if (!eligibleSlugs.has(slug)) {
      errors.push(`${file}: slug "${slug}" 不在官网模型目录中`)
    }
    if (doc.slug !== slug) {
      errors.push(`${file}: doc.slug ("${doc.slug}") 必须等于文件名 "${slug}"`)
    }

    if (doc.sameModelAs != null) {
      if (typeof doc.sameModelAs !== 'string' || !eligibleSlugs.has(doc.sameModelAs)) {
        errors.push(`${file}: sameModelAs ("${doc.sameModelAs}") 必须是有效模型 slug`)
      } else if (doc.sameModelAs === slug) {
        errors.push(`${file}: sameModelAs 不能指向自己`)
      } else {
        const target = docsBySlug.get(doc.sameModelAs)
        if (target?.doc.sameModelAs) {
          errors.push(`${file}: sameModelAs 不能链式跳转（${doc.sameModelAs} 也设了 sameModelAs）`)
        }
      }
      if (doc.works != null && (!Array.isArray(doc.works) || doc.works.length > 0)) {
        errors.push(`${file}: 设了 sameModelAs 时 works 必须为空数组或省略`)
      }
      continue
    }

    if (!Array.isArray(doc.works)) {
      errors.push(`${file}: works 必须是数组`)
      continue
    }

    if (!Array.isArray(doc.searched) || doc.searched.length < 3) {
      errors.push(`${file}: searched 至少 3 条（平台 + 搜索词 + 日期）`)
    } else {
      doc.searched.forEach((entry, idx) => {
        if (!entry?.platform || !entry?.query || !DATE_RE.test(entry?.date || '')) {
          errors.push(`${file}: searched[${idx}] 必须含 platform、query 与 YYYY-MM-DD date`)
        }
      })
    }

    if (doc.collection != null) {
      if (!WORK_URL_SHAPES.github.test(doc.collection.url || '')) {
        errors.push(`${file}: collection.url 必须是规范 GitHub 仓库地址`)
      }
    }

    const seenUrls = new Set()
    doc.works.forEach((w, idx) => {
      workCount += 1
      const at = `${slug}#${idx}`
      const urlShape = WORK_URL_SHAPES[w?.platform]
      if (!urlShape) {
        errors.push(`${at}: platform 只能是 ${Object.keys(WORK_URL_SHAPES).join('/')}`)
        return
      }
      if (!urlShape.test(String(w.url || ''))) {
        errors.push(`${at}: url 形状不合规范：${w.url}`)
      }
      if (seenUrls.has(w.url)) {
        errors.push(`${at}: url 重复：${w.url}`)
      }
      seenUrls.add(w.url)

      if (!w.author || typeof w.author !== 'string' || isExcludedWorkAuthor(w.author)) {
        errors.push(`${at}: author 缺失或属于排除名单中的别家创作平台：${w.author}`)
      }
      if (isExcludedWorkUrl(w.url)) {
        errors.push(`${at}: url 属于排除名单（搬运厂商发布片）：${w.url}`)
      }
      if (!DATE_RE.test(w.publishedAt || '') || !DATE_RE.test(w.checkedAt || '')) {
        errors.push(`${at}: publishedAt / checkedAt 必须是 YYYY-MM-DD`)
      }
      if (typeof w.readBack !== 'string' || w.readBack.trim().length < 4) {
        errors.push(`${at}: readBack 必须写原帖标题或原文（至少 4 个字符）`)
      }
      if (typeof w.usesModelEvidence !== 'string' || !w.usesModelEvidence.trim()) {
        errors.push(`${at}: usesModelEvidence 必须写明使用该模型的依据`)
      }

      const m = w.metrics ?? {}
      if (w.platform === 'bilibili' || w.platform === 'youtube') {
        if (!Number.isInteger(m.views) || m.views < 0) {
          errors.push(`${at}: 视频必须有非负整数 metrics.views`)
        }
      }
      if (w.platform === 'x') {
        if (m.likes != null && (!Number.isInteger(m.likes) || m.likes < 0)) {
          errors.push(`${at}: X 作品 metrics.likes 必须是非负整数或 null`)
        }
      }
      if (w.platform === 'github') {
        if (!Number.isInteger(m.stars) || m.stars < 0) {
          errors.push(`${at}: GitHub 作品必须有非负整数 metrics.stars`)
        }
        if (!('license' in w)) {
          errors.push(`${at}: GitHub 作品必须声明 license`)
        }
      }

      if (w.via != null) {
        if (
          typeof w.via !== 'object' ||
          typeof w.via.name !== 'string' ||
          !w.via.name.trim() ||
          !WORK_URL_SHAPES.github.test(String(w.via.url || ''))
        ) {
          errors.push(`${at}: via 必须包含非空 name 与规范 GitHub 仓库 url`)
        }
      }

      let allowValidRepoMedia = false
      if (w.platform === 'github') {
        const mediaCheck = validateRepoMedia(w)
        if (!mediaCheck.ok) {
          errors.push(
            `${at}: GitHub 作品必须提供同仓库 40 位提交号固定的 jsDelivr 演示媒体且许可证属于白名单（${[...ALLOWED_REPO_MEDIA_LICENSES].join(', ')}），失败原因：${mediaCheck.reason}`,
          )
        } else {
          allowValidRepoMedia = true
        }
      } else if (w.media != null) {
        errors.push(`${at}: 非 GitHub 作品不许携带 media 字段（作品墙只放清单里转存的片段）`)
      }

      const forbiddenMedia = collectForbiddenMediaStrings(w, allowValidRepoMedia)
      for (const hit of forbiddenMedia) {
        errors.push(`${at}: 不许出现第三方或未固定提交号的媒体文件地址（${hit}）`)
      }
    })
  }

  return { errors, fileCount: files.length, workCount }
}

/** 转存片段清单（marketing/content/clips/<slug>.json）：每条规格合规，且 workUrl 必须是同一模型作品文件里的一条。 */
export function validateClipsDirectory({ clipsDir, worksDir, eligibleSlugs }) {
  const errors = []
  if (!fs.existsSync(clipsDir)) return { errors, clipCount: 0 }
  const seenIds = new Set()
  let clipCount = 0
  for (const file of fs.readdirSync(clipsDir).filter((n) => n.endsWith('.json') && !n.startsWith('_')).sort()) {
    const slug = file.replace(/\.json$/, '')
    let doc
    try {
      doc = JSON.parse(fs.readFileSync(path.join(clipsDir, file), 'utf8'))
    } catch (error) {
      errors.push(`${file}: JSON 解析失败（${error.message}）`)
      continue
    }
    if (!eligibleSlugs.has(slug)) errors.push(`${file}: slug "${slug}" 不在官网模型目录中`)
    if (doc.slug !== slug) errors.push(`${file}: doc.slug 必须等于文件名`)
    const worksFile = path.join(worksDir, file)
    const workUrls = new Set(fs.existsSync(worksFile) ? (JSON.parse(fs.readFileSync(worksFile, 'utf8')).works ?? []).map((w) => w.url) : [])
    for (const [idx, clip] of (doc.clips ?? []).entries()) {
      clipCount += 1
      const at = `${file}#${idx}`
      errors.push(...validateClipEntry(clip, at))
      errors.push(...validateClipScreen(clip, slug, at))
      if (clip?.workUrl && !workUrls.has(clip.workUrl)) errors.push(`${at}: workUrl 不在 content/works/${file} 里：${clip.workUrl}`)
      if (seenIds.has(clip?.id)) errors.push(`${at}: id 重复：${clip.id}`)
      seenIds.add(clip?.id)
    }
  }
  return { errors, clipCount }
}

export function validateSiteFilmsManifest(root) {
  const errors = []
  const manifest = readSiteFilmsManifest(root)
  if (manifest.bucket !== 'nomi-site-clips') errors.push(`site-films.json: bucket 必须是 nomi-site-clips（当前 ${manifest.bucket}）`)
  if (manifest.prefix !== 'clips/') errors.push(`site-films.json: prefix 必须是 clips/（当前 ${manifest.prefix}）`)
  const seen = new Set()
  const items = manifest.items ?? []
  for (const [idx, item] of items.entries()) {
    errors.push(...validateSiteFilmEntry(item, `site-films.json#${idx}`))
    if (seen.has(item?.id)) errors.push(`site-films.json#${idx}: id 重复：${item?.id}`)
    seen.add(item?.id)
  }
  for (const [idx, item] of (manifest.downloads ?? []).entries()) {
    errors.push(...validateSiteDownloadEntry(item, `site-films.json downloads#${idx}`))
    if (seen.has(item?.id)) errors.push(`site-films.json downloads#${idx}: id 重复：${item?.id}`)
    seen.add(item?.id)
  }
  return { errors, filmCount: items.length }
}

export function main({ root = resolveRootArg(), log = console.log, error = console.error } = {}) {
  const worksDir = path.join(root, 'marketing/content/works')
  const eligibleSlugs = loadEligibleSlugs(root)
  const { errors, fileCount, workCount } = validateWorksDirectory({ worksDir, eligibleSlugs })
  const clipsDir = path.join(root, 'marketing/content/clips')
  const clipResult = validateClipsDirectory({ clipsDir, worksDir, eligibleSlugs })
  const filmResult = validateSiteFilmsManifest(root)
  const all = [...errors, ...clipResult.errors, ...filmResult.errors]
  if (all.length > 0) {
    error(`✖ check-site-works 未通过（${all.length} 处）：`)
    for (const msg of all) error(`  - ${msg}`)
    return 1
  }
  log(`✅ check-site-works 通过：${fileCount} 份模型作品文件，${workCount} 条作品，${clipResult.clipCount} 条转存片段，${filmResult.filmCount} 条官网影片`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
