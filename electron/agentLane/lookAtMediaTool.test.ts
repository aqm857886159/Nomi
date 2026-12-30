// 从模型那扇门进：写一条 inspect_media / search_media，看窗口写好的那句话一路走回来还剩什么。
// 主进程的登记、端口、执行器、适配器，窗口的协调器和登记的那个处理函数，中间的预加载桥都是产品自己的；
// 替身只有 Electron 的收发（每过一次照真的那样复制一份）、磁盘上的项目身份和素材库列表。
import { EventEmitter } from 'node:events'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const main = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, payload: unknown) => unknown>(),
  listeners: new Map<string, (event: unknown, payload: unknown) => void>(),
}))
vi.mock('electron', () => ({ ipcMain: {
  handle: (channel: string, handler: (event: IpcMainInvokeEvent, payload: unknown) => unknown) => main.handlers.set(channel, handler as never),
  on: (channel: string, listener: (event: IpcMainEvent, payload: unknown) => void) => main.listeners.set(channel, listener as never),
} }))
vi.mock('../ipcSenderGuard', () => ({ assertTrustedSender: () => undefined, assertTrustedFireAndForget: () => true }))

import { acrossContextBridge } from '../../tests/setup/acrossContextBridge'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurfaceCoordinator } from '../../src/workbench/project/projectCanvasReadSurface'
import { executeAssetReadTarget } from '../../src/workbench/timeline/agent/phase4CapabilityTargets'
import { registerMainCanvasReadExecutionRuntime } from '../capabilityCore/canvasReadExecutionRuntime'
import { registerCanvasReadSurfaceIpc } from '../capabilityCore/canvasReadSurfaceIpc'
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from '../capabilityCore/canvasReadSurfaceRegistry'
import { createPiPhase4SurfaceTransportAdapter } from '../capabilityCore/phase4SurfaceTransportAdapters'
import { createCanvasReadSurfacePreloadBridge } from '../surfacePortPreloadBridge'
import { createLaneExtendedDesktopPorts } from './laneExtendedDesktopPorts'
import { extendedLaneInputs } from '../../tests/setup/extendedLanePorts'

let closeWindow: () => void = () => undefined
let library: () => Promise<{ items: unknown[]; cursor: null }>

/** 开一个项目，主进程和窗口两边都是产品的接法；回来的是模型手里那两只媒体读动词（search_media / inspect_media）。 */
async function openWindow() {
  const inWindow = new Map<string, Set<(payload: unknown) => void>>()
  const frame = { routingId: 3, processId: 2, url: 'file:///nomi/index.html', detached: false, isDestroyed: () => false,
    send: (channel: string, payload: unknown) => inWindow.get(channel)?.forEach((listener) => listener(structuredClone(payload))) }
  const event = { sender: Object.assign(new EventEmitter(), { id: 1, mainFrame: frame, isDestroyed: () => false }), senderFrame: frame } as unknown as IpcMainInvokeEvent

  const ownerAuthority = createSurfaceOwnerAuthority()
  const registry = createCanvasReadSurfaceRegistry({ ownerAuthority, resolveProjectIdentity: async (projectId) => ({
    projectId, immutableProjectUuid: '00000000-0000-4000-8000-000000000001', projectGeneration: 1, canonicalRootPath: '/p', canonicalRootDigest: 'root' }) })
  const surface = registerCanvasReadSurfaceIpc({ registry, ownerAuthority, readProjectForOpening: async (id) => ({ id }) })
  const { executor } = registerMainCanvasReadExecutionRuntime({ surfaceRegistry: registry })

  const bridge = acrossContextBridge(createCanvasReadSurfacePreloadBridge(
    async (channel, payload) => structuredClone(await main.handlers.get(channel)!(event, structuredClone(payload))),
    {
      subscribe: (channel, listener) => {
        const listeners = inWindow.get(channel) ?? new Set()
        inWindow.set(channel, listeners.add(listener))
        return () => listeners.delete(listener)
      },
      send: (channel, payload) => main.listeners.get(channel)!(event, structuredClone(payload)),
    },
  ))
  const coordinator = createProjectCanvasReadSurfaceCoordinator({ getSurfaceBridge: () => bridge, createSurfaceInstanceId: () => 'surface' })
  closeWindow = registerProjectCanvasReadSurfaceCoordinator(coordinator)
  coordinator.registerAssetReadSource(executeAssetReadTarget)
  const epoch = coordinator.beginHydration()
  await epoch.readProject('project-a')
  const binding = (await epoch.commitCanvasRead('project-a'))!

  const session = surface.openBoundProjectSession(event, binding)
  const phase4 = createPiPhase4SurfaceTransportAdapter({ registry, session, requestId: 'request', executor })
  const lane = createLaneExtendedDesktopPorts({ ...extendedLaneInputs(binding.binding), phase4 })
  return {
    inspectMedia: lane.tools.find(({ name }) => name === 'inspect_media')!,
    searchMedia: lane.tools.find(({ name }) => name === 'search_media')!,
  }
}

/** 模型收到的那份失败。 */
async function whatTheAgentReads(assetId: string) {
  const outcome = await (await openWindow()).inspectMedia.execute({ assetId }, { toolCallId: 'look', signal: new AbortController().signal })
  if (outcome.ok) throw new Error(`没有拒绝：${outcome.text}`)
  return outcome.failure
}

beforeEach(() => {
  library = async () => ({ items: [], cursor: null })
  vi.stubGlobal('window', { nomiDesktop: { assets: { list: () => library() } } })
  useGenerationCanvasStore.setState({ nodes: [{
    id: 'node-d', kind: 'video', title: '备选', position: { x: 0, y: 0 },
    result: { id: 'node-d-r1', type: 'video', url: 'nomi-local://project-a/assets/d.mp4', createdAt: 1 },
  }] })
})
afterEach(() => {
  closeWindow()
  vi.unstubAllGlobals()
  useGenerationCanvasStore.setState({ nodes: [] })
  main.handlers.clear()
  main.listeners.clear()
})

// 真模型那几次：Agent 拿画布给的编号去查素材库，只收到「这一步没做成」和一句付费提醒，就停下来问人了。
describe('inspect_media 查素材库里没有的编号 + search_media 按条件搜库', () => {
  const versionHelp = 'It has no library asset, so it cannot be passed in shot references yet — save or re-import it to the library first, or use a library assetId from search_media.'
  const shotHelp = "Shot references only accept library assetIds from search_media (or a canvas version id linked to one); to reuse another card's look across shots, pass its id in anchorIds."

  it.each([
    ['node-d-r1', 'node-d-r1 is a version of canvas shot node-d "备选"', versionHelp],
    ['node-d', 'node-d is canvas shot node-d "备选"', shotHelp],
    ['node-d:node-d-r1', 'node-d:node-d-r1 is a version of canvas shot node-d "备选"', versionHelp],
  ])('%s：说出它是画布上的哪个镜头、编号该写到哪', async (assetId, which, help) => {
    const failure = await whatTheAgentReads(assetId)
    expect(failure.code).toBe('media_not_found')
    expect(failure.message).toContain(
      `${which}, not library media. For the timeline, write ${assetId} as sourceId (no lookup needed). ${help}`,
    )
    expect(JSON.stringify(failure)).not.toMatch(/paid|付费|不要重复提交|approval|capability_execution_failed/i)
  })

  it('画布版本编号在素材库里有对应素材时，inspect_media 一次就能找到', async () => {
    library = async () => ({
      items: [{
        id: 'asset-d', name: 'generated-d.mp4', userId: 'local', projectId: 'project-a',
        createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-25T00:00:00.000Z',
        data: { mediaType: 'video', contentType: 'video/mp4', url: 'nomi-local://project-a/assets/d.mp4', ownerNodeId: 'node-d' },
      }],
      cursor: null,
    })
    const outcome = await (await openWindow()).inspectMedia.execute({ assetId: 'node-d-r1' }, { toolCallId: 'look', signal: new AbortController().signal })
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.text).toContain('"id":"asset-d"')
  })

  it('search_media 按关键词与类型过滤项目素材库，且可按画布镜头标题命中关联素材', async () => {
    library = async () => ({
      items: [
        {
          id: 'asset-rain', name: '雨夜街口.mp4', userId: 'local', projectId: 'project-a',
          createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z',
          data: { mediaType: 'video', contentType: 'video/mp4', url: 'nomi-local://project-a/assets/rain.mp4' },
        },
        {
          id: 'asset-still', name: '雨夜静帧.png', userId: 'local', projectId: 'project-a',
          createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-25T00:00:00.000Z',
          data: { mediaType: 'image', contentType: 'image/png', url: 'nomi-local://project-a/assets/still.png' },
        },
      ],
      cursor: null,
    })
    const { searchMedia } = await openWindow()
    const outcome = await searchMedia.execute({ query: '雨夜', kinds: ['video'], limit: 10 }, { toolCallId: 'search-1', signal: new AbortController().signal })
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      const parsed = JSON.parse(outcome.text) as { operation: string; total: number; media: Array<{ id: string; kind: string }> }
      expect(parsed.operation).toBe('search_media')
      expect(parsed.total).toBe(1)
      expect(parsed.media.map((item) => item.id)).toEqual(['asset-rain'])
    }
  })

  it('哪里都没有的编号：说没有，不说成画布镜头', async () => {
    const failure = await whatTheAgentReads('node-zzz')
    expect(failure.code).toBe('media_not_found')
    expect(failure.message).toContain('Nothing is called node-zzz')
    expect(failure.message).not.toMatch(/canvas shot|sourceId/)
    expect(JSON.stringify(failure)).not.toMatch(/paid|付费|不要重复提交|approval|capability_execution_failed/i)
  })

  it('窗口里没写话的失败照旧：只有码，没有路径', async () => {
    library = async () => { throw new Error('EACCES: /Users/someone/private') }
    const failure = await whatTheAgentReads('node-d')
    expect(failure.code).toBe('capability_execution_failed')
    expect(JSON.stringify(failure)).not.toMatch(/EACCES|Users|canvas shot/)
  })
})
