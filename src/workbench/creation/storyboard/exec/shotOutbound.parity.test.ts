vi.mock('../../../../config/useModelOptions', async importOriginal => ({ ...await importOriginal<typeof import('../../../../config/useModelOptions')>(), preloadModelOptions: async () => [{ value: 'MiniMax-H3', modelKey: 'MiniMax-H3', vendor: 'apimart', label: 'MiniMax-H3' }, { value: 'gpt-image-2', modelKey: 'gpt-image-2', vendor: 'apimart', label: 'GPT Image 2', kind: 'image' }] }))
import { storyboardDraftPlanSchema } from '../../../../../electron/shared/storyboard/storyboardPlanSchema'
import { encodeMention } from '../../../assets/promptMentions'
import { waitForStoryboardReferences } from './storyboardAutoReference'
import { createStoryboardActionGuard } from './storyboardActionGuard'
import { deriveStoryboardRowRuntimes } from './storyboardRowStatus'
import { resolveKeyframeModel } from '../shotRow/shotRowModel'
import { priceRequest } from '../../../generationCanvas/spend/useNodePricePreview'
import { priceFromSnapshot } from '../../../../../electron/ai/onboarding/vendorPricePreview'
import { parsePriceSnapshot } from '../../../../../electron/catalog/priceSnapshotShape'
import priceSnapshotJson from '../../../../../electron/catalog/priceSnapshot.json'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EVERY_VARIANT, resolveModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { applyCanvasToolCall } from '../../../generationCanvas/agent/applyCanvasToolCall'
import { storyboardPlanToCreateNodesArgs, prepareStoryboardPlanMaterialization, renderShotNodePrompt, type PlanShot, type StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { compileShotOutbound } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { referenceSlotStorage } from '../../../generationCanvas/runner/referencePlacementCore'
import { useWorkbenchStore } from '../../../workbenchStore'
import { useSpendConfirmStore } from '../../../generationCanvas/spend/spendConfirm'
import { shotReferenceMetaPatch } from '../shotRow/shotReferenceSlots'
import { projectPlanShotsOntoCreatedNodes, projectStoryboardDesign } from './storyboardProjection'
import { lazyModelEntryIndex, shotRowArgs, shotRowDrafts } from './storyboardRowDrafts'
import { generateShotRow, materializeShotRow, runStoryboardBatch } from './storyboardRowActions'
import type { StoryboardRowRuntime } from './storyboardRowStatus'

// 对等测试（2026-09-30，「巨龙」变人物的根因合同）：同一行，不管从哪个入口发出去，
// 提示词和参考图逐字节相同，并且就是行上写的那句 + 行上摆着的那张。
// 「入口」= 用户的哪个动作：行内生成 / 生成剩余（批量） / Agent 确认框（storyboard.present，与批量同一个函数） /
// 放到画布 / production.materialize-storyboard / 方案编辑后的投影。它们汇到的函数在下面各调一次。

vi.mock('../../../generationCanvas/agent/availableModels', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../generationCanvas/agent/availableModels')>()
  return {
  ...actual,
  listAvailableModelsForAgent: async () => actual.buildAgentModelEntries([
    { value: 'MiniMax-H3', label: 'MiniMax-H3', vendor: 'apimart', kind: 'video' },
    { value: 'gpt-image-2', label: 'GPT Image 2', vendor: 'apimart', kind: 'image' },
  ]),
  resolveStoryboardImageDefault: async () => ({ modelKey: 'gpt-image-2', modelVendor: 'apimart', modeId: 't2i' }),
  resolveStoryboardVideoDefault: async () => ({}),
  }
})
vi.mock('../../../generationCanvas/runner/generationRunController', () => ({
  confirmAndRunNode: async (_nodeId: string, options: { deferredMaterialization?: { materialize: () => Promise<string> } }) => {
    await options.deferredMaterialization?.materialize()
    return 'started'
  },

  regenerateNodeInPlace: vi.fn(),
}))
vi.mock('../../../generationCanvas/components/batchPlanPreview', () => ({
  confirmAndRunPlan: async (_plan: unknown, options: { deferredMaterialization?: { materialize: () => Promise<unknown> } }) => {
    await options.deferredMaterialization?.materialize()
    return 'started'
  },
}))

const archetype = resolveModelArchetype({ modelKey: 'MiniMax-H3', vendorKey: 'apimart' }, { variant: EVERY_VARIANT })!
const mode: ArchetypeMode = archetype.modes.find((candidate) => candidate.slots.some((slot) => slot.kind === 'image_ref'))
  ?? archetype.modes.find((candidate) => candidate.slots.length > 0)!
const slot = mode.slots.find((candidate) => candidate.kind === 'image_ref') ?? mode.slots[0]
const metaKey = referenceSlotStorage(slot)!.metaKey
const ROW_REF = 'nomi-local://asset/p/assets/row-ref.png'
const DRAGON = '一条巨龙盘在山顶'

const shot: PlanShot = {
  index: 1, shotId: 'dragon', shotKind: 'video', durationSec: 5,
  prompt: DRAGON, modelKey: 'MiniMax-H3', modelVendor: 'apimart', modeId: mode.id,
  // 引用着一张带身份特征的角色定妆卡 + 一个文本风格锚——过去这两样会被追加进提示词、并把定妆卡连成参考图。
  anchorIds: ['hero', 'mood'],
  referenceBindings: { [slot.kind]: [{ url: ROW_REF, name: '行上的参考' }] },
}
const plan: StoryboardPlan = {
  title: '巨龙',
  anchors: [
    { id: 'hero', kind: 'character', carrier: 'visual', name: '林薇', description: '短发，风衣', staticFeatures: '黑色齐肩短发、瓜子脸的年轻女子', referenceUrl: 'nomi-local://asset/p/assets/hero.png', referenceKind: 'image' },
    { id: 'mood', kind: 'style', carrier: 'text', name: '全片风格', description: '赛博霓虹，冷蓝洋红' },
  ],
  shots: [shot],
}
const ctx = { initiator: 'user' as const, documentId: 'doc', designId: 'design', plan }
const row: StoryboardRowRuntime = { shot, mode, exec: {} as never }

/** 这一镜在画布上此刻的样子：提示词、参考槽 meta、进来的边。 */
function shotNodeState() {
  const { nodes, edges } = useGenerationCanvasStore.getState()
  const node = nodes.find((candidate) => candidate.meta?.shotId === 'dragon' || candidate.meta?.productionShotId === undefined && candidate.title?.includes('1'))
    ?? nodes.find((candidate) => candidate.kind === 'video')
  if (!node) throw new Error('这一镜没有落成节点')
  return {
    prompt: node.prompt,
    reference: (node.meta as Record<string, unknown>)[metaKey],
    incomingEdges: edges.filter((edge) => edge.target === node.id).length,
    anchorCards: nodes.filter((candidate) => candidate.meta?.anchorId).length,
  }
}

beforeEach(() => {
  useWorkbenchStore.getState().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: '故事', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }], 'doc')
  useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: [{ id: 'design', documentId: 'doc', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
})

const expectedReference = (): unknown => shotReferenceMetaPatch(mode, compileShotOutbound(shot, 'shot').referenceBindings)[metaKey]
const confirmSpend = vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm')

beforeEach(() => {
  confirmSpend.mockReset().mockImplementation(async (request) => {
    const anchor = request.planRows?.find((item) => item.id === 'anchor:hero')
    if (anchor) request.onPlanToggle?.(anchor, false)
    return true
  })
})

describe('一镜发出去的只有行上的提示词和行上看得见的参考图（唯一出口 compileShotOutbound）', () => {
  it('keyframe outbound carries its visible character reference, and an empty keyframe stays valid', () => {
    const framePlan = { prompt: 'Character at dawn', referenceBindings: { image_ref: [{ url: ROW_REF, anchorId: 'hero' }] } }
    expect(compileShotOutbound({ ...shot, frames: [{ id: 'frame-1', source: { kind: 'generate', ...framePlan } }] }, 'keyframe')).toEqual({ prompt: framePlan.prompt, referenceBindings: framePlan.referenceBindings })
    expect(compileShotOutbound({ ...shot, frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: framePlan.prompt } }] }, 'keyframe')).toEqual({ prompt: framePlan.prompt, referenceBindings: {} })
  })

  it('keyframe bindings survive plan parsing and unsupported or excessive references refuse materialization', () => {
    const target: PlanShot = { ...shot, frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: 'Actor', modelKey: 'gpt-image-2', modelVendor: 'apimart',
      referenceBindings: { image_ref: [{ url: ROW_REF, anchorId: 'hero' }] } } }] }
    expect(storyboardDraftPlanSchema.parse({ ...plan, shots: [target] }).shots[0].frames).toEqual(target.frames)
    const frameMode = resolveKeyframeModel(target).mode!
    const max = frameMode.slots.find(candidate => candidate.kind === 'image_ref')!.max!
    const excessive = Array.from({ length: max + 1 }, (_, index) => ({ url: `https://fixture.invalid/ref-${index}.png` }))
    const baseSource = target.frames![0].source as Extract<NonNullable<PlanShot['frames']>[number]['source'], { kind: 'generate' }>
    expect(() => storyboardPlanToCreateNodesArgs({ ...plan, shots: [{ ...target, frames: [{ id: 'frame-1', source: { ...baseSource, referenceBindings: { image_ref: excessive } } }] }] })).toThrow('reference-limit-exceeded')
    expect(() => storyboardPlanToCreateNodesArgs({ ...plan, shots: [{ ...target, frames: [{ id: 'frame-1', source: { ...baseSource, referenceBindings: { video_ref: [{ url: ROW_REF }] } } }] }] })).toThrow('reference-unsendable')
  })

  it('retains a disabled keyframe draft without compiling it as an active prompt', () => {
    const draft = { prompt: 'saved keyframe draft' }
    expect(compileShotOutbound({ ...shot, inactiveFirstFrameDraft: draft }, 'keyframe').prompt).toBe(DRAGON)
    expect(compileShotOutbound({ ...shot, frames: [{ id: 'frame-1', source: { kind: 'generate', ...draft } }] }, 'keyframe').prompt).toBe(draft.prompt)
    expect(draft).toEqual({ prompt: 'saved keyframe draft' })
  })

  it('出口本身：提示词逐字等于行上写的，参考图只有行上摆着的；anchorIds 不参与', () => {
    const outbound = compileShotOutbound(shot, 'shot')
    expect(outbound.prompt).toBe(DRAGON)
    expect(outbound.referenceBindings).toEqual({ [slot.kind]: [{ url: ROW_REF, name: '行上的参考' }] })
    expect(compileShotOutbound({ ...shot, referenceBindings: undefined }, 'shot').referenceBindings).toEqual({})
    expect(compileShotOutbound({ ...shot, anchorIds: [] }, 'shot')).toEqual(outbound)
  })

  const entrances: ReadonlyArray<readonly [string, (context?: typeof ctx, target?: PlanShot, runtime?: StoryboardRowRuntime) => Promise<void> | void]> = [
    ['行内生成（generateShotRow）', async (context = ctx, target = shot) => { await generateShotRow(context, target, mode) }],
    ['生成剩余 / 批量（runStoryboardBatch）', async (context = ctx, _target = shot, runtime = row) => { await runStoryboardBatch(context, [runtime]) }],
    ['Agent 确认框（storyboard.present 走的也是 runStoryboardBatch，带落地事务）', async (context = ctx, _target = shot, runtime = row) => { await runStoryboardBatch(context, [runtime], { groupTitle: '巨龙' }) }],
    ['放到画布（runStoryboardBatch 只摆位）', async (context = ctx, _target = shot, runtime = row) => { await runStoryboardBatch(context, [runtime], { groupTitle: '巨龙', placementOnly: true }) }],
    ['production.materialize-storyboard（整方案落画布 + 按当前模式投影）', async (context = ctx) => {
      const { plan, args } = prepareStoryboardPlanMaterialization(context.plan)
      const applied = await applyCanvasToolCall('create_canvas_nodes', args) as { clientIdToNodeId?: Record<string, string> }
      projectPlanShotsOntoCreatedNodes(plan, (clientId) => applied.clientIdToNodeId?.[clientId] ?? clientId, useGenerationCanvasStore.getState())
    }],
    ['方案编辑后的投影（projectStoryboardDesign）', async (context = ctx, target = shot) => {
      const firstFrame = target.frames?.[0]
      const staleFrames = firstFrame && firstFrame.source.kind === 'generate'
        ? [{ ...firstFrame, source: { ...firstFrame.source, prompt: 'Old frame', referenceBindings: undefined } }, ...target.frames!.slice(1)]
        : undefined
      await materializeShotRow(context, { ...target, prompt: '旧的一句', ...(staleFrames ? { frames: staleFrames } : {}) }, mode)
      projectStoryboardDesign({ id: 'design', plan: context.plan }, useGenerationCanvasStore.getState())
    }],
  ]

  for (const [name, run] of entrances) {
    it(`${name}：提示词逐字 = 行上写的，参考图 = 行上摆着的，不连任何边、不建锚卡`, async () => {
      await run()
      const state = shotNodeState()
      expect(state.prompt).toBe(DRAGON)
      expect(state.reference).toEqual(expectedReference())
      expect(JSON.stringify(state.reference)).toContain(ROW_REF)
      expect(JSON.stringify(state.reference)).not.toContain('hero.png')
      expect(state.incomingEdges).toBe(0)
      // 放到画布会把方案里的定妆卡作为参考卡摆出来（它们是项目素材，用户自己去连）；行的生成入口则一张都不建。
      if (!name.startsWith('放到画布') && !name.startsWith('production') && !name.startsWith('Agent')) expect(state.anchorCards).toBe(0)
    })
  }

  it('所有入口逐字节相同：同一行从六个入口出去的 {提示词, 参考图} 序列化后完全一致', async () => {
    const seen: string[] = []
    for (const [, run] of entrances) {
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
      await run()
      const { prompt, reference } = shotNodeState()
      seen.push(JSON.stringify({ prompt, reference }))
    }
    expect(new Set(seen).size).toBe(1)
    expect(seen[0]).toBe(JSON.stringify({ prompt: DRAGON, reference: expectedReference() }))
  })

  it.each([true, false])('keyframe with references=%s has identical outbound across all six entrances', async withReferences => {
    const frameSpec = { prompt: 'Actor enters', modelKey: 'gpt-image-2', modelVendor: 'apimart',
      ...(withReferences ? { referenceBindings: { image_ref: [{ url: ROW_REF, anchorId: 'hero' }] } } : {}) }
    const target: PlanShot = { ...shot, frames: [{ id: 'frame-1', source: { kind: 'generate', ...frameSpec } }] }
    const framePlan = { ...plan, shots: [target] }
    const context = { ...ctx, plan: framePlan }
    useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: [{ id: 'design', documentId: 'doc', title: plan.title, plan: framePlan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
    const seen: string[] = []
    const assertFrameQuote = async () => {
      const prepared = await shotRowArgs(context, target, mode)
      const drafts = await shotRowDrafts(context, prepared.shot, prepared, lazyModelEntryIndex())
      const frame = drafts.find(candidate => candidate.node.kind === 'image')
      expect(frame).toBeDefined()
      const request = frame!.price.request
      expect(request).not.toBeNull()
      expect(JSON.stringify(request!.request.extras?.archetypeInput).includes(ROW_REF)).toBe(withReferences)
    }
    await assertFrameQuote()
    for (const [name, run] of entrances) {
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
      await run(context, target, { ...row, shot: target })
      const graph = useGenerationCanvasStore.getState()
      if (name.startsWith('方案编辑')) await assertFrameQuote()
      const frame = graph.nodes.find(candidate => candidate.meta?.storyboardKeyframe === true)
      expect(frame, name).toBeDefined()
      const reference = frame!.meta?.referenceImageUrls
      expect(reference, name).toEqual(withReferences ? [ROW_REF] : [])
      expect(frame!.prompt, name).toBe(frameSpec.prompt)
      const request = priceRequest(frame!, graph)
      expect(request, name).not.toBeNull()
      const ordinary = { ...frame!, meta: { ...frame!.meta, storyboardKeyframe: undefined } }
      const outbound = (value: NonNullable<typeof request>) => ({
        vendorKey: value.vendorKey, kind: value.request.kind,
        input: value.request.extras?.archetypeInput,
      })
      expect(outbound(priceRequest(ordinary, graph)!)).toEqual(outbound(request!))
      expect(JSON.stringify(outbound(request!)).includes(ROW_REF)).toBe(withReferences)
      seen.push(JSON.stringify({ prompt: frame!.prompt, reference, request: outbound(request!) }))
    }
    expect(new Set(seen).size).toBe(1)
  })

  it.each([true, false])('legacy ungenerated keyframe (explicit model=%s) has the same visible prompt and references on direct materialization and batch refresh', async explicitModel => {
    const target: PlanShot = { ...shot, frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: '林薇回头', ...(explicitModel ? { modelKey: 'gpt-image-2', modelVendor: 'apimart' } : {}) } }] }
    const legacy = { ...plan, shots: [target] }
    useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: [{ id: 'design', documentId: 'doc', title: plan.title, plan: legacy, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
    const url = plan.anchors[0].referenceUrl!
    const heroNode = { id: 'anchor-hero', kind: 'image' as const, title: '林薇', position: { x: 0, y: 0 }, meta: { anchorId: 'hero', storyboardDesignId: 'design' }, status: 'success' as const, result: { id: 'r-hero', type: 'image' as const, url, createdAt: 1 } }
    const defaults = { modelKey: 'gpt-image-2', modelVendor: 'apimart', modeId: 't2i' }
    const canvas = useGenerationCanvasStore.getState()
    canvas.restoreSnapshot({ nodes: [{ ...heroNode, result: undefined, status: 'idle' }], edges: [], groups: [] })
    canvas.addNodeResult(heroNode.id, heroNode.result)
    await waitForStoryboardReferences('design')
    const refreshed = useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc[0].plan
    const context = { ...ctx, plan: refreshed }
    const [ready] = refreshed.shots
    const [visible] = deriveStoryboardRowRuntimes({ plan: refreshed, designId: 'design', nodes: [heroNode], imageModelOptions: [], videoModelOptions: [] })
    const outbound = compileShotOutbound(visible.shot, 'keyframe')
    expect(outbound).toEqual({ prompt: `林薇${encodeMention(url)}回头`, referenceBindings: { image_ref: [{ url, name: '林薇', anchorId: 'hero' }] } })
    const resetWithHero = () => useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [heroNode], edges: [], groups: [], selectedNodeIds: [] })
    const assertFrame = () => {
      const frame = useGenerationCanvasStore.getState().nodes.find(node => node.meta?.storyboardKeyframe === true)
      expect(frame?.prompt).toBe(outbound.prompt)
      expect(frame?.meta?.referenceImageUrls).toEqual([url])
    }
    resetWithHero()
    const rowDraft = await shotRowArgs(context, ready, mode)
    expect(compileShotOutbound(rowDraft.shot, 'keyframe')).toEqual(outbound)
    await materializeShotRow(context, ready, mode)
    assertFrame()
    resetWithHero()
    const prepared = prepareStoryboardPlanMaterialization(refreshed, { storyboardDesignId: 'design', defaultImageModelKey: defaults.modelKey, defaultImageModelVendor: defaults.modelVendor, defaultImageModeId: defaults.modeId }, [heroNode])
    const applied = await applyCanvasToolCall('create_canvas_nodes', prepared.args) as { clientIdToNodeId?: Record<string, string> }
    projectPlanShotsOntoCreatedNodes(prepared.plan, clientId => applied.clientIdToNodeId?.[clientId] ?? clientId, useGenerationCanvasStore.getState())
    assertFrame()
    resetWithHero()
    await runStoryboardBatch(context, [{ ...row, shot: ready }])
    assertFrame()
    resetWithHero()
    const current = refreshed
    const actionGuard = createStoryboardActionGuard({ plan: current, designId: 'design', shotIds: [target.shotId!], readPlan: async () => current })
    await generateShotRow({ ...context, actionGuard, assertCurrent: () => actionGuard.assertCurrent(), assertAuthorCurrent: actionGuard.assertAuthorCurrent }, ready, mode)
    assertFrame()
    expect(compileShotOutbound(current.shots[0], 'keyframe')).toEqual(outbound)
  })

  it('zero extra-image rate keeps the numeric quote unchanged for an image with visible references', () => {
    const snapshot = parsePriceSnapshot(priceSnapshotJson).vendors.apimart!
    const query = { vendorKey: 'apimart', modelId: 'flux-3-image', kind: 'image' as const, count: 1, resolution: '1k', referenceCount: 0 }
    expect(snapshot.models[query.modelId]).toMatchObject({ inputImagePricing: { ratePerExtra: 0 } })
    expect(priceFromSnapshot(query, snapshot)).toMatchObject({ usd: 0.048 })
    expect(priceFromSnapshot({ ...query, referenceCount: 1 }, snapshot)).toMatchObject({ usd: 0.048 })
  })

  it('renderShotNodePrompt（节点覆写对账用）读的也是同一个出口', () => {
    expect(renderShotNodePrompt(plan, shot)).toBe(compileShotOutbound(shot, 'shot').prompt)
  })

  it('取消新的确认等待不会派发，确认入口仍使用同一份行级出站内容', async () => {
    confirmSpend.mockResolvedValue(false)
    await expect(runStoryboardBatch(ctx, [row])).resolves.toBe('declined')
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
  })
})
