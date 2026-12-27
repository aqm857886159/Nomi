// Reviewer POST/crash and endless-provider reproductions, exercised against the real Run repository.
import { expect, it, vi } from 'vitest'
import { CANVAS_TEST_PROJECT as PROJECT, canvasTestRequest, setupCanvasShots } from './canvasShotTestUtils'
import { canvasRunIdFor } from '../productionRun/canvasShotRunIndex'
import type { CanvasTaskResult } from './canvasTransportProvider'
const queued = (): CanvasTaskResult => ({ id: 'accepted-task', kind: 'text_to_image', status: 'queued', assets: [], raw: {} })

it('F1: an interrupted POST becomes submission_unknown on project open', async () => {
  const h = setupCanvasShots()
  h.vendor.answer = () => new Promise(() => undefined)
  void h.submit('node-a', 'original')
  await vi.waitFor(() => expect(h.vendor.executes).toHaveLength(1))
  const restarted = setupCanvasShots({ root: h.root })
  restarted.runs.recoverOrphans(PROJECT)
  expect(restarted.repository.read(PROJECT, canvasRunIdFor('original'))?.jobs[0]).toMatchObject({ status: 'submission_unknown', errorCode: 'submission_unknown_restart' })
})
it('F2: a live POST survives renderer reload without becoming unknown', async () => {
  const h = setupCanvasShots()
  h.vendor.answer = () => new Promise(() => undefined)
  void h.submit('node-a', 'original')
  await vi.waitFor(() => expect(h.vendor.executes).toHaveLength(1))
  h.runs.releaseSender(h.senderId);h.runs.recoverOrphans(PROJECT)
  expect(h.repository.read(PROJECT, canvasRunIdFor('original'))?.jobs[0].status).toBe('submitting')
})
it('F4/F5: a user confirms the exact open Run and sends again while the provider stays running', async () => {
  const h = setupCanvasShots();h.vendor.answer = async () => queued()
  await h.submit('node-a', 'original')
  await expect(h.runs.submit({ projectId: PROJECT, nodeId: 'node-a', runRecordId: 'again', vendor: 'acme', request: canvasTestRequest('node-a'), gesture: h.gesture, senderId: h.senderId, resendDecisionId: h.resendDecisionFor('node-a') })).resolves.toMatchObject({ status: 'queued' })
  expect(h.vendor.executes).toHaveLength(2)
  expect(h.observed).toContainEqual([PROJECT, canvasRunIdFor('original')])
})
it.each(['missing', 'wrong', 'machine', 'consented', 'other-window', 'other-node'] as const)('F9/F12: %s decision never authorizes another submit', async kind => {
  const h = setupCanvasShots();h.vendor.answer = async () => queued()
  await h.submit('node-a', 'original')
  await h.submit('node-b', 'original-b')
  if (kind === 'consented') h.consent([{ nodeId: 'node-a', runRecordId: 'again' }])
  const decisionId = kind === 'wrong' ? 'wrong' : h.resendDecisionFor(kind === 'other-node' ? 'node-b' : 'node-a', kind === 'other-window' ? 8 : h.senderId)
  await expect(h.runs.submit({ projectId: PROJECT, nodeId: 'node-a', runRecordId: 'again', ...(kind === 'consented' ? { fill: { request: 0, values: {} } } : { vendor: 'acme', request: canvasTestRequest('node-a') }), gesture: kind === 'machine' ? undefined : h.gesture, senderId: h.senderId, ...(kind === 'missing' ? {} : { resendDecisionId: decisionId }) } as never)).rejects.toMatchObject({ code: 'node_generation_in_flight' })
  expect(h.vendor.executes).toHaveLength(2)
})

it('F2: polling a live POST without a provider task ID is free and reports running', async () => {
 const h = setupCanvasShots();h.vendor.answer = () => new Promise(() => undefined)
 void h.submit('node-a', 'original')
 await vi.waitFor(() => expect(h.vendor.executes).toHaveLength(1))
 await expect(h.runs.poll({ projectId: PROJECT, runRecordId: 'original', senderId: h.senderId })).resolves.toMatchObject({ status: 'running' })
 expect(h.vendor.executes).toHaveLength(1);expect(h.vendor.fetches).toHaveLength(0)
})
it('F9: the project query covers different nodes and every uncovered later Run still refuses stale consent', async () => {
 const h = setupCanvasShots();h.vendor.answer = async () => queued()
 await h.submit('node-a', 'original-a');await h.submit('node-b', 'original-b')
 expect(h.runs.canvasOpenRuns({ projectId: PROJECT }).map(entry => entry.nodeId).sort()).toEqual(['node-a', 'node-b'])
 const decisionId = h.resendDecisionFor('node-a')
 await h.runs.submit({ projectId: PROJECT, nodeId: 'node-a', runRecordId: 'again-a', vendor: 'acme', request: canvasTestRequest('node-a'), gesture: h.gesture, senderId: h.senderId, resendDecisionId: decisionId })
 await expect(h.runs.submit({ projectId: PROJECT, nodeId: 'node-a', runRecordId: 'stale-a', vendor: 'acme', request: canvasTestRequest('node-a'), gesture: h.gesture, senderId: h.senderId, resendDecisionId: decisionId })).rejects.toMatchObject({ code: 'node_generation_in_flight' })
 expect(h.vendor.executes).toHaveLength(3)
})

import i18n from '../../src/i18n'
import { generationFailureActions } from '../../src/workbench/observability/generationFailureActions'
import fs from 'node:fs'
import path from 'node:path'
import { createProductionRunService } from '../productionRun/productionRunService'
it('F10: replay the actual v0.24.0 submitting Run and release it without another POST before user consent', async () => {
 const snapshot = path.resolve('tests/fixtures/old-user-data/runs/v0.24.0-canvas-interrupted')
 const manifest = JSON.parse(fs.readFileSync(path.join(snapshot, 'manifest.json'), 'utf8'))
 const oldNode = JSON.parse(fs.readFileSync(path.join(snapshot, 'node.json'), 'utf8'))
 expect(manifest.recordedFrom).toBe('9f3bb3c575058156690c0663a6c88a0b28dfa2a2')
 expect(oldNode.error).toContain('node_generation_in_flight')
 expect(generationFailureActions(oldNode.error, oldNode.runs[0])).toMatchObject({ kind: 'local-refusal', primary: 'release-regenerate', secondary: 'reconcile', reason: i18n.t('generationCommon.observability.error.submissionUnknown.reason'), hint: '' })
 const h = setupCanvasShots();fs.cpSync(path.join(snapshot, '.nomi'), path.join(h.root, '.nomi'), { recursive: true })
 expect(h.repository.read(PROJECT, manifest.runId)?.jobs[0].status).toBe('submitting')
 h.runs.recoverOrphans(PROJECT)
 const entry = h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: manifest.nodeId })[0]
 expect(entry).toMatchObject({ runId: manifest.runId, nodeId: manifest.nodeId, reason: 'needs_reconcile', hasTaskId: false })
 const run = h.repository.read(PROJECT, manifest.runId)!
 const service = createProductionRunService({ repository: h.repository, projectRootResolver: () => h.root })
 await service.command(PROJECT, manifest.runId, { commandId: 'upgrade-checked', expectedRevision: run.revision, type: 'job.reconcile', payload: { jobId: entry.jobId, outcome: 'user_checked_abandon' }, humanGesture: true, issuedAt: new Date().toISOString() })
 expect(h.vendor.executes).toHaveLength(0)
 await h.submit(manifest.nodeId, 'upgrade-send-again')
 expect(h.vendor.executes).toHaveLength(1)
})

it('F6/F12: replaying the same charged unknown Run is not another attempt being locally refused', async () => {
 const h = setupCanvasShots();h.vendor.answer = async () => { throw new Error('acme create failed: socket hang up') }
 await h.submit('node-a', 'same-intent').catch(() => undefined)
 expect(h.repository.read(PROJECT, canvasRunIdFor('same-intent'))?.jobs[0].status).toBe('submission_unknown')
 await expect(h.submit('node-a', 'same-intent')).rejects.toThrow('NOMI_ERR::submission-unknown::')
 await expect(h.submit('node-a', 'another-intent')).rejects.toMatchObject({ code: 'production_shot_claimed', reason: 'needs_reconcile' })
 expect(h.vendor.executes).toHaveLength(1)
})

it('F4: a confirmed resend during preview does not let the released Run reclaim the node when its POST starts', async () => {
 let finish!: () => void
 const preview = new Promise<null>(resolve => { finish = () => resolve(null) })
 const h = setupCanvasShots({ previewBlock: preview as never })
 h.vendor.answer = async call => ({ ...queued(), id: 'accepted-' + call })
 const original = h.submit('node-a', 'before-preview')
 await vi.waitFor(() => expect(h.previewCalls).toHaveLength(1))
 const resend = h.runs.submit({ projectId: PROJECT, nodeId: 'node-a', runRecordId: 'after-ack', vendor: 'acme', request: canvasTestRequest('node-a'), gesture: h.gesture, senderId: h.senderId, resendDecisionId: h.resendDecisionFor('node-a') })
 await vi.waitFor(() => expect(h.previewCalls).toHaveLength(2))
 finish();await Promise.all([original, resend])
 expect(h.vendor.executes).toHaveLength(2)
 expect(h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: 'node-a' }).map(entry => entry.runId)).toEqual([canvasRunIdFor('after-ack')])
 expect(h.observed).toContainEqual([PROJECT, canvasRunIdFor('before-preview')])
})
