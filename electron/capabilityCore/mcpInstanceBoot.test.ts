import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isSameNomiInstall, nomiInstallRoot, resolveDefaultAppCommand } from './mcpInstanceBoot'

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

async function listenLoopback(): Promise<{ port: number; close: () => Promise<void> }> {
  const server = net.createServer((socket) => { socket.destroy() })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as net.AddressInfo).port
  return {
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

it('rejects a non-listening advertised port until a ready replacement binds and retires it across concurrent callers', async () => {
  const closed = await listenLoopback()
  const closedPort = closed.port
  await closed.close()
  const open = await listenLoopback()
  try {
    // eslint-disable-next-line no-restricted-syntax -- fresh module instance after vi.resetModules()
    const { ensureLiveInstance } = await import('./mcpInstanceBoot')
    verdict.mockReturnValue({ kind: 'match', instance: { pid: 101, port: closedPort, startedAt: 1 } })

    const calls = Promise.all([
      ensureLiveInstance(),
      ensureLiveInstance(),
      ensureLiveInstance(),
    ])
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1))
    verdict.mockReturnValue({ kind: 'match', instance: { pid: 202, port: open.port, startedAt: 2 } })

    const [first, second, third] = await calls
    expect([first.port, second.port, third.port]).toEqual([open.port, open.port, open.port])
    expect(spawn).toHaveBeenCalledTimes(1)

    // Contrast: bypassing readiness returns the non-listening port immediately, reproducing `fetch failed`.
    verdict.mockReturnValue({ kind: 'match', instance: { pid: 999, port: closedPort, startedAt: 9 } })
    const unguarded = await ensureLiveInstance(undefined, undefined, () => 'ready')
    expect(unguarded.port).toBe(closedPort)
    await expect(fetch(`http://127.0.0.1:${unguarded.port}/rpc`)).rejects.toThrow('fetch failed')
  } finally {
    await open.close()
  }
})

it('identifies the same Nomi installation root across main binary and Helper, and resolves default app command', () => {
  const macMain = '/Applications/Nomi.app/Contents/MacOS/Nomi'
  const macHelper = '/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper'
  const macOther = '/Applications/Other Nomi.app/Contents/MacOS/Nomi'
  const macPreviewMain = '/Applications/Nomi Preview.app/Contents/MacOS/Nomi Preview'
  const macPreviewHelper = '/Applications/Nomi Preview.app/Contents/Frameworks/Nomi Preview Helper.app/Contents/MacOS/Nomi Preview Helper'
  const devElectron = '/workspace/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'

  expect(nomiInstallRoot(macMain, 'darwin')).toBe('/Applications/Nomi.app')
  expect(nomiInstallRoot(macHelper, 'darwin')).toBe('/Applications/Nomi.app')
  // NB2: relative paths must return null on darwin just like Windows/Linux.
  expect(nomiInstallRoot('Nomi.app/Contents/MacOS/Nomi', 'darwin')).toBeNull()
  expect(isSameNomiInstall('Nomi.app/Contents/MacOS/Nomi', macMain, 'darwin')).toBe(false)

  expect(isSameNomiInstall(macHelper, macMain, 'darwin')).toBe(true)
  expect(isSameNomiInstall(macMain, macHelper, 'darwin')).toBe(true)
  expect(isSameNomiInstall(macPreviewHelper, macPreviewMain, 'darwin')).toBe(true)
  expect(isSameNomiInstall(macPreviewMain, macMain, 'darwin')).toBe(false)
  expect(isSameNomiInstall(macOther, macMain, 'darwin')).toBe(false)
  expect(isSameNomiInstall('/usr/local/bin/node', macMain, 'darwin')).toBe(false)

  // B1: non-Nomi binaries sharing the same install dir (or dev Electron) must never match.
  expect(isSameNomiInstall('/usr/bin/node', '/usr/bin/nomi', 'linux')).toBe(false)
  expect(isSameNomiInstall('C:\\Tools\\node.exe', 'C:\\Tools\\Nomi.exe', 'win32')).toBe(false)
  expect(isSameNomiInstall(devElectron, devElectron, 'darwin')).toBe(false)
  expect(isSameNomiInstall('C:\\Program Files\\Nomi\\Nomi.exe', 'c:\\program files\\nomi\\nomi.exe', 'win32')).toBe(true)
  expect(isSameNomiInstall('C:\\Other\\Nomi.exe', 'C:\\Program Files\\Nomi\\Nomi.exe', 'win32')).toBe(false)

  expect(resolveDefaultAppCommand('/opt/node/bin/node', 'darwin')).toBeUndefined()
  expect(resolveDefaultAppCommand(macMain, 'darwin')).toBe(macMain)
  expect(resolveDefaultAppCommand('C:\\Program Files\\Nomi\\Nomi.exe', 'win32')).toBe('C:\\Program Files\\Nomi\\Nomi.exe')

  const fakeBundle = path.join(directory, 'Nomi.app')
  const fakeMain = path.join(fakeBundle, 'Contents', 'MacOS', 'Nomi')
  const fakeHelper = path.join(fakeBundle, 'Contents', 'Frameworks', 'Nomi Helper.app', 'Contents', 'MacOS', 'Nomi Helper')
  fs.mkdirSync(path.dirname(fakeHelper), { recursive: true })
  fs.writeFileSync(fakeHelper, '')
  // Darwin 只认 POSIX 绝对路径，不能把运行测试的 Windows 盘符当成 .app 包路径。
  // 仅把模拟的 macOS 文件位置映射到同一份临时主程序文件，仍由真实文件的存在与否决定。
  const bundle = process.platform === 'win32' ? path.posix.join('/', path.basename(directory), 'Nomi.app') : fakeBundle
  const helper = path.posix.join(bundle, 'Contents', 'Frameworks', 'Nomi Helper.app', 'Contents', 'MacOS', 'Nomi Helper')
  const main = path.join(bundle, 'Contents', 'MacOS', 'Nomi')
  if (process.platform === 'win32') {
    const exists = fs.existsSync
    vi.spyOn(fs, 'existsSync').mockImplementation(file => exists(file === main ? fakeMain : file))
    vi.spyOn(fs, 'readdirSync').mockReturnValue([])
  }
  // NB1: Helper without a resolvable main app binary must return undefined, never the Helper itself.
  expect(resolveDefaultAppCommand(helper, 'darwin')).toBeUndefined()
  fs.mkdirSync(path.dirname(fakeMain), { recursive: true })
  fs.writeFileSync(fakeMain, '')
  expect(resolveDefaultAppCommand(helper, 'darwin')).toBe(main)
  // Normalized path check handles double slashes cleanly.
  expect(resolveDefaultAppCommand(helper.replace('/Contents/', '//Contents/'), 'darwin')).toBe(main)
})
