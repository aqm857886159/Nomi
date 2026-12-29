import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
vi.mock('../../desktop/rendererLog', () => ({ logRendererWarn: vi.fn(), logRendererError: vi.fn(), logRendererInfo: vi.fn() }))

import { getDesktopBridge } from '../../desktop/bridge'
import type { DesktopBridge } from '../../desktop/bridge'
import { projectSaveRequestSchema, type ProjectRenameReceipt } from '../../../electron/shared/contracts/projectSave'
import { normalizeSummary, quarantineOfRecord } from './projectNormalize'
import { openLocalProject, readLocalProjectAsync, renameLocalProject, saveProjectRecord, takeQuarantineNotice } from './projectRepository'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import { quarantineWriteResult } from '../../../electron/projects/projectQuarantine'

/**
 * 「一项不合格不丢作品」的盘上证明：真目录 + 主进程真的隔离区写函数（含 IPC 包络），IPC 用 structuredClone 模拟。
 * 设计卡 ★9 A3 / A5，以及第 2 轮独立验收找到的三条路：列表页改名、一次超过 20 项、隔离区写一半 / 排在项目文件之后。
 */
let dir = ''
let projectN = 0
let projectId = ''
const file = () => path.join(dir, 'project.json')
const qdir = () => path.join(dir, '.nomi', 'quarantine')
const readDisk = () => JSON.parse(fs.readFileSync(file(), 'utf8'))
const qbodies = () => (fs.existsSync(qdir()) ? fs.readdirSync(qdir()).map(name => fs.readFileSync(path.join(qdir(), name), 'utf8')) : [])

function installBridge() {
  const read = () => (fs.existsSync(file()) ? JSON.parse(fs.readFileSync(file(), 'utf8')) : null)
  const order: string[] = []
  const save = vi.fn(async (id: string, input: unknown) => {
    const [, command] = projectSaveRequestSchema.parse([id, structuredClone(input)])
    const previous = read()
    if (!previous || previous.id !== id) throw new Error('Missing project')
    if (command.kind === 'viewports') throw new Error('Invalid view reached the writer')
    if (command.kind === 'content' && command.baseRevision !== previous.revision) throw new Error('project_binding_stale')
    if (command.kind === 'rename') {
      expect(command.expectedRootPath).toBe(dir)
      expect(command.expectedName).toBe(previous.name)
      expect(command.expectedBinding).toEqual({
        projectId: id, immutableProjectUuid: previous.immutableProjectUuid, projectGeneration: previous.projectGeneration,
      })
    }
    const change = command.kind === 'rename' ? { name: command.nextName } : { payload: command.payload }
    const next = { ...previous, ...change, revision: previous.revision + 1, updatedAt: Date.now(), savedAt: Date.now() }
    order.push('project.json')
    const tmp = file() + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(next))
    fs.renameSync(tmp, file())
    if (command.kind === 'content') return { ok: true, value: read() }
    const receipt: ProjectRenameReceipt = {
      kind: 'rename', id, operationId: command.operationId, expectedBinding: command.expectedBinding!,
      previousName: previous.name, name: next.name, parentRevision: previous.revision, revision: next.revision,
      updatedAt: next.updatedAt, savedAt: next.savedAt, lastKnownRootPath: dir,
      fingerprint: createHash('sha256').update(fs.readFileSync(file())).digest('hex'),
    }
    return { ok: true, value: receipt }
  })
  const quarantineWrite = vi.fn(async (_id: string, items: unknown) => {
    order.push('quarantine')
    return quarantineWriteResult(dir, structuredClone(items))
  })
  vi.mocked(getDesktopBridge).mockReturnValue({ projects: { save, quarantineWrite, readAsync: vi.fn(async () => read()), read: vi.fn(() => read()) } } as unknown as DesktopBridge)
  return { save, quarantineWrite, order }
}

const base = createDefaultWorkbenchProjectPayload()
const documentId = base.activeDocumentId!
const shot = (prompt: string) => ({ index: 1, durationSec: 3, anchorIds: [], prompt })
const design = (id: string, title: string, prompt: string, over: Record<string, unknown> = {}) => ({
  id, documentId, title, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1,
  plan: { title: 'p', anchors: [], shots: [shot(prompt)] }, ...over,
})
const withDesigns = (list: unknown[]) => ({ ...base, storyboardDesignsByDocumentId: { [documentId]: list } })
const record = (payload: unknown, revision = 1) => ({ id: projectId, name: 'P', createdAt: 1, updatedAt: 1, revision, version: 1, payload })
const designIdsOnDisk = () => ((readDisk().payload.storyboardDesignsByDocumentId?.[documentId] ?? []) as Array<{ id: string }>).map(d => d.id)
// Windows 的目录只读标志不拦截新建子文件。只在本例刚创建的临时目录禁写文件，不继承给子项。
let locked = false
function setQuarantineLocked(deny: boolean) {
  const target = qdir()
  if (process.platform === 'win32') {
    const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe')
    const args = deny ? ['/deny', '*S-1-1-0:(WD)'] : ['/remove:d', '*S-1-1-0']
    execFileSync(exe, [target, ...args], { windowsHide: true })
  } else {
    fs.chmodSync(target, deny ? 0o500 : 0o755)
  }
  locked = deny
}
function lockQuarantine() {
  fs.mkdirSync(qdir(), { recursive: true })
  setQuarantineLocked(true)
  expect(() => fs.writeFileSync(path.join(qdir(), 'must-fail'), '', { flag: 'wx' })).toThrow(/EACCES|EPERM/)
}
function unlockQuarantine() {
  if (locked) setQuarantineLocked(false)
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-no-lost-work-'))
  projectN += 1
  projectId = `p${projectN}` // 每条用新 id：模块里「欠着 / 没说过」按项目 id 记
  vi.mocked(getDesktopBridge).mockReset()
})
afterEach(() => {
  unlockQuarantine()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('saving with one unsavable item', () => {
  it('saves the canvas change, revision+1, and keeps the raw item in quarantine — quarantine is written BEFORE project.json', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(withDesigns([design('good', 'G', 'G')]), 4)))
    const { order } = installBridge()
    const nodes = [{ id: 'n1', kind: 'image', title: 'new', position: { x: 0, y: 0 } }]
    const previousRecord = (await readLocalProjectAsync(projectId))!
    const saved = await saveProjectRecord(projectId, { ...withDesigns([design('good', 'G', 'G'), design('bad', '私有标题', 'NEW-BAD', { status: 'x' })]), generationCanvas: { ...base.generationCanvas, nodes } } as never, undefined, { previousRecord })
    expect(readDisk().revision).toBe(5)
    expect(readDisk().payload.generationCanvas.nodes).toEqual(nodes)
    expect(designIdsOnDisk()).toEqual(['good'])
    expect(qbodies().some(b => b.includes('NEW-BAD'))).toBe(true)
    expect(order).toEqual(['quarantine', 'project.json'])
    expect(quarantineOfRecord(saved)).toHaveLength(1)
  })

  it('quarantines a corrupt close-time view and leaves the prior project untouched', async () => {
    const shots = { zoom: 0.8, offset: { x: -60, y: 40 } }
    fs.writeFileSync(file(), JSON.stringify(record({ ...base, categoryViewports: { shots } })))
    const { save } = installBridge()
    const previousRecord = (await readLocalProjectAsync(projectId))!
    const invalid = { ...base, categoryViewports: { shots: { ...shots, zoom: -1 } } }
    await saveProjectRecord(projectId, invalid, undefined, { previousRecord, viewportsOnly: true })
    expect(save).not.toHaveBeenCalled()
    expect(readDisk().payload.categoryViewports).toEqual({ shots })
    expect(qbodies()).toHaveLength(1)
    expect(takeQuarantineNotice(projectId)[0]?.item).toMatchObject({ container: 'categoryViewports', keptPreviousVersion: true })
  })

  it('a project with nothing wrong never touches quarantine', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(base)))
    const { quarantineWrite } = installBridge()
    const previousRecord = (await readLocalProjectAsync(projectId))!
    await saveProjectRecord(projectId, base, undefined, { previousRecord })
    expect(quarantineWrite).not.toHaveBeenCalled()
  })

  it('quarantine cannot be written (EPERM) → this save does not overwrite project.json, and says why', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(withDesigns([design('good', 'G', 'G')]), 4)))
    installBridge()
    lockQuarantine()
    const before = fs.readFileSync(file(), 'utf8')
    const previousRecord = (await readLocalProjectAsync(projectId))!
    const error = await saveProjectRecord(projectId, withDesigns([design('good', 'G', 'G'), design('bad', 'B', 'NEW-BAD', { status: 'x' })]) as never, undefined, { previousRecord }).then(() => null, (e: unknown) => e)
    expect((error as { reason?: { kind?: string } })?.reason?.kind).toBe('write-denied')
    expect(fs.readFileSync(file(), 'utf8')).toBe(before)
    // 杀毒放手后下一次保存照常：内容进隔离区，项目文件才写。
    unlockQuarantine()
    await saveProjectRecord(projectId, withDesigns([design('good', 'G', 'G'), design('bad', 'B', 'NEW-BAD', { status: 'x' })]) as never, undefined, { previousRecord })
    expect(qbodies().some(b => b.includes('NEW-BAD'))).toBe(true)
  })

  it('the same unsavable content is announced once, not on every autosave; changed content is announced again', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(withDesigns([]))))
    installBridge()
    const bad = (prompt: string) => withDesigns([design('bad', 'B', prompt, { status: 'x' })]) as never
    let previousRecord = (await readLocalProjectAsync(projectId))!
    previousRecord = await saveProjectRecord(projectId, bad('v1'), undefined, { previousRecord })
    expect(takeQuarantineNotice(projectId)).toHaveLength(1)
    previousRecord = await saveProjectRecord(projectId, bad('v1'), undefined, { previousRecord })
    previousRecord = await saveProjectRecord(projectId, bad('v1'), undefined, { previousRecord })
    expect(takeQuarantineNotice(projectId)).toEqual([])
    await saveProjectRecord(projectId, bad('v2'), undefined, { previousRecord })
    expect(takeQuarantineNotice(projectId).map(n => n.origin)).toEqual(['save'])
  })
})

describe('opening reads the disk only through the registered opening', () => {
  it('normalizes and quarantines what that read returned', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(withDesigns([design('good', 'G', 'G'), design('bad', 'B', 'OLD-BAD', { status: 'x' })]))))
    installBridge()
    const readProject = vi.fn(async () => ({ record: readDisk() }))
    const opened = await openLocalProject(projectId, { readProject })
    expect(readProject).toHaveBeenCalledExactlyOnceWith(projectId)
    expect(opened?.payload.storyboardDesignsByDocumentId?.[documentId]?.map(item => item.id)).toEqual(['good'])
    expect(qbodies().some(b => b.includes('OLD-BAD'))).toBe(true)
  })

  it('an opening that was never registered with main cannot reach the file by another way', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(base)))
    installBridge()
    await expect(openLocalProject(projectId, { readProject: async () => null })).rejects.toMatchObject({ code: 'surface_port_unavailable' })
    const { projects } = vi.mocked(getDesktopBridge)()!
    expect(projects.read).not.toHaveBeenCalled()
    expect(projects.readAsync).not.toHaveBeenCalled()
  })

  it('a project that is not there opens as nothing', async () => {
    installBridge()
    await expect(openLocalProject(projectId, { readProject: async () => ({ record: null }) })).resolves.toBeNull()
  })
})

describe('opening a project whose script is not in a shape this version knows', () => {
  const LINE = '林岚不敢回头，雨越下越大。'
  const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
  const withScript = (contentJson: unknown) => ({ ...base, workbenchDocuments: [{ id: documentId, version: 1, title: '雨夜', contentJson, updatedAt: 1 }] })
  const later = withScript({ schema: 'later/2', blocks: [{ text: LINE }] })
  const mixed = withScript({ type: 'doc', content: [paragraph('第一场'), { type: 'addedLater', attrs: { caption: LINE } }] })
  /** 创作者打开后打了几个字，自动保存把整份写回去。 */
  const typeAndSave = async (opened: Awaited<ReturnType<typeof readLocalProjectAsync>>) => {
    const [script] = opened!.payload.workbenchDocuments!
    const { content } = script.contentJson as { content: unknown[] }
    await saveProjectRecord(projectId, { ...opened!.payload, workbenchDocuments: [{ ...script, contentJson: { type: 'doc', content: [...content, paragraph('打开后加的')] } }] }, undefined, { previousRecord: opened! })
  }

  it.each([['the whole script', later, 'document'], ['one block in it', mixed, 'documentPart']] as const)(
    '%s: it is kept as it was and announced before anything is saved over it, once', async (_label, payload, container) => {
      fs.writeFileSync(file(), JSON.stringify(record(payload)))
      installBridge()
      const opened = await readLocalProjectAsync(projectId)
      expect(takeQuarantineNotice(projectId).map(({ origin, item }) => [origin, item.container, item.title])).toEqual([['open', container, '雨夜']])
      await typeAndSave(opened)
      expect(JSON.stringify(readDisk().payload.workbenchDocuments)).toContain('打开后加的')
      // 之后再打开、再保存：同一份不重复留，也不再说。
      await typeAndSave(await readLocalProjectAsync(projectId))
      expect(qbodies().map((body) => JSON.parse(body).raw)).toEqual(payload.workbenchDocuments)
      expect(takeQuarantineNotice(projectId)).toEqual([])
    })

  it('the copy cannot be written → the save does not go over the script', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(later)))
    installBridge()
    lockQuarantine()
    const opened = await readLocalProjectAsync(projectId)
    await expect(typeAndSave(opened)).rejects.toMatchObject({ reason: { kind: 'write-denied' } })
    expect(readDisk().payload).toEqual(later)
  })

  it('plain text and an empty script open quietly, and every word is still there after a save', async () => {
    for (const content of [`雨夜天台\n${LINE}`, { type: 'doc', content: [] }]) {
      fs.writeFileSync(file(), JSON.stringify(record(withScript(content))))
      const { quarantineWrite } = installBridge()
      await typeAndSave(await readLocalProjectAsync(projectId))
      expect(quarantineWrite).not.toHaveBeenCalled()
      expect(takeQuarantineNotice(projectId)).toEqual([])
      expect(readDisk().payload.workbenchDocuments[0].contentJson.content).toEqual(
        [...(typeof content === 'string' ? [paragraph('雨夜天台'), paragraph(LINE)] : []), paragraph('打开后加的')])
    }
  })
})

describe('opening a project that already holds a bad item', () => {
  it('opens it, drops only that item, keeps the raw item in quarantine, and announces it once', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(withDesigns([design('good', 'G', 'G'), design('bad', 'B', 'OLD-BAD', { status: 'x' })]), 3)))
    installBridge()
    const opened = await readLocalProjectAsync(projectId)
    expect(opened?.payload.storyboardDesignsByDocumentId?.[documentId]?.map(item => item.id)).toEqual(['good'])
    expect(qbodies().some(b => b.includes('OLD-BAD'))).toBe(true)
    const notice = takeQuarantineNotice(projectId)
    expect(notice.map(n => [n.origin, n.relativePath.startsWith('.nomi/quarantine/')])).toEqual([['open', true]])
    await readLocalProjectAsync(projectId)
    expect(takeQuarantineNotice(projectId)).toEqual([])
  })

  it('quitting Nomi and reopening the same project (bad item still in project.json) tells the creator again — once per session', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(withDesigns([design('bad', 'B', 'OLD-BAD', { status: 'x' })]))))
    installBridge()
    await readLocalProjectAsync(projectId)
    expect(takeQuarantineNotice(projectId)).toHaveLength(1)
    // 新会话 = 模块重新载入（「本次会话说过」只在内存里）。隔离区里那份已经在了（fresh=false），打开时照样要说。
    const bridgeObject = vi.mocked(getDesktopBridge)()
    vi.resetModules()
    // eslint-disable-next-line no-restricted-syntax -- 重启模拟：新会话 = 模块重新载入，只能动态 import
    vi.mocked((await import('../../desktop/bridge')).getDesktopBridge).mockReturnValue(bridgeObject)
    // eslint-disable-next-line no-restricted-syntax -- 重启模拟：同上
    const next = await import('./projectRepository')
    await next.readLocalProjectAsync(projectId)
    expect(next.takeQuarantineNotice(projectId).map(n => n.origin)).toEqual(['open'])
    await next.readLocalProjectAsync(projectId)
    expect(next.takeQuarantineNotice(projectId)).toEqual([])
  })

  it('25 bad items on open → all 25 recoverable after the next save (no 20-item cap)', async () => {
    const list = Array.from({ length: 25 }, (_, i) => design(`d${i}`, `分镜${i}`, `BAD-${i}-END`, { status: 'x' }))
    fs.writeFileSync(file(), JSON.stringify(record(withDesigns(list))))
    installBridge()
    const opened = await readLocalProjectAsync(projectId)
    await saveProjectRecord(projectId, opened!.payload, undefined, { previousRecord: opened! })
    const q = qbodies().join('\n')
    expect(list.filter((_, i) => q.includes(`BAD-${i}-END`))).toHaveLength(25)
  })

  it('quarantine fails on open (EPERM) → the next save does not overwrite; close → reopen still finds the item on disk', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(withDesigns([design('good', 'G', 'G'), design('bad', 'B', 'OLD-BAD', { status: 'x' })]))))
    installBridge()
    lockQuarantine()
    const opened = await readLocalProjectAsync(projectId)
    expect(opened).toBeTruthy() // 隔离区写不进不挡打开
    await expect(saveProjectRecord(projectId, opened!.payload, undefined, { previousRecord: opened! }))
      .rejects.toMatchObject({ reason: { kind: 'write-denied' } })
    expect(fs.readFileSync(file(), 'utf8')).toContain('OLD-BAD')
    // 关窗（保存失败时关窗被取消，见 useProjectWindowLifecycle）→ 重开：盘上那一份还在。
    await readLocalProjectAsync(projectId)
    expect(fs.readFileSync(file(), 'utf8')).toContain('OLD-BAD')
    unlockQuarantine()
    const reopened = await readLocalProjectAsync(projectId)
    await saveProjectRecord(projectId, reopened!.payload, undefined, { previousRecord: reopened! })
    expect(fs.readFileSync(file(), 'utf8')).not.toContain('OLD-BAD')
    expect(qbodies().some(b => b.includes('OLD-BAD'))).toBe(true)
  })

  it('a later save by any caller (e.g. deleting an asset) first stashes the open-time item that is still owed', async () => {
    fs.writeFileSync(file(), JSON.stringify(record(withDesigns([design('bad', 'B', 'OLD-BAD', { status: 'x' })]))))
    const { order } = installBridge()
    lockQuarantine()
    const opened = await readLocalProjectAsync(projectId)
    unlockQuarantine()
    order.length = 0
    await saveProjectRecord(projectId, opened!.payload, undefined, { previousRecord: opened! })
    expect(order).toEqual(['quarantine', 'project.json'])
    expect(qbodies().some(b => b.includes('OLD-BAD'))).toBe(true)
  })
})

describe('a timeline that is not in the shape this version can read', () => {
  const clip = { id: 'c1', type: 'video', sourceNodeId: 'n1', label: 'A', startFrame: 0, endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0 }
  it.each([
    ['one list is not a list', { version: 1, fps: 30, tracks: { videoTrack: 'OLD-BAD' } }, 'tracks'],
    ['the whole timeline is not an object', 'OLD-BAD', '(root)'],
  ])('%s: opens, keeps the raw content in quarantine, says it once, and later saves still work', async (_name, timeline, field) => {
    fs.writeFileSync(file(), JSON.stringify(record({ ...base, timeline })))
    installBridge()
    const opened = await readLocalProjectAsync(projectId)
    expect(opened).toBeTruthy()
    expect(qbodies().some(b => b.includes('OLD-BAD'))).toBe(true)
    expect(takeQuarantineNotice(projectId).map(n => [n.origin, n.item.container, n.item.field])).toEqual([['open', 'timeline', field]])
    const previousRecord = await saveProjectRecord(projectId, opened!.payload, undefined, { previousRecord: opened! })
    await saveProjectRecord(projectId, {
      ...previousRecord.payload,
      timeline: { ...previousRecord.payload.timeline, tracks: [{ id: 'videoTrack', type: 'video', clips: [clip] }] },
    }, undefined, { previousRecord })
    expect(readDisk().payload.timeline.tracks.flatMap((track: { clips: Array<{ id: string }> }) => track.clips.map(c => c.id))).toEqual(['c1'])
    expect(takeQuarantineNotice(projectId)).toEqual([])
    expect(qbodies().filter(b => b.includes('OLD-BAD'))).toHaveLength(1)
  })
})

describe('renaming from the project library', () => {
  it('a bad storyboard on disk survives a rename byte for byte (rename does not rewrite content)', async () => {
    const original = {
      ...record(withDesigns([design('g', 'G', 'G'), design('d1', '旧坏项', 'OLD-BAD', { status: 'x' })])),
      lastKnownRootPath: dir, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1,
    }
    fs.writeFileSync(file(), JSON.stringify(original))
    const { save, quarantineWrite } = installBridge()
    const payloadBefore = JSON.stringify(readDisk().payload)
    const receipt = await renameLocalProject(normalizeSummary(original)!, '新名字')
    expect(save).toHaveBeenCalledOnce()
    expect(quarantineWrite).not.toHaveBeenCalled()
    expect(receipt).toMatchObject({ kind: 'rename', previousName: 'P', name: '新名字', revision: 2 })
    expect(receipt).not.toHaveProperty('payload')
    expect(readDisk().name).toBe('新名字')
    expect(readDisk().revision).toBe(2)
    expect(JSON.stringify(readDisk().payload)).toBe(payloadBefore)
    expect(designIdsOnDisk()).toEqual(['g', 'd1'])
  })
})
