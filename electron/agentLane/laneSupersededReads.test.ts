// NF-0928-0003：同资源的新快照只取代可见的旧快照，交互回答始终保留。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { ModelFacingToolSpec } from '../shared/agentCapabilities/modelFacingTools'
import { noPicture } from '../shared/agentCapabilities/filmSheet'
import { LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'
import { FILM_PICTURE_DROPPED_NOTE, FILM_PICTURES_HIGH_WATER, FILM_PICTURES_LOW_WATER, recordSupersededReadEdits, supersededReadNote } from './laneContextBudget.mjs'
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

async function projectAfterRecording(messages: readonly AgentMessage[], specs: readonly ModelFacingToolSpec[]) {
  return withSession(async session => {
    for (const message of messages) {
      const id = await session.appendMessage(message)
      if (message.role === 'toolResult') {
        await recordSupersededReadEdits(session, specs, id)
      }
    }
    return {
      projected: session.buildSessionContext().messages,
      projection: session.manager.buildSessionProjection().messages,
      targets: editedTargets(session),
      rawBranch: session.branchEntries().flatMap((entry) => entry.type === 'message' ? [entry.message] : []),
    }
  })
}

describe('recordSupersededReadEdits via SessionManager.appendContextEdit', () => {
  it.each([20, 100, 201])('edits each stale snapshot exactly once over %i successful reads', async count => {
    await withSession(async session => {
      const ids: string[] = []
      for (let i = 0; i < count; i++) {
        const id = await appendRead(session, String(i))
        await recordSupersededReadEdits(session, LANE_MODEL_TOOL_CATALOG, id)
        expect(editedTargets(session)).toEqual(ids)
        ids.push(id)
      }
      expect(texts(session.buildSessionContext().messages).at(-1)).toBe(String(count - 1))
    })
  })

  it('keeps every answer to identical questions in both session projections', async () => {
    const args = { questions: [{ question: '选哪个镜头？' }] }
    const answers = ['第二镜', '改用第一镜', '还是第二镜']
    const messages = answers.flatMap((answer, i) => [
      call(String(i), 'ask_user', args), result(String(i), 'ask_user', answer),
    ])
    const { targets, projection, projected } = await projectAfterRecording(messages, LANE_MODEL_TOOL_CATALOG)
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
      expect(await recordSupersededReadEdits(session, LANE_MODEL_TOOL_CATALOG, tip)).toBe(false)
      expect(editedTargets(session)).toEqual([root, hidden])
      expect(texts(session.buildSessionContext().messages)).toEqual(['legacy note', 'main'])

      session.branchTo(root)
      const fork = await appendRead(session, 'fork')
      expect(await recordSupersededReadEdits(session, LANE_MODEL_TOOL_CATALOG, fork)).toBe(true)
      expect(editedTargets(session)).toEqual([root])
      session.branchTo(tip)
      expect(texts(session.buildSessionContext().messages)).toEqual(['legacy note', 'main'])
    })
  })

  it('leaves snapshots outside the retained context untouched', async () => {
    await withSession(async session => {
      await appendRead(session, 'summarized')
      const kept = await session.appendMessage({ role: 'user', content: '继续', timestamp: 1 })
      await session.appendCompaction('summary', kept, 100)
      const id = await appendRead(session, 'current')
      await recordSupersededReadEdits(session, LANE_MODEL_TOOL_CATALOG, id)
      expect(editedTargets(session)).toEqual([])
      expect(texts(session.buildSessionContext().messages)).toEqual(['current'])
    })
  })

  it('a later read of the same resource replaces the earlier copy in SessionManager projection while preserving raw transcript; {} and {scope:"full"} are the same resource', async () => {
    const { projected, rawBranch } = await projectAfterRecording([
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
    const { projected } = await projectAfterRecording(input, LANE_MODEL_TOOL_CATALOG)
    expect(texts(projected)).toEqual(['FULL', 'SELECTION', 'refused', 'WRITTEN', 'WRITTEN AGAIN'])
  })

  it('only non-interactive reads in the catalog replace older results', async () => {
    for (const spec of LANE_MODEL_TOOL_CATALOG) {
      const { projected } = await projectAfterRecording([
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

describe('looks at the film stay in view', () => {
  const preview = (id: string, startFrame: number, size = 8, revision = 'a'): AgentMessage => ({
    role: 'toolResult', toolName: 'preview_timeline', toolCallId: id, timestamp: 0, isError: false,
    details: { operation: 'preview_timeline', projectId: 'p', revision, aspectRatio: '16:9', fps: 30,
      startFrame, endFrame: startFrame + 90, captionsChecked: 0, findings: [], findingsOmitted: 0,
      picture: size ? { given: true, width: 768, height: 432, cells: [{ frame: startFrame }] } : noPicture('No image input.') },
    content: [{ type: 'text', text: `findings ${id}` },
      ...(size ? [{ type: 'image' as const, mimeType: 'image/jpeg', data: '/9j/' + 'A'.repeat(size - 4) }] : [])],
  })
  const said = (text: string) => ({ role: 'user', content: text, timestamp: 0 }) as AgentMessage
  const answered = { ...call('done', 'x', {}), content: [{ type: 'text', text: 'ok' }], stopReason: 'stop' } as AgentMessage
  const visible = (messages: readonly AgentMessage[]) => messages.flatMap(msg =>
    msg.role === 'toolResult' && msg.content.some(part => part.type === 'image') ? [msg.toolCallId] : [])
  const ids = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => String(from + i))
  // 500_000 一张：24 张 12 MB，过了高水位。
  const BIG = 500_000
  const big = (from: number, to: number) => ids(from, to).map(id => preview(id, Number(id), BIG))

  it('keeps all five ranges of one scan', async () => {
    const { projected, targets } = await projectAfterRecording(
      [said('cut 30s'), ...ids(0, 5).map(id => preview(id, Number(id)))], [])
    expect(visible(projected)).toEqual(ids(0, 5))
    expect(targets).toEqual([])
  })

  it('keeps only the newest picture of the same range and revision, and the older words', async () => {
    const { projected, rawBranch } = await projectAfterRecording(
      [said('look'), preview('old', 0), preview('other', 90), preview('after', 0, 8, 'b'), preview('again', 0), preview('blind', 90, 0)], [])
    expect(visible(projected)).toEqual(['other', 'after', 'again'])
    expect(texts(projected)[0]).toBe('findings old')
    expect((projected[1] as { content: unknown }).content).toEqual(
      [{ type: 'text', text: 'findings old' }, { type: 'text', text: FILM_PICTURE_DROPPED_NOTE }])
    expect(visible(rawBranch)).toHaveLength(4)
  })

  it('does not drop anything from earlier turns below the high water mark', async () => {
    const { targets } = await projectAfterRecording([
      said('look'), ...ids(0, 6).map(id => preview(id, Number(id))), answered, said('again'), preview('new', 900),
    ], [])
    expect(targets).toEqual([])
  })

  it('over the high water mark drops the oldest earlier-turn pictures once, down to the low water mark', async () => {
    const count = 24
    expect(count * BIG).toBeGreaterThan(FILM_PICTURES_HIGH_WATER)
    const keptOld = FILM_PICTURES_LOW_WATER / BIG - 1
    const history = [said('look'), ...big(0, count), answered, said('again'), preview('n1', 900, BIG)]
    const { projected, targets } = await projectAfterRecording([...history, preview('n2', 990, BIG)], [])
    expect(visible(projected)).toEqual([...ids(count - keptOld, count), 'n1', 'n2'])
    expect(targets).toHaveLength(count - keptOld)
    expect(texts(projected).slice(0, count)).toEqual(ids(0, count).map(id => `findings ${id}`))
  })

  it('never drops a picture looked at in this turn, however large', async () => {
    const { targets } = await projectAfterRecording([said('look'), ...big(0, 24)], [])
    expect(targets).toEqual([])
  })

  it('a word added while the reply is still running does not start a new turn', async () => {
    const { targets } = await projectAfterRecording(
      [said('look'), ...big(0, 24), said('faster please'), preview('n', 900, BIG)], [])
    expect(targets).toEqual([])
  })
})
