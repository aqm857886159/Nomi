// 外部（MCP）往一个项目里写，创作者恰好在这时打开、切走或离开它：两边写的都要在。
// 主进程那一半（登记表、写盘队列、网关、桥）、preload 和窗口那一半（打开 / 保存 / 写画布）都用真代码，盘是真目录；
// 替身只有 Electron 的两段管道：IPC（来回各拷一份）和 contextBridge（错误只剩一句话），好让测试把某一次往返停在半路。
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { makeTempDir } from '../../../scripts/_test-temp.mjs'

const main = vi.hoisted(() => ({ root: '', askCreator: async (): Promise<boolean> => true }))
const pipe = vi.hoisted(() => ({ window: null as unknown }))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  const frame = { routingId: 1, url: 'file:///nomi/index.html' }
  const ipcMain = Object.assign(new EventEmitter(), { handle: () => {} })
  const later = (run: () => void) => { setImmediate(run) }
  const webContents = Object.assign(new EventEmitter(), {
    id: 1, mainFrame: frame, isDestroyed: () => false, getURL: () => frame.url,
    send: (channel: string, message: unknown) => { const copy = structuredClone(message); later(() => ipcRenderer.emit(channel, {}, copy)) },
  })
  const ipcRenderer = Object.assign(new EventEmitter(), {
    invoke: async () => undefined,
    send: (channel: string, message: unknown) => { const copy = structuredClone(message); later(() => ipcMain.emit(channel, { sender: webContents, senderFrame: frame }, copy)) },
  })
  pipe.window = Object.assign(new EventEmitter(), { id: 1, webContents, isDestroyed: () => false })
  return {
    app: { isPackaged: false, getPath: (name: string) => path.join(main.root, name), getAppPath: () => process.cwd(), getName: () => 'Nomi', getVersion: () => '0.25.1', on: () => {} },
    ipcMain, ipcRenderer, BrowserWindow: { fromWebContents: () => pipe.window, getAllWindows: () => [pipe.window] },
  }
})
/** contextBridge 的规矩：普通数据拷一份过去，Error 只剩 message，自己加的字段都没了（Electron 文档 context-bridge「Error」）。 */
const acrossContextBridge = <T>(value: T): T => (value instanceof Error ? new Error(value.message) as T : structuredClone(value))

import type { BrowserWindow, WebContents } from 'electron'
import { setMainWindow } from '../../../electron/appWindowRegistry'
import { addProjectNodes, createNamedProject } from '../../../electron/capabilityCore/core'
import { canvasReadSurfaceRuntime } from '../../../electron/capabilityCore/canvasReadSurfaceRuntime'
import { createProjectGateway } from '../../../electron/capabilityCore/gateway'
import { setRendererTarget } from '../../../electron/capabilityCore/rendererBridge'
import { runtimeBridge } from '../../../electron/preload/runtimeBridge'
import { listProjects, projectDirById, readProject, saveProject } from '../../../electron/projects/repository'
import { projectSaveRequestSchema, type ProjectSaveCommand } from '../../../electron/shared/contracts/projectSave'
import type { ProjectBinding } from '../../../electron/shared/projectBinding'
import { registerOnboardingDemoAssetSourceDir } from '../../../electron/onboarding/demoAssetSource'
import { ensureWorkspaceProjectIdentity } from '../../../electron/workspace/workspaceProjectIdentity'
import { bindWorkspaceLocation } from '../../../electron/workspace/workspaceRegistry'
import { inspectWorkspaceSync, workspaceFingerprint } from '../../../electron/workspace/workspaceSync'
import type { WorkspaceSyncBaseline } from '../../../electron/workspace/workspaceSyncBaseline'
import { inspectProjectsSyncBatch } from '../../../electron/workspace/workspaceSyncIpc'
import { seedOldUserData } from '../../../tests/world'
import { replicateProject } from '../../../tests/world/replicateProject'
import type { WorkbenchProjectSummary } from '../project/projectRecordSchema'
import { applyRenameReceipt, sameProjectInstance } from '../project/projectRename'
import { readProjectForOpening } from '../../../electron/projects/projectOpenRead'
import { handleDocumentEditConfirmation } from '../../../electron/capabilityCore/mcpDocumentConfirmation'
import { getWorkspaceRepositoryDeps } from '../../../electron/runtimePaths'
import { enqueueProjectWrite } from '../../../electron/workspace/workspaceRepository'
import { workspaceProjectFile } from '../../../electron/workspace/workspacePaths'
import type { CanvasReadSurfaceBridge, SurfaceSuspensionWire } from '../../../electron/shared/surfacePortBinding'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurfaceCoordinator } from '../project/projectCanvasReadSurface'
import { createWorkbenchProjectPersistenceService } from '../project/projectPersistenceService'
import { suspendProjectSession } from '../project/useProjectWindowLifecycle'
import { passForDeletedProject } from '../project/projectExit'
import { persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'
import { registerCapabilityApplyHandler } from './capabilityApplyHandler'

type Step = 'openReply' | 'commitReply' | 'autosaveOn' | 'save'
const gates = new Map<Step, { reached: () => void; released: Promise<void> }>()
/** 把下一次这种往返停在半路：主进程那边已经做完，窗口还没收到。 */
function holdNext(step: Step): { reached: Promise<void>; release: () => void } {
  let reached!: () => void
  let release!: () => void
  const reachedPromise = new Promise<void>((resolve) => { reached = resolve })
  gates.set(step, { reached, released: new Promise<void>((resolve) => { release = resolve }) })
  return { reached: reachedPromise, release }
}
async function passGate(step: Step): Promise<void> {
  const gate = gates.get(step)
  if (!gate) return
  gates.delete(step)
  gate.reached()
  await gate.released
}

type OpeningTrace = {
  onHydrated?: () => void
  before?: WorkbenchProjectSummary
  binding?: ProjectBinding
  active?: WorkbenchProjectSummary
  saved?: WorkbenchProjectSummary
}
const sent: ProjectSaveCommand[] = []

function createWindow() {
  // 关掉的窗口不再算数：一条测试没收拾好，不连累下一条。
  let live = true
  const { registry, ownerAuthority } = canvasReadSurfaceRuntime
  const owner = ownerAuthority.capture({ contents: {}, frame: {}, webContentsId: 1, processId: 1, frameRoutingId: 1, origin: 'file://', isLive: () => live })
  // 和 canvasReadSurfaceIpc 一样：线上走的是一份拷贝，凭它换回登记表自己签发的那一个。
  const signed = <T extends { suspension: SurfaceSuspensionWire }>(input: T) => ({ ...input, suspension: registry.resolveSuspensionWire(owner, input.suspension) })
  const projectSurface = createProjectCanvasReadSurfaceCoordinator({
    createSurfaceInstanceId: () => 'window-1',
    getSurfaceBridge: () => ({
      suspend: async (input: { surfaceInstanceId: string }) => structuredClone({ suspension: registry.suspend(owner, input) }),
      readProjectForOpening: async (input: { projectId: string; suspension: SurfaceSuspensionWire }) => {
        const record = structuredClone(await registry.readForOpening(owner, signed(input), () => readProjectForOpening(input.projectId)))
        await passGate('openReply')
        return { record }
      },
      commitCanvasRead: async (input: { projectId: string; suspension: SurfaceSuspensionWire }) => {
        const committed = structuredClone({ binding: await registry.commitCanvasRead(owner, signed(input)) })
        await passGate('commitReply')
        return committed
      },
      release: async (input: { authority: unknown }) => { registry.release(owner, { authority: registry.resolveReleaseWire(owner, structuredClone(input.authority)) }); return { released: true } },
    } as unknown as CanvasReadSurfaceBridge),
  })
  const unregister = registerProjectCanvasReadSurfaceCoordinator(projectSurface)
  let activeId: string | null = null
  let hydrating = false
  let unbind: (() => Promise<void>) | null = null
  const service = createWorkbenchProjectPersistenceService({ setActiveProject: (project) => { activeId = project?.id ?? null }, isActiveProject: (id) => id === activeId })
  return {
    /** 次序照 NomiStudioApp 的 hydrateProject：先存完上一个再交接 → 登记并读盘 → 提交 → 接上自动保存。 */
    async open(projectId: string, trace?: OpeningTrace): Promise<boolean> {
      hydrating = true
      let opening: Awaited<ReturnType<typeof suspendProjectSession>> | null = null
      try {
        opening = await suspendProjectSession(projectSurface, () => true, passForDeletedProject(), unbind)
        activeId = null
        const project = await service.hydrateProject(projectId, opening)
        if (!project) return false
        if (trace) trace.before = { ...project }
        trace?.onHydrated?.()
        const committed = await opening.commitCanvasRead(project.id)
        const active = committed ? service.adoptCommittedBinding(project, committed.binding) : project
        activeId = active.id
        if (trace) {
          trace.binding = committed?.binding
          trace.active = active
        }
        await passGate('autosaveOn') // 真窗口要等 React 下一次提交才接上自动保存
        const bound = service.bindProjectPersistence({
          project: active, isHydrating: () => hydrating, canPersist: () => activeId === project.id,
          onSaved: (saved) => { if (trace) trace.saved = saved }, onSaveError: (error) => { throw error },
        })
        let unbound: Promise<void> | undefined
        unbind = () => (unbound ??= bound())
        return true
      } finally {
        hydrating = false
        await opening?.releaseUnlessCommitted()
      }
    },
    async backToLibrary(): Promise<void> {
      await persistActiveWorkbenchProjectNow()
      await unbind?.()
      unbind = null
      activeId = null
      await projectSurface.releaseCurrent()
    },
    type(nodeId: string, prompt: string): void {
      useGenerationCanvasStore.getState().updateNodePrompt(nodeId, prompt)
    },
    /** 创作者在剧本末尾打了一段字。 */
    writeInScript(text: string): void {
      const { workbenchDocuments, activeDocumentId, setWorkbenchDocument } = useWorkbenchStore.getState()
      const current = workbenchDocuments.find((document) => document.id === activeDocumentId)!
      setWorkbenchDocument({ ...current, contentJson: { type: 'doc', content: [...blocksIn(current.contentJson), paragraph(text)] }, updatedAt: Date.now() })
    },
    autosave: persistActiveWorkbenchProjectNow,
    rename: service.renameInSession,
    dispose(): void { live = false; unregister() },
  }
}

type DiskNode = { id: string; title: string; prompt: string }
const nodesOnDisk = (projectId: string): DiskNode[] =>
  (readProject(projectId)!.payload as { generationCanvas: { nodes: DiskNode[] } }).generationCanvas.nodes
const titlesOnDisk = (projectId: string) => nodesOnDisk(projectId).map((node) => node.title)
const presence = (projectId: string) => canvasReadSurfaceRuntime.registry.projectPresence(projectId)

const MINE = 'shot-1'
async function projectWithOneShot(name: string): Promise<string> {
  const { id } = createNamedProject(name)
  const record = readProject(id)!
  if (record.revision === undefined) throw new Error('Missing fixture project revision')
  await saveProject(id, { kind: 'content', baseRevision: record.revision, payload: { ...(record.payload as object), generationCanvas: {
    nodes: [{ id: MINE, kind: 'text', title: '创作者的镜头', prompt: '原来的字', position: { x: 0, y: 0 }, categoryId: 'shots', shotIndex: 1 }], edges: [], groups: [],
  } } })
  return id
}
const addFromOutside = (projectId: string, ...titles: string[]) =>
  addProjectNodes(createProjectGateway(projectId), titles.map((title) => ({ kind: 'text', title })), projectId)

type Block = Record<string, unknown>
const blocksIn = (contentJson: unknown): Block[] => (contentJson as { content: Block[] }).content
const paragraph = (text: string): Block => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const cell = (type: 'tableHeader' | 'tableCell', text: string): Block => ({ type, attrs: { colspan: 1, rowspan: 1, colwidth: [120] }, content: [paragraph(text)] })
/** 创作者排好版的一篇：标题、加粗、有序列表（从 3 起）、待办、表格、引用、代码块、分隔线，照编辑器存下来的样子。 */
const FORMATTED: Block[] = [
  { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '第一场　雨夜' }] },
  { type: 'paragraph', content: [{ type: 'text', text: '她说：' }, { type: 'text', text: '别回头', marks: [{ type: 'bold' }] }, { type: 'hardBreak' }, { type: 'text', text: '。' }] },
  { type: 'orderedList', attrs: { start: 3, type: null }, content: [{ type: 'listItem', content: [paragraph('推门')] }, { type: 'listItem', content: [paragraph('停住')] }] },
  { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [paragraph('借到旧书店')] }] },
  { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', '镜头')] }, { type: 'tableRow', content: [cell('tableCell', '01')] }] },
  { type: 'blockquote', content: [paragraph('雨声盖过了脚步。')] },
  { type: 'codeBlock', attrs: { language: 'text' }, content: [{ type: 'text', text: 'INT. BOOKSTORE - NIGHT' }] },
  { type: 'horizontalRule' },
]
const ADDED = '## 第二场\n\n**林晚**推开门。\n\n3. 灯亮\n4. 灯灭\n\n- [ ] 补一张空镜\n\n| 镜头 | 时长 |\n| --- | --- |\n| 02 | 4 |\n\n> 雨停了。\n\n```\nCUT TO:\n```\n\n---'
type DiskDocument = { id: string; title: string; contentJson: unknown; updatedAt: number }
const documentsOnDisk = (projectId: string) => (readProject(projectId)!.payload as { workbenchDocuments?: DiskDocument[] }).workbenchDocuments ?? []
const script = (id: string, content: Block[]): DiskDocument & { version: 1 } => ({ id, version: 1, title: `剧本 ${id}`, contentJson: { type: 'doc', content }, updatedAt: 1000 })
async function projectWithScripts(name: string, payload: Record<string, unknown>): Promise<string> {
  const id = await projectWithOneShot(name)
  const record = readProject(id)!
  if (record.revision === undefined) throw new Error('Missing fixture project revision')
  await saveProject(id, { kind: 'content', baseRevision: record.revision, payload: { ...(record.payload as object), ...payload } })
  return id
}
const oneScript = (name: string) => projectWithScripts(name, { workbenchDocuments: [script('doc-1', FORMATTED)], activeDocumentId: 'doc-1' })
const writeScript = (projectId: string, content: string, documentId?: string, operation = 'append') =>
  createProjectGateway(projectId).writeDocument({ operation, content, documentId })
const textOf = (blocks: Block[]) => JSON.stringify(blocks)

let nomi: ReturnType<typeof createWindow>
beforeEach(() => {
  sent.length = 0
  main.root = makeTempDir('nomi-external-while-opening-')
  main.askCreator = async () => true
  fs.mkdirSync(path.join(main.root, 'userData'), { recursive: true })
  vi.stubEnv('NOMI_SETTINGS_DIR', path.join(main.root, 'settings'))
  vi.stubEnv('NOMI_PROJECTS_DIR', path.join(main.root, 'projects'))
  vi.stubGlobal('window', {
    nomiDesktop: { capability: { onApply: (handler: Parameters<typeof runtimeBridge.capability.onApply>[0]) => runtimeBridge.capability.onApply(async (op, payload) => {
      // 创作者在确认卡上点什么、点之前做了什么，由测试说；卡本身有自己的测试。
      if (op === 'plan.confirm') return { ok: true, result: { confirmed: await main.askCreator() } }
      try { return acrossContextBridge(await handler(op, acrossContextBridge(payload))) } catch (error) { throw acrossContextBridge(error) }
    }) }, projects: {
      readAsync: async (id: string) => structuredClone(readProject(id)),
      listAsync: async () => [],
      save: async (id: string, input: unknown) => {
        const request = structuredClone([id, input])
        await passGate('save')
        const [, command] = projectSaveRequestSchema.parse(request)
        sent.push(command)
        return { ok: true, value: structuredClone(await saveProject(id, command)) }
      },
    } },
    localStorage: { getItem: () => null, setItem: () => {} },
    dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {},
  })
  setMainWindow(pipe.window as BrowserWindow)
  setRendererTarget((pipe.window as { webContents: WebContents }).webContents)
  registerCapabilityApplyHandler()
  nomi = createWindow()
})
afterEach(async () => {
  gates.clear()
  await nomi.backToLibrary().catch(() => {})
  nomi.dispose()
  setRendererTarget(null)
  setMainWindow(null)
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('first opening a project without a UUID', () => {
  it('refuses to commit a byte-identical v0.20 copy substituted at the same path after reading', async () => {
    const world = seedOldUserData('projects/v0.20.0-library')
    onTestFinished(() => { world.cleanup() })
    main.root = path.join(world.rootDir, 'old-user')
    vi.stubEnv('NOMI_SETTINGS_DIR', world.settingsDir)
    vi.stubEnv('NOMI_PROJECTS_DIR', world.projectsDir)
    const parent = path.join(main.root, 'home', 'Documents', 'Nomi Projects')
    const temp = fs.realpathSync(world.rootDir)
    expect(fs.realpathSync(parent)).toBe(path.join(temp, 'old-user', 'home', 'Documents', 'Nomi Projects'))
    const files = fs.readdirSync(parent, { recursive: true, encoding: 'utf8' })
      .filter(file => file.endsWith(path.join('.nomi', 'project.json')))
    expect(files).toHaveLength(1)
    const file = path.join(parent, files[0]!)
    const rootPath = path.dirname(path.dirname(file))
    const backup = path.join(rootPath, '.nomi', 'project.backup.json')
    expect(fs.realpathSync(rootPath)).toBe(path.join(temp, path.relative(world.rootDir, rootPath)))
    for (const item of fs.readdirSync(rootPath, { recursive: true, encoding: 'utf8' })) {
      expect(fs.lstatSync(path.join(rootPath, item)).isSymbolicLink()).toBe(false)
    }
    const first = fs.readFileSync(file)
    const spare = fs.existsSync(backup) ? fs.readFileSync(backup) : null
    const old = JSON.parse(first.toString('utf8'))
    const { id, name, revision } = old
    expect(old).not.toHaveProperty('immutableProjectUuid')
    expect(old).not.toHaveProperty('projectGeneration')
    if (spare) expect(JSON.parse(spare.toString('utf8'))).not.toHaveProperty('immutableProjectUuid')
    bindWorkspaceLocation(world.settingsDir, { id, name, rootPath })

    // A 和 B 故意逐字节相同，旧目录仍保留，文件号不能复用。副本不进默认项目库。
    const held = path.join(temp, 'read-original-A')
    const copy = path.join(temp, 'replacement-B')
    fs.mkdirSync(copy)
    const inode = (dir: string) => fs.statSync(dir, { bigint: true }).ino
    const a = inode(rootPath)
    const b = inode(copy)
    expect(b).not.toBe(a)
    const same = (source: string, bytes: Buffer | null) =>
      bytes === null ? !fs.existsSync(source) : fs.existsSync(source) && bytes.equals(fs.readFileSync(source))
    const trace: OpeningTrace = {}
    const openReply = holdNext('openReply')
    const opening = nomi.open(id, trace).then(
      opened => ({ opened, error: undefined }),
      (error: unknown) => ({ opened: undefined, error }),
    )
    let result: Awaited<typeof opening>
    try {
      await Promise.race([openReply.reached, opening.then(() => { throw new Error('open ended before its read reply') })])
      expect(presence(id)).toBe('opening')
      expect(same(file, first)).toBe(true)
      fs.renameSync(rootPath, held)
      fs.renameSync(copy, rootPath)
      // 保持整份原件和 .nomi 目录实例不动，只替换外层目录。
      for (const name of fs.readdirSync(held)) fs.renameSync(path.join(held, name), path.join(rootPath, name))
      expect(inode(held)).toBe(a)
      expect(inode(rootPath)).toBe(b)
      expect(same(file, first)).toBe(true)
      expect(same(backup, spare)).toBe(true)
    } finally {
      openReply.release()
      result = await opening
    }
    // 即使旧实现错误地发了凭据，也要在 afterEach 收窗前留下 B 是否被补写的证据。
    expect.soft(same(file, first), 'replacement project.json unchanged').toBe(true)
    expect.soft(same(backup, spare), 'replacement backup unchanged, including absence').toBe(true)
    expect.soft(trace.before).toMatchObject({ id, rootPath, revision, nativeDirectoryInstance: expect.any(String) })
    expect.soft(trace.before?.immutableProjectUuid).toBeUndefined()
    expect.soft(trace.before?.projectGeneration).toBeUndefined()
    expect.soft(result.opened).toBeUndefined()
    const refusal = result.error instanceof Error && 'code' in result.error ? result.error.code : result.error
    expect.soft(String(refusal)).toMatch(/\b(project_identity_unavailable|surface_port_stale)\b/)
    expect.soft(trace.binding).toBeUndefined()
    expect.soft(trace.active).toBeUndefined()
    expect.soft(presence(id)).toBe('closed')
    expect.soft(sent).toEqual([])
  })

  const mediaExample = 'v0.18.0-robot-example'
  async function registeredOldProject(group: string) {
    const world = seedOldUserData('projects/' + group)
    onTestFinished(() => {
      registerOnboardingDemoAssetSourceDir(null)
      world.cleanup()
    })
    main.root = path.join(world.rootDir, 'old-user')
    vi.stubEnv('NOMI_SETTINGS_DIR', world.settingsDir)
    vi.stubEnv('NOMI_PROJECTS_DIR', world.projectsDir)
    if (group === mediaExample) registerOnboardingDemoAssetSourceDir(() => path.resolve('resources/onboarding-demo'))
    const parent = group === 'v0.20.0-library' ? path.join(main.root, 'home', 'Documents', 'Nomi Projects') : world.projectsDir
    const files = fs.readdirSync(parent, { recursive: true, encoding: 'utf8' })
      .filter(file => file.endsWith(path.join('.nomi', 'project.json')))
    expect(files).toHaveLength(1)
    const file = path.join(parent, files[0])
    const rootPath = path.dirname(path.dirname(file))
    const backup = path.join(path.dirname(file), 'project.backup.json')
    const read = (source = file) => JSON.parse(fs.readFileSync(source, 'utf8'))
    const old = read()
    const { id, name, revision } = old
    expect(old).not.toHaveProperty('immutableProjectUuid')
    expect(old).not.toHaveProperty('projectGeneration')
    if (fs.existsSync(backup)) expect(read(backup)).not.toHaveProperty('immutableProjectUuid')
    bindWorkspaceLocation(world.settingsDir, { id, name, rootPath })
    // 首登和实际库卡片一样，先核真实清单。否则「没有登记」也会单独挡住改名。
    const cards = await inspectProjectsSyncBatch(world.settingsDir, [id], { rootPathOf: () => rootPath })
    expect(cards[id]?.observedRevision).toBe(revision)
    expect(read()).toEqual(old)

    // 查磁盘原件，不能用会补记或采纳 pending 的检查代替。
    const registered = (): WorkspaceSyncBaseline =>
      read(path.join(world.settingsDir, 'workspace-sync-baseline.json')).projects[id]
    const hash = () => workspaceFingerprint(fs.readFileSync(file))
    function confirmed(atRevision: number) {
      const entry = registered()
      expect(entry).toMatchObject({ rootPath, revision: atRevision, contentHash: hash() })
      expect(entry).not.toHaveProperty('pending')
      return entry
    }
    return { id, name, rootPath, file, backup, old, revision, read, registered, hash, confirmed }
  }

  type OldProject = Awaited<ReturnType<typeof registeredOldProject>>

  /** 沿 workspaceSyncConflict.test 的 beforeStage，在写正本临时文件前读取已经落盘的预记。列库零写盘，媒体迁移只在首次打开时发布。 */
  async function migrateMediaOnOpen(project: OldProject, replaceBeforePublish?: () => void) {
    const { id, revision, rootPath, file, registered, hash } = project
    const a = project.confirmed(1)
    const canonical = fs.realpathSync(file)
    const prefix = path.join(path.dirname(canonical), '.' + path.basename(canonical) + '.')
    const open = fs.open.bind(fs) as (...args: unknown[]) => void
    const observations: { before: string; prior: WorkspaceSyncBaseline }[] = []
    const observer = vi.spyOn(fs, 'open').mockImplementation(((...args: unknown[]) => {
      if (observations.length || !String(args[0]).startsWith(prefix)) return open(...args)
      void Promise.resolve().then(() => {
        observations.push({ before: hash(), prior: registered() })
        replaceBeforePublish?.()
      }).then(() => open(...args), args.at(-1) as (error: Error) => void)
    }) as typeof fs.open)
    try {
      const card = (await listProjects()).find(item => item.id === id)
      expect(card).toMatchObject({ id, rootPath, missing: false, revision })
      expect(observations).toHaveLength(0)
      expect(hash()).toBe(a.contentHash)
      const opened = await readProjectForOpening(id).catch(() => null)
      if (!replaceBeforePublish) expect(opened).toMatchObject({ id, revision, nativeDirectoryInstance: expect.any(String) })
    } finally {
      observer.mockRestore()
    }
    expect(observations).toHaveLength(1)
    const { before, prior } = observations[0]!
    expect(before).toBe(a.contentHash)
    const staged = prior.pending?.contentHash
    expect(staged).toMatch(/^[a-f0-9]{64}$/)
    expect(staged).not.toBe(before)
    expect(prior).toEqual({ ...a, pending: { revision, contentHash: staged } })
    return staged
  }

  async function firstRename(group: string, fromLibrary = false) {
    const project = await registeredOldProject(group)
    const { id, name, rootPath, revision, read, old, backup, confirmed } = project
    let listed: WorkspaceSyncBaseline | undefined
    if (fromLibrary) {
      const staged = await migrateMediaOnOpen(project)
      listed = confirmed(1)
      expect(listed.contentHash).toBe(staged)
      expect(read()).not.toHaveProperty('immutableProjectUuid')
      expect(read()).not.toHaveProperty('projectGeneration')
      const media = await inspectWorkspaceSync(rootPath, id, listed)
      expect(media).toMatchObject({ status: 'ready', missingAssetCount: 0 })
      expect(media.referencedAssetCount).toBeGreaterThan(0)
    }

    // 直接打开和先列库都要得到同一份已迁媒体、尚无 UUID 的 B。
    let prepared: ReturnType<typeof read>
    const trace: OpeningTrace = { onHydrated: () => {
      prepared = read()
      if (listed) expect(confirmed(1)).toEqual(listed)
    } }
    expect(await nomi.open(id, trace)).toBe(true)
    expect(prepared).toMatchObject({ id, name, revision })
    expect(prepared).not.toHaveProperty('immutableProjectUuid')
    if (group === 'v0.20.0-library') expect(prepared).toEqual(old)
    else {
      const originalPayload = JSON.stringify(old.payload)
      expect(originalPayload).toContain('file:///Applications/Nomi.app')
      const migratedPayload = JSON.stringify(prepared.payload)
      expect(migratedPayload).toContain('nomi-local://asset/')
      expect(migratedPayload).not.toContain('file:///Applications/Nomi.app')
    }
    expect(trace.before).toMatchObject({ id, rootPath, revision, nativeDirectoryInstance: expect.any(String) })
    expect(trace.before?.immutableProjectUuid).toBeUndefined()
    expect(trace.before?.projectGeneration).toBeUndefined()
    const binding = trace.binding!
    expect(binding).toMatchObject({ projectId: id, immutableProjectUuid: expect.any(String), projectGeneration: 1 })
    const identity = { id, immutableProjectUuid: binding.immutableProjectUuid, projectGeneration: binding.projectGeneration }
    expect(read()).toMatchObject({ ...identity, name, revision, payload: prepared.payload })
    expect(read(backup)).toMatchObject(identity)
    if (listed) expect(confirmed(1).contentHash).not.toBe(listed.contentHash)

    // 即使旧窗口第一笔改名失败，也让下一笔正文真正落盘，证明到底丢的是哪一份回执。
    const nextName = name + ' B1'
    const opened = trace.active!
    let rejected: unknown
    const receipt = await nomi.rename(opened, nextName).catch((error: unknown) => { rejected = error; return null })
    const afterRename = read()
    if (listed) confirmed(2)
    const active = receipt ? applyRenameReceipt(opened, receipt)! : opened
    const state = useWorkbenchStore.getState()
    const resolution = state.timeline.resolution === '720p' ? '1080p' : '720p'
    state.setCompositionResolution(resolution)
    await nomi.autosave()
    const disk = read()
    expect(disk).toMatchObject({ ...identity, payload: { timeline: { resolution } } })
    expect(trace.saved).toMatchObject({ ...identity, rootPath, revision: disk.revision })
    // 自动存盘订阅（useProjectAutosaveBinding 的 acceptSaved）接回执时使用的实例、路径和版本条件。
    expect.soft(sameProjectInstance(active, trace.saved!)).toBe(true)
    expect.soft(trace.saved!.nativeDirectoryInstance).toBe(trace.before!.nativeDirectoryInstance)
    expect.soft(rejected).toBeUndefined()
    expect.soft(opened).toMatchObject({ ...identity, rootPath, revision })
    expect.soft(opened.nativeDirectoryInstance).toBe(trace.before!.nativeDirectoryInstance)
    expect.soft(sent.find(item => item.kind === 'rename')).toMatchObject({
      expectedBinding: binding, expectedRootPath: rootPath, expectedRootInstance: trace.before!.nativeDirectoryInstance,
    })
    expect.soft(receipt).toMatchObject({ expectedBinding: binding, parentRevision: revision, revision: revision + 1, name: nextName })
    expect.soft(afterRename).toMatchObject({ ...identity, name: nextName, revision: revision + 1, payload: prepared.payload })
    expect.soft(sent.find(item => item.kind === 'content')).toMatchObject({
      baseRevision: revision + 1, expectedRootPath: rootPath, expectedBinding: binding, expectedRootInstance: trace.before!.nativeDirectoryInstance,
    })
    expect(active).toMatchObject({ ...identity, rootPath, name: nextName, revision: revision + 1 })
    expect(disk).toMatchObject({ name: nextName, revision: revision + 2 })
    expect(trace.saved).toMatchObject({ name: nextName, revision: revision + 2 })
    expect(trace.saved!.revision).toBeGreaterThan(active.revision!)
    if (listed) confirmed(3)
  }

  it.each(['v0.20.0-library', mediaExample])('keeps the committed identity through the first rename and autosave (%s)',
    group => firstRename(group))

  it('rejects autosave to a different UUID at the opened path with the same id and revision', async () => {
    const { id, rootPath, file, backup, revision, read, confirmed } = await registeredOldProject('v0.20.0-library')
    const trace: OpeningTrace = {}
    expect(await nomi.open(id, trace)).toBe(true)
    const binding = trace.binding!
    expect(binding).toMatchObject({ projectId: id, immutableProjectUuid: expect.any(String), projectGeneration: 1 })
    const original = { id, revision, immutableProjectUuid: binding.immutableProjectUuid, projectGeneration: 1 }
    expect(read()).toMatchObject(original)
    confirmed(revision)
    const table = path.join(getWorkspaceRepositoryDeps().settingsRoot, 'workspace-sync-baseline.json')
    const registration = fs.readFileSync(table)

    // 同一旧库独立安装两次，由产品各自补齐身份，不改写清单或登记表。
    const remote = seedOldUserData('projects/v0.20.0-library')
    onTestFinished(() => { remote.cleanup() })
    const other = path.join(remote.rootDir, 'old-user', path.relative(main.root, rootPath))
    const b = await ensureWorkspaceProjectIdentity(other, { settingsRoot: remote.settingsDir })
    expect(b.immutableProjectUuid).not.toBe(binding.immutableProjectUuid)
    const replacement = { ...original, immutableProjectUuid: b.immutableProjectUuid }
    expect(read(workspaceProjectFile(other))).toMatchObject(replacement)

    // 两个用户独立安装同一旧库，没有手写或修改任何项目文件。
    const bytes = (root: string) => [file, backup].map(item => fs.readFileSync(path.join(root, path.relative(rootPath, item))))
    const aBytes = bytes(rootPath), bBytes = bytes(other)
    const swap = () => {
      const held = path.join(main.root, 'parked-original')
      fs.renameSync(rootPath, held)
      fs.renameSync(other, rootPath)
      fs.renameSync(held, other)
    }
    const state = useWorkbenchStore.getState()
    const resolution = state.timeline.resolution === '720p' ? '1080p' : '720p'
    swap()
    try {
      expect(read()).toMatchObject(replacement)
      state.setCompositionResolution(resolution)
      const refused = await nomi.autosave().then(() => null, (error: unknown) => error)
      expect.soft(refused).toMatchObject({ message: expect.stringMatching(/^(project_binding_stale|Workspace folder changed)$/) })
      expect.soft(sent).toHaveLength(1)
      expect.soft(sent[0]).toMatchObject({
        kind: 'content', expectedRootPath: rootPath, expectedBinding: binding, baseRevision: revision,
        payload: { timeline: { resolution } },
      })
      expect.soft(trace.saved).toBeUndefined()
      expect.soft(bytes(other).every((val, i) => val.equals(aBytes[i]))).toBe(true)
      expect.soft(bytes(rootPath).every((val, i) => val.equals(bBytes[i]))).toBe(true)
      expect.soft(registration.equals(fs.readFileSync(table))).toBe(true)
    } finally {
      swap()
    }
    await nomi.autosave()
    expect(read()).toMatchObject({ ...original, revision: revision + 1, payload: { timeline: { resolution } } })
    confirmed(revision + 1)
    expect(bytes(other)).toEqual(bBytes)
  })

  it('v0.18 media listing commits the original bytes before first rename and autosave', () => firstRename(mediaExample, true))

  it.each(['before listing', 'during publication'])('v0.18 media listing rejects a same-revision replacement %s', async when => {
    const project = await registeredOldProject(mediaExample)
    const { id, name, file, rootPath, read, confirmed, registered } = project
    const a = confirmed(1)
    // 第二份是真实旧库的另一份安装。ID、版号和正文都相同，展开后只有原库地址不同。
    const remote = seedOldUserData('projects/' + mediaExample)
    onTestFinished(() => { remote.cleanup() })
    const from = path.join(remote.projectsDir, path.basename(rootPath))
    const source = workspaceProjectFile(from)
    const replacement = read(source)
    expect(replacement.lastKnownRootPath).not.toBe(project.old.lastKnownRootPath)
    expect(replacement).toEqual({ ...project.old, lastKnownRootPath: replacement.lastKnownRootPath })
    const external = fs.readFileSync(source)
    expect(workspaceFingerprint(external)).not.toBe(a.contentHash)
    let delivered = false
    const deliver = () => {
      replicateProject(from, rootPath)
      delivered = true
    }
    if (when === 'during publication') {
      await migrateMediaOnOpen(project, deliver)
    } else {
      deliver()
      expect((await listProjects()).find(card => card.id === id)).toMatchObject({ id, revision: 1, rootPath, missing: false })
    }
    expect(delivered).toBe(true)
    expect(fs.readFileSync(file)).toEqual(external)
    expect(registered()).toEqual(a)
    expect((await inspectWorkspaceSync(rootPath, id, a)).status).toBe('external-change')
    if (when === 'during publication') return

    // 补身份允许读出外稿，不授权改名，也不能把它登记为本机写入。
    const trace: OpeningTrace = {}
    expect(await nomi.open(id, trace)).toBe(true)
    expect(trace.active).toMatchObject({ id, rootPath, revision: 1, immutableProjectUuid: expect.any(String) })
    expect(read()).toMatchObject({ id, name, revision: 1, payload: replacement.payload })
    const beforeRename = fs.readFileSync(file)
    await expect(nomi.rename(trace.active!, name + ' blocked')).rejects.toThrow('project_binding_stale')
    expect(sent.find(item => item.kind === 'rename')).toMatchObject({ expectedBinding: trace.binding, expectedRootPath: rootPath })
    expect(fs.readFileSync(file)).toEqual(beforeRename)
    expect(registered()).toEqual(a)
  })
})

describe('an outside write that meets the creator opening the same project', () => {
  it('window already read the file, not open yet: the write waits and lands in the open project, and the next autosave keeps both', async () => {
    const id = await projectWithOneShot('撞上打开')
    const openReply = holdNext('openReply')
    const opening = nomi.open(id)
    await openReply.reached
    expect(presence(id)).toBe('opening')
    let answered = false
    const outside = addFromOutside(id, '外部的镜头').then(() => { answered = true })
    await new Promise((resolve) => setTimeout(resolve, 30))
    // 此刻写盘会被打开后的第一次保存盖掉；所以既没写，也没说「写好了」。
    expect(answered).toBe(false)
    expect(titlesOnDisk(id)).toEqual(['创作者的镜头'])
    openReply.release()
    await opening
    await outside
    nomi.type(MINE, '创作者刚改的字')
    await nomi.autosave()
    expect(titlesOnDisk(id)).toEqual(['创作者的镜头', '外部的镜头'])
    expect(nodesOnDisk(id)[0].prompt).toBe('创作者刚改的字')
  })

  const aShot = { what: 'a shot', write: (id: string) => addFromOutside(id, '外部的'), onDisk: (id: string) => titlesOnDisk(id).join() }
  const aParagraph = { what: 'a paragraph', write: (id: string) => writeScript(id, '外部的'), onDisk: (id: string) => textOf(blocksIn(documentsOnDisk(id)[0].contentJson)) }
  it.each([
    { until: 'the window has heard back', step: 'commitReply' as const, ...aShot },
    { until: 'the window has heard back', step: 'commitReply' as const, ...aParagraph },
    { until: 'its autosave is on', step: 'autosaveOn' as const, ...aShot },
    { until: 'its autosave is on', step: 'autosaveOn' as const, ...aParagraph },
  ])('the main process already counts it as open: $what waits until $until, lands and stays', async ({ step, write, onDisk }) => {
    const id = await oneScript('刚登记')
    const takingOver = holdNext(step)
    const opening = nomi.open(id)
    await takingOver.reached
    expect(presence(id)).toBe('open')
    let answered = false
    const outside = write(id).then(() => { answered = true })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(answered).toBe(false)
    takingOver.release()
    await opening
    await outside
    await nomi.autosave()
    expect(onDisk(id)).toContain('外部的')
    nomi.type(MINE, '创作者刚改的字')
    await nomi.autosave()
    expect(onDisk(id)).toContain('外部的')
    expect(nodesOnDisk(id)[0].prompt).toBe('创作者刚改的字')
  })

  it('the write queued first: opening waits for it and shows it, and the next autosave keeps both', async () => {
    const id = await projectWithOneShot('先写后开')
    let finishEarlierWrite!: () => void
    const earlier = enqueueProjectWrite(id, getWorkspaceRepositoryDeps(), () => new Promise<void>((resolve) => { finishEarlierWrite = resolve }))
    const outside = addFromOutside(id, '外部的镜头')
    await new Promise((resolve) => setTimeout(resolve, 30))
    const opening = nomi.open(id)
    await vi.waitFor(() => expect(presence(id)).toBe('opening'))
    finishEarlierWrite()
    await Promise.all([earlier, outside, opening])
    expect(useGenerationCanvasStore.getState().nodes.map((node) => node.title)).toEqual(['创作者的镜头', '外部的镜头'])
    nomi.type(MINE, '创作者刚改的字')
    await nomi.autosave()
    expect(titlesOnDisk(id)).toEqual(['创作者的镜头', '外部的镜头'])
    expect(nodesOnDisk(id)[0].prompt).toBe('创作者刚改的字')
  })

  // 上面的窗口替身照 NomiStudioApp 的次序写；真窗口那一份在组件里、这里跑不起来，所以把次序钉在源码上。
  it('the real window opens in the same order, and hands the registration back however the opening ended', () => {
    const app = fs.readFileSync(path.resolve('src/workbench/NomiStudioApp.tsx'), 'utf8')
    const opening = app.slice(app.indexOf('const hydrateProject = '), app.indexOf('[ensureProjectPersistenceService, navigate, projectSurface'))
    const steps = [
      'await suspendProjectSession(projectSurface,', 'pass, projectPersistenceUnbindRef.current)', 'await hydrateWorkbenchProjectWithRecovery(',
      'commitCanvasRead(hydrated.id)', 'service.adoptCommittedBinding(hydrated, committedBinding.binding)', 'setActiveProject(opened)', '} finally {', 'await opening?.releaseUnlessCommitted()',
    ].map((step) => opening.indexOf(step))
    expect(steps).not.toContain(-1)
    expect(steps).toEqual([...steps].sort((a, b) => a - b))
  })

  it('an opening that fails lets the outside write through at once instead of making it wait out the deadline', async () => {
    const id = await projectWithOneShot('没开成')
    const openReply = holdNext('openReply')
    const opening = nomi.open(id)
    await openReply.reached
    const outside = addFromOutside(id, '外部的镜头')
    // 窗口拿到盘上的内容以后才出错（迁移、恢复、创作者在恢复对话框里点取消都在这一段）。
    const failure = vi.spyOn(useGenerationCanvasStore.getState(), 'restoreSnapshot').mockImplementation(() => { throw new Error('restore failed') })
    openReply.release()
    await expect(opening).rejects.toThrow('restore failed')
    failure.mockRestore()
    expect(presence(id)).toBe('closed')
    await outside
    expect(titlesOnDisk(id)).toEqual(['创作者的镜头', '外部的镜头'])
  })
})

describe('the confirm card stays open while the creator moves', () => {
  it('opens the project meanwhile: the write goes into the open project and survives its autosave', async () => {
    const id = await projectWithOneShot('确认时打开')
    main.askCreator = async () => nomi.open(id)
    await addFromOutside(id, '外部甲', '外部乙')
    expect(useGenerationCanvasStore.getState().nodes.map((node) => node.title)).toEqual(['创作者的镜头', '外部甲', '外部乙'])
    nomi.type(MINE, '创作者刚改的字')
    await nomi.autosave()
    expect(titlesOnDisk(id)).toEqual(['创作者的镜头', '外部甲', '外部乙'])
    expect(nodesOnDisk(id)[0].prompt).toBe('创作者刚改的字')
  })

  it('goes back to the library meanwhile: the write goes to the file', async () => {
    const id = await projectWithOneShot('确认时离开')
    await nomi.open(id)
    nomi.type(MINE, '走之前改的字')
    main.askCreator = async () => { await nomi.backToLibrary(); return true }
    await addFromOutside(id, '外部甲', '外部乙')
    expect(titlesOnDisk(id)).toEqual(['创作者的镜头', '外部甲', '外部乙'])
    expect(nodesOnDisk(id)[0].prompt).toBe('走之前改的字')
  })
})

describe('switching straight to another project', () => {
  it('an outside write to the project being left lands after its last save, not under it', async () => {
    const [leaving, next] = [await projectWithOneShot('正要离开的'), await projectWithOneShot('下一个')]
    await nomi.open(leaving)
    nomi.type(MINE, '走之前改的字')
    const lastSave = holdNext('save')
    const opening = nomi.open(next)
    await lastSave.reached
    const outside = addFromOutside(leaving, '外部的镜头')
    await new Promise((resolve) => setTimeout(resolve, 30))
    // eslint-disable-next-line test-waits/wall-clock -- 要证的是外面那笔没有抢在前面写
    expect(titlesOnDisk(leaving)).toEqual(['创作者的镜头'])
    lastSave.release()
    await opening
    await outside
    expect(titlesOnDisk(leaving)).toEqual(['创作者的镜头', '外部的镜头'])
    expect(nodesOnDisk(leaving)[0].prompt).toBe('走之前改的字')
    expect(titlesOnDisk(next)).toEqual(['创作者的镜头'])
  })
})

describe('an outside write into the script', () => {
  it('project closed: every original block stays byte for byte and the new part comes after it, also once it is opened', async () => {
    const id = await oneScript('关着写')
    const original = textOf(blocksIn(documentsOnDisk(id)[0].contentJson))
    const receipt = await writeScript(id, ADDED)
    const [written] = documentsOnDisk(id)
    const kept = blocksIn(written.contentJson)
    expect(textOf(kept.slice(0, FORMATTED.length))).toBe(original)
    // 末尾那个空段是编辑器的规矩：不以普通段落结尾，就留一段空的好接着写。
    expect(kept.slice(FORMATTED.length).map((block) => block.type)).toEqual(['heading', 'paragraph', 'orderedList', 'taskList', 'table', 'blockquote', 'codeBlock', 'horizontalRule', 'paragraph'])
    expect(receipt).toMatchObject({ applied: true, revision: written.updatedAt })
    expect(written).toMatchObject({ id: 'doc-1', title: '剧本 doc-1' })
    expect(titlesOnDisk(id)).toEqual(['创作者的镜头'])

    await nomi.open(id)
    nomi.type(MINE, '打开后改的字')
    await nomi.autosave()
    expect(blocksIn(documentsOnDisk(id)[0].contentJson)).toEqual(kept)
  })

  // 项目没打开、或打开了但创作页没开过，都没有光标：放哪儿都是猜，所以不写。
  it.each([['closed', false], ['open on another page', true]])('project %s: there is no cursor to write at, so nothing is written, and adding at the end still works', async (_label, open) => {
    const id = await oneScript('没有光标')
    if (open) await nomi.open(id)
    const onDisk = () => fs.readFileSync(workspaceProjectFile(projectDirById(id)!), 'utf8')
    const before = onDisk()
    await expect(writeScript(id, '写在光标处', 'doc-1', 'insert')).rejects.toThrow('document_position_unavailable')
    if (open) await nomi.autosave()
    expect(onDisk()).toBe(before)
    await writeScript(id, '写在光标处')
    expect(blocksIn(documentsOnDisk(id)[0].contentJson)).toEqual([...FORMATTED, paragraph('写在光标处')])
  })

  it('replacing swaps the whole text and does not touch the other scripts', async () => {
    const id = await projectWithScripts('两篇', { workbenchDocuments: [script('doc-1', FORMATTED), script('doc-2', FORMATTED)], activeDocumentId: 'doc-1' })
    await writeScript(id, '整篇换掉', 'doc-2', 'replace')
    expect(blocksIn(documentsOnDisk(id)[1].contentJson)).toEqual([paragraph('整篇换掉')])
    expect(documentsOnDisk(id)[0]).toEqual(script('doc-1', FORMATTED))
  })

  it('the same Markdown is stored the same whether the project is open or closed', async () => {
    const [closed, open] = [await oneScript('关着'), await oneScript('开着')]
    const closedReceipt = await writeScript(closed, ADDED)
    await nomi.open(open)
    const openReceipt = await writeScript(open, ADDED)
    // 窗口那条回来就已经存完，不用再等一次自动保存。
    expect(documentsOnDisk(open)[0].contentJson).toEqual(documentsOnDisk(closed)[0].contentJson)
    expect(openReceipt.contentHash).toBe(closedReceipt.contentHash)
  })

  it('the creator is opening it right now: the write waits, lands in the open script, and the next autosave keeps both', async () => {
    const id = await oneScript('剧本撞上打开')
    const openReply = holdNext('openReply')
    const opening = nomi.open(id)
    await openReply.reached
    let answered = false
    const outside = writeScript(id, '外部的一段').then(() => { answered = true })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(answered).toBe(false)
    expect(blocksIn(documentsOnDisk(id)[0].contentJson)).toEqual(FORMATTED)
    openReply.release()
    await opening
    await outside
    nomi.writeInScript('创作者刚打的字')
    await nomi.autosave()
    expect(blocksIn(documentsOnDisk(id)[0].contentJson)).toEqual([...FORMATTED, paragraph('外部的一段'), paragraph('创作者刚打的字')])
  })

  it.each([
    ['opens the project', false],
    ['goes back to the library', true],
  ])('the creator %s while the confirm card is up: what they agreed to is written where the project is by then, and stays', async (_label, startsOpen) => {
    const id = await oneScript('确认剧本时走动')
    if (startsOpen) await nomi.open(id)
    const replies: unknown[] = []
    await handleDocumentEditConfirmation({ id: 1, args: {}, routedMethod: 'document.write', built: { leaseHandle: 'lease', projectId: id } }, {
      elicitBooleanConfirm: async () => {
        if (startsOpen) await nomi.backToLibrary()
        else await nomi.open(id)
        return { supported: true, confirmed: true }
      },
      invokeForRequest: async (method) => method === 'document.write' ? writeScript(id, '外部的一段') : { projectName: '确认剧本时走动' },
      buildToolResultPayload: (_tool, _args, result) => result as Record<string, unknown>,
      reply: (_id, result) => { replies.push(result) },
      locale: () => 'zh-CN',
    })
    expect(replies).toHaveLength(1)
    expect(blocksIn(documentsOnDisk(id)[0].contentJson)).toEqual([...FORMATTED, paragraph('外部的一段')])
    if (startsOpen) return
    nomi.writeInScript('创作者刚打的字')
    await nomi.autosave()
    expect(blocksIn(documentsOnDisk(id)[0].contentJson)).toEqual([...FORMATTED, paragraph('外部的一段'), paragraph('创作者刚打的字')])
  })

  it('another save is already queued: the write starts from what that save left, so both changes are there', async () => {
    const id = await oneScript('两个写者')
    const record = readProject(id)!
    const theirs = [...FORMATTED, paragraph('先存的一段')]
    if (record.revision === undefined) throw new Error('Missing fixture project revision')
    const saving = saveProject(id, {
      kind: 'content', baseRevision: record.revision,
      payload: { ...(record.payload as object), workbenchDocuments: [script('doc-1', theirs)] },
    })
    await Promise.all([saving, writeScript(id, '后加的一段')])
    expect(blocksIn(documentsOnDisk(id)[0].contentJson)).toEqual([...theirs, paragraph('后加的一段')])
  })

  it('a project the outside just created and nobody opened yet: its first script is there when it is opened', async () => {
    const { id } = createNamedProject('外部新建')
    await writeScript(id, '第一场')
    expect(await nomi.open(id)).toBe(true)
    nomi.writeInScript('创作者接着写')
    await nomi.autosave()
    expect(documentsOnDisk(id)).toHaveLength(1)
    expect(blocksIn(documentsOnDisk(id)[0].contentJson)).toEqual([paragraph('第一场'), paragraph('创作者接着写')])
  })

  it('an old project that still keeps one single script: that script gets the new part', async () => {
    const id = await projectWithScripts('老项目', { workbenchDocument: { version: 1, title: '老剧本', contentJson: { type: 'doc', content: FORMATTED }, updatedAt: 1000 } })
    await writeScript(id, '新的一段')
    await nomi.open(id)
    await nomi.autosave()
    expect(documentsOnDisk(id)).toHaveLength(1)
    expect(documentsOnDisk(id)[0].title).toBe('老剧本')
    expect(blocksIn(documentsOnDisk(id)[0].contentJson)).toEqual([...FORMATTED, paragraph('新的一段')])
  })

  it('a script kept as plain text gets the new part after its own words; one that cannot be read is left exactly as it is', async () => {
    const plain = await projectWithScripts('纯文字', { workbenchDocuments: [{ ...script('doc-1', []), contentJson: '第一场\n林岚回头' }], activeDocumentId: 'doc-1' })
    await writeScript(plain, '新的一段')
    expect(blocksIn(documentsOnDisk(plain)[0].contentJson)).toEqual([paragraph('第一场'), paragraph('林岚回头'), paragraph('新的一段')])

    const added = { type: 'addedLater', attrs: { src: 'a.png' } }
    const mixed = await projectWithScripts('夹着不认识的块', { workbenchDocuments: [script('doc-1', [paragraph('第一场'), added])], activeDocumentId: 'doc-1' })
    await writeScript(mixed, '新的一段')
    expect(blocksIn(documentsOnDisk(mixed)[0].contentJson)).toEqual([paragraph('第一场'), added, paragraph('新的一段')])

    const later = await projectWithScripts('以后的写法', { workbenchDocuments: [{ ...script('doc-1', []), contentJson: { schema: 'later/2', blocks: ['林岚回头'] } }], activeDocumentId: 'doc-1' })
    const before = readProject(later)
    await expect(writeScript(later, '新的一段')).rejects.toMatchObject({ code: 'surface_port_unavailable' })
    await expect(writeScript(later, '整篇换掉', 'doc-1', 'replace')).rejects.toMatchObject({ code: 'surface_port_unavailable' })
    expect(readProject(later)).toEqual(before)
  })

  it('a named script that is not there is refused instead of landing in another one', async () => {
    const id = await oneScript('点错了篇')
    const before = readProject(id)
    await expect(writeScript(id, '不该写进去', 'doc-gone')).rejects.toMatchObject({ code: 'document_not_found' })
    expect(readProject(id)).toEqual(before)
  })
})
