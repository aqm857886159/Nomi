import { describe, expect, it, vi } from 'vitest'
import { NODE_KIND_CONNECTS, validateReferenceEdge } from '../../../../electron/shared/canvas/edgeAdmission'
import * as referenceCapabilities from '../agent/referenceEdgeCapability'
import { SLOT_ACCEPTS } from '../../../../electron/shared/modelArchetypes/anchorPolicy'
import * as referenceLayout from './nodeReferenceLayout'
import { encodeMention } from '../../../../electron/shared/storyboard/promptMentions'
import { buildArchetypeInputParams, sentReferenceSlots } from '../nodes/controls/archetypeMeta'
import { canFitReferenceEdge, resolveReferencePlacement, resolveReferenceSlots, decideArrayReferenceRemoval, findOrphanArrayReferences } from './referenceSlots'
import { resolveCanvasReferenceConnection, resolveMentionReference } from '../model/canvasReferenceConnection'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { referenceCapableSibling } from '../../creation/storyboard/shotRow/shotReferenceCells'
import { autoReferencePlan } from '../../creation/storyboard/exec/storyboardReferencePlan'
import { shotReferenceMetaPatch } from '../../creation/storyboard/shotRow/shotReferenceSlots'
import { compileShotOutbound } from '../../../../electron/shared/storyboard/storyboardPromptCompiler'
import { MODEL_ARCHETYPES } from '../../../../electron/shared/modelArchetypes/builtInCatalog'
import type { PlanShot } from '../agent/storyboardPlan'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'

function node(
  id: string,
  kind: string,
  opts: { url?: string; archetypeId?: string; modeId?: string; meta?: Record<string, unknown> } = {},
): GenerationCanvasNode {
  const meta: Record<string, unknown> = { ...(opts.meta || {}) }
  if (opts.archetypeId) meta.archetype = { id: opts.archetypeId, modeId: opts.modeId || '' }
  return {
    id,
    kind: kind as GenerationCanvasNode['kind'],
    title: id,
    prompt: '',
    position: { x: 0, y: 0 },
    size: { width: 100, height: 100 },
    meta,
    ...(opts.url ? { result: { id: `r-${id}`, type: kind === 'video' ? 'video' : 'image', url: opts.url, createdAt: 0 } } : {}),
  }
}

function target(kind: string, archetypeId: string, modeId: string, meta?: Record<string, unknown>) {
  return node('tgt', kind, { archetypeId, modeId, meta })
}

describe('generic reference admission and capacity', () => {
  const assets = ['image', 'video', 'audio'] as const
  it.each(Object.keys(NODE_KIND_CONNECTS))('agrees on every reference source for %s', (kind) => {
    const dest = node('target', kind)
    const { slots } = referenceLayout.genericReferenceLayout(kind)
    for (const asset of assets) {
      const source = node('source', asset)
      const admitted = validateReferenceEdge(source, dest, 'reference').ok
      expect({
        slot: slots.some(slot => SLOT_ACCEPTS[slot.kind].includes(asset)),
        capacity: canFitReferenceEdge(source, dest, [source, dest], [], 'reference'),
        fromSource: referenceCapabilities.connectionCreateVerdictsForSource(source, [dest.kind])[0].ok,
        toTarget: referenceCapabilities.connectionCreateVerdictsForTarget(dest, [asset])[0].ok,
      }, `${asset} -> ${kind}`).toEqual({ slot: admitted, capacity: admitted, fromSource: admitted, toTarget: admitted })
    }
  })

  it('reserves one generic video relay for extraction without sending its video URL as an image', () => {
    const source = node('video', 'video', { url: 'https://media.test/video.mp4' })
    const dest = node('target', 'video')
    const other = node('other', 'video')
    const nodes = [source, other, dest]
    expect(canFitReferenceEdge(source, dest, nodes, [], 'first_frame')).toBe(true)
    expect(resolveCanvasReferenceConnection(source, dest, nodes, [], 'first_frame')).toEqual({ ok: true, mode: 'first_frame' })
    const edges = [{ id: 'relay', source: source.id, target: dest.id, mode: 'first_frame' as const }]
    expect(canFitReferenceEdge(other, dest, nodes, edges, 'first_frame')).toBe(false)
    const refs = resolveGenerationReferences(dest, { nodes, edges })
    expect(refs.relayFromVideoUrl).toBe(source.result?.url)
    expect(refs.firstFrameUrl).toBeUndefined()
    expect(refs.referenceVideos).toEqual([])
  })

  it.each(assets)('connects only images to a text card through the store (%s)', (asset) => {
    const source = node('source', asset)
    const dest = node('target', 'text')
    const nodes = [source, dest]
    const accepts = asset === 'image'
    expect(validateReferenceEdge(source, dest, 'reference').ok).toBe(accepts)
    expect(referenceLayout.genericReferenceLayout('text').slots.map(slot => slot.kind)).toEqual(['image_ref'])
    expect(canFitReferenceEdge(source, dest, nodes, [], 'reference')).toBe(accepts)
    expect(resolveCanvasReferenceConnection(source, dest, nodes, []).ok).toBe(accepts)
    const store = useGenerationCanvasStore.getState
    store().restoreSnapshot({ nodes, edges: [], groups: [] })
    store().startConnection(source.id, 'right')
    expect(store().connectToNode(dest.id).ok).toBe(accepts)
    expect(store().edges.map(({ source, target, mode }) => [source, target, mode]))
      .toEqual(accepts ? [['source', 'target', 'reference']] : [])
  })
})

describe('Muse auto shares one image limit across frame edges and references', () => {
  const pictures = Array.from({ length: 20 }, (_, i) => 'https://cdn/ref-' + i + '.png')
  const first = node('first', 'image', { url: 'https://cdn/first.png' })
  const last = node('last', 'image', { url: 'https://cdn/last.png' })
  const frames: GenerationCanvasEdge[] = [
    { id: 'head', source: first.id, target: 'tgt', mode: 'first_frame' },
    { id: 'tail', source: last.id, target: 'tgt', mode: 'last_frame' },
  ]
  const video = node('movie', 'video', { url: 'https://cdn/movie.mp4' })
  const make = (n: number) => target('video', 'muse-video-ext', 'auto', { referenceImageUrls: pictures.slice(0, n) })

  it('rejects an extra frame without displacing a picture but leaves video capacity', () => {
    const dest = make(20)
    const nodes = [first, video, dest]
    expect(resolveCanvasReferenceConnection(first, dest, nodes, [], 'first_frame')).toEqual({ ok: false, reason: 'unsupported_reference' })
    expect(resolveCanvasReferenceConnection(video, dest, nodes, [], 'reference')).toEqual({ ok: true, mode: 'reference' })
  })

  it('accepts picture 20, then refuses a pending tail and another mention', () => {
    const dest = make(19)
    const pending = node(last.id, 'image')
    const nodes = [first, pending, dest]
    const head = frames.slice(0, 1)
    expect(resolveCanvasReferenceConnection(first, dest, nodes, [], 'first_frame')).toEqual({ ok: true, mode: 'first_frame' })
    expect(resolveCanvasReferenceConnection(pending, dest, nodes, head, 'last_frame')).toEqual({ ok: false, reason: 'unsupported_reference' })
    expect(resolveMentionReference(dest, nodes, head, 'image')).toMatchObject({ ok: false, reason: 'full' })
  })

  it('keeps the order and unused uploads of old projects, and sends only the visible frame set', () => {
    const dest = make(20)
    const nodes = [first, last, video, dest]
    const edges: GenerationCanvasEdge[] = [...frames, { id: 'v', source: video.id, target: dest.id, mode: 'reference' }]
    const refs = resolveGenerationReferences(dest, { nodes, edges })
    const mode = refs.archetypeMode!.mode
    expect(mode.id).toBe('auto')
    const shown = resolveReferencePlacement(dest, nodes, edges)
    expect.soft(shown.unused).toEqual(pictures.slice(18))
    expect.soft(shown.slots.find(slot => slot.slotKind === 'image_ref')?.fills.map(fill => fill.url)).toEqual(pictures.slice(0, 18))
    expect(buildArchetypeInputParams(dest.meta!, mode, refs)).toMatchObject({
      image_urls: pictures.slice(0, 18), first_frame_image: first.result!.url, last_frame_image: last.result!.url, video_urls: [video.result!.url],
    })
    expect(dest.meta!.referenceImageUrls).toEqual(pictures)
    expect(resolveReferencePlacement(dest, nodes, []).unused).toEqual([])
  })
})

describe('resolveReferenceSlots — 能力驱动单一真相源', () => {
  it('preserves connected and uploaded references when the provider has not published a cap', () => {
    const urls = Array.from({ length: 20 }, (_, i) => `https://cdn/ref-${i}.png`)
    const tgt = target('video', 'runway-gen4.5', 'i2v', { referenceImageUrls: urls.slice(1) })
    const archetype = referenceCapabilities.archetypeForNode(tgt)!
    const spy = vi.spyOn(referenceLayout, 'nodeReferenceArm').mockReturnValue({ kind: 'archetype', archetype: {
      ...archetype,
      modes: archetype.modes.map(mode => ({ ...mode, slots: mode.slots.map(slot => ({ ...slot, max: undefined })) })),
    } })
    try {
      const image = node('source', 'image', { url: urls[0] })
      const slots = resolveReferenceSlots(tgt, [image, tgt], [{ id: 'edge', source: image.id, target: tgt.id }])
      expect(slots[0].max).toBeUndefined()
      expect(slots[0].fills.map(fill => fill.url)).toEqual(urls)
    } finally { spy.mockRestore() }
  })

  it('单参考图 i2v（Runway Gen-4.5）：image 源经 first_frame 边、源已生成 → image_ref 槽显示该参考（这正是「连线没用」要修的）', () => {
    const img = node('img1', 'image', { url: 'https://cdn/a.png' })
    const tgt = target('video', 'runway-gen4.5', 'i2v')
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'img1', target: 'tgt', mode: 'first_frame' }]
    const slots = resolveReferenceSlots(tgt, [img, tgt], edges)
    expect(slots).toHaveLength(1)
    expect(slots[0].slotKind).toBe('image_ref')
    expect(slots[0].max).toBe(1)
    expect(slots[0].fills).toEqual([
      { position: 0, url: 'https://cdn/a.png', status: 'resolved', origin: { type: 'edge', sourceNodeId: 'img1', semantic: 'first_frame' } },
    ])
  })

  it('源还没生成 → 槽仍显示「已连接·待生成」(pending-generation, url=null)，不再显示为空', () => {
    const img = node('img1', 'image') // 无 result
    const tgt = target('video', 'runway-gen4.5', 'i2v')
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'img1', target: 'tgt', mode: 'first_frame' }]
    const slots = resolveReferenceSlots(tgt, [img, tgt], edges)
    expect(slots[0].fills).toEqual([
      { position: 0, url: null, status: 'pending-generation', origin: { type: 'edge', sourceNodeId: 'img1', semantic: 'first_frame' } },
    ])
  })

  it('Kling i2v：first_frame 边→位置 0、last_frame 边→位置 1（有序，保首/尾帧语义）', () => {
    const a = node('a', 'image', { url: 'https://cdn/first.png' })
    const b = node('b', 'image', { url: 'https://cdn/last.png' })
    const tgt = target('video', 'kling-3.0', 'i2v')
    const edges: GenerationCanvasEdge[] = [
      { id: 'e2', source: 'b', target: 'tgt', mode: 'last_frame' },
      { id: 'e1', source: 'a', target: 'tgt', mode: 'first_frame' },
    ]
    const slots = resolveReferenceSlots(tgt, [a, b, tgt], edges)
    expect(slots[0].slotKind).toBe('image_ref')
    expect(slots[0].max).toBe(2)
    expect(slots[0].fills).toEqual([
      { position: 0, url: 'https://cdn/first.png', status: 'resolved', origin: { type: 'edge', sourceNodeId: 'a', semantic: 'first_frame' } },
      { position: 1, url: 'https://cdn/last.png', status: 'resolved', origin: { type: 'edge', sourceNodeId: 'b', semantic: 'last_frame' } },
    ])
  })

  it('Hailuo i2v：video 源经 first_frame 边 → pending-extraction（待抽帧，绝不拿视频当首帧）', () => {
    const v = node('v1', 'video', { url: 'nomi-local://asset/p/v1.mp4' })
    const tgt = target('video', 'hailuo-2.3', 'i2v')
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'v1', target: 'tgt', mode: 'first_frame' }]
    const slots = resolveReferenceSlots(tgt, [v, tgt], edges)
    expect(slots[0].slotKind).toBe('first_frame')
    expect(slots[0].fills).toEqual([
      { position: 0, url: null, status: 'pending-extraction', origin: { type: 'edge', sourceNodeId: 'v1', semantic: 'first_frame' } },
    ])
  })

  it('导入的**视频素材**(kind=asset,result.type=video)经 first_frame 边连 i2v(只有首帧槽) → pending-extraction，不落成 <img src=video>', () => {
    // 与 line 71「video-gen 节点」同一类，泛化到导入视频素材：kind='asset'（图/视频同种类），媒体类型
    // 必看 result.type。修前 isRelay 按 source.kind（'asset'≠'video'）→ 视频 URL 落 first_frame 图槽显示成
    // 加载失败的图；修后按 assetKind（result.type=video）→ pending-extraction（待抽帧接力）。
    const videoAsset = { ...node('v1', 'asset'), result: { id: 'r', type: 'video', url: 'nomi-local://asset/p/tom.mp4', createdAt: 0 } } as GenerationCanvasNode
    const tgt = target('video', 'hailuo-2.3', 'i2v')
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'v1', target: 'tgt', mode: 'first_frame' }]
    const slots = resolveReferenceSlots(tgt, [videoAsset, tgt], edges)
    expect(slots[0].slotKind).toBe('first_frame')
    expect(slots[0].fills).toEqual([
      { position: 0, url: null, status: 'pending-extraction', origin: { type: 'edge', sourceNodeId: 'v1', semantic: 'first_frame' } },
    ])
  })

  it('导入的**视频素材**经**通用 reference 边**连 first-frame-only i2v → 也落 first_frame 槽 pending-extraction（手动连线默认走 reference-mode）', () => {
    // 手动拖连视频→i2v 时写入 reference（非 first_frame）。assignEdgeToSlot 视频序
    // ['video_ref','source_video','first_frame'] → 落 first_frame，同样必须显示待抽帧（配合发送侧接力，见 resolver 测）。
    const videoAsset = { ...node('v1', 'asset'), result: { id: 'r', type: 'video', url: 'nomi-local://asset/p/tom.mp4', createdAt: 0 } } as GenerationCanvasNode
    const tgt = target('video', 'hailuo-2.3', 'i2v')
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'v1', target: 'tgt', mode: 'reference' }]
    const slots = resolveReferenceSlots(tgt, [videoAsset, tgt], edges)
    expect(slots[0].slotKind).toBe('first_frame')
    expect(slots[0].fills).toEqual([
      { position: 0, url: null, status: 'pending-extraction', origin: { type: 'edge', sourceNodeId: 'v1', semantic: 'reference' } },
    ])
  })

  it('导入的**视频素材**(kind=asset,result.type=video)连进 Seedance 全能参考 → 落 video_ref「参考视频」槽(不是角色图槽)', () => {
    // 用户报的根因:导入视频被当图参考,落「角色参考」图槽,显示成 <img src=video.mp4> 加载失败。
    // 修后:按 result.type 判成 video → assignEdgeToSlot 走视频序 → 落 video_ref,显示成视频块。
    const videoAsset = { ...node('v1', 'asset'), result: { id: 'r', type: 'video', url: 'nomi-local://asset/p/tom.mp4', createdAt: 0 } } as GenerationCanvasNode
    const tgt = target('video', 'dreamina-seedance-2', 'multimodal')
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'v1', target: 'tgt', mode: 'reference' }]
    const slots = resolveReferenceSlots(tgt, [videoAsset, tgt], edges)
    const videoSlot = slots.find((s) => s.slotKind === 'video_ref')
    const imageSlot = slots.find((s) => s.slotKind === 'image_ref')
    expect(videoSlot?.fills).toEqual([
      { position: 0, url: 'nomi-local://asset/p/tom.mp4', status: 'resolved', origin: { type: 'edge', sourceNodeId: 'v1', semantic: 'reference' } },
    ])
    expect(imageSlot?.fills).toEqual([]) // 绝不落角色图槽(那会渲染成加载失败的图)
  })

  it('meta 上传（无源节点）也在槽里可见，origin=upload', () => {
    const tgt = target('video', 'runway-gen4.5', 'i2v', { referenceImageUrls: ['https://cdn/up.png'] })
    const slots = resolveReferenceSlots(tgt, [tgt], [])
    expect(slots[0].fills).toEqual([
      { position: 0, url: 'https://cdn/up.png', status: 'resolved', origin: { type: 'upload' } },
    ])
  })

  it('边 + 上传共存（Kling max2）：边占其首选位、上传填剩余空位', () => {
    const a = node('a', 'image', { url: 'https://cdn/edge.png' })
    const tgt = target('video', 'kling-3.0', 'i2v', { referenceImageUrls: ['https://cdn/upload.png'] })
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'a', target: 'tgt', mode: 'first_frame' }]
    const slots = resolveReferenceSlots(tgt, [a, tgt], edges)
    expect(slots[0].fills).toEqual([
      { position: 0, url: 'https://cdn/edge.png', status: 'resolved', origin: { type: 'edge', sourceNodeId: 'a', semantic: 'first_frame' } },
      { position: 1, url: 'https://cdn/upload.png', status: 'resolved', origin: { type: 'upload' } },
    ])
  })

  it('过载槽（gpt-image-2 i2i max16）：3 条 pending 边 + 15 个上传 → fills 封顶 16（pending 边也占位），多出的上传落不下', () => {
    // 这是 2026-06-25「参考图上不去/连线连不上」的根因场景：被「连了但源未生成」的 pending 边占满位置，
    // 容量必须按 fills.length（含 pending）算——不能只数有 url 的显示图 / meta 数组长度，否则槽满了还放行。
    // 注：gpt-image-2 i2i 上限 2026-06-30 按官方文档抬到 16（旧值 4），故用 3 边 + 15 上传(共18>16)仍触发过载。
    const s1 = node('s1', 'image'); const s2 = node('s2', 'image'); const s3 = node('s3', 'image') // 无 url = pending
    const uploads = Array.from({ length: 15 }, (_, i) => `https://cdn/u${i}.png`)
    const tgt = target('image', 'gpt-image-2', 'i2i', { referenceImageUrls: uploads })
    const edges: GenerationCanvasEdge[] = [
      { id: 'e1', source: 's1', target: 'tgt', mode: 'reference', order: 0 },
      { id: 'e2', source: 's2', target: 'tgt', mode: 'reference', order: 1 },
      { id: 'e3', source: 's3', target: 'tgt', mode: 'reference', order: 2 },
    ]
    const slots = resolveReferenceSlots(tgt, [s1, s2, s3, tgt], edges)
    expect(slots[0].max).toBe(16)
    expect(slots[0].fills).toHaveLength(16) // 占满：3 pending 边 + 13 上传；另 2 上传无位可落
    expect(slots[0].fills.filter((f) => f.origin.type === 'edge')).toHaveLength(3)
    expect(slots[0].fills.filter((f) => f.status === 'pending-generation')).toHaveLength(3)
    expect(slots[0].fills.filter((f) => f.origin.type === 'upload')).toHaveLength(13)
  })

  it('边与上传是同一 URL → 去重，只留一个', () => {
    const a = node('a', 'image', { url: 'https://cdn/same.png' })
    const tgt = target('video', 'kling-3.0', 'i2v', { referenceImageUrls: ['https://cdn/same.png'] })
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'a', target: 'tgt', mode: 'first_frame' }]
    const slots = resolveReferenceSlots(tgt, [a, tgt], edges)
    expect(slots[0].fills).toHaveLength(1)
    expect(slots[0].fills[0].origin).toEqual({ type: 'edge', sourceNodeId: 'a', semantic: 'first_frame' })
  })

  // 三臂（nodeReferenceLayout）：没档案、不是 ComfyUI 的节点（没选模型 / 自定义中转）有通用列表格——每种媒体一个、不设上限，
  // 连线和列表全落进来（以前返回 []，列表里的图「既不显示也不发送」，提示词库放上画布看不见参考图）。
  it('无档案节点（未设模型 / 中转）→ 通用列表格：每种媒体一个、不设上限，连线和列表全在用', () => {
    const plain = node('p', 'video')
    expect(resolveReferenceSlots(plain, [plain], []).map((slot) => [slot.slotKind, slot.max, slot.fills.length]))
      .toEqual([['image_ref', undefined, 0], ['video_ref', undefined, 0], ['audio_ref', undefined, 0]])
    const urls = Array.from({ length: 12 }, (_, i) => `https://cdn/u${i}.png`)
    const relay = node('r', 'video', { meta: { modelKey: 'my-relay', modelVendor: 'custom-openai-relay', referenceImageUrls: urls } })
    const img = node('img1', 'image', { url: 'https://cdn/edge.png' })
    const image = resolveReferenceSlots(relay, [img, relay], [{ id: 'e1', source: 'img1', target: 'r', mode: 'reference' }])
      .find((slot) => slot.slotKind === 'image_ref')!
    expect(image.fills.map((fill) => fill.url)).toEqual(['https://cdn/edge.png', ...urls])
  })

  it('ComfyUI 工作流 → 零格（只认声明的参数槽，列表一格不落）', () => {
    const comfy = node('c', 'video', { meta: { modelKey: 'my-flow', modelVendor: 'comfyui-local', referenceImageUrls: ['https://cdn/u.png'] } })
    expect(resolveReferenceSlots(comfy, [comfy], [])).toEqual([])
  })

  it('没放任何输入 → 文生，没有参考槽（[]）', () => {
    const tgt = target('video', 'runway-gen4.5', 'i2v')
    expect(resolveReferenceSlots(tgt, [tgt], [])).toEqual([])
  })

  // 方式按输入现算（2026-11-12）：存着的文生只是偏好，连了一条首帧边就按图生发，边落进图生的那一格。
  it('存着文生偏好 + 一条首帧边 → 按图生发，边落进图生的格子', () => {
    const img = node('img1', 'image', { url: 'https://cdn/a.png' })
    const tgt = target('video', 'runway-gen4.5', 't2v')
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'img1', target: 'tgt', mode: 'first_frame' }]
    expect(resolveReferenceSlots(tgt, [img, tgt], edges).flatMap((slot) => slot.fills.map((fill) => fill.url))).toEqual(['https://cdn/a.png'])
  })

  it('文本源（不可作参考）不算输入 → 按文生发，不落任何槽', () => {
    const txt = node('t1', 'text')
    const tgt = target('video', 'runway-gen4.5', 'i2v')
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 't1', target: 'tgt', mode: 'reference' }]
    expect(resolveReferenceSlots(tgt, [txt, tgt], edges).flatMap((slot) => slot.fills)).toEqual([])
  })
})

describe('decideArrayReferenceRemoval — 参考图「×」按来源分流（治「连线来的参考叉不掉」）', () => {
  it('边来源的参考图点× → 断边（disconnect-edge），不是删 meta', () => {
    const a = node('a', 'image', { url: 'https://cdn/edge.png' })
    const tgt = target('video', 'kling-3.0', 'i2v', { referenceImageUrls: ['https://cdn/upload.png'] })
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'a', target: 'tgt', mode: 'first_frame' }]
    // 显示列表 [0]=边(edge.png) [1]=上传(upload.png)
    expect(decideArrayReferenceRemoval(tgt, [a, tgt], edges, 'referenceImageUrls', 0)).toEqual({
      kind: 'disconnect-edge', edgeId: 'e1', url: 'https://cdn/edge.png',
    })
  })

  it('上传来源点× → 删 meta（remove-upload，按 url 不按显示 index）', () => {
    const a = node('a', 'image', { url: 'https://cdn/edge.png' })
    const tgt = target('video', 'kling-3.0', 'i2v', { referenceImageUrls: ['https://cdn/upload.png'] })
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'a', target: 'tgt', mode: 'first_frame' }]
    expect(decideArrayReferenceRemoval(tgt, [a, tgt], edges, 'referenceImageUrls', 1)).toEqual({
      kind: 'remove-upload', url: 'https://cdn/upload.png',
    })
  })

  it('index 越界 / 无该槽 → noop', () => {
    const tgt = target('video', 'runway-gen4.5', 'i2v', { referenceImageUrls: ['https://cdn/up.png'] })
    expect(decideArrayReferenceRemoval(tgt, [tgt], [], 'referenceImageUrls', 9)).toEqual({ kind: 'noop' })
    expect(decideArrayReferenceRemoval(tgt, [tgt], [], 'notASlot', 0)).toEqual({ kind: 'noop' })
  })
})

describe('findOrphanArrayReferences — 显示出的数组参考必有对应边（治「无边有图」§1c）', () => {
  it('纯手动上传（URL 不对应画布任何节点产物）→ 不是孤儿', () => {
    const tgt = target('video', 'runway-gen4.5', 'i2v', { referenceImageUrls: ['https://cdn/uploaded-only.png'] })
    expect(findOrphanArrayReferences([tgt], [])).toEqual([])
  })

  it('正常：边来源的参考有对应边 → 无孤儿', () => {
    const a = node('a', 'image', { url: 'https://cdn/a.png' })
    const tgt = target('video', 'runway-gen4.5', 'i2v')
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'a', target: 'tgt', mode: 'first_frame', order: 0 }]
    expect(findOrphanArrayReferences([a, tgt], edges)).toEqual([])
  })

  it('孤儿：meta 里的 URL 其实是画布内某节点产物（本该建边却残留 meta）→ 如实报', () => {
    const a = node('a', 'image', { url: 'https://cdn/a.png' })
    // a.png 是节点 a 的产物，却以 meta-only 上传形态留在 tgt（应是 character_ref 边）。
    const tgt = target('video', 'runway-gen4.5', 'i2v', { referenceImageUrls: ['https://cdn/a.png'] })
    const orphans = findOrphanArrayReferences([a, tgt], [])
    expect(orphans).toHaveLength(1)
    expect(orphans[0]).toMatchObject({ actual: 'meta-only 残留（无边有图）' })
  })

  it('迁移后：同 URL 已建成边 → 不再报孤儿', () => {
    const a = node('a', 'image', { url: 'https://cdn/a.png' })
    const tgt = target('video', 'runway-gen4.5', 'i2v') // meta 已清
    const edges: GenerationCanvasEdge[] = [{ id: 'e1', source: 'a', target: 'tgt', mode: 'character_ref', order: 0 }]
    expect(findOrphanArrayReferences([a, tgt], edges)).toEqual([])
  })
})

describe('首帧不反：明说的帧排在普通参考前；首帧格里有上传图时，新连的线去尾帧', () => {
  const urls = (tgt: GenerationCanvasNode, nodes: GenerationCanvasNode[], edges: readonly GenerationCanvasEdge[]) =>
    Object.fromEntries(resolveReferenceSlots(tgt, nodes, [...edges]).filter((slot) => slot.fills.length).map((slot) => [slot.slotKind, slot.fills.map((fill) => fill.url)]))
  const sources = [node('a', 'image', { url: 'https://x/a.png' }), node('b', 'image', { url: 'https://x/b.png' })]
  const edge = (source: string, mode: GenerationCanvasEdge['mode'], order: number): GenerationCanvasEdge => ({ id: source, source, target: 'tgt', mode, order })

  it('先连普通参考、后连明说首帧：首帧是明说的那张；多参考方式原序不动', () => {
    const edges = [edge('a', 'reference', 0), edge('b', 'first_frame', 1)]
    const frames = target('video', 'seedance-2', 'firstlast')
    expect(urls(frames, [...sources, frames], edges).first_frame).toEqual(['https://x/b.png'])
    const omni = target('video', 'seedance-2', 'omni', { referenceVideoUrls: ['https://x/v.mp4'] })
    expect(urls(omni, [...sources, omni], edges).image_ref).toEqual(['https://x/a.png', 'https://x/b.png'])
  })

  it.each([['kling-3.0', 'i2v'], ['wan-2.7', 'i2v'], ['viduq3-pro', 'i2v'], ['viduq3-turbo', 'i2v'], ['muse-video-ext', 'frames']])(
    '%s %s 按位置读图：明说的首帧排第 1、尾帧排第 2', (archetype, mode) => {
      const list = target('video', archetype, mode)
      expect(urls(list, [...sources, list], [edge('a', 'reference', 0), edge('b', 'first_frame', 1)]).image_ref).toEqual(['https://x/b.png', 'https://x/a.png'])
      // muse 同时连明说首尾帧时自动挑到带首尾帧格的方式，不经这张列表。
      if (mode === 'i2v') expect(urls(list, [...sources, list], [edge('a', 'last_frame', 0), edge('b', 'first_frame', 1)]).image_ref).toEqual(['https://x/b.png', 'https://x/a.png'])
    })

  it.each(['库里选的', '已连入的'])('@ 提到%s图片，换到按位置读首尾的模型也不占尾帧', (origin) => {
    const [a, b] = ['https://x/a.png', 'https://x/b.png']
    const attached = origin === '已连入的'
    const edges = attached ? [edge('b', 'reference', 0)] : []
    const form = target('video', 'kling-3.0', 'i2v', { referenceImageUrls: attached ? [a] : [b, a] })
    const tgt = { ...form, prompt: encodeMention(b) }
    const nodes = [...sources, tgt]
    const placed = resolveReferencePlacement(tgt, nodes, edges)
    expect(placed.slots.flatMap(slot => slot.fills.map(fill => fill.url))).toEqual([a])
    if (attached) expect(placed.heldCards).toEqual(['b'])
    else expect(placed.unused).toEqual([b])
    const refs = resolveGenerationReferences(tgt, { nodes, edges })
    expect(sentReferenceSlots(tgt.meta, refs.archetypeMode!.mode, refs).slots.flat()).toEqual([a])
    expect(urls(form, [...sources, form], edges).image_ref).toEqual([b, a])
  })

  it('库里 @ 的图在多参考方式原位编号，在唯一首帧空着时可补位', () => {
    const [a, b] = ['https://x/a.png', 'https://x/b.png']
    const omni = { ...target('video', 'seedance-2', 'omni', { referenceImageUrls: [b, a] }), prompt: encodeMention(b) }
    expect(urls(omni, [omni], []).image_ref).toEqual([b, a])
    const single = { ...target('video', 'kling-3.0', 'i2v', { referenceImageUrls: [b] }), prompt: encodeMention(b) }
    expect(urls(single, [single], []).image_ref).toEqual([b])
  })

  it('普通手拖与上传按加入顺序排首尾，不因来源互换', () => {
    for (const draggedFirst of [true, false]) {
      const src = node('a', 'image', { url: 'https://x/a.png' })
      const uploaded = ['https://x/b.png']
      const tgt = target('video', 'kling-3.0', 'i2v', {
        vendor: 'apimart', modelKey: 'kling-3.0', referenceImageUrls: draggedFirst ? [] : uploaded,
      })
      useGenerationCanvasStore.setState({ nodes: [src, tgt], edges: [], pendingConnectionSourceId: src.id })
      useGenerationCanvasStore.getState().connectToNode(tgt.id)
      const { edges } = useGenerationCanvasStore.getState()
      expect(edges.map(({ mode }) => mode)).toEqual(['reference'])
      const ready = { ...tgt, meta: { ...tgt.meta, referenceImageUrls: uploaded } }
      const order = ['https://x/a.png', 'https://x/b.png']
      expect(urls(ready, [src, ready], edges).image_ref).toEqual(draggedFirst ? order : order.reverse())
    }
  })

  it('上一镜明说接首帧、又连着定妆卡，放不下两者时保留接力，指出没发的人物卡', () => {
    const src = node('prev', 'video', { url: 'https://x/prev.mp4' })
    const person = node('lead', 'character', { url: 'https://x/lead.png', meta: { referenceSheet: true } })
    const tgt = target('video', 'seedance-2', 'omni', { modelKey: 'seedance-2', modelVendor: 'apimart' })
    const nodes = [src, person, tgt]
    const edges = [edge('lead', 'reference', 0), edge('prev', 'first_frame', 1)]
    const refs = resolveGenerationReferences(tgt, { nodes, edges })
    expect(refs.archetypeMode?.mode.id).toBe('first')
    expect(refs.relayFromVideoUrl).toBe('https://x/prev.mp4')
    expect(resolveReferencePlacement(tgt, nodes, edges).heldCards).toEqual(['lead'])
  })

  it('换到单首帧时，后连的普通视频不抢先连图片的格子', () => {
    const pic = node('a', 'image', { url: 'https://x/a.png' })
    const video = node('v', 'video', { url: 'https://x/v.mp4' })
    const tgt = target('video', 'gemini-omni-1.1', 'firstlast', {
      vendor: 'runway', modelVendor: 'runway', modelKey: 'gemini_omni_flash',
    })
    const first = (a: string, b: string) => resolveReferenceSlots(tgt, [pic, video, tgt], [
      edge(a, 'reference', 0), edge(b, 'reference', 1),
    ])[0]?.fills[0]
    expect(first('a', 'v')).toMatchObject({ status: 'resolved', url: 'https://x/a.png' })
    expect(first('v', 'a')).toMatchObject({ status: 'pending-extraction', url: null })
    const sent = (a: string, b: string) => resolveGenerationReferences(tgt, {
      nodes: [pic, video, tgt], edges: [edge(a, 'reference', 0), edge(b, 'reference', 1)],
    })
    expect(sent('a', 'v').relayFromVideoUrl).toBeUndefined()
    expect(sent('v', 'a').relayFromVideoUrl).toBe('https://x/v.mp4')
  })

  it.each(['拖线', '直接建线'])('首帧格里是上传图，再%s连一张：上传图留在首帧，普通边发送时补尾帧', (way) => {
    const tgt = target('video', 'seedance-2', 'firstlast', { referenceImageUrls: ['https://x/b.png'] })
    useGenerationCanvasStore.setState({ nodes: [...sources, tgt], edges: [], pendingConnectionSourceId: 'a' })
    if (way === '拖线') useGenerationCanvasStore.getState().connectToNode('tgt')
    else useGenerationCanvasStore.getState().connectNodes('a', 'tgt')
    const state = useGenerationCanvasStore.getState()
    expect(state.edges.map((item) => item.mode)).toEqual(['reference'])
    expect(urls(tgt, state.nodes, state.edges)).toEqual({ first_frame: ['https://x/b.png'], last_frame: ['https://x/a.png'] })
  })

  it('首帧格里不是上传图、或这个节点是多参考：线还是原来的叫法', () => {
    const empty = target('video', 'seedance-2', 'firstlast')
    useGenerationCanvasStore.setState({ nodes: [...sources, empty], edges: [] })
    useGenerationCanvasStore.getState().connectNodes('a', 'tgt')
    useGenerationCanvasStore.getState().connectNodes('b', 'tgt')
    expect(useGenerationCanvasStore.getState().edges.map((item) => item.mode)).toEqual(['reference', 'reference'])
    const omni = target('video', 'seedance-2', 'omni', { referenceImageUrls: ['https://x/b.png'], referenceVideoUrls: ['https://x/v.mp4'] })
    useGenerationCanvasStore.setState({ nodes: [...sources, omni], edges: [] })
    useGenerationCanvasStore.getState().connectNodes('a', 'tgt')
    expect(useGenerationCanvasStore.getState().edges.map((item) => item.mode)).toEqual(['reference'])
  })
})

describe('参考类的图不自动当尾帧：角色 / 场景卡只在没有别的画面时补首帧', () => {
  const sent = (tgt: GenerationCanvasNode, nodes: GenerationCanvasNode[], edges: readonly GenerationCanvasEdge[] = []) =>
    resolveReferencePlacement(tgt, nodes, [...edges]).slots.flatMap((slot) => slot.fills.map((fill) => `${slot.slotKind}:${fill.url}`))

  it.each([['kling-3.0', 'i2v'], ['muse-video-ext', 'first_last']])('分镜表自动绑的角色图、场景图 + 接上一镜（%s %s）：只发上一镜', (archetypeId, modeId) => {
    const archetype = MODEL_ARCHETYPES.find((item) => item.id === archetypeId)!
    const shot = { id: 's2', index: 2, shotKind: 'video', durationSec: 5, prompt: '林薇走进后巷', anchorIds: ['c', 's'], modelKey: archetype.identifierPatterns[0], modeId,
      frames: [{ id: 'f', source: { kind: 'previous-tail', sourceShotId: 's1', sourceNodeId: 'n', sourceResultId: 'r', binding: { url: 'https://x/prev.png' } } }] } as unknown as PlanShot
    const bound = autoReferencePlan({ title: 'Scene', anchors: [], shots: [shot] }, [
      { anchorId: 'c', name: '林薇', url: 'https://x/linwei.png' },
      { anchorId: 's', name: '后巷', url: 'https://x/alley.png' },
    ]).shots[0]
    const mode = archetype.modes.find((item) => item.id === modeId)!
    const tgt = target('video', archetypeId, modeId, shotReferenceMetaPatch(mode, compileShotOutbound(bound, 'shot', { mode }).referenceBindings))
    // 只有一张画面时发出去的样子，和不带角色卡的同一镜相同（muse 首尾帧缺尾帧会按「自动」方式发，这一点改前就是这样）。
    expect(sent(tgt, [tgt])).toEqual(['image_ref:https://x/prev.png'])
    // 行上建议换过去的方式，要真收得下参考图（muse 的「首帧」方式收不下）。
    expect(referenceCapableSibling(mode, archetype)?.modeLabel).toBe(archetypeId === 'muse-video-ext' ? '自动' : undefined)
  })

  it.each(['拖线', '直接建线'])('手工%s：先角色卡、再上一镜，发上一镜；只有角色卡时它补首帧', (way) => {
    const card = node('card', 'character', { url: 'https://x/linwei.png' })
    const prev = node('prev', 'image', { url: 'https://x/prev.png' })
    const tgt = target('video', 'kling-3.0', 'i2v')
    useGenerationCanvasStore.setState({ nodes: [card, prev, tgt], edges: [] })
    const connect = (id: string) => {
      if (way === '直接建线') return useGenerationCanvasStore.getState().connectNodes(id, 'tgt')
      useGenerationCanvasStore.setState({ pendingConnectionSourceId: id })
      useGenerationCanvasStore.getState().connectToNode('tgt')
    }
    const now = () => sent(tgt, [card, prev, tgt], useGenerationCanvasStore.getState().edges)
    connect('card')
    expect(now()).toEqual(['image_ref:https://x/linwei.png'])
    connect('prev')
    expect(now()).toEqual(['image_ref:https://x/prev.png'])
  })

  it.each(['image', 'asset'] as const)('旧项目里的 %s 角色参考不挤上传、不补尾帧，卡片能点出这张图', (kind) => {
    const portrait = node('lin', kind, { url: 'https://x/lin.png' })
    const tgt = target('video', 'veo-3.1', 'frame', {
      vendor: 'runway', modelVendor: 'runway', modelKey: 'veo3.1', referenceImageUrls: ['https://x/own.png'],
    })
    const edges: GenerationCanvasEdge[] = [{ id: 'e', source: portrait.id, target: tgt.id, mode: 'character_ref' }]
    const placement = resolveReferencePlacement(tgt, [portrait, tgt], edges)
    expect(placement.slots.flatMap((slot) => slot.fills.map((fill) => [slot.slotKind, fill.url]))).toEqual([
      ['first_frame', 'https://x/own.png'],
    ])
    expect(placement.heldCards).toEqual(['lin'])
    expect(placement.unused).toEqual([])
    expect(edges[0].mode).toBe('character_ref')
  })

  it.each(['character', 'image'] as const)('有真参考格时，%s 的角色图与明说的尾图都作参考，保留尾图提示', (kind) => {
    const portrait = node('lin', kind, { url: 'https://x/lin.png' })
    const end = node('end', 'image', { url: 'https://x/end.png' })
    const tgt = target('video', 'seedance-2', 'omni')
    const edges: GenerationCanvasEdge[] = [
      { id: 'portrait', source: portrait.id, target: tgt.id, mode: kind === 'character' ? 'reference' : 'character_ref', order: 0 },
      { id: 'last', source: end.id, target: tgt.id, mode: 'last_frame', order: 1 },
    ]
    const { slots } = resolveReferencePlacement(tgt, [portrait, end, tgt], edges)
    const photos = slots.find((slot) => slot.slotKind === 'image_ref')?.fills
    expect(photos?.map((photo) => photo.url)).toEqual(['https://x/lin.png', 'https://x/end.png'])
    expect(photos?.[1]?.origin).toMatchObject({ semantic: 'last_frame', asReference: true })
  })

  it('Veo 无方式偏好时，明说的角色和尾图都作参考，不拿角色开场', () => {
    const tgt = target('video', 'veo-3.1', '', { modelKey: 'veo3.1-fast', modelVendor: 'apimart' })
    const portrait = node('lin', 'image', { url: 'https://x/lin.png' })
    const end = node('end', 'image', { url: 'https://x/end.png' })
    const edges: GenerationCanvasEdge[] = [
      { id: 'lin', source: portrait.id, target: tgt.id, mode: 'character_ref' },
      { id: 'end', source: end.id, target: tgt.id, mode: 'last_frame' },
    ]
    const nodes = [portrait, end, tgt]
    expect(resolveGenerationReferences(tgt, { nodes, edges }).archetypeMode?.mode.id).toBe('reference')
    expect(sent(tgt, nodes, edges)).toEqual(['image_ref:https://x/lin.png', 'image_ref:https://x/end.png'])
  })

  it.each([
    ['veo-3.1', 'veo3.1-fast', 'frame'],
    ['wan-2.7', 'wan2.7', 'i2v'],
  ])('%s 角色再多也不替换用户明确点名的首尾帧', (id, modelKey, expected) => {
    const tgt = target('video', id, '', { modelKey, modelVendor: 'apimart' })
    const sources = ['amy', 'ben', 'last', 'first'].map((name) => node(name, 'image', { url: 'https://x/' + name + '.png' }))
    const modes = ['character_ref', 'character_ref', 'last_frame', 'first_frame'] as const
    const edges: GenerationCanvasEdge[] = sources.map(({ id: source }, order) => ({
      id: source, source, target: tgt.id, mode: modes[order], order,
    }))
    const nodes = [...sources, tgt]
    const refs = resolveGenerationReferences(tgt, { nodes, edges })
    expect(refs.archetypeMode?.mode.id).toBe(expected)
    const placement = resolveReferencePlacement(tgt, nodes, edges)
    expect(placement.slots.flatMap((slot) => slot.fills.map((fill) => fill.url)))
      .toEqual(['https://x/first.png', 'https://x/last.png'])
    expect(placement.heldCards).toEqual(['amy', 'ben'])
  })

  it.each([8, 9])('可灵 4 同时给 %i 张上传、五段视频和一段音频，只有合计超限才让角色让位', (count) => {
    const uploads = Array.from({ length: count }, (_, i) => 'https://x/' + i + '.png')
    const videos = Array.from({ length: 5 }, (_, i) => 'https://x/' + i + '.mp4')
    const audio = ['https://x/a.mp3']
    const tgt = target('video', 'kling-v4', 'reference', {
      referenceImageUrls: uploads, referenceVideoUrls: videos, referenceAudioUrls: audio,
    })
    const portrait = 'https://x/lin.png'
    const card = node('lin', 'image', { url: portrait })
    const placement = resolveReferencePlacement(tgt, [card, tgt], [
      { id: 'e', source: card.id, target: tgt.id, mode: 'character_ref' },
    ])
    expect(placement.slots.flatMap((slot) => slot.fills.map((fill) => fill.url)))
      .toEqual([...(count === 8 ? [portrait] : []), ...uploads, ...videos, ...audio])
    expect(placement.unused).toEqual([])
    expect(placement.heldCards).toEqual(count === 8 ? [] : ['lin'])
  })

  it.each(['character', 'image'] as const)('Muse 的尾图要求同时有首帧，和 %s 角色放一起时两张都作参考', (kind) => {
    const tgt = target('video', 'muse-video-ext', 'auto', { modelVendor: 'apimart', modelKey: 'muse-video-ext' })
    const portrait = node('lin', kind, { url: 'https://x/lin.png' })
    const last = node('end', 'image', { url: 'https://x/end.png' })
    const edges: GenerationCanvasEdge[] = [
      { id: 'portrait', source: portrait.id, target: tgt.id, mode: kind === 'character' ? 'reference' : 'character_ref' },
      { id: 'last', source: last.id, target: tgt.id, mode: 'last_frame' },
    ]
    const placement = resolveReferencePlacement(tgt, [portrait, last, tgt], edges)
    const images = placement.slots.find((slot) => slot.slotKind === 'image_ref')?.fills
    expect(images?.map((fill) => fill.url)).toEqual(['https://x/lin.png', 'https://x/end.png'])
    expect(images?.[1]?.origin).toMatchObject({ asReference: true })
  })

  it('Muse 按位置读图，不能把单独连的尾帧发成首帧', () => {
    const tgt = target('video', 'muse-video-ext', 'frames', { modelVendor: 'apimart', modelKey: 'muse-video-ext' })
    const last = node('end', 'image', { url: 'https://x/end.png' })
    const edges: GenerationCanvasEdge[] = [{ id: 'last', source: last.id, target: tgt.id, mode: 'last_frame' }]
    const nodes = [last, tgt]
    expect(sent(tgt, nodes, edges)).not.toContain('image_ref:https://x/end.png')
    expect(resolveGenerationReferences(tgt, { nodes, edges }).archetypeMode?.mode.id).not.toBe('frames')
  })

  it('按位置读首尾帧时，重复指定首帧不能占掉明说的尾帧', () => {
    const tgt = target('video', 'kling-3.0', 'i2v')
    const sources = ['first', 'extra', 'last'].map((name) => node(name, 'image', { url: 'https://x/' + name + '.png' }))
    const edges: GenerationCanvasEdge[] = sources.map(({ id: source }, order) => ({
      id: source, source, target: tgt.id, mode: source === 'last' ? 'last_frame' : 'first_frame', order,
    }))
    expect(sent(tgt, [...sources, tgt], edges)).toEqual(['image_ref:https://x/first.png', 'image_ref:https://x/last.png'])
  })

  it('Veo 多图参考刚好满格，新增角色不应挤走已上传的图', () => {
    const self = ['a', 'b', 'c'].map((name) => 'https://x/' + name + '.png')
    const tgt = target('video', 'veo-3.1', 'reference', { modelKey: 'veo3.1-fast', modelVendor: 'apimart', referenceImageUrls: self })
    const card = node('lin', 'image', { url: 'https://x/lin.png' })
    const placement = resolveReferencePlacement(tgt, [card, tgt], [
      { id: 'e', source: card.id, target: tgt.id, mode: 'character_ref' },
    ])
    expect(placement.slots.flatMap((slot) => slot.fills.map((fill) => fill.url))).toEqual(self)
    expect(placement.heldCards).toEqual(['lin'])
  })

  it('老的角色边只补空首帧，明说的首帧优先且不丢原边', () => {
    const a = node('a', 'image', { url: 'https://x/a.png' })
    const b = node('b', 'image', { url: 'https://x/b.png' })
    const tgt = target('video', 'kling-3.0-turbo', 'i2v', { vendor: 'apimart', modelKey: 'kling-3.0-turbo' })
    const edges: GenerationCanvasEdge[] = [{ id: 'linked', source: a.id, target: tgt.id, mode: 'character_ref', order: 0 }]
    expect(sent(tgt, [a, b, tgt], edges)).toHaveLength(1)
    expect(canFitReferenceEdge(b, tgt, [a, b, tgt], edges, 'first_frame')).toBe(true)
    const choice = resolveReferencePlacement(tgt, [a, b, tgt], [...edges, { id: 'manual', source: b.id, target: tgt.id, mode: 'first_frame' }])
    expect(choice.slots.flatMap((slot) => slot.fills.map((fill) => fill.url))).toEqual(['https://x/b.png'])
    expect(choice.heldCards).toEqual([a.id])
  })

  it('同一图连了两种用途，删除显示的那一项按存档用途断边', () => {
    const a = node('a', 'image', { url: 'https://x/a.png' })
    const tgt = target('video', 'seedance-2', 'omni')
    const edges: GenerationCanvasEdge[] = [
      { id: 'plain', source: a.id, target: tgt.id, mode: 'reference', order: 1 },
      { id: 'indexed', source: a.id, target: tgt.id, mode: 'character_ref', order: 0 },
    ]
    expect(decideArrayReferenceRemoval(tgt, [a, tgt], edges, 'referenceImageUrls', 0))
      .toMatchObject({ kind: 'disconnect-edge', edgeId: 'indexed' })
  })

  it.each([
    ['character', {}], ['scene', {}], ['asset', {}], ['image', { anchorKind: 'prop' }], ['image', { referenceSheet: true }],
  ] as const)('旧图和 %s %j 在一起，定妆参考不补尾帧', (kind, meta) => {
    const a = node('a', 'image', { url: 'https://x/a.png' })
    const card = node('card', kind, { url: 'https://x/b.png', meta })
    // 能多图融合的模型可以把两图都作为参考。这里选只有首尾帧的渠道来验证不会借用尾帧。
    const tgt = target('video', 'veo-3.1', 'frame', { vendor: 'runway', modelVendor: 'runway', modelKey: 'veo3.1' })
    const edges: GenerationCanvasEdge[] = [a, card].map((source, order) => ({
      id: 'e' + order, source: source.id, target: tgt.id, mode: 'character_ref', order,
    }))
    expect(sent(tgt, [a, card, tgt], edges)).toEqual(['first_frame:https://x/a.png'])
  })

  it('普通图和通用边上的角色卡一起切到能融合的模型，选两张都能发的方式', () => {
    const a = node('a', 'image', { url: 'https://x/a.png' })
    const card = node('card', 'character', { url: 'https://x/b.png' })
    const tgt = target('video', 'pixverse-v6', 'firstlast', { vendor: 'apimart', modelKey: 'pixverse-v6' })
    const edges: GenerationCanvasEdge[] = [
      { id: 'a', source: a.id, target: tgt.id, mode: 'character_ref', order: 0 },
      { id: 'b', source: card.id, target: tgt.id, mode: 'reference', order: 1 },
    ]
    expect(sent(tgt, [a, card, tgt], edges)).toEqual(['image_ref:https://x/a.png', 'image_ref:https://x/b.png'])
  })

  it('明说了首尾两帧时不能为了多发一张人物图丢掉两端控制', () => {
    const portrait = node('lin', 'character', { url: 'https://x/lin.png' })
    const start = node('start', 'image', { url: 'https://x/start.png' })
    const end = node('end', 'image', { url: 'https://x/end.png' })
    const tgt = target('video', 'seedance-2-apimart', '', { modelVendor: 'apimart', vendor: 'apimart', modelKey: 'doubao-seedance-2.0' })
    const edges: GenerationCanvasEdge[] = [
      { id: 'portrait', source: portrait.id, target: tgt.id, mode: 'reference', order: 0 },
      { id: 'first', source: start.id, target: tgt.id, mode: 'first_frame', order: 1 },
      { id: 'last', source: end.id, target: tgt.id, mode: 'last_frame', order: 2 },
    ]
    const nodes = [portrait, start, end, tgt]
    expect(sent(tgt, nodes, edges)).toEqual(['first_frame:https://x/start.png', 'last_frame:https://x/end.png'])
    expect(resolveReferencePlacement(tgt, nodes, edges).heldCards).toEqual(['lin'])
  })

  it('明说了尾帧的角色卡照发尾帧', () => {
    const card = node('card', 'character', { url: 'https://x/linwei.png' })
    const prev = node('prev', 'image', { url: 'https://x/prev.png' })
    const tgt = target('video', 'seedance-2.5-apimart', 'firstlast')
    useGenerationCanvasStore.setState({ nodes: [card, prev, tgt], edges: [] })
    useGenerationCanvasStore.getState().connectNodes('prev', 'tgt')
    useGenerationCanvasStore.getState().connectNodes('card', 'tgt', 'last_frame')
    expect(sent(tgt, [card, prev, tgt], useGenerationCanvasStore.getState().edges))
      .toEqual(['first_frame:https://x/prev.png', 'last_frame:https://x/linwei.png'])
  })
})
