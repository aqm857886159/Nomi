import { expect, it } from 'vitest'
import type { StoryboardRequestTarget } from '../shared/agentCapabilities/generationInvocationContext'
import { createDocumentPlanAuthoring } from './generationDocumentPlan'

it('remembers 64 requests per authoring instance and refreshes only after a successful write', async () => {
  const projectId = 'project'
  const source = { documentId: 'story', revision: 1, contentHash: 'hash' }
  const target = (index: number): StoryboardRequestTarget => ({
    projectId, requestId: String(index), sourceDocumentId: source.documentId,
    sourceDocumentRevision: source.revision, sourceDocumentContentHash: source.contentHash,
    targetKind: 'storyboard', plans: [],
  })
  const authoring = createDocumentPlanAuthoring({
    requestRenderer: async (_op, payload) => ({ status: 'saved', designId: (payload as { designId: string }).designId }),
  })
  const save = (index: number, designId = `design-${index}`) => authoring.saveDocumentPlan(projectId, source, designId, [{
    shotId: 'shot-1',
    candidate: {
      candidateId: 'candidate', revision: 1, moduleId: 'video', providerId: 'provider',
      modelId: 'model', mode: 'text_to_video', prompt: 'A moving camera', parameters: {}, references: [],
    },
  }], target(index))
  const lookup = (index: number) => authoring.planToExtend(projectId, source, target(index), false)

  for (let index = 0; index < 64; index += 1) await save(index)
  expect(lookup(1)).toBe('design-1')
  await save(0, 'revised-design')
  await save(64)
  expect(lookup(1)).toBeUndefined()
  expect(lookup(0)).toBe('revised-design')
  expect(lookup(64)).toBe('design-64')
  expect(authoring.planToExtend('other-project', source, target(0), false)).toBeUndefined()
})

it('preserves shot envelope fields including included: false when projecting a document plan', async () => {
  const projectId = 'project'
  const documentId = 'story'
  const designId = 'design-1'
  const authoring = createDocumentPlanAuthoring({
    requestRenderer: async (op) => {
      if (op !== 'storyboard.read-design') throw new Error(`unexpected op: ${op}`)
      return {
        designId,
        durationSeconds: 10,
        plan: {
          title: 'Plan',
          anchors: [
            { id: 'anchor-1', kind: 'character', name: 'Hero', description: 'Main character', carrier: 'visual' },
            { id: 'anchor-2', kind: 'style', name: 'Ink', description: 'Ink wash style', carrier: 'text' },
          ],
          shots: [
            { index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 5, anchorIds: ['anchor-1'], prompt: 'Wide shot' },
            { index: 2, shotId: 'shot-2', shotKind: 'video', durationSec: 5, anchorIds: [], prompt: 'Close up' },
          ],
        },
      }
    },
  })
  const current = {
    projectId,
    operationId: designId,
    sourceDocumentId: documentId,
    shots: [
      { shotId: 'anchor-1', role: 'anchor' as const, included: false, title: 'Old Hero', anchorKind: 'character' as const },
      { shotId: 'shot-1', role: 'shot' as const, included: false, title: 'Opening' },
      { shotId: 'shot-2', role: 'shot' as const, included: true },
    ],
  }

  const result = await authoring.previewDocumentPlan(projectId, documentId, designId, current)
  if (!('operation' in result)) throw new Error('expected operation plan')
  const shots = result.operation.shots
  expect(shots.find((shot) => shot.shotId === 'anchor-1')).toMatchObject({
    shotId: 'anchor-1',
    role: 'anchor',
    included: false,
    title: 'Hero',
    anchorKind: 'character',
  })
  const textAnchor = shots.find((shot) => shot.shotId === 'anchor-2')
  expect(textAnchor).toMatchObject({ shotId: 'anchor-2', role: 'anchor', title: 'Ink' })
  expect(textAnchor).not.toHaveProperty('anchorKind')
  expect(shots.find((shot) => shot.shotId === 'shot-1')).toMatchObject({
    shotId: 'shot-1',
    role: 'shot',
    included: false,
    title: 'Opening',
    anchorIds: ['anchor-1'],
  })
  const includedShot = shots.find((shot) => shot.shotId === 'shot-2')
  expect(includedShot).toMatchObject({ shotId: 'shot-2', role: 'shot', included: true })
  expect(includedShot).not.toHaveProperty('anchorIds')
})
