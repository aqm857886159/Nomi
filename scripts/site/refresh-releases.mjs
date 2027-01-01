#!/usr/bin/env node
// 官网发版元数据的唯一写口（pnpm run site:refresh-releases）：
// 读正式版 git 标签（vX.Y.Z），把版本号和同一标签的 Electron 版本一起写进 marketing/data/site-data.json，
// 把全部正式版标签的创建日期写进 marketing/data/release-dates.json。
// 拿不到 git 标签或一个正式版标签都没有时直接报错退出，绝不静默写出 null 或空表。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { writeFileAtomicSync } from '../lib/atomicFile.mjs'
import { compareVersions, latestStableVersion, parseStableVersion, readSiteRelease } from './released-version.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const DEFAULT_SITE_DATA_FILE = path.join(REPO_ROOT, 'marketing/data/site-data.json')
export const DEFAULT_RELEASE_DATES_FILE = path.join(REPO_ROOT, 'marketing/data/release-dates.json')

const STABLE_TAG_DATE_LINE = /^(v\d+\.\d+\.\d+)\s+(\d{4}-\d{2}-\d{2})$/

export function readGitReleaseTagLines(cwd = REPO_ROOT) {
  try {
    const out = execFileSync('git', ['tag', '-l', 'v*', '--format=%(refname:short) %(creatordate:short)'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`无法读取 git 发布标签：${detail}`, { cause: error })
  }
}

/**
 * 每个模型从哪个正式版起在内置目录里：按版本从旧到新读各标签自带的 site-data.json。
 * 最早那份清单里就有的模型记 null（能用，但说不出确切起始版本，页面不许编一个）。
 */
function firstReleaseByModel(cwd, tags) {
  const since = {}
  let isOldest = true
  for (const { tag } of tags) {
    let listed
    try {
      listed = JSON.parse(execFileSync('git', ['show', `refs/tags/${tag}:marketing/data/site-data.json`], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 })).models
    } catch {
      continue
    }
    if (!Array.isArray(listed)) continue
    for (const { slug } of listed) if (!(slug in since)) since[slug] = isOldest ? null : tag.slice(1)
    isOldest = false
  }
  return Object.fromEntries(Object.entries(since).sort(([a], [b]) => a.localeCompare(b)))
}

export function refreshSiteReleases({
  cwd = REPO_ROOT,
  releasedVersion,
  siteDataFile = path.join(cwd, 'marketing/data/site-data.json'),
  releaseDatesFile = path.join(cwd, 'marketing/data/release-dates.json'),
} = {}) {
  const lines = readGitReleaseTagLines(cwd)
  const entries = []
  for (const rawLine of lines) {
    const match = STABLE_TAG_DATE_LINE.exec(String(rawLine).trim())
    if (!match) continue
    const parsed = parseStableVersion(match[1])
    if (!parsed) continue
    entries.push({ tag: match[1], parsed, date: match[2] })
  }

  if (entries.length === 0) {
    throw new Error('未找到任何正式版 git 标签（vX.Y.Z）；浅克隆或未拉取标签时请先运行 git fetch --tags origin')
  }

  entries.sort((left, right) => compareVersions(right.parsed, left.parsed))

  let resolvedVersion
  if (releasedVersion !== undefined && releasedVersion !== '') {
    const overrideParsed = parseStableVersion(releasedVersion)
    if (!overrideParsed) {
      throw new Error(`无效的发布版本号（releasedVersion）：${releasedVersion}`)
    }
    resolvedVersion = overrideParsed.join('.')
  } else {
    resolvedVersion = latestStableVersion(entries.map((entry) => entry.tag))
    if (!resolvedVersion) {
      throw new Error('无法从正式版 git 标签算出最新已发布版本号')
    }
  }

  const tag = `v${resolvedVersion}`
  if (!entries.some((entry) => entry.tag === tag)) throw new Error(`未找到正式版标签 ${tag}`)
  const manifest = JSON.parse(execFileSync('git', ['show', `refs/tags/${tag}:package.json`], { cwd, encoding: 'utf8' }))
  if (manifest.version !== resolvedVersion) throw new Error(`${tag} 与其 package.json 版本 ${manifest.version} 不符`)
  const release = readSiteRelease({ releasedVersion: manifest.version, releasedElectronVersion: manifest.devDependencies?.electron })
  const dates = Object.fromEntries(entries.map((entry) => [entry.tag, entry.date]))
  const modelSince = firstReleaseByModel(cwd, [...entries].reverse())
  const priorSiteData = JSON.parse(fs.readFileSync(siteDataFile, 'utf8'))
  const nextSiteData = { ...priorSiteData, ...release }

  fs.mkdirSync(path.dirname(siteDataFile), { recursive: true })
  fs.mkdirSync(path.dirname(releaseDatesFile), { recursive: true })
  writeFileAtomicSync(siteDataFile, `${JSON.stringify(nextSiteData, null, 2)}\n`, { fsync: false })
  writeFileAtomicSync(releaseDatesFile, `${JSON.stringify({ schemaVersion: 1, dates, modelSince }, null, 2)}\n`, { fsync: false })

  return { ...release, tagCount: entries.length, dates }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const envOverride = process.env.NOMI_SITE_RELEASED_VERSION
    const result = refreshSiteReleases({
      cwd: process.cwd(),
      ...(envOverride !== undefined && envOverride !== '' ? { releasedVersion: envOverride } : {}),
    })
    console.log(`refreshed site releases: releasedVersion=${result.releasedVersion}, Electron=${result.releasedElectronVersion}, tags=${result.tagCount}`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
