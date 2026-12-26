import { describe, expect, it, vi } from 'vitest'

import { createMcpProtocol, type McpTransport } from './mcpProtocol'

type Frame = {
  id?: unknown
  method?: string
  params?: Record<string, unknown>
  result?: Record<string, unknown>
}

class StoryboardPatchHarness {
  readonly invoke = vi.fn(async () => ({
    applied: true,
    proposalId: 'proposal-canonical-patch',
    changeId: 'canvas:v1:proposal-canonical-patch',
    operation: 'patch_shots',
    changedShotIndexes: [2],
    changedFields: ['prompt', 'aspectRatio'],
    result: { changed: true },
    reconciliation: { ok: true, deviationCount: 0 },
  }))
  private readonly protocol
  private readonly queued: Frame[] = []
  private readonly waiters: Array<(frame: Frame) => void> = []

  constructor(client?: 'claude', locale: 'en' | 'zh-CN' = 'zh-CN') {
    const transport: McpTransport = {
      send: (message) => {
        const frame = message as Frame
        const waiter = this.waiters.shift()
        if (waiter) waiter(frame)
        else this.queued.push(frame)
      },
      invoke: this.invoke,
      getLocale: () => locale,
      isAppOpen: () => true,
      ...(client ? { getAuthenticatedClient: () => client } : {}),
    }
    this.protocol = createMcpProtocol(transport)
  }

  send(frame: Frame & { jsonrpc?: string; method?: string }): void {
    this.protocol.handleIncoming(frame)
  }

  next(): Promise<Frame> {
    const queued = this.queued.shift()
    if (queued) return Promise.resolve(queued)
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  async initialize(): Promise<void> {
    this.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: { elicitation: {} },
        clientInfo: { name: 'canonical-storyboard-test', version: '1' },
      },
    })
    await this.next()
  }

  startOperation(extra: Record<string, unknown>, name = 'nomi_canvas_edit'): void {
    this.send({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name, arguments: { leaseHandle: 'lease-a', projectId: 'project-a', ...extra } },
    })
  }

  startPatch(): void {
    this.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'nomi_canvas_edit',
        arguments: {
          leaseHandle: 'lease-a',
          projectId: 'project-a',
          operation: 'patch_shots',
          select: { kind: 'indexes', indexes: [2] },
          patch: { promptAppend: '雨天' },
        },
      },
    })
  }
}

describe('canonical canvas.write patch_shots approval boundary', () => {
  it.each(['en', 'zh-CN'] as const)('previews in %s, then invokes only after explicit approval', async locale => {
    const harness = new StoryboardPatchHarness(undefined, locale)
    await harness.initialize()
    harness.startPatch()

    const challenge = await harness.next()
    expect(challenge.method).toBe('elicitation/create')
    expect((challenge.params?.message as string)).toContain(locale === 'en' ? 'storyboard' : '分镜')
    expect(harness.invoke).not.toHaveBeenCalled()

    harness.send({ jsonrpc: '2.0', id: challenge.id, result: { action: 'accept', content: { confirm: true } } })
    const response = await harness.next()
    expect(response.result?.isError).not.toBe(true)
    expect(response.result?.structuredContent).toMatchObject({
      applied: true,
      operation: 'patch_shots',
      changedShotIndexes: [2],
    })
    expect(harness.invoke).toHaveBeenCalledWith('canvas.write', expect.objectContaining({
      projectId: 'project-a',
      operation: 'patch_shots',
      select: { kind: 'indexes', indexes: [2] },
    }), expect.anything())
  })

  it('denies before the production entry and leaves the write uninvoked', async () => {
    const harness = new StoryboardPatchHarness()
    await harness.initialize()
    harness.startPatch()

    const challenge = await harness.next()
    harness.send({ jsonrpc: '2.0', id: challenge.id, result: { action: 'decline' } })
    const response = await harness.next()
    expect(response.result?.isError).toBe(true)
    expect(response.result?.structuredContent).toMatchObject({
      nomiOutcome: { operation: 'patch_shots', applied: false, denied: true, reason: 'declined' },
    })
    expect(harness.invoke).not.toHaveBeenCalled()
  })

  it('returns a fail-closed tool error when the production transport reports a network failure', async () => {
    const harness = new StoryboardPatchHarness()
    await harness.initialize()
    harness.invoke.mockRejectedValueOnce(new Error('ECONNRESET'))
    harness.startPatch()

    const challenge = await harness.next()
    harness.send({ jsonrpc: '2.0', id: challenge.id, result: { action: 'accept', content: { confirm: true } } })
    const response = await harness.next()
    expect(response.result?.isError).toBe(true)
    expect(response.result?.structuredContent).toMatchObject({ nomiOutcome: { kind: 'error', tool: 'nomi_canvas_edit', message: 'ECONNRESET' } })
    expect(harness.invoke).toHaveBeenCalledTimes(1)
  })
})

// Verified clients delegate reversible edits. Anonymous storyboard changes require confirmation.
describe('newly routed canvas writes: which ones ask the human first', () => {
  const askFirst: Array<[string, Record<string, unknown>, string?]> = [
    ['propose_storyboard_plan', { operation: 'propose_storyboard_plan', title: 'T', anchors: [], shots: [{ index: 1, shotKind: 'image', durationSec: 0, anchorIds: [], prompt: 'p' }] }],
    // 把画布上的镜头接到片尾：弹得出确认框的客户端照样先问，拒了就不动（弹不出的那种见 mcpDirectorReferenceOps.sdk.test.ts）。
    ['timeline.apply', { operation: 'apply', plan: { planId: 'p-1', baseRevision: 'r-1', summary: 's', operations: [{ kind: 'place', items: [{ sourceId: 'n1' }] }] } }, 'nomi_timeline_edit'],
  ]

  it.each(askFirst)('%s: declines before the write is invoked', async (operation, args, tool) => {
    const harness = new StoryboardPatchHarness()
    await harness.initialize()
    harness.startOperation(args, tool)
    const challenge = await harness.next()
    expect(challenge.method).toBe('elicitation/create')
    expect(harness.invoke).not.toHaveBeenCalled()
    harness.send({ jsonrpc: '2.0', id: challenge.id, result: { action: 'decline' } })
    const response = await harness.next()
    expect(response.result?.isError).toBe(true)
    expect(response.result?.structuredContent).toMatchObject({ nomiOutcome: { operation, applied: false, denied: true, reason: 'declined' } })
    expect(harness.invoke).not.toHaveBeenCalled()
  })

  it.each([
    ['tidy_canvas', { operation: 'tidy_canvas', categoryId: 'shots' }],
    ['set_node_text', { operation: 'set_node_text', nodeId: 'text-1', text: 'hello', mode: 'replace' }],
  ] as Array<[string, Record<string, unknown>]>)('%s: authenticated client goes straight through', async (_operation, args) => {
    const harness = new StoryboardPatchHarness('claude')
    await harness.initialize()
    harness.startOperation(args)
    const response = await harness.next()
    expect(response.method).toBeUndefined()
    expect(harness.invoke).toHaveBeenCalledTimes(1)
  })
})
