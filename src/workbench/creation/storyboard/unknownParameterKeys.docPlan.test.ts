// 同一份设置分别从新建、追加、修改进入文稿。每扇门都核对回执和落盘后的参数。
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useWorkbenchStore } from '../../workbenchStore'
import { summarizeDraftedShotsForModel } from '../../../../electron/shared/agentLane/draftCanvasLanding'
import { createModuleRegistry } from '../../../../electron/capabilityCore/moduleRegistry'
import { agentStoryboardLane } from '../../../../tests/parity/agentStoryboardLane.testkit'
import type { updateShotsSchema } from '../../../../electron/shared/agentCapabilities/verbs/writeVerbs'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { buildAgentModelEntries } from '../../generationCanvas/agent/availableModels'
import { buildModelEntryIndex, buildPlannedNodeMeta } from '../../generationCanvas/agent/plannedNodeMeta'
import { withFixedCatalog } from '../../../../electron/capabilityCore/generationFixedCatalog.testkit'

vi.mock('../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (action: (value: unknown) => unknown) => action({
    binding: { projectId: 'project-1' }, signal: new AbortController().signal, assertCurrent: () => undefined,
  }),
}))

const CAPABILITIES = { submitIdempotency: true, query: true, reconcile: true, cancel: true }
const IMAGE_SCHEMA = { size: { type: 'string', enum: ['1024x1024', '1536x1024'] }, steps: { type: 'number' } } as const
const registry = createModuleRegistry([{
  moduleId: 'generation.single-shot', version: '1.0.0', inputKinds: ['text', 'image'], outputKinds: ['image', 'video'],
  modes: ['text_to_image', 'text_to_video'], parameterSchema: {}, assetInputSchema: { references: { kind: 'image', max: 4 } },
  providers: [{ providerId: 'acme', models: [
    { modelId: 'doc-img', modes: ['text_to_image'], parameterSchema: IMAGE_SCHEMA, capabilities: CAPABILITIES },
    { modelId: 'doc-video', modes: ['text_to_video'], parameterSchema: { duration: { type: 'number', enum: [5, 10] } }, capabilities: CAPABILITIES },
  ] }, { providerId: 'apimart', models: [{ modelId: 'doubao-seedance-2.0', modes: ['text_to_video'], capabilities: CAPABILITIES,
    parameterSchema: { duration: { type: 'number', enum: [4, 5, 6] }, resolution: { type: 'string', enum: ['480p', '720p'] }, size: { type: 'string', enum: ['16:9', '9:16'] } } }] }],
}])

const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc ?? []
const planOf = (id: string): StoryboardPlan => designs().find(design => design.id === id)!.plan as StoryboardPlan
const paramsOfShots = (id: string) => planOf(id).shots.map(shot => (shot as { params?: Record<string, unknown> }).params ?? {})

/** 软件里的助手那条路，目录用上面这张静态表。 */
const lane = () => agentStoryboardLane({ projectId: 'project-1', documentId: 'doc', models: MODELS, dependencies: shared => withFixedCatalog({ registry, ...shared }) })

beforeEach(() => {
  const store = useWorkbenchStore.getState()
  store.hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  store.hydrateStoryboardDesigns({})
})

const MODELS = [{ vendor: 'apimart', modelId: 'doubao-seedance-2.0' }, { vendor: 'acme', modelId: 'doc-img' }, { vendor: 'acme', modelId: 'doc-video' }]
const model = 'doc-img@acme'
const shot = (title: string) => ({ title, prompt: `${title}：海边日出` })

describe('文稿方案 · 模型写的未知键', () => {
  it('建方案（create）保留镜头，回执列出没用上的键', async () => {
    const reply = await lane()('r1')({ media: 'image', model, shots: [shot('开场')], options: [{ name: 'motion_strength', value: '0.5' }] })
    expect(reply).toMatchObject({ ok: true, result: { clearedParameters: ['motion_strength'] } })
    expect(paramsOfShots(designs()[0].id)).toEqual([{}])
  })

  it('补镜头（extend）清掉未知键，保留之前的镜头', async () => {
    const request = lane()
    expect((await request('r1')({ media: 'image', model, shots: [shot('开场')] })).ok).toBe(true)
    const designId = designs()[0].id
    const before = planOf(designId).shots[0]
    const reply = await request('r2')({ operationId: designId, media: 'image', model, shots: [shot('第二镜')], options: [{ name: 'motion_strength', value: '0.5' }] })
    expect(reply).toMatchObject({ ok: true, result: { clearedParameters: ['motion_strength'] } })
    expect(planOf(designId).shots[0]).toEqual(before)
    expect(paramsOfShots(designId)).toEqual([{}, {}])
  })

  it('文稿回执按表上新分配的镜号回答，补镜不重报最初的镜头', async () => {
    const request = lane()
    await request('r1')({ media: 'image', model, shots: [shot('开场'), shot('第二镜')] })
    const operationId = designs()[0].id
    const reply = await request('r2')({ operationId, media: 'image', model, shots: [shot('第三镜')], options: [{ name: 'steps', value: '17' }] })
    expect(reply.ok).toBe(true)
    const text = summarizeDraftedShotsForModel(reply.result)
    expect(text).toContain('shotId=shot-3')
    expect(text).toContain('steps: 17')
    expect(text).not.toMatch(/shotId=shot-[12]/)
  })

  it('改第三镜文案和时长时保留文稿画幅，明确改画幅才替换原值', async () => {
    const send = lane()
    const shots = Array.from({ length: 6 }, (_, index) => ({ prompt: '远景 ' + index, durationSec: 4 }))
    expect(await send('open')({ media: 'video', model: 'doubao-seedance-2.0@apimart', aspectRatio: '16:9', shots })).toMatchObject({ ok: true })
    const operationId = designs()[0].id
    const row = () => planOf(operationId).shots[2]
    expect(row()).toMatchObject({ params: { aspect_ratio: '16:9' } })
    const edit = await send('edit')({ operationId, items: [{ shotId: 'shot-3', prompt: '近景', durationSec: 5 }] })
    expect(edit).toMatchObject({ ok: true })
    expect(row()).toMatchObject({ durationSec: 5, prompt: '近景', params: { aspect_ratio: '16:9' } })
    expect(edit.result?.clearedParameters ?? []).not.toContain('aspect_ratio')
    expect(await send('turn')({ operationId, items: [{ shotId: 'shot-3', aspectRatio: '9:16' }] })).toMatchObject({ ok: true })
    expect(paramsOfShots(operationId)).toEqual(shots.map((_, i) => ({ aspect_ratio: i === 2 ? '9:16' : '16:9' })))
  })

  it('回执照实说左边开没开着这一份：开着就是开着，他在写别的就不许说开着', async () => {
    const request = lane()
    const openedOf = (reply: { result?: Record<string, unknown> }) => (reply.result?.storyboardSaved ?? reply.result?.storyboardExtended ?? reply.result) as { opened?: boolean }
    expect(openedOf(await request('r1')({ media: 'image', model, shots: [shot('开场')] })).opened).toBe(false)
    const operationId = designs()[0].id
    useWorkbenchStore.getState().openStoryboardDesign(operationId, 'doc')
    useWorkbenchStore.getState().setWorkspaceMode('storyboard')
    expect(openedOf(await request('r2')({ operationId, media: 'image', model, shots: [shot('第二镜')] })).opened).toBe(true)
    expect(openedOf(await request('r3')({ operationId, items: [{ shotId: 'shot-2', prompt: '夜景' }] })).opened).toBe(true)
  })

  it('文稿回执仅报第三镜实际保存的五秒，不拿最初的十秒当结果', async () => {
    const request = lane()
    const shots = Array.from({ length: 6 }, (_, i) => ({
      prompt: '远景 ' + i, durationSec: 10,
    }))
    expect(await request('r1')({ media: 'video', model: 'doc-video@acme', shots })).toMatchObject({ ok: true })
    const operationId = designs()[0].id
    const reply = await request('r2')({ operationId, items: [{ shotId: 'shot-3', prompt: '近景', durationSec: 6 }] })
    expect(reply).toMatchObject({ ok: true })
    expect(planOf(operationId).shots[2]).toMatchObject({ prompt: '近景', durationSec: 5 })
    const text = summarizeDraftedShotsForModel(reply.result)
    expect(text).toContain('shotId=shot-3')
    expect(text).toMatch(/duration(?:Sec)?: 5/)
    expect(text).toContain('Changed to fit: shot-3 durationSec 6 -> 5')
    expect(text).not.toMatch(/shotId=shot-[12456]|duration: 10|远景/)
    expect(JSON.stringify(reply.result)).not.toContain('savedRows')
  })

  it('改一镜（patch）写这个模型声明过的键：照常存进那一镜', async () => {
    const request = lane()
    await request('r1')({ media: 'image', model, shots: [shot('开场')] })
    const designId = designs()[0].id
    const reply = await request('r2')({ operationId: designId, items: [{ shotId: 'shot-1', options: [{ name: 'steps', value: '20' }] }] })
    expect(reply.ok).toBe(true)
    expect(paramsOfShots(designId)).toEqual([{ steps: 20 }])
  })

  // 为什么「patch 门不拒」会变成用户付了默认值的钱：方案那一镜的 `params` 落到画布节点时，唯一的筛子是
  // `buildPlannedNodeMeta`——只认这个模式控件同名的键，其余静默丢掉，而且不报告。这条钉住这个后果本身
  // （真实档案；Z-Image 没有 motion_strength 这个控件）。
  it('落画布时只认控件同名的键：方案那一镜里的未知键被静默丢掉，节点上是档案默认', () => {
    const entries = buildModelEntryIndex(buildAgentModelEntries([{ value: 'z-image-turbo', label: 'z-image-turbo', vendor: 'apimart', kind: 'image' }]))
    const meta = buildPlannedNodeMeta({ modelKey: 'z-image-turbo', modelVendor: 'apimart', params: { motion_strength: 0.5 } }, entries)!
    expect(meta).toBeDefined()
    expect(meta).not.toHaveProperty('motion_strength')
    expect(meta).toHaveProperty('size')
  })

  it('文稿改稿以眼前的镜头为准，比例和已不再支持的设置在保存前一次说清', async () => {
    const request = lane()
    expect((await request('r1')({ media: 'image', model, shots: [shot('开场')], options: [{ name: 'steps', value: '10' }] })).ok).toBe(true)
    const operationId = designs()[0].id
    const reply = await request('r2')({ operationId, items: [{ shotId: 'shot-1', aspectRatio: '21:9', options: [{ name: 'motion_strength', value: '0.5' }] }] })
    expect(reply.ok).toBe(true)
    expect(paramsOfShots(operationId)).toEqual([{ steps: 10, size: '1536x1024' }])
    expect(reply.result).toMatchObject({
      adjustments: [expect.objectContaining({ shotId: 'shot-1', field: 'aspectRatio', requested: '21:9', applied: '1536x1024' })],
      clearedParameters: ['motion_strength'],
    })
  })

  it('图片不收首帧，镜头不收参考卡的格子，改稿不覆盖原镜', async () => {
    const request = lane()
    await request('r1')({ media: 'image', model, shots: [shot('开场')] })
    const operationId = designs()[0].id
    const before = planOf(operationId).shots[0]
    const reply = await request('r2')({ operationId, items: [{ shotId: 'shot-1', firstFramePrompt: '风吹过', card: { carrier: 'visual' } }] })
    expect(reply).toMatchObject({ ok: true, result: { clearedParameters: expect.arrayContaining(['keyframe', 'carrier']) } })
    expect(planOf(operationId).shots[0]).toEqual(before)
  })

  it('改一镜（patch）只写未知键，回执列出且不覆盖设置', async () => {
    const request = lane()
    await request('r1')({ media: 'image', model, shots: [shot('开场')], options: [{ name: 'steps', value: '10' }] })
    const designId = designs()[0].id
    const before = JSON.stringify(planOf(designId))
    const reply = await request('r2')({ operationId: designId, items: [{ shotId: 'shot-1', options: [{ name: 'motion_strength', value: '0.5' }] }] })
    expect(reply).toMatchObject({ ok: true, result: { clearedParameters: ['motion_strength'] } })
    expect(JSON.stringify(planOf(designId))).toBe(before)
  })
})

// 2026-12-26 真事：创作者说用 Seedance 2.0 Mini，助手填了，工具收下，方案里没有放它的地方，回执照样说存好了。
// 这里不只问档位：助手能填的每一格，填了就要么在那一行上变了，要么当场说没改。没有第三种。
describe('助手填的每一格：要么存住，要么当场说没改', () => {
  const SEEDANCE = 'doubao-seedance-2.0@apimart'
  const FAST = { media: 'video', model: SEEDANCE, aspectRatio: '9:16', options: [{ name: 'resolution', value: '480p' }] }
  const rows = () => planOf(designs()[0].id).shots
  /** 起一份方案：一个 Fast 480p 竖屏的镜头，一张参考卡。 */
  async function drafted(extra: Record<string, unknown> = {}) {
    const send = lane()
    const reply = await send('open')({ ...FAST, shots: [{ prompt: '远景，雨夜街口', durationSec: 5 }], ...extra })
    expect(reply).toMatchObject({ ok: true })
    const operationId = designs()[0].id
    const plan = planOf(operationId)
    useWorkbenchStore.getState().setStoryboardPlan({ ...plan, anchors: [{ id: 'anchor-1', kind: 'character', carrier: 'visual', name: '阿泽', description: '黑色短发' }] }, 'doc', operationId)
    return { send: send('edit'), operationId }
  }

  it.each([
    ['写在档位那一格', { model: SEEDANCE, variantId: 'mini' }],
    ['写进模型名里', { model: 'doubao-seedance-2.0-mini@apimart' }],
  ])('起草六段 Mini、480p、竖屏（%s）：六行都存着 Mini，回执写的是存下的', async (_name, named) => {
    const shots = Array.from({ length: 6 }, (_, index) => ({ prompt: `第 ${index + 1} 段`, durationSec: 5 }))
    const reply = await lane()('open')({ ...FAST, ...named, shots })
    expect(reply).toMatchObject({ ok: true })
    expect(rows()).toHaveLength(6)
    for (const row of rows()) expect(row).toMatchObject({ modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', variantId: 'mini', params: { resolution: '480p', aspect_ratio: '9:16' } })
    expect(summarizeDraftedShotsForModel(reply.result)?.match(/variant=mini/g)).toHaveLength(6)
  })

  it('没点档位：不替他写死，回执说是模型的默认档', async () => {
    const send = lane()
    const reply = await send('open')({ ...FAST, shots: [{ prompt: '远景', durationSec: 5 }] })
    expect(rows()[0]).not.toHaveProperty('variantId', expect.anything())
    expect(summarizeDraftedShotsForModel(reply.result)).toContain('variant=fast (model default)')
  })

  it('改成 Mini 存得住；改别的不丢它；换了模型才收回', async () => {
    const { send, operationId } = await drafted()
    const reply = await send({ operationId, items: [{ shotId: 'shot-1', variantId: 'mini' }] })
    expect(reply).toMatchObject({ ok: true })
    expect(rows()[0]).toMatchObject({ variantId: 'mini', params: { resolution: '480p', aspect_ratio: '9:16' }, durationSec: 5 })
    expect(summarizeDraftedShotsForModel(reply.result)).toMatch(/variant=mini(?! \(model default\))/)
    expect(await send({ operationId, items: [{ shotId: 'shot-1', prompt: '近景', durationSec: 4 }] })).toMatchObject({ ok: true })
    expect(rows()[0]).toMatchObject({ variantId: 'mini', prompt: '近景', durationSec: 4 })
    expect(await send({ operationId, items: [{ shotId: 'shot-1', model: 'doc-video@acme' }] })).toMatchObject({ ok: true })
    expect(rows()[0].modelKey).toBe('doc-video')
    expect(rows()[0].variantId).toBeUndefined()
  })

  it.each([
    ['起草', async () => lane()('open')({ ...FAST, variantId: 'nano', shots: [{ prompt: '远景' }] })],
    ['改稿', async () => { const { send, operationId } = await drafted(); return send({ operationId, items: [{ shotId: 'shot-1', variantId: 'nano' }] }) }],
  ])('这个模型没有的档位：%s当场说，不写进方案', async (_name, write) => {
    const reply = await write()
    expect(reply.ok).toBe(false)
    expect(JSON.stringify(reply)).toMatch(/nano/)
    expect(JSON.stringify(designs())).not.toContain('nano')
  })

  it('镜头没有标题：只改标题当场拒绝；和别的一起改时说清标题没存；起草时也说', async () => {
    const { send, operationId } = await drafted()
    const before = planOf(operationId)
    const only = await send({ operationId, items: [{ shotId: 'shot-1', title: '雨夜' }] })
    expect(only.ok).toBe(false)
    expect(JSON.stringify(only)).toContain('has no title')
    expect(planOf(operationId)).toEqual(before)
    const both = await send({ operationId, items: [{ shotId: 'shot-1', title: '雨夜', prompt: '近景' }] })
    expect(both).toMatchObject({ ok: true, result: { adjustments: [expect.objectContaining({ field: 'title', requested: '雨夜', applied: null })] } })
    expect(rows()[0].prompt).toBe('近景')
    expect(await send({ operationId, items: [{ shotId: 'anchor-1', title: '阿泽（少年）' }] })).toMatchObject({ ok: true })
    expect(planOf(operationId).anchors[0].name).toBe('阿泽（少年）')
    const titled = await lane()('again')({ ...FAST, operationId: 'new', shots: [{ title: '开场', prompt: '远景' }] })
    expect(JSON.stringify(titled.result)).toContain('titles were not saved')
  })

  /** 每一格填一个和现在不一样的值。表的键就是工具入参的键：入参多一格，这里不填就过不了类型。 */
  type ItemField = Exclude<keyof (typeof updateShotsSchema)['_input']['items'][number], 'shotId'>
  // shot / card = 填在镜头 / 参考卡上，那一行里跟着变的是哪几格；空 = 存不住，回话里必须说。cardValue = 参考卡上要换个值才算改。
  const EDITS: Record<ItemField, { value: unknown; cardValue?: unknown; shot: string[]; card: string[] }> = {
    title: { value: '改过的名字', shot: [], card: ['name'] },
    prompt: { value: '改过的画面', shot: ['prompt'], card: ['description'] },
    durationSec: { value: 6, shot: ['durationSec'], card: [] },
    references: { value: ['asset-that-is-gone'], shot: [], card: [] },
    anchorIds: { value: ['anchor-1'], shot: ['anchorIds'], card: [] },
    firstFramePrompt: { value: '一盏路灯', shot: ['keyframe'], card: [] },
    firstFrameModel: { value: 'doc-img@acme', shot: ['keyframe'], card: [] },
    sceneId: { value: 'scene-9', shot: ['sceneId'], card: [] },
    media: { value: 'image', cardValue: 'video', shot: [], card: [] },
    model: { value: 'doc-video@acme', shot: ['modelKey', 'modelVendor', 'params'], card: [] },
    variantId: { value: 'mini', shot: ['variantId'], card: [] },
    modeId: { value: 'omni', shot: [], card: ['modeId'] },
    aspectRatio: { value: '16:9', shot: ['params'], card: ['params'] },
    options: { value: [{ name: 'resolution', value: '720p' }], shot: ['params'], card: ['params'] },
    card: { value: { staticFeatures: '左眉有一颗痣' }, shot: [], card: ['staticFeatures'] },
    reset: { value: ['resolution'], shot: ['params'], card: ['params'] },
  }
  const cells = (Object.entries(EDITS) as [ItemField, (typeof EDITS)[ItemField]][])
    .flatMap(([field, edit]) => ([['shot-1', edit.shot], ['anchor-1', edit.card]] as const).map(([shotId, stored]) => ({ field, shotId, stored, value: shotId === 'anchor-1' ? edit.cardValue ?? edit.value : edit.value })))

  it.each(cells)('$shotId 的 $field：存进 $stored，存不住就在回话里说', async ({ field, shotId, stored, value }) => {
    const { send, operationId } = await drafted()
    const rowsById = () => new Map<string, Record<string, unknown>>([
      ...planOf(operationId).shots.map(row => [row.shotId!, { ...row }] as const),
      ...planOf(operationId).anchors.map(row => [row.id, { ...row }] as const),
    ])
    const before = rowsById()
    const reply = await send({ operationId, items: [{ shotId, [field]: value }] })
    const changedIn = (id: string) => [...new Set([...Object.keys(before.get(id)!), ...Object.keys(rowsById().get(id)!)])]
      .filter(key => JSON.stringify(before.get(id)![key]) !== JSON.stringify(rowsById().get(id)![key])).sort()
    const result = (reply.result ?? {}) as { adjustments?: unknown[]; clearedParameters?: unknown[] }
    const told = !reply.ok || Boolean(result.adjustments?.length || result.clearedParameters?.length)
    const seen = JSON.stringify([reply, rowsById().get(shotId)])
    expect(changedIn(shotId), seen).toEqual(stored)
    expect(stored.length > 0 || told, seen).toBe(true)
    expect(changedIn(shotId === 'shot-1' ? 'anchor-1' : 'shot-1'), seen).toEqual([])
  })
})
