import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { checkDossierExternalLinks, extractExternalUrls, probeUrl } from './check-site-external-links.mjs'

function dossierWith({ sources = [], evaluation = [] }) {
  const lines = ['---', 'model: alpha', 'maker: Alpha', 'checkedAt: "2026-12-12"', 'headline: Test']
  lines.push('sources:')
  for (const s of sources) lines.push(`  - title: ${JSON.stringify(s.title)}`, `    url: ${JSON.stringify(s.url)}`)
  if (evaluation.length) {
    lines.push('evaluation:')
    for (const ev of evaluation) {
      const entries = Object.entries(ev)
      lines.push(`  - ${entries[0][0]}: ${JSON.stringify(entries[0][1])}`)
      for (const [k, v] of entries.slice(1)) lines.push(`    ${k}: ${JSON.stringify(v)}`)
    }
  }
  lines.push('---', '', '## 新在哪', '', '- test')
  return lines.join('\n')
}

test('extractExternalUrls collects source URLs, official eval URLs, and benchmark registry URLs', () => {
  const raw = dossierWith({
    sources: [{ title: 'Official', url: 'https://example.com/model' }],
    evaluation: [
      { benchmark: 'higgsfield-video', date: '2026-12-12', rank: 1, elo: 1202.6, ciLow: 1196.7, ciHigh: 1208.0, votes: 43858, summary: 'ok' },
      { source: 'Vendor', url: 'https://example.com/report', date: '2026-12-12', claim: '2x faster', summary: 'ok' },
    ],
  })
  const urls = extractExternalUrls(raw, 'alpha.zh-CN.md').map((entry) => entry.url)
  assert.deepEqual(urls, [
    'https://example.com/model',
    'https://higgsfield.ai/arena/video',
    'https://example.com/report',
  ])
})

test('probeUrl and checkDossierExternalLinks fail on 404/410, pass on 200/redirect/HEAD-fallback, and warn-only on 403/timeout', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200)
      res.end('ok')
    } else if (req.url === '/redirect') {
      res.writeHead(301, { Location: '/ok' })
      res.end()
    } else if (req.url === '/head-405-get-200') {
      res.writeHead(req.method === 'HEAD' ? 405 : 200)
      res.end('ok')
    } else if (req.url === '/head-404-get-200') {
      res.writeHead(req.method === 'HEAD' ? 404 : 200)
      res.end('ok')
    } else if (req.url === '/dead-404') {
      res.writeHead(404)
      res.end('not found')
    } else if (req.url === '/gone-410') {
      res.writeHead(410)
      res.end('gone')
    } else if (req.url === '/waf-403') {
      res.writeHead(403)
      res.end('forbidden')
    } else if (req.url === '/slow') {
      // 永远不回：超时只能由限时触发，和机器快慢无关。
    } else {
      res.writeHead(500)
      res.end('err')
    }
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}`
  // 只有 /slow 受限时管；别的地址不带 signal，机器再忙也不会被误判成超时。
  const fetchImpl = (url, { signal, ...init }) => fetch(url, url.endsWith('/slow') ? { ...init, signal } : init)

  try {
    const files = new Map([
      ['alpha.en.md', dossierWith({
        sources: [
          { title: 'ok', url: `${base}/ok` },
          { title: 'redirect', url: `${base}/redirect` },
          { title: 'head-405', url: `${base}/head-405-get-200` },
          { title: 'head-404', url: `${base}/head-404-get-200` },
          { title: 'waf', url: `${base}/waf-403` },
          { title: 'slow', url: `${base}/slow` },
          { title: 'dead', url: `${base}/dead-404` },
          { title: 'gone', url: `${base}/gone-410` },
        ],
      })],
    ])

    const report = await checkDossierExternalLinks(files, { fetchImpl, timeoutMs: 120, concurrency: 4 })
    assert.equal(report.checkedUrls, 8)
    assert.deepEqual(report.dead.map((item) => item.status).sort(), [404, 410])
    assert.equal(report.ok.length, 4)
    assert.equal(report.warnings.length, 2)
    assert.ok(report.warnings.some((item) => item.status === 403))
    assert.ok(report.warnings.some((item) => item.status === null && /超时/.test(item.reason)))

    const cleanOnly = new Map([
      ['alpha.en.md', dossierWith({
        sources: [
          { title: 'ok', url: `${base}/ok` },
          { title: 'waf', url: `${base}/waf-403` },
        ],
      })],
    ])
    const cleanReport = await checkDossierExternalLinks(cleanOnly, { fetchImpl, timeoutMs: 500 })
    assert.equal(cleanReport.dead.length, 0)
    assert.equal(cleanReport.ok.length, 1)
    assert.equal(cleanReport.warnings.length, 1)

    const direct404 = await probeUrl(`${base}/dead-404`, { fetchImpl, timeoutMs: 500 })
    assert.equal(direct404.outcome, 'dead')
    assert.equal(direct404.status, 404)
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})
