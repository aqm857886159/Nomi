import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const workflow = fs.readFileSync(path.join(root, '.github/workflows/seo-radar.yml'), 'utf8')

test('SEO Radar retains the weekly and manual live audit without any branch or PR writer', () => {
  assert.match(workflow, /schedule:\s+- cron: '31 1 \* \* 1'/)
  assert.match(workflow, /workflow_dispatch:/)
  assert.match(workflow, /group: seo-radar\s+cancel-in-progress: false/)
  assert.match(workflow, /permissions:\s+contents: read/)
  assert.match(workflow, /persist-credentials: false/)
  assert.doesNotMatch(workflow, /contents: write|pull-requests:|create-pull-request|git (?:push|add|commit)|gh pr|automation\/seo-radar/)
  assert.match(workflow, /pnpm (?:run )?seo:audit .*--base-url https:\/\/nomiaqm\.com .*--out-dir "\$dir" --reports-dir "\$dir"/)
  assert.match(workflow, /dir=\$\(mktemp -d\)/)
  assert.match(workflow, /node scripts\/seo\/seo-radar\.mjs "\$dir"\/\*\.json/)
  assert.doesNotMatch(workflow, /continue-on-error|always\(\)|--fallback-dir|\|\| true/)
})

test('only the serialized report job may upsert an open bot issue', () => {
  const [audit, report] = workflow.split('\n  report:\n')
  assert.doesNotMatch(audit, /issues: write|GH_TOKEN/)
  assert.match(report, /needs: audit\s+if: needs.audit.outputs.findings != ''/)
  assert.match(report, /permissions:\s+issues: write\s+steps:/)
  assert.doesNotMatch(report, /checkout|PAGESPEED_API_KEY/)
  assert.match(report, /gh api --paginate --slurp .*state=open/)
  assert.match(report, /\.pull_request == null and \.user.login == "github-actions\[bot\]"/)
  assert.match(report, /length != 1 .*startswith\(\$marker\).*error\(/)
  assert.match(report, /startswith\(\$body .*then "same"/)
  assert.match(report, /== same .*exit 0/)
  assert.match(report, /== new [^\n]*\n\s+gh api --silent --method POST/)
  assert.match(report, /--method PATCH "\$endpoint\/\$target"/)
})

const config = JSON.parse(fs.readFileSync(path.join(root, 'docs/seo/config.json'), 'utf8'))
const manifest = [{ path: '/en/' }]
const error = { severity: 'error', rule: 'META-TITLE', message: 'missing title', evidence: '@someone private' }
const warning = { severity: 'warning', rule: 'PERF-API', evidence: 'optional' }
const sample = (...failures) => ({
  schemaVersion: 1, baseUrl: 'https://nomiaqm.com', auditSource: 'live',
  summary: { pages: 1, failures: failures.length, errors: failures.filter(f => f.severity === 'error').length, networkFailures: 0 },
  pages: [{ url: 'https://nomiaqm.com/en/', failures }], failures,
})

test('only complete live errors produce stable, bounded public findings', async () => {
  const { radarFindings } = await import('../../scripts/seo/seo-radar.mjs')
  assert.equal(radarFindings(sample(), manifest), '')
  assert.equal(radarFindings(sample(warning), manifest), '')
  const online = sample()
  online.sitemap = { entries: [{ url: config.origin + '/added/' }] }
  online.pages = [...config.publicPaths, '/added/'].map(route => ({ url: config.origin + route, failures: [] }))
  online.summary.pages = online.pages.length
  online.sitemap.checked = online.pages.length
  assert.equal(radarFindings(online, []), '')
  online.pages.pop()
  --online.summary.pages
  assert.throws(() => radarFindings(online, []), /Incomplete/)
  const first = radarFindings(sample(error), manifest)
  assert.match(first, /META-TITLE × 1 .*\/en\//)
  assert.doesNotMatch(first, /@someone|private|optional/)
  assert.equal(radarFindings({ ...sample(warning, error), observedAt: 'later' }, manifest), first)
  assert.notEqual(radarFindings(sample({ ...error, message: 'different finding' }), manifest), first)
  for (const invalid of [
    { ...sample(error), auditSource: 'local-fallback' },
    { ...sample(), pages: [] },
    { ...sample(error), summary: { ...sample(error).summary, networkFailures: 1 } },
    { ...sample(error), summary: { ...sample(error).summary, errors: 0 } },
  ]) assert.throws(() => radarFindings(invalid, manifest))
})

test('live coverage follows the audited sitemap even with a different local build', async () => {
  const { radarFindings } = await import('../../scripts/seo/seo-radar.mjs')
  const { origin, publicPaths } = config
  const entries = [...publicPaths, '/added/'].map(route => ({ url: origin + route }))
  const report = sample()
  report.pages = entries.map(({ url }) => ({ url, failures: [] }))
  report.summary.pages = report.pages.length
  report.sitemap = { entries, checked: entries.length }
  assert.equal(radarFindings(report), '')
  assert.throws(() => radarFindings({ ...report, pages: [...report.pages.slice(1), report.pages[1]] }), /Incomplete/)
  assert.throws(() => radarFindings({ ...report, sitemap: { entries, checked: entries.length + 1 } }), /Incomplete/)
})

test('a malformed location remains a finding without copying its text or hiding a missing route', async () => {
  const { radarFindings } = await import('../../scripts/seo/seo-radar.mjs')
  const { origin, publicPaths } = config
  const invalid = { severity: 'error', rule: 'SITEMAP-EXTERNAL-URL', evidence: 'malformed @private' }
  const missing = { severity: 'error', rule: 'SITEMAP-MISSING-URL', evidence: origin + '/gone/' }
  const report = sample(invalid, missing)
  const entries = publicPaths.map(route => ({ url: origin + route }))
  report.pages = [...entries, { url: missing.evidence }].map(({ url }) => ({ url, failures: [] }))
  report.summary.pages = report.pages.length
  report.sitemap = { entries: [...entries, { url: invalid.evidence }], checked: report.pages.length }
  const result = radarFindings(report)
  assert.match(result, /SITEMAP-EXTERNAL-URL × 1/)
  assert.match(result, /SITEMAP-MISSING-URL × 1/)
  assert.doesNotMatch(result, /malformed|@private/)
  report.failures = [missing]
  report.summary.errors = 1
  report.summary.failures = 1
  assert.throws(() => radarFindings(report), /Inconsistent/)
})
