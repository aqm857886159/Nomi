import { expect, it } from 'vitest'
import type { ModelCatalogModelDto, ModelCatalogVendorDto } from '../../api/modelCatalogApi'
import { hasImageEditReferences } from '../../../../electron/catalog/taskParamsReferences'
import { readParameterReferenceContract } from '../../../../electron/shared/contracts/parameterReferenceContract'
import { createGenerationNode } from '../model/graphOps'
import { projectParameterReferenceSlots } from '../model/parameterReferenceSlots'
import { buildCatalogTaskRequest } from './catalogTaskActions'
import { resolveExecutableNodeFromCatalog, resolveTaskKind } from './catalogTaskResolve'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { resolveReferencePlacement } from './referenceSlots'
import { promptRequiredForNode } from './promptRequirement'

const vendor: ModelCatalogVendorDto = {
  key: 'comfyui-local', name: 'ComfyUI', enabled: true, hasApiKey: false, authType: 'none', createdAt: '', updatedAt: '',
}
const contract = {
  version: 1, kind: 'video', defaultModeId: 'i2v', transportTaskKind: 'image_to_video',
  modes: [{
    id: 'i2v', intent: 'single', vendorTerm: 'i2v-workflow', hint: '', promptRequired: true,
    transportTaskKind: 'image_to_video', params: [],
    slots: [{ kind: 'image_ref', label: 'References', min: 3, max: 3, inputKey: 'referenceImages', asArray: true }],
  }],
}
const staleContract = {
  ...contract, defaultModeId: 't2v', transportTaskKind: 'text_to_video',
  modes: [{ ...contract.modes[0], id: 't2v', intent: 'text', transportTaskKind: 'text_to_video', slots: [] }],
}
const model: ModelCatalogModelDto = {
  modelKey: 'workflow', vendorKey: vendor.key, labelZh: 'Workflow', kind: 'video', enabled: true,
  availability: { usable: true }, published: true, publishedModes: ['image_to_video'], createdAt: '', updatedAt: '',
  meta: { customCapabilityContract: contract, parameters: [] },
}

it.each([['missing', {}], ['stale', { customCapabilityContract: staleContract }]] as const)(
  'dispatches a pinned workflow using the catalog when its saved capability contract is %s',
  async (_case, saved) => {
    const node = createGenerationNode({ id: 'target', kind: 'video' })
    node.meta = { modelKey: model.modelKey, modelVendor: vendor.key, ...saved }
    const executable = await resolveExecutableNodeFromCatalog(node, {
      listCatalogModels: async () => [model], listCatalogVendors: async () => [vendor],
    })
    expect.soft(executable.meta?.customCapabilityContract).toEqual(contract)
    expect(resolveTaskKind(executable, {})).toBe('image_to_video')
  },
)

it('clears a saved image-to-video contract when the current workflow declares no media inputs', async () => {
  const node = createGenerationNode({ id: 'target', kind: 'video' })
  node.meta = { modelKey: model.modelKey, modelVendor: vendor.key, customCapabilityContract: contract }
  const executable = await resolveExecutableNodeFromCatalog(node, {
    listCatalogVendors: async () => [vendor],
    listCatalogModels: async () => [{ ...model, publishedModes: ['text_to_video'], meta: { parameters: [] } }],
  })
  expect(executable.meta?.customCapabilityContract).toBeUndefined()
  expect(resolveTaskKind(executable, {})).toBe('text_to_video')
})

it('routes connected and picked array references without a prompt on a promoted Comfy workflow', () => {
  const promotedContract = {
    version: 1, kind: 'video', defaultModeId: 'i2v', transportTaskKind: 'image_to_video',
    modes: [{
      id: 'i2v', intent: 'single', vendorTerm: 'i2v-workflow', hint: '', promptRequired: false,
      transportTaskKind: 'image_to_video',
      params: [{ key: 'comfy_n4_fps', label: 'FPS', type: 'number', options: [], defaultValue: 24 }],
      slots: [
        { kind: 'image_ref', label: 'References', min: 3, max: 3, inputKey: 'referenceImages', asArray: true },
        { kind: 'video_ref', label: 'Videos', min: 1, max: 1, inputKey: 'referenceVideoUrls', asArray: true },
      ],
    }],
  }
  const catalogMeta = {
    customCapabilityContract: promotedContract,
    parameters: [{ key: 'comfy_n4_fps', label: 'FPS', type: 'number', default: 24 }],
  }
  const projected = projectParameterReferenceSlots({
    modelKey: 'multiref', modelVendor: vendor.key,
    customCapabilityContract: promotedContract,
    // The picker stores uploads in the ordered list. referenceImages is the outbound key.
    referenceImageUrls: ['https://picked.test/green.png', 'https://picked.test/blue.png'],
    referenceVideoUrls: ['https://picked.test/source.mp4'],
    comfy_n4_fps: 24,
  }, catalogMeta)
  expect(projected.parameterReferenceSlots).toBeUndefined()

  // Even a legacy saved node carrying an empty parameterReferenceSlots must yield to the capability contract.
  const source = {
    ...createGenerationNode({ id: 'src-red', kind: 'image' }),
    result: { id: 'r-red', type: 'image' as const, url: 'https://canvas.test/red.png', createdAt: 1 },
  }
  const node = {
    ...createGenerationNode({ id: 'target', kind: 'video' }),
    prompt: '',
    meta: { ...projected, parameterReferenceSlots: { modelKey: 'multiref', vendorKey: vendor.key, slots: [] } },
  }
  expect(readParameterReferenceContract(node.meta)).toBeNull()

  const edges = [{ id: 'e-red', source: source.id, target: node.id, mode: 'reference' as const }]
  const references = resolveGenerationReferences(node, { nodes: [node, source], edges })
  expect(references.referenceImages).toEqual([source.result.url])
  expect(resolveReferencePlacement(node, [node, source], edges).slots[0].fills.map(fill => fill.url)).toEqual([
    'https://canvas.test/red.png',
    'https://picked.test/green.png',
    'https://picked.test/blue.png',
  ])
  expect(promptRequiredForNode(node, vendor.key, references)).toBe(false)

  const { request } = buildCatalogTaskRequest(node, { references })
  expect(request.kind).toBe('image_to_video')
  expect(request.extras?.referenceImages).toEqual([
    'https://canvas.test/red.png',
    'https://picked.test/green.png',
    'https://picked.test/blue.png',
  ])
  expect(request.extras?.referenceVideoUrls).toEqual(['https://picked.test/source.mp4'])
  expect(request.extras?.archetypeInput).toMatchObject({
    referenceImages: request.extras?.referenceImages,
    referenceVideoUrls: request.extras?.referenceVideoUrls,
  })
  expect(request.extras?.comfy_n4_fps).toBe(24)
  expect(hasImageEditReferences(request)).toBe(true)

  const promptBearing = {
    ...node,
    meta: {
      ...node.meta,
      customCapabilityContract: {
        ...promotedContract,
        modes: [{ ...promotedContract.modes[0], promptRequired: true }],
      },
    },
  }
  expect(promptRequiredForNode(promptBearing, vendor.key)).toBe(true)

  const legacyPinned = createGenerationNode({ id: 'legacy-pinned', kind: 'video' })
  legacyPinned.meta = { videoModel: model.modelKey, videoModelVendor: vendor.key, customCapabilityContract: promotedContract }
  expect(resolveTaskKind(legacyPinned, {})).toBe('image_to_video')
})
