// 起草意图落到节点之后怎么跟着 Agent 改稿走（D2 第③步）：节点是唯一 owner，Agent 改稿只写它真改了的那几样，
// 用户在节点上改过、Agent 没碰的不动；起草钉住的参考落到节点上。走真 `materializeShots`（首次落地经 create_canvas_nodes
// 写边界，改稿经 landedShotIntent），模型清单用真档案。
//
// 反例（这一类会从哪回来）：有人把「整份重绑」加回来（档案默认 ⊕ 候选盖节点，2026-10-22 落地默认值核查）→ 第 1、2 条红；
// 落地线不带参考 / 渲染层不摆参考（2026-10-22 落地默认值核查）→ 第 5、6 条红。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCanvasLandingHost } from '../../../electron/productionRun/canvasLandingHost'
import type { ProductionRun } from '../../../electron/productionRun/productionRunTypes'
import { describeDraftCanvasLanding, summarizeDraftedShotsForModel, writtenDraftFields, WRITTEN_DRAFT_FIELDS,
  type CanvasLandingEdit } from '../../../electron/shared/agentLane/draftCanvasLanding'
import { checkDraftRows, createSeenWriteMemory, landedCells, stamp } from '../../../electron/shared/agentCapabilities/seenWrite'
import { admitAuthoredDurationWithAdjustment, settingReceipt } from '../../../electron/capabilityCore/generationAuthoredSettings'
import { landedDraftReceipt } from '../../../electron/capabilityCore/generationPlanPatch'
import { applyPickedNodeModel } from '../generationCanvas/nodes/buildNodeModelChangePatch'
import { nodeModelSelection } from '../../../electron/shared/canvas/plannedNodeMeta'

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
      { value: 'doubao-seedance-2.5', label: 'Seedance 2.5', vendor: 'apimart', kind: 'video', meta: { archetypeId: 'seedance-2.5-apimart' } },
      { value: 'agnes-video-2.5', label: 'Agnes Video 2.5', vendor: 'agnes', kind: 'video', meta: { archetypeId: 'agnes-video-2.5' } },
    ])),
  }
})

import { listAvailableModelsForAgent } from '../generationCanvas/agent/availableModels'
import { materializeShots, type MaterializeShotInput } from './multiShotCanvasLanding'
import { landedNodeLive } from './landedShotIntent'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { resetClientIdRegistry } from '../generationCanvas/agent/clientIdRegistry'
import { archetypeForNode } from '../generationCanvas/agent/referenceEdgeCapability'
import { parameterControlChangePatch } from '../generationCanvas/nodes/controls/parameterControlModel'
import { readReferenceList } from '../generationCanvas/nodes/controls/referenceList'
import { resolveParameterReferenceAssignments } from '../generationCanvas/model/parameterReferenceSlots'
import { applyHumanModeChoice } from '../generationCanvas/nodes/controls/archetypeMeta'
import { resolveReferenceRowSlots } from '../generationCanvas/nodes/controls/referenceRowSlots'
import { assignSlotSource, frameSwapControl, type ReferenceWriteContext } from '../generationCanvas/nodes/controls/referenceWrites'
import { resolveReferenceSlots } from '../generationCanvas/runner/referenceSlots'
import { ASPECT_EXPLICIT_META_KEY } from '../../../electron/shared/canvas/aspectExplicit'
import { nodeAspectRatioValue } from '../generationCanvas/nodes/aspectRatio'
import { CANDIDATE_META_KEYS } from '../generationCanvas/agent/candidateNodeMeta'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { LandedShotCandidate } from '../../../electron/shared/canvas/materializeShotCandidate'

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

  async function whileLoadingModels(mutate: () => unknown) {
    const entries = await listAvailableModelsForAgent()
    vi.mocked(listAvailableModelsForAgent).mockImplementationOnce(async () => {
      await mutate()
      return entries
    })
  }

  it('R01 等模型清单时用户改了提示词，标题仍落地，重放也不抹去手改', async () => {
    await land([shot(1)])
    const node = landedNode()
    expect(node.prompt).toBe('雨夜街口')
    const prompt = '用户在读模型期间写下：她左手有纱布'
    const title = '夜景'
    await whileLoadingModels(() => {
      useGenerationCanvasStore.getState().updateNode(node.id, { prompt })
      expect(landedNode().prompt).toBe(prompt)
    })
    const revision = shot(2, {}, { prompt: '夜里的阿桥', title })
    await land([revision])
    expect(landedNode()).toMatchObject({ id: node.id, prompt, title })
    expect(metaOf(landedNode())[CANDIDATE_META_KEYS.candidateRevision]).toBe(2)
    await land([revision])
    expect(landedNode().prompt).toBe(prompt)
    await land([shot(3, {}, { prompt: '开场她看向窗外', title })])
    expect(landedNode().prompt).toBe('开场她看向窗外')
  })

  it('R02 仅保留手改的标题，另一张同名卡和本卡提示词都可以继续写', async () => {
    const another = { shotId: 'shot-2' }
    await land([shot(1), shot(1, {}, another)])
    const { id } = landedNode()
    const title = '手改标题'
    await whileLoadingModels(() => useGenerationCanvasStore.getState().updateNode(id, { title }))
    await land([shot(2, {}, { title: '站台', prompt: '车到了' }),
      shot(2, {}, { ...another, title: '站台', prompt: '她下车了' })])
    const nodes = useGenerationCanvasStore.getState().nodes
    expect(nodes.find(n => n.id === id)).toMatchObject({ title, prompt: '车到了' })
    expect(nodes.find(n => n.id !== id)).toMatchObject({ title: '站台', prompt: '她下车了' })
  })

  it('R03 只保留等待时手改的参数，其余参数正常更新', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    await whileLoadingModels(() => userSets('duration', 12))
    await land([shot(2, { parameters: { duration: 8, resolution: '1080p' } })])
    expect(metaOf(landedNode())).toMatchObject({ duration: 12, resolution: '1080p' })
  })

  it('R04 更高候选版本先落地，迟到的旧版本不能退回节点和版本号', async () => {
    await land([shot(1)])
    await whileLoadingModels(() => land([shot(3, {}, { prompt: '第三版', title: '天明' })]))
    await land([shot(2, {}, { prompt: '第二版', title: '入夜' })])
    expect(landedNode()).toMatchObject({ prompt: '第三版', title: '天明' })
    expect(metaOf(landedNode())[CANDIDATE_META_KEYS.candidateRevision]).toBe(3)
  })

  it('R05 项目已打开时，投影调用返回后立刻写的内容也要保留', async () => {
    await land([shot(1)])
    const { id } = landedNode()
    const pending = land([shot(2, {}, { prompt: '列车', title: '新镜' })])
    useGenerationCanvasStore.getState().updateNode(id, { prompt: '她的纱布' })
    await pending
    expect(landedNode()).toMatchObject({ prompt: '她的纱布', title: '新镜' })
  })

  it('R06 用户只改动另一张卡，改稿的原卡仍完整落地', async () => {
    await land([shot(1), shot(1, {}, { shotId: 'shot-2' })])
    const { id } = landedNode()
    const other = useGenerationCanvasStore.getState().nodes.find(n => n.id !== id)!
    await whileLoadingModels(() => useGenerationCanvasStore.getState().updateNode(other.id, { prompt: '在月台等车' }))
    await land([shot(2, {}, { prompt: '人群', title: '终点站' })])
    expect(landedNode()).toMatchObject({ prompt: '人群', title: '终点站' })
    expect(useGenerationCanvasStore.getState().nodes.find(n => n.id === other.id)?.prompt).toBe('在月台等车')
  })

  it('R07 较早的自写在等待时先落，后一次自写仍更新同一张卡', async () => {
    await land([shot(1)])
    await whileLoadingModels(() => land([shot(2, { parameters: { duration: 8 } }, { prompt: '第二版' })]))
    await land([shot(3, { parameters: { duration: 10 } }, { prompt: '第三版' })])
    expect(landedNode().prompt).toBe('第三版')
    expect(metaOf(landedNode())).toMatchObject({ duration: 10, [CANDIDATE_META_KEYS.candidateRevision]: 3 })
  })

  it('R08 旧节点换了归属，即使节点 id 没变也不再是目标', async () => {
    await land([shot(1)])
    await whileLoadingModels(() => userSets('materializationOperationId', 'canvas-landing:another-run'))
    await land([shot(2, {}, { prompt: '误投', title: '另一场' })])
    const [live] = useGenerationCanvasStore.getState().nodes
    expect(live).toMatchObject({ prompt: '雨夜街口', title: '镜头 1' })
    expect(metaOf(live!)[CANDIDATE_META_KEYS.candidateRevision]).toBe(1)
  })

  function pendingHost(single = false, switchModel: boolean | 'magi-2' = false) {
    const defaultsOnly = switchModel === 'magi-2'
    const pid = 'project-a'
    const runId = 'run-intent'
    const now = '2026-09-25T00:00:00.000Z'
    let revision = 1
    let block: (() => void) | undefined
    const readRun = (): ProductionRun => {
      const candidate = {
        candidateId: single ? 'shot-1' : 'candidate-1', revision, moduleId: 'm', providerId: 'kie', modelId: 'bytedance/seedance-2',
        mode: 'text_to_video', modeId: 't2v', prompt: defaultsOnly || revision === 1 ? '雨夜街口' : '夜里的阿桥',
        parameters: defaultsOnly ? {} : { duration: revision === 1 ? 5 : 8 }, references: [],
        ...(switchModel && revision > 1 ? { providerId: 'apimart', modelId: defaultsOnly ? 'magi-2' : 'kling-v3' } : {}),
      }
      return {
        schemaVersion: 1, projectId: pid, runId, revision, status: 'running', stageId: 'generate',
        playbook: { name: 'generation.single-shot', version: '1.0.0' }, origin: { host: 'nomi' },
        policy: { trustedHosts: [], allowedProviders: [], allowedModels: [], maxSpend: null, maxAttemptsPerJob: 1, minimizeUploads: true },
        budget: { currency: 'CNY', authorized: 0, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 },
        planVersion: 1, snapshotCursor: 0, stages: [], gates: [], jobs: [], artifacts: [], createdAt: now, updatedAt: now,
        generationPlan: {
          operationId: runId, state: 'draft', candidate, updatedAt: now,
          ...(single ? { nodeId: landedNode().id } : {
            shots: [{ shotId: 'shot-1', title: defaultsOnly || revision === 1 ? '镜头 1' : '夜景', candidate, nodeId: landedNode().id, updatedAt: now }],
          }),
        },
      }
    }
    const requests = vi.fn(async (_op: string, raw: unknown) => {
      const result = await materializeShots(raw as Parameters<typeof materializeShots>[0])
      if (revision === 1) await new Promise<void>(resolve => { block = resolve })
      return result
    })
    const host = createCanvasLandingHost({
      readRun, requestRenderer: requests, isProjectOpen: () => true, command: async () => undefined, resolveProjectRoot: () => null,
    })
    return {
      requests,
      async holdFirst() {
        host.landDraftOnCanvas(pid, runId)
        await vi.waitFor(() => expect(block).toBeDefined())
      },
      queue(edit?: CanvasLandingEdit) {
        revision = 2
        host.landDraftOnCanvas(pid, runId, edit)
      },
      async finish() {
        block?.()
        const landing = await host.draftLandingOutcome(pid, runId)
        return { operation: readRun().generationPlan, canvasLanding: landing }
      },
    }
  }

  describe('E135 首尾帧完全来自连线', () => {
    const C = 'nomi-local://asset/project-a/assets/ref-c.png'
    const D = 'nomi-local://asset/project-a/assets/ref-d.png'
    const graph = useGenerationCanvasStore.getState
    function pair(first: string, last: string): Partial<LandedShotCandidate> {
      return { mode: 'image_to_video', modeId: 'firstlast', references: [
        { url: first, kind: 'image', role: 'first_frame' },
        { url: last, kind: 'image', role: 'last_frame' },
      ] }
    }

    function frames() {
      const node = landedNode()
      const { nodes, edges } = graph()
      expect(readReferenceList(node.meta)).toEqual([])
      return resolveReferenceSlots(node, nodes, edges).flatMap(slot => slot.fills.map(({ origin, url }) => [
        slot.slotKind, url, origin.type === 'edge' ? origin.sourceNodeId : origin.type,
      ]))
    }

    async function openFrames(plain = false) {
      const sources = new Map([REF_A, REF_B, C, D].map((url, i) => {
        const source = graph().addNode({ kind: 'image', title: String(i) })
        graph().addNodeResult(source.id, { id: 'image-' + i, type: 'image', url, createdAt: i + 1 })
        return [url, source.id] as const
      }))
      const expected = (first: string, last: string) => [
        ['first_frame', first, sources.get(first)], ['last_frame', last, sources.get(last)],
      ]
      const candidate = pair(REF_A, REF_B)
      if (plain) candidate.references = [REF_A, REF_B].map(url => ({ url, kind: 'image' }))
      const initial = await land([shot(1, candidate)])
      if (plain) {
        // 未指定用途的图可自动落到全能参考，先用参数栏的写口选定首尾帧再对调。
        const target = landedNode()
        graph().updateNode(target.id, { meta: applyHumanModeChoice(metaOf(target), archetypeForNode(target)!, 'firstlast') })
      }
      expect(frames()).toEqual(expected(REF_A, REF_B))
      const node = landedNode()
      const { mode, imageUrlSlots } = resolveReferenceRowSlots({
        node, graph: graph(), isVideoLike: true, model: null, imageCatalogConfig: null, frameLabels: { first: '首帧', last: '尾帧' },
      })
      expect(imageUrlSlots.map(slot => slot.group)).toEqual(['first_frame', 'last_frame'])
      const ctx: ReferenceWriteContext = {
        node, archMode: mode, getImageUrlSlots: () => imageUrlSlots,
        latestNode: id => graph().nodes.find(item => item.id === id),
        updateNode: graph().updateNode, getLatestMeta: () => metaOf(landedNode()), updateMeta: vi.fn(),
        storeConnectNodes: graph().connectNodes, storeDisconnectEdge: graph().disconnectEdge, closeSlot: vi.fn(), feedback: vi.fn(),
      }
      const assignments = resolveParameterReferenceAssignments(node, graph().nodes, graph().edges, imageUrlSlots)
      const swap = () => {
        const button = frameSwapControl(ctx, imageUrlSlots, {}, slot => assignments.find(a => a.slot.key === slot.key)?.edge?.source)
        expect(button?.blocked).toBe(false)
        button!.swap()
        expect(frames()).toEqual(expected(REF_B, REF_A))
      }
      const repeat = () => {
        assignSlotSource(ctx, imageUrlSlots[1]!, sources.get(REF_A)!)
        expect(frames()).toEqual(expected(REF_A, REF_A))
      }
      const target = ['draft', 'run-intent', 'shot-1'] as const
      const memory = createSeenWriteMemory({ immutableProjectUuid: 'p', projectGeneration: 1, sessionId: 's' })
      const before = { references: candidate.references!.map(stamp) }
      const after = { references: pair(C, D).references!.map(stamp) }
      memory.delivered(initial.wrote!.flatMap(entry => landedCells(target, before, entry)))
      const check = () => checkDraftRows([{ target, before, after, live: landedNodeLive(landedNode(), []) }], memory.capture([target]))
      const checked = (titleOnly = false): CanvasLandingEdit => {
        const live = landedNodeLive(landedNode(), [])
        return { nodeId: node.id, shotId: 'shot-1', prior: 1, revision: 2,
          fields: titleOnly ? { title: stamp(live.title) } : { references: live.referenceListStamp as string } }
      }
      return { expected, swap, repeat, check, checked, memory }
    }

    it.each([false, true])('核对前对调，旧读据须刷新，交付现状后仍能换图，省略角色=%s', async plain => {
      const f = await openFrames(plain)
      f.swap()
      const result = f.check()
      expect(result.status).toBe('changed')
      if (result.status !== 'changed') return
      expect(result.feedback.unseenOnly).toBe(false)
      expect(result.feedback.now).not.toContain('nomi-local')
      f.memory.delivered(result.feedback.fields)
      expect(f.check().status).toBe('ready')
      await land([shot(2, pair(C, D), { checked: f.checked() })])
      expect(frames()).toEqual(f.expected(C, D))
    })

    it('同一张画布图作首帧和尾帧，两个角色都要落地', async () => {
      const source = graph().addNode({ kind: 'image', title: '起止帧' })
      graph().addNodeResult(source.id, { id: 'still', type: 'image', url: REF_A, createdAt: 1 })
      await land([shot(1, pair(REF_A, REF_A))])
      expect(frames()).toEqual([['first_frame', REF_A, source.id], ['last_frame', REF_A, source.id]])
    })

    it.each(['untouched', 'queue', 'catalog', 'same-source', 'title'])('%s 核对后只写仍然匹配的格子', async phase => {
      const f = await openFrames()
      expect(f.check().status).toBe('ready')
      const titleOnly = phase === 'title'
      const checked = f.checked(titleOnly)
      const revision = shot(2, titleOnly ? pair(REF_A, REF_B) : pair(C, D), { checked, title: '月台' })
      if (phase === 'queue') f.swap()
      if (phase === 'catalog' || titleOnly) await whileLoadingModels(f.swap)
      if (phase === 'same-source') await whileLoadingModels(f.repeat)
      const result = await land([revision])
      const wanted = phase === 'untouched' ? f.expected(C, D) : f.expected(phase === 'same-source' ? REF_A : REF_B, REF_A)
      expect(landedNode()).toMatchObject({ id: checked.nodeId, title: '月台' })
      if (titleOnly) {
        const summary = summarizeDraftedShotsForModel({
          operation: { shots: [{ shotId: 'shot-1', candidate: { providerId: revision.candidate!.vendor,
            modelId: revision.candidate!.modelKey, modeId: revision.candidate!.modeId, references: revision.candidate!.references } }] },
          canvasLanding: { state: 'placed', nodes: result.bindings, shotCount: 1, editEffects: result.editEffects, edges: [] },
          editedShots: [{ shotId: 'shot-1', changedFields: ['title'] }],
        })
        expect(summary).toContain('changed=shot-1 [title]')
        expect(summary).toContain('references=2')
        expect(summary).not.toContain('nomi-local')
      }
      expect.soft(frames()).toEqual(wanted)
      const kept = result.editEffects?.find(edit => edit.effect === 'kept' && edit.fields?.includes('references'))
      if (phase === 'untouched') expect(kept).toBeUndefined()
      else {
        expect.soft(kept).toMatchObject({ shotId: 'shot-1', referenceCount: 2 })
        expect(result.wrote?.[0]?.fields).not.toContain('references')
      }
    })
  })

  it.each([
    { phase: 'picked', initial: undefined, picked: 12, next: undefined, expected: 12, kept: true },
    { phase: 'explicit', initial: undefined, picked: undefined, next: 12, expected: 12, kept: false },
    { phase: 'incompatible', initial: undefined, picked: 20, next: undefined, expected: 5, kept: false },
    { phase: 'carried', initial: 8, picked: 12, next: 8, expected: 12, kept: true },
    { phase: 'explicit-edit', initial: 8, picked: 12, next: 10, expected: 10, kept: false },
    { phase: 'explicit-reset', initial: 8, picked: 12, next: undefined, expected: 5, kept: false },
  ])('D135 $phase 换型号时核对前的手选时长按新档案准入', async ({ phase, initial, picked, next, expected, kept }) => {
    const magi = { vendor: 'apimart', modelKey: 'magi-2' }
    const reverse = phase === 'incompatible'
    const from = reverse ? magi : {}
    await land([shot(1, initial === undefined ? from : { ...from, parameters: { duration: initial } })])
    expect(landedNode().meta?.duration).toBe(initial ?? 5)
    if (picked !== undefined) userSets('duration', picked)
    const node = landedNode()
    const duration = landedNodeLive(node, [])['parameters.duration']
    expect(duration).toBe(picked ?? initial ?? 5)
    // 换型核对带上现场值。两版候选都写 8 时，第二版只沿用旧稿，没有点名修改时长。
    const fields = { model: nodeModelSelection(node.meta).modelStamp, 'parameters.duration': stamp(duration) }
    const result = await land([shot(2, {
      ...(reverse ? {} : magi), parameters: next === undefined ? {} : { duration: next },
    }, { checked: { nodeId: node.id, shotId: 'shot-1', prior: 1, revision: 2, fields } })])
    expect(landedNode()).toMatchObject({ id: node.id, meta: {
      modelKey: reverse ? 'bytedance/seedance-2' : magi.modelKey, duration: expected,
    } })
    const retained = result.editEffects?.some(effect => effect.effect === 'kept' && effect.fields?.includes('parameters.duration'))
    expect(retained ?? false).toBe(kept)
    const write = result.wrote![0]
    expect(write.fields.includes('parameters.duration')).toBe(!kept)
    if (kept) expect(Object.hasOwn(write.live, 'parameters.duration')).toBe(false)
    else expect(write.live['parameters.duration']).toBe(expected)
  })

  it.each(['untouched', 'queue', 'catalog'])('E135 %s 只换模型，隐式默认值不能盖掉手选时长', async phase => {
    await land([shot(1)])
    const node = landedNode()
    expect(node.meta?.duration).toBe(5)
    const host = pendingHost(false, 'magi-2')
    await host.holdFirst()
    host.queue({ nodeId: node.id, shotId: 'shot-1', revision: 2, prior: 1, fields: { model: nodeModelSelection(node.meta).modelStamp } })
    const pick = () => {
      userSets('duration', 12)
      expect(landedNode().meta?.duration).toBe(12)
    }
    if (phase === 'queue') pick()
    if (phase === 'catalog') await whileLoadingModels(pick)
    expect(host.requests).toHaveBeenCalledTimes(1)
    const result = await host.finish()
    expect(host.requests).toHaveBeenCalledTimes(2)
    expect(landedNode()).toMatchObject({ id: node.id, meta: { modelKey: 'magi-2' } })
    if (phase === 'untouched') {
      expect(landedNode().meta?.duration).toBe(5)
      await land([shot(3, { vendor: 'apimart', modelKey: 'magi-2', parameters: { duration: 8 } })])
      expect(landedNode().meta?.duration).toBe(8)
    } else {
      expect.soft(landedNode().meta?.duration).toBe(12)
      expect(result.canvasLanding).toMatchObject({ editEffects: [expect.objectContaining({
        effect: 'kept', fields: expect.arrayContaining(['parameters.duration']),
      })] })
    }
  })

  it.each([false, true])('E135-reset 重置显式 5 秒后再写 8 秒，重置期间手改=%s', async edited => {
    const target = ['draft', 'run-intent', 'shot-1'] as const
    const memory = createSeenWriteMemory({ immutableProjectUuid: 'p', projectGeneration: 1, sessionId: 's' })
    const first = await land([shot(1, { parameters: { duration: 5 } })])
    const before = { parameters: { duration: 5 } }
    const reset = { parameters: {} }
    memory.delivered(first.wrote!.flatMap(entry => landedCells(target, before, entry)))
    const check = (from: object, to: object) => checkDraftRows([{ target, before: from, after: to,
      live: landedNodeLive(landedNode(), ['duration']) }], memory.capture([target]))
    const clear = check(before, reset)
    expect(clear.status).toBe('ready')
    if (clear.status !== 'ready') return
    if (edited) await whileLoadingModels(() => userSets('duration', 12))
    const second = await land([shot(2, reset, { checked: { nodeId: landedNode().id, shotId: 'shot-1', prior: 1, revision: 2,
      fields: { 'parameters.duration': stamp(5) } } })])
    const candidate = { candidateId: 'shot-1', revision: 2, moduleId: 'm', providerId: 'kie', modelId: 'bytedance/seedance-2',
      mode: 'text_to_video', modeId: 't2v', prompt: '雨夜街口', parameters: {}, references: [] }
    const receipt = landedDraftReceipt('run-intent', { candidate }, second.wrote ?? [])
    memory.delivered(writtenDraftFields({ [WRITTEN_DRAFT_FIELDS]: [...clear.written, ...receipt],
      canvasLanding: { state: 'placed', nodes: [{ shotId: 'shot-1', nodeId: landedNode().id }], shotCount: 1,
        editEffects: second.editEffects, edges: [] } }))
    expect(landedNode().meta?.duration).toBe(edited ? 12 : 5)
    const next = { parameters: { duration: 8 } }
    expect(check(reset, next).status).toBe(edited ? 'changed' : 'ready')
    if (edited) expect(receipt.some(cell => cell.field === 'parameters.duration')).toBe(false)
    else {
      await land([shot(3, next)])
      expect(landedNode().meta?.duration).toBe(8)
    }
  })

  it.each(['reverse', 'replace', 'retry'])('E135-order %s 按实际槽序写入并保留独立手加图', async phase => {
    const C = REF_A + '-c'
    const D = REF_A + '-d'
    const extra = REF_A + '-user'
    const refs = (...urls: string[]) => ({ modeId: 'omni', references: urls.map(url => ({ url, kind: 'image' as const })) })
    await land([shot(1, refs(REF_A, REF_B))])
    const checked = (revision: number): CanvasLandingEdit => ({ nodeId: landedNode().id, shotId: 'shot-1', prior: revision - 1,
      revision, fields: { references: stamp(readReferenceList(landedNode().meta)) } })
    const expected = phase === 'reverse' ? [REF_B, REF_A] : [C, REF_B]
    if (phase === 'retry') {
      await whileLoadingModels(() => userSets('referenceImageUrls', [REF_B, REF_A, extra]))
      const kept = await land([shot(2, refs(C), { checked: checked(2) })])
      expect(kept.editEffects?.some(item => item.fields?.includes('references'))).toBe(true)
      expect(readReferenceList(landedNode().meta)).toEqual([REF_B, REF_A, extra])
      await land([shot(3, refs(C), { title: '隧道', checked: null })])
      expect(readReferenceList(landedNode().meta)).toEqual([REF_B, REF_A, extra])
      await land([shot(4, refs(D), { checked: checked(4) })])
      expect(readReferenceList(landedNode().meta)).toEqual([extra, D])
      return
    }
    const result = await land([shot(2, refs(...expected), { checked: checked(2) })])
    expect(result.editEffects?.some(item => item.fields?.includes('references')) ?? false).toBe(false)
    const { nodes, edges } = useGenerationCanvasStore.getState()
    expect(resolveReferenceSlots(landedNode(), nodes, edges).flatMap(slot => slot.fills.map(fill => fill.url))).toEqual(expected)
    expect(readReferenceList(landedNode().meta)).toEqual(expected)
  })

  it('Q01 主进程等前一版回执时手改，后到的版本无检查标记也不能覆盖它', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    const host = pendingHost()
    await host.holdFirst()
    host.queue()
    useGenerationCanvasStore.getState().updateNode(landedNode().id, { prompt: '手动加了纱布' })
    expect(host.requests).toHaveBeenCalledTimes(1)
    const result = await host.finish()
    expect(host.requests).toHaveBeenCalledTimes(2)
    expect(landedNode()).toMatchObject({ prompt: '手动加了纱布', title: '夜景', meta: { duration: 8 } })
    expect(summarizeDraftedShotsForModel(result)).toContain('kept')
  })

  it('Q02 用户保住的标题和时长不能被报成已写入，不能记成 Agent 的写入', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    const node = landedNode()
    await whileLoadingModels(() => useGenerationCanvasStore.getState().updateNode(node.id, {
      prompt: '手动加了纱布', title: '手改标题', meta: { ...metaOf(node), duration: 12 },
    }))
    const host = pendingHost()
    host.queue()
    const result = await host.finish()
    expect(landedNode()).toMatchObject({ prompt: '手动加了纱布', title: '手改标题', meta: { duration: 12 } })
    const summary = summarizeDraftedShotsForModel({ ...result, adjustments: [
      { shotId: 'shot-1', field: 'duration', requested: 7, applied: 8 },
    ] })
    expect(summary).toContain('Saved draft summary')
    expect(summary).toContain('Read the current node')
    expect(summary).not.toMatch(/夜景|duration: 8|Landed draft|Changed to fit/)
    expect(describeDraftCanvasLanding(result.canvasLanding)).toContain('kept')
    const writes = ['title', 'parameters.duration', 'prompt', 'unrelated'].map(field => ({
      target: ['draft', 'run-intent', 'shot-1'], field, stamp: stamp('attempt'), coverage: 'full',
    }))
    expect(writtenDraftFields({ ...result, [WRITTEN_DRAFT_FIELDS]: writes })).toEqual([writes[3]])
  })

  it('Q03 审过手改的下一笔可以继续，只保留核对后又改的字段', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    const { id } = landedNode()
    useGenerationCanvasStore.getState().updateNode(id, { prompt: '她左手有纱布', title: '站台' })
    const checked = { nodeId: id, shotId: 'shot-1', revision: 2, prior: 1,
      fields: { prompt: stamp('她左手有纱布'), title: stamp('站台'), 'parameters.duration': stamp(5) } }
    const host = pendingHost()
    await host.holdFirst()
    host.queue(checked)
    userSets('duration', 12)
    const result = await host.finish()
    expect(landedNode()).toMatchObject({ prompt: '夜里的阿桥', title: '夜景', meta: { duration: 12 } })
    expect(result.canvasLanding).toMatchObject({ editEffects: [{ effect: 'kept', fields: ['parameters.duration'] }] })
  })

  it('Q14 同一镜排队后改时长、等模型时改字和参考，回执只列实际写成的标题', async () => {
    await land([shot(1, { parameters: { duration: 5 }, references: [{ url: REF_A, kind: 'image', role: 'reference' }] })])
    const node = landedNode()
    const host = pendingHost()
    await host.holdFirst()
    host.queue({ nodeId: node.id, shotId: 'shot-1', revision: 2, prior: 1,
      fields: { prompt: stamp(node.prompt), title: stamp(node.title), 'parameters.duration': stamp(5) } })
    userSets('duration', 12)
    await whileLoadingModels(() => {
      useGenerationCanvasStore.getState().updateNode(node.id, { prompt: '手写的纱布' })
      userSets('referenceImageUrls', [REF_B])
    })
    const result = await host.finish()
    expect(landedNode()).toMatchObject({ prompt: '手写的纱布', title: '夜景', meta: { duration: 12 } })
    expect(readReferenceList(metaOf(landedNode()))).toEqual([REF_B])
    expect(result.canvasLanding).toMatchObject({ editEffects: [{ effect: 'kept', fields: expect.arrayContaining(['references']) }] })
    const summary = summarizeDraftedShotsForModel({ ...result, editedShots: [
      { shotId: 'shot-1', changedFields: ['prompt', 'title', 'duration', 'references'], changeset: {
        changedParameters: [{ key: 'duration', before: 5, after: 8 }],
      } },
    ] })
    expect(summary).toContain('kept')
    expect(summary).toContain('changed=shot-1 [title]')
    expect(summary).not.toMatch(/5 -> 8|夜里的阿桥/)
  })

  it.each(['queue', 'catalog'])('Q15 %s 手选整套模型，不能写入另一模型的默认值或把它报成自写', async phase => {
    await land([shot(1, { parameters: { duration: 5 } })])
    const node = landedNode()
    const host = pendingHost(false, true)
    await host.holdFirst()
    host.queue({ nodeId: node.id, shotId: 'shot-1', revision: 2, prior: 1, fields: {
      model: nodeModelSelection(node.meta).modelStamp, 'parameters.duration': stamp(5),
    } })
    let selected: ReturnType<typeof nodeModelSelection> | undefined
    const pick = () => {
      const { nodes, edges, updateNode } = useGenerationCanvasStore.getState()
      const option = { value: 'magi-2', label: 'MAGI-2', vendor: 'apimart', meta: { archetypeId: 'magi-2' } }
      applyPickedNodeModel({ node, nodes, edges, modelOptions: [option], value: option.value, vendor: option.vendor }, updateNode)
      selected = nodeModelSelection(landedNode().meta)
    }
    if (phase === 'queue') pick()
    else await whileLoadingModels(pick)
    const result = await host.finish()
    expect(nodeModelSelection(landedNode().meta)).toEqual(selected)
    expect(landedNode()).toMatchObject({ title: '夜景', prompt: '夜里的阿桥', meta: {
      modelKey: 'magi-2', videoModel: 'magi-2', modelLabel: 'MAGI-2', modelVendor: 'apimart', modelAuto: false,
    } })
    const fields = ['model', 'providerId', 'modelId', 'modeId', 'variantId', 'parameters.duration', 'title']
    const receipt = { ...result, editedShots: [{ shotId: 'shot-1', changedFields: ['title', 'model', 'duration'],
      changeset: { modelChanged: true, nextModel: 'apimart/kling-v3' } }],
      [WRITTEN_DRAFT_FIELDS]: fields.map(field => ({ target: ['draft', 'run-intent', 'shot-1'], field })) }
    expect(summarizeDraftedShotsForModel(receipt)).toContain('changed=shot-1 [title]')
    expect(writtenDraftFields(receipt).map(write => write.field)).toEqual(['title'])
  })

  it('Q16 核对过当前选择且无人再改，整套新模型可正常落地', async () => {
    await land([shot(1)])
    const node = landedNode()
    const host = pendingHost(false, true)
    host.queue({ nodeId: node.id, shotId: 'shot-1', revision: 2, prior: 1, fields: {
      model: nodeModelSelection(node.meta).modelStamp, 'parameters.duration': stamp(node.meta?.duration),
    } })
    await host.finish()
    expect(landedNode().meta).toMatchObject({ modelKey: 'kling-v3', modelVendor: 'apimart', modelLabel: 'Kling 3.0' })
  })

  it.each(['duration', 'durationSeconds'])('Q17 %s 保留手改时长，只消去同镜未落地的调整', async key => {
    const candidate = { candidateId: 'c', revision: 2, moduleId: 'm', providerId: 'kie', modelId: 'bytedance/seedance-2',
      prompt: '夜景', mode: 'text_to_video', parameters: { duration: 7 }, references: [] }
    const admitted = admitAuthoredDurationWithAdjustment(candidate, { [key]: { type: 'number', enum: [5, 8, 12] } })
    expect(admitted.candidate.parameters).toEqual({ [key]: 8 })
    const result = { operation: { operationId: 'run-intent', shots: ['shot-1', 'shot-2'].map(shotId => ({ shotId, candidate: admitted.candidate })) },
      canvasLanding: { state: 'placed', nodes: [], shotCount: 2,
        editEffects: [{ shotId: 'shot-1', nodeId: 'n', effect: 'kept', fields: ['parameters.' + key] }] },
      ...settingReceipt([{ shotId: 'shot-1', adjustments: [admitted.adjustment!, { field: 'resolution', requested: 'HD', applied: '720p', reason: 'resolved' }] },
        { shotId: 'shot-2', adjustments: [admitted.adjustment!] }]) }
    const summary = summarizeDraftedShotsForModel(result)
    expect(summary).not.toContain('Changed to fit: shot-1 durationSec')
    expect(summary).toContain('Changed to fit: shot-1 resolution')
    expect(summary).toContain('Changed to fit: shot-2 durationSec')
  })

  it('Q18 上一版保留的本地换图不能在只改标题后被报成零张', async () => {
    await land([shot(1, { references: [{ url: REF_A, kind: 'image' }] })])
    await whileLoadingModels(() => userSets('referenceImageUrls', [REF_B]))
    await land([shot(2, {}, { checked: null })])
    const result = await land([shot(3, {}, { title: '月台', checked: null })])
    expect(readReferenceList(landedNode().meta)).toEqual([REF_B])
    expect(landedNode().title).toBe('月台')
    expect(result.editEffects).toContainEqual(expect.objectContaining({ effect: 'kept', fields: expect.arrayContaining(['references']) }))
    const summary = summarizeDraftedShotsForModel({
      operation: { shots: [{ shotId: 'shot-1', candidate: { modelId: 'bytedance/seedance-2', providerId: 'kie', references: [] } }] },
      canvasLanding: { state: 'placed', nodes: [{ shotId: 'shot-1', nodeId: landedNode().id }], shotCount: 1,
        editEffects: result.editEffects, edges: [] },
      editedShots: [{ shotId: 'shot-1', changedFields: ['title'] }],
    })
    expect(summary).toContain('changed=shot-1 [title]')
    expect(summary).not.toContain('references=0')
  })

  it.each([0, 1, 2])('R311 只改标题，按实报出 %i 条有效手接边', async count => {
    await land([shot(1, { modeId: 'omni' })])
    const target = landedNode().id
    const graph = () => useGenerationCanvasStore.getState()
    await whileLoadingModels(() => {
      for (const url of [REF_A, REF_B].slice(0, count)) {
        const source = graph().addNode({ kind: 'image', title: '角色' })
        graph().addNodeResult(source.id, { id: 'r-' + source.id, type: 'image', url, createdAt: 1 })
        graph().connectNodes(source.id, target, 'reference')
      }
    })
    const result = await land([shot(2, { modeId: 'omni' }, { title: '月台', checked: null })])
    const fills = resolveReferenceSlots(landedNode(), graph().nodes, graph().edges).flatMap(slot => slot.fills)
    expect(fills.filter(fill => fill.origin.type === 'edge' && fill.url)).toHaveLength(count)
    expect(landedNode().title).toBe('月台')
    expect(result.anchorEdges).toEqual([])
    const summary = summarizeDraftedShotsForModel({
      operation: { shots: [{ shotId: 'shot-1', candidate: { modelId: 'bytedance/seedance-2', providerId: 'kie', modeId: 'omni', references: [] } }] },
      canvasLanding: { state: 'placed', nodes: [{ shotId: 'shot-1', nodeId: target }], shotCount: 1,
        editEffects: result.editEffects, edges: [] },
      editedShots: [{ shotId: 'shot-1', changedFields: ['title'] }],
    })
    expect(summary).toContain('changed=shot-1 [title]')
    expect(summary).toContain('references=' + count)
    expect(summary).not.toContain('nomi-local')
  })

  it('R311 已读手排后替换旧图并保留额外手加的本地图', async () => {
    await land([shot(1, { modeId: 'omni', references: [REF_A, REF_B].map(url => ({ url, kind: 'image' })) })])
    const extra = REF_A + '-extra'
    const ordered = [REF_B, REF_A, extra]
    userSets('referenceImageUrls', ordered)
    const url = REF_A + '-new'
    await land([shot(2, { modeId: 'omni', references: [{ url, kind: 'image' }] }, {
      checked: { nodeId: landedNode().id, shotId: 'shot-1', prior: 1, revision: 2, fields: { references: stamp(ordered) } },
    })])
    expect(readReferenceList(landedNode().meta)).toEqual([extra, url])
  })

  it('Q19 自动标题只跟随没有被手写过的名称', async () => {
    const image = (revision: number, title: string, shotId: string) => shot(revision,
      { modelKey: 'gpt-image-2', vendor: 'apimart', mode: 'text-to-image', modeId: undefined },
      { shotId, kind: 'image', prompt: title, title, autoTitle: true, checked: null })
    await land([image(1, '雨', 'a'), image(1, '雨', 'b')])
    const node = useGenerationCanvasStore.getState().nodes.find(n => n.meta?.productionShotId === 'a')!
    useGenerationCanvasStore.getState().updateNode(node.id, { title: '我写的' })
    await land([image(2, '夜', 'a'), image(2, '夜', 'b')])
    const { nodes } = useGenerationCanvasStore.getState()
    expect(nodes.find(n => n.id === node.id)).toMatchObject({ title: '我写的', prompt: '夜' })
    expect(nodes.find(n => n.meta?.productionShotId === 'b')).toMatchObject({ title: '夜', prompt: '夜' })
  })

  it('Q04 迟到的其他版本不能借用当时给过许可的手改', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    const { id } = landedNode()
    useGenerationCanvasStore.getState().updateNode(id, { prompt: '人手改的当前稿' })
    const host = pendingHost()
    host.queue({ nodeId: id, shotId: 'shot-1', revision: 3, prior: 1, fields: { prompt: stamp('人手改的当前稿') } })
    await host.finish()
    expect(landedNode()).toMatchObject({ prompt: '人手改的当前稿', title: '夜景' })
  })

  it('Q05 连续自写在核对后先后到达，仍接受新的一版', async () => {
    await land([shot(1)])
    const checked = { nodeId: landedNode().id, shotId: 'shot-1', revision: 3, prior: 1, fields: { prompt: stamp('雨夜街口') } }
    await land([shot(2, {}, { prompt: '第二版' })])
    const result = await land([shot(3, {}, { prompt: '第三版', checked })])
    expect(landedNode().prompt).toBe('第三版')
    expect(result.editEffects).toBeUndefined()
  })

  it('Q06 缺失节点的前一份意图时，有排队标志保留现值，无标志旧载荷按原规则运行', async () => {
    await land([shot(1)])
    userSets(CANDIDATE_META_KEYS.candidateIntent, '')
    await land([shot(2, {}, { prompt: '无法比对', checked: null })])
    expect(landedNode().prompt).toBe('雨夜街口')
    await land([shot(3, {}, { prompt: '原载荷' })])
    expect(landedNode().prompt).toBe('原载荷')
  })

  it('Q07 同一批改两镜，仅手改的那一镜需重读，计费提示仍存在', async () => {
    const other = { shotId: 'shot-2' }
    await land([shot(1), shot(1, {}, other)])
    const { id } = landedNode()
    useGenerationCanvasStore.getState().updateNode(id, { prompt: '手动加纱布' })
    const result = await land([shot(2, {}, { prompt: '旧稿', checked: null }), shot(2, {}, { ...other, prompt: '已抵达', checked: null })])
    expect(result.editEffects).toEqual([{ effect: 'kept', nodeId: id, shotId: 'shot-1', revision: 2, fields: ['prompt'] }])
    const second = useGenerationCanvasStore.getState().nodes.find(n => n.id !== id)!
    expect(second.prompt).toBe('已抵达')
    const candidate = { providerId: 'kie', modelId: 'bytedance/seedance-2', parameters: { duration: 8 }, references: [] }
    const summary = summarizeDraftedShotsForModel({
      operation: { operationId: 'run-intent', shots: [{ shotId: 'shot-1', title: '旧标题', candidate }, { ...other, title: '新标题', candidate }] },
      canvasLanding: { state: 'placed', shotCount: 2, nodes: result.bindings,
        editEffects: [...result.editEffects!, { effect: 'withheld', nodeId: id, shotId: 'shot-1', revision: 2 }] },
    })
    expect(summary).toContain('kept')
    expect(summary).not.toContain('旧标题')
    expect(summary).toContain('新标题')
    expect(summary).toContain('not be sent')
  })

  it('Q10 已排队但缺核对标记时，用户清空原有参数也算手改', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    userSets('duration', undefined)
    const result = await land([shot(2, { parameters: { duration: 8 } }, { checked: null })])
    expect(metaOf(landedNode()).duration).toBeUndefined()
    expect(result.editEffects).toMatchObject([{ effect: 'kept', fields: ['parameters.duration'] }])
  })

  it('Q11 旧单候选结构也要保留手改回执，同版重放不能抹掉事实', async () => {
    await land([shot(1, { candidateId: 'shot-1', parameters: { duration: 5 } })])
    const host = pendingHost(true)
    userSets('duration', 12)
    host.queue()
    const first = await host.finish()
    expect(metaOf(landedNode()).duration).toBe(12)
    expect(summarizeDraftedShotsForModel(first)).toContain('kept')
    host.queue()
    expect(summarizeDraftedShotsForModel(await host.finish())).toContain('kept')
  })

  it('Q12 用户手改的参数未被这次改写时，回执仍不能把原参数报成实际值', async () => {
    await land([shot(1, { parameters: { duration: 5 } })])
    userSets('duration', 12)
    const result = await land([shot(2, { parameters: { duration: 5 } }, { prompt: '最新提示', checked: null })])
    expect(landedNode()).toMatchObject({ prompt: '最新提示', meta: { duration: 12 } })
    expect(result.editEffects).toMatchObject([{ effect: 'kept', fields: ['parameters.duration'] }])
  })

  it('Q13 核对后换绑到不同节点，旧基线不能给新节点改稿或推进版本', async () => {
    await land([shot(1)])
    const checked = { nodeId: 'previous-node', shotId: 'shot-1', revision: 2, prior: 1, fields: { prompt: stamp('雨夜街口') } }
    const result = await land([shot(2, {}, { prompt: '不应落地', title: '错误标题', checked })])
    expect(landedNode()).toMatchObject({ prompt: '雨夜街口', title: '镜头 1' })
    expect(metaOf(landedNode())[CANDIDATE_META_KEYS.candidateRevision]).toBe(1)
    expect(result.editEffects).toMatchObject([{ effect: 'kept', nodeId: landedNode().id }])
  })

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

    it.each([[12, cheap], [20, { modelKey: 'doubao-seedance-2.5', variantId: undefined }]] as const)('他在确认卡上换成 720p，Agent 又把 5 秒改成 %d 秒：720p 留着', async (duration, model) => {
      await land([shot(1, cheap)])
      userSets('resolution', '720p')
      const next = { ...cheap, ...model, parameters: { duration, resolution: '480p' } }
      await land([shot(2, next)])
      expect(metaOf(landedNode())).toMatchObject({ modelKey: next.modelKey, duration, resolution: '720p', modelAuto: true })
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
        mode: 'image_to_video', modeId: 'keyframe', vendor: 'agnes', modelKey: 'agnes-video-2.5', parameters: { size: '1080P' },
      })])
      const agnes = metaOf(landedNode())
      expect(agnes).toMatchObject({ modelKey: 'agnes-video-2.5', size: '1080P', aspect_ratio: '16:9' })
      expect(agnes).not.toHaveProperty(ASPECT_EXPLICIT_META_KEY)
      await land([shot(3, kling)])
      const meta = metaOf(landedNode())
      expect(meta).toMatchObject({ modelKey: 'kling-v3', size: '1080P' })
      expect(meta).not.toHaveProperty('aspect_ratio')
      expect(nodeAspectRatioValue(landedNode())).toBeNull()
    })
  })
})

// 「落画布这一笔自己写上去的格子才算见过」：写之前在画布上的、等待期间他改的，都不许被记成见过。
// 反例：改成整个节点读回记见过 → 第 2、3 条红；什么都不记 → 第 1、4 条红。
describe('落地带回自己写的格子', () => {
  let landingProject: ProjectSessionTestHarness
  beforeEach(async () => {
    landingProject = createProjectSessionTestHarness()
    await landingProject.open('project-a')
    resetClientIdRegistry()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  })
  afterEach(() => landingProject.dispose())

  const target = ['draft', 'run-intent', 'shot-1'] as const
  const draftOf = (input: MaterializeShotInput) => ({ prompt: input.prompt, title: input.title, parameters: { ...input.candidate!.parameters },
    model: { providerId: input.candidate!.vendor, modelId: input.candidate!.modelKey, modeId: input.candidate!.modeId, variantId: undefined } })
  const conversation = () => createSeenWriteMemory({ immutableProjectUuid: 'p', projectGeneration: 1, sessionId: 's' })
  type Memory = ReturnType<typeof conversation>
  const remember = (memory: Memory, input: MaterializeShotInput, landed: Awaited<ReturnType<typeof land>>) =>
    memory.delivered((landed.wrote ?? []).flatMap(entry => landedCells(target, draftOf(input), entry)))
  /** 下一次只改时长：和写镜头工具同一个核对。 */
  const changeDuration = (memory: Memory, input: MaterializeShotInput) => {
    const before = draftOf(input)
    const check = checkDraftRows([{ target, before, after: { ...before, parameters: { ...before.parameters, duration: 8 } },
      live: landedNodeLive(landedNode(), ['duration']) }], memory.capture([target]))
    return check.status === 'ready' ? 'ready' : check.feedback.unseenOnly ? 'unseen' : 'changed'
  }

  it('起草时程序补的时长记成见过：没人动过，下一次改一次就成', async () => {
    const memory = conversation()
    const first = shot(1)
    remember(memory, first, await land([first]))
    expect(metaOf(landedNode()).duration).not.toBeUndefined()
    expect(changeDuration(memory, first)).toBe('ready')
  })

  it('他手改过时长，助手这一笔只改标题：时长不算见过，下一次改时长仍被拦', async () => {
    const memory = conversation()
    const first = shot(1)
    remember(memory, first, await land([first]))
    userSets('duration', 12)
    const second = shot(2, {}, { title: '新标题' })
    const landed = await land([second])
    expect(landed.wrote![0].fields).not.toContain('parameters.duration')
    remember(memory, second, landed)
    expect(changeDuration(memory, second)).toBe('changed')
  })

  it('落画布的同一刻他改了另一格：那一格不算见过', async () => {
    const memory = conversation()
    const first = shot(1)
    remember(memory, first, await land([first]))
    await whileLoadingModels(() => userSets('duration', 12))
    const second = shot(2, {}, { prompt: '她回头' })
    const landed = await land([second])
    expect(landed.wrote![0].fields).toContain('prompt')
    expect(landed.wrote![0].fields).not.toContain('parameters.duration')
    remember(memory, second, landed)
    expect(metaOf(landedNode()).duration).toBe(12)
    expect(changeDuration(memory, second)).toBe('changed')
  })

  it('换模型时重铺的默认值是自己写的：接着改时长一次就成', async () => {
    const memory = conversation()
    const first = shot(1)
    remember(memory, first, await land([first]))
    const second = shot(2, { vendor: 'apimart', modelKey: 'magi-2', modeId: undefined, mode: undefined })
    remember(memory, second, await land([second]))
    expect(metaOf(landedNode()).modelKey).toBe('magi-2')
    expect(changeDuration(memory, second)).toBe('ready')
  })

  async function whileLoadingModels(mutate: () => unknown) {
    const entries = await listAvailableModelsForAgent()
    vi.mocked(listAvailableModelsForAgent).mockImplementationOnce(async () => { await mutate(); return entries })
  }
})
