import { clampThinkingLevel } from '@earendil-works/pi-ai'
import { describe, expect, it } from 'vitest'
import { createNomiModelDescriptor } from './laneModelProvider.mjs'
import { LANE_DEFAULT_THINKING_LEVEL, laneThinkingLevel, savedThinkingLevel } from './laneThinkingStart.mjs'
import type { LaneEntry } from '../shared/agentLane/laneSnapshotTypes'
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig'

const base = {
  kind: 'openai-responses', providerId: 'apimart', baseURL: 'http://127.0.0.1:9/v1', authType: 'api-key', apiKey: 'sk-test', reasoning: true,
} as const
const model = (modelId: string, thinkingLevelMap?: NomiModelConfig['thinkingLevelMap']) =>
  createNomiModelDescriptor({ ...base, modelId, ...(thinkingLevelMap ? { thinkingLevelMap } : {}) } as NomiModelConfig)

// 关不掉：GPT-6 Astra / 6.1 Sol 那张表（pi 内置目录）。
const cannotTurnOff = model('gpt-6.1-sol', { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' })
// 能关：pi 默认档位表（off / minimal / low / medium / high）。
const canTurnOff = model('gpt-6.1-terra')
// 没有「中」：pi 目录里 kimi-k3 那张表。
const noMedium = model('kimi-k3', { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' })

const sessionWith = (entries: Array<{ type: string; thinkingLevel?: string }>) => ({
  findBranchEntries: (query?: { type?: string; limit?: number }) =>
    (entries.filter((entry) => !query?.type || entry.type === query.type).reverse().slice(0, query?.limit) as unknown as LaneEntry[]),
})

describe('laneThinkingLevel：照 pi sdk.js 的取档（存过用存的，没存过用默认档，再夹档）', () => {
  it('没存过：所有模型都从默认档起步再夹档，不再有「关不掉就特判」的分支', () => {
    expect(LANE_DEFAULT_THINKING_LEVEL).toBe('medium')
    expect(laneThinkingLevel(cannotTurnOff, undefined)).toBe('medium')
    expect(laneThinkingLevel(canTurnOff, undefined)).toBe('medium')
    // pi 夹档先往上找：没有「中」的表从「高」起步（复盘第 3 节预测 1，按行起步档是另一件事）。
    expect(laneThinkingLevel(noMedium, undefined)).toBe('high')
  })

  it('存过：用存的再夹档；存过「关」的关不掉模型照 pi 夹到最近的「低」', () => {
    expect(laneThinkingLevel(canTurnOff, 'off')).toBe('off')
    expect(laneThinkingLevel(cannotTurnOff, 'off')).toBe('low')
    expect(laneThinkingLevel(cannotTurnOff, 'high')).toBe('high')
    expect(laneThinkingLevel(noMedium, 'low')).toBe('low')
  })

  it('旧案：把 pi 投影的 "off" 当成存过的档，关不掉的模型新对话会落到最低档「低」——这正是 #1791 起步档跑偏的那一下', () => {
    expect(clampThinkingLevel(cannotTurnOff, 'off')).toBe('low')
    expect(laneThinkingLevel(cannotTurnOff, savedThinkingLevel(sessionWith([])))).toBe('medium')
  })
})

describe('savedThinkingLevel：只认会话里的 thinking_level_change 条目', () => {
  it('没有条目 = 没存过（不是「关」）；有就取最近一条；认不出的档名当没存过', () => {
    expect(savedThinkingLevel(sessionWith([{ type: 'message' }]))).toBeUndefined()
    expect(savedThinkingLevel(sessionWith([
      { type: 'thinking_level_change', thinkingLevel: 'high' },
      { type: 'message' },
      { type: 'thinking_level_change', thinkingLevel: 'off' },
    ]))).toBe('off')
    expect(savedThinkingLevel(sessionWith([{ type: 'thinking_level_change', thinkingLevel: 'ultra' }]))).toBeUndefined()
  })
})
