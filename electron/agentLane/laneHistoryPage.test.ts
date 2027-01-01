import fs from 'node:fs'
import { fauxAssistantMessage } from '@earendil-works/pi-ai'
import { describe, expect, it, onTestFinished } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { projectLaneSnapshot } from '../shared/agentLane/laneProjection'
import { laneInputMessage } from '../shared/agentLane/laneInputMessage'
import type { LaneMessageEntry, LaneSnapshot } from '../shared/agentLane/laneSnapshotTypes'
import type { LaneProjection } from '../shared/agentLane/laneContracts'
import { openLaneHistory } from './laneHistory.mts'
import { openLane } from './laneHost.mts'
import { openLaneHistoryPage } from './laneHistoryPage.mts'
import { openLaneSession, type LaneSession } from './laneSession.mts'

const facts = { pricing: 'unpriced' as const, supportedThinkingLevels: ['off'] as const }
const aliases = ['anchor-1', 'anchor-2', 'shot-1', 'shot-2', 'shot-3', 'shot-4']
const links = (ids: readonly string[]) => ids.map(id => `[card](nomi:canvas/${id})`).join(' ')
const actual = (prefix: string) => aliases.map((_, i) => `${prefix}-${i}`)
const legacyReply = links(aliases)
const model = { providerId: 'agent-runtime-loopback', modelId: 'agent-runtime-text' }
const assistant = (content: string) => ({ ...fauxAssistantMessage(content), provider: model.providerId, model: model.modelId })
const input = (content: string) => laneInputMessage(content, { approvalPolicy: { mode: 'request' } })
function receipt(prefix: string): LaneMessageEntry['message'] {
  return {
    role: 'toolResult', toolCallId: 'draft', toolName: 'add_shots', isError: false, content: [], timestamp: 1,
    details: { canvasLanding: { state: 'placed', shotCount: 6, nodes: aliases.map((shotId, i) => ({ shotId, nodeId: actual(prefix)[i] })) } },
  }
}
async function fill(session: LaneSession, count: number) {
  for (let i = 0; i < count; i++) {
    await session.appendMessage(i % 2 === 0 ? input(`later question ${i}`) : assistant(`later answer ${i}`))
  }
}
function text(projection: LaneProjection, id: string) {
  const part = projection.parts.find(item => item.kind === 'assistant-text' && item.entryId === id)
  expect(part?.kind).toBe('assistant-text')
  return part?.kind === 'assistant-text' ? part.text : undefined
}
function snapshot(session: LaneSession): LaneSnapshot {
  return {
    lane: 'main', tipId: session.getTipId(), operation: null, queues: [], faulted: false,
    configuration: { model: { provider: '', modelId: '' }, thinkingLevel: 'off', activeToolNames: [] },
    stats: session.getStats(), transcript: session.activeTranscript(),
  }
}

describe('paged lane history retains only the visible first turn’s earlier card addresses', () => {
  it.each([80, 81])('reopens the real session with %i entries after input; loading older history does not change addresses', async count => {
    const projectDir = makeTempDir('nomi-card-history-')
    onTestFinished(() => fs.rmSync(projectDir, { recursive: true, force: true }))
    const opened = await openLaneSession({ projectDir, laneName: 'main' })
    const session = opened.session
    await session.appendModelChange(model.providerId, model.modelId)
    await session.appendMessage(input('earlier turn'))
    await session.appendMessage(receipt('old'))
    await session.appendMessage(input('draft four shots'))
    const receiptId = await session.appendMessage(receipt('actual'))
    const replyId = await session.appendMessage(assistant(legacyReply))
    await fill(session, count - 2)
    const file = session.metadata.path
    await opened.release()
    const bytes = fs.readFileSync(file)
    const history = await openLaneHistory({ projectDir, laneName: 'main' })
    try {
      const initial = history.projection()
      expect(initial.history?.before).toBe(count === 80 ? receiptId : replyId)
      expect(initial.history?.hasMore).toBe(true)
      expect(text(initial, replyId)).toBe(links(actual('actual')))
      expect(initial.parts.some(part => part.kind === 'user' && part.text === 'draft four shots')).toBe(false)
      await history.execute({ kind: 'history-older', before: initial.history!.before! })
      expect(text(history.projection(), replyId)).toBe(links(actual('actual')))
      expect(history.projection().history?.hasMore).toBe(false)
    } finally {
      await history.close()
    }
    expect(fs.readFileSync(file)).toEqual(bytes)

    // The live host has a separate projection entry point, even before sending another message.
    const live = await openLane({ projectDir, laneName: 'main', systemPrompt: 'You are Nomi.', tools: [],
      fetch: async () => { throw Error('This history test must not make any requests') },
      model: { ...model, kind: 'openai-compatible', baseURL: 'http://127.0.0.1:9', authType: 'none', contextWindow: 128_000 } })
    try {
      expect(live.projection().history?.before).toBe(count === 80 ? receiptId : replyId)
      expect(text(live.projection(), replyId)).toBe(links(actual('actual')))
      await live.execute({ kind: 'history-older', before: live.projection().history!.before! })
      expect(text(live.projection(), replyId)).toBe(links(actual('actual')))
    } finally {
      await live.close()
    }
  })

  it('resets the real branch cache without borrowing a sibling or older turn’s receipt', async () => {
    const projectDir = makeTempDir('nomi-card-history-')
    onTestFinished(() => fs.rmSync(projectDir, { recursive: true, force: true }))
    const opened = await openLaneSession({ projectDir, laneName: 'main' })
    onTestFinished(() => opened.release())
    const session = opened.session
    await session.appendMessage(input('earlier turn'))
    await session.appendMessage(receipt('old'))
    const root = await session.appendMessage(input('draft four shots'))
    await session.appendMessage(receipt('branch-a'))
    const replyA = await session.appendMessage(assistant(legacyReply))
    await fill(session, 79)
    const tipA = session.getTipId()
    const page = await openLaneHistoryPage(session, tipA)
    const view = () => projectLaneSnapshot(snapshot(session), facts, undefined, page.projection())
    expect(page.projection().entries).toHaveLength(80)
    expect(page.projection().entries[0].id).toBe(replyA)
    expect(text(view(), replyA)).toBe(links(actual('branch-a')))

    await session.branchTo(root)
    const replyB = await session.appendMessage(assistant(legacyReply))
    await fill(session, 79)
    await page.reset(session.getTipId())
    expect(page.projection().entries).toHaveLength(80)
    expect(page.projection().entries[0].id).toBe(replyB)
    expect(text(view(), replyB)).toBe(legacyReply)
    await page.older(page.state().before!)
    expect(text(view(), replyB)).toBe(legacyReply)

    await page.reset(tipA)
    expect(page.projection().entries).toHaveLength(80)
    expect(text(view(), replyA)).toBe(links(actual('branch-a')))
    await page.reset(null)
    expect(page.projection().entries).toEqual([])
    expect(page.state()).toEqual({ hasMore: false })
  })
})
