import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../../../model/generationCanvasTypes'
import { encodeMention } from '../../../../../../electron/shared/storyboard/promptMentions'
import { CAMERA_MOVE_ATTACHED_URL_KEY, computeAttachCameraMove } from './attachCameraMoveToTarget'
import { archetypeForNode } from '../../../agent/referenceEdgeCapability'
import { effectiveArchetypeMode } from '../../controls/archetypeMeta'

// seedance-2-apimart 有 omni 模式（含 video_ref → referenceVideoUrls，无首 / 尾帧槽）；imagen-4 = 纯文生（无 video_ref 槽 → prompt 地板降级）
function videoNode(overrides: Partial<GenerationCanvasNode> & { meta?: Record<string, unknown> } = {}): GenerationCanvasNode {
  const { meta, ...rest } = overrides
  return { id: 'v', kind: 'video', title: 'v', prompt: '', x: 0, y: 0, width: 100, height: 100, meta: { archetype: { id: 'seedance-2-apimart', modeId: 't2v' }, ...(meta ?? {}) }, ...rest } as GenerationCanvasNode
}

function refUrls(outcome: ReturnType<typeof computeAttachCameraMove>): string[] {
  if (outcome.kind !== 'patch') throw new Error('expected patch')
  const value = outcome.patch.meta.referenceVideoUrls
  return Array.isArray(value) ? (value as string[]) : []
}

describe('computeAttachCameraMove — 运镜小片附到目标镜头（可替换）', () => {
  it('非视频节点 → noop + 诚实提示；目标不存在 → noop', () => {
    const outcome = computeAttachCameraMove(videoNode({ kind: 'image' as GenerationCanvasNode['kind'] }), 'nomi://a.mp4', 'push_in')
    expect(outcome.kind).toBe('noop')
    expect(outcome.toast?.level).toBe('warning')
    expect(computeAttachCameraMove(undefined, 'nomi://a.mp4', 'push_in')).toEqual({ kind: 'noop' })
  })

  it('首次附着（有 video_ref 槽）→ 按 omni 发 + 填 referenceVideoUrls + 记指纹 + 追加参考句（引用标记，发送时投影成 @videoN）', () => {
    const outcome = computeAttachCameraMove(videoNode(), 'nomi://a.mp4', 'push_in')
    expect(outcome.kind).toBe('patch')
    if (outcome.kind !== 'patch') return
    // 不写方式：放进参考视频后方式按输入现算成全能参考（2026-11-12）。
    const attached = { ...videoNode(), meta: outcome.patch.meta } as GenerationCanvasNode
    expect(effectiveArchetypeMode(archetypeForNode(attached)!, attached, { nodes: [attached], edges: [] }).mode.id).toBe('omni')
    expect(refUrls(outcome)).toEqual(['nomi://a.mp4'])
    expect(outcome.patch.meta[CAMERA_MOVE_ATTACHED_URL_KEY]).toBe('nomi://a.mp4')
    expect(outcome.patch.prompt).toContain(`${encodeMention('nomi://a.mp4')} 跟随这段参考视频的运镜`)
  })

  it('再次附着不同 mp4 → 用新片替换旧片；同槽非运镜参考视频保留', () => {
    const attached = videoNode({
      prompt: 'base\n@Video1 跟随这段参考视频的运镜（只参考镜头运动，画面内容由角色参考与文字决定）。',
      meta: { archetype: { id: 'seedance-2-apimart', modeId: 'omni' }, referenceVideoUrls: ['nomi://user-clip.mp4', 'nomi://a.mp4'], [CAMERA_MOVE_ATTACHED_URL_KEY]: 'nomi://a.mp4' },
    })
    const outcome = computeAttachCameraMove(attached, 'nomi://b.mp4', 'orbit_left')
    expect(refUrls(outcome)).toEqual(['nomi://user-clip.mp4', 'nomi://b.mp4'])
    if (outcome.kind === 'patch') expect(outcome.patch.meta[CAMERA_MOVE_ATTACHED_URL_KEY]).toBe('nomi://b.mp4')
  })

  it('同一个 mp4 再次进来 → noop（幂等）；存量只有旧布尔的节点不被锁死', () => {
    // 「已挂好」按现状判：模式、参考列表、标记、提示词里的参考句都对得上才算（只剩一个标记不算，见 attachCameraMoveToTarget.reference.test.ts）
    const first = computeAttachCameraMove(videoNode(), 'nomi://a.mp4', 'push_in')
    if (first.kind !== 'patch') throw new Error('expected patch')
    const attached = videoNode({ prompt: first.patch.prompt, meta: first.patch.meta })
    expect(computeAttachCameraMove(attached, 'nomi://a.mp4', 'push_in')).toEqual({ kind: 'noop' })
    const legacy = videoNode({ meta: { archetype: { id: 'seedance-2-apimart', modeId: 'omni' }, cameraMoveAttached: true, referenceVideoUrls: [] } })
    expect(refUrls(computeAttachCameraMove(legacy, 'nomi://b.mp4', 'push_in'))).toEqual(['nomi://b.mp4'])
  })

  it('切到 omni 时原有首 / 尾帧会失效 → 留痕 warning', () => {
    const outcome = computeAttachCameraMove(videoNode({ meta: { archetype: { id: 'seedance-2-apimart', modeId: 'firstlast' }, firstFrameUrl: 'nomi://first.png' } }), 'nomi://a.mp4', 'push_in')
    expect(outcome.kind).toBe('patch')
    expect(outcome.toast?.level).toBe('warning')
    expect(outcome.toast?.message).toContain('首/尾帧')
  })

  it('无 video_ref 槽的模型 → 降级只补运镜 prompt 地板 + 记指纹；再换 move 不重复地板', () => {
    const outcome = computeAttachCameraMove(videoNode({ meta: { archetype: { id: 'imagen-4', modeId: '' } } }), 'nomi://a.mp4', 'push_in')
    expect(outcome.kind).toBe('patch')
    if (outcome.kind !== 'patch') return
    expect(outcome.patch.prompt).toContain('镜头运动：')
    expect(outcome.patch.meta[CAMERA_MOVE_ATTACHED_URL_KEY]).toBe('nomi://a.mp4')
    expect(outcome.patch.meta.referenceVideoUrls).toBeUndefined()
    const again = computeAttachCameraMove(videoNode({ prompt: 'base\n镜头运动：推近（…）', meta: { archetype: { id: 'imagen-4', modeId: '' }, [CAMERA_MOVE_ATTACHED_URL_KEY]: 'nomi://a.mp4' } }), 'nomi://b.mp4', 'orbit_left')
    if (again.kind !== 'patch') throw new Error('expected patch')
    expect(again.patch.prompt?.match(/镜头运动：/g)?.length).toBe(1)
    expect(again.patch.meta[CAMERA_MOVE_ATTACHED_URL_KEY]).toBe('nomi://b.mp4')
  })
})

describe('computeAttachCameraMove — 3D-BOX 整段预演走同一个挂接核', () => {
  const preview = { kind: 'preview' as const, cuts: [{ start: 0, end: 3, shotSize: '全景', move: 'static' }, { start: 3, end: 6, shotSize: '特写', move: 'push_in' }], notes: ['林 2–4 秒：藏信'] }

  it('有 video_ref 槽 → 挂参考视频 + 参考句，并把动作库缺的细节动作写进提示词', () => {
    const outcome = computeAttachCameraMove(videoNode({ prompt: '两人对话' }), 'nomi://p1.mp4', preview)
    expect(outcome.kind === 'patch' && outcome.mode).toBe('video_ref')
    expect(refUrls(outcome)).toEqual(['nomi://p1.mp4'])
    if (outcome.kind !== 'patch') return
    expect(outcome.patch.prompt).toContain('跟随这段参考视频的运镜')
    expect(outcome.patch.prompt).toContain('3D-BOX 动作细节：林 2–4 秒：藏信')
  })

  it('换修订再挂 → 新片替换旧片，提示词里的预演块整块替换不叠加', () => {
    const first = computeAttachCameraMove(videoNode({ prompt: '两人对话' }), 'nomi://p1.mp4', preview)
    if (first.kind !== 'patch') throw new Error('expected patch')
    const again = computeAttachCameraMove(videoNode({ prompt: first.patch.prompt, meta: first.patch.meta }), 'nomi://p2.mp4', { ...preview, notes: ['林 2–4 秒：横步挡门'] })
    if (again.kind !== 'patch') throw new Error('expected patch')
    expect(refUrls(again)).toEqual(['nomi://p2.mp4'])
    expect(again.patch.prompt?.match(/3D-BOX 动作细节/g)).toHaveLength(1)
    expect(again.patch.prompt).toContain('横步挡门')
    expect(again.patch.prompt).not.toContain('藏信')
  })

  it('模型没有参考视频槽 → 逐镜运镜写成文字兜底，并明说精度低', () => {
    const outcome = computeAttachCameraMove(videoNode({ prompt: '两人对话', meta: { archetype: { id: 'imagen-4', modeId: '' } } }), 'nomi://p1.mp4', preview)
    expect(outcome.kind === 'patch' && outcome.mode).toBe('prompt_only')
    if (outcome.kind !== 'patch') return
    expect(outcome.patch.prompt).toContain('3D-BOX 预演运镜：镜头1（0.0–3.0 秒）全景，固定；镜头2（3.0–6.0 秒）特写，推近')
    expect(outcome.toast?.message).toBeTruthy()
  })

  it('replaces opening-frame character layout line cleanly without overhead-label text instructions', () => {
    const first = computeAttachCameraMove(videoNode({ prompt: '两人对话' }), 'nomi://p1.mp4', { ...preview, characterLayout: '开头画面里，从左到右：Alice（左侧）、Bob（右侧）' })
    if (first.kind !== 'patch') throw new Error('expected patch')
    expect(first.patch.prompt).toContain('3D-BOX 人物位置：开头画面里，从左到右：Alice（左侧）、Bob（右侧）')
    expect(first.patch.prompt).not.toContain('头顶文字')
    expect(first.patch.prompt?.toLowerCase()).not.toContain('labels')
    const second = computeAttachCameraMove(videoNode({ prompt: first.patch.prompt, meta: first.patch.meta }), 'nomi://p2.mp4', { ...preview, characterLayout: '开头画面里，从左到右：Bob（左侧）、Alice（右侧）' })
    if (second.kind !== 'patch') throw new Error('expected patch')
    expect(second.patch.prompt?.match(/3D-BOX 人物位置：/g)).toHaveLength(1)
    expect(second.patch.prompt).toContain('Bob（左侧）')
    expect(second.patch.prompt).not.toContain('Alice（左侧）')
  })
})
