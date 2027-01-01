import { describe, expect, it } from 'vitest'
import { laneInputMessage } from '../shared/agentLane/laneInputMessage'
import type { LaneEntry } from '../shared/agentLane/laneSnapshotTypes'
import { latestWordsId } from './laneInputIntent.mjs'

const entry = (id: string, message: unknown) => ({ type: 'message', id, message }) as LaneEntry
const said = (id: string, details: Partial<Parameters<typeof laneInputMessage>[1]> = {}) => entry(id, laneInputMessage(id, details as Parameters<typeof laneInputMessage>[1]))
const answered = (id: string, text: string) => entry(id, { role: 'toolResult', toolName: 'ask_user', isError: false, content: [{ type: 'text', text }] })
const read = (...entries: LaneEntry[]) => latestWordsId({ findBranchEntries: () => [...entries].reverse() })

describe('他最近说的是哪一句', () => {
  it('发出去的一条、问话卡上的回答都算；工具结果和助手的话不算', () => {
    const other = entry('t1', { role: 'toolResult', toolName: 'generate', isError: false, content: [{ type: 'text', text: 'ok' }] })
    expect(read(said('u1'), other)).toBe('u1')
    expect(read(said('u1'), said('u2'), other)).toBe('u2')
    expect(read(said('u1'), answered('q1', '是，重做'), other)).toBe('q1')
  })

  it('点「继续」没有新话，还是他原来说的那一句；点「重发」是他自己又要了一遍', () => {
    expect(read(said('u1'), answered('q1', '是'), said('go', { retryFromEntryId: 'u1', continueFromEntryId: 'a1' }))).toBe('q1')
    expect(read(said('u1'), said('again', { retryFromEntryId: 'u1' }))).toBe('again')
  })
})
