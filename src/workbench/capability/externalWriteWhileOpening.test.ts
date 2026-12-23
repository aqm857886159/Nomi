// 外部（MCP）往一个项目里写，创作者恰好在这时打开、切走或离开它：两边写的都要在。
// 主进程那一半（登记表、写盘队列、网关）和窗口那一半（打开 / 保存 / 写画布）都用真代码，盘是真目录；
// 替身只有 IPC 本身（structuredClone 一来一回），好让测试把某一次往返停在半路。
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../../scripts/_test-temp.mjs'

const main = vi.hoisted(() => ({ root: '', askCreator: async (): Promise<boolean> => true }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: (name: string) => path.join(main.root, name), getAppPath: () => process.cwd(), getName: () => 'Nomi', getVersion: () => '0.25.1', on: () => {} },
  ipcMain: { on: () => {}, handle: () => {} },
}))
vi.mock('../../../electron/capabilityCore/rendererBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../electron/capabilityCore/rendererBridge')>()
  const { capabilityApplyFailure } = await import('../../../electron/shared/capabilityApplyReply')
  const { handleCapabilityApply } = await import('./capabilityApplyHandler')
  return {
    ...actual,
    isRendererAvailable: () => true,
    requestRenderer: async (op: string, payload: unknown) => {
      try {
        return structuredClone(await handleCapabilityApply(op, structuredClone(payload)))
      } catch (error) {
        const reply = capabilityApplyFailure(error)
        throw reply.projectNotOpen ? new actual.ProjectNotOpenInWindowError(String(reply.error)) : new Error(reply.error)
      }
    },
    requestRendererDecision: async () => ({ confirmed: await main.askCreator() }),
  }
})

import { addProjectNodes, createNamedProject } from '../../../electron/capabilityCore/core'
import { canvasReadSurfaceRuntime } from '../../../electron/capabilityCore/canvasReadSurfaceRuntime'
import { createProjectGateway } from '../../../electron/capabilityCore/gateway'
import { readProject, saveProject } from '../../../electron/projects/repository'
import { readProjectForOpening } from '../../../electron/projects/projectOpenRead'
import { getWorkspaceRepositoryDeps } from '../../../electron/runtimePaths'
import { enqueueProjectWrite } from '../../../electron/workspace/workspaceRepository'
import type { CanvasReadSurfaceBridge, SurfaceSuspensionWire } from '../../../electron/shared/surfacePortBinding'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurfaceCoordinator } from '../project/projectCanvasReadSurface'
import { createWorkbenchProjectPersistenceService } from '../project/projectPersistenceService'
import { suspendProjectSession } from '../project/useProjectWindowLifecycle'
import { persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'

type Step = 'openReply' | 'save'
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

function createWindow() {
  const { registry, ownerAuthority } = canvasReadSurfaceRuntime
  const owner = ownerAuthority.capture({ contents: {}, frame: {}, webContentsId: 1, processId: 1, frameRoutingId: 1, origin: 'file://', isLive: () => true })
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
      commitCanvasRead: async (input: { projectId: string; suspension: SurfaceSuspensionWire }) => structuredClone({ binding: await registry.commitCanvasRead(owner, signed(input)) }),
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
    async open(projectId: string): Promise<boolean> {
      hydrating = true
      let opening: Awaited<ReturnType<typeof suspendProjectSession>> | null = null
      try {
        opening = await suspendProjectSession(projectSurface, () => true, unbind)
        activeId = null
        const project = await service.hydrateProject(projectId, opening)
        if (!project) return false
        activeId = project.id
        const bound = service.bindProjectPersistence({
          project, isHydrating: () => hydrating, canPersist: () => activeId === project.id, onSaved: () => {}, onSaveError: (error) => { throw error },
        })
        let unbound: Promise<void> | undefined
        unbind = () => (unbound ??= bound())
        await opening.commitCanvasRead(project.id)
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
    autosave: persistActiveWorkbenchProjectNow,
    dispose: unregister,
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
  await saveProject(id, { ...record, payload: { ...(record.payload as object), generationCanvas: {
    nodes: [{ id: MINE, kind: 'text', title: '创作者的镜头', prompt: '原来的字', position: { x: 0, y: 0 }, categoryId: 'shots', shotIndex: 1 }], edges: [], groups: [],
  } } })
  return id
}
const addFromOutside = (projectId: string, ...titles: string[]) =>
  addProjectNodes(createProjectGateway(projectId), titles.map((title) => ({ kind: 'text', title })), projectId)

let nomi: ReturnType<typeof createWindow>
beforeEach(() => {
  main.root = makeTempDir('nomi-external-while-opening-')
  main.askCreator = async () => true
  fs.mkdirSync(path.join(main.root, 'userData'), { recursive: true })
  vi.stubEnv('NOMI_SETTINGS_DIR', path.join(main.root, 'settings'))
  vi.stubEnv('NOMI_PROJECTS_DIR', path.join(main.root, 'projects'))
  vi.stubGlobal('window', {
    nomiDesktop: { projects: {
      save: async (id: string, record: unknown) => {
        const saved = structuredClone(record)
        await passGate('save')
        return { ok: true, value: structuredClone(await saveProject(id, saved)) }
      },
    } },
    localStorage: { getItem: () => null, setItem: () => {} },
    dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {},
  })
  nomi = createWindow()
})
afterEach(async () => {
  gates.clear()
  await nomi.backToLibrary().catch(() => {})
  nomi.dispose()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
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
    expect(titlesOnDisk(leaving)).toEqual(['创作者的镜头'])
    lastSave.release()
    await opening
    await outside
    expect(titlesOnDisk(leaving)).toEqual(['创作者的镜头', '外部的镜头'])
    expect(nodesOnDisk(leaving)[0].prompt).toBe('走之前改的字')
    expect(titlesOnDisk(next)).toEqual(['创作者的镜头'])
  })
})
