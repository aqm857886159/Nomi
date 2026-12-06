import path from 'node:path'
import { measureArms, root } from './arms.mjs'
import { execute } from './scorers.mjs'
import { runFixtures } from './fixtures/cases.mjs'

async function run() {
  const bytes = measureArms()
  const fixtures = await runFixtures()
  const stats = execute(root, process.execPath, ['--test', '--test-reporter=tap', path.join(import.meta.dirname, 'stats.node-test.mjs')])
  const statsTests = Number(/^# pass (\d+)$/m.exec(stats.stdout)?.[1])
  const statistics = { testsPassed: statsTests, pass: stats.status === 0 && statsTests > 0 }
  if (!statistics.pass) statistics.output = stats.stdout + stats.stderr
  const pass = bytes.pass && fixtures.every(row => row.score === row.expected) && statistics.pass
  return { tier: 1, spentUSD: 0, llmCalls: 0, pass, bytes, fixtures, statistics }
}

function markdown(report) {
  const { bytes, fixtures, statistics } = report
  const lines = ['# T-text Tier 1', '', '**' + (report.pass ? 'PASS' : 'FAIL') + '** · $0.00 spent · 0 LLM calls', '',
    '| Bytes | A0 | A1-trim | Reduction | Required |', '|---|---:|---:|---:|---:|']
  for (const [span, result] of Object.entries(bytes.h0)) {
    lines.push('| ' + [span, bytes.A0[span], bytes['A1-trim'][span], result.reductionPct.toFixed(2) + '%', result.threshold + '%'].join(' | ') + ' |')
  }
  lines.push('', '| Fixture rubric | Expected 0 → scored 0 | Expected 1 → scored 1 |', '|---|---:|---:|')
  for (const kind of new Set(fixtures.map(row => row.kind))) {
    const cases = fixtures.filter(row => row.kind === kind)
    const counts = [0, 1].map(score => {
      const matching = cases.filter(row => row.expected === score)
      return matching.filter(row => row.score === score).length + '/' + matching.length
    })
    lines.push('| ' + [kind, ...counts].join(' | ') + ' |')
  }
  lines.push('', 'Statistics tests passed: ' + statistics.testsPassed + '.')
  return lines.join('\n')
}

// stdout is one JSON document; stderr is its human-readable Markdown companion.
try {
  const report = await run()
  process.stdout.write(JSON.stringify(report, null, 2) + '\n')
  console.error(markdown(report))
  if (!report.pass) process.exitCode = 1
} catch (error) {
  console.log(JSON.stringify({ tier: 1, pass: false, spentUSD: 0, llmCalls: 0, error: error.message }))
  console.error('# T-text Tier 1\n\n**ERROR** · $0.00 spent · 0 LLM calls\n\n' + error.message)
  process.exitCode = 1
}
