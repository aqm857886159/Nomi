import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  confirmGenerationSpend,
  confirmStoryboardPlanBatch,
  spendConfirmationRequirement,
  useSpendConfirmStore,
  type SpendInitiator,
} from './spendConfirm'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'

const nodeOf = (id: string, meta: Record<string, unknown>): GenerationCanvasNode => ({ id, kind: 'image', title: '', position: { x: 0, y: 0 }, meta })
const paidNode = nodeOf('paid', { modelVendor: 'relay', modelKey: 'image' })

describe('spendConfirmationRequirement（唯一判据）', () => {
  // 列：说明 / 发起方 / 一下跑几份 / 要不要确认。金额不在判据里（Nomi 现在不计算价格）。
  it.each<[string, SpendInitiator, number, boolean]>([
    ['reported case: I click ↑ on one node', 'user', 1, false],
    ['storyboard row 「生成镜 N」, one shot', 'user', 1, false],
    ['×2 on one node', 'user', 2, true],
    ['batch of four', 'user', 4, true],
    ['Agent, single run', 'agent', 1, true],
    ['Agent, batch', 'agent', 3, true],
  ])('%s', (_label, initiator, runCount, expected) => {
    expect(spendConfirmationRequirement({ initiator, runCount })).toBe(expected)
  })
})

// 发动机收敛第一刀第 3 步：这张卡只回答「他同意没有」——批准与记账在制作流程的 Run 里（单节点 ↑ 是那一下点击，
// 批量卡点了确认是主进程为卡上每一镜开的出价）。它不再向主进程要报价、不再交出报价号去铸令牌。
describe('confirmGenerationSpend 走判据', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('reported case: a single user run skips the card and starts', async () => {
    const card = vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm')
    expect(await confirmGenerationSpend([paidNode], { project: null, title: 'Generate', message: 'One image', initiator: 'user', price: [] })).toBe(true)
    expect(card).not.toHaveBeenCalled()
  })

  it('×2 on the same node asks once', async () => {
    const card = vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(true)
    expect(await confirmGenerationSpend([paidNode, paidNode], { project: null, title: 'Generate', message: 'Two images', initiator: 'user', price: [] })).toBe(true)
    expect(card).toHaveBeenCalledTimes(1)
  })

  it('declining a card that had to be shown is a decline', async () => {
    const card = vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(false)
    expect(await confirmGenerationSpend([paidNode, paidNode], { project: null, title: 'Generate', message: 'Two videos', initiator: 'user', price: [] })).toBe(false)
    expect(card).toHaveBeenCalledTimes(1)
  })

  it('an Agent-initiated single run still asks', async () => {
    const card = vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(true)
    await confirmGenerationSpend([paidNode], { project: null, title: 'Generate', message: 'One image', initiator: 'agent', price: [] })
    expect(card).toHaveBeenCalledTimes(1)
  })

  // 点下去到出卡之间要等报价和预计时长；这几步里换了项目，这张还没排上的卡不许在新项目里冒出来。
  it.each<[string, () => void, boolean]>([
    ['还在原来的项目：照常出卡', () => undefined, true],
    ['已经换了项目：不出卡，也不算同意', () => { throw new Error('project_binding_stale') }, false],
  ])('%s', async (_label, assertCurrent, shown) => {
    const card = vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockResolvedValue(true)
    const project = { binding: { projectId: 'project-a' }, assertCurrent } as unknown as ProjectExecutionContext
    expect(await confirmGenerationSpend([paidNode, paidNode], { project, title: 'Generate', message: 'Two images', initiator: 'user', price: [] })).toBe(shown)
    expect(await confirmStoryboardPlanBatch({ project, labelsFor: () => ({ title: 'Batch', confirmLabel: 'Go' }), cancelLabel: 'No', planRows: [], onPlanToggle: () => undefined, price: [] })).toBe(shown)
    expect(card).toHaveBeenCalledTimes(shown ? 2 : 0)
  })

  it('local ComfyUI spends nothing: no card even for a batch', async () => {
    const card = vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm')
    const local = nodeOf('local', { modelVendor: 'comfyui-local', modelKey: 'flux' })
    expect(await confirmGenerationSpend([local, local], { project: null, title: 'Generate', message: 'Two images', initiator: 'user', price: [] })).toBe(true)
    expect(card).not.toHaveBeenCalled()
  })
})
