import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import tailwind from '../../../../tailwind.config'
import { EMPTY_LANE_PROJECTION, type LaneCommandResult } from './laneClient'
import { LANE_UNDO_MS, deleteLaneWithUndo, flushLaneDeletes, laneMenuOrder, pendingLaneDeletes } from './pendingLaneDeletes'

function setup(names = ['one', 'two', 'three']) {
  let active = names[0]
  let subscriptionId = 'project-a'
  const rows = names.map(laneName => ({ laneName, sessionId: laneName + '-id', createdAt: 0, updatedAt: 0 }))
  const menuOrder = laneMenuOrder(rows)
  const ok = { ok: true } as const
  const client = {
    context: () => ({ subscriptionId, binding: { projectId: 'a', immutableProjectUuid: 'uuid-a', projectGeneration: 1 } }),
    projection: () => ({ ...EMPTY_LANE_PROJECTION, lane: active }),
    lanes: () => rows,
    selectLane: vi.fn(async (name: string) => { active = name; return ok }),
    createLane: vi.fn(async (name: string) => {
      rows.unshift({ laneName: name, sessionId: 'fresh', createdAt: 1, updatedAt: 1 })
      active = name
      return ok
    }),
    deleteLane: vi.fn(async (name: string): Promise<LaneCommandResult> => {
      rows.splice(rows.findIndex(row => row.laneName === name), 1)
      return ok
    }),
  }
  const onError = vi.fn()
  const remove = (name: string) => {
    deleteLaneWithUndo({
      name, client, newLaneName: () => 'fresh', onError,
      checked: async command => { const result = await command; if (!result.ok) throw new Error(result.code) },
    })
    return pendingLaneDeletes().get(name + '-id')!
  }
  return {
    client, remove, onError,
    // 列表上从上到下看到的：还在的写名字，删掉还能撤的那一行留在原地
    seen: () => menuOrder(rows).map(row => {
      const gone = pendingLaneDeletes().get(row.sessionId)
      return gone ? (gone.undo ? '已删·撤销' : '已删') : row.laneName
    }),
    replaceWorkspace: () => { subscriptionId = 'project-b' },
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(async () => { await flushLaneDeletes(); vi.useRealTimers() })

describe('conversation deletion', () => {
  it('fills the deleted row in exactly the time Undo stays valid', () => {
    expect(tailwind.theme.extend.animation['nomi-undo-fill']).toContain(` ${LANE_UNDO_MS / 1000}s linear`)
  })

  it('turns the row into Deleted · Undo where it stands and undoes at 4999 ms without deleting', async () => {
    const { client, remove, seen } = setup()
    const row = remove('two')
    expect(row.deadline).toBe(Date.now() + LANE_UNDO_MS)
    expect(seen()).toEqual(['one', '已删·撤销', 'three'])
    expect(client.lanes()).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(4999)
    row.undo!()
    expect(seen()).toEqual(['one', 'two', 'three'])
    await vi.advanceTimersByTimeAsync(5001)
    expect(client.selectLane).not.toHaveBeenCalled()
    expect(client.deleteLane).not.toHaveBeenCalled()
  })

  it('switches off an active lane and restores selection on Undo', async () => {
    const { client, remove, seen } = setup()
    const row = remove('one')
    expect(client.projection().lane).toBe('two')
    row.undo!()
    await vi.runAllTimersAsync()
    expect(seen()).toEqual(['one', 'two', 'three'])
    expect(client.projection().lane).toBe('one')
    expect(client.deleteLane).not.toHaveBeenCalled()
  })

  it('respects a later manual selection and skips other pending lanes when switching', async () => {
    const { client, remove } = setup(['one', 'two', 'three', 'four'])
    const second = remove('two')
    const first = remove('one')
    expect(client.projection().lane).toBe('three')
    await client.selectLane('four')
    first.undo!()
    second.undo!()
    await vi.runAllTimersAsync()
    expect(client.projection().lane).toBe('four')
    expect(client.deleteLane).not.toHaveBeenCalled()
  })

  it('restores the last conversation at its original index ahead of the new replacement', async () => {
    const { client, remove, seen } = setup(['one'])
    const row = remove('one')
    expect(seen()).toEqual(['已删·撤销', 'fresh'])
    row.undo!()
    await vi.runAllTimersAsync()
    expect(seen()).toEqual(['one', 'fresh'])
    expect(client.projection().lane).toBe('one')
    expect(client.deleteLane).not.toHaveBeenCalled()
  })

  it('creates a replacement for the last lane, then commits once at 5 seconds', async () => {
    const { client, remove, seen } = setup(['one'])
    const first = remove('one')
    expect(remove('one')).toBe(first)
    expect(seen()).toEqual(['已删·撤销', 'fresh'])
    await vi.advanceTimersByTimeAsync(4999)
    expect(client.deleteLane).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(client.deleteLane).toHaveBeenCalledExactlyOnceWith('one')
    expect(seen()).toEqual(['fresh'])
  })

  it('joins an in-flight commit and invalidates Undo synchronously on double flush', async () => {
    const { client, remove, seen } = setup()
    let finish!: () => void
    client.deleteLane.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true }) }))
    const row = remove('two')
    const first = flushLaneDeletes()
    const done = vi.fn()
    const second = flushLaneDeletes().then(done)
    expect(client.deleteLane).toHaveBeenCalledExactlyOnceWith('two')
    expect(seen()).toEqual(['one', '已删', 'three'])
    row.undo!()
    await vi.advanceTimersByTimeAsync(6000)
    expect(done).not.toHaveBeenCalled()
    expect(pendingLaneDeletes().has('two-id')).toBe(true)
    finish()
    await Promise.all([first, second])
    row.undo!()
    expect(client.deleteLane).toHaveBeenCalledOnce()
    expect(client.selectLane).not.toHaveBeenCalled()
  })

  it('never deletes a same-named conversation in a different workspace', async () => {
    const { client, remove, replaceWorkspace } = setup()
    remove('two')
    replaceWorkspace()
    await flushLaneDeletes()
    expect(client.deleteLane).not.toHaveBeenCalled()
    expect(pendingLaneDeletes().size).toBe(0)
  })

  it('reveals the row and reports a rejected delete', async () => {
    const { client, remove, seen, onError } = setup()
    client.deleteLane.mockRejectedValueOnce(new Error('write failed'))
    remove('two')
    await expect(flushLaneDeletes()).rejects.toThrow('write failed')
    expect(seen()).toEqual(['one', 'two', 'three'])
    expect(onError).toHaveBeenCalledOnce()
  })
})
