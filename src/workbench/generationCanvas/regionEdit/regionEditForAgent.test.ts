// 助手说「把这儿改成……」：填好图上那份草稿、开口问，等他点头；没有他那一下，一次都不发。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'

const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, 'seed').state
const world = vi.hoisted(() => ({ models: ['gpt-image-2.6-flare'], run: vi.fn() }))
vi.mock('../adapters/modelOptionsAdapter', async (original) => ({
  ...await original<object>(),
  loadGenerationModelOptions: async () => world.models.map((key) => ({ value: key, label: key, vendor: 'apimart', modelKey: key })),
}))
vi.mock('../../api/modelCatalogApi', async (original) => ({ ...await original<object>(), listWorkbenchModelCatalogMappings: async () => catalog.mappings }))
vi.mock('../nodes/director/panels/imageFile', () => ({ readImageDimensions: async () => ({ width: 480, height: 832 }) }))
vi.mock('../runner/generationRunController', () => ({ confirmAndRunNode: world.run }))

import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { boxedAreas, isRegionEditOpen, regionDraftOf, updateRegionDraft, useRegionEditSession } from './regionEditSession'
import { declineRegionEditAsk, sendRegionEdit, useRegionEditAsks } from './regionEditAsk'
import { editAreaForAgent, withdrawAreaEdit } from './regionEditForAgent'

const RECT = { x: 0.2, y: 0.2, width: 0.3, height: 0.3 }
const node = (): GenerationCanvasNode => ({
  id: 'card', kind: 'image', title: '图', prompt: '', position: { x: 0, y: 0 }, size: { width: 340, height: 340 }, status: 'success',
  meta: {}, result: { id: 'v1', type: 'image', url: 'nomi-local://asset/p/v1.png', createdAt: 1 },
}) as GenerationCanvasNode
const live = () => useGenerationCanvasStore.getState().nodes[0]
const ask = () => editAreaForAgent({ requestId: 'r1', area: { nodeId: 'card', change: '杯子换成红的' } })
const asked = () => vi.waitFor(() => expect(useRegionEditAsks.getState().asks).toHaveLength(1))

beforeEach(() => {
  world.models = ['gpt-image-2.6-flare']
  world.run.mockReset()
  useRegionEditAsks.setState({ asks: [] })
  useRegionEditSession.setState({ open: {}, drafts: {}, peekNodeId: null, sizes: {} })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node()], edges: [], groups: [], selectedNodeIds: [] })
  updateRegionDraft(live(), { rect: RECT })
})

describe('助手替他改一块', () => {
  it('框和那句话填在图上那份草稿里，等他点头；他按下去、真开跑了，才回「发出去了」', async () => {
    const reply = ask()
    await asked()
    expect(isRegionEditOpen('card')).toBe(true)
    expect(boxedAreas([live()]).get('card')).toEqual({ box: { left: 0.2, top: 0.2, right: 0.5, bottom: 0.5 }, change: '杯子换成红的' })
    expect(world.run).not.toHaveBeenCalled()

    world.run.mockImplementation(async (_id: string, options: { onStarted: () => void }) => { options.onStarted(); return 'started' })
    await sendRegionEdit('card', {} as never)
    await expect(reply).resolves.toEqual({ status: 'decided', decision: 'started' })
    expect(world.run).toHaveBeenCalledTimes(1)
    expect(world.run.mock.calls[0][1]).toMatchObject({ initiator: 'user' })
    expect(useRegionEditAsks.getState().asks).toHaveLength(0)
  })

  it('他还没框：把那句话填好、停在图上等他拖，不替他猜一块、不问钱；他框好了再说就问', async () => {
    updateRegionDraft(live(), { rect: null })
    await expect(ask()).resolves.toEqual({ status: 'refused', reason: 'no-box' })
    expect(isRegionEditOpen('card')).toBe(true)
    // 编辑器只画在选中的那张卡上：他说话时没选中它，不选就是「请你框」却什么都没有。
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(['card'])
    expect(regionDraftOf(live())).toMatchObject({ rect: null, text: '杯子换成红的' })
    expect(useRegionEditAsks.getState().asks).toHaveLength(0)
    updateRegionDraft(live(), { rect: RECT })
    const reply = ask()
    await asked()
    declineRegionEditAsk('r1')
    await expect(reply).resolves.toEqual({ status: 'decided', decision: 'declined' })
    expect(world.run).not.toHaveBeenCalled()
  })

  it('读图期间创作者在无框草稿补写了新内容：较晚输入优先保留，不被较早回复覆盖', async () => {
    updateRegionDraft(live(), { rect: null, text: '' })
    const pending = ask()
    updateRegionDraft(live(), { text: '只变杯身，保留杯柄上的编号' })
    await expect(pending).resolves.toEqual({ status: 'refused', reason: 'no-box' })
    expect(isRegionEditOpen('card')).toBe(true)
    expect(regionDraftOf(live())).toMatchObject({ rect: null, text: '只变杯身，保留杯柄上的编号' })
    expect(useRegionEditAsks.getState().asks).toHaveLength(0)
    expect(world.run).not.toHaveBeenCalled()
  })

  it('无框且草稿里原本已有不同文字：打开编辑入口并如实回告 no-box，不覆盖创作者原句', async () => {
    updateRegionDraft(live(), { rect: null, text: '先把杯盖去反光' })
    await expect(ask()).resolves.toEqual({ status: 'refused', reason: 'no-box' })
    expect(isRegionEditOpen('card')).toBe(true)
    expect(regionDraftOf(live())).toMatchObject({ rect: null, text: '先把杯盖去反光' })
    expect(useRegionEditAsks.getState().asks).toHaveLength(0)
    expect(world.run).not.toHaveBeenCalled()
  })

  it('他换了主图，或助手改口收回：这一问作废，一次都不发，框和字留着', async () => {
    const reply = ask()
    await asked()
    useGenerationCanvasStore.setState((state) => ({ nodes: state.nodes.map((item) => ({ ...item, result: { ...item.result!, id: 'v2' } })) }))
    await expect(reply).resolves.toEqual({ status: 'decided', decision: 'unavailable' })
    const again = ask()
    withdrawAreaEdit({ requestId: 'r1' })
    await expect(again).resolves.toEqual({ status: 'decided', decision: 'declined' })
    expect(world.run).not.toHaveBeenCalled()
  })

  it('连着的模型都只能整张改：当场回绝，不开框、不问、不退成整张重画', async () => {
    world.models = ['doubao-seedream-5-0', 'gpt-image-2']
    await expect(ask()).resolves.toEqual({ status: 'refused', reason: 'no-model' })
    expect(isRegionEditOpen('card')).toBe(false)
    expect(useRegionEditAsks.getState().asks).toHaveLength(0)
  })

  it('没开跑就停下：对助手说没发出去，不说成已经在扣钱', async () => {
    const reply = ask()
    await asked()
    world.run.mockRejectedValue(new Error('offline'))
    await expect(sendRegionEdit('card', {} as never)).rejects.toThrow('offline')
    await expect(reply).resolves.toEqual({ status: 'decided', decision: 'unavailable' })
  })
})
