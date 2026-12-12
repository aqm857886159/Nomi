import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildWorld, type World } from '../../tests/world'
import { getWorkspaceRepositoryDeps } from '../runtimePaths'
import { resolveWorkspaceProjectDir, readWorkspaceProject } from '../workspace/workspaceRepository'
import { ensureWorkspaceProjectIdentity } from '../workspace/workspaceProjectIdentity'
import { executeProjectTimeline } from './projectTimeline'

vi.mock('electron', () => ({ app: { getName: () => 'Nomi' } }))

let world: World
let restore: () => void
beforeEach(() => {
  world = buildWorld({ builtinSeeds: false, projects: ['Rain', 'Light'].map(name => ({ name, payload: { activeDocumentId: name } })) })
  restore = world.activate()
})
afterEach(() => {
  restore()
  world.cleanup()
})

async function project(index: number) {
  const deps = getWorkspaceRepositoryDeps()
  const { id } = world.projects[index] as { id: string }
  const rootPath = resolveWorkspaceProjectDir(id, deps)!
  const lease = await ensureWorkspaceProjectIdentity(rootPath)
  return {
    lease,
    saved: () => readWorkspaceProject(lease.projectId, deps)!,
    read: () => executeProjectTimeline(lease, 'timeline.read', { operation: 'read_timeline' }),
    write: (params: Record<string, unknown>) => executeProjectTimeline(lease, 'timeline.write', {
      ...params, ...(params.operation !== 'preview' ? { receiptProposalId: randomUUID(), approvalId: randomUUID(), actionHash: randomUUID() } : {}),
    }),
  }
}

it('previews without writes, applies once and undoes only on the bound timeline revision', async () => {
  const a = await project(0)
  const b = await project(1)
  const before = a.saved()
  const original = await a.read()
  expect(original).toMatchObject({ valid: true, textClips: [] })
  const plan = {
    planId: 'title', baseRevision: original.revision, summary: 'Add a caption',
    operations: [{ kind: 'text', action: 'add', id: 't1', style: 'caption', text: 'Rain', startFrame: 0, endFrame: 60 }],
  }
  const preview = await a.write({ operation: 'preview', plan })
  expect(preview).toMatchObject({ ok: true, validateOnly: true, preview: { textClips: [{ text: 'Rain' }] } })
  expect(a.saved()).toEqual(before)
  const applied = await a.write({ operation: 'apply', plan })
  expect(applied).toMatchObject({ ok: true, revision: preview.revision, applied: true })
  expect(a.saved().payload).toMatchObject({ activeDocumentId: 'Rain', timeline: { textClips: [{ text: 'Rain' }] } })
  expect(await a.read()).toMatchObject({ revision: preview.revision, durationFrames: 60 })
  expect(await a.write({ operation: 'apply', plan })).toMatchObject({ applied: false, replayed: true, undoToken: applied.undoToken })
  expect(await a.write({ operation: 'apply', plan: { ...plan, planId: 'another' } })).toMatchObject({ ok: false, code: 'stale_revision' })
  const undo = { operation: 'undo', undoToken: applied.undoToken, expectedRevision: applied.revision }
  expect(await b.write(undo)).toMatchObject({ ok: false, undone: false })
  expect(await a.write({ ...undo, expectedRevision: original.revision })).toMatchObject({ ok: false, undone: false })
  expect(a.saved().revision).toBe(before.revision + 1)
  expect(await a.write(undo)).toMatchObject({ ok: true, undone: true, revision: original.revision })
  expect(await a.read()).toEqual(original)
  expect(await b.read()).toEqual(original)
})

it('rejects a replaced workspace generation even if the project id is unchanged', async () => {
  const { lease } = await project(0)
  await expect(executeProjectTimeline({ ...lease, projectGeneration: lease.projectGeneration + 1 }, 'timeline.read', { operation: 'read_timeline' }))
    .rejects.toMatchObject({ code: 'project_binding_stale' })
})

it('does not write a plan with missing approval correlation', async () => {
  const a = await project(0)
  const before = a.saved()
  await expect(executeProjectTimeline(a.lease, 'timeline.write', {
    operation: 'apply',
    plan: { planId: 'no-proof', summary: 'Missing receipt', baseRevision: (await a.read()).revision,
      operations: [{ kind: 'text', action: 'add', id: 't1', style: 'caption', text: 'Rain', startFrame: 0, endFrame: 60 }] },
  })).rejects.toMatchObject({ code: 'capability_receipt_unresolved' })
  expect(a.saved()).toEqual(before)
})

it('cannot overwrite a concurrent timeline commit prepared from the same project revision', async () => {
  const a = await project(0)
  const before = a.saved()
  const baseRevision = (await a.read()).revision
  const replies = await Promise.allSettled(['north', 'south'].map(id => a.write({
    operation: 'apply',
    plan: {
      planId: id, summary: id, baseRevision,
      operations: [{ kind: 'text', action: 'add', id, text: id, style: 'title', startFrame: 0, endFrame: 30 }],
    },
  })))
  // The loser either reads the newer timeline, or loses the repository CAS under the manifest lock.
  const applied = replies.filter(reply => reply.status === 'fulfilled' && reply.value.applied)
  expect(applied).toHaveLength(1)
  for (const reply of replies) {
    if (reply.status === 'rejected') expect(reply.reason).toMatchObject({ code: 'capability_target_stale' })
    else if (!reply.value.applied) expect(reply.value).toMatchObject({ ok: false, code: 'stale_revision' })
  }
  expect(a.saved().revision).toBe(before.revision + 1)
  expect((await a.read()).textClips).toHaveLength(1)
})
