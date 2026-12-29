// NF-0928-0003：同资源的新快照只取代可见的旧快照，交互回答始终保留。什么时候清归 `laneTidying.test.ts`。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ModelFacingToolSpec } from '../shared/agentCapabilities/modelFacingTools'
import { laneInputMessage } from '../shared/agentLane/laneInputMessage'
import { noPicture } from '../shared/agentCapabilities/filmSheet'
import { LANE_DEFERRED_TOOL_CATALOG, LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'
import { clearReads, dropOldestPictures, staleReads, supersededReadNote } from './laneContextBudget.mjs'
import { openLaneSession, type LaneSession } from './laneSession.mjs'

const call = (id: string, name: string, args: unknown) => ({
  role: 'assistant',
  content: [{ type: 'toolCall', id, name, arguments: args }],
  api: 'openai-completions',
  provider: 'f',
  model: 'f',
  stopReason: 'toolUse',
  timestamp: 0,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
}) as unknown as AgentMessage

const result = (id: string, name: string, text: string, isError = false) =>
  ({ role: 'toolResult', toolCallId: id, toolName: name, content: [{ type: 'text', text }], isError, timestamp: 0 }) as AgentMessage

const texts = (messages: readonly AgentMessage[]) => messages.flatMap((message) => message.role === 'toolResult'
  ? [(message.content[0] as { text: string }).text]
  : [])

async function withSession<T>(run: (session: LaneSession) => Promise<T>) {
  const projectDir = await mkdtemp(join(tmpdir(), 'nomi-superseded-'))
  const handle = await openLaneSession({ projectDir })
  try {
    return await run(handle.session)
  } finally {
    await handle.release()
    await rm(projectDir, { recursive: true, force: true })
  }
}

const editedTargets = (session: LaneSession) => session.branchEntries().flatMap(entry =>
  entry.type === 'context_edit' ? [entry.targetId] : [])

async function appendRead(session: LaneSession, id: string) {
  await session.appendMessage(call(id, 'read_script', {}))
  return session.appendMessage(result(id, 'read_script', id))
}

const clearStale = async (session: LaneSession, specs: readonly ModelFacingToolSpec[] = LANE_MODEL_TOOL_CATALOG) => {
  const stale = staleReads(session, specs)
  await clearReads(session, stale)
  return stale.map(({ id }) => id)
}

async function projectAfterClearing(messages: readonly AgentMessage[], specs: readonly ModelFacingToolSpec[]) {
  return withSession(async session => {
    for (const message of messages) await session.appendMessage(message)
    await clearStale(session, specs)
    return {
      projected: session.buildSessionContext().messages,
      projection: session.manager.buildSessionProjection().messages,
      targets: editedTargets(session),
      rawBranch: session.branchEntries().flatMap((entry) => entry.type === 'message' ? [entry.message] : []),
    }
  })
}

describe('clearing reads that were read again later', () => {
  it.each([20, 100, 201])('clears each stale snapshot exactly once over %i successful reads', async count => {
    await withSession(async session => {
      const ids: string[] = []
      for (let i = 0; i < count; i++) ids.push(await appendRead(session, String(i)))
      expect(await clearStale(session)).toEqual(ids.slice(0, -1))
      expect(await clearStale(session)).toEqual([])
      expect(editedTargets(session)).toEqual(ids.slice(0, -1))
      expect(texts(session.buildSessionContext().messages).at(-1)).toBe(String(count - 1))
    })
  })

  it('keeps every answer to identical questions in both session projections', async () => {
    const args = { questions: [{ question: '选哪个镜头？' }] }
    const answers = ['第二镜', '改用第一镜', '还是第二镜']
    const messages = answers.flatMap((answer, i) => [
      call(String(i), 'ask_user', args), result(String(i), 'ask_user', answer),
    ])
    const { targets, projection, projected } = await projectAfterClearing(messages, LANE_MODEL_TOOL_CATALOG)
    expect(targets).toEqual([])
    expect(texts(projection)).toEqual(answers)
    expect(texts(projected)).toEqual(answers)
  })

  it('respects historical edits and omissions only on their own branch', async () => {
    await withSession(async session => {
      const root = await appendRead(session, 'root')
      await session.appendContextEdit(root, { content: [{ type: 'text', text: 'legacy note' }] })
      const hidden = await appendRead(session, 'hidden')
      await session.appendContextEdit(hidden, null)
      const tip = await appendRead(session, 'main')
      expect(await clearStale(session)).toEqual([])
      expect(editedTargets(session)).toEqual([root, hidden])
      expect(texts(session.buildSessionContext().messages)).toEqual(['legacy note', 'main'])

      await session.branchTo(root)
      await appendRead(session, 'fork')
      expect(await clearStale(session)).toEqual([root])
      expect(editedTargets(session)).toEqual([root])
      await session.branchTo(tip)
      expect(texts(session.buildSessionContext().messages)).toEqual(['legacy note', 'main'])
    })
  })

  it('leaves snapshots outside the retained context untouched', async () => {
    await withSession(async session => {
      await appendRead(session, 'summarized')
      const kept = await session.appendMessage({ role: 'user', content: '继续', timestamp: 1 })
      await session.appendCompaction('summary', kept, 100)
      await appendRead(session, 'current')
      expect(await clearStale(session)).toEqual([])
      expect(editedTargets(session)).toEqual([])
      expect(texts(session.buildSessionContext().messages)).toEqual(['current'])
    })
  })

  it('a later read of the same resource replaces the earlier copy in SessionManager projection while preserving raw transcript; {} and {scope:"full"} are the same resource', async () => {
    const { projected, rawBranch } = await projectAfterClearing([
      call('a', 'read_script', {}),
      result('a', 'read_script', 'OLD'),
      call('b', 'read_script', { scope: 'full' }),
      result('b', 'read_script', 'NEW'),
    ], LANE_MODEL_TOOL_CATALOG)
    expect(texts(projected)).toEqual([supersededReadNote('read_script'), 'NEW'])
    expect(texts(rawBranch)).toEqual(['OLD', 'NEW'])
  })

  it('a different resource, a failed later read, a failed earlier read and a write are all kept as they are', async () => {
    const input = [
      call('a', 'read_script', {}), result('a', 'read_script', 'FULL'),
      call('b', 'read_script', { scope: 'selection' }), result('b', 'read_script', 'SELECTION'),
      call('c', 'read_script', {}), result('c', 'read_script', 'refused', true),
      call('d', 'write_script', { where: 'append', content: 'x' }), result('d', 'write_script', 'WRITTEN'),
      call('e', 'write_script', { where: 'append', content: 'y' }), result('e', 'write_script', 'WRITTEN AGAIN'),
    ]
    const { projected } = await projectAfterClearing(input, LANE_MODEL_TOOL_CATALOG)
    expect(texts(projected)).toEqual(['FULL', 'SELECTION', 'refused', 'WRITTEN', 'WRITTEN AGAIN'])
  })

  it('only non-interactive reads in the catalog replace older results', async () => {
    for (const spec of LANE_MODEL_TOOL_CATALOG) {
      const { projected } = await projectAfterClearing([
        call('a', spec.name, {}),
        result('a', spec.name, 'OLD'),
        call('b', spec.name, {}),
        result('b', spec.name, 'NEW'),
      ], [spec])
      const snapshot = spec.effect === 'read' && spec.nextAction === 'none'
      expect(texts(projected)[0], spec.name).toBe(snapshot ? supersededReadNote(spec.name) : 'OLD')
    }
  })
})

describe('pictures the model has looked at', () => {
  const args = (n: number) => ({ startFrame: n * 90, endFrame: n * 90 + 90 })
  /** 一次看片：同样的参数就是同一段；`size` 为 0 = 这次没给图，只有逐段结论。 */
  const look = (id: string, n: number, size: number, revision = 'a', name = 'preview_timeline'): AgentMessage[] => [
    call(id, name, args(n)),
    { role: 'toolResult', toolName: name, toolCallId: id, timestamp: 0, isError: false,
      details: { operation: 'preview_timeline', projectId: 'p', revision, aspectRatio: '16:9', fps: 30,
        ...args(n), captionsChecked: 0, findings: [], findingsOmitted: 0,
        picture: size ? { given: true, width: 768, height: 432, cells: [{ frame: n * 90 }] } : noPicture('No image input.') },
      content: [{ type: 'text', text: `findings ${id}` },
        ...(size ? [{ type: 'image' as const, mimeType: 'image/jpeg', data: '/9j/' + 'A'.repeat(size - 4) }] : [])] } as AgentMessage,
  ]
  // 真会话里创作者那句话就是这个形状，不是 role: 'user'。
  const said: AgentMessage = laneInputMessage('按画面剪一版', { approvalPolicy: { mode: 'request' } })
  const looks = (count: number, size: number) => Array.from({ length: count }, (_, n) => look(String(n), n, size)).flat()
  const pictures = (messages: readonly AgentMessage[]) => messages.flatMap(message => message.role === 'toolResult'
    ? message.content.flatMap(part => part.type === 'image' ? [{ id: message.toolCallId, size: part.data.length }] : []) : [])
  const bytes = (messages: readonly AgentMessage[]) => pictures(messages).reduce((sum, picture) => sum + picture.size, 0)
  /** 逐条落进真会话，每落一条量一次下一次请求会带多少图。 */
  const replay = (messages: readonly AgentMessage[]) => withSession(async session => {
    let most = 0
    const editsAfterEach: number[] = []
    for (const message of messages) {
      await session.appendMessage(message)
      if (message.role !== 'toolResult') continue
      await dropOldestPictures(session)
      most = Math.max(most, bytes(session.buildSessionContext().messages))
      editsAfterEach.push(editedTargets(session).length)
    }
    const projected = session.buildSessionContext().messages
    return { most, editsAfterEach, texts: texts(projected), kept: pictures(projected).map(picture => picture.id), projected }
  })
  const findings = (count: number) => Array.from({ length: count }, (_, n) => `findings ${n}`)

  it('42 stretches at 500 KB each never send more than 10 MB, and every finding is still there', async () => {
    const { most, texts: said42, kept, projected } = await replay([said, ...looks(42, 500_000)])
    expect(most).toBeLessThanOrEqual(10_000_000)
    expect(said42).toEqual(findings(42))
    expect(kept.at(-1)).toBe('41')
    expect(kept).toEqual(findings(42).slice(-kept.length).map(text => text.split(' ')[1]))
    expect(kept.length).toBeGreaterThanOrEqual(12)
    const dropped = projected.find(message => message.role === 'toolResult')
    expect(dropped?.role === 'toolResult' && JSON.stringify(dropped.content)).toMatch(/already looked/)
  })

  it('42 stretches at 180 KB each all stay in view', async () => {
    const { kept, editsAfterEach } = await replay([said, ...looks(42, 180_000)])
    expect(kept).toHaveLength(42)
    expect(editsAfterEach.at(-1)).toBe(0)
  })

  it('drops enough in one go, so the next looks do not drop again', async () => {
    const { editsAfterEach } = await replay([said, ...looks(24, 500_000)])
    const moved = editsAfterEach.flatMap((count, i) => count !== (editsAfterEach[i - 1] ?? 0) ? [i] : [])
    expect(moved).toEqual([20])
  })

  it('looking at film is not a read: two looks at the same stretch are never stale', async () => {
    await withSession(async session => {
      for (const message of [said, ...look('before', 0, 8, 'a'), ...look('after', 0, 8, 'b')]) await session.appendMessage(message)
      // 真宿主交进来的就是两份目录合起来；`preview_timeline` 在延迟披露的那一份里。
      expect(staleReads(session, [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG])).toEqual([])
    })
  })

  it('the same stretch looked at before and after an edit keeps both findings', async () => {
    const { texts: both, kept } = await replay([said, ...look('before', 0, 8, 'a'), ...look('after', 0, 8, 'b')])
    expect(both).toEqual(['findings before', 'findings after'])
    expect(kept).toEqual(['before', 'after'])
  })

  it('a later look without a picture does not take away the earlier one', async () => {
    const { texts: both, kept } = await replay([said, ...look('seen', 0, 8, 'a'), ...look('blind', 0, 0, 'b')])
    expect(both).toEqual(['findings seen', 'findings blind'])
    expect(kept).toEqual(['seen'])
  })

  it('a model that only reads text keeps both of its looks at the same stretch', async () => {
    const { texts: both } = await replay([said, ...look('first', 0, 0, 'a'), ...look('second', 0, 0, 'b')])
    expect(both).toEqual(['findings first', 'findings second'])
  })

  it('ten looks at the same stretch keep all ten findings', async () => {
    const { texts: ten, editsAfterEach } = await replay([said, ...Array.from({ length: 10 }, (_, n) => look(String(n), 0, 180_000, `r${n}`)).flat()])
    expect(ten).toEqual(findings(10))
    expect(editsAfterEach.at(-1)).toBe(0)
  })

  it('counts pictures from any tool, and also when the newest result is a failure', async () => {
    const other = Array.from({ length: 20 }, (_, n) => look(`other-${n}`, n, 500_000, 'a', 'read')).flat()
    const { most } = await replay([said, ...other, ...look('film', 99, 500_000)])
    expect(most).toBeLessThanOrEqual(10_000_000)
    await withSession(async session => {
      for (const message of [said, ...looks(21, 500_000)]) await session.appendMessage(message)
      await session.appendMessage(call('x', 'read_script', {}))
      await session.appendMessage(result('x', 'read_script', 'refused', true))
      expect(await dropOldestPictures(session)).toBe(true)
      expect(bytes(session.buildSessionContext().messages)).toBeLessThanOrEqual(10_000_000)
    })
  })
})
