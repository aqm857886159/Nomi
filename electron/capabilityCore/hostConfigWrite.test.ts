// 宿主配置唯一写盘门（hostConfigWrite.atomicWrite）的必红测试：#1142 复审阻断 1（锁租约过期两个 Nomi 同写）
// 与阻断 2（比对到换名之间宿主插写、备份复制中宿主写入）。全部在临时目录里，不碰任何真实宿主配置。
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }))

import { getDurabilityMode, setDurabilityMode } from '../durability'
import { HostConfigChangedError, HostConfigLockLostError, atomicWrite } from './hostConfigWrite'

const require = createRequire(import.meta.url)
const tsxCli = require.resolve('tsx/cli')
const hostConfigWriteSource = path.join(process.cwd(), 'electron', 'capabilityCore', 'hostConfigWrite.ts')
const PREMIGRATE = { suffix: '.nomi-backup-premigrate', overwrite: false } as const

let dir = ''
let target = ''
const ORIGINAL = '{"mcpServers":{"nomi":{"command":"old"}},"keep":1}'
const OURS = '{"mcpServers":{"nomi":{"url":"new"}},"keep":1}'
const HOST = '{"mcpServers":{"nomi":{"command":"old"}},"keep":1,"hostWrote":true}'

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-hostwrite-'))
  target = path.join(dir, 'config.json')
  fs.writeFileSync(target, ORIGINAL)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(dir, { recursive: true, force: true })
})

/** 正常提交或确认放回后不应残留的临时件。 */
function leftovers(): string[] {
  return fs.readdirSync(dir).filter((name) => /\.nomi-(?:tmp|prev|lock)|\.part\./.test(name))
}

/** 宿主「原地写」：同一个文件对象（我们的硬链接看得见它）。 */
function hostWritesInPlace(content: string): void {
  const fd = fs.openSync(target, 'r+')
  try {
    fs.ftruncateSync(fd, 0)
    fs.writeSync(fd, content, 0, 'utf8')
  } finally {
    fs.closeSync(fd)
  }
}

describe('阻断 2：比对之后、换名之前宿主写入，不会被 Nomi 的旧临时文件盖掉', () => {
  it('宿主在最后一次比对之后、换名之前原地写：Nomi 把它放回去、如实报失败，宿主的字节一个不丢', () => {
    const realRename = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to) === target && String(from).includes('.nomi-tmp') && fs.readFileSync(target, 'utf8') === ORIGINAL) hostWritesInPlace(HOST)
      return realRename(from, to)
    }) as typeof fs.renameSync)
    expect(() => atomicWrite(target, () => OURS, { backup: PREMIGRATE })).toThrow(HostConfigChangedError)
    expect(fs.readFileSync(target, 'utf8')).toBe(HOST)
    // 失败不留（也不锁定）一份首份备份：下一次迁移才会备份到宿主改过之后的那一版。
    expect(fs.existsSync(`${target}${PREMIGRATE.suffix}`)).toBe(false)
    expect(fs.readdirSync(dir).filter((n) => n.includes('.nomi-conflict'))).toEqual([])
    expect(leftovers()).toEqual([])
  })

  it('挂链接之前整份替换：未确认身份的宿主版本保留待辨，不回灌', () => {
    const realLink = fs.linkSync
    let replaced = false
    vi.spyOn(fs, 'linkSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (!replaced && String(from) === target && String(to).includes('.nomi-prev')) {
        replaced = true
        const hostTmp = path.join(dir, 'host-tmp.json')
        fs.writeFileSync(hostTmp, HOST)
        fs.renameSync(hostTmp, target)
      }
      return realLink(from, to)
    }) as typeof fs.linkSync)
    expect(() => atomicWrite(target, () => OURS, { backup: PREMIGRATE })).toThrow(expect.objectContaining({ committed: true }))
    expect(replaced).toBe(true)
    expect(fs.readFileSync(target, 'utf8')).toBe(OURS)
    expect(fs.readFileSync(target + PREMIGRATE.suffix, 'utf8')).toBe(ORIGINAL)
    atomicWrite(target, () => null)
    const [link] = leftovers()
    expect(link).toContain('.nomi-prev.')
    expect(fs.readFileSync(path.join(dir, link!))).toEqual(Buffer.from(HOST))
  })

  it('换名之后宿主立刻又写：不动宿主的新内容，如实报失败；Nomi 的内容确实落过盘，首份备份保留', () => {
    const realRename = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      realRename(from, to)
      if (String(to) === target && String(from).includes('.nomi-tmp')) fs.writeFileSync(target, HOST)
    }) as typeof fs.renameSync)
    let error: unknown = null
    try { atomicWrite(target, () => OURS, { backup: PREMIGRATE }) } catch (e) { error = e }
    expect(error).toBeInstanceOf(HostConfigChangedError)
    expect((error as HostConfigChangedError).committed).toBe(true)
    expect(fs.readFileSync(target, 'utf8')).toBe(HOST)
    expect(fs.readFileSync(`${target}${PREMIGRATE.suffix}`, 'utf8')).toBe(ORIGINAL)
  })

  it('原来没有这个文件，宿主恰好同时建了它：排他创建失败，宿主建的那份原样保留', () => {
    fs.rmSync(target)
    const realLink = fs.linkSync
    vi.spyOn(fs, 'linkSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to) === target) fs.writeFileSync(target, HOST)
      return realLink(from, to)
    }) as typeof fs.linkSync)
    expect(() => atomicWrite(target, () => OURS)).toThrow(HostConfigChangedError)
    expect(fs.readFileSync(target, 'utf8')).toBe(HOST)
    expect(leftovers()).toEqual([])
  })
})

describe('阻断 2 次生：备份从内存里那份原文写出，宿主在「备份中」写入不会留下错的首份备份', () => {
  it('宿主在备份写出的同时改了配置：备份内容就是 Nomi 据以修改的那一版；这次没写成，首份备份撤掉、不锁定', () => {
    const realWrite = fs.writeFileSync
    const backupBytes: string[] = []
    vi.spyOn(fs, 'writeFileSync').mockImplementation(((file: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) => {
      realWrite(file, data, options)
      if (String(file).includes(`${PREMIGRATE.suffix}.part`)) {
        backupBytes.push(String(data))
        realWrite(target, HOST) // 宿主此刻写了它自己的改动
      }
    }) as typeof fs.writeFileSync)
    expect(() => atomicWrite(target, () => OURS, { backup: PREMIGRATE })).toThrow(HostConfigChangedError)
    expect(backupBytes).toEqual([ORIGINAL])
    expect(fs.readFileSync(target, 'utf8')).toBe(HOST)
    expect(fs.existsSync(`${target}${PREMIGRATE.suffix}`)).toBe(false)
    vi.restoreAllMocks()
    // 重试：这次首份备份是宿主改过之后、迁移之前的那一版（恢复会回到它，而不是更早的那份）。
    atomicWrite(target, () => OURS, { backup: PREMIGRATE })
    expect(fs.readFileSync(`${target}${PREMIGRATE.suffix}`, 'utf8')).toBe(HOST)
    expect(fs.readFileSync(target, 'utf8')).toBe(OURS)
  })

  it('首份备份已存在（之前真迁移过）：失败时不撤掉别人的那份', () => {
    fs.writeFileSync(`${target}${PREMIGRATE.suffix}`, 'EARLIER')
    vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw Object.assign(new Error('io'), { code: 'EIO' }) })
    expect(() => atomicWrite(target, () => OURS, { backup: PREMIGRATE })).toThrow()
    expect(fs.readFileSync(`${target}${PREMIGRATE.suffix}`, 'utf8')).toBe('EARLIER')
    expect(fs.readFileSync(target, 'utf8')).toBe(ORIGINAL)
  })
})

describe('保留宿主版本', () => {
  const b = '{\r\n  "host": "宿主"\r\n}  \r\n'
  const d = '{"later":true}'
  const previous = getDurabilityMode()
  afterEach(() => { setDurabilityMode(previous) })

  function insertWrites(later?: 'before' | 'during') {
    let swaps = 0
    const rename = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to) !== target || !String(from).includes('.nomi-tmp')) return rename(from, to)
      swaps++
      if (swaps === 1) hostWritesInPlace(b)
      if (swaps === 2 && later === 'during') hostWritesInPlace(d)
      rename(from, to)
      if (swaps === 1 && later === 'before') hostWritesInPlace(d)
    })
    return () => swaps
  }

  function expectRetained(bytes: string) {
    const files = fs.readdirSync(dir).filter(name => /^config\.json\.nomi-(prev|conflict)\./.test(name))
    expect(files.map(name => fs.readFileSync(path.join(dir, name)))).toContainEqual(Buffer.from(bytes))
  }

  it.each(['读链接', '创建', '同步', '回读'] as const)('%s 失败时保留唯一原件，空操作重入也不丢', (fault) => {
    setDurabilityMode('durable')
    const swaps = insertWrites()
    const read = fs.readFileSync
    const open = fs.openSync
    const sync = fs.fsyncSync
    let conflictFd: number | undefined
    let hits = 0
    const fail = () => {
      hits++
      throw Object.assign(new Error(fault), { code: fault === '读链接' ? 'EBUSY' : 'EIO' })
    }
    vi.spyOn(fs, 'openSync').mockImplementation((file, flags, mode) => {
      if (!String(file).includes('.nomi-conflict') || flags !== 'wx') return open(file, flags, mode)
      if (fault === '创建') fail()
      conflictFd = open(file, flags, mode)
      return conflictFd
    })
    vi.spyOn(fs, 'fsyncSync').mockImplementation(fd => {
      if (fault === '同步' && fd === conflictFd) fail()
      sync(fd)
    })
    vi.spyOn(fs, 'readFileSync').mockImplementation(((file, options) => {
      if (fault === '读链接' && swaps() === 1 && String(file).includes('.nomi-prev')) fail()
      if (fault === '回读' && String(file).includes('.nomi-conflict')) { hits++; return Buffer.from('short') }
      return read(file, options)
    }) as typeof fs.readFileSync)
    expect(() => atomicWrite(target, () => OURS, { backup: PREMIGRATE })).toThrow()
    vi.restoreAllMocks()
    expect(hits).toBeGreaterThan(fault === '读链接' ? 1 : 0)
    expect(swaps()).toBe(1)
    expect(read(target, 'utf8')).toBe(OURS)
    expect(read(target + PREMIGRATE.suffix, 'utf8')).toBe(ORIGINAL)
    const link = fs.readdirSync(dir).find(name => name.includes('.nomi-prev'))
    expect(link).toBeDefined()
    expect(read(path.join(dir, link!))).toEqual(Buffer.from(b))
    expect(atomicWrite(target, () => null).written).toBe(false)
    expect(read(path.join(dir, link!))).toEqual(Buffer.from(b))
  })

  it('模拟换名后中断的盘面，先空操作再写入，孤立旧链接与同名异物都保留', () => {
    const prev = target + '.nomi-prev.2147483000.00000000'
    const unknown = target + '.nomi-prev.' + process.pid + '.00000001'
    const other = target + '.other.nomi-prev.2147483000.00000002'
    fs.writeFileSync(target + PREMIGRATE.suffix, ORIGINAL)
    fs.linkSync(target, prev)
    hostWritesInPlace(b)
    fs.writeFileSync(target + '.incoming', OURS)
    fs.renameSync(target + '.incoming', target)
    fs.writeFileSync(unknown, OURS)
    fs.writeFileSync(other, d)
    expect(atomicWrite(target, () => null).written).toBe(false)
    expect(fs.readFileSync(prev)).toEqual(Buffer.from(b))
    expect(atomicWrite(target, () => 'next').written).toBe(true)
    expect(fs.readFileSync(target, 'utf8')).toBe('next')
    expect(fs.readFileSync(prev)).toEqual(Buffer.from(b))
    expect(fs.readFileSync(unknown, 'utf8')).toBe(OURS)
    expect(fs.readFileSync(other, 'utf8')).toBe(d)
  })

  it.each([
    [1, ORIGINAL], [1, 'foreign-first'],
    [2, OURS], [2, 'foreign-second'],
  ] as const)('第 %i 次换名返回前链接被替换，不认领新文件 %s', (stage, replacement) => {
    const rename = fs.renameSync
    const parked = path.join(dir, 'displaced')
    let swaps = 0
    let link = ''
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to) !== target || !String(from).includes('.nomi-tmp')) return rename(from, to)
      swaps++
      hostWritesInPlace(swaps === 1 ? b : d)
      rename(from, to)
      if (swaps !== stage) return
      link = path.join(dir, fs.readdirSync(dir).find(name => name.includes('.nomi-prev'))!)
      rename(link, parked)
      fs.writeFileSync(link, replacement, { flag: 'wx' })
    })
    let error: unknown
    try { atomicWrite(target, () => OURS, { backup: PREMIGRATE }) } catch (e) { error = e }
    vi.restoreAllMocks()
    expect(link).not.toBe('')
    expect.soft(error).toBeInstanceOf(HostConfigChangedError)
    expect.soft(error).toMatchObject({ committed: true })
    expect.soft(swaps).toBe(stage)
    expect(atomicWrite(target, () => null).written).toBe(false)
    expect.soft(fs.existsSync(link) && fs.readFileSync(link, 'utf8')).toBe(replacement)
    expect.soft(fs.existsSync(target + PREMIGRATE.suffix) && fs.readFileSync(target + PREMIGRATE.suffix, 'utf8')).toBe(ORIGINAL)
    expect.soft(fs.readFileSync(parked)).toEqual(Buffer.from(stage === 1 ? b : d))
    expect.soft(fs.readFileSync(target)).toEqual(Buffer.from(stage === 1 ? OURS : b))
  })

  it.each(['替换', '读错'])('换名后保留链接身份%s，不按旧路径删除', (fault) => {
    let link = ''
    const stat = fs.lstatSync
    expect(() => atomicWrite(target, () => OURS, {
      backup: PREMIGRATE,
      onCommitWindow: () => {
        link = path.join(dir, fs.readdirSync(dir).find(name => name.includes('.nomi-prev'))!)
        if (fault === '替换') {
          fs.renameSync(link, link + '.original')
          fs.writeFileSync(link, ORIGINAL)
        } else {
          vi.spyOn(fs, 'lstatSync').mockImplementation(((file, options) => {
            if (String(file) === link) throw Object.assign(new Error('stat'), { code: 'EIO' })
            return stat(file, options)
          }) as typeof fs.lstatSync)
        }
      },
    })).toThrow()
    vi.restoreAllMocks()
    expect(link).not.toBe('')
    atomicWrite(target, () => null)
    expect(fs.readFileSync(link, 'utf8')).toBe(ORIGINAL)
    expect(fs.readFileSync(target + PREMIGRATE.suffix, 'utf8')).toBe(ORIGINAL)
  })

  it.each(['before', 'during'] as const)('放回前或途中再写 D，B、D 都能取回 (%s)', (when) => {
    const swaps = insertWrites(when)
    expect(() => atomicWrite(target, () => OURS)).toThrow(HostConfigChangedError)
    vi.restoreAllMocks()
    expect(swaps()).toBe(when === 'before' ? 1 : 2)
    atomicWrite(target, () => null)
    expect(fs.readFileSync(target)).toEqual(Buffer.from(when === 'before' ? d : b))
    expectRetained(when === 'before' ? b : d)
  })

  it.each(['read', 'archive'])('放回时再写 D，第二次 %s 出错也保住两版', (fault) => {
    const swaps = insertWrites('during')
    const open = fs.openSync
    const read = fs.readFileSync
    let hit = false
    vi.spyOn(fs, 'readFileSync').mockImplementation(((file, options) => {
      if (fault === 'read' && swaps() === 2 && String(file).includes('.nomi-prev')) {
        hit = true
        throw Object.assign(new Error('io'), { code: 'EIO' })
      }
      return read(file, options)
    }) as typeof fs.readFileSync)
    vi.spyOn(fs, 'openSync').mockImplementation((file, flags, mode) => {
      if (fault === 'archive' && swaps() === 2 && String(file).includes('.nomi-conflict')) {
        hit = true
        throw Object.assign(new Error('io'), { code: 'EIO' })
      }
      return open(file, flags, mode)
    })
    expect(() => atomicWrite(target, () => OURS)).toThrow()
    vi.restoreAllMocks()
    expect(hit).toBe(true)
    atomicWrite(target, () => null)
    expect(fs.readFileSync(target)).toEqual(Buffer.from(b))
    expectRetained(d)
  })
})

describe('崩溃残渣', () => {
  it('写它的进程已经死了的临时文件 / 备份半成品在下次写时清掉；未知来源的 prev、活进程的、以及 .nomi-conflict 不动', () => {
    const dead = 2_147_483_000
    const deadNames = [`config.json.nomi-tmp.${dead}.0a1b2c3d`, `config.json.nomi-backup-premigrate.part.${dead}.0a1b2c3d`]
    const kept = [`config.json.nomi-prev.${dead}.0a1b2c3d`, `config.json.nomi-tmp.${process.pid}.0a1b2c3d`, `config.json.nomi-conflict.${dead}.0a1b2c3d`]
    for (const name of [...deadNames, ...kept]) fs.writeFileSync(path.join(dir, name), 'x')
    atomicWrite(target, () => OURS)
    for (const name of deadNames) expect(fs.existsSync(path.join(dir, name)), name).toBe(false)
    for (const name of kept) expect(fs.existsSync(path.join(dir, name)), name).toBe(true)
  })
})

/**
 * 两个独立进程跨越租约时长：A 拿锁、读完、写好临时文件后停住（卡在提交之前，模拟杀毒 / 云盘把一步拖过租约）；
 * B 等 A 的租约过期后回收锁、写入并提交；A 醒来时锁已不是自己的 → 必须在换名之前失败，B 的结果原样保留。
 */
const CHILD = `
const fs = require('node:fs')
const path = require('node:path')
const [role, source, target, flags] = process.argv.slice(2)
const { atomicWrite } = require(source)
const flag = (name) => path.join(flags, name)
const pause = new Int32Array(new SharedArrayBuffer(4))
function blockUntil(name) { while (!fs.existsSync(flag(name))) Atomics.wait(pause, 0, 0, 20) }
let result
try {
  if (role === 'A') {
    let paused = false
    atomicWrite(target, () => 'written-by-A', { beforeCommit: () => {
      if (paused) return
      paused = true
      fs.writeFileSync(flag('a-paused'), '1')
      blockUntil('b-done')
    } })
  } else {
    blockUntil('a-paused')
    atomicWrite(target, () => 'written-by-B')
    fs.writeFileSync(flag('b-done'), '1')
  }
  result = 'ok'
} catch (error) {
  result = error && error.constructor ? error.constructor.name : String(error)
}
process.stdout.write(JSON.stringify({ role, result }))
`

function runChild(role: 'A' | 'B', script: string, flags: string): Promise<{ role: string; result: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsxCli, script, role, hostConfigWriteSource, target, flags], {
      env: { ...process.env, NOMI_E2E: '', NOMI_SETTINGS_DIR: '', NOMI_HOST_LOCK_LEASE_MS: '1500', NOMI_HOST_LOCK_WAIT_MS: '20000' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk) => { out += String(chunk) })
    child.stderr.on('data', (chunk) => { err += String(chunk) })
    child.on('error', reject)
    child.on('exit', (code) => {
      try { resolve(JSON.parse(out)) } catch { reject(new Error(`child ${role} exited ${code}: ${out}\n${err}`)) }
    })
  })
}

describe('阻断 1：锁租约过期后，两个独立 Nomi 进程不会同时写同一个宿主文件', () => {
  it('A 卡在提交前超过租约、B 回收锁并写入：A 在换名之前因「锁丢了」失败，文件是 B 的', async () => {
    const flags = path.join(dir, 'flags')
    fs.mkdirSync(flags)
    const script = path.join(dir, 'child.cjs')
    fs.writeFileSync(script, CHILD)
    const [a, b] = await Promise.all([runChild('A', script, flags), runChild('B', script, flags)])
    expect(b).toEqual({ role: 'B', result: 'ok' })
    expect(a).toEqual({ role: 'A', result: HostConfigLockLostError.name })
    expect(fs.readFileSync(target, 'utf8')).toBe('written-by-B')
    expect(fs.readdirSync(dir).filter((n) => /\.nomi-(?:tmp|prev|conflict)/.test(n))).toEqual([])
  }, 60_000)
})

/**
 * 复盘 docs/plan/2026-10-10-mcp-migration-consent-and-leftovers-direction-check.md（V-1142b 发现）：
 * 真 App（Electron 43）里 Cursor 的 mcp.json 设成只读后迁移，换名 EPERM；每次共享冲突重试都新挂一个 .nomi-prev 硬链接，
 * 链接与目标共用只读属性，Electron 里删不掉（D:/v1142b-tmp 下实测留了 6 个 = 1 次 + 5 次重试）。
 * 修法：换名前先看可不可写（只读直接拒绝、不挂链接）；同一次提交只挂一个链接；收不走就留给下一次写时的锁内清扫。
 */
describe('失败路径不在宿主目录里留下 .nomi-prev 残留', () => {
  it.runIf(typeof process.getuid !== 'function' || process.getuid() !== 0)('目标只读：直接报只读，原文件不动，一个链接都不挂', () => {
    fs.chmodSync(target, 0o444)
    try {
      expect(() => atomicWrite(target, () => OURS)).toThrow(expect.objectContaining({ reason: 'config-read-only' }))
      expect(fs.readFileSync(target, 'utf8')).toBe(ORIGINAL)
      expect(fs.readdirSync(dir).filter((n) => /\.nomi-(?:prev|tmp)/.test(n))).toEqual([])
    } finally {
      fs.chmodSync(target, 0o666)
    }
  })

  it('换名一直失败、挂上的链接在本运行时删不掉（复刻 Electron）：同一次提交只留一个链接，下一次写时锁内清扫清掉', () => {
    const eperm = () => Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
    const realRename = fs.renameSync
    const realRm = fs.rmSync
    const linked: string[] = []
    const realLink = fs.linkSync
    vi.spyOn(fs, 'linkSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to).includes('.nomi-prev')) linked.push(String(to))
      return realLink(from, to)
    }) as typeof fs.linkSync)
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to) === target && String(from).includes('.nomi-tmp')) throw eperm()
      return realRename(from, to)
    }) as typeof fs.renameSync)
    vi.spyOn(fs, 'rmSync').mockImplementation(((file: fs.PathLike, options?: fs.RmOptions) => {
      if (String(file).includes('.nomi-prev')) throw eperm()
      return realRm(file, options)
    }) as typeof fs.rmSync)
    expect(() => atomicWrite(target, () => OURS)).toThrow()
    vi.restoreAllMocks()
    expect(linked).toHaveLength(1) // 重试只重试换名，不再每次新挂一个（原先 1+5 = 6 个）
    expect(fs.readFileSync(target, 'utf8')).toBe(ORIGINAL)
    expect(fs.readdirSync(dir).filter((n) => n.includes('.nomi-prev'))).toHaveLength(1)
    atomicWrite(target, () => OURS) // 下一次写：只收回本进程已知且仍指向目标的冗余链接
    expect(fs.readdirSync(dir).filter((n) => n.includes('.nomi-prev'))).toEqual([])
    expect(fs.readFileSync(target, 'utf8')).toBe(OURS)
  })

  it('换名撞上短暂的共享冲突后成功：全程只挂一个链接，结束时一个不剩', () => {
    const realRename = fs.renameSync
    let failures = 2
    const linked: string[] = []
    const realLink = fs.linkSync
    vi.spyOn(fs, 'linkSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to).includes('.nomi-prev')) linked.push(String(to))
      return realLink(from, to)
    }) as typeof fs.linkSync)
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to) === target && String(from).includes('.nomi-tmp') && failures > 0) {
        failures -= 1
        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      }
      return realRename(from, to)
    }) as typeof fs.renameSync)
    atomicWrite(target, () => OURS)
    expect(linked).toHaveLength(1)
    expect(fs.readFileSync(target, 'utf8')).toBe(OURS)
    expect(fs.readdirSync(dir).filter((n) => /\.nomi-(?:prev|tmp)/.test(n))).toEqual([])
  })
})
