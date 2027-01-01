// 助手的「只改一块」在主进程这一半：等他回答、照他真实的决定说话，别的一律不算点头。
import { describe, expect, it, vi } from 'vitest'
import { getDesktopLocale, setDesktopLocale } from '../desktopLocale'
import { UI_ACTION_LABELS } from '../shared/contracts/uiActionLabels'
import type { AreaEditReply } from '../shared/agentCapabilities/areaEdit'
import { generateUserDecisionOf } from '../shared/agentLane/generateUserDecision'
import { areaEditReceipt, decideAreaEdit, requireOneGenerateTarget, type AreaEditPort } from './laneAreaEdit'

const AREA = { nodeId: 'card', change: '杯子换成红的' }

function room(canAskUser = true) {
  let settle!: (outcome: unknown) => void
  const outcome = new Promise((resolve) => { settle = resolve })
  let reply!: (value: AreaEditReply) => void
  const port: AreaEditPort = {
    ask: vi.fn(() => new Promise<AreaEditReply>((resolve) => { reply = resolve })),
    withdraw: vi.fn(async () => { reply({ status: 'decided', decision: 'declined' }) }),
  }
  const host = { canAskUser, waitForUser: () => ({ outcome, settle }) } as unknown as Parameters<typeof decideAreaEdit>[1]
  const said = vi.fn()
  return { port, said, settle, reply: (value: AreaEditReply) => reply(value), decision: decideAreaEdit(AREA, host, port, said) }
}
const receiptOf = (decision: Awaited<ReturnType<typeof decideAreaEdit>>) => {
  const result = (decision as { result?: unknown }).result
  return areaEditReceipt(result, generateUserDecisionOf(result))
}

describe('助手只改一块', () => {
  it('他点了生成：说已经发出、不用再发一次', async () => {
    const it = room()
    it.reply({ status: 'decided', decision: 'started' })
    const decision = await it.decision
    expect(decision).toMatchObject({ ok: true, result: { areaEdit: { nodeId: 'card', sent: true }, userDecision: { outcome: 'approved' } } })
    expect(receiptOf(decision)).toMatchObject({ kind: 'job_running' })
  })

  it('他点了取消、或窗口做不了：没有一种说成发出去了', async () => {
    const declined = room()
    declined.reply({ status: 'decided', decision: 'declined' })
    expect(receiptOf(await declined.decision)).toMatchObject({ kind: 'none' })
    for (const value of [{ status: 'refused', reason: 'no-model' }, { status: 'decided', decision: 'unavailable' }] as const) {
      const it = room()
      it.reply(value)
      expect(await it.decision).toMatchObject({ ok: false, code: 'generation_not_started' })
    }
    expect(await room(false).decision).toMatchObject({ ok: false, code: 'generation_approval_unavailable' })
  })

  it.each(['zh-CN', 'en'] as const)('no-box 拒绝话术（%s）只引用真实按钮名，不写 press generate (#502)', async (locale) => {
    const prev = getDesktopLocale()
    setDesktopLocale(locale)
    try {
      const it = room()
      it.reply({ status: 'refused', reason: 'no-box' })
      const decision = await it.decision
      expect(decision).toMatchObject({ ok: false, code: 'generation_not_started' })
      const message = (decision as { message?: string }).message ?? ''
      expect(message).toContain(`"${UI_ACTION_LABELS.regionEditSend[locale]}"`)
      expect(message).not.toMatch(/press generate/i)
    } finally {
      setDesktopLocale(prev)
    }
  })

  it('问着的时候他打了字：收回这一问，结果里不抄他的话；收回前已经发出的照实说', async () => {
    const it = room()
    it.settle({ kind: 'redirected', text: '算了，改成蓝的' })
    const decision = await it.decision
    expect(it.port.withdraw).toHaveBeenCalledTimes(1)
    expect(it.said).toHaveBeenCalledWith('算了，改成蓝的')
    expect(decision).toMatchObject({ ok: true, result: { areaEdit: { sent: false }, userDecision: { outcome: 'redirected' } } })
    expect(receiptOf(decision)?.userSees).toContain('Nothing was sent')
    expect(JSON.stringify(decision)).not.toContain('算了')
  })

  it('一次只能是一种：草稿/镜头卡和「只改一块」都给、都不给都退回', () => {
    expect(() => requireOneGenerateTarget({ operationId: 'op' })).not.toThrow()
    expect(() => requireOneGenerateTarget({ shotIds: ['node-1'] })).not.toThrow()
    expect(() => requireOneGenerateTarget({ operationId: 'op', shotIds: ['shot-1'] })).not.toThrow()
    expect(() => requireOneGenerateTarget({ shotIds: ['card'], change: '杯子换成红的' })).not.toThrow()
    expect(() => requireOneGenerateTarget({ operationId: 'op', change: '杯子换成红的' })).toThrow()
    expect(() => requireOneGenerateTarget({ operationId: 'op', shotIds: ['card'], change: '杯子换成红的' })).toThrow()
    expect(() => requireOneGenerateTarget({ shotIds: [] })).toThrow()
    expect(() => requireOneGenerateTarget({})).toThrow()
    // 改一块一次只改一张：没说哪张、说了两张，都不替他挑。
    expect(() => requireOneGenerateTarget({ change: '杯子换成红的' })).toThrow()
    expect(() => requireOneGenerateTarget({ shotIds: ['card', 'card-2'], change: '杯子换成红的' })).toThrow()
  })

  it('「再出一版」要说清哪几镜，也不和「只改一块」一起写', () => {
    expect(() => requireOneGenerateTarget({ operationId: 'op', shotIds: ['shot-1'], anotherTake: true })).not.toThrow()
    expect(() => requireOneGenerateTarget({ operationId: 'op', anotherTake: true })).toThrow()
    expect(() => requireOneGenerateTarget({ shotIds: ['card'], change: '杯子换成红的', anotherTake: true })).toThrow()
  })
})
