import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'
import { terminateAndReclaim } from './_test-temp.mjs'
import { runNode, runWithDeadline, TIMED_OUT } from './pre-push-contracts.mjs'

const guard = vi.hoisted(() => ({ track: vi.fn(), release: vi.fn() }))
vi.mock('node:child_process', async original => ({ ...await original(), spawn: vi.fn() }))
vi.mock('./lib/processTree.mjs', () => ({ startTreeGuard: () => guard, processTreeSpawnOptions: () => ({}) }))
vi.mock('./_test-temp.mjs', () => ({ terminateAndReclaim: vi.fn(), reclaimNote: () => '' }))

test.runIf(process.platform === 'win32')('Windows cleanup: a hook deadline during gate shutdown still sees the live owner', async () => {
  const child = Object.assign(new EventEmitter(), { pid: 7, stdout: new EventEmitter(), stderr: new EventEmitter() })
  vi.mocked(spawn).mockReturnValue(child)
  const stopped = Promise.withResolvers()
  vi.mocked(terminateAndReclaim).mockReturnValue(stopped.promise)
  vi.useFakeTimers()
  try {
    const task = runNode(['fixture'], {}, { name: 'fixture', timeoutMs: 10 })
    const hook = runWithDeadline([() => task], 1, 11)
    await vi.advanceTimersByTimeAsync(10)
    expect(terminateAndReclaim).toHaveBeenCalledWith([child])
    await vi.advanceTimersByTimeAsync(1)
    stopped.resolve({ gone: false, reclaimed: [] })
    const result = await hook
    expect((await task).status).toBe(TIMED_OUT)
    expect(result.stillRunning).toEqual([expect.stringContaining('fixture')])
    expect(terminateAndReclaim).not.toHaveBeenCalledWith([])
    expect(guard.release).not.toHaveBeenCalled()
    child.emit('exit', 1)
    expect(guard.release).toHaveBeenCalledWith(child)
  } finally {
    vi.useRealTimers()
  }
})
