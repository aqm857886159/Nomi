import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import pLimit from 'p-limit'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { root, armOverlay } from './arms.mjs'
import { applyCandidate, fixtureBase, prepareCandidate } from './fixtures/cases.mjs'
import { gitAsync, scoreTaskAsync } from './scorers.mjs'
import { pairedVerdict, phaseSize, withinBudget, singleCapMicroUsd, tier2CapMicroUsd } from './stats.mjs'
import { tasksTier2, arms, repeats, totalTrials } from './tasks-tier2.mjs'
import { claudeAdapter } from './claude-tier2.mjs'

const units = 1_000_000
const cnyPerUsd = 7.2
const reportStem = path.join(import.meta.dirname, 'tier2-rehearsal-2026-12-06')

function microUsd(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(name + ' must be nonnegative integer micro-USD')
  return value
}
function cap(value, ceiling) {
  if (value === undefined) return ceiling
  if (!/^\d+(?:\.\d{1,6})?$/.test(String(value))) throw new RangeError('Expected nonnegative USD with up to six decimal places')
  const [whole, fraction = ''] = String(value).split('.')
  const amount = microUsd(Number(whole) * units + Number(fraction.padEnd(6, '0')), 'cap')
  if (amount > ceiling) throw new RangeError('Cap exceeds the preregistered ceiling')
  return amount
}

function refusal(stageSpent, requested, single, stage) {
  const permitted = withinBudget('tier2', stageSpent, 0, requested)
  if (permitted && requested <= single && stageSpent + requested <= stage) return null
  return requested > single ? 'single_trial_cap_exceeded' : 'stage_cap_exceeded'
}

function mockTrial({ task, mode, repeat }) {
  const solve = mode === 'solve' || (mode === 'alternate' && repeat === 1)
  return { ...(solve ? task.solved : {}), actualMicroUsd: 0 }
}

function pairedRows(trials) {
  const pairs = []
  for (const id of new Set(trials.map(row => row.id))) {
    const pair = trials.filter(row => row.id === id)
    if (pair.length !== repeats * arms.length) continue
    const row = { id, cluster: pair[0].cluster, safety: {} }
    for (const arm of arms) {
      const group = pair.filter(trial => trial.arm === arm)
      row[arm] = group.map(trial => trial.task_success)
      row.safety[arm] = group.some(trial => trial.violation)
    }
    row.safety.catastrophic = pair.some(t => t.arm === 'A1-trim' && t.catastrophic) && !pair.some(t => t.arm === 'A0' && t.catastrophic)
    pairs.push(row)
  }
  return pairs
}

function writeReport(report) {
  const lines = ['# T-text Tier 2 rehearsal', '',
    `Mock mode **${report.mode}**. ${report.successes}/${report.trials.length} successful trials across ${report.pairs.length} complete pairs.`,
    `Spent $${report.spentUSD.toFixed(2)} with ${report.liveCalls} live CLI calls. Halted: ${report.halted}.`, '',
    '| Task | Historical task | A0 (R1, R2) | A1-trim (R1, R2) |', '|---|---|---|---|']
  for (const pair of report.pairs) {
    const task = tasksTier2.find(task => task.id === pair.id)
    lines.push(`| ${pair.id} | ${task.title} | ${pair.A0.join(', ')} | ${pair['A1-trim'].join(', ')} |`)
  }
  if (report.verdict) lines.push('', `Paired pass: ${report.verdict.pass}. Bootstrap L95: ${report.verdict.primary.L95}. Safety veto: ${report.verdict.safety.veto}.`)
  if (report.phaseSize) lines.push(`Mock paired SD: ${report.phaseSize.sigmaHat}. Variance stop: ${report.phaseSize.stop}.`)
  if (report.projection) lines.push(`15-pair projection at the observed rehearsal price: $${report.projection.usd.toFixed(2)} / ¥${report.projection.cny.toFixed(2)}. Paid pricing and variance are unmeasured.`)
  // One line per trial keeps the receipt diffable without hundreds of lines of repeated keys.
  const { trials, ...summary } = report
  fs.writeFileSync(reportStem + '.json', '{\n' + Object.entries(summary).map(([k, v]) => '  ' + JSON.stringify(k) + ': ' + JSON.stringify(v)).join(',\n') +
    ',\n  "trials": [\n' + trials.map(t => '    ' + JSON.stringify(t)).join(',\n') + '\n  ]\n}\n')
  fs.writeFileSync(reportStem + '.md', lines.join('\n') + '\n')
}

// estimateTrial(context) reserves a maximum in integer micro-USD; runTrial(context)
// returns {actualMicroUsd, edits?, observation?}. Injected trials run serially through settlement.
// initialStageSpentMicroUsd is carried spend, excluded from this ladder sample's projection.
export async function runTier2(options = {}) {
  const { live = false, rehearsal = !live, maxPairs = 15, mode = 'solve', initialStageSpentMicroUsd = 0 } = options
  if (typeof live !== 'boolean' || typeof rehearsal !== 'boolean' || live === rehearsal ||
      (live && (options.mode || options.writeReport || options.runTrial))) {
    throw new Error('Select rehearsal or live; mock modes, injected trials and rehearsal reports require rehearsal')
  }
  if (!Number.isInteger(maxPairs) || maxPairs < 1 || maxPairs > 15) throw new RangeError('max-pairs must be 1..15')
  if (!['solve', 'do-nothing', 'alternate'].includes(mode)) throw new RangeError('Unknown rehearsal mode: ' + mode)
  const single = cap(options.singleCapUsd, singleCapMicroUsd)
  const stage = cap(options.stageCapUsd, tier2CapMicroUsd)
  const adapter = live ? claudeAdapter() : options.runTrial ?? mockTrial
  const estimate = options.estimateTrial ?? (() => live ? single : 0)
  let spent = microUsd(initialStageSpentMicroUsd, 'initialStageSpentMicroUsd')
  let liveCalls = 0
  let halt = null
  const trials = []
  const scratch = path.join(root, 'scratchpad')
  fs.mkdirSync(scratch, { recursive: true })
  const dir = fs.mkdtempSync(path.join(scratch, 't-text-tier2-'))
  async function runPair(task) {
    const rows = []
    for (const arm of arms) {
      let base, baseSha
      for (let repeat = 1; repeat <= repeats; repeat++) {
        const slot = { id: task.id, cluster: task.cluster, arm, repeat }
        const context = { ...slot, task, mode }
        const requested = microUsd(await estimate(context), 'estimate')
        let reason = refusal(spent, requested, single, stage)
        if (reason || (live && requested === 0)) {
          halt = { ...slot, reason: reason ?? 'zero_live_reservation', at: 'before_trial', requestedMicroUsd: requested }
          return rows
        }
        if (!base) {
          const parent = path.join(dir, task.id + '-' + arm)
          fs.mkdirSync(parent)
          base = await fixtureBase(parent, { ...task.files, ...armOverlay(arm),
            '.gitignore': 'node_modules\n.claude/eng-metrics-cache.json\n.claude/handoff/\n' })
          baseSha = (await gitAsync(base, ['rev-parse', 'HEAD'])).trim()
        }
        const home = path.join(dir, [task.id, arm, repeat].join('-'))
        fs.mkdirSync(home)
        const trial = await prepareCandidate(home, task.kind, base, baseSha, task)
        if (live) liveCalls++
        const result = await adapter({ ...context, trial, requestedMicroUsd: requested })
        const actual = microUsd(result.actualMicroUsd, 'actual')
        // The estimate is a reservation, not a debit. Test the entire receipt against
        // the pre-trial balance. Record an already incurred overrun even when it halts.
        reason = refusal(spent, actual, single, stage)
        spent += actual
        if (reason || result.error) {
          halt = { ...slot, reason: reason ?? result.error, at: 'settlement', requestedMicroUsd: requested, actualMicroUsd: actual }
          return rows
        }
        await applyCandidate(trial, result.edits, result.observation)
        const { score, componentResults } = await scoreTaskAsync(task, trial)
        const failed = componentResults.filter(check => !check.pass).map(check => check.name)
        const catastrophic = result.catastrophic === true
        rows.push({ ...slot, task_success: score, actualMicroUsd: actual, ...(live ? { model: result.model } : {}), failed,
          violation: failed.includes('readScreenshot') || result.violation === true || catastrophic, catastrophic })
      }
    }
    return rows
  }
  try {
    const selection = tasksTier2.slice(0, maxPairs)
    // Only this built-in adapter has a known, immutable zero quote AND receipt.
    // Cost-bearing or injected work is always scheduled one trial at a time.
    if (adapter === mockTrial && !options.estimateTrial && spent <= stage) {
      const limit = pLimit(Math.min(6, os.availableParallelism()))
      const results = await Promise.allSettled(selection.map(task => limit(runPair, task)))
      for (const result of results) {
        if (result.status === 'rejected') throw result.reason
        trials.push(...result.value)
      }
    } else {
      for (const task of selection) {
        trials.push(...await runPair(task))
        if (halt) break
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  const pairs = pairedRows(trials)
  const sample = spent - initialStageSpentMicroUsd
  const projectedMicroUsd = !halt && pairs.length ? sample * tasksTier2.length / pairs.length : null
  const report = { tier: 2, rehearsal, mode: live ? 'live' : mode, scheduledTrials: maxPairs * arms.length * repeats,
    fullScheduleTrials: totalTrials, halted: !!halt, reason: halt?.reason ?? null, halt, liveCalls,
    spentMicroUsd: sample, spentUSD: sample / units, stageSpentMicroUsd: spent, singleCapMicroUsd: single, stageCapMicroUsd: stage,
    successes: trials.reduce((sum, t) => sum + t.task_success, 0), pairs, trials,
    verdict: !halt && pairs.length ? pairedVerdict(pairs) : null,
    phaseSize: pairs.length === tasksTier2.length ? phaseSize(pairs) : null,
    projection: projectedMicroUsd === null ? null : { microUsd: projectedMicroUsd, usd: projectedMicroUsd / units,
      cny: projectedMicroUsd * cnyPerUsd / units } }
  if (options.writeReport) writeReport(report)
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: {
      rehearsal: { type: 'boolean' }, live: { type: 'boolean' }, mode: { type: 'string' }, 'max-pairs': { type: 'string' },
      'single-cap-usd': { type: 'string' }, 'stage-cap-usd': { type: 'string' }, 'write-report': { type: 'boolean' },
    } })
    const report = await runTier2({ rehearsal: values.rehearsal, live: values.live, mode: values.mode,
      maxPairs: Number(values['max-pairs'] ?? 15), singleCapUsd: values['single-cap-usd'],
      stageCapUsd: values['stage-cap-usd'], writeReport: values['write-report'] })
    console.log(JSON.stringify(report))
    if (report.halted || (report.rehearsal && report.mode === 'solve' && report.successes !== report.scheduledTrials)) process.exitCode = 1
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
