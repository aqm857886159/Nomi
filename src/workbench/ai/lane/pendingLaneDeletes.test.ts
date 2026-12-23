import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UndoToastOptions } from '../../../utils/showUndoToast'
import { EMPTY_LANE_PROJECTION, type LaneCommandResult } from './laneClient'
import { deleteLaneWithUndo, flushLaneDeletes, hiddenLaneIds, laneMenuOrder } from './pendingLaneDeletes'

function setup(names = ['one', 'two', 'three']) {
  let active = names[0]
  let subscriptionId = 'project-a'
  const rows = names.map(laneName => ({ laneName, sessionId: laneName + '-id', createdAt: 0, updatedAt: 0 }))
  const visibleRows = laneMenuOrder(rows)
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
  const showUndoToast = vi.fn<(options: UndoToastOptions) => void>()
  const onError = vi.fn()
  const remove = (name: string) => {
    deleteLaneWithUndo({
      name, client, newLaneName: () => 'fresh', message: name, showUndoToast, onError,
      checked: async command => { const result = await command; if (!result.ok) throw new Error(result.code) },
    })
    return showUndoToast.mock.lastCall![0]
  }
  return {
    client, remove, onError, showUndoToast,
    visible: () => visibleRows(rows, hiddenLaneIds()).map(row => row.laneName),
    replaceWorkspace: () => { subscriptionId = 'project-b' },
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(async () => { await flushLaneDeletes(); vi.useRealTimers() })

describe('conversation deletion', () => {
  it('masks the original row across projection reads and undoes at 4999 ms without deleting', async () => {
    const { client, remove, visible } = setup()
    const toast = remove('two')
    expect(toast.durationMs).toBe(5000)
    expect(toast.countdownUntil).toBe(Date.now() + 5000)
    expect(visible()).toEqual(['one', 'three'])
    expect(client.lanes()).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(4999)
    toast.onUndo()
    expect(visible()).toEqual(['one', 'two', 'three'])
    await vi.advanceTimersByTimeAsync(5001)
    expect(client.selectLane).not.toHaveBeenCalled()
    expect(client.deleteLane).not.toHaveBeenCalled()
  })

  it('switches off an active lane and restores selection on Undo', async () => {
    const { client, remove, visible } = setup()
    const toast = remove('one')
    expect(client.projection().lane).toBe('two')
    toast.onUndo()
    await vi.runAllTimersAsync()
    expect(visible()).toEqual(['one', 'two', 'three'])
    expect(client.projection().lane).toBe('one')
    expect(client.deleteLane).not.toHaveBeenCalled()
  })

  it('respects a later manual selection and skips other pending lanes when switching', async () => {
    const { client, remove } = setup(['one', 'two', 'three', 'four'])
    const second = remove('two')
    const first = remove('one')
    expect(client.projection().lane).toBe('three')
    await client.selectLane('four')
    first.onUndo()
    second.onUndo()
    await vi.runAllTimersAsync()
    expect(client.projection().lane).toBe('four')
    expect(client.deleteLane).not.toHaveBeenCalled()
  })

  it('restores the last conversation at its original index ahead of the new replacement', async () => {
    const { client, remove, visible } = setup(['one'])
    const toast = remove('one')
    expect(visible()).toEqual(['fresh'])
    toast.onUndo()
    await vi.runAllTimersAsync()
    expect(visible()).toEqual(['one', 'fresh'])
    expect(client.projection().lane).toBe('one')
    expect(client.deleteLane).not.toHaveBeenCalled()
  })

  it('creates a replacement for the last lane, then commits once at 5 seconds', async () => {
    const { client, remove, visible, showUndoToast } = setup(['one'])
    remove('one')
    remove('one')
    expect(showUndoToast).toHaveBeenCalledOnce()
    expect(visible()).toEqual(['fresh'])
    await vi.advanceTimersByTimeAsync(4999)
    expect(client.deleteLane).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(client.deleteLane).toHaveBeenCalledExactlyOnceWith('one')
    expect(visible()).toEqual(['fresh'])
  })

  it('joins an in-flight commit and invalidates Undo synchronously on double flush', async () => {
    const { client, remove } = setup()
    let finish!: () => void
    client.deleteLane.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true }) }))
    const toast = remove('two')
    const first = flushLaneDeletes()
    const done = vi.fn()
    const second = flushLaneDeletes().then(done)
    expect(client.deleteLane).toHaveBeenCalledExactlyOnceWith('two')
    expect(toast.isUndoable?.()).toBe(false)
    toast.onUndo()
    await vi.advanceTimersByTimeAsync(6000)
    expect(done).not.toHaveBeenCalled()
    expect(hiddenLaneIds().has('two-id')).toBe(true)
    finish()
    await Promise.all([first, second])
    toast.onUndo()
    expect(client.deleteLane).toHaveBeenCalledOnce()
    expect(client.selectLane).not.toHaveBeenCalled()
  })

  it('never deletes a same-named conversation in a different workspace', async () => {
    const { client, remove, replaceWorkspace } = setup()
    remove('two')
    replaceWorkspace()
    await flushLaneDeletes()
    expect(client.deleteLane).not.toHaveBeenCalled()
    expect(hiddenLaneIds().size).toBe(0)
  })

  it('reveals the row and reports a rejected delete', async () => {
    const { client, remove, visible, onError } = setup()
    client.deleteLane.mockRejectedValueOnce(new Error('write failed'))
    remove('two')
    await expect(flushLaneDeletes()).rejects.toThrow('write failed')
    expect(visible()).toEqual(['one', 'two', 'three'])
    expect(onError).toHaveBeenCalledOnce()
  })
})
