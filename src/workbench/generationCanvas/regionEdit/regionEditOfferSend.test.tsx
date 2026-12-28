// @vitest-environment jsdom
// 局部改图异步编码期间的点击身份绑定：原项目、原助手提问与原图版本在点下去那一刻锁死，失效后零入队。
import React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import type { ModelOption } from '../../../config/models'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationQueueStore } from '../runner/generationQueueStore'
import { useSpendConfirmStore } from '../spend/spendConfirm'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { RegionEditOffer } from './useRegionEditOffer'

const paintGate = vi.hoisted(() => ({
  release: undefined as ((url: string) => void) | undefined,
  promise: undefined as Promise<string> | undefined,
  reset() {
    this.promise = new Promise<string>((resolve) => {
      this.release = resolve
    })
  },
}))

vi.mock('./regionEdit', async (importOriginal) => {
  const original = await importOriginal<typeof import('./regionEdit')>()
  return {
    ...original,
    paintToPng: vi.fn(async () => {
      if (!paintGate.promise) return 'data:image/png;base64,UEFJTlQ='
      return paintGate.promise
    }),
  }
})
vi.mock('../spend/useSendCost', () => ({
  useRegionEditCost: () => ({ vendorKey: 'apimart', quote: null, description: '', credits: '', unit: '', unitOptions: [] }),
}))
vi.mock('../adapters/modelOptionsAdapter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../adapters/modelOptionsAdapter')>()),
  canAttemptModelForGenerationNode: () => true,
  hasUsableModelForGenerationNode: () => true,
}))
vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []),
  canvasResendDecide: vi.fn(async () => ({ action: 'send' as const })),
  submitCanvasShotRun: vi.fn(async () => ({ runId: 'r' })),
  consentCanvasShots: vi.fn(async (input: { shots: Array<{ runRecordId: string }> }) => input.shots.map((s) => `c-${s.runRecordId}`)),
  withdrawCanvasShots: vi.fn(),
  releaseCanvasShotRun: vi.fn(async () => undefined),
}))
vi.mock('../runner/generationNodeExecutor', () => ({
  generationNodeExecutor: vi.fn(async () => ({ url: 'nomi-local://asset/a/out.png', mediaType: 'image' as const })),
}))
vi.mock('../runner/approvedCanvasRequest', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runner/approvedCanvasRequest')>()),
  ...(await import('../runner/approvedCanvasRequestTestUtils')).approvalsForTest,
}))

import { askRegionEdit, declineRegionEditAsk, useRegionEditAsks } from './regionEditAsk'
import { noteRegionSourceSize, useRegionEditSession, type RegionEditDraft } from './regionEditSession'
import { useRegionEditOffer } from './useRegionEditOffer'

const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, 'seed').state
const readMappings = ((vendorKey: string) => catalog.mappings.filter((mapping) => mapping.vendorKey === vendorKey)) as never
const options = [{ value: 'gpt-image-2.6-flare', label: 'gpt-image-2.6-flare', vendor: 'apimart', modelKey: 'gpt-image-2.6-flare', kind: 'image' }] as unknown as ModelOption[]
const RECT = { x: 0.1, y: 0.2, width: 0.4, height: 0.4 }
const SIZE = { width: 480, height: 832 }

function makeCard(id: string, resultId: string, url: string): GenerationCanvasNode {
  return {
    ...createGenerationNode({ id, kind: 'image', prompt: '原提示词' }),
    status: 'success',
    result: { id: resultId, type: 'image', url, createdAt: 1 },
    meta: { modelKey: 'gpt-image-2.6-flare', modelVendor: 'apimart', vendor: 'apimart' },
  } as GenerationCanvasNode
}

let container: HTMLDivElement
let root: Root
let session: ProjectSessionTestHarness
let enqueueSpy: ReturnType<typeof vi.spyOn>

function renderOffer(props: { node: GenerationCanvasNode | null; draft: RegionEditDraft; askId?: string }): { current: RegionEditOffer } {
  const ref = { current: null as unknown as RegionEditOffer }
  function Harness() {
    ref.current = useRegionEditOffer({
      node: props.node,
      draft: props.draft,
      options,
      readMappings,
      ...(props.askId ? { askId: props.askId } : {}),
    } as Parameters<typeof useRegionEditOffer>[0])
    return null
  }
  act(() => {
    root.render(<Harness />)
  })
  return ref
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  paintGate.reset()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  session = createProjectSessionTestHarness()
  await session.open('project-a')
  useRegionEditAsks.setState({ asks: [] })
  useRegionEditSession.setState({ open: {}, drafts: {}, peekNodeId: null, sizes: {} })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(true)
  enqueueSpy = vi.spyOn(useGenerationQueueStore.getState(), 'enqueueBatch')
  enqueueSpy.mockClear()
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  session.dispose()
  vi.restoreAllMocks()
})

describe('useRegionEditOffer 异步编码期间点击归属绑定', () => {
  it('A 点击生成后在蒙版编码期间切到同卡号项目 B：零入队，不把 A 旧图发进 B', async () => {
    const nodeA = makeCard('shot-1', 'v1-a', 'nomi-local://asset/a/A-source.png')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [nodeA], edges: [], groups: [], selectedNodeIds: [] })
    noteRegionSourceSize(nodeA.result!.url!, SIZE)
    const offer = renderOffer({ node: nodeA, draft: { rect: RECT, text: 'A-instruction', meta: null } })

    const pending = offer.current.send()
    // 编码未返回前切换到项目 B，且 B 也有相同卡片 ID shot-1。
    await session.open('project-b')
    const nodeB = makeCard('shot-1', 'v1-b', 'nomi-local://asset/b/B-source.png')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [nodeB], edges: [], groups: [], selectedNodeIds: [] })

    paintGate.release?.('data:image/png;base64,UEFJTlQ=')
    await pending
    expect(enqueueSpy).not.toHaveBeenCalled()
  })

  it('点击生成后在编码返回前取消助手提问：已返回 declined 且零入队，绝不退回手动发送', async () => {
    const nodeA = makeCard('shot-1', 'v1-a', 'nomi-local://asset/a/A-source.png')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [nodeA], edges: [], groups: [], selectedNodeIds: [] })
    noteRegionSourceSize(nodeA.result!.url!, SIZE)
    const askOutcome = askRegionEdit({ id: 'ask-1', node: nodeA, options, readMappings })
    const offer = renderOffer({ node: nodeA, draft: { rect: RECT, text: 'A-instruction', meta: null }, askId: 'ask-1' })

    const pending = offer.current.send()
    declineRegionEditAsk('ask-1')
    await expect(askOutcome).resolves.toBe('declined')

    paintGate.release?.('data:image/png;base64,UEFJTlQ=')
    await pending
    expect(enqueueSpy).not.toHaveBeenCalled()
  })

  it('点击生成后在编码返回前卡片换了主图版本：零入队', async () => {
    const nodeA = makeCard('shot-1', 'v1-a', 'nomi-local://asset/a/A-source.png')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [nodeA], edges: [], groups: [], selectedNodeIds: [] })
    noteRegionSourceSize(nodeA.result!.url!, SIZE)
    const offer = renderOffer({ node: nodeA, draft: { rect: RECT, text: 'A-instruction', meta: null } })

    const pending = offer.current.send()
    useGenerationCanvasStore.setState((state) => ({
      nodes: state.nodes.map((item) => (item.id === 'shot-1' ? { ...item, result: { ...item.result!, id: 'v2-a', url: 'nomi-local://asset/a/A-v2.png' } } : item)),
    }))

    paintGate.release?.('data:image/png;base64,UEFJTlQ=')
    await pending
    expect(enqueueSpy).not.toHaveBeenCalled()
  })

  it('同项目、同版本正常确认：只入队一份，且提问收到 started', async () => {
    const nodeA = makeCard('shot-1', 'v1-a', 'nomi-local://asset/a/A-source.png')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [nodeA], edges: [], groups: [], selectedNodeIds: [] })
    noteRegionSourceSize(nodeA.result!.url!, SIZE)
    const askOutcome = askRegionEdit({ id: 'ask-2', node: nodeA, options, readMappings })
    const offer = renderOffer({ node: nodeA, draft: { rect: RECT, text: 'A-instruction', meta: null }, askId: 'ask-2' })

    const pending = offer.current.send()
    paintGate.release?.('data:image/png;base64,UEFJTlQ=')
    await pending

    await expect(askOutcome).resolves.toBe('started')
    expect(enqueueSpy).toHaveBeenCalledTimes(1)
    expect(enqueueSpy).toHaveBeenCalledWith(
      [['shot-1']],
      'project-a',
      expect.objectContaining({
        regionEdit: expect.objectContaining({
          text: 'A-instruction',
          source: expect.objectContaining({ resultId: 'v1-a', url: 'nomi-local://asset/a/A-source.png' }),
        }),
      }),
    )
  })
})
