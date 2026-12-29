import { describe, expect, it, vi } from 'vitest'
import { ProjectHydrationSupersededError } from './projectCanvasReadSurface'
import { openCreatedProject, shareInFlight, shareProjectCreation, type InFlightSlot, type ProjectCreationOutcome } from './projectCreationFlight'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

describe('shareInFlight', () => {
  it('runs once while pending and hands every caller the same result', async () => {
    const slot: InFlightSlot<string> = { current: null }
    const gate = deferred<string>()
    const start = vi.fn(() => gate.promise)
    const first = shareInFlight(slot, start)
    const second = shareInFlight(slot, start)
    expect(second).toBe(first)
    await Promise.resolve()
    expect(start).toHaveBeenCalledOnce()
    gate.resolve('done')
    await expect(first).resolves.toBe('done')
  })

  it('lets the next trigger run again after success or failure', async () => {
    const slot: InFlightSlot<number> = { current: null }
    const start = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValueOnce(2)
    await expect(shareInFlight(slot, start)).rejects.toThrow('disk')
    await Promise.resolve()
    await expect(shareInFlight(slot, start)).resolves.toBe(2)
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('turns a synchronous throw into a rejection instead of escaping the caller', async () => {
    const slot: InFlightSlot<void> = { current: null }
    const result = shareInFlight(slot, () => { throw new Error('sync') })
    await expect(result).rejects.toThrow('sync')
  })
})

describe('openCreatedProject', () => {
  it('treats a hydration superseded by a later open as "not opened", not as a failure', async () => {
    await expect(openCreatedProject(() => Promise.reject(new ProjectHydrationSupersededError()))).resolves.toBe(false)
  })

  it('still surfaces real failures to the entry that reports them', async () => {
    await expect(openCreatedProject(() => Promise.reject(new Error('lane closed')))).rejects.toThrow('lane closed')
    await expect(openCreatedProject(() => Promise.resolve(true))).resolves.toBe(true)
  })
})

describe('shareProjectCreation', () => {
  it('deduplicates concurrent creations and grants opened=true only to the caller whose creation ran', async () => {
    const slot: InFlightSlot<ProjectCreationOutcome> = { current: null }
    const gate = deferred<ProjectCreationOutcome>()
    const firstStart = vi.fn(() => gate.promise)
    const secondStart = vi.fn(async () => ({ projectId: 'p2', opened: true }))

    const first = shareProjectCreation(slot, firstStart)
    const second = shareProjectCreation(slot, secondStart)
    await Promise.resolve()
    expect(firstStart).toHaveBeenCalledOnce()
    expect(secondStart).not.toHaveBeenCalled()

    gate.resolve({ projectId: 'p1', opened: true })
    await expect(first).resolves.toEqual({ projectId: 'p1', opened: true })
    await expect(second).resolves.toEqual({ projectId: 'p1', opened: false })

    const thirdStart = vi.fn(async () => ({ projectId: 'p3', opened: true }))
    await expect(shareProjectCreation(slot, thirdStart)).resolves.toEqual({ projectId: 'p3', opened: true })
    expect(thirdStart).toHaveBeenCalledOnce()
  })
})
