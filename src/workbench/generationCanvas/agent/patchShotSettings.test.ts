// 目标（创作者视角）：外部助手替他改一镜的方式、参数、档位，要么真改了，要么当场说能选哪几个——不会「说改了、画布上没变」。
// 走真入口：先过助手工具的入参校验（和 `canvasWriteTarget` 用的是同一份），再走 `applyCanvasToolCall` 落进方案。档案用真的，不手写参数表。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasWriteSemanticInputSchema } from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { settleCapabilityApply } from '../../../../electron/shared/capabilityApplyReply'
import type { ModelOption } from '../../../config/models'
import { useWorkbenchStore } from '../../workbenchStore'
import { publishRecommendationRows, recommendationRowsForOptions } from '../../../../tests/parity/generationRecommendations.testkit'
import { resetCatalogStoreForTests } from '../../../config/modelCatalogCache'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { applyCanvasToolCall } from './applyCanvasToolCall'
import type { PlanShot, StoryboardPlan } from './storyboardPlan'

const catalog = vi.hoisted(() => ({ readable: true, videoDefault: {} as Record<string, string> }))
const option = (value: string, vendor: string, kind: 'image' | 'video', archetypeId: string) =>
  ({ value, modelKey: value, label: value, vendor, kind, meta: { archetypeId } }) as ModelOption
const OPTIONS = [
  option('bytedance/seedance-2', 'kie', 'video', 'seedance-2'),
  option('happyhorse', 'kie', 'video', 'happyhorse'),
  option('z-image-turbo', 'apimart', 'image', 'z-image-turbo'),
]
vi.mock('./availableModels', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./availableModels')>()
  return {
    ...actual,
    listAvailableModelsForAgent: vi.fn(async () => {
      if (!catalog.readable) throw new Error('model catalog unreadable')
      return actual.buildAgentModelEntries(OPTIONS)
    }),
    resolveStoryboardImageDefault: vi.fn(async () => ({})),
    resolveStoryboardVideoDefault: vi.fn(async () => catalog.videoDefault),
  }
})

const seedance = { modelKey: 'bytedance/seedance-2', modelVendor: 'kie' }
const zImage = { modelKey: 'z-image-turbo', modelVendor: 'apimart' }
const SHOTS: PlanShot[] = [
  { index: 1, shotId: 'a', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: '街口', ...zImage },
  { index: 2, shotId: 'b', shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '跟拍', ...seedance, modeId: 't2v', variantId: 'fast', params: { aspect_ratio: '16:9', resolution: '480p' } },
  { index: 3, shotId: 'c', shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '远景' },
]

const design = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-1']![0]!
const shot = (index: number) => design().plan.shots[index - 1]!
function seed(shots: PlanShot[]) {
  const plan: StoryboardPlan = { title: '雨夜', anchors: [], shots }
  useWorkbenchStore.getState().hydrateWorkbenchDocuments([{ id: 'doc-1', version: 1, title: '', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }], 'doc-1')
  useWorkbenchStore.getState().hydrateStoryboardDesigns({ 'doc-1': [{ id: 'd', documentId: 'doc-1', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
}
/** 改第 N 镜：入参不合规 → 抛校验错误，合规 → 走真执行体。 */
async function patch(index: number, fields: Record<string, unknown>) {
  const input = canvasWriteSemanticInputSchema.parse({ operation: 'patch_shots', select: { kind: 'indexes', indexes: [index] }, patch: fields })
  return applyCanvasToolCall('nomi_canvas_plan', input, undefined, undefined, 'doc-1') as Promise<{ changedFields: string[] }>
}

beforeEach(() => {
  catalog.readable = true
  catalog.videoDefault = {}
  seed(SHOTS)
})

describe('说改就真改：方式、参数、档位', () => {
  it('改方式：这一镜换了方式，别的镜一个字没动', async () => {
    const before = structuredClone(design().plan.shots)
    const receipt = await patch(2, { modeId: 'firstlast' })
    expect(shot(2)).toEqual({ ...before[1], modeId: 'firstlast' })
    expect([shot(1), shot(3)]).toEqual([before[0], before[2]])
    expect(receipt.changedFields).toEqual(['modeId'])
  })

  it('改参数：点名的那一项换掉，没点名的留着；写 null 是回到默认', async () => {
    await patch(2, { params: { generate_audio: false } })
    expect(shot(2).params).toEqual({ aspect_ratio: '16:9', resolution: '480p', generate_audio: false })
    await patch(2, { params: { resolution: null } })
    expect(shot(2).params).toEqual({ aspect_ratio: '16:9', generate_audio: false })
  })

  it('改档位：同一个模型换一档', async () => {
    await patch(2, { ...seedance, variantId: 'mini' })
    expect(shot(2)).toMatchObject({ ...seedance, variantId: 'mini' })
  })

  it('时长写在参数里：落进这一镜的秒数，不是说了没用', async () => {
    await patch(2, { params: { duration: 8 } })
    expect(shot(2).durationSec).toBe(8)
    expect(shot(2).params).not.toHaveProperty('duration')
  })

  it('比例写在参数里（这个模型叫 size）：收进画幅那一格，不多出第二个比例', async () => {
    await patch(1, { params: { size: '16:9' } })
    expect(shot(1).params).toEqual({ aspect_ratio: '16:9' })
  })

  it.each(['aspect_ratio', 'aspectRatio', 'size'])('画幅写 null（%s）：这一镜自己定的画幅真收回，回去跟整片', async (key) => {
    seed([{ ...SHOTS[0]!, params: { aspect_ratio: '9:16', resolution: '2K' } }, ...SHOTS.slice(1)])
    await patch(1, { params: { [key]: null } })
    expect(shot(1).params).toEqual({ resolution: '2K' })
  })

  it('只换模型：清晰度、画幅留着，不悄悄变成新模型的默认值；方式和档位是上一个模型的，不跟过去', async () => {
    await patch(2, { modelKey: 'happyhorse', modelVendor: 'kie' })
    expect(shot(2)).toMatchObject({ modelKey: 'happyhorse', params: { aspect_ratio: '16:9', resolution: '480p' } })
    expect([shot(2).modeId, shot(2).variantId]).toEqual([undefined, undefined])
  })

  it('连种类一起换：上一个模型的方式、档位、参数不跟过去，同一次写的留下', async () => {
    await patch(2, { shotKind: 'image', ...zImage, params: { size: '9:16' } })
    expect(shot(2)).toMatchObject({ shotKind: 'image', ...zImage, params: { aspect_ratio: '9:16' } })
    expect([shot(2).modeId, shot(2).variantId]).toEqual([undefined, undefined])
  })

  it('同一个模型再点一遍：方式、档位、参数都还在', async () => {
    const before = structuredClone(shot(2))
    await patch(2, { ...seedance, prompt: '摇到门口' })
    expect(shot(2)).toEqual({ ...before, prompt: '摇到门口' })
  })
})

describe('说错了当场说能选哪几个，方案一个字不动', () => {
  /** `says`：软件里的助手读的那句；`path` / `pick`：过桥给外部助手的那份，哪一格、能选哪几个（桥那头怎么写成字，见 rendererBridge.test）。 */
  async function refused(index: number, fields: Record<string, unknown>, says: RegExp, path: string, pick: string[]) {
    const [before, revision] = [design(), useWorkbenchStore.getState().persistRevision]
    await expect(patch(index, fields)).rejects.toMatchObject({ code: 'capability_input_invalid', fields: expect.stringMatching(says) })
    expect(await settleCapabilityApply(() => patch(index, fields))).toMatchObject({ ok: false, rejected: [{ path, allowed: expect.arrayContaining(pick) }] })
    expect(design()).toBe(before)
    expect(useWorkbenchStore.getState().persistRevision).toBe(revision)
  }

  it('这个模型没有的方式', () => refused(2, { modeId: 't2i' }, /^shots\.1\.modeId: .*Use one of: t2v, first, firstlast, omni\.$/, 'shots.1.modeId', ['t2v', 'first', 'firstlast', 'omni']))
  it('这个模型没有的参数', () => refused(2, { params: { cfg_scale: 7 } }, /^shots\.1\.params\.cfg_scale: .*Fields allowed here: .*resolution.*generate_audio/, 'shots.1.params.cfg_scale', ['resolution', 'generate_audio']))
  it('这个参数没有的取值', () => refused(2, { params: { resolution: '8k' } }, /^shots\.1\.params\.resolution: .*Use one of: 480p, 720p/, 'shots.1.params.resolution', ['480p', '720p']))
  it('这个模型没有的画幅', () => refused(1, { aspectRatio: '7:3' }, /^shots\.0\.aspectRatio: .*Use one of: .*16:9/, 'shots.0.aspectRatio', ['16:9']))
  it('没点过模型的镜按默认模型查', async () => {
    catalog.videoDefault = { ...seedance, modeId: 't2v' }
    await refused(3, { modeId: 't2i' }, /^shots\.2\.modeId: .*Use one of: t2v/, 'shots.2.modeId', ['t2v'])
    await patch(3, { modeId: 'firstlast' })
    expect(shot(3).modeId).toBe('firstlast')
  })
})

describe('没点过型号的镜：照这一镜这会儿真会用的那个模型核', () => {
  const ref = { image_ref: [{ url: 'https://example.com/a.png', name: 'a' }] }
  /** 走真的推荐：纯文字和带参考图推荐的不是同一个模型。 */
  const recommend = (saved?: { vendorKey: string; modelKey: string }) => publishRecommendationRows(
    recommendationRowsForOptions(OPTIONS).map((row) => row.modelKey === 'happyhorse' ? { ...row, publishedModes: ['text_to_video' as const] } : row.modelKey === 'bytedance/seedance-2' ? { ...row, publishedModes: ['image_to_video' as const] } : row),
    saved ? { schemaVersion: 2, byKind: { video: saved } } : undefined)
  afterEach(() => { resetCatalogStoreForTests(); useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] }) })

  it('带参考图的镜按图生视频的推荐核，不按纯文字那个', async () => {
    recommend()
    seed([{ ...SHOTS[2]!, index: 1, referenceBindings: ref }, { ...SHOTS[2]!, index: 2, shotId: 'd' }])
    await patch(1, { modeId: 'omni' })
    expect(shot(1).modeId).toBe('omni')
    await expect(patch(2, { modeId: 'omni' })).rejects.toMatchObject({ code: 'capability_input_invalid' })
  })

  it('出过片的镜按上次用的那个模型核，不按现在的推荐', async () => {
    recommend()
    seed([{ ...SHOTS[2]!, index: 1 }])
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [{ id: 'n', title: '远景', kind: 'video', position: { x: 0, y: 0 }, status: 'success',
      result: { id: 'r', type: 'video', url: 'https://example.com/r.mp4', createdAt: 1, model: seedance.modelKey, provenance: { provider: 'kie', modelKey: seedance.modelKey, timestamp: 1 } },
      meta: { storyboardDesignId: 'd', shotId: 'c' } }], edges: [], groups: [] })
    await patch(1, { modeId: 'omni' })
    expect(shot(1).modeId).toBe('omni')
  })
})

describe('不多拦', () => {
  it('老稿早就写着不对的方式和参数：只改提示词照样收', async () => {
    seed([{ ...SHOTS[1]!, index: 1, modeId: 'gone', params: { old_knob: 1 } }])
    await patch(1, { prompt: '改一句' })
    expect(shot(1)).toMatchObject({ prompt: '改一句', modeId: 'gone', params: { old_knob: 1 } })
  })

  it('模型清单读不出来：不查，照收', async () => {
    catalog.readable = false
    await patch(2, { modeId: 'firstlast', aspectRatio: '9:16' })
    expect(shot(2)).toMatchObject({ modeId: 'firstlast', params: { aspect_ratio: '9:16', resolution: '480p' } })
  })
})
