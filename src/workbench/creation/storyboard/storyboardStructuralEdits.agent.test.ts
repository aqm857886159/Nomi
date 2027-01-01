// 单子 #464 条 6：人在分镜表里能做的（删、挪、复制、插在中间、删参考卡、换参考卡种类），助手也能做；
// 并且走带 seen 记忆的真桌面路径（createLaneEditMemory + createLaneExtendedDesktopPorts），验证排序重编、跨场挪镜、删手改镜护栏与复制后改稿。
import { foreignFailureCode } from '../../../../electron/shared/agentLane/laneToolContract';
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from '../../../../electron/agentLane/laneExtendedDesktopPorts'
import { createLaneEditMemory } from '../../../../electron/agentLane/laneEditMemory'
import { timelineReadInputForAlias } from '../../../../electron/shared/agentCapabilities/timelineRead'
import { timelineWriteInputForAlias } from '../../../../electron/shared/agentCapabilities/timelineWrite'
import { LaneDomainFailure, renderLaneToolFailure } from '../../../../electron/shared/agentLane/laneToolContract'
import { createInMemoryGenerationOperationStore } from '../../../../electron/capabilityCore/mcpGenerationOperationMemoryStore'
import { createGenerationPlanningHandler } from '../../../../electron/capabilityCore/mcpGenerationTools'
import { createPiGenerationTransportAdapterForTest } from '../../../../electron/capabilityCore/generationPlanning.testkit'
import { createModuleRegistry } from '../../../../electron/capabilityCore/moduleRegistry'
import { withFixedCatalog } from '../../../../electron/capabilityCore/generationFixedCatalog.testkit'
import type { ProjectLeaseV2 } from '../../../../electron/capabilityCore/projectLease'
import { VERB_DECLARATIONS } from '../../../../electron/shared/agentCapabilities/verbDeclarations'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { editShot } from '../../generationCanvas/agent/storyboardPlanEdits'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { encodeMention } from '../../assets/promptMentions'
import { timelineRevision } from '../../timeline/kernel/timelineKernel'
import { executeTimelineReadTarget, executeTimelineWriteTarget } from '../../timeline/agent/timelineCapabilityTarget'
import { useWorkbenchStore } from '../../workbenchStore'
import { runStoryboardAction } from './exec/storyboardActionGuard'
import { deriveStoryboardRowRuntimes } from './exec/storyboardRowStatus'
import { removeReferenceWithMention } from './shotRow/shotReferenceSlots'
import {
  arrangeAgentStoryboardDesign,
  extendAgentStoryboardDesign,
  hasAgentStoryboardDesign,
  patchAgentStoryboardDesign,
  readAgentStoryboardDesign,
  upsertAgentStoryboardDesign,
} from './agentStoryboardDesign'
import { withStoryboardRowCosts } from './exec/storyboardReceiptCosts'

const binding = { projectId: 'project-1', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
const lease = {
  ...binding,
  version: 2,
  keyId: 'k',
  algorithm: 'HMAC-SHA256',
  issuer: 'nomi-main',
  canonicalRootDigest: 'r',
  leasePrincipal: 'mcp:codex',
  sessionId: 'mcp-session:test',
  connectionNonce: 'n',
  manifestDigest: 'm',
  audience: 'nomi-mcp',
  issuedAt: '2026-10-27T00:00:00.000Z',
  expiresAt: '2099-01-01T00:00:00.000Z',
  nonce: 'x',
  scopeSet: ['generation:create', 'generation:plan'],
  scopeHash: 'h',
  revocationEpoch: 0,
  mac: 'mac',
} as ProjectLeaseV2

vi.mock('../../project/projectCanvasReadSurface', () => ({
  isProjectBindingOpen: () => true,
  withProjectAction: (action: (value: unknown) => unknown) => action({
    binding,
    signal: new AbortController().signal,
    assertCurrent: () => undefined,
  }),
}))

const CAPABILITIES = { submitIdempotency: true, query: true, reconcile: true, cancel: true }
const registry = createModuleRegistry([{
  moduleId: 'generation.single-shot',
  version: '1.0.0',
  inputKinds: ['text', 'image'],
  outputKinds: ['image', 'video'],
  modes: ['text_to_image', 'text_to_video'],
  parameterSchema: {},
  assetInputSchema: { references: { kind: 'image', max: 4 } },
  providers: [{
    providerId: 'acme',
    models: [
      { modelId: 'doc-img', modes: ['text_to_image'], parameterSchema: {}, capabilities: CAPABILITIES },
      { modelId: 'doc-video', modes: ['text_to_video'], parameterSchema: { duration: { type: 'number', enum: [5, 10] } }, capabilities: CAPABILITIES },
    ],
  }],
}])

const MODELS = [
  { vendor: 'acme', modelId: 'doc-img', kind: 'image' as const },
  { vendor: 'acme', modelId: 'doc-video', kind: 'video' as const },
]

const renderer = async (op: string, payload: unknown): Promise<unknown> => {
  const data = payload as Record<string, unknown>
  if (op === 'storyboard.has-design') return hasAgentStoryboardDesign(data)
  if (op === 'storyboard.read-design') return readAgentStoryboardDesign(data)
  if (op === 'storyboard.upsert-design') return withStoryboardRowCosts(data, upsertAgentStoryboardDesign(data))
  if (op === 'storyboard.patch-design') return withStoryboardRowCosts(data, patchAgentStoryboardDesign(data))
  if (op === 'storyboard.extend-design') return withStoryboardRowCosts(data, extendAgentStoryboardDesign(data))
  if (op === 'storyboard.arrange-design') return withStoryboardRowCosts(data, arrangeAgentStoryboardDesign(data))
  throw new Error(`unexpected renderer op ${op}`)
}

const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc ?? []
const planOf = (id: string): StoryboardPlan => designs().find((design) => design.id === id)!.plan as StoryboardPlan

function byHand(id: string, edit: (plan: StoryboardPlan) => StoryboardPlan) {
  const current = planOf(id)
  const saved = useWorkbenchStore.getState().setStoryboardPlan(edit(current), 'doc', id)
  expect(saved).toBeTruthy()
}

function guardedLane() {
  const operations = createInMemoryGenerationOperationStore()
  const planning = createGenerationPlanningHandler(withFixedCatalog({
    registry,
    operations,
    requestRenderer: renderer,
    now: () => '2026-10-27T00:00:00.000Z',
  }))
  const generation = createPiGenerationTransportAdapterForTest(binding, {
    planning,
    leaseFor: () => lease,
    draftLanding: async () => ({ state: 'not_placed' as const, reason: 'document_plan' as const }),
  })
  const memory = createLaneEditMemory(binding)
  let seq = 0
  let turn = 1
  const timelineRead: LaneExtendedDesktopPortsInput['timelineRead'] = {
    async tryExecute(call) {
      const input = timelineReadInputForAlias(call.toolName, call.args)
      if (!input || input.operation === 'preview_timeline' || input.operation === 'propose_edit_plan') return null
      return { ok: true, result: executeTimelineReadTarget(input), silent: true }
    },
    dispose() {},
  }
  const timelineWrite: LaneExtendedDesktopPortsInput['timelineWrite'] = {
    async prepare(call) {
      const input = timelineWriteInputForAlias(call.toolName, call.args)
      if (!input) return null
      return { call, invocation: { input } as never }
    },
    async execute(prepared, approval, execSignal) {
      const revision = timelineRevision(useWorkbenchStore.getState().timeline)
      const result = await executeTimelineWriteTarget({
        projectId: binding.projectId,
        input: prepared.invocation.input,
        target: { kind: 'timeline', clipIds: [] },
        preconditions: { timeline: { revision } },
        receiptProposalId: approval.receiptProposalId,
        approvalId: approval.approvalId,
        actionHash: approval.actionHash,
        signal: execSignal,
        assertCurrent: () => undefined,
      })
      return result.ok
        ? { ok: true, result }
        : { ok: false, code: foreignFailureCode(result.code ?? 'undo_conflict'), message: result.code ?? 'undo_conflict' }
    },
    dispose() {},
  }
  const ports = createLaneExtendedDesktopPorts({
    binding,
    memory,
    generation: () => generation,
    timelineRead,
    timelineWrite,
    context: () => ({
      approvalPolicy: { mode: 'direct' },
      admissionSurface: 'document',
      availableModels: MODELS,
      storyboardTarget: {
        projectId: binding.projectId,
        sourceDocumentId: 'doc',
        sourceDocumentRevision: 1,
        sourceDocumentContentHash: 'hash',
        targetKind: 'storyboard',
        requestId: `turn-${turn}`,
        plans: designs().map(({ id, title }) => ({ id, title })),
      },
    }),
    receipts: { read: () => null },
  } as unknown as LaneExtendedDesktopPortsInput)
  const tools = ports.tools.map(memory.watch)
  const signal = new AbortController().signal

  async function call(toolName: string, args: Record<string, unknown>) {
    const wire = { toolName, args, toolCallId: `call-${++seq}` }
    try {
      await ports.toolLifecycle.prepare(wire, signal)
      await ports.toolLifecycle.approved(wire, async () => undefined, { turnId: `turn-${turn}` } as Parameters<typeof ports.toolLifecycle.approved>[2])
      const result = await tools.find((tool) => tool.name === toolName)!.execute(args, { signal, toolCallId: wire.toolCallId })
      return { ok: result.ok, text: result.ok ? result.text : renderLaneToolFailure(result.failure) }
    } catch (error) {
      if (!(error instanceof LaneDomainFailure)) throw error
      return { ok: false, text: renderLaneToolFailure(error.failure) }
    } finally {
      ports.toolLifecycle.settled(wire)
    }
  }

  return {
    memory,
    nextTurn() { turn += 1 },
    call,
    async draftThree() {
      const res = await call('add_shots', {
        media: 'video',
        model: 'doc-video@acme',
        shots: [
          { prompt: '第一镜：挤出护手霜', durationSec: 5 },
          { prompt: '第二镜：揉开吸收', durationSec: 5 },
          { prompt: '第三镜：产品定格', durationSec: 5 },
        ],
      })
      expect(res, res.text).toMatchObject({ ok: true })
      expect(res.text).not.toContain('You have not seen this yet')
      return designs()[0]!.id
    },
    dispose() {
      ports.dispose()
      generation.dispose()
    },
  }
}

beforeEach(() => {
  const store = useWorkbenchStore.getState()
  store.hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  store.hydrateStoryboardDesigns({})
  useGenerationCanvasStore.setState({ nodes: [], edges: [], groups: [] })
})

describe('助手对分镜表的结构性操作（带 seen 记忆的真路径，#464 条 6）', () => {
  it('注册了结构性编辑动词 arrange_shots，且 add_shots 支持插在中间、update_shots 支持换参考卡种类', () => {
    const byName = new Map(VERB_DECLARATIONS.map((verb) => [verb.name, verb]))
    expect(byName.has('arrange_shots')).toBe(true)
    expect(byName.get('add_shots')?.schema.safeParse({
      media: 'video',
      beforeShotId: 'shot-2',
      shots: [{ prompt: '插入中间的镜头', durationSec: 5 }],
    }).success).toBe(true)
    expect(byName.get('update_shots')?.schema.safeParse({
      items: [{ shotId: 'anchor-1', kind: 'prop' }],
    }).success).toBe(true)
  })

  it('挪镜头：写三镜后直接把第 2 镜挪到最后，一次就成（不因 index 重排被拒）', async () => {
    const lane = guardedLane()
    try {
      const designId = await lane.draftThree()
      lane.nextTurn()
      const moved = await lane.call('arrange_shots', { operationId: designId, move: { shotId: 'shot-2', toPosition: 3 } })
      expect(moved, moved.text).toMatchObject({ ok: true })
      expect(moved.text).not.toContain('You have not seen this yet')
      expect(planOf(designId).shots.map((s) => [s.index, s.shotId, s.prompt])).toEqual([
        [1, 'shot-1', '第一镜：挤出护手霜'],
        [2, 'shot-3', '第三镜：产品定格'],
        [3, 'shot-2', '第二镜：揉开吸收'],
      ])
    } finally {
      lane.dispose()
    }
  })

  it('跨场挪镜：落点换场时 sceneId 跟着走不拒；但整份重写改掉用户分好的场照旧拦', async () => {
    const lane = guardedLane()
    try {
      const designId = await lane.draftThree()
      // 用户手动把三镜分进两个场，助手并没看过这个分场。
      byHand(designId, (plan) => ({
        ...plan,
        scenes: [{ id: 'scene-a', title: '开场' }, { id: 'scene-b', title: '收尾' }],
        shots: plan.shots.map((shot, idx) => ({ ...shot, sceneId: idx < 2 ? 'scene-a' : 'scene-b' })),
      }))
      lane.nextTurn()
      const moved = await lane.call('arrange_shots', { operationId: designId, move: { shotId: 'shot-2', toPosition: 3 } })
      expect(moved, moved.text).toMatchObject({ ok: true })
      expect(moved.text).not.toContain('You have not seen this yet')
      expect(planOf(designId).shots.map((s) => [s.shotId, s.sceneId])).toEqual([
        ['shot-1', 'scene-a'],
        ['shot-3', 'scene-b'],
        ['shot-2', 'scene-b'],
      ])

      // 整份替换企图抹掉用户分好的场：照旧必须拦下。
      const current = planOf(designId)
      const rewritten = upsertAgentStoryboardDesign({
        projectId: binding.projectId,
        documentId: 'doc',
        designId,
        seen: lane.memory.reader('rewrite').capture([['plan', 'doc', designId]]),
        plan: {
          ...current,
          shots: current.shots.map(({ sceneId: _dropped, ...rest }) => rest),
        },
      })
      expect(rewritten).toMatchObject({ status: 'changed' })
      expect(planOf(designId).shots[0]?.sceneId).toBe('scene-a')
    } finally {
      lane.dispose()
    }
  })

  it('删中间一镜：写三镜后直接删第 2 镜，一次就成且剩余镜号重排 1..2', async () => {
    const lane = guardedLane()
    try {
      const designId = await lane.draftThree()
      lane.nextTurn()
      const removed = await lane.call('arrange_shots', { operationId: designId, remove: ['shot-2'] })
      expect(removed, removed.text).toMatchObject({ ok: true })
      expect(removed.text).not.toContain('You have not seen this yet')
      expect(planOf(designId).shots.map((s) => [s.index, s.shotId, s.prompt])).toEqual([
        [1, 'shot-1', '第一镜：挤出护手霜'],
        [2, 'shot-3', '第三镜：产品定格'],
      ])
    } finally {
      lane.dispose()
    }
  })

  it('删镜护栏：用户手改过的那一镜，助手去删会先被拦并展示现状，看过后再删才成', async () => {
    const lane = guardedLane()
    try {
      const designId = await lane.draftThree()
      const handPrompt = '第二镜：用户手写的特写细节，不能静默删掉'
      byHand(designId, (plan) => ({
        ...plan,
        shots: plan.shots.map((shot, idx) => (idx === 1 ? { ...shot, prompt: handPrompt } : shot)),
      }))
      lane.nextTurn()
      const first = await lane.call('arrange_shots', { operationId: designId, remove: ['shot-2'] })
      expect(first.ok).toBe(false)
      expect(first.text).toContain(handPrompt)
      expect(planOf(designId).shots).toHaveLength(3)

      // 看过现状后再删，才真正删掉。
      const second = await lane.call('arrange_shots', { operationId: designId, remove: ['shot-2'] })
      expect(second, second.text).toMatchObject({ ok: true })
      expect(second.text).not.toContain('You have not seen this yet')
      expect(planOf(designId).shots.map((s) => s.shotId)).toEqual(['shot-1', 'shot-3'])
    } finally {
      lane.dispose()
    }
  })

  it('插在中间：在第 2 镜前面插入新镜头，一次就成且镜号连续', async () => {
    const lane = guardedLane()
    try {
      const designId = await lane.draftThree()
      lane.nextTurn()
      const inserted = await lane.call('add_shots', {
        media: 'video',
        model: 'doc-video@acme',
        operationId: designId,
        beforeShotId: 'shot-2',
        shots: [{ prompt: '插在中间的新镜', durationSec: 5 }],
      })
      expect(inserted, inserted.text).toMatchObject({ ok: true })
      expect(inserted.text).not.toContain('You have not seen this yet')
      expect(planOf(designId).shots.map((s) => [s.index, s.prompt])).toEqual([
        [1, '第一镜：挤出护手霜'],
        [2, '插在中间的新镜'],
        [3, '第二镜：揉开吸收'],
        [4, '第三镜：产品定格'],
      ])
    } finally {
      lane.dispose()
    }
  })

  it('复制后再改：看过原镜全文时复制第 2 镜并改成夜景一次就成；没看过原镜时照旧先给它看', async () => {
    // A) 助手写过三镜（看过原镜全文）→ 复制第 2 镜 → 接着改成夜景，一次成。
    const lane = guardedLane()
    try {
      const designId = await lane.draftThree()
      lane.nextTurn()
      const copied = await lane.call('arrange_shots', { operationId: designId, duplicate: 'shot-2' })
      expect(copied, copied.text).toMatchObject({ ok: true })
      expect(copied.text).not.toContain('You have not seen this yet')
      const copyId = planOf(designId).shots[2]!.shotId!
      expect(copyId).not.toBe('shot-2')
      expect([...copied.text.matchAll(/^- (?:Shot|Anchor)\b.* \(shotId=([^,)]+)(?:, nodeId=[^)]*)?\):/gm)].map((m) => m[1])).toEqual([
        'shot-1', 'shot-2', copyId, 'shot-3',
      ])

      const revised = await lane.call('update_shots', {
        operationId: designId,
        items: [{ shotId: copyId, prompt: '夜景：暖灯下揉开护手霜' }],
      })
      expect(revised, revised.text).toMatchObject({ ok: true })
      expect(revised.text).not.toContain('You have not seen this yet')
      expect(planOf(designId).shots.map((s) => [s.index, s.prompt])).toEqual([
        [1, '第一镜：挤出护手霜'],
        [2, '第二镜：揉开吸收'],
        [3, '夜景：暖灯下揉开护手霜'],
        [4, '第三镜：产品定格'],
      ])

      // B) 另开一条没看过原镜的新会话（如重开后 / 用户手改了原镜）→ 复制后改新镜必须先给它看现状。
      const unseenHand = '第一镜：用户后来手改过的清晨光线'
      byHand(designId, (plan) => ({
        ...plan,
        shots: plan.shots.map((shot, idx) => (idx === 0 ? { ...shot, prompt: unseenHand } : shot)),
      }))
      const freshLane = guardedLane()
      try {
        const dupUnseen = await freshLane.call('arrange_shots', { operationId: designId, duplicate: 'shot-1' })
        expect(dupUnseen, dupUnseen.text).toMatchObject({ ok: true })
        const unseenCopyId = planOf(designId).shots[1]!.shotId!
        const blocked = await freshLane.call('update_shots', {
          operationId: designId,
          items: [{ shotId: unseenCopyId, prompt: '直接盖掉没看过的新镜' }],
        })
        expect(blocked.text).toContain('You have not seen this yet')
        expect(blocked.text).toContain(unseenHand)
        expect(planOf(designId).shots[1]!.prompt).toBe(unseenHand)
      } finally {
        freshLane.dispose()
      }
    } finally {
      lane.dispose()
    }
  })

  it('删参考卡与换参考卡种类：带 seen 路径一次就成', async () => {
    const lane = guardedLane()
    try {
      const created = await lane.call('add_anchors', {
        model: 'doc-img@acme',
        anchors: [
          { kind: 'character', title: '护手霜主体', prompt: '磨砂乳白铝管' },
          { kind: 'scene', title: '清晨窗台', prompt: '浅米色亚麻与原木桌面' },
        ],
      })
      expect(created, created.text).toMatchObject({ ok: true })
      const designId = designs()[0]!.id
      lane.nextTurn()
      const changed = await lane.call('update_shots', { operationId: designId, items: [{ shotId: 'anchor-1', kind: 'prop' }] })
      expect(changed, changed.text).toMatchObject({ ok: true })
      expect(planOf(designId).anchors.find((a) => a.id === 'anchor-1')).toMatchObject({ kind: 'prop', carrier: 'visual' })
      const removed = await lane.call('arrange_shots', { operationId: designId, remove: ['anchor-2'] })
      expect(removed, removed.text).toMatchObject({ ok: true })
      expect(removed.text).not.toContain('You have not seen this yet')
      expect(planOf(designId).anchors.map((a) => a.id)).toEqual(['anchor-1'])
    } finally {
      lane.dispose()
    }
  })

  it('撤销删镜：助手删中间一镜后撤销一次，三镜原样回来（提示词、模型、参考图、首帧、已生成的结果都在）', async () => {
    const lane = guardedLane()
    try {
      const designId = await lane.draftThree()
      const refUrl = 'nomi-local://project-1/ref-handcream.png'
      const videoUrl = 'nomi-local://project-1/shot-2-done.mp4'
      const keyframe = { enabled: true, prompt: '首帧：清晨窗光下的乳霜特写', modelKey: 'doc-img', modelVendor: 'acme' }
      // 给第二镜补全参考图、首帧设定，并在画布上挂一条已生成好的视频结果。
      byHand(designId, (plan) => ({
        ...plan,
        shots: plan.shots.map((shot) => (shot.shotId === 'shot-2'
          ? { ...shot, referenceBindings: { references: [{ url: refUrl }] }, keyframe }
          : shot)),
      }))
      useGenerationCanvasStore.setState({
        nodes: [{
          id: 'node-shot-2',
          kind: 'video',
          title: '第二镜',
          x: 0,
          y: 0,
          width: 320,
          height: 180,
          prompt: '第二镜：揉开吸收',
          status: 'success',
          result: { id: 'res-shot-2', type: 'video', url: videoUrl, createdAt: 1 },
          meta: { storyboardDesignId: designId, shotId: 'shot-2' },
        }] as never,
      })

      lane.nextTurn()
      // 第二镜刚补了参考图和首帧，先看过现状再删（走真实 seen 路径）。
      const seenFirst = await lane.call('arrange_shots', { operationId: designId, remove: ['shot-2'] })
      expect(seenFirst.text).toContain('You have not seen this yet')
      expect(planOf(designId).shots).toHaveLength(3)
      const removed = await lane.call('arrange_shots', { operationId: designId, remove: ['shot-2'] })
      expect(removed, removed.text).toMatchObject({ ok: true })
      expect(removed.text).not.toContain('You have not seen this yet')
      expect(planOf(designId).shots.map((s) => s.shotId)).toEqual(['shot-1', 'shot-3'])

      // 对助手说「撤回刚才那步」：走同一条撤销栈，一次把第二镜原样找回来。
      lane.nextTurn()
      const undone = await lane.call('undo', {})
      expect(undone, undone.text).toMatchObject({ ok: true })

      const restoredPlan = planOf(designId)
      expect(restoredPlan.shots.map((s) => [s.index, s.shotId, s.prompt])).toEqual([
        [1, 'shot-1', '第一镜：挤出护手霜'],
        [2, 'shot-2', '第二镜：揉开吸收'],
        [3, 'shot-3', '第三镜：产品定格'],
      ])
      expect(restoredPlan.shots[1]).toMatchObject({
        shotId: 'shot-2',
        prompt: '第二镜：揉开吸收',
        modelKey: 'doc-video',
        modelVendor: 'acme',
        referenceBindings: { references: [{ url: refUrl }] },
        keyframe,
      })
      const runtimes = deriveStoryboardRowRuntimes({
        plan: restoredPlan,
        designId,
        imageModelOptions: [],
        videoModelOptions: [],
        nodes: useGenerationCanvasStore.getState().nodes,
      })
      expect(runtimes[1]?.exec).toMatchObject({ status: 'done', displayUrl: videoUrl })

      // ⌘⇧Z 重做回到两镜，再 ⌘Z 又回到三镜。
      const store = useWorkbenchStore.getState()
      expect(store.redoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots.map((s) => s.shotId)).toEqual(['shot-1', 'shot-3'])
      expect(store.undoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots.map((s) => s.shotId)).toEqual(['shot-1', 'shot-2', 'shot-3'])
    } finally {
      lane.dispose()
    }
  })

  it('手工与助手交替撤销：手改一镜、助手挪一镜、撤销两次依次退回', async () => {
    const lane = guardedLane()
    try {
      const designId = await lane.draftThree()
      const handPrompt = '第一镜：创作者自己改过的开场'
      const edited = useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, (latest) => ({
        ...latest,
        shots: latest.shots.map((shot, idx) => (idx === 0 ? { ...shot, prompt: handPrompt } : shot)),
      }))
      expect(edited).toBeTruthy()

      lane.nextTurn()
      const moved = await lane.call('arrange_shots', { operationId: designId, move: { shotId: 'shot-2', toPosition: 3 } })
      expect(moved, moved.text).toMatchObject({ ok: true })
      expect(planOf(designId).shots.map((s) => [s.shotId, s.prompt])).toEqual([
        ['shot-1', handPrompt],
        ['shot-3', '第三镜：产品定格'],
        ['shot-2', '第二镜：揉开吸收'],
      ])

      const store = useWorkbenchStore.getState()
      // 第一次撤销：退回助手的挪镜，创作者手改的第一镜保留。
      expect(store.undoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots.map((s) => [s.shotId, s.prompt])).toEqual([
        ['shot-1', handPrompt],
        ['shot-2', '第二镜：揉开吸收'],
        ['shot-3', '第三镜：产品定格'],
      ])

      // 第二次撤销：退回创作者自己的手改，回到最初三镜。
      expect(store.undoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots.map((s) => [s.shotId, s.prompt])).toEqual([
        ['shot-1', '第一镜：挤出护手霜'],
        ['shot-2', '第二镜：揉开吸收'],
        ['shot-3', '第三镜：产品定格'],
      ])

      // 重做两次：先恢复手改，再恢复挪镜。
      expect(store.redoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots.map((s) => [s.shotId, s.prompt])).toEqual([
        ['shot-1', handPrompt],
        ['shot-2', '第二镜：揉开吸收'],
        ['shot-3', '第三镜：产品定格'],
      ])
      expect(store.redoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots.map((s) => s.shotId)).toEqual(['shot-1', 'shot-3', 'shot-2'])

      // 旧版 update_shots / add_shots 也走同一条撤销栈，且助手 undo 不会越过创作者后做的手改。
      lane.nextTurn()
      const patched = await lane.call('update_shots', { operationId: designId, items: [{ shotId: 'shot-3', prompt: '第三镜：助手改过' }] })
      expect(patched, patched.text).toMatchObject({ ok: true })
      const appended = await lane.call('add_shots', {
        media: 'video',
        model: 'doc-video@acme',
        operationId: designId,
        shots: [{ prompt: '第四镜：新补镜头', durationSec: 5 }],
      })
      expect(appended, appended.text).toMatchObject({ ok: true })
      expect(planOf(designId).shots).toHaveLength(4)
      expect(await lane.call('undo', {})).toMatchObject({ ok: true })
      expect(planOf(designId).shots).toHaveLength(3)
      // 创作者在助手改镜之后手改：助手再调 undo 必须拒收，不能静默覆盖创作者手改。
      useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, (latest) => ({
        ...latest,
        shots: latest.shots.map((shot) => (shot.shotId === 'shot-3' ? { ...shot, prompt: '第三镜：创作者手改定稿' } : shot)),
      }))
      const stale = await lane.call('undo', {})
      expect(stale.ok).toBe(false)
      expect(planOf(designId).shots.find((s) => s.shotId === 'shot-3')?.prompt).toBe('第三镜：创作者手改定稿')
      // 创作者自己按两次 ⌘Z 依次退回自己的手改与助手的 update_shots。
      expect(store.undoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots.find((s) => s.shotId === 'shot-3')?.prompt).toBe('第三镜：助手改过')
      expect(store.undoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots.find((s) => s.shotId === 'shot-3')?.prompt).toBe('第三镜：产品定格')
    } finally {
      lane.dispose()
    }
  })

  it('逐字打字合并为一步：助手删第三镜后，手工往第一镜逐字打 60 个字，撤两次先退整段字、再找回第三镜', async () => {
    const lane = guardedLane()
    try {
      const designId = await lane.draftThree()
      lane.nextTurn()
      const removed = await lane.call('arrange_shots', { operationId: designId, remove: ['shot-3'] })
      expect(removed, removed.text).toMatchObject({ ok: true })
      expect(planOf(designId).shots.map((s) => s.shotId)).toEqual(['shot-1', 'shot-2'])

      // 模拟创作者在第一镜主提示词框逐字打 60 个字（与 PromptSkeletonSegments / useNomiTiptapEditor 每字写口一致）。
      const typed = '一二三四五六七八九十'.repeat(6)
      expect(typed).toHaveLength(60)
      for (const ch of typed) {
        useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, (latest) =>
          editShot(latest, 'shot-1', (shot) => ({ prompt: shot.prompt + ch })),
        )
      }
      expect(planOf(designId).shots[0]?.prompt).toBe(`第一镜：挤出护手霜${typed}`)

      const store = useWorkbenchStore.getState()
      // 第一次 ⌘Z：整段 60 个字一步退完，仍剩两镜。
      expect(store.undoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots.map((s) => [s.shotId, s.prompt])).toEqual([
        ['shot-1', '第一镜：挤出护手霜'],
        ['shot-2', '第二镜：揉开吸收'],
      ])

      // 第二次 ⌘Z：没被 50 步上限挤掉，助手删掉的第三镜完整回来。
      expect(store.undoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots.map((s) => [s.index, s.shotId, s.prompt])).toEqual([
        [1, 'shot-1', '第一镜：挤出护手霜'],
        [2, 'shot-2', '第二镜：揉开吸收'],
        [3, 'shot-3', '第三镜：产品定格'],
      ])

      // 离开格子封口 / 换镜 / 换到首帧格，都另起一步，不和上一段打字混成一步。
      useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, (latest) =>
        editShot(latest, 'shot-1', (shot) => ({ prompt: shot.prompt + 'A' })),
      )
      useWorkbenchStore.getState().sealStoryboardHistory(designId)
      useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, (latest) =>
        editShot(latest, 'shot-1', (shot) => ({ prompt: shot.prompt + 'B' })),
      )
      useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, (latest) =>
        editShot(latest, 'shot-2', (shot) => ({ prompt: shot.prompt + 'C' })),
      )
      expect(store.undoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots[1]?.prompt).toBe('第二镜：揉开吸收')
      expect(planOf(designId).shots[0]?.prompt).toBe('第一镜：挤出护手霜AB')
      expect(store.undoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots[0]?.prompt).toBe('第一镜：挤出护手霜A')
      expect(store.undoStoryboardPlan('doc', designId)).toBe(true)
      expect(planOf(designId).shots[0]?.prompt).toBe('第一镜：挤出护手霜')
    } finally {
      lane.dispose()
    }
  })

  it('点生成时软件补了参考图：不占撤销步，撤一次退回上一步自己的改动且参考图仍在，自己删过的参考图不重现', async () => {
    const store = useWorkbenchStore.getState()
    const created = store.addStoryboardDesign({
      initiator: 'user',
      documentId: 'doc',
      source: {
        title: '林薇短片',
        anchors: [{ id: 'a-linwei', name: '林薇', kind: 'character', carrier: 'visual', description: '短发女生' }],
        shots: [{
          index: 1,
          shotId: 'shot-1',
          durationSec: 5,
          anchorIds: [],
          prompt: '林薇走进房间',
          modelKey: 'seedance-2-5',
          modelVendor: 'kie',
          modeId: 'omni',
        }],
      },
    })
    expect(created).toBeTruthy()
    const designId = created!.id

    // 创作者先自己改一句提示词（记作 1 步）。
    useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, (latest) =>
      editShot(latest, 'shot-1', () => ({ prompt: '林薇走进房间，回头看' })),
    )

    // 参考卡在画布上出图了；点「生成」触发 runStoryboardAction -> actionGuard.refreshReferences() 补参考图。
    const anchorUrl = 'nomi-local://project-1/linwei.png'
    useGenerationCanvasStore.setState({
      nodes: [{
        id: 'node-anchor-linwei',
        kind: 'image',
        title: '林薇',
        x: 0,
        y: 0,
        width: 240,
        height: 240,
        prompt: '短发女生',
        status: 'success',
        result: { id: 'res-linwei', type: 'image', url: anchorUrl, createdAt: 1 },
        meta: { storyboardDesignId: designId, anchorId: 'a-linwei' },
      }] as never,
    })

    const activeKeys = new Set<string>()
    await runStoryboardAction({
      projectId: binding.projectId,
      documentId: 'doc',
      designId,
      plan: planOf(designId),
      shotIds: ['shot-1'],
      actionKey: 'shot:shot-1',
      activeKeys,
      onPendingChange: () => undefined,
      onStart: () => undefined,
      onFailure: (error) => { throw error },
      unavailable: () => { throw new Error('unavailable') },
      action: async (context) => { await context.actionGuard!.refreshReferences() },
    })

    expect(planOf(designId).shots[0]?.referenceBindings?.image_ref?.map((r) => r.url)).toEqual([anchorUrl])
    expect(planOf(designId).shots[0]?.prompt).toBe(`林薇${encodeMention(anchorUrl)}走进房间，回头看`)

    // 按一次 ⌘Z：撤的是创作者刚才那句「，回头看」，软件补上的参考图仍在。
    expect(useWorkbenchStore.getState().undoStoryboardPlan('doc', designId)).toBe(true)
    expect(planOf(designId).shots[0]?.prompt).toBe(`林薇${encodeMention(anchorUrl)}走进房间`)
    expect(planOf(designId).shots[0]?.referenceBindings?.image_ref?.map((r) => r.url)).toEqual([anchorUrl])

    // 创作者自己把这张参考图删掉，再改一次提示词后按 ⌘Z / ⌘⇧Z：自己删过的参考图绝不能再冒出来。
    useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, (latest) =>
      editShot(latest, 'shot-1', (shot) => {
        const next = removeReferenceWithMention(shot.prompt, shot.referenceBindings, 'image_ref', anchorUrl)!
        return { referenceBindings: next.bindings, prompt: next.prompt }
      }),
    )
    expect(planOf(designId).shots[0]?.referenceBindings?.image_ref ?? []).toEqual([])
    useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, (latest) =>
      editShot(latest, 'shot-1', () => ({ prompt: '林薇走进房间，关灯' })),
    )
    expect(useWorkbenchStore.getState().undoStoryboardPlan('doc', designId)).toBe(true)
    expect(planOf(designId).shots[0]?.prompt).toBe('林薇走进房间')
    expect(planOf(designId).shots[0]?.referenceBindings?.image_ref ?? []).toEqual([])
    expect(useWorkbenchStore.getState().redoStoryboardPlan('doc', designId)).toBe(true)
    expect(planOf(designId).shots[0]?.prompt).toBe('林薇走进房间，关灯')
    expect(planOf(designId).shots[0]?.referenceBindings?.image_ref ?? []).toEqual([])
  })
})
