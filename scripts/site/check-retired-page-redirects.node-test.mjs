import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { extractSitemapRoutes, validateRetiredPageRedirects } from '../build-marketing-site.mjs'
import { deriveBaselineRoutesFromSource, evaluateRetiredPagesAgainstBaseline, resolveBaselineRef } from './check-retired-page-redirects.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const scriptPath = path.join(repoRoot, 'scripts', 'site', 'check-retired-page-redirects.mjs')
const shared = { extractSitemapRoutes, validateRetiredPageRedirects }
const sitemap = (...paths) => `<urlset>${paths.map((p) => `<url><loc>https://nomi.example${p}</loc></url>`).join('')}</urlset>`

test('旧案：基线 sitemap 有被删技能页，本次产物没有也没配 301 → 红', () => {
  const problems = evaluateRetiredPagesAgainstBaseline({
    baselineSitemapXml: sitemap('/', '/skills/curated-cross-view'),
    baselineRedirectsText: '',
    expectedOutputs: new Set(['marketing/index.html']),
    redirectsText: '',
  }, shared)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /^\/skills\/curated-cross-view: .*301/)
})

test('正例：配了 301 且目标页存在 → 绿', () => {
  const problems = evaluateRetiredPagesAgainstBaseline({
    baselineSitemapXml: sitemap('/', '/skills/curated-cross-view'),
    baselineRedirectsText: '',
    expectedOutputs: new Set(['marketing/index.html', 'marketing/prompts/composition.html']),
    redirectsText: '/skills/curated-cross-view /prompts/composition 301\n',
  }, shared)
  assert.deepEqual(problems, [])
})

test('产物不入库后（基线无 sitemap.xml）：用基线源码算出的 baselineRoutes 同样拦截无 301 的下线页', () => {
  const missingRedirect = evaluateRetiredPagesAgainstBaseline({
    baselineSitemapXml: '',
    baselineRoutes: ['/', '/skills/curated-cross-view'],
    baselineRedirectsText: '',
    expectedOutputs: new Set(['marketing/index.html']),
    redirectsText: '',
  }, shared)
  assert.equal(missingRedirect.length, 1)
  assert.match(missingRedirect[0], /^\/skills\/curated-cross-view: .*301/)

  const withRedirect = evaluateRetiredPagesAgainstBaseline({
    baselineSitemapXml: '',
    baselineRoutes: ['/', '/skills/curated-cross-view'],
    baselineRedirectsText: '',
    expectedOutputs: new Set(['marketing/index.html', 'marketing/prompts/composition.html']),
    redirectsText: '/skills/curated-cross-view /prompts/composition 301\n',
  }, shared)
  assert.deepEqual(withRedirect, [])
})

test('规则漏写状态码按 Cloudflare 缺省是 302 → 红', () => {
  const problems = validateRetiredPageRedirects({
    expectedOutputs: new Set(['marketing/index.html', 'marketing/prompts/composition.html']),
    publishedRoutes: ['/skills/curated-cross-view'],
    redirectsText: '/skills/curated-cross-view /prompts/composition\n',
  })
  assert.ok(problems.some((item) => /必须为 301（当前 302）/.test(item)))
})

test('基线 _redirects 里已有的 301 来源被删掉 → 红（旧链接不能回头 404）', () => {
  const problems = evaluateRetiredPagesAgainstBaseline({
    baselineSitemapXml: sitemap('/'),
    baselineRedirectsText: '/old-page /prompts/composition 301\n',
    expectedOutputs: new Set(['marketing/index.html', 'marketing/prompts/composition.html']),
    redirectsText: '',
  }, shared)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /^\/old-page: /)
})

test('resolveBaselineRef: CI 里没给或全零 → 抛错；本机没给回落 origin/main；坏提交抛错；HEAD 解析为 SHA', () => {
  const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
  const quiet = { log: () => {} }
  assert.throws(() => resolveBaselineRef(repoRoot, { CI: 'true' }, quiet), /missing in CI/)
  assert.throws(() => resolveBaselineRef(repoRoot, { CI: 'true', ROOT_CAUSE_BASE_REF: '0000000000000000000000000000000000000000' }, quiet), /missing in CI/)
  assert.throws(() => resolveBaselineRef(repoRoot, { ROOT_CAUSE_BASE_REF: 'deadbeef' }, quiet), /ROOT_CAUSE_BASE_REF is unavailable: deadbeef/)
  assert.equal(resolveBaselineRef(repoRoot, { ROOT_CAUSE_BASE_REF: 'HEAD' }, quiet), headSha)
  const lines = []
  try {
    resolveBaselineRef(repoRoot, {}, { log: (line) => lines.push(line) })
  } catch {
    // 本机没有 origin/main 时抛错也可以，只要先说明了回落
  }
  assert.match(lines.join('\n'), /origin\/main/)
})

test('deriveBaselineRoutesFromSource: 从当前 HEAD 源码算出完整路由（无需已提交 sitemap.xml）', () => {
  const routes = deriveBaselineRoutesFromSource(repoRoot, 'HEAD')
  assert.ok(routes.length > 200, `expected >200 routes from HEAD source, got ${routes.length}`)
  assert.ok(routes.includes('/') && routes.includes('/en/') && routes.includes('/docs') && routes.includes('/models/kling-3-0'))
  assert.ok(routes.includes('/try') && routes.includes('/en/try'))
  assert.ok(!routes.includes('/ja/try'))
})

test('命令行：基线拿不到 → 退出码非 0（不静默跳过）', () => {
  const bad = spawnSync(process.execPath, [scriptPath], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, ROOT_CAUSE_BASE_REF: 'deadbeef' } })
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /ROOT_CAUSE_BASE_REF is unavailable: deadbeef/)
  const noRef = spawnSync(process.execPath, [scriptPath], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, ROOT_CAUSE_BASE_REF: '', CI: 'true' } })
  assert.notEqual(noRef.status, 0)
  assert.match(noRef.stderr, /missing in CI/)
})
