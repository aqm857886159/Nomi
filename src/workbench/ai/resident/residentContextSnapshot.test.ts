import { describe, expect, it } from 'vitest'
import type { DocumentAnchorRef } from '../../../../electron/shared/capabilityTargeting'
import {
  resolveResidentSelection,
  type ResidentContextCaptureInput,
  mergeResidentContextHandles,
} from './residentContextSnapshot'
import {
  formatAgentContextSnapshot,
  MAX_AGENT_CONTEXT_SNAPSHOT_HANDLES,
} from '../../../../electron/shared/agentContextSnapshot'
import { LANE_COMPOSER_CONTEXT_LIMITS } from '../../../../electron/shared/agentLane/laneDesktopContracts'

const snapshotOf = (input: ResidentContextCaptureInput) => resolveResidentSelection(input).snapshot

const documentAnchor: DocumentAnchorRef = Object.freeze({ kind: 'range', from: 4, to: 12, selectedTextHash: 'hash-doc' })

describe('resident ContextSnapshot', () => {
  it('captures an active document with an immutable revisioned locator', () => {
    const snapshot = snapshotOf({
      document: {
        id: 'doc-7',
        revision: 11,
        anchor: documentAnchor,
        title: '品牌脚本',
      },
    })

    expect(snapshot).toEqual({
      version: 1,
      handles: [{
        id: 'document:doc-7',
        kind: 'document',
        targetId: 'doc-7',
        revision: '11',
        locator: { type: 'documentAnchor', anchor: documentAnchor },
        display: { title: '品牌脚本' },
        intentRole: 'source',
      }],
    })
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot.handles)).toBe(true)
    expect(Object.isFrozen(snapshot.handles[0])).toBe(true)
    expect(Object.isFrozen(snapshot.handles[0].locator)).toBe(true)
    expect(Object.isFrozen(snapshot.handles[0].display)).toBe(true)
  })

  it('captures only selected canvas nodes and timeline clips with stable revisions', () => {
    const nodes = [
      { id: 'node-a', title: '开场', kind: 'image' },
      { id: 'node-b', title: '中景', kind: 'video' },
    ] as const
    const clips = [
      { id: 'clip-1', type: 'video', label: '开场片段', startFrame: 30, endFrame: 90 },
      { id: 'clip-2', type: 'image', label: '尾帧', startFrame: 90, endFrame: 120 },
    ] as const
    const snapshot = snapshotOf({
      canvas: { revision: 8, nodes, selectedNodeIds: ['node-b'] },
      timeline: { revision: 'timeline-abc', fps: 30, clips, selectedClipIds: ['clip-1'] },
    })

    expect(snapshot.handles).toEqual([
      {
        id: 'canvas-node:node-b',
        kind: 'canvasNode',
        targetId: 'node-b',
        revision: '8',
        locator: { type: 'canvasSelection', nodeIds: ['node-b'] },
        display: { title: '中景', subtitle: 'video' },
        intentRole: 'subject',
      },
      {
        id: 'timeline-clip:clip-1',
        kind: 'timelineClip',
        targetId: 'clip-1',
        revision: 'timeline-abc',
        locator: { type: 'timeRange', startMs: 1000, endMs: 3000 },
        display: { title: '开场片段', subtitle: 'video' },
        intentRole: 'target',
      },
    ])
  })

  it('uses the scoped storyboard number and canvas title for both a shot and its first frame', () => {
    const meta = { storyboardDesignId: 'rain', shotId: 'rain-3' }
    const selection = resolveResidentSelection({ canvas: {
      revision: 8, selectedNodeIds: ['frame', 'video'],
      labels: [
        { designId: 'rain', title: '雨夜', shots: [{ shotId: 'rain-3', index: 3 }] },
        { designId: 'sun', title: '晴天', shots: [{ shotId: 'sun-1', index: 1 }] },
      ],
      nodes: [
        { id: 'video', kind: 'video', meta, shotIndex: 17, title: '夜航' },
        { id: 'frame', kind: 'image', meta: { ...meta, storyboardKeyframe: true }, title: '镜头 3' },
      ],
    } })
    const names = ['雨夜 · 镜 03', '雨夜 · 镜 03 · 夜航']
    expect(selection.canvasMembers.map(member => member.title)).toEqual(names)
    expect(selection.snapshot.handles.map(handle => handle.display.title)).toEqual(names)
  })

  it('freezes a detached copy so later UI mutations cannot rewrite the sent context', () => {
    const selectedNodeIds = ['node-a']
    const snapshot = snapshotOf({
      canvas: {
        revision: 3,
        nodes: [{ id: 'node-a', title: '原始标题', kind: 'image' }],
        selectedNodeIds,
      },
    })
    selectedNodeIds[0] = 'node-other'

    expect(snapshot.handles[0]?.targetId).toBe('node-a')
    expect(() => (snapshot.handles as unknown as Array<unknown>).push({})).toThrow()
  })

  it('projects traceability into a bounded transient model context without posters or extensions', () => {
    const snapshot = snapshotOf({
      document: {
        id: 'doc-7',
        revision: 11,
        anchor: documentAnchor,
        title: 'A'.repeat(400),
        posterUrl: 'file:///private/poster.png',
      },
    })
    const context = formatAgentContextSnapshot(snapshot)
    expect(context).toContain('targetId')
    expect(context).toContain('revision')
    expect(context).toContain('intentRole')
    expect(context).toContain('documentAnchor')
    expect(context).not.toContain('poster.png')
    expect(context.length).toBeLessThan(800)
  })

  it('merges a stale manual handle once while retaining the current selection snapshot', () => {
    const current = snapshotOf({ canvas: {
      revision: 8,
      nodes: [{ id: 'node-current', title: '当前镜头' }],
      selectedNodeIds: ['node-current'],
    } })
    const manual = {
      id: 'canvas-node:node-old',
      kind: 'canvasNode' as const,
      targetId: 'node-old',
      revision: '7',
      locator: { type: 'canvasSelection' as const, nodeIds: ['node-old'] },
      display: { title: '手动引用' },
      intentRole: 'subject' as const,
    }
    const merged = mergeResidentContextHandles(current, [manual, manual])
    expect(merged.handles.map((handle) => handle.id)).toEqual(['canvas-node:node-current', 'canvas-node:node-old'])
    expect(Object.isFrozen(merged)).toBe(true)
    expect(Object.isFrozen(merged.handles[1])).toBe(true)
    expect(merged.handles[1]?.revision).toBe('7')
  })

  it('keeps the manual revision when the same target changed after it was referenced', () => {
    const current = snapshotOf({ canvas: {
      revision: 8,
      nodes: [{ id: 'node-a', title: '已更新' }],
      selectedNodeIds: ['node-a'],
    } })
    const manual = {
      id: 'canvas-node:node-a',
      kind: 'canvasNode' as const,
      targetId: 'node-a',
      revision: '7',
      locator: { type: 'canvasSelection' as const, nodeIds: ['node-a'] },
      display: { title: '引用时标题' },
      intentRole: 'subject' as const,
    }
    const merged = mergeResidentContextHandles(current, [manual])
    expect(merged.handles).toHaveLength(1)
    expect(merged.handles[0]).toMatchObject({ revision: '7', display: { title: '引用时标题' } })
  })

  it('bounds locator-heavy transient context without leaking custom payloads', () => {
    const context = formatAgentContextSnapshot({
      version: 1,
      handles: Array.from({ length: 16 }, (_, index) => ({
        id: `custom-${index}`,
        kind: 'webSelection' as const,
        targetId: `target-${index}`,
        revision: '1',
        locator: { type: 'custom' as const, key: 'opaque', value: { secret: 'x'.repeat(10000) } },
        display: { title: '标题' },
        intentRole: 'source' as const,
      })),
    })
    expect(context.length).toBeLessThan(6000 + 100)
    expect(context).not.toContain('secret')
    expect(context).toContain('target-0')
  })

  // 生产构造器 → 生产投影：选区多大都不许静默少（事故：12 个只收到 7 个、16 个以上只收到 6 个，没有任何标记）。
  it.each([1, 12, 15, 16, 24, 40, 256])('selecting %i canvas nodes: the model gets all of them or an explicit total and omitted count', (count) => {
    const nodes = Array.from({ length: count }, (_, index) => ({ id: `gen-v2-image-lw9x${index.toString(36)}-ab${index}z`, title: `镜头${index + 1}`, kind: 'image' }))
    const snapshot = snapshotOf({
      canvas: { revision: 8, nodes, selectedNodeIds: nodes.map((node) => node.id) },
    })
    const context = formatAgentContextSnapshot(snapshot)
    const payload = JSON.parse(context.slice(context.indexOf('\n') + 1)) as {
      total: number
      listed: number
      omitted?: number
      omittedByKind?: Array<{ kind: string; count: number }>
      handles: Array<{ targetId: string }>
    }
    expect(payload.total).toBe(count)
    expect(payload.handles).toHaveLength(payload.listed)
    expect(payload.listed + (payload.omitted ?? 0)).toBe(count)
    if (count <= 24) expect(payload.listed).toBe(count)
    if (count > 24) {
      expect(payload.listed).toBe(0)
      expect(payload.omittedByKind).toEqual([{ kind: 'canvasNode', count }])
    }
    expect(context.length).toBeLessThanOrEqual(6000)
  })

  it('enforces a hard total bound and keeps the reduced projection valid JSON', () => {
    const huge = 'x'.repeat(50_000)
    const context = formatAgentContextSnapshot({
      version: 1,
      handles: Array.from({ length: 16 }, (_, index) => ({
        id: `${huge}-${index}`,
        kind: 'canvasNode' as const,
        targetId: `${huge}-target-${index}`,
        revision: huge,
        locator: {
          type: 'canvasSelection' as const,
          nodeIds: Array.from({ length: 16 }, (_, nodeIndex) => `${huge}-node-${index}-${nodeIndex}`),
        },
        display: { title: huge, subtitle: huge },
        intentRole: 'source' as const,
      })),
    })
    expect(context.length).toBeLessThanOrEqual(6000)
    const payload = context.slice(context.indexOf('\n') + 1)
    expect(() => JSON.parse(payload)).not.toThrow()
    expect(payload.length).toBeGreaterThan(2)
  })

  it('keeps canvasSelection handles O(N) and clamps >256 selected nodes below the IPC byte and handle caps', () => {
    const nodes = Array.from({ length: 300 }, (_, index) => ({
      id: `gen-v2-image-lw9x${index.toString(36).padStart(3, '0')}-ab${index}z`,
      title: `Shot ${index + 1} ${'x'.repeat(800)}`,
      kind: 'image',
    }))
    const selection = resolveResidentSelection({
      canvas: { revision: 12, nodes, selectedNodeIds: nodes.map((node) => node.id) },
    })
    expect(selection.canvasNodeIds).toHaveLength(300)
    expect(selection.snapshot.handles).toHaveLength(MAX_AGENT_CONTEXT_SNAPSHOT_HANDLES)
    for (const handle of selection.snapshot.handles) {
      expect(handle.locator).toEqual({ type: 'canvasSelection', nodeIds: [handle.targetId] })
      expect(handle.display.title.length).toBeLessThanOrEqual(500)
    }
    const bytes = Buffer.byteLength(
      JSON.stringify({
        approvalPolicy: { mode: 'request' },
        target: { kind: 'canvas', nodeIds: selection.canvasNodeIds },
        contextSnapshot: selection.snapshot,
      }),
      'utf8',
    )
    expect(bytes).toBeLessThan(LANE_COMPOSER_CONTEXT_LIMITS.maxBytes)
  })

  it('retains explicit manual handles within the 256-handle IPC cap when merging onto a full selection', () => {
    const nodes = Array.from({ length: 260 }, (_, index) => ({
      id: `node-${index}`,
      title: `Node ${index}`,
      kind: 'image',
    }))
    const selection = resolveResidentSelection({
      canvas: { revision: 2, nodes, selectedNodeIds: nodes.map((node) => node.id) },
    })
    const manual = {
      id: 'canvas-node:manual-ref',
      kind: 'canvasNode' as const,
      targetId: 'manual-ref',
      revision: '2',
      locator: { type: 'canvasSelection' as const, nodeIds: ['manual-ref'] },
      display: { title: '@image1' },
      intentRole: 'source' as const,
    }
    const merged = mergeResidentContextHandles(selection.snapshot, [manual])
    expect(merged.handles).toHaveLength(MAX_AGENT_CONTEXT_SNAPSHOT_HANDLES)
    expect(merged.handles.some((handle) => handle.id === 'canvas-node:manual-ref')).toBe(true)
  })
})
