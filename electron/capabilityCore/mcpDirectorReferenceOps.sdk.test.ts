// 对外 MCP 的摆位参考 / 运镜参考（nomi_canvas_edit 的 create_staging_reference / create_camera_move）用**官方 SDK** 实调。
//
// 链路全是真的：官方 SDK 客户端（StreamableHTTPClientTransport）→ 本机 HTTP 端点（startMcpHttpServer）→ 协议层
// （createNomiMcpServer，经回环 RPC 的 createLoopbackMcpHttpSession，与桌面同一扇门）→ 主进程 RPC（startRpcServer，
// 项目会话租约 + 连接证明）→ 渲染端的画布写口。只有两处替身：项目会话权威（租约验过即给项目）和渲染端那一跳
// （记下收到的操作，回一份领域结果）——渲染端怎么执行这两个操作见 src/workbench/capability/mcpDirectorReferenceOps.test.ts。
//
// 2026-10-16 V-3dbox 用同一种方式实调，两个操作都回 capability_unsupported：主进程把它们落到了只认三种操作的
// 无头分支（dispatcher.ts），从没送到渲染端。工具面快照照样绿——所以这里不比快照，只认线上真回包。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { mcpHttpIdentityHeaders } from './mcpHttpEndpoint'
import { canvasReadSurfaceRuntime } from './canvasReadSurfaceRuntime'
import { createLoopbackMcpHttpSession, startMcpHttpServer, type McpHttpServerHandle } from './mcpHttpServer'
import { startRpcServer, type RpcServerHandle } from './rpcServer'
import { desktopT } from '../desktopStrings'
import { buildWorld } from '../../tests/world'
import { readProjectAsync, type ProjectRecord } from '../projects/repository'
import { openAndCommit } from './canvasReadSurfaceTestSupport'
import { ensureToken, readToken, signMcpClient } from './security'

const capabilityRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-director-ops-'))
const PROJECT_ID = 'project-director-ops'

let leasedProjectId = PROJECT_ID

type RendererCall = { op: string; payload: Record<string, unknown> }
let rendererCalls: RendererCall[] = []
let canRead = false

vi.mock('electron', () => ({
  app: { getPath: () => capabilityRoot, getAppPath: () => process.cwd() },
}))

vi.mock('./rendererBridge', () => ({
  isRendererAvailable: () => true,
  requestRenderer: async (op: string, payload: Record<string, unknown>) => {
    if (op === 'canvas.read-doc') return {
      nodes: [
        { id: 'node-v1', kind: 'video', categoryId: 'shots' }, { id: 'node-k1', kind: 'image', categoryId: 'shots' },
        { id: 'frame-v1', kind: 'image', categoryId: 'shots', meta: { storyboardKeyframe: true } },
        { id: 'frame-gone', kind: 'image', categoryId: 'shots', meta: { storyboardKeyframe: true } },
        { id: 'character', kind: 'image', categoryId: 'cast' },
      ],
      edges: [{ id: 'e-1', source: 'frame-v1', target: 'node-v1', mode: 'first_frame' }],
    }
    rendererCalls.push({ op, payload })
    if (op === 'timeline.write') return { operation: 'apply_edit_plan', ok: true, revision: 'r-2', applied: true, changeId: 'timeline:v1:p-1' }
    if (op !== 'canvas.write') throw new Error(`这条用例不该走到渲染端的 ${op}`)
    const input = payload.input as { operation: string }
    // 这几个的结果形状照 canvasWriteResultSchema（渲染端真实返回的就是这些形状，见 mcpDirectorReferenceOps.test.ts）。
    const receipt = { applied: true, operation: input.operation, proposalId: `p-${input.operation}`, changeId: `canvas:v1:p-${input.operation}`, reconciliation: { ok: true, deviationCount: 0 } }
    if (input.operation === 'tidy_canvas') return { ...receipt, affectedNodeIds: [], categoryId: 'shots', nodeCount: 2 }
    if (input.operation === 'set_node_text') return { ...receipt, affectedNodeIds: ['text-1'],
      ...(payload.returnReplacedText === true ? { replacedText: 'old line' } : {}) }
    if (input.operation === 'propose_storyboard_plan') return { ...receipt, result: { ok: true } }
    return input.operation === 'create_camera_move'
      ? { applied: true, operation: input.operation, proposalId: 'p-camera', changeId: 'canvas:v1:p-camera', result: { cameraMoveNodeId: 'director-camera', targetNodeId: 'node-v1' }, reconciliation: { ok: true, deviationCount: 0 } }
      : { applied: true, operation: input.operation, proposalId: 'p-staging', changeId: 'canvas:v1:p-staging', result: { stagingNodeId: 'director-staging', targetNodeId: 'node-k1' }, reconciliation: { ok: true, deviationCount: 0 } }
  },
  requestRendererDecision: async (op: string) => { throw new Error(`这条用例不该等人：${op}`) },
}))

let rpc: RpcServerHandle | null = null
let http: McpHttpServerHandle | null = null
let client: Client | null = null

beforeEach(async () => {
  vi.stubEnv('NOMI_CAPABILITY_DIR', capabilityRoot)
  ensureToken()
  rendererCalls = []
  canRead = false
  leasedProjectId = PROJECT_ID
  rpc = await startRpcServer({
    runTask: async () => { throw new Error('这条用例不花钱') },
    projectSessionAuthority: {
      verifyLease: vi.fn(async () => ({
        projectId: leasedProjectId,
        scopeSet: canRead ? ['canvas:write', 'canvas:read'] : ['canvas:write'],
        immutableProjectUuid: '44444444-4444-4444-8444-444444444444',
        projectGeneration: 1,
        canonicalRootDigest: 'root-digest',
      })),
    } as never,
  })
  const rpcPort = rpc.port
  http = await startMcpHttpServer({
    port: 0,
    sessionFor: (identity) => createLoopbackMcpHttpSession({
      identity,
      rpc: () => ({ port: rpcPort, token: readToken() ?? '' }),
      fetchImpl: fetch,
      getLocale: () => 'en',
    }),
  })
  client = new Client({ name: 'nomi-director-ops-test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(http.url), {
    requestInit: { headers: mcpHttpIdentityHeaders('codex', signMcpClient('codex') ?? '') },
  }))
})

afterEach(async () => {
  await client?.close().catch(() => {})
  await http?.close()
  await rpc?.close()
  client = null
  http = null
  rpc = null
})

const canvasEdit = (args: Record<string, unknown>) => callNomi('nomi_canvas_edit', args)

async function callNomi(name: string, args: Record<string, unknown>) {
  return client!.callTool({ name, arguments: { leaseHandle: 'verified-lease', projectId: PROJECT_ID, ...args } }) as Promise<{
    isError?: boolean
    content: Array<{ text?: string }>
    structuredContent?: { nomiOutcome?: Record<string, unknown> }
  }>
}

describe('external MCP staging / camera-move references (official SDK, Streamable HTTP)', () => {
  it('returns the prior text over both MCP representations only with read scope', async () => {
    const args = { operation: 'set_node_text', nodeId: 'text-1', text: 'new line' }
    const blind = await canvasEdit(args)
    expect(blind.isError).not.toBe(true)
    expect(blind.structuredContent).toMatchObject({ applied: true })
    expect(JSON.stringify(blind)).not.toContain('old line')
    canRead = true
    const reply = await canvasEdit(args)
    expect(reply.structuredContent).toMatchObject({ replacedText: 'old line' })
    expect(JSON.parse(reply.content[0]!.text!)).toMatchObject({ replacedText: 'old line' })
    expect(JSON.stringify(await canvasEdit({ ...args, mode: 'append' }))).not.toContain('old line')
  })

  it('create_camera_move reaches the live renderer write and comes back applied', async () => {
    const result = await canvasEdit({ operation: 'create_camera_move', shotClientId: 'node-v1', move: 'push_in' })
    expect(result.structuredContent?.nomiOutcome?.errorCode).toBeUndefined()
    expect(result.isError).not.toBe(true)
    expect(rendererCalls).toEqual([expect.objectContaining({
      op: 'canvas.write',
      payload: expect.objectContaining({ projectId: PROJECT_ID, input: expect.objectContaining({ operation: 'create_camera_move', shotClientId: 'node-v1', move: 'push_in' }) }),
    })])
  })

  it('create_staging_reference reaches the live renderer write and comes back applied', async () => {
    const result = await canvasEdit({ operation: 'create_staging_reference', shotClientId: 'node-k1', characters: [{ name: 'A' }, { name: 'B' }], layout: 'facing' })
    expect(result.structuredContent?.nomiOutcome?.errorCode).toBeUndefined()
    expect(result.isError).not.toBe(true)
    expect(rendererCalls).toEqual([expect.objectContaining({
      op: 'canvas.write',
      payload: expect.objectContaining({ projectId: PROJECT_ID, input: expect.objectContaining({ operation: 'create_staging_reference', layout: 'facing' }) }),
    })])
  })

  it('the receipt ids are minted by the main process per operation', async () => {
    await canvasEdit({ operation: 'create_camera_move', shotClientId: 'node-v1', move: 'push_in' })
    const payload = rendererCalls[0]?.payload ?? {}
    expect(payload.receiptProposalId).toEqual(expect.stringMatching(/^mcp-canvas:create_camera_move:/))
    expect(payload.approvalId).toEqual(expect.stringMatching(/^mcp-canvas-approval:create_camera_move:/))
  })
})

// 2026-10-17：说明书里写着能做、线上却回 capability_unsupported 的另外几个画布操作（V-3dbox 第五轮）。
// 同一条真链路（官方 SDK → HTTP 端点 → 协议层 → 主进程 RPC + 租约 → 渲染端），只认线上真回包。
describe('external MCP canvas operations that used to answer capability_unsupported (official SDK)', () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ['tidy_canvas', { operation: 'tidy_canvas', categoryId: 'shots' }],
    ['set_node_text', { operation: 'set_node_text', nodeId: 'text-1', text: 'hello', mode: 'replace' }],
    ['propose_storyboard_plan', { operation: 'propose_storyboard_plan', title: 'T', anchors: [], shots: [{ index: 1, shotKind: 'image', durationSec: 0, anchorIds: [], prompt: 'p' }] }],
  ]

  it.each(cases)('%s reaches the live renderer write and comes back applied', async (operation, args) => {
    const result = await canvasEdit(args)
    expect(result.structuredContent?.nomiOutcome?.errorCode).not.toBe('capability_unsupported')
    expect(result.isError).not.toBe(true)
    expect(rendererCalls).toEqual([expect.objectContaining({
      op: 'canvas.write',
      payload: expect.objectContaining({ projectId: PROJECT_ID, input: expect.objectContaining({ operation }) }),
    })])
  })

  // 排进时间轴归 nomi_timeline_edit（2026-12-23）：照旧写法调过来，回话里就带着照抄能用的新写法，画布一下没动。
  it('arrange_storyboard_to_timeline answers with the call that replaced it', async () => {
    const result = await canvasEdit({ operation: 'arrange_storyboard_to_timeline', shotNodeIds: ['a', 'b'] })
    expect(result.isError).toBe(true)
    // 只读得到正文的客户端也要看得见，不能只放在结构化结果里。
    const text = result.content.map((part) => part.text).join('')
    expect(text).toContain('nomi_timeline_edit with plan.operations [{"kind":"place","items":[{"sourceId":"shot node id"}]}]')
    expect(rendererCalls).toEqual([])
  })
})

// 这个客户端没声明能弹确认框。创作者要的是「一批镜头出完，Agent 能把它们接到片尾」，不管哪个操作来做这件事：
// 2026-12-23 旧操作删掉时，守着它的那一行也跟着删了，新操作换成「问不了就拒」没人发现。所以这条按要做成的事写，不按操作名写。
describe('a client that cannot show a confirm form (official SDK)', () => {
  let closeProject = () => {}
  // 时间轴只改得到窗口里开着的项目：真建一个、真登记成打开，画布从窗口读。
  beforeEach(async () => {
    const { registry, ownerAuthority } = canvasReadSurfaceRuntime
    const world = buildWorld({ builtinSeeds: false, projects: [{ name: 'open in a window' }] })
    const restoreEnv = world.activate()
    leasedProjectId = (world.projects[0] as ProjectRecord).id
    let windowOpen = true
    const owner = ownerAuthority.capture({ contents: {}, frame: {}, webContentsId: 1, processId: 1, frameRoutingId: 1, origin: 'file://', isLive: () => windowOpen })
    let authority: Parameters<typeof registry.release>[1]['authority'] | undefined
    closeProject = () => {
      try {
        if (authority) registry.release(owner, { authority })
      } finally {
        windowOpen = false
        restoreEnv()
        world.cleanup()
      }
    }
    const suspension = registry.suspend(owner, { surfaceInstanceId: 'test-window' })
    authority = suspension
    authority = await openAndCommit(registry, owner, { projectId: leasedProjectId, suspension }, readProjectAsync)
  })
  afterEach(() => closeProject())

  const append = { kind: 'place', items: [{ sourceId: 'node-k1' }, { sourceId: 'node-v1' }] }
  const apply = (...operations: unknown[]) => callNomi('nomi_timeline_edit', {
    operation: 'apply', plan: { planId: 'p-1', baseRevision: 'r-1', summary: 's', operations },
  })

  const appendFrame = { kind: 'place', items: [{ sourceId: 'node-k1' }, { sourceId: 'frame-v1' }] }

  it.each([
    ['the finished shots', append],
    ['the first frame of a shot whose video is not done', appendFrame],
  ])('can still append %s to the end of the timeline', async (_name, operation) => {
    const result = await apply(operation)
    expect(result.isError).not.toBe(true)
    expect(rendererCalls).toEqual([{
      op: 'timeline.write',
      payload: expect.objectContaining({ projectId: leasedProjectId, operation: 'apply', plan: expect.objectContaining({ operations: [operation] }) }),
    }])
  })

  it.each([
    ['insert in the middle', () => apply({ ...append, beforeClipId: 'clip-1' })],
    ['insert a first frame in the middle', () => apply({ ...appendFrame, beforeClipId: 'clip-1' })],
    ['append the first frame of a shot that is gone', () => apply({ kind: 'place', items: [{ sourceId: 'frame-gone' }] })],
    ['append a character picture', () => apply({ kind: 'place', items: [{ sourceId: 'character' }] })],
    ['replace a picture', () => apply({ kind: 'replace', clipId: 'clip-1', sourceId: 'node-v1' })],
    ['move', () => apply({ kind: 'move', clipId: 'clip-1', startFrame: 30 })],
    ['trim', () => apply({ kind: 'trim', clipId: 'clip-1', edge: 'right', deltaFrame: -30 })],
    ['remove', () => apply({ kind: 'remove', clipIds: ['clip-1'] })],
    ['append, then remove a clip', () => apply(append, { kind: 'remove', clipIds: ['clip-1'] })],
    ['undo', () => callNomi('nomi_timeline_edit', { operation: 'undo', changeId: 'timeline:v1:p-1', expectedRevision: 'r-1' })],
  ])('cannot %s: nothing reaches the timeline and the reply says where to do it', async (_name, call) => {
    const result = await call()
    expect(result.structuredContent?.nomiOutcome).toMatchObject({ applied: false, denied: true, reason: 'client_cannot_confirm' })
    expect(result.content.map((part) => part.text).join('')).toBe(desktopT('timeline.unsupported', {}, 'en'))
    expect(rendererCalls).toEqual([])
  })
})
