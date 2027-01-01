import { describe, expect, it } from 'vitest'
import { MODEL_ARCHETYPES } from '../../../../electron/shared/modelArchetypes/builtInCatalog'
import type { ModelOption } from '../../../config/models'
import { recommendationRowsForOptions, recommendationSnapshotForRows } from '../../../../tests/parity/generationRecommendations.testkit'
import { buildAgentModelEntries, storyboardDefaultForTask } from './availableModels'

// The former defaults-before snapshot documented the renderer's own preference ladder.
// The live invariant is identity parity with the host for each published task.
describe('all archetype storyboard defaults', () => {
  it('projects the first applicable host choice across each profile/vendor and the combined catalog', () => {
    const all: ModelOption[] = []
    for (const profile of MODEL_ARCHETYPES) {
      const vendors = new Set(['kie', 'apimart', ...profile.modes.flatMap(mode => Object.keys(mode.vendorParams ?? {}))])
      for (const vendor of vendors) all.push({ value: profile.identifierPatterns[0] ?? profile.id, label: profile.label, kind: profile.kind, vendor, meta: { archetypeId: profile.id } })
    }
    for (const options of [...all.map(option => [option]), all]) {
      const entries = buildAgentModelEntries(options)
      const recommendations = recommendationSnapshotForRows(recommendationRowsForOptions(options))
      for (const task of ['text_to_image', 'image_edit', 'text_to_video', 'image_to_video'] as const) {
        const choice = recommendations[task].short.find(address => entries.some(entry => entry.modelId === address.modelKey && entry.vendor === address.vendorKey && entry.modes.length > 0))
        const picked = storyboardDefaultForTask(entries, task, {}, recommendations)
        expect(picked.modelKey).toBe(choice?.modelKey)
        expect(picked.modelVendor).toBe(choice?.vendorKey)
      }
    }
  })
})
