import type { IpcMainInvokeEvent } from 'electron'
import fs from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { buildWorld } from '../../tests/world'
import type { DesktopCanvasReadRuntime } from '../capabilityCore/canvasReadMainRuntime'
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from '../capabilityCore/canvasReadSurfaceRegistry'
import { openAndCommit } from '../capabilityCore/canvasReadSurfaceTestSupport'
import { agentApprovalPolicySettingsPath, readAgentApprovalPolicy } from '../settings/agentApprovalPolicySettings'
import { configReadFailure } from '../configFileStore'
import { desktopT } from '../i18n'
import { projectDirById } from '../projects/repository'
import { ensureWorkspaceProjectIdentity } from '../workspace/workspaceProjectIdentity'
import { createDesktopLaneDependencies } from './laneDesktopRuntime'

const desktopWorld = vi.hoisted(() => ({ userData: '', baseURL: '', registry: undefined as unknown }))
vi.mock('electron', () => ({ app: { getPath: () => desktopWorld.userData, getName: () => 'Nomi', getVersion: () => '0.0.0', getAppPath: () => desktopWorld.userData, isPackaged: false },
  ipcMain: { handle: () => undefined, on: () => undefined }, safeStorage: { isEncryptionAvailable: () => false } }))
vi.mock('../capabilityCore/canvasReadSurfaceRuntime', () => ({ canvasReadSurfaceRuntime: { get registry() { return desktopWorld.registry } } }))
vi.mock('../ai/textBrainResolver', async (original) => ({ ...await original<object>(), chooseTextModel: () => ({
  vendor: { key: 'fixture', name: 'Fixture', enabled: true, baseUrlHint: desktopWorld.baseURL, authType: 'bearer' },
  model: { modelKey: 'fixture', vendorKey: 'fixture', labelZh: 'Fixture', kind: 'text', enabled: true }, apiKey: 'fixture' }) }))
// 源码里没有编译出的 laneNativeLoader.cjs：只换这座桥，开的仍是真的工作区和真的 lane（同 tests/setup/skillCatalogBridge.ts）。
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

async function spendFixture() {
  const world = buildWorld({ builtinSeeds: false })
  cleanups.push(async () => world.cleanup(), async () => deactivate())
  const deactivate = world.activate()
  desktopWorld.userData = world.userDataDir
  const root = projectDirById((world.projects[0] as { id: string }).id)!
  const http = await createHttpFixture([{ type: 'text', text: '好。' }, { type: 'text', text: '好。' }, { type: 'text', text: '好。' }])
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
  const open = async () => {
    const workspace = await desktop.openWorkspace(event, { binding })
    cleanups.push(() => workspace.close())
    return workspace
  }
  const prompt = async (workspace: Awaited<ReturnType<typeof open>>, turn: number) => {
    await workspace.execute({ kind: 'prompt', text: `第 ${turn} 句` })
    const system = (http.requests[turn - 1]!.body.messages as Array<{ role: string; content: unknown }>)
      .filter(message => message.role === 'system')
      .map(({ content }) => typeof content === 'string' ? content : (content as Array<{ text?: string }>).map(part => part.text ?? '').join('')).join('\n')
    return (['confirmSpend', 'directSpend'] as const).filter(key => system.split('\n').includes(`- generate: ${desktopT(`agent.authority.${key}`)}`))
  }

  return { desktop, event, open, prompt }
}

it('打开时权限文件暂时不可读，恢复后不能在显示询问的工作区悄悄放行', async () => {
  const { desktop, event, open, prompt } = await spendFixture()
  const direct = { mode: 'direct' } as const
  const first = await open()
  desktop.updatePolicy(event, direct, first, null)
  await first.close()
  const file = agentApprovalPolicySettingsPath()
  const bytes = fs.readFileSync(file)
  const read = fs.readFileSync
  const busy = vi.spyOn(fs, 'readFileSync').mockImplementation(((...args: Parameters<typeof read>) => {
    if (args[0] === file) throw Object.assign(new Error('busy'), { code: 'EACCES' })
    return read(...args)
  }) as typeof read)
  const workspace = await open().finally(() => busy.mockRestore())
  expect(configReadFailure(file)?.reason).toBe('unreadable')
  expect(readAgentApprovalPolicy()).toEqual(direct)
  await desktop.configure(event, { context: { approvalPolicy: direct } }, workspace)
  expect(await prompt(workspace, 1)).toEqual(['confirmSpend'])
  expect(workspace.initialApprovalPolicy).toEqual({ mode: 'request' })
  await workspace.close()
  const next = await open()
  expect(next.initialApprovalPolicy).toEqual(direct)
  await desktop.configure(event, { context: { approvalPolicy: { mode: 'request' } } }, next)
  expect(await prompt(next, 2)).toEqual(['directSpend'])
  expect(fs.readFileSync(file)).toEqual(bytes)
})

// 从桌面装配这一层切挡位，看模型真正收到的那一句。中间任何一段接线断了，这句话就会停在「先弹费用卡」。
it('用户切到「直接生成」，模型下一轮读到的就是不先问；切回来就是先问', async () => {
  const { desktop, event, open, prompt } = await spendFixture()
  const workspace = await open()
  const said = (turn: number) => prompt(workspace, turn)
  desktop.updatePolicy(event, { mode: 'request' }, workspace)
  await desktop.configure(event, { context: { approvalPolicy: { mode: 'request' } } }, workspace)
  expect(await said(1)).toEqual(['confirmSpend'])
  expect(() => desktop.updatePolicy(event, { mode: 'direct' }, workspace, '480p')).toThrow('agent_lane_invalid_command')
  expect(readAgentApprovalPolicy().mode).toBe('request')
  desktop.updatePolicy(event, { mode: 'direct' }, workspace, null)
  expect(await said(2)).toEqual(['directSpend'])
  desktop.updatePolicy(event, { mode: 'request' }, workspace)
  // 「直接生成」时打好、还排着队的那条消息这时才轮到：它带的旧档位不许把刚切回来的「请求批准」又改掉。
  await desktop.configure(event, { context: { approvalPolicy: { mode: 'direct' } } }, workspace)
  expect(await said(3)).toEqual(['confirmSpend'])
})
