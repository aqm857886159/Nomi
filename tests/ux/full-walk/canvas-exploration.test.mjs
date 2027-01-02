import assert from 'node:assert/strict'
import { test } from 'vitest'
import { acceptedDeliveries, cancellationEvidenceFailure, findNewImageClip, processingSplitFailure, inspectCanvasEgress, queuedCancellationViolation, readCompletionCount, settledBatchViolation, summarizeInventory } from './canvas-exploration.mjs'

test('a disappearing cancel action cannot count outstanding jobs as completed', () => {
  const observed = (count) => readCompletionCount(`Generate all ${count} / 10`)
  assert.equal(queuedCancellationViolation(observed(0), observed(0)), null)
  assert.equal(queuedCancellationViolation(observed(0), observed(4)), 'cancel-increases-completed')
  assert.throws(() => queuedCancellationViolation(observed(1), observed(4)))
  assert.throws(() => queuedCancellationViolation(observed(0), readCompletionCount('0 / 4')))
  assert.throws(() => readCompletionCount('Generating'))
})

test('only visible observed controls count; repeat clicks and repeat sightings do not inflate coverage', () => {
  const fit = { id: 1, name: 'Fit' }
  const generate = { id: 2, name: 'Generate' }
  const result = summarizeInventory(
    [{ stage: 'empty', controls: [fit] }, { stage: 'node', controls: [fit, generate] }],
    [{ id: 1 }, { id: 1 }, { id: 999 }],
  )
  assert.deepEqual(result, {
    discovered: 2,
    clicked: 1,
    controls: [
      { ...fit, seenIn: ['empty', 'node'], clicked: true },
      { ...generate, seenIn: ['node'], clicked: false },
    ],
  })
})

test('only a complete guard with no real supplier attempts can pass a canvas walk', () => {
  const hosts = new Map([['supplier.example', 'fixture-vendor']])
  const ready = { kind: 'guard-loaded', layers: ['fetch', 'http', 'https', 'socket', 'chromium'] }
  const redirected = { kind: 'redirected', host: 'supplier.example', to: 'http://127.0.0.1:43123/' }
  const ordinary = { kind: 'blocked', via: 'chromium', host: 'updates.example' }
  const blockedVendor = { kind: 'blocked', via: 'proxy-sink', url: 'tcp://supplier.example:443' }
  const check = (...entries) => inspectCanvasEgress(entries, hosts)

  const clean = check(ready, redirected, ordinary)
  assert.equal(clean.failure, null)
  assert.deepEqual(clean.vendor, [])
  assert.deepEqual(clean.other.map(({ host }) => host), ['updates.example'])

  const attempted = check(ready, blockedVendor)
  assert.match(attempted.failure, /supplier\.example/)
  assert.deepEqual(attempted.vendor.map(({ vendorKey }) => vendorKey), ['fixture-vendor'])
  assert.deepEqual(attempted.other, [])

  assert.equal(check().failure, 'guard-not-ready')
  assert.equal(check({ ...ready, layers: ready.layers.slice(0, -1) }).failure, 'guard-not-ready')
  assert.equal(check(ready, { kind: 'guard-error', layer: 'chromium' }).failure, 'guard-error')
  assert.equal(check(ready, { kind: 'unparsable' }).failure, 'unreadable-guard-log')
})

test('canvas evidence: preview navigation and an unrelated clip cannot prove the add action', () => {
  const before = ['old']
  const source = 'nomi-local://asset/synthetic/frame.png'
  const old = { id: 'old', imageSources: [source] }
  const wrong = { id: 'different', imageSources: ['nomi-local://asset/synthetic/other.png'] }
  const added = { id: 'new', imageSources: [source] }
  assert.equal(findNewImageClip(before, [old], source), undefined)
  assert.equal(findNewImageClip(before, [wrong], source), undefined)
  assert.deepEqual(findNewImageClip(before, [old, added], source), added)
})

const batchTitles = ['Frame 01', 'Frame 02']
const promptsByTitle = new Map([[batchTitles[0], 'Prompt 01'], [batchTitles[1], 'Prompt 02']])
const pendingHead = { id: 'row-a', nodeId: 'a', title: batchTitles[0], group: 'running', text: 'fixture still processing' }
const queuedTail = { id: 'row-b', nodeId: 'b', title: batchTitles[1], group: 'queued', text: 'fixture waiting in queue' }
const acceptedHead = { prompt: promptsByTitle.get(batchTitles[0]), taskId: 'task-a', acceptedAt: 10, polls: 1 }
const batchBefore = { batchId: 'synthetic', total: 2, completed: 0, summaryCompleted: 0, rows: [pendingHead, queuedTail], submissions: [acceptedHead] }

test('canvas evidence: a synchronous reply or a submission with no polls cannot prove processing', () => {
  assert.match(processingSplitFailure({ ...batchBefore, submissions: [{ prompt: acceptedHead.prompt }] }, promptsByTitle), /processing/)
  assert.match(processingSplitFailure({ ...batchBefore, submissions: [{ ...acceptedHead, polls: 0 }] }, promptsByTitle), /processing/)
  assert.match(processingSplitFailure({ ...batchBefore, submissions: [{ ...acceptedHead, prompt: promptsByTitle.get(batchTitles[1]) }] }, promptsByTitle), /processing/)
  assert.equal(processingSplitFailure(batchBefore, promptsByTitle), null)
})

test('canvas evidence: a vanished cancel button does not prove the queued row stopped', () => {
  const stillPolling = [{ ...acceptedHead, polls: 2 }]
  const after = { ...batchBefore, submissions: stillPolling }
  assert.match(cancellationEvidenceFailure(batchBefore, after, 'fixture cancellation visible'), /cancel/)
  const stopped = { ...queuedTail, group: 'done', text: 'fixture cancellation visible' }
  const cancelled = { ...after, rows: [pendingHead, stopped] }
  assert.match(cancellationEvidenceFailure(batchBefore, { ...cancelled, submissions: [acceptedHead] }, 'fixture cancellation visible'), /poll/)
  assert.equal(cancellationEvidenceFailure(batchBefore, cancelled, 'fixture cancellation visible'), null)
  assert.equal(queuedCancellationViolation(batchBefore, { ...cancelled, summaryCompleted: 1 }), 'cancel-increases-completed')
})

test('settlement only counts a decoded local image saved under the same accepted task ID', () => {
  const cancelledText = 'fixture cancellation visible'
  const cancelled = { ...queuedTail, group: 'done', text: cancelledText }
  const stopped = { ...batchBefore, rows: [pendingHead, cancelled] }
  const delivered = { ...pendingHead, group: 'done', decodedImage: true }
  const settled = { ...stopped, completed: 1, summaryCompleted: 1, rows: [delivered, cancelled], submissions: [{ ...acceptedHead, polls: 2 }] }
  const result = { id: 'image-one', type: 'image', url: 'nomi-local://asset/synthetic/image.png' }
  const node = { id: delivered.nodeId, result, runs: [{ taskId: acceptedHead.taskId, resultId: result.id, status: 'success' }] }
  const actual = acceptedDeliveries(stopped, settled, [node], promptsByTitle)
  assert.deepEqual(actual, [{ nodeId: delivered.nodeId, taskId: acceptedHead.taskId, resultId: result.id }])
  assert.deepEqual(acceptedDeliveries(stopped, settled, [{ ...node, runs: [{ ...node.runs[0], taskId: 'other' }] }], promptsByTitle), [])
  assert.deepEqual(acceptedDeliveries(stopped, { ...settled, rows: [{ ...delivered, decodedImage: false }, cancelled] }, [node], promptsByTitle), [])
  assert.equal(settledBatchViolation(stopped, settled, actual, cancelledText), null)
  assert.equal(settledBatchViolation(stopped, { ...settled, completed: 2 }, actual, cancelledText), 'settled-count-disagrees-with-delivery')
  assert.equal(settledBatchViolation(stopped, { ...settled, rows: [delivered, { ...cancelled, text: 'finished' }] }, actual, cancelledText), 'cancelled-item-did-not-stay-cancelled')
  assert.equal(settledBatchViolation(stopped, { ...settled, submissions: [...settled.submissions, { taskId: 'late' }] }, actual, cancelledText), 'cancelled-batch-submitted-more-work')
})
