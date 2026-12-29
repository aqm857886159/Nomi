#!/usr/bin/env node
// CI 专用：官网「已上线页面被删必须有 301」的基线比对。
// 构建（pnpm run build:site）只读已提交数据、不碰 git（见 docs/engineering/direction-checks/2026-12-13-site-build-no-git-tags.md），
// 所以和基线（ROOT_CAUSE_BASE_REF）比对放在这里。判定规则只有一份：scripts/build-marketing-site.mjs 的 validateRetiredPageRedirects，
// 这里只负责取基线（IO）和喂数据。基线拿不到一律失败退出（fail-closed）。
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { parseRedirects } from '../seo/seo-audit.mjs'
import { shouldRunInCurrentCiContext } from './check-shallow-site-build.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const LOCAL_FALLBACK_REF = 'origin/main'

/** 基线引用：CI 必须由 ROOT_CAUSE_BASE_REF 给出（空或全零即失败）；本机没给就用 origin/main 并说明。 */
export function resolveBaselineRef(repoRoot, env = process.env, { log = console.log } = {}) {
  const explicit = env.ROOT_CAUSE_BASE_REF?.trim()
  let ref = explicit && !/^0+$/.test(explicit) ? explicit : null
  if (!ref) {
    if (env.CI) throw new Error('ROOT_CAUSE_BASE_REF is missing in CI; the retired-page baseline cannot be skipped')
    ref = LOCAL_FALLBACK_REF
    log(`ℹ 本机未设置 ROOT_CAUSE_BASE_REF，基线用 ${LOCAL_FALLBACK_REF}`)
  }
  const verified = spawnSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { cwd: repoRoot, encoding: 'utf8' })
  if (verified.status !== 0 || !verified.stdout.trim()) {
    throw new Error(`ROOT_CAUSE_BASE_REF is unavailable: ${ref}`)
  }
  return verified.stdout.trim()
}

/** 读基线里的一个文件；基线上本来就没有这个文件返回 ''，git 本身出错则抛错。 */
export function readBaselineText(repoRoot, ref, relativePath) {
  const exists = spawnSync('git', ['cat-file', '-e', `${ref}:${relativePath}`], { cwd: repoRoot, encoding: 'utf8' })
  if (exists.status !== 0) return ''
  const result = spawnSync('git', ['show', `${ref}:${relativePath}`], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`cannot read ${relativePath} at ${ref}: ${result.stderr.trim()}`)
  return result.stdout
}

const BASELINE_ROUTE_ARCHIVE_PATHS = Object.freeze([
  'package.json',
  'scripts',
  'marketing/content',
  'marketing/data',
  'marketing-docs/src/content/docs',
  'src/i18n/locales/agentPanelV4.ts',
  'electron/catalog/priceSnapshot.json',
  'src/webDemo/features.mjs',
  'src/webDemo/tour.ts',
  'electron/shared/releaseShowcase.ts',
  'electron/export/exportTypes.ts',
])

/**
 * 当基线提交已经不再把 marketing/sitemap.xml 入库（#434 起）时，
 * 把基线源码（仅代码与内容输入，跳过大体积静态媒体）解包到隔离临时目录，直接调基线自己的 sitePages(loadSiteData()) 算出当时的已上线路由。
 */
export function deriveBaselineRoutesFromSource(repoRoot, ref) {
  const hasSiteData = spawnSync('git', ['cat-file', '-e', `${ref}:marketing/data/site-data.json`], { cwd: repoRoot, encoding: 'utf8' })
  if (hasSiteData.status !== 0) return []
  const presentPaths = BASELINE_ROUTE_ARCHIVE_PATHS.filter((rel) =>
    spawnSync('git', ['cat-file', '-e', `${ref}:${rel}`], { cwd: repoRoot, encoding: 'utf8' }).status === 0,
  )
  const tempParent = makeTempDir('retired-baseline-')
  const tarPath = path.join(tempParent, 'baseline.tar')
  const tempDir = path.join(tempParent, 'src')
  fs.mkdirSync(tempDir, { recursive: true })
  try {
    const archive = spawnSync('git', ['archive', '--format=tar', `--output=${tarPath}`, ref, '--', ...presentPaths], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
    if (archive.status !== 0) throw new Error(`git archive ${ref} failed: ${String(archive.stderr || '').trim()}`)
    const extract = spawnSync('tar', ['-xf', tarPath, '-C', tempDir], {
      encoding: 'utf8',
    })
    if (extract.status !== 0) throw new Error(`tar extract ${ref} failed: ${String(extract.stderr || '').trim()}`)
    const nodeModules = path.join(repoRoot, 'node_modules')
    if (fs.existsSync(nodeModules) && !fs.existsSync(path.join(tempDir, 'node_modules'))) {
      fs.symlinkSync(nodeModules, path.join(tempDir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
    }
    const probe = `
      import { loadSiteData } from './scripts/marketing/library/data.mjs'
      import { sitePages } from './scripts/marketing/pages.mjs'
      import { routeFromOutputPath } from './scripts/marketing/routes.mjs'
      const routes = sitePages(loadSiteData()).flatMap(({ output }) => Object.values(output).map(routeFromOutputPath))
      console.log(JSON.stringify([...new Set(routes)].sort()))
    `
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
      cwd: tempDir,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
    const parsed = JSON.parse(out.trim().split(/\r?\n/).at(-1))
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error(`baseline ${ref} produced zero marketing routes`)
    }
    return parsed
  } finally {
    cleanupTestTemp(tempParent)
  }
}

/** 纯判定：基线上线过的路由 = 基线已上线路由（优先基线 sitemap，无则由源码算出） + 基线 _redirects 来源；真正的规则交给共用判定函数。 */
export function evaluateRetiredPagesAgainstBaseline({
  baselineSitemapXml = '',
  baselineRoutes = null,
  baselineRedirectsText,
  expectedOutputs,
  redirectsText,
}, { extractSitemapRoutes, validateRetiredPageRedirects }) {
  const publishedRoutes = [
    ...(baselineRoutes ?? extractSitemapRoutes(baselineSitemapXml)),
    ...parseRedirects(baselineRedirectsText ?? '').map((rule) => rule.from),
  ]
  return validateRetiredPageRedirects({ expectedOutputs, publishedRoutes, redirectsText })
}

export async function runRetiredPageRedirectsCheck({ repoRoot = REPO_ROOT, env = process.env, log = console.log, error = console.error } = {}) {
  let ref
  try {
    ref = resolveBaselineRef(repoRoot, env, { log })
  } catch (err) {
    error(`✖ 官网下线页面 301 检查无法确定可信基线：${err instanceof Error ? err.message : String(err)}`)
    return 1
  }
  const build = await import('../build-marketing-site.mjs')
  let problems
  try {
    const redirectsPath = path.join(repoRoot, 'marketing', '_redirects')
    const baselineSitemapXml = readBaselineText(repoRoot, ref, 'marketing/sitemap.xml')
    const baselineRoutes = baselineSitemapXml ? null : deriveBaselineRoutesFromSource(repoRoot, ref)
    problems = evaluateRetiredPagesAgainstBaseline({
      baselineSitemapXml,
      baselineRoutes,
      baselineRedirectsText: readBaselineText(repoRoot, ref, 'marketing/_redirects'),
      expectedOutputs: build.computeExpectedOutputPaths(),
      redirectsText: fs.existsSync(redirectsPath) ? fs.readFileSync(redirectsPath, 'utf8') : '',
    }, build)
  } catch (err) {
    error(`✖ 官网下线页面 301 检查读基线失败：${err instanceof Error ? err.message : String(err)}`)
    return 1
  }
  if (problems.length) {
    error(`✖ 官网已上线页面被删但 301 不合格（基线 ${ref.slice(0, 9)}）：\n${problems.map((item) => `- ${item}`).join('\n')}`)
    return 1
  }
  log('✅ 官网下线页面 301 检查通过：基线上线过的页面都还在或有 301')
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--if-needed') && !shouldRunInCurrentCiContext()) {
    console.log('⏭ 未命中官网构建触发范围（validation-policy），跳过下线页面 301 基线检查')
    process.exitCode = 0
  } else {
    process.exitCode = await runRetiredPageRedirectsCheck()
  }
}
