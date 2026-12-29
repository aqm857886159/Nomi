// 「分镜方案经常做错：建了好几个方案、数量不对，最后才合到一个」（用户 10-05）的零额度回环：
// 只把**模型**脚本化——它发的 `add_shots` 照真的走：动词 schema → lane 翻译 → 生成传输适配器 →
// 生成规划 handler → 渲染层落方案的那两个函数（就是 `storyboard.*-design` 真正调用的那几个）。
// 三段轨迹逐字来自审计线 A-sb 的脚本化大脑（`tests/ux/audit-storyboard.walk.mjs` P10，PR #1030），中英各走一遍。
//
// 修之前这里三条都红：①同一请求第二次起草多出一份方案 ②2 镜方案行号是 3、4 ③「改第 1 镜」改到角色参考卡。
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from '../../../../electron/agentLane/laneExtendedDesktopPorts'
import { createLaneEditMemory } from '../../../../electron/agentLane/laneEditMemory'
import { stableShotId } from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { createSeenWriteMemory, stamp as fieldStamp } from '../../../../electron/shared/agentCapabilities/seenWrite'
import { LaneDomainFailure, renderLaneToolFailure } from '../../../../electron/shared/agentLane/laneToolContract'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from '../../project/workbenchProjectSession'
import { normalizePayload } from '../../project/projectNormalize'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { enStoryboardEditor } from '../../../i18n/locales/storyboardEditor'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { intentStampMeta } from '../../capability/landedShotIntent'
import { useWorkbenchStore } from '../../workbenchStore'
import { extendAgentStoryboardDesign, hasAgentStoryboardDesign, patchAgentStoryboardDesign, readAgentStoryboardDesign, upsertAgentStoryboardDesign } from './agentStoryboardDesign'
import type { PlanCandidate } from '../../../../electron/capabilityCore/executionContract'
import { executeCanvasPlanPatchBatch } from '../../../../electron/capabilityCore/generationPlanPatch'
import { createModuleRegistry } from '../../../../electron/capabilityCore/moduleRegistry'
import { createGenerationPlanningHandler } from '../../../../electron/capabilityCore/mcpGenerationTools'
import { createInMemoryGenerationOperationStore } from '../../../../electron/capabilityCore/mcpGenerationOperationMemoryStore'
import { createPiGenerationTransportAdapterForTest as createPiGenerationTransportAdapter } from '../../../../electron/capabilityCore/generationPlanning.testkit'
import { verbToTransportCall } from '../../../../electron/agentLane/laneVerbTransport'
import { writeVerbs } from '../../../../electron/shared/agentCapabilities/verbs/writeVerbs'
import type { StoryboardRequestTarget } from '../../../../electron/shared/agentCapabilities/generationInvocationContext'
import type { ProjectLeaseV2 } from '../../../../electron/capabilityCore/projectLease'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { addAnchor, addShot, updateShotAt } from '../../generationCanvas/agent/storyboardPlanEdits'
import { patchStoryboardSubject } from '../../../../electron/shared/storyboard/storyboardSubjectAdapter'
import { GenerationOperationNotFoundError } from '../../../../electron/productionRun/productionRunErrors'
import { withFixedCatalog } from '../../../../electron/capabilityCore/generationFixedCatalog.testkit'

vi.mock('../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (action: (value: unknown) => unknown) => action({
    binding, signal: new AbortController().signal, assertCurrent: () => undefined,
  }),
}))

const testRegistry = (imageModes = ['text-to-image']) => createModuleRegistry([{
  moduleId: 'generation.single-shot', version: '1.0.0', inputKinds: ['text', 'image'], outputKinds: ['image', 'video'],
  modes: [...imageModes, 'text-to-video'], parameterSchema: {}, assetInputSchema: { references: { kind: 'image', max: 4 } },
  providers: [{ providerId: 'apimart', models: [{ modelId: 'gpt-image-2', modes: imageModes, parameterSchema: {},
    capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } },
    { modelId: 'z-image-turbo', modes: ['text-to-image'], parameterSchema: {},
      capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } },
    { modelId: 'video-model', modes: ['text-to-video'], parameterSchema: { aspect_ratio: { type: 'string', enum: ['16:9', '9:16'] } },
      capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } }] }],
}])
const registry = testRegistry()

const binding = { projectId: 'project-1', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
const lease = { ...binding, version: 2, keyId: 'k', algorithm: 'HMAC-SHA256', issuer: 'nomi-main', canonicalRootDigest: 'r',
  leasePrincipal: 'mcp:codex', sessionId: 'mcp-session:test', connectionNonce: 'n', manifestDigest: 'm', audience: 'nomi-mcp',
  issuedAt: '2026-10-05T00:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', nonce: 'x', scopeSet: ['generation:create', 'generation:plan'],
  scopeHash: 'h', revocationEpoch: 0, mac: 'mac' } as ProjectLeaseV2

/** 渲染层那一侧：`capabilityApplyHandler` 对这三个 op 调的就是这三个函数。 */
const renderer = async (op: string, payload: unknown): Promise<unknown> => {
  const data = payload as Record<string, unknown>
  if (op === 'storyboard.has-design') return hasAgentStoryboardDesign(data)
  if (op === 'storyboard.read-design') return readAgentStoryboardDesign(data)
  if (op === 'storyboard.upsert-design') return upsertAgentStoryboardDesign(data)
  if (op === 'storyboard.patch-design') return patchAgentStoryboardDesign(data)
  if (op === 'storyboard.extend-design') return extendAgentStoryboardDesign(data)
  throw new Error(`unexpected renderer op ${op}`)
}

const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc ?? []
const planOf = (id: string): StoryboardPlan => designs().find(design => design.id === id)!.plan as StoryboardPlan

function lane() {
  const operations = createInMemoryGenerationOperationStore()
  const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, requestRenderer: renderer, now: () => '2026-10-05T00:00:00.000Z' }))
  const adapter = createPiGenerationTransportAdapter(binding, { planning: handler, leaseFor: () => lease })
  let seq = 0
  /** 同一请求可以立卡、写镜、补镜。 */
  const request = (requestId: string) => {
    const target: StoryboardRequestTarget = { projectId: 'project-1', sourceDocumentId: 'doc', sourceDocumentRevision: 1,
      sourceDocumentContentHash: 'hash', targetKind: 'storyboard', requestId,
      plans: designs().map(design => ({ id: design.id, title: design.title })) }
    return async (args: Record<string, unknown>) => {
      // 模型面：动词自己的容忍 + schema（pi 的 ajv 在真 lane 上跑的是同一份）。
      const toolName = 'items' in args ? 'update_shots' : 'anchors' in args ? 'add_anchors' : 'add_shots'
      const verb = writeVerbs().find(entry => entry.name === toolName)!
      const admitted = verb.schema.parse(verb.prepareArguments ? verb.prepareArguments(args) : args)
      const translated = verbToTransportCall({ toolCallId: `call-${++seq}`, toolName, args: admitted }, MODELS)!
      return adapter.tryExecute(translated.call, new AbortController().signal, {
        storyboardTarget: target, sourceDocument: { documentId: 'doc', revision: 1, contentHash: 'hash' },
      }) as Promise<{ ok: boolean; result?: Record<string, unknown>; message?: string; code?: string }>
    }
  }
  return { request }
}

beforeEach(() => {
  const store = useWorkbenchStore.getState()
  store.hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  store.hydrateStoryboardDesigns({})
})

describe('manual storyboard without a generation operation (#89)', () => {
  const manualDesign = () => useWorkbenchStore.getState()
    .setStoryboardPlan(addShot({ title: 'Manual design', anchors: [], shots: [] }), 'doc', undefined, true, 'user')!
  const targetFor = (id: string): StoryboardRequestTarget => ({
    projectId: lease.projectId, sourceDocumentId: 'doc', sourceDocumentRevision: 1, sourceDocumentContentHash: 'hash',
    targetKind: 'storyboard', requestId: 'manual-selection', plans: [{ id, title: 'Manual design' }],
    designId: id, shotIds: ['shot-1'],
  })

  it.each(['nullable', 'durable'] as const)('addresses the original design through a %s store', async (kind) => {
    const design = manualDesign()
    const operations = createInMemoryGenerationOperationStore()
    if (kind === 'durable') vi.spyOn(operations, 'read').mockImplementation(() => { throw new GenerationOperationNotFoundError() })
    const present = vi.fn(async (_op: string, _payload: unknown) =>
      ({ status: 'presented', designId: design.id, shotIds: ['shot-1'], decision: 'declined' }))
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, requestRenderer: renderer, requestRendererDecision: present }))
    const input = { lease, storyboardTarget: targetFor(design.id), params: { operationId: design.id } }
    const adapter = createPiGenerationTransportAdapter(binding, { planning: handler, leaseFor: () => lease })
    const translated = verbToTransportCall({ toolName: 'update_shots', toolCallId: 'manual-edit', args: {
      ...input.params, items: [{ shotId: 'shot-1', media: 'video', model: 'video-model@apimart', aspectRatio: '9:16' }],
    } }, [{ vendor: 'apimart', modelId: 'video-model' }])!
    const revised = await adapter.tryExecute(translated.call, new AbortController().signal, { storyboardTarget: input.storyboardTarget })
    expect(revised, JSON.stringify(revised)).toMatchObject({ ok: true, result: { operationId: design.id } })
    expect(designs()).toHaveLength(1)
    expect(planOf(design.id).shots[0]).toMatchObject({ prompt: '', shotKind: 'video', params: { aspect_ratio: '9:16' } })
    await expect(handler({ capability: 'preview', ...input })).resolves.toMatchObject({
      operationId: design.id, nextAction: 'present',
      shots: [{ shotId: 'shot-1', candidate: { parameters: { aspect_ratio: '9:16' } } }],
    })
    expect(present).not.toHaveBeenCalled()
    await expect(handler({ capability: 'present', ...input, params: { ...input.params, shotIds: ['shot-1'] } })).resolves.toMatchObject({ status: 'presented' })
    expect(present).toHaveBeenCalledWith('storyboard.present', { projectId: lease.projectId, sourceDocumentId: 'doc', designId: design.id, shotIds: ['shot-1'] })
  })

  it('propagates a storage failure before contacting the document owner', async () => {
    const design = manualDesign()
    const failure = new Error('unreadable Run')
    const operations = createInMemoryGenerationOperationStore()
    vi.spyOn(operations, 'read').mockRejectedValue(failure)
    const requestRenderer = vi.fn(renderer)
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, requestRenderer }))
    await expect(handler({ capability: 'preview', lease, storyboardTarget: targetFor(design.id), params: { operationId: design.id } }))
      .rejects.toBe(failure)
    expect(requestRenderer).not.toHaveBeenCalled()
  })

  it('rejects unknown, stale, unlisted and out-of-project targets without changing the plan', async () => {
    const design = manualDesign()
    const target = targetFor(design.id)
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations: createInMemoryGenerationOperationStore(), requestRenderer: renderer }))
    for (const [operationId, storyboardTarget] of [
      ['deleted', targetFor('deleted')], [design.id, { ...target, plans: [] }], [design.id, { ...target, designId: 'other' }],
      [design.id, { ...target, projectId: 'other' }], [design.id, { ...target, sourceDocumentId: 'other' }], [design.id, undefined],
    ] as const) {
      await expect(handler({ capability: 'plan', lease, storyboardTarget, params: {
        operationId, shotId: 'shot-1', patch: { prompt: 'Unauthorized' },
      } })).rejects.toBeInstanceOf(GenerationOperationNotFoundError)
    }
    await expect(handler({ capability: 'start', lease, storyboardTarget: target, params: { operationId: design.id } }))
      .rejects.toBeInstanceOf(GenerationOperationNotFoundError)
    expect(planOf(design.id)).toEqual(design.plan)
  })
})

const MODELS = [{ vendor: 'apimart', modelId: 'gpt-image-2' }]
const img = 'gpt-image-2@apimart'
const LANGS = [
  { lang: 'zh-CN', t: (zh: string, _en: string) => zh },
  { lang: 'en', t: (_zh: string, en: string) => en },
] as const

for (const { lang, t } of LANGS) {
  // 同一次请求内两次写入，验证锚和镜共用一份方案。
  const anchor = (title: string, prompt: string, kind: 'character' | 'scene') =>
    ({ title, prompt, kind })
  const shot = (title: string, prompt: string) => ({ title, prompt })

  const cast = (t: (typeof LANGS)[number]['t']) => ({ model: img, anchors: [
    anchor(t('小满', 'Xiaoman'), t('扎马尾的小女孩，红雨衣', 'A girl in a ponytail and red raincoat'), 'character'),
    anchor(t('雨巷', 'Rain alley'), t('窄巷，霓虹，积水', 'Narrow alley, neon, puddles'), 'scene'),
  ] })
  const chase = (t: (typeof LANGS)[number]['t']) => ({ model: img, media: 'image', shots: [
    shot(t('追逐', 'Chase'), t('小满冲进雨巷', 'Xiaoman runs into the alley')),
    shot(t('回头', 'Look back'), t('她回头，车灯扫过', 'She looks back as headlights sweep')),
  ] })
  describe(`[${lang}] 一份请求一份方案；镜号只数镜头；改第 N 镜只落到镜头`, () => {
    it('AUD1：2 张参考卡 + 2 镜的方案，镜头行号是 1、2，参考卡不占号', async () => {
      const { request } = lane()
      const turn = request('aud-1')
      const cards = await turn(cast(t))
      expect(cards.ok).toBe(true)
      const result = await turn(chase(t))
      expect(result.ok).toBe(true)
      expect(designs()).toHaveLength(1)
      const plan = planOf(designs()[0].id)
      expect(plan.shots.map(value => value.index)).toEqual([1, 2])
      expect(plan.shots.map(value => value.shotId)).toEqual(['shot-1', 'shot-2'])
      // 参考卡的 id 不在镜号空间里：模型说「第 1 镜」时写的 shot-1 不可能指到它们。
      expect(plan.anchors.map(value => value.id)).toEqual(['anchor-1', 'anchor-2'])
      // 模型手里那份（草稿）和用户看到的那份是同一套 id。
      expect(cards.result).toMatchObject({ operation: { shots: [{ shotId: 'anchor-1' }, { shotId: 'anchor-2' }] } })
      expect(result.result).toMatchObject({ storyboardExtended: { designId: designs()[0].id, added: [{ id: 'shot-1' }, { id: 'shot-2' }] } })
    })

    it('AUD2：「改第 1 镜」写 shot-1，改到的是第 1 个镜头，参考卡一个字不动', async () => {
      const { request } = lane()
      const turn = request('aud-1')
      await turn(cast(t))
      await turn(chase(t))
      const designId = designs()[0].id
      const anchorsBefore = planOf(designId).anchors
      const edited = t('她站在天台边缘，风吹起雨衣', 'She stands at the rooftop edge, the raincoat blowing')
      const result = await request('aud-2')({ operationId: designId, items: [{ shotId: 'shot-1', prompt: edited }] })
      expect(result.ok).toBe(true)
      expect(planOf(designId).shots[0].prompt).toBe(edited)
      expect(planOf(designId).shots[1].prompt).toBe(t('她回头，车灯扫过', 'She looks back as headlights sweep'))
      expect(planOf(designId).anchors).toEqual(anchorsBefore)
    })

    it('AUD3：同一请求先立角色、再补镜头——左栏只有一份方案，镜头补在它上面', async () => {
      const { request } = lane()
      const turn = request('aud-3')
      const first = await turn({ model: img, anchors: [anchor(t('阿哲', 'Azhe'), t('戴眼镜的青年', 'A young man with glasses'), 'character')] })
      expect(first.ok).toBe(true)
      const designId = designs()[0].id
      // 宿主的回执指向**这一份**方案，不再说「下一次 add_shots 再补」。
      const receipt = JSON.stringify(first.result)
      expect(receipt).not.toMatch(/later add_shots call/)
      expect(receipt).toContain(`operationId ${designId}`)
      const second = await turn({ model: img, media: 'image', shots: [
        shot(t('开场', 'Opening'), t('阿哲推门走进咖啡店', 'Azhe pushes the door into the cafe')),
        shot(t('对话', 'Talk'), t('阿哲与店员交谈', 'Azhe talks with the clerk')),
      ] })
      expect(second.ok).toBe(true)
      expect(designs()).toHaveLength(1)
      const plan = planOf(designId)
      expect(plan.anchors.map(value => value.id)).toEqual(['anchor-1'])
      expect(plan.shots.map(value => [value.index, value.shotId])).toEqual([[1, 'shot-1'], [2, 'shot-2']])
      expect(JSON.stringify(second.result)).toContain(designId)
    })

    it('用户明确要另起一份（newPlan）：同一请求里才会出第二份', async () => {
      const { request } = lane()
      const turn = request('aud-4')
      await turn({ model: img, media: 'image', shots: [shot(t('开场', 'Opening'), t('海边日出', 'Sunrise over the sea'))] })
      await turn({ operationId: 'new', model: img, media: 'image', shots: [shot(t('另一版开场', 'Alternative opening'), t('海边黄昏', 'Dusk over the sea'))] })
      expect(designs()).toHaveLength(2)
    })

    it('下一轮「再加两镜」：带 operationId 的新镜头补在同一份上，行号接着数', async () => {
      const { request } = lane()
      const begin = request('aud-5')
      await begin({ model: img, anchors: [anchor(t('小满', 'Xiaoman'), t('红雨衣', 'Red raincoat'), 'character')] })
      await begin({ model: img, media: 'image', shots: [
        shot(t('追逐', 'Chase'), t('小满冲进雨巷', 'Xiaoman runs into the alley')),
        shot(t('回头', 'Look back'), t('她回头', 'She looks back')),
      ] })
      const designId = designs()[0].id
      const append = request('aud-6')
      await append({ operationId: designId, model: img, anchors: [anchor(t('天台', 'Rooftop'), t('雨夜天台，水塔', 'Rainy rooftop with a water tower'), 'scene')] })
      const result = await append({ operationId: designId, model: img, media: 'image', shots: [
        shot(t('天台', 'Rooftop'), t('她爬上天台', 'She climbs to the rooftop')),
        shot(t('远眺', 'Gaze'), t('她远眺城市', 'She gazes over the city')),
      ] })
      expect(result.ok).toBe(true)
      expect(designs()).toHaveLength(1)
      const plan = planOf(designId)
      expect(plan.shots.map(value => [value.index, value.shotId])).toEqual([[1, 'shot-1'], [2, 'shot-2'], [3, 'shot-3'], [4, 'shot-4']])
      expect(plan.anchors.map(value => value.id)).toEqual(['anchor-1', 'anchor-2'])
      expect(result.result).toMatchObject({
        operation: { operationId: designId, shots: [
          { role: 'anchor', shotId: 'anchor-1' }, { role: 'anchor', shotId: 'anchor-2' },
          { shotId: 'shot-1' }, { shotId: 'shot-2' }, { shotId: 'shot-3' }, { shotId: 'shot-4' },
        ] },
      })
    })

    it('旧方案里锚占着 shot-1：「改第 1 镜」被拒并列出真实镜头，参考卡不动', async () => {
      const { request } = lane()
      await request('aud-7')({ model: img, media: 'image', shots: [shot(t('开场', 'Opening'), t('海边日出', 'Sunrise over the sea'))] })
      const designId = designs()[0].id
      // 修复前 Agent 建的方案长这样：锚 id 是 shot-1、shot-2，镜头从 shot-3 起。
      const legacy: StoryboardPlan = { title: 'legacy', anchors: [
        { id: 'shot-1', kind: 'character', carrier: 'visual', name: t('小满', 'Xiaoman'), description: t('红雨衣', 'Red raincoat') },
      ], shots: [{ index: 1, shotId: 'shot-2', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: t('追逐', 'Chase') }] }
      useWorkbenchStore.getState().setStoryboardPlan(legacy, 'doc', designId, true)
      const result = await request('aud-8')({ operationId: designId, items: [{ shotId: 'shot-1', prompt: t('天台', 'Rooftop') }] })
      expect(result.ok).toBe(false)
      expect(result.message).toContain('shot-2')
      expect(planOf(designId).anchors[0]).toMatchObject({ description: t('红雨衣', 'Red raincoat') })
      expect(planOf(designId).shots[0].prompt).toBe(t('追逐', 'Chase'))
    })
  })
}

// ── 类级矩阵：门表清单里每一扇「往方案里加行」的门，造出同一份「2 张参考卡 + 2 镜」的方案 ──
// 门表（`node scripts/door-map.mjs nextStoryboardSubjectIds appendStoryboardSubjects ...`，根因合同 doors）：
// Agent 先镜后卡、先卡后镜、下一轮带 operationId 补、手建编辑器加锚加镜。
// 对每一扇门核同三条不变量：镜号只数镜头（1..N）、锚的 id 不在镜号段里、「第 1 镜」（shot-1）落到第一个镜头。
type Entrance = { id: string; build: (lang: (typeof LANGS)[number]) => Promise<string> }
const cardsOf = (t: (typeof LANGS)[number]['t']) => ({ model: img, anchors: [
  { title: t('甲', 'A'), prompt: t('角色甲', 'Character A'), kind: 'character' },
  { title: t('乙', 'B'), prompt: t('场景乙', 'Scene B'), kind: 'scene' },
] })
const scenesOf = (t: (typeof LANGS)[number]['t']) => ({ model: img, media: 'image', shots: [
  { title: t('一', 'One'), prompt: t('第一镜', 'First shot') },
  { title: t('二', 'Two'), prompt: t('第二镜', 'Second shot') },
] })
const ENTRANCES: Entrance[] = [
  { id: 'agent-shots-then-anchors', build: async ({ t }) => {
    const turn = lane().request('m-1')
    await turn(scenesOf(t))
    await turn(cardsOf(t))
    return designs()[0].id
  } },
  { id: 'agent-same-request-two-calls', build: async ({ t }) => {
    const turn = lane().request('m-2')
    await turn(cardsOf(t))
    await turn(scenesOf(t))
    return designs()[0].id
  } },
  { id: 'agent-next-request-append', build: async ({ t }) => {
    const { request } = lane()
    await request('m-3')(cardsOf(t))
    const designId = designs()[0].id
    await request('m-4')({ operationId: designId, ...scenesOf(t) })
    return designId
  } },
  { id: 'hand-made-editor', build: async ({ t }) => {
    let value: StoryboardPlan = { title: 'hand', anchors: [], shots: [] }
    value = addAnchor(addAnchor(value, 'character'), 'scene')
    value = updateShotAt(addShot(value), 0, { prompt: t('第一镜', 'First shot') })
    value = updateShotAt(addShot(value), 1, { prompt: t('第二镜', 'Second shot') })
    const saved = useWorkbenchStore.getState().setStoryboardPlan(value, 'doc', undefined, true, 'user')!
    return saved.id
  } },
]

for (const lang of LANGS) {
  describe(`[${lang.lang}] 矩阵：门表清单里每一扇门都守同三条不变量`, () => {
    for (const entrance of ENTRANCES) {
      it(`${entrance.id}：一份方案、镜号 1..2、锚不占号、shot-1 是第一个镜头`, async () => {
        const designId = await entrance.build(lang)
        expect(designs()).toHaveLength(1)
        const value = planOf(designId)
        expect(value.shots.map(shot => shot.index)).toEqual([1, 2])
        expect(value.anchors).toHaveLength(2)
        expect(value.anchors.every(anchor => !/^shot-\d+$/.test(anchor.id))).toBe(true)
        for (const row of [1, 2]) {
          const target = patchStoryboardSubject(value, `shot-${row}`, { prompt: 'x' })
          expect('description' in target).toBe(false)
          expect(target).toMatchObject({ index: row, prompt: 'x' })
        }
      })
    }
  })
}

// The existing renderer fixture goes through production stores and production planning.

function guardedDraft(afterInspect?: () => void, canvas = false, afterValidation?: () => void, library = false,
  documentFallback = false, landing?: () => Promise<import('../../../../electron/shared/agentLane/draftCanvasLanding').DraftCanvasLanding | undefined>) {
  const operations = createInMemoryGenerationOperationStore()
  let pending = afterInspect
  const requestRenderer: typeof renderer = async (op, data) => {
    if (library && op === 'canvas.resolve-asset-ids') return { resolved: { 'version-a': 'asset-a' } }
    const result = await renderer(op, data)
    if (op === 'storyboard.patch-design' && (data as { validateOnly?: unknown }).validateOnly) afterValidation?.()
    if (op === 'storyboard.patch-design' && (data as { inspectShots?: unknown }).inspectShots) {
      const edit = pending
      pending = undefined
      edit?.()
    }
    return result
  }
  const planning = createGenerationPlanningHandler(withFixedCatalog({ registry: library ? testRegistry(['text-to-image', 'image_edit']) : registry,
    operations, requestRenderer,
    resolveAssetReferenceIdentity: library ? (projectId, id) => projectId === binding.projectId && /^asset-[abc]$/.test(id)
      ? { kind: 'image', version: 1, contentHash: id.slice(-1).repeat(64) } : undefined : undefined,
    now: () => '2026-10-05T00:00:00.000Z' }))
  const generation = createPiGenerationTransportAdapter(binding, { planning, leaseFor: () => lease,
    // 文稿 Run 无 nodeId，只知道这份方案由文稿起草。真实节点绑定在渲染层。
    ...(landing ? { draftLanding: landing } : {}),
    ...(documentFallback ? { draftLanding: async () => ({ state: 'not_placed' as const, reason: 'document_plan' as const }) } : {}),
  })
  const memory = createLaneEditMemory(binding)
  let seq = 0
  let turn = 1
  const ports = createLaneExtendedDesktopPorts({ binding, memory, generation: () => generation,
    context: () => canvas ? { approvalPolicy: { mode: 'direct' }, admissionSurface: 'canvas',
      availableModels: [...MODELS, { vendor: 'apimart', modelId: 'z-image-turbo' }] } : ({
      approvalPolicy: { mode: 'direct' }, admissionSurface: 'document', availableModels: MODELS,
      storyboardTarget: { projectId: binding.projectId, sourceDocumentId: 'doc', sourceDocumentRevision: 1,
        sourceDocumentContentHash: 'hash', targetKind: 'storyboard', requestId: 'story-turn-' + turn,
        plans: designs().map(({ id, title }) => ({ id, title })) },
    }),
    receipts: { read: () => null },
  } as unknown as LaneExtendedDesktopPortsInput)
  const tools = ports.tools.map(memory.watch)
  const signal = new AbortController().signal
  async function call(toolName: string, args: Record<string, unknown>) {
    const wire = { toolName, args, toolCallId: 'case-' + ++seq }
    try {
      await ports.toolLifecycle.prepare(wire, signal)
      await ports.toolLifecycle.approved(wire, async () => undefined, { turnId: 'story-turn-' + turn } as Parameters<typeof ports.toolLifecycle.approved>[2])
      const result = await tools.find(tool => tool.name === toolName)!.execute(args, { signal, toolCallId: wire.toolCallId })
      return { ok: result.ok, text: result.ok ? result.text : renderLaneToolFailure(result.failure), userSees: result.ok ? result.nextAction?.userSees : undefined }
    } catch (error) {
      if (!(error instanceof LaneDomainFailure)) throw error
      return { ok: false, text: renderLaneToolFailure(error.failure) }
    } finally { ports.toolLifecycle.settled(wire) }
  }
  return {
    nextTurn() { turn++ },
    operations, call,
    modelInput(text?: string, thread = 'thread') {
      memory.modelInput(thread, text ? [{ role: 'toolResult', toolCallId: 'case-' + seq, content: [{ type: 'text', text }] }] : [])
    },
    async create() {
      const result = await call('add_shots', { media: 'image', model: img, shots: [{ prompt: '阿桥跑进巷子' }, { prompt: '停在门外' }] })
      expect(result, result.text).toMatchObject({ ok: true })
      if (canvas) return operations.canvasShots!(binding.projectId, [])[0].operationId
      expect(designs()).toHaveLength(1)
      return designs()[0].id
    },
    edit(operationId: string, ...items: Record<string, unknown>[]) { return call('update_shots', { operationId, items }) },
    dispose() { ports.dispose(); generation.dispose() },
  }
}

function byHand(id: string, patch: Partial<StoryboardPlan['shots'][number]>, index = 0) {
  const current = planOf(id)
  const shots = current.shots.map((row, at) => at === index ? { ...row, ...patch } : row)
  const saved = useWorkbenchStore.getState().setStoryboardPlan({ ...current, shots }, 'doc', id)
  expect(saved?.plan.shots[index]).toMatchObject(patch)
}

describe('Preserve manual changes in a document plan', () => {
  const next = (prompt: string) => ({ shotId: 'shot-1', prompt })
  const hand = '阿桥跑进巷子，她左手缠着纱布'
  const stale = '夜里，阿桥跑进巷子'
  const accepted = '夜里，' + hand

  for (const reopen of [false, true]) {
    it('S' + (reopen ? '02' : '01') + ' protects a stale prompt and the next call uses the model-visible correction', async () => {
      let lane = guardedDraft()
      try {
        const id = await lane.create()
        byHand(id, { prompt: hand })
        if (reopen) {
          const snapshot = JSON.stringify(readCurrentWorkbenchProjectPayload())
          lane.dispose()
          useWorkbenchStore.getState().hydrateStoryboardDesigns({})
          expect(designs()).toHaveLength(0)
          restoreWorkbenchProjectPayload(normalizePayload(JSON.parse(snapshot)))
          lane = guardedDraft()
        }
        expect(planOf(id).shots[0].prompt).toBe(hand)
        lane.nextTurn()
        const refusal = await lane.edit(id, next(stale))
        expect(planOf(id).shots[0].prompt).toBe(hand)
        // 看过旧的、他改了 → 拦（错误）；重开没记忆 → 普通结果。两种都不写。
        expect(refusal.ok).toBe(reopen)
        expect(refusal.text).toContain(hand)
        const current = refusal.text.slice(refusal.text.indexOf(hand), refusal.text.indexOf(hand) + hand.length)
        const edited = await lane.edit(id, next('夜里，' + current))
        expect(edited, edited.text).toMatchObject({ ok: true })
        expect(planOf(id).shots.map(({ prompt }) => prompt)).toEqual([accepted, '停在门外'])
      } finally { lane.dispose() }
    })
  }

  it('S21 rechecks a staged edit after validation and permits an unrelated change', async () => {
    let id: string
    let row = 0
    const lane = guardedDraft(undefined, false, () => byHand(id, { prompt: hand }, row))
    try {
      id = await lane.create()
      expect(await lane.edit(id, next(stale))).toMatchObject({ ok: false, text: expect.stringContaining(hand) })
      expect(planOf(id).shots[0].prompt).toBe(hand)
      row = 1
      expect(await lane.edit(id, next(accepted))).toMatchObject({ ok: true })
      expect(planOf(id).shots.map(shot => shot.prompt)).toEqual([accepted, hand])
    } finally { lane.dispose() }
  })

  it('S22 a replacement checks both the edited row and a row omitted from the incoming plan before saving', async () => {
    const lane = guardedDraft()
    try {
      const designId = await lane.create()
      const plan = planOf(designId)
      const memory = createSeenWriteMemory({ ...binding, sessionId: 'thread' })
      memory.delivered(plan.shots.map(shot => ({ target: ['shot', 'doc', designId, stableShotId(shot)] as const,
        field: 'prompt', stamp: fieldStamp(shot.prompt), coverage: 'full' as const })))
      expect(memory.capture([['plan', 'another-doc', designId]]).fields).toHaveLength(0)
      const seen = memory.capture([['plan', 'doc', designId]])
      expect(seen.fields).toHaveLength(plan.shots.length)
      const replace = (value: StoryboardPlan) => upsertAgentStoryboardDesign({
        projectId: binding.projectId, documentId: 'doc', designId, plan: value, initiator: 'agent', seen,
      })
      byHand(designId, { prompt: hand }, 1)
      const current = planOf(designId)
      const revised = { ...plan.shots[0], prompt: stale }
      expect(replace({ ...plan, shots: [revised, plan.shots[1]] })).toMatchObject({ status: 'changed' })
      expect(replace({ ...plan, shots: [revised] })).toMatchObject({ status: 'changed' })
      expect(planOf(designId)).toBe(current)
      expect(replace({ ...current, shots: [revised, current.shots[1]] })).toMatchObject({ status: 'saved' })
      expect(planOf(designId).shots.map(shot => shot.prompt)).toEqual([stale, hand])
    } finally { lane.dispose() }
  })

  it('文稿重做 · 文稿镜有画布绑定，改到标题截断后的内容也要认出这张卡和改动', async () => {
    const lane = guardedDraft(undefined, false, undefined, false, true)
    const graph = () => useGenerationCanvasStore.getState()
    graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    try {
      const id = await lane.create()
      const lead = '午后的旧书店，蓝瓷杯放在胡桃木书桌上，保持杯身颜色、图案和文字完全不变，右边留白，'
      const original = lead + '一大束绿叶，冷光'
      expect(await lane.edit(id, next(original))).toMatchObject({ ok: true })
      const node = graph().addNode({ kind: 'image', prompt: original, meta: { storyboardDesignId: id, shotId: 'shot-1' } })
      graph().addNodeResult(node.id, { id: 'v1', createdAt: 1, type: 'image', url: 'https://fixture.invalid/v1.png' })
      lane.nextTurn()
      const reply = await lane.edit(id, next(lead + '两三枝绿叶，暖光'))
      expect(reply, reply.text).toMatchObject({ ok: true })
      expect(graph().nodes.find(n => n.id === node.id)?.prompt).toContain('两三枝绿叶')
      const message = [reply.text, reply.userSees].join('\n')
      expect(message).not.toMatch(/NOT on the canvas/i)
      expect(message.toLowerCase()).not.toContain(enStoryboardEditor.placeOnCanvas.toLowerCase())
      expect(reply.userSees).toContain('Updated 1 canvas card')
      expect(reply.userSees).not.toContain(node.id)
      expect(message).toContain('shot-1')
      expect(message).toContain(node.id)
      expect(message).toContain('两三枝绿叶')
      expect(message).not.toContain('shot-2')
      expect(message).not.toContain(original)
      expect(message).not.toMatch(/sha256-|fixture\.invalid|overriddenFields|story-turn-/)
    } finally {
      lane.dispose()
      graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    }
  })

  it('文稿重做 · 文稿的两镜都保存，画布只更新一镜，另一张保留手改', async () => {
    const lane = guardedDraft(undefined, false, undefined, false, true)
    const graph = () => useGenerationCanvasStore.getState()
    graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    try {
      const id = await lane.create()
      const placed = graph().addNode({ kind: 'image', prompt: planOf(id).shots[0].prompt, meta: { storyboardDesignId: id, shotId: 'shot-1' } })
      const held = graph().addNode({ kind: 'image', prompt: planOf(id).shots[1].prompt, meta: { storyboardDesignId: id, shotId: 'shot-2' } })
      graph().updateNode(held.id, { prompt: '我手改的第二镜' })
      const reply = await lane.edit(id, next('巷口亮起一盏灯'), { shotId: 'shot-2', prompt: '灯灭了' })
      expect(reply, reply.text).toMatchObject({ ok: true })
      expect(planOf(id).shots.map(shot => shot.prompt)).toEqual(['巷口亮起一盏灯', '灯灭了'])
      expect(graph().nodes.find(node => node.id === placed.id)?.prompt).toContain('巷口亮起一盏灯')
      expect(graph().nodes.find(node => node.id === held.id)?.prompt).toBe('我手改的第二镜')
      const lines = reply.text.split('\n')
      expect(lines.find(line => line.includes(placed.id))).toMatch(/updated/i)
      expect(reply.text).toContain('shot-1 prompt 原稿有、新稿没有 ["阿桥跑进巷子"]')
      expect(reply.text).not.toMatch(/停在门外|我手改的第二镜|shot-2 prompt 原稿有、新稿没有/)
      expect(lines.find(line => line.includes(held.id))).toMatch(/kept|protected/i)
      expect(reply.userSees).not.toMatch(/NOT on the canvas/i)
      expect(reply.userSees?.toLowerCase()).not.toContain(enStoryboardEditor.placeOnCanvas.toLowerCase())
    } finally {
      lane.dispose()
      graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    }
  })

  it('S03 allows three consecutive writes on an unmodified row in the same turn', async () => {
    const lane = guardedDraft()
    try {
      const id = await lane.create()
      for (const prompt of ['清晨', '正午', '夜里']) {
        const reply = await lane.edit(id, next(prompt))
        expect(reply, reply.text).toMatchObject({ ok: true })
        expect(planOf(id).shots[0].prompt).toBe(prompt)
      }
    } finally { lane.dispose() }
  })

  it('S04 manual duration survives a prompt edit and the model hears what changed', async () => {
    const lane = guardedDraft()
    try {
      const id = await lane.create()
      byHand(id, { durationSec: 7 })
      lane.nextTurn()
      const reply = await lane.edit(id, next(stale))
      expect(reply, reply.text).toMatchObject({ ok: true })
      expect(planOf(id).shots[0]).toMatchObject({ prompt: stale, durationSec: 7 })
      expect(reply.text).toMatch(/(?:user|creator|manually|you|手动|刚改).{0,85}(?:duration|length|时长)|(?:duration|length|时长).{0,85}(?:user|creator|manually|you|手动|刚改)/i)
    } finally { lane.dispose() }
  })

  it('原稿有、新稿没有 · 十二镜改稿逐镜列原句，字幕和无冒号的对白都找得到', async () => {
    const lane = guardedDraft()
    try {
      const shots = Array.from({ length: 12 }, (_, i) => ({
        prompt: '雨夜，林夏推门。女主低声说你终于来了，男主沉默。【字幕：第' + (i + 1) + '张】',
      }))
      const created = await lane.call('add_shots', { media: 'image', model: img, shots })
      expect(created, created.text).toMatchObject({ ok: true })
      expect(created.text).not.toContain('原稿有、新稿没有')
      const id = designs()[0].id
      const next = shots.map((_, i) => ({ shotId: 'shot-' + (i + 1), prompt: '男主沉默。雨夜，林夏推门。' }))
      const saved = await lane.edit(id, ...next)
      expect(saved, saved.text).toMatchObject({ ok: true })
      expect(planOf(id).shots.map(shot => shot.prompt)).toEqual(next.map(row => row.prompt))
      for (const { shotId } of next) {
        const number = shotId.slice('shot-'.length)
        expect(saved.text).toContain(shotId + ' prompt 原稿有、新稿没有 ' + JSON.stringify(['女主低声说你终于来了', '字幕：', '第' + number + '张']))
      }
    } finally { lane.dispose() }
  })

  it('S05 late duplicate shot id cannot hide a conflict in a batch, no unrelated edit is applied', async () => {
    const lane = guardedDraft()
    try {
      const id = await lane.create()
      byHand(id, { prompt: hand })
      const before = structuredClone(planOf(id))
      const reply = await lane.edit(id, { shotId: 'shot-2', prompt: '开门' }, { shotId: 'shot-1', sceneId: 'alley' }, next(stale))
      expect(planOf(id)).toEqual(before)
      expect(reply.ok).toBe(false)
      expect(reply.text).toContain(hand)
    } finally { lane.dispose() }
  })

  it('S06 a manual change between inspection and commit is protected even within a single millisecond', async () => {
    let id = ''
    const lane = guardedDraft(() => byHand(id, { prompt: hand }))
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1777777777777)
    try {
      id = await lane.create()
      const reply = await lane.edit(id, next(stale))
      expect(planOf(id).shots[0].prompt).toBe(hand)
      expect(reply.ok).toBe(false)
      expect(reply.text).toContain(hand)
    } finally { clock.mockRestore(); lane.dispose() }
  })

  it('S07 a concurrent change on another shot does not block a write or get rolled back', async () => {
    let id = ''
    const lane = guardedDraft(() => byHand(id, { prompt: '手写第二镜' }, 1))
    let tick = 1777777777777
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++tick)
    try {
      id = await lane.create()
      const reply = await lane.edit(id, next(stale))
      expect(reply, reply.text).toMatchObject({ ok: true })
      expect(planOf(id).shots.map(({ prompt }) => prompt)).toEqual([stale, '手写第二镜'])
    } finally { clock.mockRestore(); lane.dispose() }
  })
})

describe('Scope of a storyboard correction', () => {
  it('S08 a successful neighboring edit never grants permission to replace a hidden prompt tail', async () => {
    const lane = guardedDraft()
    try {
      const id = await lane.create()
      const start = '小巷中的风吹过竹筐。'.repeat(6)
      const changed = start + '左手纱布别动'
      byHand(id, { prompt: changed })
      lane.nextTurn()
      const other = await lane.edit(id, { shotId: 'shot-1', sceneId: 'alley' })
      expect(other, other.text).toMatchObject({ ok: true })
      expect(planOf(id).shots[0]).toMatchObject({ prompt: changed, sceneId: 'alley' })
      if (!other.text.includes(changed)) {
        const stale = await lane.edit(id, { shotId: 'shot-1', prompt: '夜里，' + start })
        expect(planOf(id).shots[0].prompt).toBe(changed)
        expect(stale.ok).toBe(false)
        expect(stale.text).toContain(changed)
      }
    } finally { lane.dispose() }
  })
  it('S09 an anchor title writes name, its hand-edited description is a separate field', async () => {
    const lane = guardedDraft()
    try {
      const initial = await lane.call('add_anchors', { model: img, anchors: [{ kind: 'character', title: '阿桥', prompt: '蓝色短袖' }] })
      expect(initial, initial.text).toMatchObject({ ok: true })
      const id = designs()[0].id
      const before = planOf(id)
      const anchor = before.anchors[0]
      const after = { ...anchor, name: '手改的阿桥' }
      const hand = useWorkbenchStore.getState().setStoryboardPlan({ ...before, anchors: [after] }, 'doc', id)
      expect(hand?.plan.anchors[0].name).toBe(after.name)
      lane.nextTurn()
      const reply = await lane.edit(id, { shotId: anchor.id, title: '新名字' })
      expect(planOf(id).anchors[0].name).toBe(after.name)
      expect(reply.ok).toBe(false)
      expect(reply.text).toContain(after.name)
      expect(await lane.edit(id, { shotId: anchor.id, prompt: '红色短袖' })).toMatchObject({ ok: true })
      expect(planOf(id).anchors[0]).toMatchObject({ name: after.name, description: '红色短袖' })
    } finally { lane.dispose() }
  })
  it('S10 append to a manual plan preserves edited rows with no forced confirmation', async () => {
    const lane = guardedDraft()
    try {
      const id = await lane.create()
      byHand(id, { prompt: '手改不动' })
      lane.nextTurn()
      const reply = await lane.call('add_shots', { operationId: id, media: 'image', model: img, shots: [{ prompt: '后来一镜' }] })
      expect(reply, reply.text).toMatchObject({ ok: true })
      expect(planOf(id).shots.map(s => s.prompt)).toEqual(['手改不动', '停在门外', '后来一镜'])
      expect(await lane.edit(id, { shotId: 'shot-3', prompt: '后来的一镜' })).toMatchObject({ ok: true })
      expect(planOf(id).shots[0].prompt).toBe('手改不动')
    } finally { lane.dispose() }
  })
  it('S23 both append tools use the ids assigned after a manual insertion and grant no rights over the inserted shot', async () => {
    const lane = guardedDraft()
    try {
      const id = await lane.create()
      const plan = planOf(id)
      const inserted = { ...plan.shots[1], index: 3, shotId: 'shot-3', prompt: '手写的第三镜' }
      expect(useWorkbenchStore.getState().setStoryboardPlan({ ...plan, shots: [...plan.shots, inserted] }, 'doc', id)).toBeTruthy()
      lane.nextTurn()
      const anchors = await lane.call('add_anchors', { operationId: id, model: img, anchors: [{ kind: 'scene', title: '海边', prompt: '浪花' }] })
      expect(anchors.text).toContain('shotId=anchor-1')
      const shots = await lane.call('add_shots', { operationId: id, model: img, media: 'image', shots: [{ prompt: '新增一镜' }] })
      expect(shots.text).toContain('Shot 4')
      expect(shots.text).toContain('shotId=shot-4')
      expect(shots.text).not.toContain('手写的第三镜')
      expect(await lane.edit(id, { shotId: 'shot-4', prompt: '夜色' }, { shotId: 'anchor-1', prompt: '蓝色浪花' })).toMatchObject({ ok: true })
      expect((await lane.edit(id, { shotId: 'shot-3', prompt: '旧稿' })).text).toContain('nothing was changed')
      expect(planOf(id).shots.map(shot => shot.prompt)).toEqual(['阿桥跑进巷子', '停在门外', '手写的第三镜', '夜色'])
      expect(planOf(id).anchors[0].description).toBe('蓝色浪花')
    } finally { lane.dispose() }
  })

  it('S19 two calls in one assistant message cannot treat an undispatched draft refusal as a reread', async () => {
    const lane = guardedDraft()
    lane.modelInput()
    try {
      const id = await lane.create()
      const hand = '她左手扶着伞柄'
      byHand(id, { prompt: hand })
      const old = { shotId: 'shot-1', prompt: '夜里推门' }
      for (let call = 0; call < 2; call++) {
        const refused = await lane.edit(id, old)
        expect(refused.ok).toBe(false)
        expect(refused.text).toContain(hand)
        expect(planOf(id).shots[0].prompt).toBe(hand)
      }
      lane.modelInput('A clipped message with no current prompt')
      const fresh = await lane.edit(id, old)
      expect(fresh.ok).toBe(false)
      lane.modelInput(fresh.text)
      const merged = '夜里，' + hand
      const result = await lane.edit(id, { shotId: 'shot-1', prompt: merged })
      expect(result, result.text).toMatchObject({ ok: true })
      expect(planOf(id).shots[0].prompt).toBe(merged)
    } finally { lane.dispose() }
  })

  it('S25 only delivery of the current safe binding identities permits a whole-list edit', async () => {
    const lane = guardedDraft()
    lane.modelInput()
    try {
      const id = await lane.create()
      const swap = (suffix: string) => byHand(id, { referenceBindings: {
        image_ref: [{ url: 'nomi-local://asset/private/' + suffix, name: 'private-name' }],
      } })
      const clear = () => lane.edit(id, { shotId: 'shot-1', references: [] })
      swap('one')
      const kept = () => planOf(id).shots[0].referenceBindings
      const first = await clear()
      expect(first.text).toContain('nothing was changed')
      expect(first.text).toContain('image_ref')
      expect(first.text).not.toMatch(/nomi-local|private/)
      lane.modelInput('references changed')
      expect((await clear()).text).toContain('nothing was changed')
      expect(kept()).not.toEqual({})
      const prior = await clear()
      lane.modelInput(prior.text)
      swap('two')
      const latest = await clear()
      expect(latest.ok).toBe(false)
      expect(latest.text).not.toBe(first.text)
      expect(latest.text).not.toMatch(/nomi-local|private/)
      lane.modelInput(latest.text)
      expect(await clear()).toMatchObject({ ok: true })
      expect(planOf(id).shots[0].referenceBindings).toEqual({})
    } finally { lane.dispose() }
  })

  it('S17 an old project generation cannot reuse a valid-looking receipt in the reopened renderer', async () => {
    const lane = guardedDraft()
    try {
      const designId = await lane.create()
      const before = planOf(designId)
      const seen = { origin: { kind: 'desktop', scope: { ...binding, projectGeneration: 0, sessionId: 'prior' } }, fields: [] }
      expect(() => patchAgentStoryboardDesign({ projectId: binding.projectId, documentId: 'doc', designId,
        shotId: 'shot-1', patch: { prompt: '旧会话要改的字' }, seen })).toThrow('storyboard_project_changed')
      expect(planOf(designId)).toEqual(before)
    } finally { lane.dispose() }
  })

  it('S11 independent alias-free edits on another shot preserve the manual row', async () => {
    const lane = guardedDraft()
    try {
      const id = await lane.create()
      byHand(id, { prompt: '第一镜保留' })
      lane.nextTurn()
      const reply = await lane.edit(id, { shotId: 'shot-2', prompt: '改第二镜' })
      expect(reply, reply.text).toMatchObject({ ok: true })
      expect(planOf(id).shots.map(s => s.prompt)).toEqual(['第一镜保留', '改第二镜'])
    } finally { lane.dispose() }
  })
})
describe('Canvas drafts have a current operation and may have a hand-edited landed node', () => {
  const hand = '她的袖口绣着一株野菊花'
  const old = '阿桥跑进巷子'
  const edit = (prompt: string) => ({ shotId: 'shot-1', prompt })
  const graph = () => useGenerationCanvasStore.getState()

  it.each(['reordered', 'unchanged', 'alias', 'empty'])('R311 ordered canvas references %s', async scenario => {
    const lane = guardedDraft(undefined, true, undefined, true)
    graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    lane.modelInput()
    try {
      const assets = scenario === 'empty' ? [] : scenario === 'alias' ? ['asset-a'] : ['asset-a', 'asset-b']
      const added = await lane.call('add_shots', { media: 'image', model: img, shots: [{ prompt: old, title: old, references: assets }] })
      expect(added, added.text).toMatchObject({ ok: true })
      const id = lane.operations.canvasShots!(binding.projectId, [])[0].operationId
      const read = async () => (await lane.operations.read(binding.projectId, id))!.shots![0].candidate
      const candidate = await read()
      const urls = assets.map(asset => 'nomi-local://asset/project-1/private/' + asset + '.png')
      const current = scenario === 'reordered' ? [...urls].reverse() : urls
      const node = graph().addNode({ kind: 'image', title: old })
      graph().updateNode(node.id, { prompt: old, meta: { ...node.meta, productionRunId: id, productionShotId: 'shot-1',
        productionCandidateRevision: candidate.revision, modelVendor: 'apimart', modelKey: 'gpt-image-2', referenceImageUrls: current,
        ...intentStampMeta({ candidate: { candidateId: candidate.candidateId, revision: candidate.revision,
          references: urls.map(url => ({ url, kind: 'image' })) } }) } })
      if (scenario === 'alias') {
        const result = await lane.edit(id, { shotId: 'shot-1', title: '月台', references: ['version-a'] })
        expect(result, result.text).toMatchObject({ ok: true })
        expect((await read()).references).toEqual(candidate.references)
        expect(result.text).toContain('references=1')
        expect(result.text).toContain('changed=shot-1 [title]')
        const same = await lane.edit(id, { shotId: 'shot-1', references: ['version-a'] })
        expect(same, same.text).toMatchObject({ ok: true })
        expect(same.text).not.toContain('changed=')
        return
      }
      const change = () => lane.edit(id, { shotId: 'shot-1', references: ['asset-c'] })
      if (scenario === 'reordered') {
        const blocked = await change()
        expect(blocked, blocked.text).toMatchObject({ ok: false })
        expect(blocked.text).not.toMatch(/nomi-local|private|asset-[ab]|contentHash|\.png/)
        expect(blocked.text).toContain(JSON.stringify(current.map(fieldStamp)))
        expect((await read()).references).toEqual(candidate.references)
        const retry = await change()
        expect(retry.ok).toBe(false)
        expect((await read()).revision).toBe(candidate.revision)
        lane.modelInput(retry.text)
      }
      let checked: unknown
      const { patch } = lane.operations
      lane.operations.patch = (...args) => {
        const verify = args[7]!
        args[7] = latest => { const result = verify(latest); checked = result; return result }
        return patch(...args)
      }
      const result = await change()
      expect(result, result.text).toMatchObject({ ok: true })
      expect(checked).toMatchObject({ nodeId: node.id, fields: { references: fieldStamp(current) } })
      expect((await read()).references).toMatchObject([{ assetId: 'asset-c' }])
    } finally {
      lane.dispose()
      graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    }
  })

  for (const landed of [false, true]) {
    it(landed ? 'S13 reads the bound node, not the old operation or an identically named node'
      : 'S12 protects the stored canvas draft when its owner has changed the prompt', async () => {
      const lane = guardedDraft(undefined, true)
      graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
      try {
        const id = await lane.create()
        const prompts = async () => (await lane.operations.read(binding.projectId, id))!.shots!.map(row => row.candidate.prompt)
        expect(await prompts()).toEqual([old, '停在门外'])
        if (landed) {
          for (const run of ['another', id]) {
            const node = graph().addNode({ kind: 'image', title: old })
            graph().updateNode(node.id, { prompt: run === id ? hand : '另一个项目中的同名镜头',
              meta: { ...node.meta, productionRunId: run, productionShotId: 'shot-1' } })
          }
        } else await lane.operations.patch(binding.projectId, id, { prompt: hand }, '2026-10-05T00:00:00.000Z', 'shot-1')
        const before = await prompts()
        const refused = await lane.edit(id, { shotId: 'shot-2', prompt: '散场' }, edit('夜里，' + old))
        expect(await prompts()).toEqual(before)
        expect(refused.ok).toBe(false)
        expect(refused.text).toContain(hand)
        expect(refused.text).not.toContain('另一个项目中的同名镜头')
        expect(await lane.edit(id, edit('夜里，' + hand))).toMatchObject({ ok: true })
        expect(await prompts()).toEqual(['夜里，' + hand, '停在门外'])
      } finally {
        lane.dispose()
        graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
      }
    })
  }

  for (const landed of [false, true]) {
    it(landed ? 'S16 a stale canvas mirror cannot override a new operation value at commit'
      : 'S15 the final store verifies the shot again when another writer arrives after preflight', async () => {
      const lane = guardedDraft(undefined, true)
      graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
      try {
        const id = await lane.create()
        if (landed) {
          const node = graph().addNode({ kind: 'image', title: old })
          graph().updateNode(node.id, { prompt: old, meta: { ...node.meta, productionRunId: id, productionShotId: 'shot-1' } })
        }
        const { patch } = lane.operations
        lane.operations.patch = (...args) => {
          lane.operations.patch = patch
          patch(binding.projectId, id, { prompt: hand }, '2026-10-05T00:00:00.000Z', 'shot-1')
          return patch(...args)
        }
        const result = await lane.edit(id, edit('夜里，' + old))
        expect((await lane.operations.read(binding.projectId, id))!.shots![0].candidate.prompt).toBe(hand)
        expect(result.ok).toBe(false)
        expect(result.text).toContain(hand)
      } finally {
        lane.dispose()
        graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
      }
    })
  }

  // 重开以后没有记忆 ≠ 有人改过。全拦 → 第 1 条红；不看就写 → 两条都红。
  for (const hasHand of [false, true]) {
    it(hasHand ? 'S27 after reopening, a stale call first shows the hand edit and writes nothing'
      : 'S28 after reopening, an untouched shot is shown once as an ordinary result, then written', async () => {
      const lane = guardedDraft(undefined, true)
      try {
        lane.modelInput()
        const id = await lane.create()
        const prompts = async () => (await lane.operations.read(binding.projectId, id))!.shots!.map(row => row.candidate.prompt)
        if (hasHand) await lane.operations.patch(binding.projectId, id, { prompt: hand }, '2026-10-05T00:00:00.000Z', 'shot-1')
        const before = await prompts()
        lane.modelInput(undefined, 'reopened')
        const first = await lane.edit(id, edit('夜里，' + old))
        expect(first, first.text).toMatchObject({ ok: true })
        expect(first.text).toContain('You have not seen this yet, so nothing was changed.')
        expect(first.text).toContain(before[0])
        expect(await prompts()).toEqual(before)
        lane.modelInput(first.text, 'reopened')
        const second = await lane.edit(id, edit('夜里，' + before[0]))
        expect(second, second.text).toMatchObject({ ok: true })
        expect((await prompts())[0]).toBe('夜里，' + before[0])
      } finally { lane.dispose() }
    })
  }

  it('S24 applying a normalized patch to a newer candidate keeps a concurrent change to a different setting', async () => {
    const memory = createSeenWriteMemory({ ...binding, sessionId: 'thread' })
    const operationId = 'canvas-draft'
    const candidate: PlanCandidate = { candidateId: 'flat-one', revision: 1, moduleId: 'generation.single-shot', providerId: 'apimart',
      modelId: 'video-model', mode: 'text-to-video', prompt: old, parameters: { aspect_ratio: '16:9' }, references: [] }
    memory.delivered([{ target: ['draft', operationId, candidate.candidateId], field: 'prompt', coverage: 'full', stamp: fieldStamp(old) }])
    const latest = { ...candidate, revision: 2, parameters: { aspect_ratio: '9:16' } }
    const result = await executeCanvasPlanPatchBatch({
      operationId, projectId: binding.projectId, current: { operationId, candidate }, registry,
      now: () => '2026-10-05T00:00:00.000Z', resolvePatchReferences: () => [], editReader: { ...memory, show: vi.fn() },
      params: { patch: { prompt: '夜色', parameters: {} } },
      applyPatch(patch, _now, _id, _envelope, verify) {
        verify!({ operationId, candidate: latest })
        return { operationId, candidate: { ...latest, ...patch } }
      },
    })
    expect(result.operation).toMatchObject({ candidate: { prompt: '夜色', parameters: { aspect_ratio: '9:16' } } })
    expect(result.editedShots).toMatchObject([{ shotId: 'flat-one', changedFields: ['prompt'] }])
  })

  it('Q08 only the checked fields of the addressed node travel from preflight to the patch owner', async () => {
    const lane = guardedDraft(undefined, true)
    graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    try {
      const id = await lane.create()
      const node = graph().addNode({ kind: 'image', title: old })
      graph().updateNode(node.id, { prompt: hand, meta: { ...node.meta,
        productionRunId: id, productionShotId: 'shot-1', productionCandidateRevision: 1, privateNote: 'unsent' } })
      const retry = edit('夜里，' + hand)
      const stale = await lane.edit(id, retry)
      expect(stale.ok).toBe(false)
      expect(stale.text).toContain(hand)
      const { patch } = lane.operations
      let seen: unknown
      lane.operations.patch = (...args) => {
        const verify = args[7]!
        args[7] = latest => {
          const checked = verify(latest)
          seen = checked
          return checked
        }
        return patch(...args)
      }
      expect(await lane.edit(id, retry)).toMatchObject({ ok: true })
      expect(seen).toMatchObject({ nodeId: node.id, shotId: 'shot-1', prior: 1, fields: { prompt: fieldStamp(hand) } })
      expect(JSON.stringify(seen)).not.toMatch(/unsent|野菊花|阿桥跑进巷子/)
    } finally {
      lane.dispose()
      graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    }
  })

  it('S26 a pre-queue model choice requires a delivered correction and passes one selection stamp to the queue', async () => {
    const lane = guardedDraft(undefined, true)
    graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    lane.modelInput()
    try {
      const id = await lane.create()
      const node = graph().addNode({ kind: 'image', title: old })
      graph().updateNode(node.id, { prompt: old, meta: { ...node.meta, productionRunId: id, productionShotId: 'shot-1',
        productionCandidateRevision: 1, modelVendor: 'other', modelKey: 'gpt-image-2', modelLabel: 'private-label' } })
      const change = () => lane.edit(id, { shotId: 'shot-1', model: 'z-image-turbo@apimart' })
      const first = await change()
      expect(first.ok).toBe(false)
      expect(first.text).toContain('other')
      expect(first.text).not.toContain('private-label')
      const blocked = await change()
      expect(blocked.ok).toBe(false)
      lane.modelInput(blocked.text)
      let checked: unknown
      const { patch } = lane.operations
      lane.operations.patch = (...args) => {
        const verify = args[7]!
        args[7] = latest => {
          const edit = verify(latest)
          checked = edit
          return edit
        }
        return patch(...args)
      }
      expect(await change()).toMatchObject({ ok: true })
      expect(checked).toMatchObject({ nodeId: node.id, prior: 1, fields: { model: expect.stringMatching(/^sha256-/) } })
      expect(JSON.stringify(checked)).not.toMatch(/other|private-label|gpt-image-2/)
      expect((await lane.operations.read(binding.projectId, id))!.shots![0].candidate.modelId).toBe('z-image-turbo')
    } finally {
      lane.dispose()
      graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    }
  })

  it('S20 an automatic shot label change cannot erase the title an artist typed on the bound node', async () => {
    const lane = guardedDraft(undefined, true)
    graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    try {
      const id = await lane.create()
      const title = '主角入巷，左袖露出野菊'
      const node = graph().addNode({ kind: 'image', title })
      graph().updateNode(node.id, { prompt: old, meta: { ...node.meta, productionRunId: id, productionShotId: 'shot-1' } })
      const reply = await lane.edit(id, edit('夜里，' + old))
      expect(reply, reply.text).toMatchObject({ ok: true })
      expect((await lane.operations.read(binding.projectId, id))!.shots![0].candidate.prompt).toBe('夜里，' + old)
      expect(graph().nodes.find(n => n.id === node.id)?.title).toBe(title)
    } finally {
      lane.dispose()
      graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    }
  })

  it('原稿有、新稿没有 · 混改只报未保留的镜和字段，另一镜手改不串入回执', async () => {
    let placed = false
    const lane = guardedDraft(undefined, true, undefined, false, false, async () => placed ? {
      state: 'placed', shotCount: 2, nodes: [{ shotId: 'shot-1', nodeId: 'one' }, { shotId: 'shot-2', nodeId: 'two' }],
      editEffects: [
        { effect: 'kept', shotId: 'shot-1', nodeId: 'one', fields: ['parameters.duration'] },
        { effect: 'kept', shotId: 'shot-2', nodeId: 'two', fields: ['prompt'] },
      ],
    } : undefined)
    graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    try {
      const id = await lane.create()
      placed = true
      const saved = await lane.edit(id, edit('暗巷亮灯'), { shotId: 'shot-2', prompt: '灯灭了' })
      expect(saved, saved.text).toMatchObject({ ok: true })
      expect(saved.text).toContain('kept')
      expect(saved.text).toContain('shot-1 prompt 原稿有、新稿没有 ["阿桥跑进巷子"]')
      expect(saved.text).not.toMatch(/停在门外|shot-2 prompt 原稿有、新稿没有/)
    } finally {
      lane.dispose()
      graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    }
  })

  it('原稿有、新稿没有 · 按句对照画布稿，时间和景别标签不猜人名，保留英文空格', async () => {
    const lane = guardedDraft(undefined, true)
    graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    try {
      const id = await lane.create()
      const prior = '0-3秒：镜头缓慢推近，雨夜街道\n前景：红伞。林夏：这张小票是谁的？Say  it again.'
      expect(await lane.edit(id, edit(prior))).toMatchObject({ ok: true })
      const after = '林夏：红伞在前。雨夜街道，镜头缓慢推近。'
      const saved = await lane.edit(id, edit(after))
      expect(saved, saved.text).toMatchObject({ ok: true })
      expect((await lane.operations.read(binding.projectId, id))!.shots![0].candidate.prompt).toBe(after)
      expect(saved.text).toContain('shot-1 prompt 原稿有、新稿没有 ' + JSON.stringify(['0-3秒：', '前景：', '这张小票是谁的', 'Say  it again']))
      expect(saved.text).not.toMatch(/name (0-3秒|前景)|dialogue |onScreenText /)
      const reordered = await lane.edit(id, edit('镜头缓慢推近，雨夜 街道。林夏：红伞在前。'))
      expect(reordered, reordered.text).toMatchObject({ ok: true })
      expect(reordered.text).not.toContain('原稿有、新稿没有')
    } finally {
      lane.dispose()
      graph().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    }
  })

  it('S14 three edits to a new operation do not open unseen cells on another shot', async () => {
    const lane = guardedDraft(undefined, true)
    try {
      const id = await lane.create()
      await lane.operations.patch(binding.projectId, id, { prompt: hand }, '2026-10-05T00:00:00.000Z', 'shot-2')
      for (const prompt of ['早餐', '午休', '夜里']) {
        const reply = await lane.edit(id, edit(prompt))
        expect(reply, reply.text).toMatchObject({ ok: true })
      }
      expect((await lane.edit(id, { shotId: 'shot-2', prompt: '旧的' })).ok).toBe(false)
      expect((await lane.operations.read(binding.projectId, id))!.shots!.map(row => row.candidate.prompt)).toEqual(['夜里', hand])
    } finally { lane.dispose() }
  })
})
