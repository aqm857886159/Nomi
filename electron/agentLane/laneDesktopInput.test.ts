import { describe, expect, it } from 'vitest'
import { parseLaneComposerContext } from './laneDesktopInput'
import { LANE_COMPOSER_CONTEXT_LIMITS } from '../shared/agentLane/laneDesktopContracts'
import { laneErrorCodeOf } from '../shared/agentLane/laneErrorCodes'

function sampleModel(modelId: string) {
  return {
    vendor: 'apimart',
    modelId,
    modelAlias: null,
    label: modelId,
    kind: 'image' as const,
    defaultModeId: 't2i',
    modes: [{ modeId: 't2i', vendorTerm: 'Text to Image', intent: 'generate', hint: 'text to image', slots: [], params: [] }],
  }
}

describe('parseLaneComposerContext availableModels 缓存与严格校验', () => {
  it('相同 availableModels 复用已校验引用；改动任一字段立刻重新解析；非法字段照旧 fail-closed', () => {
    const modelsA = [sampleModel('seedream-5.0'), sampleModel('seedance-2.0')]
    const first = parseLaneComposerContext({
      approvalPolicy: { mode: 'request' },
      availableModels: modelsA,
    })
    const second = parseLaneComposerContext({
      approvalPolicy: { mode: 'request' },
      availableModels: [sampleModel('seedream-5.0'), sampleModel('seedance-2.0')],
    })
    expect(second.availableModels).toBe(first.availableModels)

    // 反例 1：列表项变了，必须重新解析拿到新值
    const third = parseLaneComposerContext({
      approvalPolicy: { mode: 'request' },
      availableModels: [sampleModel('seedream-5.0'), sampleModel('kling-4.0')],
    })
    expect(third.availableModels).not.toBe(first.availableModels)
    expect(third.availableModels?.map((m) => m.modelId)).toEqual(['seedream-5.0', 'kling-4.0'])

    // 反例 2：带多余未知字段仍被 strict schema 拒收，且归为 agent_lane_invalid_command 并带路径诊断
    let caught: unknown
    try {
      parseLaneComposerContext({
        approvalPolicy: { mode: 'request' },
        availableModels: [{ ...sampleModel('seedream-5.0'), injectedField: true }],
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    expect(laneErrorCodeOf(caught)).toBe('agent_lane_invalid_command')
    expect((caught as Error).message).toContain('schema_invalid:')
    expect((caught as Error).message).toContain('availableModels')
  })

  it('emits explicit context_bytes_exceeded diagnostic while keeping agent_lane_invalid_command code', () => {
    let caught: unknown
    try {
      parseLaneComposerContext({
        approvalPolicy: { mode: 'request' },
        systemPrompt: 'a'.repeat(120 * 1024),
        displayText: 'b'.repeat(120 * 1024),
        target: { kind: 'canvas', nodeIds: Array.from({ length: 2000 }, (_, i) => `node-${i}-padding-padding`) },
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    expect(laneErrorCodeOf(caught)).toBe('agent_lane_invalid_command')
    expect((caught as Error).message).toContain('context_bytes_exceeded:')
    expect((caught as Error).message).toContain(`>${LANE_COMPOSER_CONTEXT_LIMITS.maxBytes}`)
  })

  it('画布版本必须是本条消息中同一张被选卡的真实 ID 和正整数号，恢复草稿同样检查', () => {
    const handle = { id: 'canvas-node:n2', targetId: 'n2', kind: 'canvasNode', intentRole: 'subject', revision: '11',
      display: { title: '同名' }, locator: { type: 'canvasSelection', nodeIds: ['n2'] }, canvasResult: { resultId: 'r2', versionNo: 2 } }
    const policy = { approvalPolicy: { mode: 'request' } }
    const intent = (patch = {}, nodeIds = ['n2']) => ({
      target: { kind: 'canvas', nodeIds }, contextSnapshot: { version: 1, handles: [{ ...handle, ...patch }] },
    })
    expect(parseLaneComposerContext({ ...policy, ...intent() }).contextSnapshot?.handles).toEqual([handle])
    for (const invalid of [
      ...['', ' ', 'x'.repeat(161), 'https://private.invalid/p', 'data:image/png;base64,abc', '//private.invalid/p']
        .map(resultId => intent({ canvasResult: { resultId, versionNo: 2 } })),
      ...[0, -1, 1.1, Number.MAX_SAFE_INTEGER + 1].map(versionNo => intent({ canvasResult: { resultId: 'r2', versionNo } })),
      intent({ intentRole: 'source' }), intent({ kind: 'image' }), intent({}, []),
      intent({ locator: { type: 'canvasSelection', nodeIds: ['n1'] } }),
      intent({ canvasResult: { ...handle.canvasResult, url: 'private' } }),
    ]) {
      expect(() => parseLaneComposerContext({ ...policy, ...invalid })).toThrow(/schema_invalid/)
      expect(() => parseLaneComposerContext({ ...policy, restoredIntent: invalid })).toThrow(/schema_invalid/)
    }
  })

  it('accepts 256 O(N) canvas handles and reports exact Zod path when handle, plan, or attachment caps are exceeded', () => {
    const handles256 = Array.from({ length: LANE_COMPOSER_CONTEXT_LIMITS.maxContextHandles }, (_, i) => ({
      id: `canvas-node:node-${i}`,
      kind: 'canvasNode',
      targetId: `node-${i}`,
      revision: '1',
      locator: { type: 'canvasSelection', nodeIds: [`node-${i}`] },
      display: { title: `Shot ${i + 1}`, subtitle: 'image' },
      intentRole: 'subject',
    }))
    const parsed = parseLaneComposerContext({
      approvalPolicy: { mode: 'request' },
      contextSnapshot: { version: 1, handles: handles256 },
    })
    expect(parsed.contextSnapshot?.handles).toHaveLength(LANE_COMPOSER_CONTEXT_LIMITS.maxContextHandles)

    let overHandles: unknown
    try {
      parseLaneComposerContext({
        approvalPolicy: { mode: 'request' },
        contextSnapshot: { version: 1, handles: [...handles256, { id: 'extra' }] },
      })
    } catch (error) {
      overHandles = error
    }
    expect(laneErrorCodeOf(overHandles)).toBe('agent_lane_invalid_command')
    expect((overHandles as Error).message).toContain('contextSnapshot.handles')

    let overAttachments: unknown
    try {
      parseLaneComposerContext({
        approvalPolicy: { mode: 'request' },
        attachments: Array.from({ length: LANE_COMPOSER_CONTEXT_LIMITS.maxAttachments + 1 }, (_, i) => ({
          assetId: `asset-${i}`,
          version: 1,
        })),
      })
    } catch (error) {
      overAttachments = error
    }
    expect(laneErrorCodeOf(overAttachments)).toBe('agent_lane_invalid_command')
    expect((overAttachments as Error).message).toContain('attachments')
  })
})

it.each(['systemPrompt', 'displayText', 'restoredIntent.systemPrompt'])('validates %s in UTF-8 before aggregate overflow', path => {
  const wire = (value: string) => ({ approvalPolicy: { mode: 'request' },
    ...(path.includes('.') ? { restoredIntent: { systemPrompt: value } } : { [path]: value }) })
  const atLimit = '🎬'.repeat(LANE_COMPOSER_CONTEXT_LIMITS.maxTextBytes / 4)
  expect(parseLaneComposerContext(wire(atLimit))).toEqual(wire(atLimit))
  for (const oversized of [atLimit + '字', '字'.repeat(100_000)]) {
    expect(() => parseLaneComposerContext(wire(oversized))).toThrow('agent_lane_invalid_command:schema_invalid:' + path)
  }
})
