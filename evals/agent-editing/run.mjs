import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { cacheSample, gate, models, seed, selectModels, tasks, timelineTools, workMode } from './fixture.mjs'
import { cutOff, firstTry, score } from './score.mjs'
import { markdown, processFacts, summarize, exitCode } from './summary.mjs'
import { expectedBucket, rehearse } from './rehearsal.mjs'
import { budget } from './budget.mjs'
import { retire } from './timing.mjs'

const str = { type: 'string' }
const { values } = parseArgs({ options: {
  'dry-run': { type: 'boolean' }, ui: { type: 'boolean' }, 'approval-mode': str, stage: str,
  'single-cap-usd': str, 'stage-cap-usd': str, rates: str, 'smoke-report': str, fallback: str,
  tasks: str, repeat: str, slot: str, 'cache-sample': { type: 'boolean' },
} })
const dry = Boolean(values['dry-run'])
// The paid path with a stand-in vendor: same script, no spending. no-key needs no account, real-key uses the saved one.
const rehearsal = !dry && ['no-key', 'real-key'].includes(process.env.NOMI_PAID_REHEARSAL) && process.env.NOMI_PAID_REHEARSAL
const stage = values.stage ?? (dry ? 'full' : 'smoke')
const ledger = budget(stage, values['single-cap-usd'], values['stage-cap-usd'])
// A side run for one question: does each vendor serve the repeated input from its cache? Same caps as a smoke run.
const sample = Boolean(values['cache-sample'])
const smoke = sample ? ['T02'] : ['T02', 'T07', 'N01']
const modes = values['approval-mode'] ? [values['approval-mode']] : stage === 'smoke' ? ['request'] : ['request', 'direct']
if (modes.some(mode => !['request', 'direct'].includes(mode))) throw Error('Expected request or direct')
if (stage === 'smoke' && (values.tasks || values.repeat || values.slot)) throw Error('Smoke always runs its own three tasks once')
const ids = stage === 'smoke' ? smoke : values.tasks === 'gate' ? gate : values.tasks?.split(',') ?? Object.keys(tasks)
const repeat = Number(values.repeat ?? 1)
if (!ids.every(id => Object.hasOwn(tasks, id)) || !Number.isInteger(repeat) || repeat < 1 || repeat > 5) throw Error('Expected known task ids and 1 to 5 repeats')
if (values.slot && !models[values.slot - 1]) throw Error('Expected slot 1 to ' + models.length)
if (sample && (stage !== 'smoke' || values.fallback || modes[0] !== 'request')) throw Error('The cache sample is one request-mode T02 per sample model')
const root = path.resolve(import.meta.dirname, '../..')
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const read = file => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))
const everySlot = sample ? cacheSample : selectModels(stage, values.fallback)
const selected = values.slot ? [everySlot[values.slot - 1]] : everySlot
const named = model => model.provider + '/' + model.modelKey
let rates, guard
if (!dry) {
  if (!ledger.single || !ledger.stage) throw Error('A zero cap sends nothing')
  if (rehearsal ? stage !== 'smoke' : process.env.NOMI_SPEND_OK !== '1' || process.env.CI || process.env.NOMI_PAID_REHEARSAL || !values.rates)
    throw Error('A live run requires opt-in and current rates. A rehearsal covers the smoke stage only')
  if (stage === 'smoke' && modes[0] !== 'request') throw Error('Live smoke requires request mode')
  if (stage === 'full') {
    if (!values['smoke-report']) throw Error('Full requires a completed smoke report')
    const s = read(values['smoke-report'])
    if (s.sha !== sha || s.stage !== 'smoke' || s.source !== 'live' || !s.complete || s.rows.length !== 3 ||
        !s.rows[0].passed || !s.rows.every((r, i) => r.id === smoke[i] && r.mode === 'request' &&
          r.provider === everySlot[0].provider && r.modelKey === everySlot[0].modelKey &&
          r.spent > 0 && r.spent <= 380_000 && r.usage.length) ||
        s.ledger.spent > 500_000) throw Error('Invalid smoke evidence')
  }
  // Made-up prices keep the metering path identical in a rehearsal.
  rates = rehearsal ? { date: new Date().toISOString().slice(0, 10), ...Object.fromEntries(selected.map(m => [m.provider + '/' + m.modelKey, { input: .1, output: .1, cacheRead: .01 }])) }
    : read(values.rates)
  const paid = await import('../../tests/ux/_paidRun.mjs')
  paid.assertPaidBuildReady(root, { markers: [...timelineTools, 'read_timeline'] })
  guard = paid.assertPaidRunAllowed('agent-editing/run.mjs')
}
const source = dry ? (values.ui ? 'loopback' : 'fixture') : rehearsal ? 'rehearsal' : 'live'
const desktop = source !== 'fixture' && (dry ? (await import('./desktop.mjs')).desktop : (await import('./paid.mjs')).prepare(selected, rehearsal))
const out = path.join(root, 'artifacts/agent-editing')
fs.mkdirSync(out, { recursive: true })
const dir = fs.mkdtempSync(path.join(out, source + '-' + stage + '-'))
const file = path.join(dir, 'report.json')
const report = { sha, source, stage, workMode, models: sample ? cacheSample : models, ledger, rows: [], complete: false,
  approvalFinding: 'Confirmation cards are recorded, never scored. The runner only clicks allow-once.',
  rateDate: rates?.date }
const persist = () => fs.writeFileSync(file, JSON.stringify(report, null, 2))
console.log(source, stage, dry ? 'offline, no model' : 'models ' + selected.map(named).join(', '))
try {
  for (const model of dry ? [null] : selected) for (const mode of modes) {
    for (const id of ids) for (let round = 1; round <= repeat; round++) {
      const tempRoot = fs.mkdtempSync(path.join(dir, 'isolated-'))
      const trial = { id, round, mode, modelKey: model?.modelKey, provider: model?.provider, replaced: model?.replaced,
        spent: 0, usage: [], finishReasons: [] }
      report.rows.push(trial)
      const project = seed(path.join(tempRoot, 'projects'), 'a0-' + id, id)
      const save = evidence => fs.writeFileSync(path.join(dir,
        [trial.provider, trial.modelKey, mode, id, repeat > 1 && round].filter(Boolean).join('-') + '.json'), JSON.stringify(evidence, null, 2))
      let kept
      try {
        const evidence = desktop
          ? await desktop({ tempRoot, project, mode, id, model, rates, ledger, trial, persist })
          : rehearse(id, project.payload, mode, project.lastKnownRootPath)
        const result = score(id, evidence)
        Object.assign(trial, result, firstTry(evidence.calls, result.passed), { clicks: desktop ? evidence.clicks : 0, cards: evidence.cards,
          simulatedClicks: desktop ? undefined : evidence.clicks, receipt: evidence.receipt,
          receiptKind: evidence.receiptKind, receiptOperationId: evidence.receiptOperationId })
        kept = evidence
        trial.process = processFacts(evidence.calls, id)
        console.log(model ? named(model) : 'offline', mode, id, result.bucket ?? 'PASS', result.why ?? '', trial.spent + ' micro-USD')
        if (dry && result.bucket !== expectedBucket(id, Boolean(desktop))) throw Error('Unexpected fixture outcome for ' + id)
        if (stage === 'smoke' && !sample && id === 'T02' && !result.passed) throw Error('Trim control failed, stop before next trial')
      } catch (error) {
        // A run that never reached a verdict is not a wrong answer. One slow or expensive run lets the rest go on;
        // everything else, including the stage cap and a dropped connection, stops the evaluation.
        cutOff(trial, error.message)
        if (stage === 'smoke' || !['Agent turn timed out', 'single_cap_exceeded'].includes(error.message)) throw error
        kept = { before: project.payload, calls: error.calls ?? null, error: error.message }
        if (error.calls) trial.process = processFacts(error.calls, id)
        console.log(named(model), mode, id, trial.bucket, error.message, trial.spent + ' micro-USD')
      } finally {
        try { retire({ tempRoot, trial, evidence: kept, save }) }
        finally { persist() }
      }
    }
  }
  // A rehearsal runs the real app for free, so a paid run must never be the first to find the clock unwired.
  // One trial may honestly have none (cut off, or stopped to ask); none at all means the clock is not connected.
  if ((source === 'loopback' || source === 'rehearsal') && report.rows.every(row => row.timing.requests === null)) {
    throw Error('No real app turn left any timing')
  }
  report.complete = true
  process.exitCode = exitCode(report.rows, process.exitCode)
  if (!desktop) console.log('Fixture outcomes matched expectations. Synthetic receipts and undo only.')
} catch (error) {
  report.halted = error.message
  throw error
} finally {
  report.summary = summarize(report.rows)
  persist()
  const reads = [...new Set(report.rows.flatMap(row => row.reads ?? []))]
  const text = (report.halted ? '**未通过（中途停下）：' + report.halted + '**\n\n' : '') + markdown(report.rows) +
    (reads.length ? '\n\n本场经转发层的读请求：' + reads.join('、') + '\n' : '')
  fs.writeFileSync(path.join(dir, 'summary.md'), text)
  console.log(text)
  console.log(ledger, file)
  guard?.assertRealProfileUntouched()
}
