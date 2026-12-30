import { describe, expect, it } from 'vitest'
import type { LaneMetric, LaneMetricUnknownReason, LanePart, LaneProjection, LaneUsage } from '../../../../electron/shared/agentLane/laneContracts'
import { laneInterventionSource, laneViewModel, type LaneViewModelLabels } from './laneViewModel'
import { projectV4Intervention, type V4InterventionLabels } from '../v4/agentPanelV4Intervention'
import { formatV4Tokens } from '../v4/agentPanelV4UsageFormat'

const labels: LaneViewModelLabels = {
  toolLabel: (name) => `[${name}]`,
  toolSummary: () => undefined,
  toolFailure: () => undefined,
  toolFailureDetail: (failure) => failure.code,
  assistantFailure: (text) => text,
  assistantRecovered: 'recovered',
  thinkingLabel: '[thinking]',
  formatTokens: (value) => `${value}t`,
  formatCost: (usd) => `$${usd.toFixed(4)}`,
  attachmentUnavailable: '[attachment-unavailable]',
  answered: '[answered]',
  interrupted: '[interrupted]',
  rereadAfterHandEdit: '[reread-after-hand-edit]',
  skillLabel: (key) => `[skill:${key}]`,
}

/** 三态的常用取值。写成构件是因为下面几乎每条都要摆一次。 */
const UNKNOWN = (reason: LaneMetricUnknownReason): LaneMetric => ({ state: 'unknown', reason })
const KNOWN = (value: number): LaneMetric => ({ state: 'known', value })

/** 一份「什么都还没量到」的用量：三行全是 `unknown`，token 那几列是真实累计。 */
const usageOf = (overrides: Partial<LaneUsage> = {}): LaneUsage => ({
  inputTokens: 120, outputTokens: 40, cacheReadTokens: 900, cacheWriteTokens: 0, totalTokens: 160,
  cost: UNKNOWN('no-settled-turn'),
  context: { tokens: UNKNOWN('no-settled-turn'), tidyAt: 80, tidyCost: 'nothing' },
  reasoningTokens: UNKNOWN('no-settled-turn'),
  ...overrides,
})

const THINKING: LaneProjection['thinking'] = { supportedLevels: ['off'], level: 'off', canTurnOff: true }

let next = 0
const part = (input: Omit<LanePart, 'sequence' | 'entrySeq' | 'contentIndex'> & Partial<LanePart>): LanePart =>
  ({ sequence: next++, entrySeq: next, contentIndex: 0, ...input }) as LanePart

function projection(parts: LanePart[], overrides: Partial<LaneProjection> = {}): LaneProjection {
  return { lane: 'main', parts, running: false, usage: usageOf(), thinking: THINKING, queues: [], ...overrides }
}


describe('lane panel mechanics migrated from the retired V4 projection', () => {
  it('上一句只认当前输入，保留本地助手和不完整记录的区别，不把新开对话算成零', () => {
    const input = part({ kind: 'user', entryId: 'now', text: '镜头再慢一点' })
    const read = (change: Partial<LaneUsage>, parts = [input]) =>
      laneViewModel(projection(parts, { usage: usageOf(change) }), labels).usage
    const usage = {
      turnId: 'now', turnCost: { state: 'not-applicable', reason: 'local-assistant' } as const,
      cost: KNOWN(0.002), projectCost: UNKNOWN('incomplete-cost-history'),
    }
    expect(read(usage)).toMatchObject({ turnCost: 'local', cost: { amount: '$0.0020' }, projectCost: 'unknown' })
    expect(read({ ...usage, turnId: 'old', turnCost: KNOWN(0.001) }).turnCost).toBeUndefined()
    expect(read({ ...usage, turnCost: UNKNOWN('model-has-no-pricing') }).turnCost).toBe('unknown')
    const empty = read({ projectCost: KNOWN(0.003), turnCost: UNKNOWN('no-settled-turn') }, [])
    expect(empty.turnCost).toBeUndefined()
    expect(empty.cost).toBeUndefined()
    expect(empty.projectCost).toEqual({ amount: '$0.0030' })
  })

  it('整理沿用预估小额原值，免费、无报价和无旧消息分别显示', () => {
    const amount = (tidyCost: LaneUsage['context']['tidyCost']) =>
      laneViewModel(projection([], { usage: usageOf({ context: { tokens: KNOWN(40_000), tidyAt: 80, tidyCost } }) }), labels).usage.tidyCost
    expect(amount(KNOWN(0.00195))).toEqual({ amount: labels.formatCost(0.00195) })
    expect(amount({ state: 'not-applicable', reason: 'model-is-free' })).toBe('free')
    expect(amount(UNKNOWN('model-has-no-pricing'))).toBe('unknown')
    expect(amount('nothing')).toBe('nothing')
  })

  it('写用了多少走同一把缩写尺子', () => {
    const usedOf = (value: number) => laneViewModel(projection([], { usage: usageOf({ context: { tokens: KNOWN(value), tidyAt: 80, tidyCost: 'nothing' } }) }),
      { ...labels, formatTokens: formatV4Tokens }).usage.used
    expect(usedOf(33_700)).toBe('33.7K')
    expect(usedOf(1_200_000)).toBe('1.2M')
  })

  it.each(['nomi_document_read', 'unknown_tool'])('never advertises undo for unsupported %s even with a receipt id', (toolName) => {
    const model = laneViewModel(projection([
      part({ kind: 'tool', toolCall: { toolCallId: 'one', title: toolName, name: toolName, kind: 'other', status: 'completed', rawInput: {}, content: [{ type: 'content', content: { type: 'text', text: 'Done' } }] } }),
    ]), labels, 'one')
    expect(model.items[0]).toMatchObject({ kind: 'tool', receipt: { status: 'output-available' } })
    expect(JSON.stringify(model.items)).not.toContain('undoable')
  })

  it.each(['shots', 'nodes'])('projects %s from lane pending approval into semantic titles and visible parameters', (field) => {
    const args = { operation: 'create_canvas_nodes', [field]: [{ kind: 'video', prompt: '小禾走到河边旧街。她举起相机。',
      modelKey: 'MiniMax-H3', params: { resolution: '768P', duration: 8, aspect_ratio: '16:9' } }] }
    const source = laneInterventionSource({ toolName: 'nomi_canvas_write', args, effectClass: 'reversible_local', pendingCount: 1 } as Parameters<typeof laneInterventionSource>[0])
    const slot = projectV4Intervention(source, { planTitle: '计划' } as V4InterventionLabels, key => key)
    expect(slot?.plan?.[0]).toEqual({ label: '小禾走到河边旧街', detail: 'MiniMax-H3 · 768P · 8s · 16:9', checked: true })
  })
})
