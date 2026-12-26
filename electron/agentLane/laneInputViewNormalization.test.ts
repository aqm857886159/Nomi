import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { buildSessionProjection } from '@earendil-works/pi-coding-agent'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import type { LaneInputMessage } from '../shared/agentLane/laneDesktopContracts'
import {
  laneCompactionSettings,
  maybeCompactLaneSession,
  normalizeLaneBranchForPi,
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

const makeInputMessage = (content: string, timestamp: number): LaneInputMessage => ({
  role: 'nomi.input',
  content,
  timestamp,
  context: {
    approvalPolicy: { mode: 'request' },
    attachments: [{ assetId: `asset-${timestamp}`, version: 1 }],
  },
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

async function runRoleParitySession(role: 'user' | 'nomi.input') {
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
      rawSecondContext: rawSecond?.type === 'message' && rawSecond.message.role === 'nomi.input'
        ? rawSecond.message.context
        : undefined,
      providerContentCalls: fixture.providerContent.mock.calls.length,
    }
  } finally {
    await opened.release()
  }
}

describe('nomi.input context view normalization for Pi 1.10.0 compaction', () => {
  it('matches role=user token estimation, trigger decision, and firstKeptEntryId without mutating persisted JSONL', async () => {
    const asUser = await runRoleParitySession('user')
    const asLaneInput = await runRoleParitySession('nomi.input')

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
      rawFirstRole: 'nomi.input',
      rawSecondRole: 'nomi.input',
      providerContentCalls: 1,
    })
    expect(asLaneInput.rawSecondContext?.attachments).toEqual([{ assetId: 'asset-2', version: 1 }])
  })

  it('applies persisted context_edit text replacements and null omissions to nomi.input before estimation and summarization', async () => {
    const projectDir = makeTempDir('nomi-input-view-edit-')
    tempDirs.push(projectDir)
    const opened = await openLaneSession({ projectDir, laneName: 'main' })
    const sessionPath = opened.session.metadata.path
    const fixture = makeFixture(projectDir)
    let reopened: Awaited<ReturnType<typeof openLaneSession>> | undefined
    try {
      const firstId = await opened.session.appendMessage(makeInputMessage(LARGE_TEXT, 1))
      const secondId = await opened.session.appendMessage(makeInputMessage(LARGE_TEXT, 2))
      // SessionManager.appendContextEdit rejects nomi.input at write time, so append a persisted
      // context_edit entry directly to verify projection/compaction parity on existing JSONL.
      const editEntry = {
        type: 'context_edit',
        id: 'edit-first',
        parentId: secondId,
        timestamp: new Date().toISOString(),
        targetId: firstId,
        replacement: { content: [{ type: 'text', text: 'A' }] },
      }
      await opened.release()
      fs.appendFileSync(sessionPath, `${JSON.stringify(editEntry)}\n`, 'utf8')

      reopened = await openLaneSession({ projectDir, laneName: 'main' })
      const rawBranch = reopened.session.manager.getBranch()
      const normalized = normalizeLaneBranchForPi(rawBranch)
      const projected = buildSessionProjection(normalized.entries, normalized.leafId)
      const firstProjected = projected.entries.find((e) => e.sourceEntry.id === firstId)
      expect(firstProjected?.messages[0]).toMatchObject({ role: 'user', content: [{ type: 'text', text: 'A' }] })
      expect(normalized.leafId).toBe(editEntry.id)
      // Raw branch remains untouched.
      const rawFirst = rawBranch.find((e) => e.id === firstId)
      expect(rawFirst?.type === 'message' && rawFirst.message.role).toBe('nomi.input')
      expect(
        rawFirst?.type === 'message' && rawFirst.message.role === 'nomi.input'
          ? rawFirst.message.content
          : undefined,
      ).toBe(LARGE_TEXT)

      // Null omission hides the entry from projected context.
      const withNullOmit = normalizeLaneBranchForPi([
        ...rawBranch,
        {
          type: 'context_edit',
          id: 'omit-first',
          parentId: editEntry.id,
          timestamp: new Date().toISOString(),
          targetId: firstId,
          replacement: null,
        },
        {
          type: 'context_edit',
          id: 'omit-second',
          parentId: 'omit-first',
          timestamp: new Date().toISOString(),
          targetId: secondId,
          replacement: null,
        },
      ])
      expect(buildSessionProjection(withNullOmit.entries, withNullOmit.leafId).messages).toHaveLength(0)

      const settings = laneCompactionSettings(CONTEXT_WINDOW)
      // 1 (edited 'A') + 30_001 (second message) = 30_002 <= 60_000 threshold -> must NOT auto-compact.
      const autoCompacted = await maybeCompactLaneSession({
        session: reopened.session,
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
        session: reopened.session,
        model: fixture.model,
        streamFn: fixture.streamFn,
        settings,
        options: fixture.options,
        retry: fixture.retry,
        force: true,
      })
      expect(forcedCompacted).toBe(true)
      const compaction = reopened.session.branchEntries().find((entry) => entry.type === 'compaction')
      expect(compaction?.type === 'compaction' ? compaction.tokensBefore : undefined).toBe(30_002)
      expect(fixture.providerContent).toHaveBeenCalledTimes(1)
      expect(fixture.providerContent.mock.calls[0]?.[0].content).toBe('A')
      expect(fixture.providerContent.mock.calls[0]?.[2]).toEqual({ mode: 'compaction' })
    } finally {
      await reopened?.release()
    }
  })

  it('recognizes nomi.input as a turn start when splitting a turn and projects it through providerContent', async () => {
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

  it('counts trailing nomi.input after valid assistant usage and after usage invalidation by context_edit', async () => {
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
      // 41_000 (last assistant usage) + 30_001 (trailing nomi.input) = 71_001 > 60_000 threshold.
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

  it('re-estimates nomi.input tokens after a later context_edit invalidates the assistant usage anchor', async () => {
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

  it('opens real v0.24.1 (v4 4-turn) and v0.25.1 (v3 multi-turn) session files with unchanged count/chars/order and allows follow-up replies', async () => {
    const repoRoot = process.cwd()
    const cases = [
      {
        label: 'v0.24.1-v4-multiturn',
        sourceFile: path.join(
          repoRoot,
          'tests/fixtures/old-user-data/projects/v0.24.1-multiturn-session/project/.nomi/agent-sessions/--nomi-lane-main--/2026-12-23T10-01-52-829Z_01a2a259-a1bd-71a2-8750-5b1d1cc7a705.jsonl',
        ),
        expectedMinMessages: 8,
        expectedSummary: [
          { role: 'nomi.input', chars: 48 },
          { role: 'assistant', chars: 117 },
          { role: 'nomi.input', chars: 40 },
          { role: 'assistant', chars: 137 },
          { role: 'nomi.input', chars: 30 },
          { role: 'assistant', chars: 92 },
          { role: 'nomi.input', chars: 36 },
          { role: 'assistant', chars: 72 },
        ],
        expectedCreatorSnippets: [
          '帮我设计一段3镜头的雨夜咖啡馆开场',
          '第 2 版不要，太花了；整体预算别超过 50 块',
          '镜 02 改成俯拍 4 秒',
          '后面分镜继续保持暖黄钨丝灯和 50 块预算上限',
        ],
      },
      {
        label: 'v0.25.1-v3',
        sourceFile: path.join(
          repoRoot,
          'tests/fixtures/old-user-data/projects/main-77d70f23d-agent-task-card/project/.nomi/agent-sessions/--nomi-lane-main--/2026-12-17T22-49-12-287Z_01a28631-f4ad-76c2-a799-85220d2181cb.jsonl',
        ),
        expectedMinMessages: 1,
      },
    ]

    const msgText = (message: AgentMessage) => {
      const content = 'content' in message ? message.content : ''
      return typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content.map((b) => (b.type === 'text' ? b.text : '')).join('')
          : ''
    }

    const msgSummary = (entries: readonly { type: string; message?: AgentMessage }[]) => entries
      .filter((e): e is { type: 'message'; message: AgentMessage } => e.type === 'message' && Boolean(e.message))
      .map((e) => ({ role: e.message.role, chars: msgText(e.message).length }))

    for (const item of cases) {
      const projectDir = makeTempDir(`nomi-session-compat-${item.label}-`)
      tempDirs.push(projectDir)
      const targetDir = path.join(projectDir, '.nomi', 'agent-sessions', '--nomi-lane-main--')
      fs.mkdirSync(targetDir, { recursive: true })
      fs.copyFileSync(item.sourceFile, path.join(targetDir, path.basename(item.sourceFile)))

      const opened = await openLaneSession({ projectDir, laneName: 'main' })
      try {
        const rawBranch = opened.session.manager.getBranch()
        const rawSummary = msgSummary(rawBranch)
        expect(rawSummary.length, item.label).toBeGreaterThanOrEqual(item.expectedMinMessages)
        if (item.expectedSummary) {
          expect(rawSummary, item.label).toEqual(item.expectedSummary)
        }
        if (item.expectedCreatorSnippets) {
          const creatorTexts = rawBranch
            .filter((e): e is Extract<typeof e, { type: 'message' }> => e.type === 'message' && e.message.role === 'nomi.input')
            .map((e) => msgText(e.message))
          expect(creatorTexts.length, item.label).toBe(item.expectedCreatorSnippets.length)
          item.expectedCreatorSnippets.forEach((snippet, idx) => {
            expect(creatorTexts[idx], `${item.label} turn ${idx + 1}`).toContain(snippet)
          })
        }

        // Normalized Pi view preserves exact message count, character counts, and order.
        const normalized = normalizeLaneBranchForPi(rawBranch)
        const normalizedSummary = msgSummary(normalized.entries)
        expect(normalizedSummary.length, item.label).toBe(rawSummary.length)
        expect(normalizedSummary.map((m) => m.chars), item.label).toEqual(rawSummary.map((m) => m.chars))
        expect(
          normalizedSummary.map((m) => m.role),
          item.label,
        ).toEqual(rawSummary.map((m) => (m.role === 'nomi.input' ? 'user' : m.role)))

        // Projected Pi context preserves exact creator wording in chronological order.
        const projected = buildSessionProjection(normalized.entries, normalized.leafId)
        if (item.expectedCreatorSnippets) {
          const projectedUserTexts = projected.messages
            .filter((m) => m.role === 'user')
            .map((m) => msgText(m))
          expect(projectedUserTexts.length, item.label).toBe(item.expectedCreatorSnippets.length)
          item.expectedCreatorSnippets.forEach((snippet, idx) => {
            expect(projectedUserTexts[idx], `${item.label} projected turn ${idx + 1}`).toContain(snippet)
          })
        }

        // Appending a follow-up turn and reply persists cleanly and survives reopen.
        const followUpId = await opened.session.appendMessage(makeInputMessage('继续下一镜', 99))
        const replyId = await opened.session.appendMessage(fauxAssistantMessage('好的，继续处理下一镜。'))
        expect(followUpId).toBeTruthy()
        expect(replyId).toBeTruthy()
        await opened.release()

        const reopened = await openLaneSession({ projectDir, laneName: 'main' })
        try {
          const reopenedSummary = msgSummary(reopened.session.manager.getBranch())
          expect(reopenedSummary.length, item.label).toBe(rawSummary.length + 2)
          expect(reopenedSummary.slice(0, rawSummary.length), item.label).toEqual(rawSummary)
          expect(reopenedSummary.at(-2), item.label).toEqual({ role: 'nomi.input', chars: '继续下一镜'.length })
          expect(reopenedSummary.at(-1)?.role, item.label).toBe('assistant')
        } finally {
          await reopened.release()
        }
      } finally {
        await opened.release().catch(() => undefined)
      }
    }
  })
})
