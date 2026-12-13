import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { spawn, verdict } = vi.hoisted(() => ({ spawn: vi.fn(), verdict: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn }))
vi.mock('./instanceAdvert', () => ({
  instanceAdvertFileName: () => 'advert.json', parseAdvert: (advert: unknown) => advert, validateAdvert: verdict,
}))
let directory: string
let now: number
beforeEach(() => {
  vi.resetModules()
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-boot-'))
  fs.writeFileSync(path.join(directory, 'advert.json'), '{}')
  vi.stubEnv('NOMI_CAPABILITY_DIR', directory)
  now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  vi.stubEnv('NOMI_MCP_LOCALE', 'en')
  vi.stubEnv('NOMI_MCP_APP_COMMAND', 'fixture')
  verdict.mockReturnValue({ kind: 'malformed' })
  spawn.mockImplementation(() => Object.assign(new EventEmitter(), {
    exitCode: null, signalCode: null, stderr: new PassThrough(),
  }))
})
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  fs.rmSync(directory, { recursive: true, force: true })
})

function exit(code: number) {
  spawn.mock.results.at(-1)!.value.emit('exit', code, null)
}

it.each([[0, 0, 0], [1, 0, 0]])('allows a fresh call after exits %i / %i / %i while bounding each call', async (...codes) => {
  // eslint-disable-next-line no-restricted-syntax -- fresh module instance after vi.resetModules()
  const { ensureLiveInstance } = await import('./mcpInstanceBoot')
  const stop = new AbortController()
  const first = ensureLiveInstance(stop.signal)
  for (const [index, code] of codes.entries()) {
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(index + 1))
    exit(code)
    now += 2_000
  }
  expect(spawn).toHaveBeenCalledTimes(3)
  const reason = new Error('cancel bootstrap')
  stop.abort(reason)
  await expect(first).rejects.toBe(reason)
  const next = ensureLiveInstance()
  const parallel = ensureLiveInstance()
  expect(spawn).toHaveBeenCalledTimes(4)
  verdict.mockReturnValue({ kind: 'match', instance: { pid: 42 } })
  await expect(Promise.all([next, parallel])).resolves.toEqual([{ pid: 42 }, { pid: 42 }])
})

it('charges each failed child once and permits one fresh launch after 30 seconds', async () => {
  // eslint-disable-next-line no-restricted-syntax -- fresh module instance after vi.resetModules()
  const { ensureLiveInstance } = await import('./mcpInstanceBoot')
  const failures = Promise.allSettled([ensureLiveInstance(), ensureLiveInstance()])
  for (let attempt = 1; attempt <= 3; attempt++) {
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(attempt))
    exit(1)
    if (attempt < 3) now += 2_000
  }
  expect((await failures).map(r => r.status)).toEqual(['rejected', 'rejected'])
  now += 29_999
  await expect(ensureLiveInstance()).rejects.toThrow(/3 attempts/)
  now++
  const next = ensureLiveInstance()
  expect(spawn).toHaveBeenCalledTimes(4)
  verdict.mockReturnValue({ kind: 'match', instance: { pid: 7 } })
  await expect(next).resolves.toEqual({ pid: 7 })
})

it('does not accumulate clean single-instance exits across separate requests', async () => {
  // eslint-disable-next-line no-restricted-syntax -- fresh module instance after vi.resetModules()
  const { ensureLiveInstance } = await import('./mcpInstanceBoot')
  for (let i = 1; i <= 3; i++) {
    const stop = new AbortController()
    const attempt = ensureLiveInstance(stop.signal)
    expect(spawn).toHaveBeenCalledTimes(i)
    exit(0)
    stop.abort()
    await expect(attempt).rejects.toMatchObject({ name: 'AbortError' })
    now += 2_000
  }
  const next = ensureLiveInstance()
  expect(spawn).toHaveBeenCalledTimes(4)
  verdict.mockReturnValue({ kind: 'match', instance: { pid: 9 } })
  await expect(next).resolves.toEqual({ pid: 9 })
})
