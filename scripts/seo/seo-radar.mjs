import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'

const { origin, publicPaths } = JSON.parse(readFileSync(new URL('../../docs/seo/config.json', import.meta.url), 'utf8'))

// 巡检和发单必须用同一轮清单。本地构建可能更旧，缺失的地址则只在错误记录里。
function auditedUrls({ sitemap, failures }) {
  if (!Array.isArray(sitemap?.entries) || !Array.isArray(failures)) throw new Error('Incomplete live SEO audit')
  const expected = new Set(publicPaths.map(path => origin + path))
  const external = new Set()
  for (const { rule, severity, evidence } of failures) {
    if (severity !== 'error') continue
    if (rule === 'SITEMAP-MISSING-URL') {
      if (typeof evidence !== 'string' || !evidence.startsWith(origin + '/')) throw new Error('Inconsistent SEO errors')
      expected.add(evidence)
    }
    if (rule === 'SITEMAP-EXTERNAL-URL') external.add(evidence)
  }
  for (const { url } of sitemap.entries) {
    if (typeof url !== 'string') throw new Error('Incomplete live SEO audit')
    if (URL.canParse(url)) expected.add(origin + new URL(url).pathname)
    else if (!external.has(url)) throw new Error('Inconsistent SEO errors')
  }
  if (sitemap.checked !== expected.size) throw new Error('Incomplete live SEO audit')
  return expected
}

// 公开问题单只引用规则和清单里的页面。不要复制远端返回的文案、错误详情或外链。
export function radarFindings(report, manifest = []) {
  const { auditSource, baseUrl, summary, failures, pages } = report
  const expected = manifest.length ? new Set(manifest.map(({ path }) => origin + path)) : auditedUrls(report)
  if (report.schemaVersion !== 1 || auditSource !== 'live' || baseUrl !== origin ||
      summary.networkFailures !== 0 || !expected.size || !Array.isArray(pages) ||
      pages.length !== summary.pages || pages.length !== expected.size ||
      !pages.every(({ url }) => expected.delete(url)) || !Array.isArray(failures) ||
      failures.length !== summary.failures || failures.some(({ severity }) => !['warning', 'error'].includes(severity))) {
    throw new Error('Incomplete live SEO audit')
  }
  const errors = failures.filter(({ severity }) => severity === 'error')
  if (errors.length !== summary.errors || errors.some(({ rule }) => typeof rule !== 'string' || !/^[A-Z][A-Z0-9-]+$/.test(rule) || rule.startsWith('NETWORK-'))) {
    throw new Error('Inconsistent SEO errors')
  }
  if (!errors.length) return ''

  const counts = new Map()
  for (const { rule } of errors) counts.set(rule, (counts.get(rule) ?? 0) + 1)
  const lines = [`Public site SEO errors — ${errors.length}`, '']
  for (const rule of [...counts.keys()].sort()) {
    const paths = pages.filter(page => page.failures.some(item => item.rule === rule && item.severity === 'error'))
      .map(page => new URL(page.url).pathname).filter(path => path.length <= 180 && /^\/[A-Za-z0-9_./%-]*$/.test(path)).sort()
    const examples = paths.slice(0, 3).map(path => '`' + path + '`')
    lines.push(`- ${rule} × ${counts.get(rule)}${examples.length ? ' · ' + examples.join(', ') : ''}`)
  }
  // 画面只列三例，去重按全部错误。忽略采集时刻、页面顺序和性能告警。
  const keys = errors.map(({ rule, message, evidence }) => JSON.stringify([rule, message, evidence])).sort()
  const digest = createHash('sha256').update(JSON.stringify(keys)).digest('hex')
  return [...lines, '', 'Recheck the affected rules with `pnpm seo:audit`.', `<!-- errors:${digest} -->`].join('\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error('Expected exactly one fresh SEO report')
  const findings = radarFindings(JSON.parse(readFileSync(process.argv[2], 'utf8')))
  if (findings) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${findings}\n`)
    appendFileSync(process.env.GITHUB_OUTPUT, `findings<<END_SEO\n${findings}\nEND_SEO\n`)
  }
}
