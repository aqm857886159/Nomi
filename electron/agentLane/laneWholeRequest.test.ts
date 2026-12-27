// 目标：真发给模型的那一整份请求，一句都不能悄悄少。
//
// pi 收到我们自己的系统提示以后，不会替我们拼「有哪些工具」和「纪律」那两段；哪天拼装的地方挪了、漏了，
// 不报错，只是助手忘了导演台、提问卡那几条规矩。这里走桌面真的那套装配，把发出去的请求和写着这些话的源头逐句对。
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { buildWorld } from '../../tests/world'
import type { DesktopCanvasReadRuntime } from '../capabilityCore/canvasReadMainRuntime'
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from '../capabilityCore/canvasReadSurfaceRegistry'
import { openAndCommit } from '../capabilityCore/canvasReadSurfaceTestSupport'
import { projectDirById } from '../projects/repository'
import { ensureWorkspaceProjectIdentity } from '../workspace/workspaceProjectIdentity'
import { buildAgentSystemPrompt, buildLanguageRule } from '../harness/context/agentContext'
import { createDesktopLaneDependencies } from './laneDesktopRuntime'
import { LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'

const desktopWorld = vi.hoisted(() => ({ userData: '', baseURL: '', registry: undefined as unknown }))
vi.mock('electron', () => ({ app: { getPath: () => desktopWorld.userData, getName: () => 'Nomi', getVersion: () => '0.0.0', getAppPath: () => desktopWorld.userData, isPackaged: false },
  ipcMain: { handle: () => undefined, on: () => undefined }, safeStorage: { isEncryptionAvailable: () => false } }))
vi.mock('../capabilityCore/canvasReadSurfaceRuntime', () => ({ canvasReadSurfaceRuntime: { get registry() { return desktopWorld.registry } } }))
vi.mock('../ai/textBrainResolver', async (original) => ({ ...await original<object>(), chooseTextModel: () => ({
  vendor: { key: 'fixture', name: 'Fixture', enabled: true, baseUrlHint: desktopWorld.baseURL, authType: 'bearer' },
  model: { modelKey: 'fixture', vendorKey: 'fixture', labelZh: 'Fixture', kind: 'text', enabled: true }, apiKey: 'fixture' }) }))
vi.mock('node:module', async (original) => {
  const actual = await original<typeof import('node:module')>()
  const bridge = { migrateLaneLegacy: async () => undefined,
    openDesktopLaneWorkspace: async (options: Parameters<typeof import('./laneWorkspace.mjs')['openLaneWorkspace']>[0]) =>
      (await import('./laneWorkspace.mjs')).openLaneWorkspace(options) }
  const createRequire = (from: string) => (id: string) => id === './laneNativeLoader.cjs' ? bridge : actual.createRequire(from)(id)
  return { ...actual, createRequire, default: { ...actual, createRequire } }
})

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

it('开口第一轮：身份、每个工具的菜单和纪律、回复语言、工具单子都在，一轮只发该发的几次', async () => {
  const world = buildWorld({ builtinSeeds: false })
  cleanups.push(async () => world.cleanup(), async () => deactivate())
  const deactivate = world.activate()
  desktopWorld.userData = world.userDataDir
  const root = projectDirById((world.projects[0] as { id: string }).id)!
  const http = await createHttpFixture([
    { type: 'tool', calls: [{ id: 'call-1', name: 'nomi_request_tools', arguments: { group: 'coding' } }] },
    { type: 'text', text: '好。' }, { type: 'text', text: '好的。' }, { type: 'text', text: '多余的一次。' }] as never)
  cleanups.push(http.close)
  desktopWorld.baseURL = http.baseURL
  const identity = await ensureWorkspaceProjectIdentity(root)
  const ownerAuthority = createSurfaceOwnerAuthority()
  const owner = ownerAuthority.capture({ contents: {}, frame: {}, webContentsId: 1, processId: 2,
    frameRoutingId: 3, origin: 'file://', isLive: () => true })
  const registry = createCanvasReadSurfaceRegistry({ ownerAuthority,
    resolveProjectIdentity: async () => ensureWorkspaceProjectIdentity(root) })
  desktopWorld.registry = registry
  const { binding } = await openAndCommit(registry, owner, { projectId: identity.projectId,
    suspension: registry.suspend(owner, { surfaceInstanceId: 'fixture' }) })
  const surface = { executor: {}, surfacePortRuntime: { createCanvasWritePort: () => ({}) }, surfaceCapture: {
    openProjectSession: () => registry.openProjectSession(owner, binding), assertProjectSession: () => undefined,
  } } as unknown as DesktopCanvasReadRuntime
  const event = {} as IpcMainInvokeEvent
  const desktop = createDesktopLaneDependencies(surface, () => undefined)
  const workspace = await desktop.openWorkspace(event, { binding })
  cleanups.push(() => workspace.close())
  await desktop.configure(event, { context: { approvalPolicy: { mode: 'request' } } }, workspace)
  await workspace.execute({ kind: 'prompt', text: '先看看这个项目里有什么' })
  await workspace.execute({ kind: 'prompt', text: '再说一句' })

  // 第一句两次（要工具、再回答），第二句一次。换成 pi 跑这一轮以后，不许多出一次。
  expect(http.requests).toHaveLength(3)
  type Wire = { messages: { role: string; content: string }[]; tools: { function: { name: string; description: string } }[] }
  const [first, second, third] = http.requests.map((request) => request.body as unknown as Wire)
  const system = first!.messages[0]!
  expect(system.role).toBe('system')
  const lines = new Set(system.content.split('\n'))
  const missing = LANE_MODEL_TOOL_CATALOG.flatMap((spec) => [
    `- ${spec.name}: ${spec.promptSnippet}`,
    ...(spec.promptGuidelines ?? []).filter((line) => line.trim()).map((line) => `- ${line.trim()}`),
  ]).flatMap((text) => text.split('\n')).filter((line) => !lines.has(line))
  expect(missing).toEqual([])
  expect(system.content.startsWith(buildAgentSystemPrompt())).toBe(true)
  expect(system.content.endsWith(buildLanguageRule())).toBe(true)
  // pi 自己的身份（写代码的助手）和它的说明书路径一个字也不许进来。
  expect(system.content).not.toMatch(/operating inside pi|pi-coding-agent/)

  const sent = new Map(first!.tools.map((tool) => [tool.function.name, tool.function.description]))
  // 每个工具的整段说明只在工具单子里发一份，逐字在。
  expect(LANE_MODEL_TOOL_CATALOG.filter((spec) => !sent.get(spec.name)?.startsWith(spec.description)).map((spec) => spec.name)).toEqual([])
  expect(LANE_MODEL_TOOL_CATALOG.filter((spec) => system.content.includes(spec.description)).map((spec) => spec.name)).toEqual([])
  // 前面那一段每次都一样，服务商才认得出是同一段、按便宜的价钱算。
  for (const later of [second!, third!]) expect(later.messages[0]).toEqual(system)
  expect(third!.tools).toEqual(second!.tools)
  expect(third!.messages.map(({ role }) => role)).toEqual(['system', 'user', 'assistant', 'tool', 'assistant', 'user'])
  expect(third!.messages.filter(({ role }) => role === 'user').map(({ content }) => content)).toEqual(['先看看这个项目里有什么', '再说一句'])
})
