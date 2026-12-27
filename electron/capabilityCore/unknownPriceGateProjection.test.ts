// C-3（MCP 真宿主实测 10-16）：价格目录没报价时，Nomi 自己的生成确认卡不许印 ¥0。
// 挑战里的 reservationPreview.maximum 对「全未知」存的是占位 0（只说已知部分），
// 所以凡是把它投给界面或 MCP 客户端的地方，都必须走同一把判据：unknownJobCount>0 且已知部分为 0 ⇒ null。
import { beforeEach, describe, expect, it, vi } from 'vitest'

const decisions: Array<Record<string, unknown>> = []
let rendererAnswer: { confirmed: boolean; reason?: 'declined'; trialFirst?: boolean } | null = null
let previewForChallenge: { currency: string; maximum: number; unknownJobCount?: number } = { currency: 'CNY', maximum: 0, unknownJobCount: 1 }

vi.mock('./rendererBridge', () => ({
  requestRendererDecision: vi.fn(async (_channel: string, payload: Record<string, unknown>) => {
    decisions.push(payload)
    return rendererAnswer && { challengeId: payload.challengeId, purpose: payload.purpose, ...rendererAnswer }
  }),
  rendererTargetIdentity: () => ({ webContentsId: 1 }),
}))
vi.mock('./approvalReceiptRuntime', () => ({
  currentProjectRevision: () => 1,
  getApprovalReceiptAuthority: () => ({
    verifyChallenge: () => ({
      challengeId: 'c-1',
      gateId: 'g-1',
      contractHash: 'digest-1',
      projectId: 'p-1',
      runId: 'r-1',
      costScope: 'generation.multi-shot:r-1',
      expiresAt: '2026-10-17T00:00:00.000Z',
      display: { projectName: '短片', shotSummary: '一镜', model: 'm-x', referenceCount: 0 },
      reservationPreview: previewForChallenge,
    }),
    // 这一笔还在等人（主人先看「用没用掉」，用掉的不再弹卡）。
    readDecisionRecord: () => ({ state: 'pending' }),
  }),
}))
vi.mock('./projectSessionRuntime', () => ({ createProductionProjectSessionRuntime: () => ({}) }))
vi.mock('./canvasReadSurfaceRuntime', () => ({ canvasReadSurfaceRuntime: { getCommittedProjectSelection: () => null } }))

import { createDefaultAuthorities } from './appIntegrationAuthorities'
import { reservationMaximumForDisplay } from './approvalReceipt'

beforeEach(() => {
  decisions.length = 0
  rendererAnswer = { confirmed: false }
})

// C-4：确认卡上点了「取消」要带出 declined，渲染端不可用时没有用户决议。
describe('确认卡的回答：拒绝与没人答分得开', () => {
  it('用户点「取消」→ declined:true，渲染端无应答和试拍首镜均没有 declined', async () => {
    previewForChallenge = { currency: 'CNY', maximum: 5 }
    rendererAnswer = { confirmed: false, reason: 'declined' }
    expect(await createDefaultAuthorities().confirmGenerationInNomi!({ challengeToken: 't' })).toMatchObject({ confirmed: false, declined: true })
    rendererAnswer = { confirmed: false }
    expect(await createDefaultAuthorities().confirmGenerationInNomi!({ challengeToken: 't' })).not.toHaveProperty('declined')
    rendererAnswer = null
    expect(await createDefaultAuthorities().confirmGenerationInNomi!({ challengeToken: 't' })).not.toHaveProperty('declined')
    rendererAnswer = { confirmed: false, trialFirst: true }
    const onTrialFirst = vi.fn()
    const trial = await createDefaultAuthorities({ onTrialFirst }).confirmGenerationInNomi!({ challengeToken: 't' })
    expect(trial).not.toHaveProperty('declined')
    expect(trial).toMatchObject({ confirmed: false, trialFirst: true })
    expect(onTrialFirst).toHaveBeenCalledExactlyOnceWith({
      projectId: 'p-1', operationId: 'r-1', gateId: 'g-1', authorizationDigest: 'digest-1',
    })
  })
})

describe('未知价不许在 Nomi 确认卡变成 0', () => {
  it('全未知：发给渲染端的 maximumCost 是 null，不是占位 0', async () => {
    previewForChallenge = { currency: 'CNY', maximum: 0, unknownJobCount: 1 }
    await createDefaultAuthorities().confirmGenerationInNomi!({ challengeToken: 't' })
    expect(decisions).toHaveLength(1)
    expect(decisions[0]!.maximumCost).toBeNull()
    expect(decisions[0]!.unknownShotCount).toBe(1)
  })

  it('已知价照常发出（含已知 0 元也是 0）', async () => {
    previewForChallenge = { currency: 'CNY', maximum: 5 }
    await createDefaultAuthorities().confirmGenerationInNomi!({ challengeToken: 't' })
    expect(decisions[0]!.maximumCost).toBe(5)
    decisions.length = 0
    previewForChallenge = { currency: 'CNY', maximum: 0 }
    await createDefaultAuthorities().confirmGenerationInNomi!({ challengeToken: 't' })
    expect(decisions[0]!.maximumCost).toBe(0)
  })

  it('类判据：部分已知保留已知小计，全未知才是 null', () => {
    expect(reservationMaximumForDisplay({ maximum: 0, unknownJobCount: 2 })).toBeNull()
    expect(reservationMaximumForDisplay({ maximum: 3, unknownJobCount: 1 })).toBe(3)
    expect(reservationMaximumForDisplay({ maximum: 0 })).toBe(0)
  })
})

// 结构解：发给渲染端的 maximumCost 永远等于 reservationMaximumForDisplay(预览)——金额只有这一个来源。
describe('确认卡金额的唯一来源', () => {
  it.each([
    { currency: 'CNY', maximum: 0, unknownJobCount: 1 },
    { currency: 'CNY', maximum: 0, unknownJobCount: 3 },
    { currency: 'CNY', maximum: 7.5, unknownJobCount: 2 },
    { currency: 'CNY', maximum: 0 },
    { currency: 'CNY', maximum: 12 },
  ])('预览 %j → 渲染端收到的 maximumCost 就是函数的输出', async (preview) => {
    previewForChallenge = preview
    await createDefaultAuthorities().confirmGenerationInNomi!({ challengeToken: 't' })
    expect(decisions.at(-1)!.maximumCost).toBe(reservationMaximumForDisplay(preview))
  })
})
