// canvas.write 的**兜底不许吞掉未知/不可用 operation**（2026-09-05 外部宿主探针 c-2 根因 B）。
//
// 修复前：dispatcher 只原生实现 3 个 operation，剩下 6 个一律递给 ctx.generationPlanning
// （一个只认 create/preview/gate_request/start 的**生成**处理器）。它收到 `tidy_canvas` 会铸一个
// op-<uuid> 再去查一个不存在的 production run，宿主拿到 `Production run not found: op-…` ——
// 一句像内部崩溃的话。而 dispatcher 自己本来就写好了正确的 501 文案，只因函数接着就永远看不到。
//
// 这两条测试钉住的是：① 未知 operation 必须回可自纠的输入错误并**列出全部合法值**；
// ② 渲染层拥有的 operation 必须回 capability_unsupported + 说清「现在这条传输上能用哪些」，
// 并且**一次都不碰 generationPlanning**。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { CANVAS_WRITE_OPERATIONS } from '../shared/agentCapabilities/canvasWrite'
import type { CanvasSnapshot } from './canvasGraph'
import { dispatch } from './dispatcher'
import type { McpConnectionContext } from './mcpConnectionContext'
import { createProjectLeaseAuthority } from './projectLease'
import { createProjectLeaseStore } from './projectLeaseStore'
import { createProjectSessionAuthority } from './projectSessionAuthority'

/** dispatch 失败时抛的 RpcError 的公开面（测试只关心宿主看得到的这三项）。 */
type PublicFailure = { code?: string; nextAction?: string; message?: string }

async function failureOf(promise: Promise<unknown>): Promise<PublicFailure> {
  try {
    await promise
  } catch (error) {
    return error as PublicFailure
  }
  throw new Error('expected canvas.write to fail')
}

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const connection: McpConnectionContext = Object.freeze({
  authenticatedClient: 'codex',
  principal: 'mcp:codex',
  sessionId: 'mcp-session:canvas-fallback',
  connectionNonce: 'connection-canvas-fallback',
})

async function leasedContext() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-canvas-fallback-'))
  tempDirs.push(dir)
  const identity = {
    projectId: 'project-1',
    immutableProjectUuid: 'uuid-1',
    projectGeneration: 1,
    canonicalRootDigest: 'root-digest-1',
    manifestDigest: 'manifest-audit-1',
  }
  const leaseAuthority = createProjectLeaseAuthority({
    macKey: 'canvas-fallback-authority-key',
    store: createProjectLeaseStore({ filePath: path.join(dir, 'leases.json'), macKey: 'canvas-fallback-store-key' }),
    verifyProjectIdentity: async () => ({
      projectId: identity.projectId,
      immutableProjectUuid: identity.immutableProjectUuid,
      projectGeneration: identity.projectGeneration,
      canonicalRootDigest: identity.canonicalRootDigest,
    }),
  })
  const authority = createProjectSessionAuthority({
    leaseAuthority,
    resolveProjectSelection: async () => identity,
  })
  const opened = await authority.open({ bootstrap: { mode: 'current_project' } }, connection)
  const generationPlanning = vi.fn()
  return {
    leaseHandle: opened.leaseHandle,
    generationPlanning,
    ctx: {
      runTask: vi.fn(),
      makeGateway: vi.fn(),
      productionRuns: {},
      generationPlanning,
      projectSession: { authority, connection },
    },
  }
}

describe('canvas.write headless fallback', () => {
  it('keeps explicit image references distinct from frame and default links in both write operations', async () => {
    const { ctx, leaseHandle } = await leasedContext()
    let snapshot: CanvasSnapshot = { nodes: [], edges: [] }
    ctx.makeGateway.mockReturnValue({
      readDoc: async () => snapshot,
      apply: async (next: CanvasSnapshot) => { snapshot = next },
      confirmPlan: async () => true,
    })
    const binding = { projectId: 'project-1', leaseHandle }
    const created = await dispatch('canvas.write', {
      ...binding,
      operation: 'create_canvas_nodes',
      summary: 'Create two shots and an image reference',
      nodes: [
        { clientId: 'picture', kind: 'image', title: 'Reference', prompt: '' },
        { clientId: 'shot', kind: 'video', title: 'Shot', prompt: '' },
        { clientId: 'other', kind: 'video', title: 'Other shot', prompt: '' },
      ],
      edges: [{ sourceClientId: 'picture', targetClientId: 'shot', mode: 'reference' }],
    }, ctx as never) as { clientIdToNodeId: Record<string, string> }
    const { picture, shot, other } = created.clientIdToNodeId
    expect.soft(snapshot.edges.map(edge => edge.mode)).toEqual(['character_ref'])

    await dispatch('canvas.write', {
      ...binding,
      operation: 'connect_canvas_edges',
      edges: [
        { sourceClientId: picture, targetClientId: shot },
        { sourceClientId: picture, targetClientId: shot, mode: 'first_frame' },
        { sourceClientId: picture, targetClientId: shot, mode: 'last_frame' },
        { sourceClientId: picture, targetClientId: other, mode: 'reference' },
      ],
    }, ctx as never)
    expect(snapshot.edges.map(edge => edge.mode)).toEqual(['character_ref', 'reference', 'first_frame', 'last_frame', 'character_ref'])
  })

  it('rejects an unknown operation by listing every legal one, not by inventing a generation plan', async () => {
    const { ctx, leaseHandle, generationPlanning } = await leasedContext()
    const failure = await failureOf(dispatch('canvas.write', {
      projectId: 'project-1', leaseHandle, operation: 'reticulate_splines',
    }, ctx as never))

    expect(failure.message).toContain('reticulate_splines')
    expect(failure.code).toBe('capability_input_invalid')
    const nextAction = String(failure.nextAction ?? '')
    for (const operation of CANVAS_WRITE_OPERATIONS) {
      expect(nextAction, `${operation} must be listed so the model can self-correct`).toContain(operation)
    }
    expect(generationPlanning).not.toHaveBeenCalled()
  })

  it('手写产物的正文送不到时当场拒收，而不是建一个空壳节点再说 applied: true', async () => {
    // 2026-09-18 扫描：这条路把 planned node 逐字段重建成 `NodeSpec`，`artifact` 不在其中。
    // 它过去**静默**丢正文——外部宿主拿到真节点 id 和 applied: true，画布上是空壳，正文找不回来。
    const { ctx, leaseHandle, generationPlanning } = await leasedContext()
    const failure = await failureOf(dispatch('canvas.write', {
      projectId: 'project-1', leaseHandle, operation: 'create_canvas_nodes', summary: '加一张对比表',
      nodes: [{ clientId: 'artifact-1', kind: 'agent-artifact', title: '对比表', prompt: '', artifact: { fileType: 'table', content: '| a | b |' } }],
    }, ctx as never))

    expect(failure.code).toBe('capability_unsupported')
    expect(String(failure.message)).toContain('artifact-1')
    expect(String(failure.nextAction ?? '')).toContain('artifact')
    expect(generationPlanning).not.toHaveBeenCalled()
    // 阳性对照：同一条路上**不带正文**的节点不会被这条规则拦下——拒收的是送不到的那一样东西，
    // 不是整个 create_canvas_nodes（否则这条断言在「全拒」的实现上也会绿）。
    const withoutArtifact = await failureOf(dispatch('canvas.write', {
      projectId: 'project-1', leaseHandle, operation: 'create_canvas_nodes', summary: '加一段说明',
      nodes: [{ clientId: 'text-1', kind: 'text', title: '说明', prompt: 'hello' }],
    }, ctx as never))
    expect(withoutArtifact.code).not.toBe('capability_unsupported')
  })

  it('tells the host that a renderer-owned operation needs the Nomi creation surface', async () => {
    const { ctx, leaseHandle, generationPlanning } = await leasedContext()
    const failure = await failureOf(dispatch('canvas.write', {
      projectId: 'project-1', leaseHandle, operation: 'tidy_canvas',
    }, ctx as never))

    expect(failure.code).toBe('capability_unsupported')
    expect(String(failure.message)).not.toMatch(/Production run not found/)
    const nextAction = String(failure.nextAction ?? '')
    expect(nextAction).toContain('create_canvas_nodes')
    // 无头这条路自己只做名单里的三个；渲染端那一档在「with a project-session lease ... also」之后列出。
    expect(nextAction).toMatch(/Operations available on this transport right now: set_node_prompt, create_canvas_nodes, connect_canvas_edges;/)
    expect(nextAction).toMatch(/also: .*tidy_canvas/)
    // 关键：一次都不许递给生成处理器——那正是把画布动作洗成 `Production run not found` 的那一步。
    expect(generationPlanning).not.toHaveBeenCalled()
  })
})
