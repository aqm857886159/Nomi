import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { allowReuse, models, seed, tasks, workMode } from './fixture.mjs'
import { buckets, score } from './score.mjs'
import { expectedBucket, rehearse } from './rehearsal.mjs'
import { budget } from './budget.mjs'

const str = { type: 'string' }
const { values } = parseArgs({ options: {
  'dry-run': { type: 'boolean' }, ui: { type: 'boolean' }, 'approval-mode': str, stage: str,
  'single-cap-usd': str, 'stage-cap-usd': str, rates: str, 'smoke-report': str, fallback: str,
} })
const dry = Boolean(values['dry-run'])
const stage = values.stage ?? (dry ? 'full' : undefined)
const ledger = budget(stage, values['single-cap-usd'], values['stage-cap-usd'])
const smoke = ['T02', 'T07', 'N01']
const modes = values['approval-mode'] ? [values['approval-mode']] : stage === 'smoke' ? ['request'] : ['request', 'direct']
if (modes.some(mode => !['request', 'direct'].includes(mode))) throw Error('Expected request or direct')
const root = path.resolve(import.meta.dirname, '../..')
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const read = file => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))
if (values.fallback && !models.some(m => m.modelKey === values.fallback)) throw Error('Specify primary modelKey to replace')
const selected = models.slice(0, stage === 'smoke' ? 1 : 3).map(m =>
  m.modelKey === values.fallback ? { ...m, modelKey: m.fallback, label: m.fallbackLabel, replaced: m.modelKey } : m)
let rates, guard
if (!dry) {
  if (process.env.NOMI_SPEND_OK !== '1' || process.env.CI || process.env.NOMI_PAID_REHEARSAL ||
      !values.rates || !ledger.single || !ledger.stage) throw Error('Live run requires opt-in, current rates and positive caps')
  if (stage === 'smoke' && modes[0] !== 'request') throw Error('Live smoke requires request mode')
  if (stage === 'full') {
    if (!values['smoke-report']) throw Error('Full requires a completed smoke report')
    const s = read(values['smoke-report'])
    if (s.sha !== sha || s.stage !== 'smoke' || s.source !== 'live' || !s.complete || s.rows.length !== 3 ||
        !s.rows[0].passed || !s.rows[0].clicks || !s.rows.every((r, i) => r.id === smoke[i] && r.mode === 'request' &&
          r.modelKey === selected[0].modelKey && r.spent > 0 && r.spent <= 380_000 && r.usage.length) ||
        s.ledger.spent > 500_000) throw Error('Invalid smoke evidence')
  }
  rates = read(values.rates)
  const paid = await import('../../tests/ux/_paidRun.mjs')
  paid.assertPaidBuildReady(root, { markers: ['edit_timeline', 'read_timeline'] })
  guard = paid.assertPaidRunAllowed('agent-editing/run.mjs')
}
const source = dry ? (values.ui ? 'loopback' : 'fixture') : 'live'
const desktop = source !== 'fixture' && (await import('./desktop.mjs')).desktop
const out = path.join(root, 'artifacts/agent-editing')
fs.mkdirSync(out, { recursive: true })
const dir = fs.mkdtempSync(path.join(out, source + '-' + stage + '-'))
const file = path.join(dir, 'report.json')
const report = { sha, source, stage, workMode, models, allowReuse, ledger, rows: [], complete: false,
  approvalFinding: 'timeline.write declares allowReuse. For each plan, check whether the UI offers allow-session and click only allow-once.',
  rateDate: rates?.date }
const persist = () => fs.writeFileSync(file, JSON.stringify(report, null, 2))
console.log(source, stage, 'candidates', models.map(m => m.provider + '/' + m.modelKey).join(', '))
try {
  for (const model of dry ? [null] : selected) for (const mode of modes) {
    for (const id of stage === 'smoke' ? smoke : Object.keys(tasks)) {
      const tempRoot = fs.mkdtempSync(path.join(dir, 'isolated-'))
      const trial = { id, mode, modelKey: model?.modelKey, provider: model?.provider, replaced: model?.replaced, spent: 0, usage: [] }
      report.rows.push(trial)
      try {
        const project = seed(path.join(tempRoot, 'projects'), 'a0-' + id)
        const evidence = desktop
          ? await desktop({ tempRoot, project, mode, id, model, rates, ledger, trial, persist })
          : rehearse(id, project.payload, mode, project.lastKnownRootPath)
        const result = score(id, evidence)
        Object.assign(trial, result, { clicks: desktop ? evidence.clicks : 0, cards: evidence.cards,
          simulatedClicks: desktop ? undefined : evidence.clicks, receipt: evidence.receipt })
        fs.writeFileSync(path.join(dir, [trial.modelKey, mode, id].filter(Boolean).join('-') + '.json'), JSON.stringify(evidence, null, 2))
        console.log(mode, id, result.bucket ?? 'PASS', trial.spent + ' micro-USD')
        if (!desktop && result.bucket !== expectedBucket(id)) throw Error('Unexpected fixture outcome for ' + id)
        if (id === 'T02' && !result.passed) throw Error('Trim control failed, stop before next trial')
      } finally {
        persist()
        fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3 })
      }
    }
  }
  report.complete = true
  if (!desktop) console.log('Fixture outcomes matched expectations. Synthetic receipts and undo only.')
} catch (error) {
  report.halted = error.message
  throw error
} finally {
  report.summary = Object.fromEntries(Object.entries(Object.groupBy(report.rows, r => [r.modelKey ?? source, r.mode].join('/')))
    .map(([name, rows]) => [name, { passed: rows.filter(r => r.passed).length, total: rows.length,
      clicks: rows.reduce((n, r) => n + (r.clicks ?? 0), 0),
      allowOnceClicks: rows.flatMap(r => r.cards ?? []).filter(c => c.action === 'allow-once').length,
      plansMissingAllowSession: rows.flatMap(r => r.cards ?? []).filter(c => c.deviation).length,
      ...Object.fromEntries(buckets.map(b => [b, rows.filter(r => r.bucket === b).length])) }]))
  persist()
  console.log(report.summary, ledger, file)
  guard?.assertRealProfileUntouched()
}
