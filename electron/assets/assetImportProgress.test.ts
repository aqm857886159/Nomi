import childProcess, { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./assetEvents', () => ({ broadcastAssetImportProgress: vi.fn(async () => {}) }))

import { readAssetHeader } from './assetBytes'
import { broadcastAssetImportProgress } from './assetEvents'
import { copyFileWithProgress, createAssetImportProgressReporter } from './assetImportProgress'

const realExecFile = childProcess.execFile
function mockDarwinCp(handler: (args: readonly string[]) => Error | null) {
  return vi.spyOn(childProcess, 'execFile').mockImplementation(((file: string, args: unknown, options: unknown, callback: unknown) => {
    const cb = (typeof options === 'function' ? options : callback) as ((err: Error | null, stdout: string, stderr: string) => void) | undefined
    if (file === '/bin/cp' && Array.isArray(args)) {
      const err = handler(args as string[])
      if (err) {
        cb?.(err, '', '')
        return {} as childProcess.ChildProcess
      }
    }
    return (realExecFile as (...params: unknown[]) => childProcess.ChildProcess)(file, args, options, callback)
  }) as typeof childProcess.execFile)
}

const workdirs: string[] = []
function workdir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-import-progress-'))
  workdirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of workdirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  vi.mocked(broadcastAssetImportProgress).mockClear()
})

it('无节点请求只给原发起方真实阶段比例，晚到的封面不重置进度、不泄漏原生地址', () => {
  const send = vi.fn()
  const reporter = createAssetImportProgressReporter({
    projectId: 'p', nodeId: '', totalBytes: 4096, requestProgress: { requestId: 'pick-A', send },
  })
  reporter.announce()
  reporter.report(128, 512)
  reporter.report(512, 512)
  reporter.finalize()
  reporter.convert(0.4)
  reporter.convert(0.1)
  reporter.setPreviewUrl('file:///private/clip.mov')
  reporter.setPreviewUrl('data:image/jpeg;base64,AA==')
  reporter.setPreviewUrl('data:image/jpeg;base64,AQ==')
  reporter.finalize()
  const base = { projectId: 'p', nodeId: '', requestId: 'pick-A', totalBytes: 4096 }
  expect(send.mock.calls.map(([event]) => event)).toEqual([
    { ...base, phase: 'preparing' },
    { ...base, phase: 'copying', ratio: 0.25 },
    { ...base, phase: 'copying', ratio: 1 },
    { ...base, phase: 'finalizing' },
    { ...base, phase: 'converting', ratio: 0.4 },
    { ...base, phase: 'converting', ratio: 0.4, previewUrl: 'data:image/jpeg;base64,AA==' },
    { ...base, phase: 'finalizing' },
  ])
  expect(broadcastAssetImportProgress).not.toHaveBeenCalled()
})

describe('本机素材只读普通原件', () => {
  it('目录和特殊文件不应进入打开步骤，软链也不借目标的身份准入', async () => {
    const dir = workdir()
    const candidates = [dir]
    if (process.platform !== 'win32') {
      const pipe = path.join(dir, 'clip.mp4')
      const alias = path.join(dir, 'phone.heic')
      const photo = path.join(dir, 'photo.heic')
      fs.writeFileSync(photo, 'outside selection')
      fs.symlinkSync(photo, alias)
      execFileSync('mkfifo', [pipe])
      candidates.push(pipe, alias, '/dev/null')
    }
    // 旧实现也须能安全失败，绝不让一条坏用例把线程池堵住。
    const opened = vi.spyOn(fs.promises, 'open').mockRejectedValue(new Error('unexpected source open'))
    try {
      for (const file of candidates) await expect(readAssetHeader(file)).rejects.toThrow()
      expect(opened).not.toHaveBeenCalled()
    } finally { opened.mockRestore() }
  })

  it('在检查和打开之间换件也不读，新目录项归用户', async () => {
    const dir = workdir()
    const selected = path.join(dir, 'clip.mp4')
    const original = path.join(dir, 'original')
    fs.writeFileSync(selected, 'picked')
    const open = fs.promises.open
    const opened = vi.spyOn(fs.promises, 'open').mockImplementationOnce(async (file, flags, mode) => {
      fs.renameSync(selected, original)
      if (process.platform === 'win32') fs.writeFileSync(selected, 'second')
      else {
        execFileSync('mkfifo', [selected])
        // 这个条件在调用系统 open 之前判断，保护红测本身。
        if (!(Number(flags) & fs.constants.O_NONBLOCK)) throw new Error('blocking open')
      }
      return open(file, flags, mode)
    })
    try {
      await expect(readAssetHeader(selected)).rejects.toThrow('source file is unavailable')
      expect(opened).toHaveBeenCalledOnce()
      expect(fs.readFileSync(original, 'utf8')).toBe('picked')
      if (process.platform === 'win32') expect(fs.readFileSync(selected, 'utf8')).toBe('second')
      else expect(fs.lstatSync(selected).isFIFO()).toBe(true)
    } finally { opened.mockRestore() }
  })

  it.each(['EINVAL', 'EPERM'])('克隆不支持 %s 时仍能读只读源且不覆盖已有目标', async code => {
    const dir = workdir()
    const source = path.join(dir, 'source.bin')
    const target = path.join(dir, 'snapshot')
    fs.writeFileSync(source, 'original')
    fs.chmodSync(source, 0o444)
    const clone = process.platform === 'darwin'
      ? mockDarwinCp(() => Object.assign(new Error(code), { code }))
      : vi.spyOn(fs.promises, 'copyFile').mockRejectedValue(Object.assign(new Error(code), { code }))
    const sent = vi.fn()
    try {
      await copyFileWithProgress(source, target, sent)
      expect(sent).toHaveBeenLastCalledWith(8, 8)
      expect(fs.readFileSync(target, 'utf8')).toBe('original')
      fs.writeFileSync(target, 'keep')
      await expect(copyFileWithProgress(source, target, sent)).rejects.toMatchObject({ code: 'EEXIST' })
      expect(fs.readFileSync(target, 'utf8')).toBe('keep')
      expect(fs.readFileSync(source, 'utf8')).toBe('original')
    } finally {
      clone.mockRestore()
      fs.chmodSync(source, 0o600)
    }
  })

  it('已核验的原件缺少克隆入口时，从同一打开句柄流式复制', async () => {
    const dir = workdir()
    const source = path.join(dir, 'source.bin')
    const target = path.join(dir, 'snapshot')
    fs.writeFileSync(source, 'picked')
    const expected = fs.lstatSync(source, { bigint: true })
    const opened = vi.spyOn(fs.promises, 'open')
    const missing = Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    const unsupported = Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' })
    const swapSource = () => {
      fs.renameSync(source, path.join(dir, 'original'))
      fs.writeFileSync(source, 'swapped')
    }
    let cpCalls = 0
    const clone = process.platform === 'darwin'
      ? mockDarwinCp(() => {
        cpCalls += 1
        if (cpCalls === 2) swapSource()
        return unsupported
      })
      : vi.spyOn(fs.promises, 'copyFile')
        .mockRejectedValueOnce(missing)
        .mockImplementationOnce(async () => { swapSource(); throw missing })
    try {
      await copyFileWithProgress(source, target, undefined, undefined, undefined, expected)
      if (process.platform === 'darwin') expect(cpCalls).toBe(1)
      else expect(clone).toHaveBeenCalledOnce()
      expect(opened).toHaveBeenCalledOnce()
      expect(fs.readFileSync(target, 'utf8')).toBe('picked')
      expect(fs.readFileSync(source, 'utf8')).toBe('picked')
      const second = path.join(dir, 'second')
      await expect(copyFileWithProgress(source, second, undefined, undefined, undefined, expected))
        .rejects.toThrow('source file is unavailable')
      if (process.platform !== 'darwin') expect(fs.existsSync(second)).toBe(false)
      expect(fs.readFileSync(source, 'utf8')).toBe('swapped')
    } finally {
      clone.mockRestore()
      opened.mockRestore()
    }
  })

  it.each(['EEXIST', 'ENOENT', 'ENOSPC'])('克隆失败 %s 时保留原错，不另开写流', async code => {
    const dir = workdir()
    const source = path.join(dir, 'source.bin')
    const target = path.join(dir, 'snapshot')
    fs.writeFileSync(source, 'original')
    const failure = Object.assign(new Error(code), { code })
    const clone = process.platform === 'darwin'
      ? mockDarwinCp(() => failure)
      : vi.spyOn(fs.promises, 'copyFile').mockRejectedValueOnce(failure)
    try {
      await expect(copyFileWithProgress(source, target, () => undefined)).rejects.toBe(failure)
      expect(fs.existsSync(target)).toBe(false)
    } finally { clone.mockRestore() }
  })
})

describe('拷贝流上报的字节就是渐显的进度', () => {
  it('字节单调递增、最后一条正好是总字节，拷出来的内容逐字相同', async () => {
    const dir = workdir()
    const source = path.join(dir, 'source.bin')
    const target = path.join(dir, 'target.bin')
    const bytes = Buffer.alloc(512 * 1024, 7)
    fs.writeFileSync(source, bytes)
    const seen: number[] = []
    await copyFileWithProgress(source, target, (copied, total) => {
      expect(total).toBe(bytes.byteLength)
      seen.push(copied)
    })
    expect(seen.length).toBeGreaterThan(1)
    expect([...seen].sort((a, b) => a - b)).toEqual(seen)
    expect(seen.at(-1)).toBe(bytes.byteLength)
    expect(fs.readFileSync(target).equals(bytes)).toBe(true)
  })

  it('既有目标不覆盖，即使目标就是原件', async () => {
    const dir = workdir()
    const source = path.join(dir, 'source.bin')
    const target = path.join(dir, 'target.bin')
    fs.writeFileSync(source, 'original')
    fs.writeFileSync(target, 'keep')
    await expect(copyFileWithProgress(source, target)).rejects.toMatchObject({ code: 'EEXIST' })
    await expect(copyFileWithProgress(source, source, () => {})).rejects.toMatchObject({ code: 'EEXIST' })
    expect(fs.readFileSync(source, 'utf8')).toBe('original')
    expect(fs.readFileSync(target, 'utf8')).toBe('keep')
  })

  it('同盘 200 MB 文件真克隆不占新空间，修改副本不改原件', async () => {
    const dir = workdir()
    const source = path.join(dir, 'source-200m.bin')
    const target = path.join(dir, 'target-200m.bin')
    const totalBytes = 200 * 1024 * 1024
    const chunk = Buffer.alloc(1024 * 1024, 0x5a)
    const fh = fs.openSync(source, 'w')
    try {
      for (let i = 0; i < 200; i += 1) fs.writeSync(fh, chunk)
      fs.fsyncSync(fh)
    } finally {
      fs.closeSync(fh)
    }
    const expected = fs.lstatSync(source, { bigint: true })
    const availBytes = () => {
      const statfs = fs.statfsSync(dir)
      return Number(statfs.bavail) * Number(statfs.bsize)
    }
    const seen: number[] = []
    const before = availBytes()
    await copyFileWithProgress(source, target, (copied, total) => {
      expect(total).toBe(totalBytes)
      seen.push(copied)
    }, undefined, undefined, expected)
    const after = availBytes()
    expect(fs.statSync(target).size).toBe(totalBytes)
    expect(seen[0]).toBe(0)
    expect(seen.at(-1)).toBe(totalBytes)
    if (process.platform === 'darwin') {
      // APFS 写时复制几乎不占新空间（实测 ~0 MB，留 20 MB 给系统后台写入抖动）。
      expect(before - after).toBeLessThan(20 * 1024 * 1024)
    }
    // 写入副本头字节不改变原件（真写时复制，不是硬链接）。
    const wfh = fs.openSync(target, 'r+')
    try {
      fs.writeSync(wfh, Buffer.from('MODIFIED'), 0, 8, 0)
    } finally {
      fs.closeSync(wfh)
    }
    const head = Buffer.alloc(8)
    const rfh = fs.openSync(source, 'r')
    try {
      fs.readSync(rfh, head, 0, 8, 0)
    } finally {
      fs.closeSync(rfh)
    }
    expect(head.equals(Buffer.alloc(8, 0x5a))).toBe(true)
  })

  it.each(['uchg', 'uappnd'])('访达锁定、只许追加的原件（chflags %s）导入后副本可写可删、原件仍锁着、不留 .nomi-clone- 残留', async (flag) => {
    if (process.platform !== 'darwin') return
    const dir = workdir()
    const source = path.join(dir, 'locked-source.bin')
    const target = path.join(dir, 'imported.bin')
    const payload = Buffer.from('locked-by-finder-payload')
    fs.writeFileSync(source, payload)
    execFileSync('/usr/bin/chflags', ['-h', '--', flag, source])
    try {
      const expected = fs.lstatSync(source, { bigint: true })
      await copyFileWithProgress(source, target, () => {}, undefined, undefined, expected)
      expect(fs.readFileSync(target).equals(payload)).toBe(true)
      // 副本可写可删
      fs.appendFileSync(target, '!')
      fs.unlinkSync(target)
      expect(fs.existsSync(target)).toBe(false)
      // 原件仍锁着且字节未变
      const flags = execFileSync('/usr/bin/stat', ['-f', '%Sf', source], { encoding: 'utf8' }).trim()
      expect(flags).toContain(flag)
      expect(fs.readFileSync(source).equals(payload)).toBe(true)
      // 目录里不留任何 .nomi-clone- 残留
      expect(fs.readdirSync(dir).filter((name) => name.startsWith('.nomi-clone-'))).toEqual([])
    } finally {
      execFileSync('/usr/bin/chflags', ['-h', '--', `no${flag}`, source])
      for (const name of fs.readdirSync(dir)) {
        if (name.startsWith('.nomi-clone-')) {
          try { execFileSync('/usr/bin/chflags', ['-h', '--', `no${flag}`, path.join(dir, name)]) } catch (error) { void error }
        }
      }
    }
  })

  it('克隆那一刻原件被换成软链：不改软链指着的文件，也不落目标', async () => {
    if (process.platform !== 'darwin') return
    const dir = workdir()
    const [source, target, other] = ['source.bin', 'imported.bin', 'other.bin'].map((name) => path.join(dir, name))
    fs.writeFileSync(source, 'picked')
    fs.writeFileSync(other, 'not-picked', { mode: 0o644 })
    const clone = mockDarwinCp(() => { fs.unlinkSync(source); fs.symlinkSync(other, source); return null })
    try {
      await expect(copyFileWithProgress(source, target, () => {})).rejects.toThrow('source file is unavailable')
      expect(fs.statSync(other).mode & 0o777).toBe(0o644)
      expect(fs.readdirSync(dir).sort()).toEqual(['other.bin', 'source.bin'])
    } finally {
      clone.mockRestore()
    }
  })

  it('克隆完成、link 之前被取消时，目标不落地且目录里不留 .nomi-clone- 残留', async () => {
    if (process.platform !== 'darwin') return
    const dir = workdir()
    const source = path.join(dir, 'source.bin')
    const target = path.join(dir, 'cancelled.bin')
    fs.writeFileSync(source, 'cancel-before-link')
    const controller = new AbortController()
    const realChmod = fs.promises.chmod
    const chmod = vi.spyOn(fs.promises, 'chmod').mockImplementationOnce(async (file, mode) => {
      await realChmod(file, mode)
      controller.abort(new Error('user-cancelled'))
    })
    try {
      await expect(copyFileWithProgress(source, target, () => {}, controller.signal)).rejects.toThrow('user-cancelled')
      expect(fs.existsSync(target)).toBe(false)
      expect(fs.readdirSync(dir).filter((name) => name.startsWith('.nomi-clone-'))).toEqual([])
    } finally {
      chmod.mockRestore()
    }
  })

  it('cp 退出码为数字 1 时退回流式复制，内容完整且无 .nomi-clone- 残留', async () => {
    if (process.platform !== 'darwin') return
    const dir = workdir()
    const source = path.join(dir, 'source.bin')
    const target = path.join(dir, 'fallback.bin')
    const payload = Buffer.from('stream-fallback-after-cp-exit-1')
    fs.writeFileSync(source, payload)
    const cpExit1 = Object.assign(new Error('Command failed: /bin/cp'), { code: 1 })
    const clone = mockDarwinCp(() => cpExit1)
    const sent = vi.fn()
    try {
      await copyFileWithProgress(source, target, sent)
      expect(fs.readFileSync(target).equals(payload)).toBe(true)
      expect(sent).toHaveBeenLastCalledWith(payload.byteLength, payload.byteLength)
      expect(fs.readdirSync(dir).filter((name) => name.startsWith('.nomi-clone-'))).toEqual([])
    } finally {
      clone.mockRestore()
    }
  })

  it('文件在复制中继续增长时，超出限制的块不交给写端', async () => {
    const dir = workdir()
    const source = path.join(dir, 'live.bin')
    const target = path.join(dir, 'snapshot')
    const original = 1024 * 1024
    fs.writeFileSync(source, Buffer.alloc(original))
    const progress = vi.fn()
    progress.mockImplementationOnce(() => fs.appendFileSync(source, Buffer.alloc(original)))
    const stop = new Error('stop-before-write')
    await expect(copyFileWithProgress(source, target, progress, undefined, size => {
      if (size > original) throw stop
    })).rejects.toBe(stop)
    expect(fs.statSync(source).size).toBe(2 * original)
    expect(fs.statSync(target).size).toBeLessThanOrEqual(original)
    expect(progress.mock.calls.every(([bytes, total]) => bytes < total)).toBe(true)
  })

  it('没有 onProgress 的调用方不绕流，拷贝行为不变', async () => {
    const dir = workdir()
    const source = path.join(dir, 'source.bin')
    const target = path.join(dir, 'target.bin')
    fs.writeFileSync(source, 'plain')
    await copyFileWithProgress(source, target)
    expect(fs.readFileSync(target, 'utf8')).toBe('plain')
  })
})

describe('进度上报器', () => {
  it('拷贝还没开始就先广播一次 0 + 预览 URL，让节点立刻有一帧可显', () => {
    const reporter = createAssetImportProgressReporter({ projectId: 'p1', nodeId: 'n1', totalBytes: 1_000, previewUrl: 'nomi-local://p1/x.preview.jpg' })
    reporter.announce()
    expect(broadcastAssetImportProgress).toHaveBeenCalledWith({
      projectId: 'p1', nodeId: 'n1', copiedBytes: 0, totalBytes: 1_000, phase: 'preparing', previewUrl: 'nomi-local://p1/x.preview.jpg',
    })
  })

  // W-08：拷完之后还有哈希/落库/认领预览，1.3 GB 真素材上实测约 5 秒。
  // 那一段此前显示「100%」，和卡死长得一模一样——现在它有自己的阶段。
  it('字节搬完之后还有一段收尾，它有自己的阶段而不是停在 100%', () => {
    const reporter = createAssetImportProgressReporter({ projectId: 'p1', nodeId: 'n1', totalBytes: 1_000 })
    reporter.announce()
    reporter.report(1_000, 1_000)
    reporter.finalize()
    const payloads = vi.mocked(broadcastAssetImportProgress).mock.calls.map(([payload]) => payload)
    expect(payloads[0]?.phase).toBe('preparing')
    expect(payloads.some((payload) => payload.phase === 'copying')).toBe(true)
    const last = payloads.at(-1)
    expect(last?.phase).toBe('finalizing')
    // 收尾不把比例往回拨：马赛克已经长满了，退回去等于告诉用户「刚才那些白干了」。
    expect(last?.copiedBytes).toBe(1_000)
  })

  it('转换格式阶段用转码比例投影到同一条 localization 事件', () => {
    const reporter = createAssetImportProgressReporter({ projectId: 'p1', nodeId: 'n-convert', totalBytes: 1_000 })
    reporter.announce()
    // 原件先进入暂存，随后才有转换。原件拷贝完成不能吞掉转换进度。
    reporter.report(1_000, 1_000)
    reporter.finalize()
    reporter.convert(0)
    expect(vi.mocked(broadcastAssetImportProgress).mock.calls.at(-1)?.[0]).toMatchObject({ phase: 'converting', copiedBytes: 0 })
    reporter.convert(0.35)
    reporter.convert(0.1)
    reporter.convert(0.8)
    const payloads = vi.mocked(broadcastAssetImportProgress).mock.calls.map(([payload]) => payload)
    expect(payloads.at(-2)).toMatchObject({ phase: 'converting', copiedBytes: 350, totalBytes: 1_000 })
    expect(payloads.at(-1)).toMatchObject({ phase: 'converting', copiedBytes: 800, totalBytes: 1_000 })
  })

  it('中途按节流丢掉密集事件，但 100% 那条无条件送达', () => {
    const reporter = createAssetImportProgressReporter({ projectId: 'p1', nodeId: 'n1', totalBytes: 1_000 })
    reporter.announce()
    for (let copied = 1; copied < 1_000; copied += 1) reporter.report(copied, 1_000)
    reporter.report(1_000, 1_000)
    const calls = vi.mocked(broadcastAssetImportProgress).mock.calls.map(([payload]) => payload.copiedBytes)
    expect(calls.length).toBeLessThan(10)
    expect(calls.at(-1)).toBe(1_000)
  })

  it('视频先转码再拷贝时，标签仍然报**用户选的那个文件**的大小，不跳成中间件的大小', () => {
    // 325.7 MB 的源 → 归一化出 68.1 MB 的可播 MP4 → 拷的是后者。
    const reporter = createAssetImportProgressReporter({ projectId: 'p1', nodeId: 'n1', totalBytes: 341_510_929 })
    reporter.announce()
    reporter.report(71_400_000, 71_400_000)
    const payloads = vi.mocked(broadcastAssetImportProgress).mock.calls.map(([payload]) => payload)
    expect(payloads.every((payload) => payload.totalBytes === 341_510_929)).toBe(true)
    expect(payloads.at(-1)?.copiedBytes).toBe(341_510_929)
  })

  it('复制开始前就绪的预览不会再发一次 preparing', () => {
    const reporter = createAssetImportProgressReporter({ projectId: 'p1', nodeId: 'clip', totalBytes: 1_000 })
    reporter.announce()
    reporter.setPreviewUrl('nomi-local://p1/clip.preview.jpg')
    const phases = vi.mocked(broadcastAssetImportProgress).mock.calls.map(([event]) => event.phase)
    expect(phases).toEqual(['preparing', 'copying'])
  })

  it('预览迟到时补发的那条不把比例往回拨', () => {
    const reporter = createAssetImportProgressReporter({ projectId: 'p1', nodeId: 'n1', totalBytes: 1_000 })
    reporter.announce()
    reporter.report(1_000, 1_000)
    reporter.setPreviewUrl('nomi-local://p1/late.preview.jpg')
    const last = vi.mocked(broadcastAssetImportProgress).mock.calls.at(-1)?.[0]
    expect(last?.copiedBytes).toBe(1_000)
    expect(last?.previewUrl).toBe('nomi-local://p1/late.preview.jpg')
    reporter.finalize()
    expect(vi.mocked(broadcastAssetImportProgress).mock.calls.at(-1)?.[0]).not.toHaveProperty('previewUrl')
  })
})
