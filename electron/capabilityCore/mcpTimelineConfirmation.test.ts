import { describe, expect, it, vi } from 'vitest'

import { desktopT } from '../desktopStrings'
import { TIMELINE_OPERATIONS } from '../shared/timeline/timelineOperations'
import { handleTimelineEditConfirmation, timelineEditNeedsConfirmation } from './mcpTimelineConfirmation'
import { RpcError } from './rpcError'

type Confirmation = Awaited<ReturnType<Parameters<typeof handleTimelineEditConfirmation>[1]['elicitBooleanConfirm']>>

function harness(confirmation: Confirmation, { refusedWith, locale = 'zh-CN' }: { refusedWith?: Error; locale?: 'zh-CN' | 'en' } = {}) {
  const replies: unknown[] = []
  const invocations: { method: string; params: Record<string, unknown>; options?: { planConfirmed?: boolean } }[] = []
  const dependencies = {
    elicitBooleanConfirm: vi.fn(async () => confirmation),
    invokeForRequest: vi.fn(async (method: string, params: Record<string, unknown>, options?: { planConfirmed?: boolean }) => {
      invocations.push({ method, params, options })
      if (refusedWith) throw refusedWith
      return { ok: true, revision: 'rev-2' }
    }),
    reply: (_id: unknown, result: unknown) => { replies.push(result) },
    buildToolResultPayload: (toolName: string, _args: Record<string, unknown>, result: unknown) => ({ toolName, result }),
    locale: () => locale,
  }
  return { dependencies, replies, invocations }
}

const applyRequest = {
  id: 1,
  toolName: 'nomi_timeline_edit',
  args: { operation: 'apply' },
  routedMethod: 'timeline.write',
  built: { operation: 'apply', leaseHandle: 'lease-a', plan: { operations: [] } },
} as const

describe('capabilityCore/mcpTimelineConfirmation', () => {
  it('mints planConfirmed only after a human accepts, which is the flag rpcServer requires', async () => {
    const { dependencies, invocations, replies } = harness({ supported: true, confirmed: true, action: 'accept' })

    const handled = await handleTimelineEditConfirmation(applyRequest, dependencies)
    expect(dependencies.elicitBooleanConfirm).toHaveBeenCalledWith(expect.objectContaining({
      title: expect.stringContaining('时间轴'), description: expect.stringContaining('拒绝'),
    }), undefined)

    expect(handled).toBe(true)
    expect(invocations).toEqual([{
      method: 'timeline.write',
      params: applyRequest.built,
      options: { planConfirmed: true },
    }])
    expect(replies).toEqual([{ toolName: 'nomi_timeline_edit', result: { ok: true, revision: 'rev-2' } }])
  })

  it('leaves the timeline untouched when the human declines', async () => {
    const { dependencies, invocations, replies } = harness({ supported: true, confirmed: false, action: 'decline' })

    expect(await handleTimelineEditConfirmation(applyRequest, dependencies)).toBe(true)
    expect(invocations).toEqual([])
    expect(replies[0]).toMatchObject({
      isError: true,
      structuredContent: { nomiOutcome: { operation: 'timeline.apply', applied: false, denied: true, reason: 'declined' } },
    })
  })

  // 弹不出确认框的客户端：做不做由主进程判。这边只有两件事，转过去时不冒充「有人点过头」，主进程说要人点头时把话说清楚。
  it('never claims a human approved when the client cannot ask', async () => {
    const { dependencies, invocations, replies } = harness({ supported: false })

    expect(await handleTimelineEditConfirmation(applyRequest, dependencies)).toBe(true)
    expect(invocations).toEqual([{ method: 'timeline.write', params: applyRequest.built, options: undefined }])
    expect(replies).toEqual([{ toolName: 'nomi_timeline_edit', result: { ok: true, revision: 'rev-2' } }])
  })

  it.each(['zh-CN', 'en'] as const)('says in %s what to do when main wants a human and the client cannot ask', async (locale) => {
    const refusedWith = new RpcError('Host approval is required before applying a timeline edit', 403, { code: 'human_approval_required' })
    const { dependencies, replies } = harness({ supported: false }, { refusedWith, locale })

    expect(await handleTimelineEditConfirmation(applyRequest, dependencies)).toBe(true)
    expect(replies).toEqual([expect.objectContaining({
      isError: true,
      content: [{ type: 'text', text: desktopT('timeline.unsupported', {}, locale) }],
      structuredContent: { nomiOutcome: { operation: 'timeline.apply', applied: false, denied: true, reason: 'client_cannot_confirm' } },
    })])
  })

  it('passes any other failure through instead of blaming the confirm form', async () => {
    const refusedWith = new RpcError('Project lease expired', 403, { code: 'lease_expired' })
    const { dependencies, replies } = harness({ supported: false }, { refusedWith })

    await expect(handleTimelineEditConfirmation(applyRequest, dependencies)).rejects.toBe(refusedWith)
    expect(replies).toEqual([])
  })

  it('reports a timed-out elicitation as a timeout rather than a decline', async () => {
    const { dependencies, invocations, replies } = harness({ supported: true, confirmed: false, action: 'timeout' })

    await handleTimelineEditConfirmation(applyRequest, dependencies)
    expect(invocations).toEqual([])
    expect(replies[0]).toMatchObject({ structuredContent: { nomiOutcome: { reason: 'timeout' } } })
  })

  it('gates undo as well as apply, since both change the timeline', async () => {
    const { dependencies, invocations } = harness({ supported: true, confirmed: true, action: 'accept' })

    const handled = await handleTimelineEditConfirmation({
      ...applyRequest,
      args: { operation: 'undo' },
      built: { operation: 'undo', leaseHandle: 'lease-a', changeId: 'undo-1' },
    }, dependencies)

    expect(handled).toBe(true)
    expect(invocations[0]?.options).toEqual({ planConfirmed: true })
  })

  it('asks about putting a kept version back, not about undoing the last change', async () => {
    const { dependencies } = harness({ supported: true, confirmed: true, action: 'accept' })
    const askedForVersion = expect.objectContaining({ message: desktopT('timeline.goBack.message') })
    const undo = (changeId: string) => handleTimelineEditConfirmation({ ...applyRequest, args: { operation: 'undo' }, built: { operation: 'undo', leaseHandle: 'lease-a', changeId } }, dependencies)
    await undo('timeline:v1:receipt-1')
    expect(dependencies.elicitBooleanConfirm).not.toHaveBeenCalledWith(askedForVersion, undefined)
    await undo('version:v1:20261227T044012Z-0a1b2c3d4e5f6071')
    expect(dependencies.elicitBooleanConfirm).toHaveBeenLastCalledWith(askedForVersion, undefined)
  })

  it('does not gate preview, and does not gate other tools', async () => {
    const { dependencies, replies, invocations } = harness({ supported: true, confirmed: true, action: 'accept' })

    expect(await handleTimelineEditConfirmation({
      ...applyRequest, args: { operation: 'preview' }, built: { operation: 'preview', leaseHandle: 'lease-a' },
    }, dependencies)).toBe(false)
    expect(await handleTimelineEditConfirmation({
      ...applyRequest, toolName: 'nomi_read', args: { target: 'timeline' }, built: { operation: 'apply' },
    }, dependencies)).toBe(false)
    expect(dependencies.elicitBooleanConfirm).not.toHaveBeenCalled()
    expect(replies).toEqual([])
    expect(invocations).toEqual([])
  })
})

// 没有人点头时，主进程放行的只有一种：整笔都是「把画布上的镜头接到片尾」。写法是「认得出才放行」，所以这里查的是别的都不放。
describe('which timeline edits run without a human answer', () => {
  const nodes = [
    { id: 'shot-1', kind: 'video', categoryId: 'shots', shotIndex: 1 },
    { id: 'shot-2', kind: 'image', shotIndex: 2 },
    { id: 'frame-1', kind: 'image', categoryId: 'shots', meta: { storyboardKeyframe: true } },
    { id: 'frame-of-deleted-shot', kind: 'image', categoryId: 'shots', meta: { storyboardKeyframe: true } },
    { id: 'music-1', kind: 'audio', categoryId: 'shots' },
    { id: 'character-1', kind: 'image', categoryId: 'cast' },
    { id: 'sheet-1', kind: 'image', categoryId: 'shots', meta: { referenceSheet: true } },
  ]
  const edges = [
    { source: 'frame-1', target: 'shot-1', mode: 'first_frame' },
    { source: 'frame-of-deleted-shot', target: 'shot-deleted', mode: 'first_frame' },
    { source: 'character-1', target: 'shot-1', mode: 'first_frame' },
    { source: 'sheet-1', target: 'shot-1', mode: 'reference' },
  ]
  const append = (...sourceIds: string[]) => ({ kind: 'place', items: sourceIds.map((sourceId) => ({ sourceId })) })
  const apply = (...operations: unknown[]) => ({
    operation: 'apply', leaseHandle: 'lease-a', projectId: 'project-a',
    plan: { planId: 'p-1', baseRevision: 'r-1', summary: 's', operations },
  })
  const needs = (params: unknown) => timelineEditNeedsConfirmation(params, async () => ({ nodes, edges }))

  it.each([
    ['one shot', apply(append('shot-1'))],
    ['several shots in one operation', apply(append('shot-2', 'shot-1'))],
    ['several operations, each appending shots', apply(append('shot-1'), append('shot-2'))],
    ['the first frame of a shot', apply(append('frame-1'))],
    ['shots together with a first frame', apply(append('shot-2', 'frame-1'))],
  ])('runs: %s at the end', async (_name, params) => {
    expect(await needs(params)).toBe(false)
  })

  it.each([
    ['insert before a clip', apply({ ...append('shot-1'), beforeClipId: 'clip-1' })],
    ['put at a frame', apply({ ...append('shot-1'), startFrame: 0 })],
    ['insert a first frame before a clip', apply({ ...append('frame-1'), beforeClipId: 'clip-1' })],
    ['the first frame of a shot that is gone', apply(append('frame-of-deleted-shot'))],
    ['a first frame together with a character picture', apply(append('frame-1', 'character-1'))],
    ['only part of a shot', apply({ kind: 'place', items: [{ sourceId: 'shot-1', sourceEndFrame: 90 }] })],
    ['a named new clip', apply({ kind: 'place', items: [{ sourceId: 'shot-1', clipId: 'clip-new' }] })],
    ['an older version of a shot', apply(append('shot-1:result-1'))],
    ['a library file', apply(append('asset-1'))],
    ['a sound on the canvas', apply(append('music-1'))],
    ['a character picture', apply(append('character-1'))],
    ['a reference sheet', apply(append('sheet-1'))],
    ['a shot together with a library file', apply(append('shot-1', 'asset-1'))],
    ['append, then remove a clip', apply(append('shot-1'), { kind: 'remove', clipIds: ['clip-1'] })],
    ['nothing at all', apply()],
    ['no items', apply(append())],
    ['a field this rule has never seen on the plan', { ...apply(append('shot-1')), plan: { ...apply(append('shot-1')).plan, replaceAll: true } }],
    ['undo', { operation: 'undo', leaseHandle: 'lease-a', changeId: 'c-1', expectedRevision: 'r-1' }],
    ['no plan', { operation: 'apply', leaseHandle: 'lease-a' }],
  ])('needs a human: %s', async (_name, params) => {
    expect(await needs(params)).toBe(true)
  })

  // 从操作表现取：以后加一行新操作，这里自动多查一行，默认要人点头。
  it.each([...Object.keys(TIMELINE_OPERATIONS).filter((kind) => kind !== 'place'), 'an-operation-added-later'])('needs a human: %s, alone or after an append', async (kind) => {
    const operation = { kind, items: [{ sourceId: 'shot-1' }] }
    expect(await needs(apply(operation))).toBe(true)
    expect(await needs(apply(append('shot-1'), operation))).toBe(true)
  })

  it('does not run when the canvas cannot be read', async () => {
    await expect(timelineEditNeedsConfirmation(apply(append('shot-1')), async () => { throw new Error('window closed') })).rejects.toThrow('window closed')
  })
})
