// 聊天里那一行只说这一步的结果：没停住、没改到、没开始的，不许落成「完成」。
// 从真工具跑到真的那一行：工具的回执 → 投影 → 视图模型 → 渲染出来的字。
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { getI18n } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { createExtendedLaneTools } from '../../../../electron/agentLane/laneExtendedTools'
import { laneToolNextActionOf } from '../../../../electron/shared/agentLane/laneToolNextAction'
import type { LaneProjection } from '../../../../electron/shared/agentLane/laneContracts'
import { generationStopOf } from '../../../../electron/shared/storyboardRunFacts'
import { laneViewTestLabels } from '../../../../tests/fixtures/laneViewTestLabels'
import { readableToolSummary } from '../resident/residentToolDisplay'
import { V4ToolReceipt } from '../v4/AgentPanelV4Receipt'
import type { ToolReceipt } from '../v4/agentPanelV4Types'
import { laneViewModel } from './laneViewModel'

const t = getI18n().t
const done = t('agentPanelV4.toolStatus.outputAvailable')

function rowOf(name: string, args: unknown, details: unknown): { receipt: ToolReceipt; text: string } {
  const nextAction = laneToolNextActionOf(details)
  const projection = {
    lane: 'main', running: false, queues: [], usage: { cost: { state: 'unknown', reason: 'no-settled-turn' }, context: { tokens: { state: 'unknown', reason: 'no-settled-turn' }, tidyAt: 80, tidyCost: 'nothing' } }, thinking: { level: 'medium' },
    parts: [{ kind: 'tool', sequence: 0, entrySeq: 0, contentIndex: 0,
      toolCall: { toolCallId: 'c1', title: name, name, kind: 'other', status: 'completed', rawInput: args, _meta: { nomi: nextAction ? { nextAction } : {} } } }],
  } as unknown as LaneProjection
  const item = laneViewModel(projection, { ...laneViewTestLabels, toolSummary: (tool, input) => readableToolSummary(t, tool, input) }).items[0]
  if (item?.kind !== 'tool') throw new Error('没有画出那一行')
  const markup = renderToStaticMarkup(React.createElement(V4ToolReceipt, { receipt: item.receipt, statusLabel: done }))
  return { receipt: item.receipt, text: markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }
}

async function ran(name: string, args: Record<string, unknown>, result: unknown): Promise<string> {
  const tool = createExtendedLaneTools({ execute: async () => ({ ok: true, result }) }).find((entry) => entry.name === name)!
  const outcome = await tool.execute(args, { toolCallId: 'c1', signal: new AbortController().signal })
  if (!outcome.ok) throw new Error(outcome.failure.message)
  return rowOf(name, args, { nextAction: outcome.nextAction }).text
}

const stopping = (stop: Parameters<typeof generationStopOf>[0], state: string) =>
  ran('cancel_job', { domain: 'generation', jobId: 'op-1' }, { operation: { state, stop: generationStopOf(stop) } })
const third = { shotId: 's3', number: 3 }
const fourth = { shotId: 's4', number: 4 }

describe('聊天里那一行只写这一步的结果', () => {
  it('停一镜，供应商已经收了停不住，不说完成', async () => {
    const row = await stopping({ sent: [third], notSent: [] }, 'committed')
    expect(row).toContain(t('agentPanelV4.toolOutcome.not_stopped'))
    expect(row).not.toContain(done)
  })
  it('停的时候本来就没有在跑的，不说完成', async () => {
    const row = await stopping({ sent: [], notSent: [] }, 'open')
    expect(row).toContain(t('agentPanelV4.toolOutcome.nothing_running'))
    expect(row).not.toContain(done)
  })
  it('要改的和原来一样，不说完成', async () => {
    const row = await ran('update_shots', { items: [{ operationId: 'op-1', shotId: 'shot-1', prompt: 'x' }] }, { revised: [], unchanged: ['op-1/shot-1'] })
    expect(row).toContain(t('agentPanelV4.toolOutcome.unchanged'))
    expect(row).not.toContain(done)
  })
  it('生成的范围里没有要出的，不说完成', async () => {
    const row = await ran('generate', { operationId: 'op-1' }, { status: 'nothing_to_generate', shots: [], operationId: 'op-1' })
    expect(row).toContain(t('agentPanelV4.toolOutcome.not_started'))
    expect(row).not.toContain(done)
  })
  it('停了一部分、整份停掉，各说各的', async () => {
    expect(await stopping({ sent: [third], notSent: [fourth] }, 'committed')).toContain(t('agentPanelV4.toolOutcome.partly_stopped'))
    expect(await stopping({ sent: [], notSent: [fourth] }, 'cancelled')).toContain(done)
  })
  it('没给结果的动作显示不出完成；读到东西就是读完了', () => {
    const silent = rowOf('a_brand_new_action', {}, { nextAction: { kind: 'none', userSees: 'ok' } })
    expect(silent.receipt.status).toBe('output-available')
    expect(silent.text).not.toContain(done)
    expect(rowOf('look_at_canvas', {}, {}).text).toContain(done)
  })
})
