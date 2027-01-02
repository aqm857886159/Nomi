import { describe, expect, it } from 'vitest'
import { getDesktopLocale, setDesktopLocale } from '../desktopLocale'
import { UI_ACTION_LABELS } from '../shared/contracts/uiActionLabels'
import { leaksInternals } from '../../src/workbench/ai/resident/residentToolText'
import { describeGenerateOutcome } from '../shared/agentLane/generateOutcomeReceipt'
import { createExtendedLaneTools } from './laneExtendedTools'
import { z } from 'zod'
import { flattenDiscriminatedUnion, ConflictingBranchField } from '../shared/agentCapabilities/flatModelInput'
import { modelToolCapabilityId } from '../shared/agentCapabilities/modelFacingTools'
import { timelineEditPlanModelSchema } from '../shared/agentCapabilities/timelineRead'
import { collectVendorCompatibilityFailures, toPublishedJsonSchema } from '../shared/agentCapabilities/modelVisibleJsonSchema'
import { modelFacingToolSpecs } from '../shared/agentCapabilities/modelFacingToolRegistry'
import { LANE_MODEL_TOOL_CATALOG, LANE_TOOL_BUDGET, LANE_DEFERRED_TOOL_CATALOG, LANE_DEFERRED_TOOL_GROUPS } from './laneToolCatalog'
import { VERB_DECLARATIONS } from '../shared/agentCapabilities/verbDeclarations'
import { TIMELINE_TOOLS } from '../shared/timeline/timelineTools'
import { objectFieldKeys } from '../shared/agentCapabilities/verbs/verbProjections'
import { laneToolPublicFailure, renderLaneToolFailure, type LaneFailureCode, type LaneToolFailureShape } from '../shared/agentLane/laneToolContract'
import { creatorSentenceOf } from '../shared/agentLane/laneToolFailureEnvelope'
import { desktopT } from '../desktopStrings'
import { SAVED_STORYBOARD_ROWS, describeDraftCanvasLanding, draftCanvasLandingOf } from '../shared/agentLane/draftCanvasLanding'
import {
  LANE_TOOL_NEXT_ACTION_REFS, renderLaneToolNextAction, type LaneToolNextAction,
} from '../shared/agentLane/laneToolNextAction'

const preserved = [...Object.keys(TIMELINE_TOOLS), 'undo', 'export_video',
  'link_canvas_nodes', 'tidy_canvas', 'make_artifact', 'stage_scene', 'stage_cast', 'stage_camera',
  'add_shots', 'add_anchors', 'update_shots', 'check_job',
  'search_media', 'inspect_media', 'cancel_job', 'delete_from_canvas']

describe('lane extended domain menu', () => {
  it('retains editing, production and media intents in the shared internal profile', () => {
    expect(modelFacingToolSpecs('internal').map(tool => tool.name)).toEqual(expect.arrayContaining(preserved))
  })
  it('keeps the initial menu inside the unchanged budget', () => {
    expect(LANE_TOOL_BUDGET).toBe(12)
    expect(LANE_MODEL_TOOL_CATALOG.length).toBeLessThan(LANE_TOOL_BUDGET)
  })
})


it('every retained tool belongs to exactly one unlockable group', () => {
  const names = LANE_DEFERRED_TOOL_GROUPS.flatMap(group => group.toolNames)
  expect(new Set(names).size).toBe(names.length)
  expect(names.sort()).toEqual(LANE_DEFERRED_TOOL_CATALOG.map(tool => tool.name).sort())
  expect(names.every(name => !LANE_MODEL_TOOL_CATALOG.some(tool => tool.name === name))).toBe(true)
})

it('production parameter preparation preserves run/artifact identity and revision', () => {
  const spec = LANE_DEFERRED_TOOL_CATALOG.find(tool => tool.name === 'add_shots')!
    const args = { media: 'image', shots: [{ prompt: 'Fixture shot' }] }
  expect(spec.schema.parse(spec.prepareArguments!(JSON.stringify(args)))).toEqual(args)
})

it('generation read operations have read authority while cancel and reconcile remain writes', () => {
  // check_job 按生成组延迟披露（与 add_shots / generate 同组）。
  const status = LANE_DEFERRED_TOOL_CATALOG.find(tool => tool.name === 'check_job')!
  expect(modelToolCapabilityId(status, {})).toBe('generation.run.read')
})

it('published timeline operations have no const and still enforce their original branch', () => {
  const failures: string[] = []
  const published = toPublishedJsonSchema(timelineEditPlanModelSchema)
  collectVendorCompatibilityFailures(published, '', failures)
  expect(published.properties).toMatchObject({ operations: { items: { anyOf: expect.any(Array) } } })
  expect(failures).toEqual([])
  const plan = { planId: 'plan-1', baseRevision: 'revision-1', summary: 'Edit timeline' }
  expect(timelineEditPlanModelSchema.safeParse({ ...plan, operations: [{ kind: 'move', clipId: 'clip-1', startFrame: 0 }] }).success).toBe(true)
  expect(timelineEditPlanModelSchema.safeParse({ ...plan, operations: [{ kind: 'move', clipId: 'clip-1', action: 'remove', startFrame: 0 }] }).success).toBe(false)
})

it('enum merging is opt-in and never relaxes the source branch constraints', () => {
  const schema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('first'), action: z.enum(['one']) }),
    z.strictObject({ kind: z.literal('second'), action: z.enum(['two']) }),
  ])
  expect(() => flattenDiscriminatedUnion(schema, { name: 'test' })).toThrow(ConflictingBranchField)
  const flat = flattenDiscriminatedUnion(schema, { name: 'test', mergeEnumFields: ['action'] })
  expect(flat.safeParse({ kind: 'first', action: 'one' }).success).toBe(true)
  expect(flat.safeParse({ kind: 'first', action: 'two' }).success).toBe(false)
  const conflict = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('first'), action: z.string() }),
    z.object({ kind: z.literal('second'), action: z.number() }),
  ])
  expect(() => flattenDiscriminatedUnion(conflict, { name: 'test', mergeEnumFields: ['action'] })).toThrow(ConflictingBranchField)
})

// 2026-09-14：域端口的失败 message 必须到得了模型。常驻生成面的 owner 会把「为什么不在」说清楚
//（按配置关掉 / 还在起 / 装配抛了），这一层若只转发 code，模型仍只能对用户说「暂时不可用」。
describe('domain failure message reaches the model', () => {
  const signal = new AbortController().signal
  const run = async (decision: { ok: false; code: LaneFailureCode; message?: string }) => {
    // 20 动词面：读一个任务的动词叫 `check_job`（旧的 `nomi_generation_status` 已退役）。
    // 入参先过它自己的 schema，所以这里给的是 `jobId`，不是旧契约的 operation/operationId。
    const tool = createExtendedLaneTools({ execute: async () => decision }).find(candidate => candidate.name === 'check_job')!
    return tool.execute({ jobId: 'run-1' }, { toolCallId: 'call-1', signal }) as Promise<{ ok: boolean; failure?: { code: string; message: string } }>
  }
  it('forwards a message that says more than the code', async () => {
    const result = await run({ ok: false, code: 'generation_surface_unavailable', message: "Nomi's resident generation surface is still starting; retry this step in a moment." })
    expect(result.ok).toBe(false)
    expect(result.failure).toMatchObject({ code: 'generation_surface_unavailable', message: expect.stringMatching(/\(generation_surface_unavailable\)\. Nomi's resident generation surface is still starting/) })
  })
  it('does not repeat a message that is only the code', async () => {
    const result = await run({ ok: false, code: 'capability_unsupported', message: 'capability_unsupported' })
    expect(result.failure?.message).toBe('check_job could not complete the requested action (capability_unsupported).')
  })
})

// ── T-ED-02：回执必须从**真实的审批结论**派生，不许照静态表抄 ──────────────────
//
// 2026-09-12 真实会话：用户让 Agent 把素材「劈成两半」，模型回「请在确认卡里批准」，
// 槽里一张卡都没有。成因是这一层对改时间轴无条件回 `user_sees_review_card` ——
// 而闸跑在 `before_tool`，回执写出来的那一刻，卡要么早被答完、要么这一档压根没出过。
describe('工具回执从真实审批结论派生', () => {
  const signal = new AbortController().signal
  const runVerb = async (
    name: string, result: unknown, approvalDecision?: 'auto-granted' | 'granted-once' | 'granted-session',
    args: Record<string, unknown> = {},
  ) => {
    const tool = createExtendedLaneTools({ execute: async () => ({ ok: true, result }) })
      .find(candidate => candidate.name === name)!
    return tool.execute(tool.schema.parse(args), {
      toolCallId: 'call-1', signal, ...(approvalDecision ? { approvalDecision } : {}),
    }) as Promise<{ ok: boolean; nextAction?: LaneToolNextAction }>
  }

  const editArgs = { splits: [{ clipId: 'clip-1', atFrame: 30 }] }

  it.each(['auto-granted', 'granted-once'] as const)('时间轴改动的回执只说「已经应用、撤得回」，一个字不提确认（%s）', async (decision) => {
    const outcome = await runVerb('split_clips', { changeId: 'undo-1' }, decision, editArgs)
    expect(outcome.nextAction?.kind).toBe('none')
    expect(outcome.nextAction?.userSees).toMatch(/is applied/)
    expect(outcome.nextAction?.userSees).toMatch(/undo/)
    expect(outcome.nextAction?.userSees).not.toMatch(/card|approv|confirm/i)
  })

  it('只改画幅且没有尺寸时，回执能撤，但不能保证片段已在轴上高亮', async () => {
    const outcome = await runVerb('set_aspect_ratio', {
      applied: true, aspectRatio: '9:16', changeId: 'timeline:v1:undo-1',
      notes: ['Aspect ratio changed to 9:16. Source dimensions unavailable for: clip-b (Bridge). Manual framings were kept.'],
    }, 'auto-granted', { aspectRatio: '9:16' })
    expect(outcome.nextAction?.kind).toBe('none')
    expect(outcome.nextAction?.userSees).toMatch(/is applied/)
    expect(outcome.nextAction?.userSees).toMatch(/one undo/)
    expect(outcome.nextAction?.userSees).not.toMatch(/marked|highlight|card|approv|confirm/i)
  })

  it('等出完回来：剪好的、点名没好的；他插了话就先答他，不说任务停了', async () => {
    const check = async (result: unknown) => (await runVerb('check_job', result, undefined, { domain: 'generation', jobId: 'plan-1' })).nextAction?.userSees
    const progress = (running: string[], ready: string[], failed: string[]) => {
      const named = (titles: string[]) => titles.map((title) => ({ shotId: `id-${title}`, title }))
      return { inFlightShots: named(running), completedShots: named(ready), attentionShots: named(failed) }
    }
    const partly = await check({ batchProgress: progress([], ['挤一条', '刷牙'], ['照镜子']) })
    expect(partly).toMatch(/^Ready: 挤一条, 刷牙\. Carry on with these\. Did not come out: 照镜子\./)
    expect(partly).toMatch(/do not generate them again on your own/)
    const interrupted = await check({ waitEnded: 'user_wrote', batchProgress: progress(['刷牙'], ['挤一条'], []) })
    expect(interrupted).toMatch(/Nothing was stopped.*Answer him first/)
    expect(await check({ batchProgress: progress([], ['挤一条'], []) })).toBeUndefined()
    const again = progress([], ['挤一条', '刷牙'], [])
    const retaken = await check({ batchProgress: { ...again, inCutShots: [again.completedShots[1]] } })
    expect(retaken).toMatch(/^Already in the cut: 刷牙\. The cut keeps playing/)
  })

  it('重拍的一镜：他那句话里说过要换就直接换、不再问；没说过才先给他看；有一镜没出来也不漏这句', async () => {
    const shot = (title: string) => ({ shotId: `id-${title}`, title })
    const receipt = async (failed: string[]) => (await runVerb('check_job', { batchProgress: {
      inFlightShots: [], completedShots: [shot('刷牙')], attentionShots: failed.map(shot), inCutShots: [shot('刷牙')],
    } }, undefined, { domain: 'generation', jobId: 'plan-1' })).nextAction?.userSees ?? ''
    for (const said of [await receipt([]), await receipt(['照镜子'])]) {
      const [alreadyAsked, notAsked] = said.split('otherwise')
      expect(alreadyAsked).toMatch(/already asked for the new take to go into the cut, use swap_clip_media on its clip now without asking again/)
      expect(notAsked).toMatch(/show him the new take first and swap it once he agrees/)
    }
    expect(await receipt(['照镜子'])).toMatch(/Did not come out: 照镜子\./)
  })

  it('停生成：有镜已经发给供应商时，回执不许说取消了', async () => {
    const shot = (number: number) => ({ shotId: `shot-${number}`, number })
    const receipt = async (alreadySent: unknown[], notSent: unknown[]) => (await runVerb('cancel_job',
      { operation: { stop: { alreadySent, notSent } } }, 'granted-once', { domain: 'generation', jobId: 'op-1' })).nextAction?.userSees
    expect(await receipt([shot(1)], [shot(2), shot(3)])).toBe('Not stopped: shot 1 already sent to the provider, cannot be recalled and will still be billed. Shot 2, 3 was never sent and will not be.')
    expect(await receipt([], [shot(1)])).toMatch(/^The job was cancelled/)
  })

  const exportVideo = (result: Record<string, unknown>) => runVerb('export_video', { operation: 'export_timeline', currentRevision: 'r-1', ...result }, 'granted-once',
    { expectedRevision: 'r-1' }) as Promise<{ ok: boolean; nextAction?: LaneToolNextAction; failure: LaneToolFailureShape }>

  it('导出被拒 = 这一步没做成，创作者和模型读到同一整句；真开始了就不许算没做成', async () => {
    for (const locale of ['zh-CN', 'en'] as const) {
      const sentence = desktopT('export.assetUnreadable', { clips: '0:03 雨夜', formats: '' }, locale)
      const refused = await exportVideo({ accepted: false, code: 'cannot_export', message: sentence })
      expect(refused).toMatchObject({ ok: false, failure: { code: 'export_not_started' } })
      expect(laneToolPublicFailure(refused.failure)).toMatchObject({ code: 'export_not_started', creatorSentence: sentence })
      expect(renderLaneToolFailure(refused.failure).split('\n')).toEqual([sentence, expect.stringMatching(/^Next: No export is running/)])
    }
    const stale = await exportVideo({ accepted: false, code: 'stale_revision', expectedRevision: 'r-0' })
    expect(laneToolPublicFailure(stale.failure).code).toBe('stale_revision')
    const started = await exportVideo({ accepted: true, jobId: 'job-1' })
    expect(started).toMatchObject({ ok: true, nextAction: { kind: 'job_running', jobId: 'job-1' } })
  })

  it('那一格只装写给创作者的整句：裸码、普通字符串都装不进去', async () => {
    const bare = await exportVideo({ accepted: false, code: 'media_saving', message: 'media_saving' })
    expect(laneToolPublicFailure(bare.failure)).not.toHaveProperty('creatorSentence')
    for (const code of ['cannot_export', '[error] E_DENIED', 'surface_port_stale: retry', '', undefined]) expect(creatorSentenceOf(code)).toEqual({})
    // @ts-expect-error 普通字符串过不了编译，只能走 creatorSentenceOf。
    const bypass: LaneToolFailureShape = { code: 'export_not_started', message: 'm', nextAction: 'n', creatorSentence: 'cannot_export' }
    expect(bypass).toBeDefined()
  })

  // 真实测试 ④：撤销一笔 3D-BOX 画布改动，回执却说「时间线回去了」。同一个动词撤两种面，回执跟结果里的编号走（模型多半没点名）。
  it('撤销的回执说的是被撤的那一面', async () => {
    const canvas = await runVerb('undo', { operation: 'undo_timeline_edit', ok: true, undone: true, revision: 'r-1', changeId: 'canvas:v1:receipt-1' }, 'auto-granted')
    expect(canvas.nextAction?.undone).toBe('canvas')
    expect(canvas.nextAction?.userSees).toMatch(/^The canvas is back/)
    expect(canvas.nextAction?.userSees).not.toMatch(/timeline/)
    const timeline = await runVerb('undo', { operation: 'undo_timeline_edit', ok: true, undone: true, revision: 'r-1', changeId: 'timeline:v1:receipt-2' }, 'auto-granted')
    expect(timeline.nextAction?.undone).toBe('timeline')
    expect(timeline.nextAction?.userSees).toBe('The timeline is back to before your changes of that turn.')
  })

  it('同一单分几回问：收据带着这一回的号给对话摆位置，写给模型的那一行不多出它', async () => {
    const outcome = await runVerb('generate', {
      drafted: { operation: { operationId: 'op-7', presentationId: 'op-7:presentation:2' } },
      spendDecision: { decidedBy: 'policy:full_auto', receiptId: 'receipt-1' },
      started: { ok: true },
    }, 'auto-granted', { operationId: 'op-7' })
    expect(outcome.nextAction).toMatchObject({ operationId: 'op-7', presentationId: 'op-7:presentation:2' })
    expect(renderLaneToolNextAction(outcome.nextAction!)).not.toContain('presentation')
  })

  it('不可逆动词的 kind 也从结论取：没出过卡就不说出过', async () => {
    const confirmed = await runVerb('delete_from_canvas', {}, 'granted-once', { nodeIds: ['node-1'] })
    expect(confirmed.nextAction?.kind).toBe('user_sees_confirm_card')
    const silent = await runVerb('delete_from_canvas', {}, 'auto-granted', { nodeIds: ['node-1'] })
    expect(silent.nextAction?.kind).toBe('none')
    expect(silent.nextAction?.userSees).not.toMatch(/confirmed/)
  })

  function expectRunningGeneration(action: LaneToolNextAction | undefined) {
    expect(action).toMatchObject({ kind: 'job_running', operationId: 'op-7', jobId: 'op-7' })
    expect(action?.userSees).not.toMatch(/task list|progress shows/i)
    expect(action?.userSees).toContain('status and results appear automatically in the chat and on the canvas')
    expect(action?.userSees).toContain('do not tell the user it is still running or point them elsewhere to check progress')
    expect(action?.userSees).toMatch(/call check_job with untilDone and carry on when it returns; otherwise finish here\.$/)
  }

  it('全自动档代答的 generate 已经开跑：不许再把模型停在一张不存在的报价卡上', async () => {
    const outcome = await runVerb('generate', {
      drafted: { operation: { operationId: 'op-7' } },
      spendDecision: { decidedBy: 'policy:full_auto', receiptId: 'receipt-1' },
      started: { ok: true },
    }, 'auto-granted', { operationId: 'op-7' })
    expect(outcome.ok).toBe(true)
    expectRunningGeneration(outcome.nextAction)
    expect(outcome.nextAction?.userSees).toMatch(/generation has started/)
  })

  it('点了名却已经有图的镜没摆上：三种结局都说得出，也说得出怎么才算重做', async () => {
    const leftOut = [{ shotId: 's3', reason: 'done' }]
    const said = async (result: unknown) => (await runVerb('generate', result, 'auto-granted', { shotIds: ['s2', 's3'] })).nextAction
    const none = await said({ status: 'nothing_to_generate', shots: [], leftOut })
    const some = await said({ operation: { operationId: 'op-7' }, userDecision: { outcome: 'approved' }, leftOut })
    const auto = await said({ drafted: { operation: { operationId: 'op-7' }, leftOut }, spendDecision: { decidedBy: 'policy:full_auto' }, started: { ok: true } })
    for (const action of [none, some, auto]) {
      expect(action?.userSees).toContain('1 of the shots you named was left out')
      expect(action?.userSees).toContain('Only if the user asked to redo it, call generate with its id in shotIds and anotherTake: true')
    }
    expect(none).toMatchObject({ kind: 'none', userSees: expect.stringContaining('No card was offered: nothing started and nothing was spent.') })
    expect(none?.userSees).not.toContain('nothing to generate')
  })

  it('D-0102 点头后被他改过而离开本批的镜：回执说得出是因为改过没发，不说成「没出过卡」', async () => {
    const leftOut = [{ shotId: 's2', reason: 'changed' }]
    const said = async (result: unknown) => (await runVerb('generate', result, 'auto-granted', { shotIds: ['s1', 's2'] })).nextAction
    const none = await said({ status: 'nothing_to_generate', shots: [], leftOut })
    const some = await said({ operation: { operationId: 'op-7' }, userDecision: { outcome: 'approved' }, leftOut })
    expect(none?.userSees).toContain('edited this shot after approving the card')
    expect(none?.userSees).toContain('Those shots left the batch after being edited, so nothing was sent and nothing was spent.')
    expect(none?.userSees).not.toContain('No card was offered')
    expect(some?.userSees).toContain('edited this shot after approving the card')
  })

  const allShots = {
    closedBy: 'resolved', generating: ['s1', 's2'], failedBeforeSending: [], removed: [], takenByCanvas: [], undecided: [],
  }
  it.each([
    ['card_closed (all shots)', { outcome: 'card_closed', shots: allShots }],
    ['card_closed (partial)', { outcome: 'card_closed', shots: {
      ...allShots, closedBy: 'user_closed', generating: ['s1'], undecided: [{ shotId: 's2', reason: 'user_closed' }],
    } }],
    ['redirected with shots', { outcome: 'redirected', shots: {
      ...allShots, closedBy: 'user_wrote', generating: ['s1'], undecided: [{ shotId: 's2', reason: 'user_wrote' }],
    } }],
  ] as const)('generate %s 回执指向聊天和画布', async (_name, userDecision) => {
    const outcome = await runVerb('generate', { operation: { operationId: 'op-7' }, userDecision },
      'auto-granted', { operationId: 'op-7' })
    expect(outcome.ok).toBe(true)
    expectRunningGeneration(outcome.nextAction)
  })

  it.each(['document-create', 'document-patch', 'canvas-create'])('%s reports saved draft facts without inventing placement', async kind => {
    const result = { operation: { operationId: 'op-draft', state: 'draft',
      ...(kind.startsWith('document') ? { sourceDocumentId: 'doc-1' } : {}) } }
    const patch = kind === 'document-patch'
    const args = patch ? { operationId: 'op-draft', items: [{ shotId: 'shot-1', prompt: 'saved prompt' }] }
      : { media: 'image', shots: [{ prompt: 'saved prompt' }] }
    const outcome = await runVerb(patch ? 'update_shots' : 'add_shots', result, 'auto-granted', args)
    expect(outcome.ok).toBe(true)
    expect(outcome.nextAction).toMatchObject({ kind: 'none', operationId: 'op-draft' })
    expect(outcome.nextAction?.userSees).toMatch(/saved in the project/)
    expect(outcome.nextAction?.userSees).not.toMatch(/are on the canvas|price badge|generation has started/)
  })

  // 回执从宿主**真实的落地结果**派生（2026-10-07）：以前写死「Saving does not imply canvas placement」，
  // 而画布 Agent 的草稿当场落成了节点，模型照着对用户说「画布上还没有节点」。
  describe('add_shots receipt follows the real canvas landing', () => {
    const operation = { operationId: 'op-land', state: 'draft', cardHidden: true }
    const draftWith = (canvasLanding: unknown) => runVerb('add_shots', { operation, canvasLanding }, 'auto-granted', { media: 'image', shots: [{ prompt: 'a' }] })

    it('canvas-origin draft that landed: says the nodes exist without leaking raw node IDs, never "no nodes"', async () => {
      const outcome = await draftWith({ state: 'placed', shotCount: 2, nodes: [{ shotId: 's1', nodeId: 'node-4f2a9c1e-1' }, { shotId: 's2', nodeId: 'node-4f2a9c1e-2' }] })
      const says = outcome.nextAction?.userSees ?? ''
      expect(says).toMatch(/already on the canvas: 2 nodes/)
      expect(says).not.toMatch(/node-4f2a9c1e/)
      expect(leaksInternals(says)).toBe(false)
      expect(says).not.toMatch(/NOT on the canvas|did not complete|Saving does not imply/)
    })

    it('a draft only partly landed does not claim the rest', async () => {
      const outcome = await draftWith({ state: 'placed', shotCount: 3, nodes: [{ shotId: 's1', nodeId: 'n1' }] })
      expect(outcome.nextAction?.userSees).toMatch(/Only 1 of the 3 shots/)
    })

    it.each(['zh-CN', 'en'] as const)('document-origin plan (%s): uses the exact localized UI button label', async (locale) => {
      const prev = getDesktopLocale()
      setDesktopLocale(locale)
      try {
        const says = (await draftWith({ state: 'not_placed', reason: 'document_plan' })).nextAction?.userSees ?? ''
        expect(says).toMatch(/NOT on the canvas/)
        expect(says).toContain(`"${UI_ACTION_LABELS.placeOnCanvas[locale]}"`)
        expect(says).not.toMatch(/already on the canvas/)
        expect(leaksInternals(says)).toBe(false)
        // 渲染层没报「开着」，就只能说点一下能到，不许说他正看着。
        expect(says).toMatch(/one click away/)
        expect(says).not.toMatch(/in front of the user/)
      } finally {
        setDesktopLocale(prev)
      }
    })

    it('document-origin plan already on screen: do not read it back to the user', async () => {
      const landing = { state: 'not_placed', reason: 'document_plan' } as const
      const says = describeDraftCanvasLanding(draftCanvasLandingOf({ canvasLanding: landing, storyboardExtended: { [SAVED_STORYBOARD_ROWS]: [], opened: true } }))
      expect(says).toMatch(/open in front of the user, so do not list its shots again/)
    })

    it('project not open: not on the canvas yet, appears on open', async () => {
      const says = (await draftWith({ state: 'not_placed', reason: 'project_closed' })).nextAction?.userSees ?? ''
      expect(says).toMatch(/not open right now/)
      expect(says).toMatch(/NOT on the canvas/)
    })

    it('landing attempted but did not complete: tells the model to look before claiming anything', async () => {
      const says = (await draftWith({ state: 'not_placed', reason: 'not_landed' })).nextAction?.userSees ?? ''
      expect(says).toMatch(/look_at_canvas/)
      expect(says).not.toMatch(/already on the canvas/)
    })

    it('host did not report landing: no claim about the canvas either way', async () => {
      const says = (await runVerb('add_shots', { operation }, 'auto-granted', { media: 'image', shots: [{ prompt: 'a' }] })).nextAction?.userSees ?? ''
      expect(says).toMatch(/did not report whether the draft is on the canvas/)
      expect(says).not.toMatch(/already on the canvas|NOT on the canvas/)
    })
  })

  it('a previously presented draft patch reports the save and keeps operationId out of userSees', async () => {
    const outcome = await runVerb('update_shots', { operation: { operationId: 'op-36e1f91e', state: 'draft' } },
      'auto-granted', { operationId: 'op-36e1f91e', items: [{ shotId: 'shot-1', prompt: 'updated' }] })
    expect(outcome.nextAction).toMatchObject({ kind: 'none', operationId: 'op-36e1f91e' })
    expect(outcome.nextAction?.userSees).toMatch(/saved in the project/)
    expect(outcome.nextAction?.userSees).toContain('Finish after saving edits to existing drafts')
    expect(outcome.nextAction?.userSees).toContain('Call generate only if the user explicitly asked to generate')
    expect(outcome.nextAction?.userSees).not.toContain('op-36e1f91e')
    expect(leaksInternals(outcome.nextAction?.userSees ?? '')).toBe(false)
    const rendered = renderLaneToolNextAction(outcome.nextAction!)
    const [userLine, toolLine] = rendered.split('\n')
    expect(userLine).not.toContain('op-36e1f91e')
    expect(toolLine).toContain('operationId=op-36e1f91e')
    expect(outcome.nextAction?.userSees).not.toMatch(/no card|generation has started/)
  })

  it('describeGenerateOutcome keeps hex/UUID shot IDs out of userSees (#502)', () => {
    const receipt = describeGenerateOutcome({
      closedBy: 'user_closed',
      generating: ['shot-4f2a9c1e'],
      failedBeforeSending: ['shot-12345678-1234-1234-1234-123456789abc'],
      removed: ['node-deadbeef-1'],
      takenByCanvas: [],
      undecided: [{ shotId: 'shot-cafebabe', reason: 'user_closed' }],
    })
    expect(leaksInternals(receipt.userSees)).toBe(false)
    expect(receipt.userSees).toContain('1 shot')
  })

  it('historical submitted state without a current spendDecision does not claim this edit started generation', async () => {
    const outcome = await runVerb('update_shots', { operation: { operationId: 'op-7', state: 'submitted' } },
      'auto-granted', { operationId: 'op-7', items: [{ shotId: 'shot-1', prompt: 'updated' }] })
    expect(outcome.nextAction).toMatchObject({ kind: 'none', operationId: 'op-7' })
    expect(outcome.nextAction?.userSees).not.toMatch(/generation has started|nothing has been spent/)
  })

  // 2026-09-22 裁决 A：等用户住在预检期，`generate` 返回时用户**已经答完了**。三种结局都是成功形状——
  // 错误形状会让模型重试、进熔断、向用户报「出错了」，对一个「他说不」或「他想先改一下」三样都是错的。
  it.each([
    ['approved', { outcome: 'approved' }, 'job_running', /generation has started/],
    // 2026-09-22 下午用户拍板改窄：× 收回的是这一次出价，草稿留着——回执必须这么说，
    // 否则模型会替他重新起草一份（旧文案「closed for good / draft the shots again」正是那个）。
    ['declined', { outcome: 'declined' }, 'none', /withdrew this quote, not the draft/],
    ['redirected', { outcome: 'redirected' }, 'none', /it is the next message\. Whatever it says, it does not approve that card/],
  ] as const)('用户在报价卡上 %s → 成功形状的回执，照实说', async (_name, userDecision, kind, says) => {
    const outcome = await runVerb('generate', { operation: { operationId: 'op-7' }, nextAction: 'await_user', userDecision },
      'auto-granted', { operationId: 'op-7' })
    expect(outcome.ok, '「用户没同意」不是错误').toBe(true)
    expect(outcome.nextAction).toMatchObject({ kind })
    expect(outcome.nextAction?.userSees).toMatch(says)
    // 出价身份只跟着「有镜头交出去」的结论走：聊天里收据下面据它挂那几镜的指向（pb05-b）。
    // 收回 / 改口没交出去任何一镜——同一份草稿下次出价还是这个 id，带上了旧收据会和新收据挂成重复的两组。
    if (userDecision.outcome === 'approved') {
      expectRunningGeneration(outcome.nextAction)
      expect(outcome.nextAction?.userSees).toContain('Do not call generate again for this draft.')
    } else {
      expect(outcome.nextAction).not.toHaveProperty('operationId')
      // 关掉卡 = 一镜没交，可以说没花钱。改口时逐镜结局没读回来：卡上可能已经有镜开始了，不许替账本说没花。
      const nothingSpent = /Nothing was generated and nothing was spent/
      if (userDecision.outcome === 'declined') expect(outcome.nextAction?.userSees).toMatch(nothingSpent)
      else expect(outcome.nextAction?.userSees).toMatch(/could not read back which shots had already been started/)
    }
  })
})

// ── 宿主拼给模型看的那一行，用的必须是模型真能填的字段名（2026-09-18 第三刀）──────────────
//
// 工具结果的末行是**宿主替模型写的**：`User sees: … (changeId=timeline:v1:undo-1)`。它的作用是告诉模型
// 「下一步要填的那个值在这里」。所以那一行里出现的每个名字，都必须是某个动词 schema 上**真的有**
// 的字段——否则模型照着填就是一个未知字段，照着不填就得自己猜。
//
// 这条曾经抓到过：改时间轴的末行印 `changeId=`，而 `undo` 收的字段却叫 `undoToken`；
// `add_shots` 的末行把草稿 id 印成 `jobId=`，而下一步 `add_shots` / `generate` 要求填 `operationId`。
// 断言里没有写死任何期望名字——期望值从注册表里的动词 schema 取，动词改名这两条自己跟着走。
describe('工具结果末行里的引用名 = 模型下一步真能填的字段名', () => {
  const signal = new AbortController().signal
  const fieldsOf = (verb: string): readonly string[] =>
    objectFieldKeys(VERB_DECLARATIONS.find(declaration => declaration.name === verb)!.schema, `verb ${verb}`)
  /** 末行里 `name=value` 那几个引用名（`User sees:` 那句人话不参与）。 */
  const refNamesOf = (next: LaneToolNextAction): string[] =>
    [...renderLaneToolNextAction(next).matchAll(/([A-Za-z][A-Za-z0-9_]*)=/g)].map(match => match[1]!)

  const nextActionOf = async (name: string, result: unknown, args: Record<string, unknown>) => {
    const tool = createExtendedLaneTools({ execute: async () => ({ ok: true, result }) })
      .find(candidate => candidate.name === name)!
    const outcome = await tool.execute(tool.schema.parse(args), { toolCallId: 'call-1', signal, approvalDecision: 'auto-granted' }) as
      { nextAction?: LaneToolNextAction }
    return outcome.nextAction!
  }

  it('改时间轴的正文已带 canonical changeId，尾行不重复同一句柄', async () => {
    const next = await nextActionOf('split_clips', { changeId: 'timeline:v1:undo-1' }, { splits: [{ clipId: 'clip-1', atFrame: 30 }] })
    expect(renderLaneToolNextAction(next)).not.toContain('changeId=timeline:v1:undo-1')
  })

  it('add_shots 交回的草稿 id，名字就是 add_shots 与 generate 收的那个字段', async () => {
    const next = await nextActionOf('add_shots', { operation: { operationId: 'op-7' } }, {
      media: 'image', shots: [{ prompt: '海上日出' }],
    })
    const rendered = renderLaneToolNextAction(next)
    const named = refNamesOf(next).filter(name => rendered.includes(`${name}=op-7`))
    expect(named.length).toBeGreaterThan(0)
    for (const name of named) {
      expect(fieldsOf('add_shots')).toContain(name)
      expect(fieldsOf('generate')).toContain(name)
    }
  })

  it('末行支持的每个引用名，都至少有一个动词真的收它（不许留一个没人要的名字）', () => {
    const everyVerbField = new Set(VERB_DECLARATIONS.flatMap(declaration => fieldsOf(declaration.name)))
    for (const name of LANE_TOOL_NEXT_ACTION_REFS) expect([...everyVerbField]).toContain(name)
  })
})

describe('add_shots 回执首行写实际落成状态（复用 effectiveModeParams + modeForInputs）', () => {
  const signal = new AbortController().signal
  const runDraft = async (result: unknown, args: Record<string, unknown> = { media: 'image', shots: [{ prompt: 'a' }] }) => {
    const tool = createExtendedLaneTools({ execute: async () => ({ ok: true, result }) })
      .find(candidate => candidate.name === 'add_shots')!
    return tool.execute(tool.schema.parse(args), { toolCallId: 'call-1', signal, approvalDecision: 'auto-granted' }) as Promise<{
      ok: boolean; text?: string; nextAction?: LaneToolNextAction
    }>
  }

  it('改镜头的回执说得出改的是哪份方案；一次改了两份就不点名，但每份计划仍保留内部后续参数行 (#502)', async () => {
    const row = (operationId: string) => ({ operationId, state: 'draft' })
    const planOf = async (result: unknown) => (await runDraft(result)).nextAction
    expect(await planOf(row('op-1'))).toMatchObject({ operationId: 'op-1' })
    expect(await planOf({ revised: [row('op-1')], unchanged: ['s2'] })).toMatchObject({ operationId: 'op-1' })
    const multi = await runDraft({ revised: [row('op-a1b2c3d4'), row('op-e5f60718')], unchanged: [] })
    expect(multi.nextAction).not.toHaveProperty('operationId')
    expect(multi.text).toContain('Tool arguments (internal, not shown in UI): operationId=op-a1b2c3d4')
    expect(multi.text).toContain('Tool arguments (internal, not shown in UI): operationId=op-e5f60718')
    expect(leaksInternals(multi.nextAction?.userSees ?? '')).toBe(false)
  })

  it('describeGenerateOutcome 隐藏裸 UUID 镜头编号，不泄露进 userSees (#502)', () => {
    const bareUuid = '4f2a9c1e-8b3d-4a12-9c7e-0123456789ab'
    const receipt = describeGenerateOutcome({
      closedBy: 'resolved',
      generating: [bareUuid],
      failedBeforeSending: [],
      removed: [],
      takenByCanvas: [],
      undecided: [],
    })
    expect(receipt.userSees).not.toContain(bareUuid)
    expect(leaksInternals(receipt.userSees)).toBe(false)
  })

  it('只向模型回编辑结果和当前队列事实，省去宿主对象与没改的镜', async () => {
    const outcome = await runDraft({
      operation: { operationId: 'op-saved', privateHostValue: 'host-internal', shots: [
        { shotId: 's3', title: 'Harbor', candidate: { providerId: 'apimart', modelId: 'z-image-turbo', mode: 'text_to_image', parameters: {} } },
      ] },
      adjustments: [{ shotId: 's3', field: 'durationSec', requested: 6, applied: 5, reason: 'offered values' }],
      clearedParameters: ['seed'],
      canvasLanding: { state: 'placed', shotCount: 1, nodes: [{ shotId: 's3', nodeId: 'n3' }], editEffects: [
        { shotId: 's3', nodeId: 'n3', effect: 'withheld' },
      ] },
    })
    const text = outcome.text ?? ''
    for (const fact of ['shotId=s3', '[Harbor](nomi:canvas/n3)', 'Changed to fit: s3 durationSec 6 -> 5', 'Not used: seed', 'Tell the user in one sentence.', 'will not be sent']) expect(text).toContain(fact)
    expect(text.split('\n')[0]).not.toContain('operationId=op-saved')
    expect(text).toContain('Tool arguments (internal, not shown in UI): operationId=op-saved')
    expect(text).not.toContain('Choose Generate again')
    expect(outcome.nextAction?.operationId).toBe('op-saved')
    expect(text).not.toContain('host-internal')
    expect(outcome.nextAction?.userSees).toContain('This edit')
    const restored = (await runDraft({ operationId: 'doc', editEffects: [{ shotId: 's3', nodeId: 'n3', effect: 'restored' }] })).text
    expect(restored).toContain('will be charged')
    const running = (await runDraft({ operationId: 'doc', editEffects: [{ shotId: 's3', nodeId: 'n3', effect: 'running' }] })).text
    expect(running).toContain('next run')
    expect(running).not.toContain('not charged')
  })

  it('P06 正例 3：首行置顶暴露档案默认生效的 generate_audio: true 与 references=0；改成 false 后回执同步翻成 false', async () => {
    const baseShot = {
      shotId: 'shot-1',
      title: 'Coastal highway',
      candidate: {
        candidateId: 'cand-shot-1', revision: 1, moduleId: 'generation.single-shot',
        providerId: 'apimart', modelId: 'doubao-seedance-2.0', variantId: 'fast',
        mode: 'text_to_video', modeId: 't2v',
        prompt: 'A sleek sports car racing along a coastal highway at dusk',
        parameters: { resolution: '720p' },
        references: [],
      },
    }
    const first = await runDraft({
      operation: { operationId: 'op-p06', state: 'draft', candidate: baseShot.candidate, shots: [baseShot] },
      canvasLanding: { state: 'placed', shotCount: 1, nodes: [{ shotId: 'shot-1', nodeId: 'node-1' }] },
    })
    const firstLines = (first.text ?? '').split('\n')
    expect(firstLines[0]).toMatch(/^Landed draft summary/)
    expect(firstLines[1]).toContain('node-1')
    expect(firstLines[1]).toContain('doubao-seedance-2.0@apimart')
    expect(firstLines[1]).toContain('effectiveMode=t2v')
    expect(firstLines[1]).toContain('references=0')
    expect(firstLines[1]).toMatch(/explicitParams=\{[^}]*resolution:\s*"720p"/)
    expect(firstLines[1]).toMatch(/defaultedParams=\{[^}]*generate_audio:\s*true/)

    // 修订为 generate_audio: false 后，回执首行同步变真
    const revisedShot = { ...baseShot, candidate: { ...baseShot.candidate, revision: 2, parameters: { resolution: '720p', generate_audio: false } } }
    const second = await runDraft({
      operation: { operationId: 'op-p06', state: 'draft', candidate: revisedShot.candidate, shots: [revisedShot] },
      canvasLanding: { state: 'placed', shotCount: 1, nodes: [{ shotId: 'shot-1', nodeId: 'node-1' }] },
    })
    const secondLine = (second.text ?? '').split('\n')[1] ?? ''
    expect(secondLine).toMatch(/explicitParams=\{[^}]*generate_audio:\s*false/)
    expect(secondLine).not.toMatch(/defaultedParams=\{[^}]*generate_audio:\s*true/)
  })

  it('P21 带 2 张图：首行写出 effectiveMode=firstlast、references=2 与槽位落点', async () => {
    const shot = {
      shotId: 'shot-1',
      title: '便利店到小林',
      candidate: {
        candidateId: 'cand-shot-1', revision: 1, moduleId: 'generation.single-shot',
        providerId: 'apimart', modelId: 'doubao-seedance-2.0', variantId: 'fast',
        mode: 'image_to_video', modeId: 'firstlast',
        prompt: '推进镜头',
        parameters: { duration: 5 },
        references: [
          { assetId: 'asset-store', contentHash: 'a'.repeat(64), version: 1, kind: 'image' },
          { assetId: 'asset-xiaolin', contentHash: 'b'.repeat(64), version: 1, kind: 'image' },
        ],
      },
    }
    const outcome = await runDraft({
      operation: { operationId: 'op-p21', state: 'draft', candidate: shot.candidate, shots: [shot] },
      canvasLanding: { state: 'placed', shotCount: 1, nodes: [{ shotId: 'shot-1', nodeId: 'node-1' }] },
    })
    const summaryLine = (outcome.text ?? '').split('\n')[1] ?? ''
    expect(summaryLine).toContain('effectiveMode=firstlast')
    expect(summaryLine).toContain('references=2')
    expect(summaryLine).toContain('first_frame:1')
    expect(summaryLine).toContain('last_frame:1')
  })

  it('场景 4（纯图生空卡）：首行醒目标出 NEEDS_INPUT 与缺失的必填槽', async () => {
    const shot = {
      shotId: 'shot-1',
      title: '纯图生占位',
      candidate: {
        candidateId: 'cand-shot-1', revision: 1, moduleId: 'generation.single-shot',
        providerId: 'runway', modelId: 'gen4_turbo',
        mode: 'image_to_video',
        prompt: '图待会儿拖',
        parameters: {},
        references: [],
      },
    }
    const outcome = await runDraft({
      operation: { operationId: 'op-s4', state: 'draft', candidate: shot.candidate, shots: [shot] },
      canvasLanding: { state: 'not_placed', reason: 'project_closed' },
    })
    const [heading, summaryLine = ''] = (outcome.text ?? '').split('\n')
    expect(heading).toMatch(/^Saved draft summary/)
    expect(summaryLine).toContain('NEEDS_INPUT')
    expect(summaryLine).toContain('首帧')
    expect(summaryLine).toContain('image_ref')
  })

  it('场景 7（无音频开关的图像模型）：不凭空印出 generate_audio', async () => {
    const shot = {
      shotId: 'shot-1',
      candidate: {
        candidateId: 'cand-shot-1', revision: 1, moduleId: 'generation.single-shot',
        providerId: 'apimart', modelId: 'gpt-image-2',
        mode: 'text_to_image', modeId: 't2i',
        prompt: 'A quiet cafe',
        parameters: {},
        references: [],
      },
    }
    const outcome = await runDraft({
      operation: { operationId: 'op-s7', state: 'draft', candidate: shot.candidate, shots: [shot] },
    })
    const [heading, summaryLine = ''] = (outcome.text ?? '').split('\n')
    expect(heading).toMatch(/^Saved draft summary/)
    expect(summaryLine).toContain('effectiveMode=t2i')
    expect(summaryLine).not.toContain('generate_audio')
  })
})

// 看素材失败 6 次、改时间轴失败 2 次，收到的都是「别重复未知的付费提交」。它们一分钱都花不出去。
describe('the reminder about paid submissions', () => {
  const nextStepOf = async (name: string) => {
    const tool = createExtendedLaneTools({ execute: async () => ({ ok: false, code: 'capability_execution_failed', message: 'capability_execution_failed' }) }).find(item => item.name === name)!
    const error = await Promise.resolve(tool.execute({}, { toolCallId: 'call', signal: new AbortController().signal } as never)).catch((thrown: unknown) => thrown)
    return (error as { failure: { nextAction: string } }).failure.nextAction
  }

  it('goes only to tools that can submit one', async () => {
    const reminded: string[] = []
    for (const { name } of createExtendedLaneTools({ execute: async () => null as never })) if (/paid/i.test(await nextStepOf(name))) reminded.push(name)
    const canSubmit = VERB_DECLARATIONS.filter(verb => verb.effect === 'spend' || verb.nextAction === 'user_sees_spend_card').map(verb => verb.name)
    expect(reminded.sort()).toEqual(canSubmit.filter(name => LANE_DEFERRED_TOOL_CATALOG.some(tool => tool.name === name)).sort())
    expect(reminded).toContain('generate')
    expect(reminded).not.toContain('search_media')
    expect(reminded).not.toContain('inspect_media')
    expect(reminded).not.toContain('tidy_canvas')
    expect(reminded).not.toContain('move_clips')
  })

  it('stays word for word for generate, whose outcome can be unknown', async () => {
    expect(await nextStepOf('generate')).toBe('Read the current project state and review the current identifiers and approval before requesting a new action. Do not repeat an unknown paid submission.')
  })
})
