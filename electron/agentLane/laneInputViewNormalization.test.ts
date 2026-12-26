import fs from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import type { LaneInputMessage } from '../shared/agentLane/laneDesktopContracts'
import { isLaneInputMessage, laneInputMessage } from '../shared/agentLane/laneInputMessage'
import {
  laneCompactionSettings,
  maybeCompactLaneSession,
} from './laneContextBudget.mts'
import { createLaneStreamFn } from './laneProviderGuard.mts'
import type { OpenLaneOptions } from './laneRuntimePort'
import { openLaneSession } from './laneSession.mjs'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const LARGE_TEXT = 'x'.repeat(120_004)
// 76_384 − 16_384 = 60_000：整理线正好落在下面几条算式用的 6 万上。
const CONTEXT_WINDOW = 76_384

const makeInputMessage = (content: string, asset: number): LaneInputMessage =>
  laneInputMessage(content, {
    approvalPolicy: { mode: 'request' },
    attachments: [{ assetId: `asset-${asset}`, version: 1 }],
  })

function makeFixture(projectDir: string) {
  const faux = fauxProvider({
    provider: 'fixture',
    models: [{ id: 'm1', contextWindow: CONTEXT_WINDOW, maxTokens: 4_096 }],
  })
  const models = createModels()
  models.setProvider(faux.provider)
  const model = faux.getModel('m1')!
  const providerContent = vi.fn<NonNullable<OpenLaneOptions['input']>['providerContent']>(
    async (msg) => `[projected] ${msg.content}`,
  )
  const options: OpenLaneOptions = {
    projectDir,
    tools: [],
    systemPrompt: 'sys',
    fetch: globalThis.fetch,
    model: {
      kind: 'openai-compatible',
      providerId: 'fixture',
      modelId: 'm1',
      baseURL: 'https://fixture.invalid',
      authType: 'none',
    },
    input: {
      capture: () => ({ approvalPolicy: { mode: 'request' } }),
      activate: vi.fn(),
      prepare: async (ctx) => ctx,
      providerContent,
      rewritePayload: (payload) => payload,
    },
  }
  const streamFn = createLaneStreamFn(models, options, { rewritePayload: false })
  const retry = { enabled: false, maxRetries: 0, baseDelayMs: 0 }
  return { faux, model, options, streamFn, retry, providerContent }
}

async function runRoleParitySession(role: 'user' | 'custom') {
  const projectDir = makeTempDir(`nomi-input-view-${role}-`)
  tempDirs.push(projectDir)
  const opened = await openLaneSession({ projectDir, laneName: 'main' })
  const fixture = makeFixture(projectDir)
  try {
    const firstId = await opened.session.appendMessage(
      role === 'user' ? { role: 'user', content: LARGE_TEXT, timestamp: 1 } : makeInputMessage(LARGE_TEXT, 1),
    )
    const secondId = await opened.session.appendMessage(
      role === 'user' ? { role: 'user', content: LARGE_TEXT, timestamp: 2 } : makeInputMessage(LARGE_TEXT, 2),
    )
    fixture.faux.setResponses([fauxAssistantMessage('summary ok')])
    const compacted = await maybeCompactLaneSession({
      session: opened.session,
      model: fixture.model,
      streamFn: fixture.streamFn,
      settings: laneCompactionSettings(CONTEXT_WINDOW),
      options: fixture.options,
      retry: fixture.retry,
      force: false,
    })
    const compaction = opened.session.branchEntries().find((entry) => entry.type === 'compaction')
    const rawFirst = opened.session.getEntry(firstId)
    const rawSecond = opened.session.getEntry(secondId)
    return {
      compacted,
      tokensBefore: compaction?.type === 'compaction' ? compaction.tokensBefore : undefined,
      keptIsSecond: compaction?.type === 'compaction' ? compaction.firstKeptEntryId === secondId : false,
      rawFirstRole: rawFirst?.type === 'message' ? rawFirst.message.role : undefined,
      rawSecondRole: rawSecond?.type === 'message' ? rawSecond.message.role : undefined,
      rawSecondDetails: rawSecond?.type === 'message' && isLaneInputMessage(rawSecond.message)
        ? rawSecond.message.details
        : undefined,
      providerContentCalls: fixture.providerContent.mock.calls.length,
    }
  } finally {
    await opened.release()
  }
}

describe('创作者的话在 pi 1.10.0 的估算、切点和整理里等同 user 消息', () => {
  it('matches role=user token estimation, trigger decision, and firstKeptEntryId, and keeps its attachments', async () => {
    const asUser = await runRoleParitySession('user')
    const asLaneInput = await runRoleParitySession('custom')

    expect(asUser).toMatchObject({
      compacted: true,
      tokensBefore: 60_002,
      keptIsSecond: true,
      rawFirstRole: 'user',
      rawSecondRole: 'user',
    })
    expect(asLaneInput).toMatchObject({
      compacted: true,
      tokensBefore: asUser.tokensBefore,
      keptIsSecond: true,
      rawFirstRole: 'custom',
      rawSecondRole: 'custom',
      providerContentCalls: 1,
    })
    expect(asLaneInput.rawSecondDetails?.attachments).toEqual([{ assetId: 'asset-2', version: 1 }])
  })

  it('applies persisted context_edit replacements to creator input before estimation and summarization, and hides it on null', async () => {
    const projectDir = makeTempDir('nomi-input-view-edit-')
    tempDirs.push(projectDir)
    const opened = await openLaneSession({ projectDir, laneName: 'main' })
    const fixture = makeFixture(projectDir)
    let reopened: Awaited<ReturnType<typeof openLaneSession>> | undefined
    try {
      const firstId = await opened.session.appendMessage(makeInputMessage(LARGE_TEXT, 1))
      const secondId = await opened.session.appendMessage(makeInputMessage(LARGE_TEXT, 2))
      await opened.session.appendContextEdit(firstId, { content: [{ type: 'text', text: 'A' }] })
      await opened.release()

      reopened = await openLaneSession({ projectDir, laneName: 'main' })
      const { session } = reopened
      const edited = session.manager.buildSessionProjection().entries.find((e) => e.sourceEntry.id === firstId)
      // 换正文不丢附件：`details` 跟着走，整理时还认得出它带了哪张。
      expect(edited?.messages[0]).toMatchObject({
        role: 'custom', content: [{ type: 'text', text: 'A' }], details: { attachments: [{ assetId: 'asset-1', version: 1 }] },
      })
      // 原条目不动。
      const rawFirst = session.getEntry(firstId)
      expect(rawFirst?.type === 'message' && isLaneInputMessage(rawFirst.message) && rawFirst.message.content).toBe(LARGE_TEXT)

      const settings = laneCompactionSettings(CONTEXT_WINDOW)
      // 1 (edited 'A') + 30_001 (second message) = 30_002 <= 60_000 threshold -> must NOT auto-compact.
      const autoCompacted = await maybeCompactLaneSession({
        session,
        model: fixture.model,
        streamFn: fixture.streamFn,
        settings,
        options: fixture.options,
        retry: fixture.retry,
        force: false,
      })
      expect(autoCompacted).toBe(false)

      // When forced, compaction estimates 30_002 tokens and summarizes the edited text 'A', not the 120k original.
      fixture.faux.setResponses([fauxAssistantMessage('summary of A')])
      const forcedCompacted = await maybeCompactLaneSession({
        session,
        model: fixture.model,
        streamFn: fixture.streamFn,
        settings,
        options: fixture.options,
        retry: fixture.retry,
        force: true,
      })
      expect(forcedCompacted).toBe(true)
      const compaction = session.branchEntries().find((entry) => entry.type === 'compaction')
      expect(compaction?.type === 'compaction' ? compaction.tokensBefore : undefined).toBe(30_002)
      expect(fixture.providerContent).toHaveBeenCalledTimes(1)
      expect(fixture.providerContent.mock.calls[0]?.[0].content).toBe('A')
      expect(fixture.providerContent.mock.calls[0]?.[2]).toEqual({ mode: 'compaction' })

      // Null omission hides the entry from projected context.
      await session.appendContextEdit(secondId, null)
      expect(session.manager.buildSessionProjection().messages.some((message) => message.role === 'custom')).toBe(false)
    } finally {
      await reopened?.release()
    }
  })

  it('recognizes creator input as a turn start when splitting a turn and projects it through providerContent', async () => {
    const projectDir = makeTempDir('nomi-input-view-split-')
    tempDirs.push(projectDir)
    const opened = await openLaneSession({ projectDir, laneName: 'main' })
    const fixture = makeFixture(projectDir)
    try {
      await opened.session.appendMessage(makeInputMessage('initial user task', 1))
      await opened.session.appendMessage(
        fauxAssistantMessage([fauxToolCall('read_script', {}, { id: 'c1' })], { stopReason: 'toolUse' }),
      )
      await opened.session.appendMessage({
        role: 'toolResult',
        toolCallId: 'c1',
        toolName: 'read_script',
        content: [{ type: 'text', text: 'a'.repeat(8_000) }],
        isError: false,
        timestamp: 2,
      } satisfies AgentMessage)
      await opened.session.appendMessage(
        fauxAssistantMessage([fauxToolCall('read_script', { scope: 'full' }, { id: 'c2' })], { stopReason: 'toolUse' }),
      )
      await opened.session.appendMessage({
        role: 'toolResult',
        toolCallId: 'c2',
        toolName: 'read_script',
        content: [{ type: 'text', text: 'b'.repeat(8_000) }],
        isError: false,
        timestamp: 3,
      } satisfies AgentMessage)

      fixture.faux.setResponses([
        fauxAssistantMessage('split turn prefix summary'),
      ])
      const compacted = await maybeCompactLaneSession({
        session: opened.session,
        model: fixture.model,
        streamFn: fixture.streamFn,
        settings: { enabled: true, reserveTokens: 1_000, keepRecentTokens: 100 },
        options: fixture.options,
        retry: fixture.retry,
        force: true,
      })
      expect(compacted).toBe(true)
      const compaction = opened.session.branchEntries().find((entry) => entry.type === 'compaction')
      expect(compaction?.type === 'compaction' ? compaction.summary : '').toContain('Turn Context (split turn)')
      expect(fixture.providerContent).toHaveBeenCalledTimes(1)
      expect(fixture.providerContent.mock.calls[0]?.[0].content).toBe('initial user task')
      expect(fixture.providerContent.mock.calls[0]?.[2]).toEqual({ mode: 'compaction' })
    } finally {
      await opened.release()
    }
  })

  it('counts trailing creator input after valid assistant usage and after usage invalidation by context_edit', async () => {
    const projectDir = makeTempDir('nomi-input-view-usage-')
    tempDirs.push(projectDir)
    const opened = await openLaneSession({ projectDir, laneName: 'main' })
    const fixture = makeFixture(projectDir)
    try {
      const firstId = await opened.session.appendMessage(makeInputMessage(LARGE_TEXT, 1))
      await opened.session.appendMessage({
        ...fauxAssistantMessage('ok'),
        usage: {
          input: 40_000,
          output: 1_000,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 41_000,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      })
      await opened.session.appendMessage(makeInputMessage(LARGE_TEXT, 2))
      // 41_000 (last assistant usage) + 30_001 (trailing creator input) = 71_001 > 60_000 threshold.
      fixture.faux.setResponses([fauxAssistantMessage('trailing summary')])
      const compacted = await maybeCompactLaneSession({
        session: opened.session,
        model: fixture.model,
        streamFn: fixture.streamFn,
        settings: laneCompactionSettings(CONTEXT_WINDOW),
        options: fixture.options,
        retry: fixture.retry,
        force: false,
      })
      expect(compacted).toBe(true)
      const compaction = opened.session.branchEntries().find((entry) => entry.type === 'compaction')
      expect(compaction?.type === 'compaction' ? compaction.tokensBefore : undefined).toBe(71_001)
      expect(opened.session.getEntry(firstId)?.type).toBe('message')
    } finally {
      await opened.release()
    }
  })

  it('re-estimates creator input tokens after a later context_edit invalidates the assistant usage anchor', async () => {
    const projectDir = makeTempDir('nomi-input-view-invalidated-')
    tempDirs.push(projectDir)
    const opened = await openLaneSession({ projectDir, laneName: 'main' })
    const fixture = makeFixture(projectDir)
    try {
      await opened.session.appendMessage(makeInputMessage(LARGE_TEXT, 1))
      await opened.session.appendMessage({
        ...fauxAssistantMessage([fauxToolCall('read_script', {}, { id: 'c1' })], { stopReason: 'toolUse' }),
        usage: {
          input: 100,
          output: 10,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 110,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      })
      const toolResultId = await opened.session.appendMessage({
        role: 'toolResult',
        toolCallId: 'c1',
        toolName: 'read_script',
        content: [{ type: 'text', text: 'old read' }],
        isError: false,
        timestamp: 2,
      } satisfies AgentMessage)
      await opened.session.appendMessage(makeInputMessage(LARGE_TEXT, 3))
      // Editing the toolResult invalidates the earlier assistant usage anchor (110),
      // so Pi re-estimates every projected message from scratch (30_001 + call + 1 + 30_001 > 60_000).
      await opened.session.appendContextEdit(toolResultId, { content: [{ type: 'text', text: 'note' }] })
      fixture.faux.setResponses([fauxAssistantMessage('re-estimated summary')])
      const compacted = await maybeCompactLaneSession({
        session: opened.session,
        model: fixture.model,
        streamFn: fixture.streamFn,
        settings: laneCompactionSettings(CONTEXT_WINDOW),
        options: fixture.options,
        retry: fixture.retry,
        force: false,
      })
      expect(compacted).toBe(true)
      const compaction = opened.session.branchEntries().find((entry) => entry.type === 'compaction')
      expect(compaction?.type === 'compaction' ? compaction.tokensBefore : 0).toBeGreaterThan(60_000)
    } finally {
      await opened.release()
    }
  })
})
