import { describe, expect, it } from 'vitest'
import { timelineWriteSemanticInputSchema } from '../../../../electron/shared/agentCapabilities/timelineWrite'
import type { TimelineOperation } from '../kernel/timelineOperationRules'

// 内核认得的操作比给模型的多几个（复制、成组平移、静音整轨、放上轨、换来源、删完全部接紧）。
// 模型填了它们，必须在解析参数这一步就被拒，走不到内核。

const accepts = (operation: TimelineOperation) => timelineWriteSemanticInputSchema.safeParse({
  operation: 'apply_edit_plan', planId: 'plan', baseRevision: 'revision', summary: '改时间轴', operations: [operation],
}).success

const clip = { id: 'new', type: 'video', sourceNodeId: 'n', label: 'n', startFrame: 0, endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0 } as const

describe('只给我们自己代码用的操作', () => {
  it('模型用得了的照常收下（什么都拒会红）', () => {
    expect(accepts({ kind: 'move', clipId: 'a', startFrame: 10 })).toBe(true)
    expect(accepts({ kind: 'remove', clipIds: ['a', 'b'], ripple: true })).toBe(true)
    expect(accepts({ kind: 'aspect', aspectRatio: '9:16' })).toBe(true)
  })

  it.each<[string, TimelineOperation]>([
    ['带分镜权限的换画幅', { kind: 'aspect', aspectRatio: '9:16', authority: 'storyboard' }],
    ['删画幅', { kind: 'aspect-away', aspectRatio: '9:16' }],
    ['复制', { kind: 'duplicate', clipId: 'a' }],
    ['成组平移', { kind: 'shift', clipIds: ['a', 'b'], deltaFrame: 5 }],
    ['静音整轨', { kind: 'mute-track', trackId: 'audioTrack', muted: true }],
    ['放上轨', { kind: 'place', clips: [{ clip, startFrame: 0 }] }],
    ['换来源', { kind: 'replace', clipId: 'a', clip }],
    ['删一段后全部接紧', { kind: 'remove', clipId: 'a', closeAllGaps: true }],
    ['删几段后全部接紧', { kind: 'remove', clipIds: ['a', 'b'], closeAllGaps: true }],
  ])('%s：模型填了，解析时就拒', (_name, operation) => {
    expect(accepts(operation)).toBe(false)
  })
})
