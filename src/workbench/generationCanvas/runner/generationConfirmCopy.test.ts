// 生成确认卡上「将生成几段 / 几张」的文案：每个会弹卡的入口都说对数量与类型，不编时长。
// （「×N 一次生成几个」入口 2026-10-06 按用户拍板删除，原来这里的连发语义测试随之删掉。）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmAndRunNode, regenerateNodeInPlace } from './generationRunController'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { describeGenerationCost, useSpendConfirmStore, spendCostKindForNodes } from '../spend/spendConfirm'
import i18n from '../../../i18n'
import { setCanvasEventSinkForTests } from '../events/canvasEventEmitter'
import { clearHistory } from '../events/canvasPatchHistory'
import { resetModelHealthMemory } from './modelHealthMemory'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'

vi.mock('../../api/taskApi', async (original) => ({
  ...await original<typeof import('../../api/taskApi')>(),
  canvasResendDecide: async () => ({ action: 'send' }),
}))

let projectSession: ProjectSessionTestHarness
beforeEach(async () => {
  projectSession = createProjectSessionTestHarness()
  await projectSession.open('project-test')
})
afterEach(() => projectSession.dispose())

describe('generation confirmation copy', () => {
  let confirmCalls = 0
  let confirmAnswer = true
  let confirmMessages: string[] = []

  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    clearHistory()
    setCanvasEventSinkForTests(() => {})
    resetModelHealthMemory()
    confirmCalls = 0
    confirmAnswer = true
    confirmMessages = []
    useSpendConfirmStore.setState({
      requestConfirm: async (request) => {
        confirmCalls += 1
        confirmMessages.push(request.message)
        return confirmAnswer
      },
    } as Partial<ReturnType<typeof useSpendConfirmStore.getState>>)
  })

  afterEach(async () => {
    setCanvasEventSinkForTests(null)
    await i18n.changeLanguage('zh-CN')
  })

  it('describes text at every confirmation entry without inventing an image count or duration', async () => {
    confirmAnswer = false
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'text', prompt: '改写这句话' })
    // 确认卡的文案只在会弹卡的路径上出现：用户自己点的单个生成不弹（2026-09-25），所以单个入口用 Agent 发起来验卡上写什么。
    await confirmAndRunNode(node.id, { initiator: 'agent' })
    await regenerateNodeInPlace(node.id, { initiator: 'agent' })
    expect(confirmCalls).toBe(2)
    expect(confirmMessages).toEqual([
      '将生成 1 段文本',
      '将生成 1 段文本',
    ])
  })

  it('keeps text-only batches distinct from image and mixed batches', () => {
    const text = useGenerationCanvasStore.getState().addNode({ kind: 'text', prompt: '改写' })
    const image = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: '画面' })
    expect(spendCostKindForNodes([text.id])).toBe('text')
    expect(spendCostKindForNodes([text.id, image.id])).toBe('mixed')
    expect(describeGenerationCost(2, spendCostKindForNodes([text.id]))).toBe('将生成 2 段文本')
    expect(describeGenerationCost(1, spendCostKindForNodes([image.id]))).toBe('将生成 1 张画面 · 预计约 1–3 分钟')
  })

  it.each([
    ['wan2.7-image', 4],
    ['gemini-nano-banana-2.1-ext', 1],
  ] as const)('counts outputs of the active image mode for %s', async (modelKey, count) => {
    confirmAnswer = false
    const store = useGenerationCanvasStore.getState()
    const node = store.addNode({ kind: 'image', prompt: 'landscape' })
    store.updateNode(node.id, { meta: { modelVendor: 'apimart', modelKey, n: 4 } })
    await confirmAndRunNode(node.id, { initiator: 'agent' })
    expect(confirmMessages).toEqual([i18n.t('generationCommon.spend.cost.media', {
      count, unit: i18n.t('generationCommon.spend.cost.units.image', { count }), minutes: '1–3',
    })])
  })

  it('#81: counts Runway muse_image 4-image and 14-image batch upscale outputs identically to pricing', async () => {
    confirmAnswer = false
    const store = useGenerationCanvasStore.getState()
    const runway = store.addNode({ kind: 'image', prompt: 'poster' })
    store.updateNode(runway.id, {
      meta: {
        modelVendor: 'runway',
        modelKey: 'muse_image',
        archetype: { id: 'runway-muse-image', modeId: 't2i' },
        aspect_ratio: '1600:1600',
        output_count: 4,
      },
    })
    const upscale = store.addNode({ kind: 'image', prompt: 'studio' })
    const refs = Array.from({ length: 14 }, (_, i) => `nomi-local://asset/ref-${i}.png`)
    store.updateNode(upscale.id, {
      meta: {
        modelVendor: 'apimart',
        vendor: 'apimart',
        modelKey: 'gemini-nano-banana-3',
        archetype: { id: 'gemini-nano-banana-3', modeId: 'upscale' },
        referenceImageUrls: refs,
        resolution: '8K',
      },
    })
    await confirmAndRunNode(runway.id, { initiator: 'agent' })
    await confirmAndRunNode(upscale.id, { initiator: 'agent' })
    expect(confirmMessages).toEqual([
      i18n.t('generationCommon.spend.cost.media', { count: 4, unit: i18n.t('generationCommon.spend.cost.units.image', { count: 4 }), minutes: '1–3' }),
      i18n.t('generationCommon.spend.cost.media', { count: 14, unit: i18n.t('generationCommon.spend.cost.units.image', { count: 14 }), minutes: '1–3' }),
    ])
    // Batch combining both (4 + 14 = 18 outputs) derives from the same PriceCandidate outputCount owner.
    expect(describeGenerationCost(2, 'image', undefined, [
      { rowId: runway.id, request: null, outputCount: 4 },
      { rowId: upscale.id, request: null, outputCount: 14 },
    ])).toContain('18')
    // Negative case: malformed outputCount never subtracts from runs.
    expect(describeGenerationCost(2, 'image', undefined, [
      { rowId: 'bad', request: null, outputCount: 0 },
      { rowId: 'nan', request: null, outputCount: Number.NaN },
    ])).toContain('2')
  })

  it('localizes text confirmation counts in English without a made-up duration', async () => {
    await i18n.changeLanguage('en')
    confirmAnswer = false
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'text', prompt: 'Rewrite' })
    // 确认卡的文案只在会弹卡的路径上出现：用户自己点的单个生成不弹（2026-09-25），所以单个入口用 Agent 发起来验卡上写什么。
    await confirmAndRunNode(node.id, { initiator: 'agent' })
    expect(confirmMessages).toEqual(['Will generate 1 text result'])
    expect(describeGenerationCost(3, 'text')).toBe('Will generate 3 text results')
  })
})
