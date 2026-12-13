#!/usr/bin/env node
// CI 专用：官网「已上线页面被删必须有 301」的基线比对。
// 构建（pnpm run build:site）只读已提交数据、不碰 git（见 docs/engineering/direction-checks/2026-12-13-site-build-no-git-tags.md），
// 所以和基线（ROOT_CAUSE_BASE_REF）比对放在这里。判定规则只有一份：scripts/build-marketing-site.mjs 的 validateRetiredPageRedirects，
// 这里只负责取基线（IO）和喂数据。基线拿不到一律失败退出（fail-closed）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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

/** 纯判定：基线上线过的路由 = 基线 sitemap 路由 + 基线 _redirects 来源；真正的规则交给共用判定函数。 */
export function evaluateRetiredPagesAgainstBaseline({ baselineSitemapXml, baselineRedirectsText, expectedOutputs, redirectsText }, { extractSitemapRoutes, validateRetiredPageRedirects }) {
  const publishedRoutes = [
    ...extractSitemapRoutes(baselineSitemapXml),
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
  // 构建脚本的顶层会算出本次产物清单（只读已提交数据），导入即得。
  const build = await import('../build-marketing-site.mjs')
  let problems
  try {
    const redirectsPath = path.join(repoRoot, 'marketing', '_redirects')
    problems = evaluateRetiredPagesAgainstBaseline({
      baselineSitemapXml: readBaselineText(repoRoot, ref, 'marketing/sitemap.xml'),
      baselineRedirectsText: readBaselineText(repoRoot, ref, 'marketing/_redirects'),
      expectedOutputs: build.expectedOutputPaths,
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
