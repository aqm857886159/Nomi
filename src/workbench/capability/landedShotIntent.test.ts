// 起草意图落到节点之后怎么跟着 Agent 改稿走（D2 第③步）：节点是唯一 owner，Agent 改稿只写它真改了的那几样，
// 用户在节点上改过、Agent 没碰的不动；起草钉住的参考落到节点上。走真 `materializeShots`（首次落地经 create_canvas_nodes
// 写边界，改稿经 landedShotIntent），模型清单用真档案。
//
// 反例（这一类会从哪回来）：有人把「整份重绑」加回来（档案默认 ⊕ 候选盖节点，2026-10-22 落地默认值核查）→ 第 1、2 条红；
// 落地线不带参考 / 渲染层不摆参考（2026-10-22 落地默认值核查）→ 第 5、6 条红。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { persistNowSpy } = vi.hoisted(() => ({ persistNowSpy: vi.fn(async () => null) }))
vi.mock('../project/workbenchProjectSession', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../project/workbenchProjectSession')>()),
  persistActiveWorkbenchProjectNow: persistNowSpy,
}))

vi.mock('../generationCanvas/agent/availableModels', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../generationCanvas/agent/availableModels')>()
  return {
    ...actual,
    listAvailableModelsForAgent: vi.fn(async () => actual.buildAgentModelEntries([
      { value: 'bytedance/seedance-2', modelKey: 'bytedance/seedance-2', label: 'Seedance 2', vendor: 'kie', kind: 'video', meta: { archetypeId: 'seedance-2' } },
      { value: 'kling-v3', label: 'Kling 3.0', vendor: 'apimart', kind: 'video', meta: { archetypeId: 'kling-3.0' } },
      { value: 'magi-2', label: 'MAGI-2', vendor: 'apimart', kind: 'video', meta: { archetypeId: 'magi-2' } },
      { value: 'doubao-seedance-2.0', label: 'Seedance 2.0', vendor: 'apimart', kind: 'video', meta: { archetypeId: 'seedance-2-apimart' } },
      { value: 'agnes-video-2.5', label: 'Agnes Video 2.5', vendor: 'agnes', kind: 'video', meta: { archetypeId: 'agnes-video-2.5' } },
    ])),
  }
})

import { materializeShots, type MaterializeShotInput } from './multiShotCanvasLanding'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { resetClientIdRegistry } from '../generationCanvas/agent/applyCanvasToolCall'
import { archetypeForNode } from '../generationCanvas/agent/referenceEdgeCapability'
import { parameterControlChangePatch } from '../generationCanvas/nodes/controls/parameterControlModel'
import { readReferenceList } from '../generationCanvas/nodes/controls/referenceList'
import { ASPECT_EXPLICIT_META_KEY } from '../generationCanvas/nodes/aspectExplicit'
import { nodeAspectRatioValue } from '../generationCanvas/nodes/aspectRatio'
import { CANDIDATE_META_KEYS } from '../generationCanvas/agent/candidateNodeMeta'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { LandedShotCandidate } from '../generationCanvas/agent/candidateNodeMeta'

const OPERATION_ID = 'canvas-landing:run-intent'
const REF_A = 'nomi-local://asset/project-a/assets/ref-a.png'
const REF_B = 'nomi-local://asset/project-a/assets/ref-b.png'

function shot(revision: number, candidate: Partial<LandedShotCandidate> = {}, extra: Partial<MaterializeShotInput> = {}): MaterializeShotInput {
  return {
    shotId: 'shot-1', role: 'shot', kind: 'video', title: '镜头 1', prompt: '雨夜街口',
    candidate: { candidateId: 'candidate-1', revision, vendor: 'kie', modelKey: 'bytedance/seedance-2', modeId: 't2v', mode: 'text_to_video', ...candidate },
    ...extra,
  }
}

const land = (shots: MaterializeShotInput[]) => materializeShots({ materializationOperationId: OPERATION_ID, runId: 'run-intent', shots })

function landedNode(): GenerationCanvasNode {
  const node = useGenerationCanvasStore.getState().nodes
    .find((candidate) => (candidate.meta as Record<string, unknown> | undefined)?.materializationOperationId === OPERATION_ID)
  if (!node) throw new Error('landed node missing')
  return node
}

const metaOf = (node: GenerationCanvasNode) => (node.meta ?? {}) as Record<string, unknown>

/** 用户在节点上改一个参数（生成框那条写口同样只改 meta）。 */
function userSets(key: string, value: unknown): void {
  const node = landedNode()
  useGenerationCanvasStore.getState().updateNode(node.id, { meta: { ...metaOf(node), [key]: value } })
}

describe('Agent 改稿只写它真改了的那几样（节点是唯一 owner）', () => {
  let landingProject: ProjectSessionTestHarness
  beforeEach(async () => {
    landingProject = createProjectSessionTestHarness()
    await landingProject.open('project-a')
    resetClientIdRegistry()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  })
  afterEach(() => landingProject.dispose())

  it('1. 用户在节点上改了时长，Agent 只改提示词 → 时长留着，提示词换新', async () => {
    await land([shot(1)])
    userSets('duration', 10)
    await land([shot(2, {}, { prompt: '逆光下的侧脸' })])
    const node = landedNode()
    expect(metaOf(node).duration).toBe(10)
    expect(node.prompt).toBe('逆光下的侧脸')
    expect(metaOf(node)[CANDIDATE_META_KEYS.candidateRevision]).toBe(2)
  })

  it('2. Agent 写过的时长没变、用户改了它，Agent 又改了别的参数 → 用户的时长不被冲回 Agent 的旧值', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    userSets('duration', 12)
    userSets('generate_audio', false)
    await land([shot(2, { parameters: { duration: 5, resolution: '1080p' } })])
    const meta = metaOf(landedNode())
    expect(meta.duration).toBe(12)
    expect(meta.generate_audio).toBe(false)
    expect(meta.resolution).toBe('1080p')
  })

  it('3. Agent 把它写过的参数改了 → 节点跟过去（用户改过也以 Agent 这一次为准）', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    userSets('duration', 12)
    await land([shot(2, { parameters: { duration: 8 } })])
    expect(metaOf(landedNode()).duration).toBe(8)
  })

  it('他在编辑框改过对白，Agent 又改了时长 → 对白留着；Agent 这次真改了对白才跟过去', async () => {
    await land([shot(1, {}, { dialogue: '周子昂：您好，外卖到了。' })])
    expect(metaOf(landedNode()).dialogue).toBe('周子昂：您好，外卖到了。')
    userSets('dialogue', '周子昂：外卖放门口了。')
    await land([shot(2, { parameters: { duration: 8 } }, { dialogue: '周子昂：您好，外卖到了。' })])
    expect(metaOf(landedNode()).dialogue).toBe('周子昂：外卖放门口了。')
    await land([shot(3, { parameters: { duration: 8 } }, { dialogue: '' })])
    expect(metaOf(landedNode()).dialogue).toBe('')
  })

  it('4. Agent 删掉它写过的参数 → 回到档案默认', async () => {
    await land([shot(1, { parameters: { duration: 9 } })])
    expect(metaOf(landedNode()).duration).toBe(9)
    await land([shot(2, { parameters: {} })])
    expect(metaOf(landedNode()).duration).toBe(5)
  })

  it('同一 revision 的重放一个字不动（打开项目补齐不覆盖用户手改）', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    userSets('duration', 12)
    await land([shot(1, { parameters: { duration: 8 } })])
    expect(metaOf(landedNode()).duration).toBe(12)
  })

  it('5. 起草钉住的参考落到节点上：参考图进节点参考列表，方式对齐到收得下它的那一个（不是停在文生）', async () => {
    await land([shot(1, { references: [{ url: REF_A, kind: 'image', role: 'reference' }] })])
    const meta = metaOf(landedNode())
    expect(readReferenceList(meta)).toContain(REF_A)
    expect((meta.archetype as { modeId?: string }).modeId).not.toBe('t2v')
  })

  it('5b. 参考就是画布上某个节点出的图 → 连一条真边，不把地址抄进槽里', async () => {
    const source = useGenerationCanvasStore.getState().addNode({ kind: 'image', title: '角色' })
    useGenerationCanvasStore.getState().addNodeResult(source.id, { id: 'r1', type: 'image', url: REF_A, createdAt: 1 })
    await land([shot(1, { references: [{ url: REF_A, kind: 'image', role: 'reference' }] })])
    const node = landedNode()
    expect(useGenerationCanvasStore.getState().edges.some((edge) => edge.source === source.id && edge.target === node.id)).toBe(true)
    expect(readReferenceList(metaOf(node))).not.toContain(REF_A)
  })

  it('6. Agent 改稿加一张、删一张参考 → 节点上增删同一张；用户自己加的那张不动', async () => {
    await land([shot(1, { modeId: 'omni', references: [{ url: REF_A, kind: 'image', role: 'reference' }] })])
    const userRef = 'nomi-local://asset/project-a/assets/user.png'
    const before = metaOf(landedNode())
    useGenerationCanvasStore.getState().updateNode(landedNode().id, { meta: { ...before, referenceImageUrls: [...readReferenceList(before), userRef] } })
    await land([shot(2, { modeId: 'omni', references: [{ url: REF_B, kind: 'image', role: 'reference' }] })])
    const list = readReferenceList(metaOf(landedNode()))
    expect(list).toContain(REF_B)
    expect(list).toContain(userRef)
    expect(list).not.toContain(REF_A)
  })

  it('7. 这一版之前落的节点（没有指纹）：Agent 写出来的那几样照写，起草从没写过的参数不碰', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    const node = landedNode()
    const { [CANDIDATE_META_KEYS.candidateIntent]: _dropped, ...legacy } = metaOf(node)
    useGenerationCanvasStore.getState().updateNode(node.id, { meta: { ...legacy, generate_audio: false } })
    await land([shot(2, { parameters: { duration: 7 } })])
    const meta = metaOf(landedNode())
    expect(meta.duration).toBe(7)
    expect(meta.generate_audio).toBe(false)
  })

  describe('宿主替新装的人挑的那一镜（modelAuto）', () => {
    const cheap: Partial<LandedShotCandidate> = { vendor: 'apimart', modelKey: 'doubao-seedance-2.0', variantId: 'mini', modelAuto: true, parameters: { duration: 5, resolution: '480p' } }

    it('他在确认卡上换成 720p，Agent 又把 5 秒改成 12 秒：720p 留着', async () => {
      await land([shot(1, cheap)])
      userSets('resolution', '720p')
      await land([shot(2, { ...cheap, parameters: { duration: 12, resolution: '480p' } })])
      expect(metaOf(landedNode())).toMatchObject({ duration: 12, resolution: '720p', modelAuto: true })
    })

    it('他在节点上自己挑过型号：宿主按时长重挑的不盖他的', async () => {
      await land([shot(1, cheap)])
      const mine = metaOf(landedNode())
      useGenerationCanvasStore.getState().updateNode(landedNode().id, { meta: { ...mine, modelKey: 'kling-v3', modelAlias: 'kling-v3', modelAuto: false } })
      await land([shot(2, { ...cheap, modelKey: 'magi-2', variantId: undefined, parameters: { duration: 5, resolution: '480p' } })])
      expect(metaOf(landedNode())).toMatchObject({ modelKey: 'kling-v3', modelAuto: false })
    })

    it('这一次点名了型号：标记去掉', async () => {
      await land([shot(1, cheap)])
      await land([shot(2, { ...cheap, modelKey: 'kling-v3', variantId: undefined, modelAuto: undefined })])
      expect(metaOf(landedNode()).modelKey).toBe('kling-v3')
      expect(metaOf(landedNode())).not.toHaveProperty('modelAuto')
    })

    it('没有标记的草稿（老用户、点过名的）：落下去、改稿都不多出这一样', async () => {
      await land([shot(1)])
      expect(metaOf(landedNode())).not.toHaveProperty('modelAuto')
      await land([shot(2, {}, { prompt: '逆光下的侧脸' })])
      expect(metaOf(landedNode())).not.toHaveProperty('modelAuto')
    })
  })

  it('8. 用户在画布显式选择 auto 或 16:9 后，Agent 换竖屏首帧仍保留显式比例与标记', async () => {
    for (const explicit of ['auto', '16:9'] as const) {
      await land([shot(1, { modeId: 'i2v', parameters: { aspect_ratio: '1:1' }, derivedVideoAspectKey: 'aspect_ratio' })])
      const node = landedNode()
      useGenerationCanvasStore.getState().updateNode(node.id, {
        meta: { ...metaOf(node), aspect_ratio: explicit, [ASPECT_EXPLICIT_META_KEY]: true },
      })
      await land([shot(2, { modeId: 'i2v', parameters: { aspect_ratio: '9:16' }, derivedVideoAspectKey: 'aspect_ratio' })])
      const after = metaOf(landedNode())
      expect(after.aspect_ratio).toBe(explicit)
      expect(after[ASPECT_EXPLICIT_META_KEY]).toBe(true)
      useGenerationCanvasStore.setState({ nodes: [], edges: [] })
    }
  })

  describe('9. Agent 换模型时只清理旧模型的比例', () => {
    const i2v = { mode: 'image_to_video', modeId: 'i2v' }
    const kling = { ...i2v, vendor: 'apimart', modelKey: 'kling-v3' }
    const apimartSeedance = { ...i2v, vendor: 'apimart', modelKey: 'doubao-seedance-2.0' }

    it('APIMart Seedance 2 手选 16:9 → Kling 3.0 图生，清掉 size 和控件同步写入的 aspect_ratio', async () => {
      await land([shot(1, apimartSeedance)])
      const node = landedNode()
      const mode = archetypeForNode(node)!.modes.find((item) => item.id === i2v.modeId)!
      const size = mode.params.find((control) => control.key === 'size')!
      const patch = parameterControlChangePatch(size, '16:9')
      expect(patch).toMatchObject({ size: '16:9', aspect_ratio: '16:9' })
      useGenerationCanvasStore.getState().updateNode(node.id, {
        meta: { ...metaOf(node), ...patch, [ASPECT_EXPLICIT_META_KEY]: true },
      })
      expect(nodeAspectRatioValue(landedNode())).toBe('16:9')

      await land([shot(2, kling)])
      const after = landedNode()
      const meta = metaOf(after)
      expect(meta).toMatchObject({ modelKey: 'kling-v3', archetype: { modeId: 'i2v' } })
      expect(nodeAspectRatioValue(after)).toBeNull()
      expect(meta.aspect_ratio).toBeUndefined()
      expect(meta.size).toBeUndefined()
      expect(meta[ASPECT_EXPLICIT_META_KEY]).toBeUndefined()
    })

    it.each([
      { from: i2v, key: 'aspect_ratio' },
      { from: apimartSeedance, key: 'size' },
    ])('Seedance 2 → Kling 3.0 图生没有比例控件，移除 $key 和显式标记，保留用户参考和声音设置', async ({ from, key }) => {
      await land([shot(1, from)])
      userSets('referenceImageUrls', [REF_A])
      userSets('generate_audio', false)
      userSets(key, '16:9')
      userSets(ASPECT_EXPLICIT_META_KEY, true)
      await land([shot(2, kling)])
      const meta = metaOf(landedNode())
      expect(meta).toMatchObject({
        modelKey: 'kling-v3', archetype: { modeId: 'i2v' }, referenceImageUrls: [REF_A], generate_audio: false,
        [CANDIDATE_META_KEYS.candidateIntent]: expect.any(String),
      })
      expect(meta).not.toHaveProperty(ASPECT_EXPLICIT_META_KEY)
      expect(meta).not.toHaveProperty(key)
      expect(nodeAspectRatioValue(landedNode())).toBeNull()
    })

    it('Seedance 2 → MAGI-2 采用新模型派生的 9:16，清除旧比例的显式标记', async () => {
      await land([shot(1, { ...i2v, parameters: { aspect_ratio: '16:9' } })])
      expect(metaOf(landedNode())).toMatchObject({ aspect_ratio: '16:9', [ASPECT_EXPLICIT_META_KEY]: true })
      await land([shot(2, {
        ...i2v, vendor: 'apimart', modelKey: 'magi-2', parameters: { aspect_ratio: '9:16' }, derivedVideoAspectKey: 'aspect_ratio',
      })])
      const meta = metaOf(landedNode())
      expect(meta).toMatchObject({ modelKey: 'magi-2', aspect_ratio: '9:16' })
      expect(meta).not.toHaveProperty(ASPECT_EXPLICIT_META_KEY)
      expect(nodeAspectRatioValue(landedNode())).toBe('9:16')
    })

    it('同名 size 从 Seedance 2 的比例换成 Agnes 的清晰度，再换到 Kling 仍保留清晰度', async () => {
      await land([shot(1, { ...apimartSeedance, parameters: { size: '16:9' } })])
      expect(metaOf(landedNode())).toMatchObject({ size: '16:9', [ASPECT_EXPLICIT_META_KEY]: true })
      await land([shot(2, {
        mode: 'image_to_video', modeId: 'keyframe', vendor: 'agnes', modelKey: 'agnes-video-2.5', parameters: { size: '960P' },
      })])
      const agnes = metaOf(landedNode())
      expect(agnes).toMatchObject({ modelKey: 'agnes-video-2.5', size: '960P', aspect_ratio: '16:9' })
      expect(agnes).not.toHaveProperty(ASPECT_EXPLICIT_META_KEY)
      await land([shot(3, kling)])
      const meta = metaOf(landedNode())
      expect(meta).toMatchObject({ modelKey: 'kling-v3', size: '960P' })
      expect(meta).not.toHaveProperty('aspect_ratio')
      expect(nodeAspectRatioValue(landedNode())).toBeNull()
    })
  })
})
