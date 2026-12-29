// Executable known gaps. it.fails asserts the intended invariant; remove .fails only after repair.
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setCatalogRowLookup } from '../../electron/capabilityCore/modelAdmissionSchema.ts'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { models, cases, missing, identity, illegal, surface, paramKeysOf, planWrites, samplesOf, planOpens } from './corpus.mjs'
import { columnsOf, entrances, shotOf } from './entrances.mjs'
import { shotAspectOverride } from '../../electron/shared/storyboard/storyboardShotScope.ts'
import { aspectRatioControlsOf, shapeControlKey } from '../../electron/shared/aspectRatioValue.ts'
import { projectFixture, openProject, adjustmentEvidence, openOperation } from './observation.mjs'

const writePlans = new Map(entrances.map(entrance => [entrance, planWrites(entrance)]))
const openPlans = planOpens()
const allWriteBatches = [...writePlans.values()].flatMap(plan => plan.batches)
const allOpenBatches = [...openPlans.values()].flatMap(plan => plan.batches)
const expectedOpens = new Map(entrances.map(entrance => {
  const { items } = openPlans.get(entrance.readSurface)
  return [entrance, entrance.only ? items.filter(({ test }) => entrance.only(test)).length : items.length]
}))

// Batch objects are stable keys. Only the ordinary tests mark a batch as executed.
const executedWriteBatches = new Set(), executedOpenBatches = new Set()
const completedWriteBatches = new Map(), completedOpenBatches = new Set()
const backfilledWriteBatches = new Set(), backfilledOpenBatches = new Set()
const pendingVerdicts = new Set()
const measurements = new Map()
const infrastructureErrors = []
const openedCache = new Map()
let root
beforeAll(() => {
  root = makeTempDir('model-params-')
  const catalogRowByKey = new Map()
  for (const row of models) {
    const key = `${row.model.vendorKey}\0${row.model.modelKey}`
    if (!catalogRowByKey.has(key)) catalogRowByKey.set(key, row.model)
  }
  setCatalogRowLookup((providerId, modelId) => typeof providerId === 'string' && typeof modelId === 'string' ? catalogRowByKey.get(`${providerId}\0${modelId}`) : undefined)
})
afterAll(() => {
  setCatalogRowLookup(undefined)
  if (process.env.NOMI_MODEL_PARAMS_REPORT) fs.writeFileSync(process.env.NOMI_MODEL_PARAMS_REPORT, JSON.stringify({ models: models.length, measurements: [...measurements.values()], infrastructureErrors, missing: [...new Map(missing.map(row => [JSON.stringify(row), row])).values()] }, null, 2))
  fs.rmSync(root, { recursive: true, force: true })
  // A -t filter may also exclude the final guard. A failed backfill must never satisfy it.fails.
  expect([...pendingVerdicts]).toEqual([])
})

function changes(test, output) {
  const sourceKeys = paramKeysOf(test.source.mode)
  const targetKeys = paramKeysOf(output.target.mode)
  const input = output.input ?? test.params
  const result = []
  // 分镜里画幅只有一个家（`aspect_ratio` 那一格），换模型时从旧模型自己的尺寸键收过去。前后各是什么，问产品自己那份换算；
  // 只有「有画幅、前后一样、换了格子」不算改。变了、没了、冒出来都算；清晰度、时长、声音不走这里。
  const shape = output.shot && {
    key: shapeControlKey(aspectRatioControlsOf(test.source.mode.params)),
    // 旧方式画幅只有「自适应」一档时，产品算「没得选」：那一格原来写着什么，照换完的方式读，一个字没动的就不会报成冒出来。
    from: shotAspectOverride(shotOf(test.source, input)) ?? shotAspectOverride(shotOf(output.target, input)), to: shotAspectOverride(output.shot),
  }
  if (shape && shape.from !== shape.to) result.push({ key: 'aspect_ratio', from: shape.from ?? undefined, to: shape.to ?? undefined })
  for (const key of sourceKeys) {
    if (shape?.from && shape.from === shape.to && key === shape.key) continue
    if (input[key] !== undefined && String(input[key]) !== String(output.saved?.[key])) {
      result.push({ key, from: input[key], to: output.saved?.[key] })
    }
  }
  for (const key of targetKeys) {
    if (!sourceKeys.has(key) && input[key] !== undefined && String(input[key]) !== String(output.saved?.[key])) {
      result.push({ key, from: input[key], to: output.saved?.[key] })
    }
  }
  return result
}
function record(id, column, count, failures, example) {
  const row = { id, column, samples: count, failures, example }
  measurements.set(`${id}/${column}`, row)
  return row
}
function measureWrite(test, output, result) {
  let legalProblems = []
  if (output.saved) {
    legalProblems = illegal(output.target, output.saved)
    const targetKeys = paramKeysOf(output.target.mode)
    for (const control of test.source.mode.params) {
      if (!targetKeys.has(control.key) && output.saved[control.key] !== undefined) {
        legalProblems.push({ key: control.key, value: output.saved[control.key], reason: 'unsupported retained parameter' })
      }
    }
  } else if (output.refusal && !illegal(test.target, { duration: output.refusedDuration }).length) {
    legalProblems.push({ key: 'feasible-duration-refused', value: output.refusedDuration })
  }
  if (output.firstFrameSupported === false) legalProblems.push({ key: 'first-frame-mode', value: output.target.mode.id })
  if (legalProblems.length) {
    result.legal.failures++
    result.legal.example ??= { source: identity(test.source), target: identity(output.target), params: test.params, problems: legalProblems, saved: output.saved }
  }
  if (output.saved) {
    const diff = changes(test, output)
    if (diff.length) {
      const evidence = adjustmentEvidence(output)
      const explanationProblems = diff.filter(change => !evidence.some(item => item.key === change.key && Object.is(item.from, change.from) && Object.is(item.to, change.to) && typeof item.reason === 'string' && item.reason.trim()))
      if (explanationProblems.length) {
        result.explanation.failures++
        result.explanation.example ??= { source: identity(test.source), target: identity(output.target), params: test.params, problems: explanationProblems, saved: output.saved }
      }
    }
  }
}

function runWriteBatch(entrance, batch) {
  const result = { samples: 0, legal: { failures: 0 }, explanation: { failures: 0 } }
  for (const test of samplesOf(batch.segments)) {
    try {
      measureWrite(test, entrance.write(test), result)
      result.samples++
    } catch (error) {
      infrastructureErrors.push({ id: entrance.id, source: identity(test.source), target: identity(test.target), error: error.stack })
      throw error
    }
  }
  expect(result.samples, entrance.id).toBe(batch.sampleCount)
  completedWriteBatches.set(batch, result)
}

async function observeOpen(readSurface, { test, invalid }) {
  const canvas = readSurface === 'canvas'
  const raw = projectFixture(test, canvas), before = JSON.stringify(raw)
  const file = path.join(root, 'saved-project.json')
  fs.writeFileSync(file, before)
  const input = JSON.parse(fs.readFileSync(file, 'utf8'))
  const writes = ['writeFileSync', 'appendFileSync', 'renameSync', 'unlinkSync', 'rmSync', 'mkdirSync'].map(name => vi.spyOn(fs, name))
  let opened, wrote
  try {
    opened = readSurface === 'operation'
      ? await openOperation({ ...test, params: input.payload.storyboardDesignsByDocumentId[input.payload.activeDocumentId][0].plan.shots[0].params })
      : openProject(input, test.target, canvas)
    wrote = writes.reduce((count, spy) => count + spy.mock.calls.length, 0)
  } finally {
    writes.forEach(spy => spy.mockRestore())
  }
  const unchanged = opened.unchanged !== false && wrote === 0 && JSON.stringify(input) === before && fs.readFileSync(file, 'utf8') === before
  const marked = invalid.every(problem => {
    const control = test.target.mode.params.find(control => control.key === problem.key)
    return opened.notes.some(note => note.includes(String(problem.value)) && (note.includes(problem.key) || note.includes(control.label)))
  })
  return { unchanged, marked, notes: opened.notes, invalid }
}

async function runOpenBatch(batch) {
  try {
    // Each item belongs to exactly one read surface, even when two surfaces share a seed.
    for (const item of batch.items) openedCache.set(item, await observeOpen(batch.readSurface, item))
  } catch (error) {
    const entrance = entrances.find(entry => entry.readSurface === batch.readSurface)
    infrastructureErrors.push({ id: entrance.id, column: 'open', error: error.stack })
    throw error
  }
  completedOpenBatches.add(batch)
}

function expectedSamples(entrance, column) {
  return column === 'open' ? expectedOpens.get(entrance) : writePlans.get(entrance).expected
}

async function completeMeasurement(entrance, column) {
  let count = 0, failures = 0, example
  // A focused -t run can omit the ordinary tests. Always reduce in corpus order,
  // including when only some of the batches have already completed.
  if (column === 'open') {
    const { batches, items } = openPlans.get(entrance.readSurface)
    for (const batch of batches) {
      if (completedOpenBatches.has(batch)) continue
      backfilledOpenBatches.add(batch)
      await runOpenBatch(batch)
    }
    for (const item of items) {
      const { test } = item
      if (entrance.only && !entrance.only(test)) continue
      count++
      const observed = openedCache.get(item)
      if (!observed.unchanged || !observed.marked) {
        failures++
        example ??= { target: identity(test.target), ...observed }
      }
    }
  } else {
    for (const batch of writePlans.get(entrance).batches) {
      if (!completedWriteBatches.has(batch)) {
        backfilledWriteBatches.add(batch)
        runWriteBatch(entrance, batch)
      }
      const result = completedWriteBatches.get(batch)
      count += result.samples
      failures += result[column].failures
      example ??= result[column].example
    }
  }
  return record(entrance.id, column, count, failures, example)
}

// Fixed baseline, never inferred from the run: a repaired known gap becomes an unexpected pass until .fails is removed.
const knownGaps = new Set([
  'canvas-model/legal', 'canvas-model/explanation', 'canvas-model/open',
  'canvas-mode/legal', 'canvas-mode/explanation', 'canvas-mode/open',
  'canvas-variant/legal', 'canvas-variant/explanation', 'canvas-variant/open',
  'storyboard-model/legal', 'storyboard-model/explanation', 'storyboard-model/open',
  'storyboard-kind/legal', 'storyboard-kind/open',
  'storyboard-mode/legal', 'storyboard-mode/explanation', 'storyboard-mode/open',
  'storyboard-reference-mode/legal', 'storyboard-reference-mode/open',
  'storyboard-duration/legal', 'storyboard-duration/open',
  'agent-patch/legal', 'agent-patch/open',
  'agent-patch-kind/legal', 'agent-patch-kind/open',
  'agent-node/explanation', 'agent-node/open',
  'agent-draft/open',
  'deterministic-planner/legal', 'deterministic-planner/explanation', 'deterministic-planner/open',
  'first-frame/legal', 'first-frame/explanation', 'first-frame/open',
])

describe('C1 parameters / catalog × entrance × three invariants', () => {
  it('has catalog models, mode/variant pairs, cross-kind pairs and seeds', { retry: 0 }, () => {
    expect(models.length).toBeGreaterThan(50)
    for (const axis of ['same-kind-models', 'kinds', 'modes', 'variants', 'values']) expect(cases(axis).next().done, axis).toBe(false)
  })
  it('project fixtures reopen through the production parser and duration warnings are observable', { retry: 0 }, () => {
    const row = models.find(row => row.model.kind === 'video' && row.archetype.modes.some(mode => mode.params.some(control => control.key === 'duration' && control.min > 3)))
    const mode = row.archetype.modes.find(mode => mode.params.some(control => control.key === 'duration' && control.min > 3))
    const target = surface(row, mode.id)
    const test = { target, params: { duration: 3 } }
    for (const canvas of [true, false]) {
      const raw = projectFixture(test, canvas), before = JSON.stringify(raw)
      const opened = openProject(raw, target, canvas)
      expect(opened.reopened.payload.generationCanvas).toBeDefined()
      expect(JSON.stringify(raw)).toBe(before)
      if (!canvas) expect(opened.notes.some(note => note.includes('duration') && note.includes('3'))).toBe(true)
    }
  })
  it('storyboard ratio: moving to its one home is no change; changed, lost, appeared and any other setting are', { retry: 0 }, () => {
    const shapeKey = row => shapeControlKey(aspectRatioControlsOf(surface(row).mode.params))
    const source = surface(models.find(row => row.model.kind === 'image' && shapeKey(row) === 'size' && surface(row).mode.params.some(control => control.key === 'resolution')))
    const target = surface(models.find(row => row.model.kind === 'image' && shapeKey(row) === 'aspect_ratio'))
    const seen = (params, landed) => {
      const shot = shotOf(target, landed)
      return changes({ source, params }, { target, shot, saved: shot.params }).map(change => change.key)
    }
    expect(seen({ size: '4:3', resolution: '2K' }, { aspect_ratio: '4:3', resolution: '2K' })).toEqual([])
    expect(seen({ size: '4:3' }, { aspect_ratio: '1:1' })).toContain('aspect_ratio')
    expect(seen({ size: '4:3' }, {})).toContain('aspect_ratio')
    expect(seen({}, { aspect_ratio: '1:1' })).toContain('aspect_ratio')
    expect(seen({ size: '4:3', resolution: '2K' }, { aspect_ratio: '4:3', resolution: '4K' })).toEqual(['resolution'])
  })
  // The UI capture callbacks and saved-project.json are shared. Run batches serially.
  for (const [entrance, { batches }] of writePlans) {
    for (const [index, batch] of batches.entries()) {
      it(`write ${entrance.id} batch ${index + 1}`, { retry: 0 }, () => {
        executedWriteBatches.add(batch)
        runWriteBatch(entrance, batch)
      })
    }
  }
  for (const [readSurface, { batches }] of openPlans) {
    for (const [index, batch] of batches.entries()) {
      it(`open ${readSurface} batch ${index + 1}`, { retry: 0 }, async () => {
        executedOpenBatches.add(batch)
        await runOpenBatch(batch)
      })
    }
  }
  for (const entrance of entrances) for (const column of columnsOf(entrance)) {
    const key = `${entrance.id}/${column}`
    const check = knownGaps.has(key) ? it.fails : it
    check(key, { retry: 0 }, async () => {
      pendingVerdicts.add(key)
      const row = await completeMeasurement(entrance, column)
      expect(row.samples, 'nonempty measurement').toBeGreaterThan(0)
      expect(row.samples, key).toBe(expectedSamples(entrance, column))
      pendingVerdicts.delete(key)
      expect(row.failures, JSON.stringify(row.example)).toBe(0)
    })
  }
  it('has no infrastructure errors hidden by it.fails', { retry: 0 }, () => {
    expect(infrastructureErrors).toEqual([])
    expect(measurements.size).toBe(entrances.flatMap(columnsOf).length)
    expect([...measurements.values()].every(row => row.samples > 0)).toBe(true)
    expect(backfilledWriteBatches.size).toBe(0)
    expect(backfilledOpenBatches.size).toBe(0)
    expect(executedWriteBatches.size).toBe(allWriteBatches.length)
    expect(executedOpenBatches.size).toBe(allOpenBatches.length)
    expect(completedWriteBatches.size).toBe(allWriteBatches.length)
    expect(completedOpenBatches.size).toBe(allOpenBatches.length)
    expect(openedCache.size).toBe([...openPlans.values()].reduce((total, plan) => total + plan.items.length, 0))
    for (const entrance of entrances) for (const column of columnsOf(entrance)) {
      const key = `${entrance.id}/${column}`
      expect(measurements.get(key)?.samples, key).toBe(expectedSamples(entrance, column))
    }
  })
})
