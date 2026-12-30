import modelSchemaBaseline from '../../scripts/model-schema-baseline.json'
import toolFaceBaseline from '../../scripts/tool-face-baseline.json'
import { createLaneRepeatedFailureTracker } from './laneRepeatedFailure.mjs'
import { createLaneToolInputBoundary } from './laneToolInputBoundary.mjs'
// 特征测试：`add_shots` 的 25 种错写，逐条过**真 lane**——
// 入参边界（包在 pi 的 `prepareArguments` 上）→ pi 的 `validateToolArguments`（TypeBox）→ `execute` 里的契约 parse（Zod）
// → 传输适配器 → 起草准入（模型档案）。模型是本机 HTTP 假端点（逐字回放写好的工具调用），零额度。
//
// 这 25 条来自 Agent 质量调研的探针（它直接调动词 schema，**绕过了 pi 那一层**；真 lane 里大半先被 pi 拦下，
// 模型读到的是 pi 的默认正文 `- shots.0: must not have additional properties` + 整份入参回显，熔断一次都看不见）。
// 这里钉住的是修完之后模型读到的那一段：凡被拒，正文点名出错字段，并给出合法值 / 近似键 / 期望类型 / 范围之一；
// 面板拿到的信封带码和字段清单；同一个错连发时第 3 次起停。
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'

import { createHttpFixture, type FixtureReply } from '../../tests/agent-runtime/httpFixture.mjs'
import { createModuleRegistry } from '../capabilityCore/moduleRegistry'
import { DEFAULT_PROJECT_AGENT_APPROVAL_POLICY } from '../shared/agentCapabilities/capabilityApprovalPolicy'
import { resetSpendFixture, spendWorld } from '../capabilityCore/agentPanelSpendConfirmTestUtils'
import { laneToolMetaOf, laneToolTextOf, type LaneHandle } from '../shared/agentLane/laneContracts'
import { LaneDomainFailure } from '../shared/agentLane/laneToolContract'
import { timelineEditPlanModelSchema } from '../shared/agentCapabilities/timelineRead'
import type { GenerationProblemCode } from '../shared/generationProblem'
import { buildVideoModelCandidates } from '../shared/videoCapabilities'
import { createExtendedLaneTools } from './laneExtendedTools'
import { openLane } from './laneHost.mjs'
import { bindLaneTool, type LaneToolDescriptor, type LaneToolFailureEvent, type OpenLaneOptions } from './laneRuntimePort'
import { toModelVisibleSchema } from './laneToolSchema.mjs'
import { verbToTransportCall } from './laneVerbTransport'

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  resetSpendFixture()
})

// 和起草自纠闭环（`draftSelfCorrection.test.ts`）同一份注册表：合法键 / 时长范围 / 分辨率 / 变体全部由内置档案派生。
const anyParam = { type: 'any' } as const
const SCHEMA = { duration: { type: 'number' }, size: anyParam, resolution: anyParam, generate_audio: anyParam, seed: anyParam } as const
const registry = createModuleRegistry([{
  moduleId: 'generation.single-shot', version: '1.0.0',
  inputKinds: ['text', 'image', 'video'], outputKinds: ['video'],
  modes: ['text_to_video', 'image_to_video'],
  parameterSchema: SCHEMA,
  assetInputSchema: { references: { kind: 'asset', max: 30 } },
  providers: [{ providerId: 'apimart', models: [{ modelId: 'doubao-seedance-2.0', modes: ['text_to_video', 'image_to_video'], parameterSchema: SCHEMA,
    capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true } }] }],
}])
const videoModelCandidates = buildVideoModelCandidates([
  { provider: 'apimart', modelKey: 'doubao-seedance-2.0', label: 'Seedance 2.0' },
  { provider: 'apimart', modelKey: 'doubao-seedance-2.0-fast', label: 'Seedance 2.0 Fast' },
  { provider: 'apimart', modelKey: 'doubao-seedance-2.0-mini', label: 'Seedance 2.0 Mini' },
])

type Shot = Record<string, unknown>
/** 这条消息带上来的可用模型清单：`add_shots` 的完整名字在这里查（生产里由桌面端口在准备时捕获）。 */
const LANE_MODELS = [{ vendor: 'apimart', modelId: 'doubao-seedance-2.0', kind: 'video' as const, modelAlias: null }]
const shot = (extra: Shot = {}): Shot => ({ title: '纸船', prompt: '一只纸船在雨后的水洼里慢慢漂，清晨的光', ...extra })
const write = (extra: Shot = {}, settings: Shot = {}) => ({
  media: 'video', model: 'doubao-seedance-2.0@apimart', shots: [shot(extra)], ...settings,
})
const params = (settings: Shot) => write({}, { options: Object.entries(settings).map(([name, value]) => ({ name, value: String(value) })) })

type ToolResult = { readonly toolCallId: string; readonly toolName: string; readonly text: string; readonly isError: boolean; readonly failure?: Envelope }
type Envelope = { code: string; issues?: Array<Record<string, unknown>>; allowed?: string[]; problem?: { code: string; field?: string } }
const failureOf = (result: ToolResult): Envelope | undefined => result.failure

/** 脚本里的一项：一个 add_shots 调用的入参；或一次回复里的几个调用（`batch`）；或别的工具名（`named`）。 */
class Batch { constructor(readonly calls: ReadonlyArray<readonly [string, unknown]>) {} }
const batch = (...calls: ReadonlyArray<unknown>): Batch => new Batch(calls.map((call) => call instanceof Batch ? call.calls[0]! : ['add_shots', call] as const))
const named = (name: string, args: unknown): Batch => new Batch([[name, args]])
/** 放在一句话的脚本末尾：这一轮由宿主收掉，模型不会再被请求说那句 done（不写它，下一句话就会吃到这一轮剩下的 done）。 */
const CLOSED = Symbol('turn closed by the host')

/** 一条真 lane：每一句用户话之后，模型逐个发写好的调用（一次一个），最后说一句 done。 */
/** 桌面端的输入口：用户的话以带附加数据的消息（`nomi.input`）进 lane，发给模型时才转成 user（这里原样转文字）。 */
const DESKTOP_INPUT: NonNullable<OpenLaneOptions['input']> = {
  capture: () => ({ approvalPolicy: DEFAULT_PROJECT_AGENT_APPROVAL_POLICY }), activate: () => undefined, rewritePayload: (payload) => payload,
  providerContent: async (message) => (typeof message.content === 'string' ? message.content : ''),
}

async function runLane(turns: ReadonlyArray<readonly unknown[]>, options: {
  maxModelRequests?: number; toolLifecycle?: OpenLaneOptions['toolLifecycle']
  approval?: OpenLaneOptions['approval']
  /** 第 `at` 次模型请求到达假端点时（回复之前）做一件事，例如用户在这一刻排了一句话。 */
  duringRequest?: { at: number; run: (lane: LaneHandle) => Promise<unknown> }
  /** 按桌面端的形状发话：用户的话是 `nomi.input`（只在发给模型时才转成 user），不是 pi 的 user 消息。 */
  desktopInput?: boolean
  /** 除 add_shots 外一起挂上来的其他工具（测换条路 / 跨工具）。 */
  extraTools?: readonly LaneToolDescriptor[]
  /** 除 add_shots 外同时从同一个 extended port 启用的延迟工具名（如 update_shots）。 */
  includeExtendedTools?: readonly string[]
} = {}) {
  const world = spendWorld({ registry, videoModelCandidates })
  const adapter = world.transport('request')
  let executed = 0
  const enabledExtended = new Set(['add_shots', ...(options.includeExtendedTools ?? [])])
  const tools: LaneToolDescriptor[] = [
    ...createExtendedLaneTools({
      execute: async (call, signal) => { executed += 1; return adapter.tryExecute(verbToTransportCall(call, LANE_MODELS)!.call, signal) as never },
    }).filter((tool) => enabledExtended.has(tool.name)),
    ...(options.extraTools ?? []),
  ]
  let id = 0
  const replies: FixtureReply[] = turns.flatMap((items) => [
    ...items.filter((item) => item !== CLOSED).map((item) => ({ type: 'tool' as const,
      calls: (item instanceof Batch ? item.calls : [['add_shots', item] as const])
        .map(([name, args]) => ({ id: `call-${++id}`, name, arguments: args })) })),
    ...(items.at(-1) === CLOSED ? [] : [{ type: 'text' as const, text: 'done' }]),
  ])
  const during = options.duringRequest
  if (during) {
    const reply = replies[during.at - 1]!
    replies[during.at - 1] = { type: 'deferred', beforeReply: async () => { await during.run(lane!); return reply } }
  }
  const http = await createHttpFixture(replies)
  cleanups.push(http.close)
  const projectDir = makeTempDir('nomi-tool-input-boundary-')
  cleanups.push(() => cleanupTestTemp(projectDir))
  const events: LaneToolFailureEvent[] = []
  const lane: LaneHandle = await openLane({ fetch: globalThis.fetch, projectDir,
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
    systemPrompt: 'Tool input boundary fixture.', tools, onToolFailure: (event) => events.push(event),
    approval: options.approval,
    ...(options.maxModelRequests ? { limits: { maxModelRequests: options.maxModelRequests } } : {}),
    ...(options.toolLifecycle ? { toolLifecycle: options.toolLifecycle } : {}),
    ...(options.desktopInput ? { input: DESKTOP_INPUT } : {}) })
  const opened = lane
  cleanups.push(() => opened.close())
  const perTurn: number[] = []
  const queuedAfterTurn: string[][] = []
  for (const [index] of turns.entries()) {
    const before = http.requests.length
    await opened.execute({ kind: 'prompt', text: `起草镜头（第 ${index + 1} 句）。` })
    perTurn.push(http.requests.length - before)
    queuedAfterTurn.push(opened.projection().queues.map((queued) => queued.text))
  }
  const projection = opened.projection()
  const results: ToolResult[] = projection.parts.flatMap((part) => {
    if (part.kind !== 'tool' || (part.toolCall.status !== 'completed' && part.toolCall.status !== 'failed')) return []
    const failure = laneToolMetaOf(part.toolCall)?.failure as Envelope | undefined
    return [{
      toolCallId: part.toolCall.toolCallId,
      toolName: part.toolCall.name ?? part.toolCall.title,
      text: laneToolTextOf(part.toolCall),
      isError: part.toolCall.status === 'failed',
      ...(failure ? { failure } : {}),
    }]
  })
  return { results, events, drafted: results.filter((result) => !result.isError).length, requests: http.requests.length,
    perTurn, queuedAfterTurn, executed, projection, bodies: http.requests.map((request) => JSON.stringify(request.body)) }
}

/**
 * 25 条错写（Agent 质量调研探针的同一份输入）。`says` = 修完以后模型正文里必须有的那一行：出错字段 + 该填什么。
 * `code` = 面板拿到的信封码。`reason` = 起草准入拒收时信封里那个闭合原因码（`generationProblem.ts`），遥测也报它。
 * `problem` = 准入层没有字段清单、只有一个闭合原因的三条（以前叫「缺口」：只有散文，面板只能说笼统那句）。
 */
type Expect =
  | Readonly<{ accepted: true; why: string }>
  | Readonly<{ says: RegExp; code: string; path?: string; reason?: GenerationProblemCode }>
  | Readonly<{ problem: GenerationProblemCode; says: RegExp; code: string; field: string }>

const SAMPLES: ReadonlyArray<readonly [string, unknown, Expect]> = [
  ['ok-baseline', write(), { accepted: true, why: '对照' }],
  ['param-unknown-aspect_ratio', params({ duration: 4, aspect_ratio: '16:9' }),
    { accepted: true, why: '模型无此参数，收下并说清未使用' }],
  ['param-ratio-camel', write({}, { aspectRatio: '16:9', options: [{ name: 'aspectRatio', value: '4:3' }] }),
    { says: /Conflicting ratios.*keep one aspectRatio/, code: 'tool_arguments_invalid', path: 'aspectRatio' }],
  ['duration-out-of-range-0', write({ durationSec: 0 }), { says: /- durationSec: expected number\./, code: 'generation_input_invalid', reason: 'parameter_not_allowed', path: 'durationSec' }],
  ['duration-string', params({ duration: '4s' }), { says: /- durationSec: expected number\./, code: 'generation_input_invalid', reason: 'parameter_not_allowed', path: 'durationSec' }],
  ['duration-top-level', write({ duration: 4 }),
    { says: /- shots\.0\.duration: no such field here; did you mean "durationSec"\?/, code: 'tool_arguments_invalid', path: 'shots.0.duration' }],
  ['duration-99', write({ durationSec: 99 }), { says: /- durationSec: must be between 4 and 15\./, code: 'generation_input_invalid', reason: 'duration_not_in_mode', path: 'durationSec' }],
  ['resolution-4k', params({ resolution: '4k' }),
    { accepted: true, why: '分辨率落到该模式给出的合法值' }],
  ['resolution-1080P-case', params({ resolution: '1080P' }),
    { accepted: true, why: '分辨率按模式校正' }],
  ['bool-as-string', params({ generate_audio: 'yes' }),
    { says: /- parameters\.generate_audio: expected boolean\./, code: 'generation_input_invalid', reason: 'parameter_not_allowed', path: 'parameters.generate_audio' }],
  ['missing-prompt', write({}, { shots: [{ title: '纸船' }] }),
    { says: /- shots\.0\.prompt: required, but missing/, code: 'tool_arguments_invalid', path: 'shots.0.prompt' }],
  ['missing-media', { shots: [shot()] }, { says: /- media: required, but missing/, code: 'tool_arguments_invalid', path: 'media' }],
  ['bad-media', write({}, { media: 'movie' }),
    { says: /- media: value \(received "movie"\) is not allowed\. Use one of: image, video\./, code: 'tool_arguments_invalid', path: 'media' }],
  ['model-not-in-catalog', write({}, { model: 'sora-2@apimart' }),
    // 以前正文说「没有配置可用的视频模型」——对点名了 sora-2 的调用是误导（2026-11-08 真实轨迹里 39 题 9 次）。
    // 2026-11-15 起名字在 lane 这一侧按这条消息的可用清单查（宿主不再猜）：码与闭合原因和以前宿主那一层同一个
    // （面板照旧说「没有这个模型」，遥测照旧记 unknown_model）。字段行点名这一镜；有拼写相近的给最像的完整名字，
    // 一个都不像（这里清单里只有 Seedance）就指 list_models——拒收永远带下一步。
    { problem: 'unknown_model', field: 'model', says: /model sora-2@apimart is not in the model list[\s\S]*- model: value \(received sora-2@apimart\) is not allowed\. no model with this name; call list_models for full names\.[\s\S]*Next: Copy a full name exactly as list_models/, code: 'generation_input_invalid' }],
  ['model-as-object', write({}, { model: { providerId: 'apimart', modelId: 'doubao-seedance-2.0' } }),
    { says: /- model: expected string, received object/, code: 'tool_arguments_invalid', path: 'model' }],
  ['variant-in-params', params({ variant: 'fast' }),
    { accepted: true, why: '模型没有 variant，保留有效设置并说清未使用' }],
  ['variantId-wrong', write({}, { variantId: 'turbo' }),
    { says: /- variantId: value is not allowed\. Use one of: standard, fast, mini\./, code: 'generation_input_invalid', reason: 'parameter_not_allowed', path: 'variantId' }],
  ['unknown-top-field-ratio', write({}, { ratio: '16:9' }),
    { says: /- ratio: no such field here; did you mean "aspectRatio"\?/, code: 'tool_arguments_invalid', path: 'ratio' }],
  ['unknown-top-level', write({}, { bogus: '16:9' }),
    { says: /- bogus: no such field here; remove it\. Fields allowed here: shots, media, durationSec, model, variantId, modeId, aspectRatio, options, firstFrameModel, filmTableId, filmNote, beforeShotId, operationId\./, code: 'tool_arguments_invalid', path: 'bogus' }],
  ['shots-empty', write({}, { shots: [] }), { says: /- shots: needs at least 1 item/, code: 'tool_arguments_invalid', path: 'shots' }],
  ['shots-as-object', write({}, { shots: shot() }), { accepted: true, why: '工具的容忍步骤把单个对象包成数组（arrayFields）' }],
  ['options-json-string', write({}, { options: '{"duration":4}' }),
    { says: /- options: expected array, received string/, code: 'tool_arguments_invalid', path: 'options' }],
  ['references-object', write({ references: { url: 'a.png' } }),
    { says: /- shots\.0\.references: expected array, received object\./, code: 'tool_arguments_invalid', path: 'shots.0.references' }],
  ['references-unknown-id', write({ references: ['asset-nope'] }),
    { problem: 'parameter_not_allowed', field: 'references', says: /search_media/, code: 'generation_input_invalid' }],
  ['video-model-image-task', write({}, { media: 'image' }),
    { says: /makes video.*write media video, or choose a model for image/, code: 'tool_arguments_invalid', path: 'model' }],
]

it('模型写进参数的能点的链接：工具收到的、聊天里显示的都只剩名字', async () => {
  const seen: unknown[] = []
  const note = bindLaneTool({
    name: 'write_script', contractId: 'document.write', description: 'Write prose.', nextAction: 'none', effect: 'read', execution: { timeoutMs: 10_000 },
    describe: { does: 'Write prose.', useWhen: 'Writing.', notWhen: 'Not for shots.' },
    schema: z.object({ text: z.string() }).strict(), examples: [{ when: 'Write a line:', arguments: { text: 'x' } }],
  }, async (args) => { seen.push(args); return { ok: true, text: 'written' } })
  const run = await runLane([[named('write_script', { text: '接在 [镜 03](nomi:canvas/gen-3) 后面' })]], { extraTools: [note] })
  expect(seen).toEqual([{ text: '接在 镜 03 后面' }])
  expect(run.projection.parts.flatMap((part) => part.kind === 'tool' ? [part.toolCall.rawInput] : [])).toEqual([{ text: '接在 镜 03 后面' }])
})

it('keeps a settled absence for 512 call identities without refreshing reads', () => {
  const boundary = createLaneToolInputBoundary({
    turn: { batch: createLaneRepeatedFailureTracker().forMessage([]), isOver: () => false, end: () => {} }, specs: [],
  })
  const failureOf = (index: number, text = 'ordinary tool output') => boundary.failureOf({
    toolCallId: String(index), toolName: 'test-tool', args: undefined, text,
  })
  const stopped = 'test-tool was not run (tool_retry_stopped). Stop.'
  for (let index = 0; index < 512; index += 1) expect(failureOf(index)).toBeUndefined()
  expect(failureOf(0, stopped)).toBeUndefined()
  failureOf(512)
  expect(failureOf(1, stopped)).toBeUndefined()
  expect(failureOf(0, stopped)).toEqual({ code: 'tool_retry_stopped', recoveryAction: 'feedback' })
})

describe('25 种 add_shots 错写过真 lane：被拒的都点名字段、说该填什么', () => {
  for (const [name, args, expected] of SAMPLES) {
    it(name, async () => {
      const { results, events } = await runLane([[args]])
      expect(results).toHaveLength(1)
      const result = results[0]!
      if ('accepted' in expected) {
        expect(result.isError, result.text).toBe(false)
        expect(events).toEqual([])
        return
      }
      expect(result.isError).toBe(true)
      // 不再有整份入参回显、不再有裸 issue JSON。
      expect(result.text).not.toContain('Received arguments')
      expect(result.text).not.toMatch(/^\s*\[/m)
      const failure = failureOf(result)
      // 失败码不再为空：面板按码查本地话，熔断按码认墙，遥测按码计数——三个读者同一个码。
      expect(failure?.code).toBe(expected.code)
      // 起草准入的拒收带闭合原因：信封里有，遥测事件里也有（同一个码）；别的失败两处都没有。
      const reason = 'problem' in expected ? expected.problem : expected.reason
      const path = 'problem' in expected ? expected.field : expected.path
      // 断言对外的词表名，下面另外检查给模型的原路径。
      const field = path === 'bogus' ? 'unknown_field' : path?.split('.').at(-1)
      expect(events).toEqual([{ toolCallId: result.toolCallId, toolName: 'add_shots', code: expected.code, attempt: 1, breakerTripped: false,
        ...(reason ? { reason } : {}), ...(field ? { issues: [field] } : {}) }])
      expect(failure?.problem?.code).toBe(reason)
      expect(result.text).toMatch(expected.says)
      if ('problem' in expected) {
        // 宿主准入那一层的闭合原因不带字段清单；lane 这一侧查名字的那条（unknown_model）带——它知道是哪一镜。
        if (expected.problem !== 'unknown_model') expect(failure?.issues).toBeUndefined()
        expect(failure?.problem?.field).toBe(expected.field)
        return
      }
      if (expected.path) expect(failure?.issues?.map((issue) => issue.path)).toContain(expected.path)
      // 公开信封不带收到的值。
      expect(JSON.stringify(failure)).not.toContain('"received"')
    }, 30_000)
  }

  it('计数：19 条被拒，其中 2 条检查领域原因，另 6 条可用或可校正', () => {
    const rejected = SAMPLES.filter(([, , expected]) => !('accepted' in expected))
    expect(SAMPLES).toHaveLength(25)
    expect(rejected).toHaveLength(19)
    expect(rejected.filter(([, , expected]) => 'problem' in expected)).toHaveLength(2)
  })
})

const VALID = write()
const WRONG_SHAPE = write({ duration: 4 })
// 分辨率可校正。这里要验证真正拒收时仍会挡住同参重试，用不存在的版本。
const WRONG_VALUE = write({}, { variantId: 'turbo' })
/** 连续同参 2 次或渐进纠错 5 次失败正文末尾的「停」：先把再发一次的后果说清并指引 ask_user。 */
const STOP_IDENTICAL = /add_shots has failed 2 times with identical arguments since it last succeeded\. Do not send it again in this turn: one more call to it ends this turn at once\..*ask_user/s
const STOP_PROGRESSIVE = /add_shots has failed 5 times in a row since it last succeeded\. Do not send it again in this turn: one more call to it ends this turn at once\..*ask_user/s
const STOP = /add_shots has failed (?:2 times with identical arguments|5 times in a row) since it last succeeded\. Do not send it again in this turn: one more call to it ends this turn at once\..*ask_user/s
const STOPPED_HEAD = 'add_shots was not run (tool_retry_stopped). '
/** 停点那一次模型读到的话。这一轮已经没有下一次请求，所以它不许承诺「现在总结一下」这种这一轮兑现不了的事。 */
const TURN_OVER = /this turn ended here and this call did not run/
const distinctFields = (count: number) => Array.from({ length: count }, (_unused, index) => write({ [`bogus_${index}`]: 1 }))
const codes = (results: readonly ToolResult[]) => results.map((result) => failureOf(result)?.code ?? 'ok')

describe('同一个工具连败熔断：同参 2 次即停、渐进换字段纠错允许 5 次', () => {
  it.each([
    [2, '2 times with identical arguments'],
    [5, '5 times in a row'],
  ] as const)('同批 move_clips 政策拒绝不抵消错参，第 %i 批警告，下一批停', async (limit, warning) => {
    const name = 'move_clips'
    const denied = named(name, { moves: [{ clipId: 'a', beforeClipId: 'end' }] })
    const messages = Array.from({ length: 6 }, (_, i) =>
      batch(denied, named(name, { bad: limit === 2 ? 0 : i })))
    const { requests, bodies, results, events } = await runLane([messages], {
      approval: { workMode: () => 'ask', hasUserInterface: false, spendPolicy: () => ({ mode: 'request' }) },
      extraTools: createExtendedLaneTools({ execute: async () => { throw new Error('Unexpected edit') } })
        .filter(tool => tool.name === name),
    })
    expect(results[0]!.text).toContain('Ask mode only permits read-only Agent actions')
    expect(failureOf(results[1]!)?.code).toBe('tool_arguments_invalid')
    expect(requests).toBe(limit + 1)
    expect(bodies[limit - 1]).not.toContain('move_clips has failed')
    expect(bodies[limit]).toContain(`move_clips has failed ${warning}`)
    expect(events.filter(event => event.code === 'tool_arguments_invalid').map(event => event.attempt))
      .toEqual(Array.from({ length: limit }, (_, i) => i + 1))
    expect(codes(results.slice(-2))).toEqual(['tool_retry_stopped', 'tool_retry_stopped'])
  })

  it('普通预检拒绝收尾时仍发出同批错参警告，单独拒绝既不计次也不清零', async () => {
    const refusal = 'Wait for the user to select a shot.'
    const { requests, bodies, events } = await runLane([[WRONG_SHAPE, VALID, VALID, batch(WRONG_SHAPE, VALID), VALID]], {
      toolLifecycle: { prepare: async () => { throw new Error(refusal) }, approved: async () => {}, settled: () => {} },
    })
    expect(requests).toBe(5)
    expect(bodies[3]).not.toMatch(STOP)
    expect(bodies[4]).toContain(refusal)
    expect(bodies[4]).toMatch(STOP_IDENTICAL)
    expect(events.map(event => event.attempt)).toEqual([1, 2, 2])
  })

  it('同批同参不算重试，第二批的警告不拦同批余下调用，第三批再发才结束', async () => {
    const { results, events, requests, bodies } = await runLane([[
      batch(WRONG_SHAPE, WRONG_SHAPE), batch(WRONG_SHAPE, WRONG_VALUE), VALID,
    ]])
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'tool_arguments_invalid',
      'tool_arguments_invalid', 'generation_input_invalid', 'tool_retry_stopped'])
    expect(events.map(event => event.attempt)).toEqual([1, 1, 2, 2, 2])
    expect(events.map(event => event.breakerTripped)).toEqual([false, false, false, true, true])
    expect(bodies[1]).not.toMatch(STOP)
    expect(bodies[2]).toMatch(STOP_IDENTICAL)
    expect(requests).toBe(3)
  }, 60_000)

  it.each([true, false])('同批一次成功就清零，不能留下误导下一次请求的停用警告（成功在先 %s）', async successFirst => {
    const mixed = successFirst ? batch(VALID, WRONG_SHAPE) : batch(WRONG_SHAPE, VALID)
    const { results, requests, drafted } = await runLane([[WRONG_SHAPE, mixed, WRONG_SHAPE, VALID]])
    expect(results.some(result => STOP.test(result.text))).toBe(false)
    expect(results.some(result => failureOf(result)?.code === 'tool_retry_stopped')).toBe(false)
    expect(drafted).toBe(2)
    expect(requests).toBe(5)
  }, 60_000)

  it('同批六个未知工具名只算一次，下一批还能执行已注册的工具', async () => {
    const unknown = batch(...Array.from({ length: 6 }, (_, i) => named(`unknown_${i}`, {})))
    const { results, requests, drafted } = await runLane([[unknown, VALID]])
    expect(results.filter(result => result.isError)).toHaveLength(6)
    expect(drafted).toBe(1)
    expect(requests).toBe(3)
  }, 60_000)

  it('形状错同参连撞（pi 的立即结果）：第 1 次说哪错，第 2 次带上「停」，第 3 次不执行、这一轮到此结束', async () => {
    const { results, events, drafted, requests, executed, projection } = await runLane([Array(6).fill(WRONG_SHAPE)])
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'tool_arguments_invalid', 'tool_retry_stopped'])
    expect(results[0]!.text).toMatch(/did you mean "durationSec"/)
    expect(results[0]!.text).not.toMatch(STOP)
    expect(results[1]!.text).toMatch(/did you mean "durationSec"/)
    expect(results[1]!.text).toMatch(STOP_IDENTICAL)
    expect(results[2]!.text.startsWith(STOPPED_HEAD)).toBe(true)
    expect(results[2]!.text).toMatch(TURN_OVER)
    expect(results[2]!.text, '这一轮没有下一次请求了，不许让模型以为它还能「现在总结」').not.toMatch(/State your conclusion|\bnow\b/i)
    expect(requests, '第 4 次请求没有发出去：脚本里剩下的调用和那句 done 都没被要').toBe(3)
    expect(drafted).toBe(0)
    expect(executed).toBe(0)
    expect(projection.running).toBe(false)
    expect(events.map(({ attempt, breakerTripped, code }) => [code, attempt, breakerTripped])).toEqual([
      ['tool_arguments_invalid', 1, false], ['tool_arguments_invalid', 2, true],
      ['tool_retry_stopped', 2, true]])
  }, 60_000)

  it('准入层拒收（执行里的失败）同参连撞：第 2 次正文带上同一句「停」，第 3 次在入参边界拦下、这一轮结束', async () => {
    const { results, events, drafted, requests, executed } = await runLane([Array(6).fill(WRONG_VALUE)])
    expect(codes(results)).toEqual(['generation_input_invalid', 'generation_input_invalid', 'tool_retry_stopped'])
    expect(results[0]!.text).not.toMatch(STOP)
    expect(results[1]!.text).toMatch(STOP_IDENTICAL)
    // 拦截那句把上次拒收给的合法值当选项交出去。
    expect(results[1]!.text).toMatch(/offering the values this call would accept: standard, fast, mini\./)
    expect(results[2]!.text.startsWith(STOPPED_HEAD)).toBe(true)
    expect(requests).toBe(3)
    expect(executed, '前 2 次进了执行、被准入拒；停点那一次没进执行').toBe(2)
    expect(drafted).toBe(0)
    expect(events.map(({ attempt, breakerTripped }) => [attempt, breakerTripped])).toEqual([
      [1, false], [2, true], [2, true]])
  }, 60_000)

  it('工具自己准备步骤里的同参拒收同一条', async () => {
    const invalidShots = write({}, { shots: '[{' })
    const { results, requests } = await runLane([Array(4).fill(invalidShots)])
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'tool_arguments_invalid', 'tool_retry_stopped'])
    expect(results[1]!.text).toMatch(STOP_IDENTICAL)
    expect(requests).toBe(3)
  }, 60_000)

  it('before_tool 里准备那一步的同参领域拒收同一条：第 2 次带「停」，第 3 次在入参边界拦下', async () => {
    const refusal = () => new LaneDomainFailure({ code: 'capability_authority_invalid',
      message: 'Nomi could not prepare this domain action (capability_authority_invalid).',
      nextAction: 'Read the current project again and request a new action with its current identifiers and revision.' })
    const toolLifecycle: OpenLaneOptions['toolLifecycle'] = {
      prepare: async () => { throw refusal() }, approved: async () => undefined, settled: () => undefined }
    const { results, events, drafted, requests } = await runLane([Array(4).fill(VALID)], { toolLifecycle })
    for (const result of results.slice(0, 2)) expect(result.text).toMatch(/could not prepare this domain action \(capability_authority_invalid\)/)
    expect(results[0]!.text).not.toMatch(STOP)
    expect(results[1]!.text).toMatch(STOP_IDENTICAL)
    expect(results[2]!.text.startsWith(STOPPED_HEAD)).toBe(true)
    expect(requests).toBe(3)
    expect(drafted).toBe(0)
    expect(events.map(({ code, attempt, breakerTripped }) => [code, attempt, breakerTripped])).toEqual([
      ['capability_authority_invalid', 1, false], ['capability_authority_invalid', 2, true],
      ['tool_retry_stopped', 2, true]])
  }, 60_000)

  it('重复同一个错调用两次后即使换一次参数也会被前面同参墙拦住；纯渐进改不同字段允许走到第 5 次', async () => {
    const { results } = await runLane([[WRONG_SHAPE, WRONG_SHAPE, WRONG_VALUE]])
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'tool_arguments_invalid', 'tool_retry_stopped'])
    expect(results[0]!.text).not.toMatch(STOP)
    expect(results[1]!.text).toMatch(STOP_IDENTICAL)
  }, 60_000)

  it('每次换一个错字段 ×10（渐进纠错上限 5）：第 5 次带「停」，第 6 次停下、6 次请求', async () => {
    const { results, requests } = await runLane([distinctFields(10)])
    expect(codes(results)).toEqual([
      'tool_arguments_invalid', 'tool_arguments_invalid', 'tool_arguments_invalid',
      'tool_arguments_invalid', 'tool_arguments_invalid', 'tool_retry_stopped',
    ])
    expect(results[3]!.text).not.toMatch(STOP)
    expect(results[4]!.text).toMatch(STOP_PROGRESSIVE)
    expect(requests).toBe(6)
  }, 60_000)

  it('渐进改字段纠错（3 次渐进报错后第 4 次写对）→ 第 4 次照常执行并成功', async () => {
    const { results, requests, drafted } = await runLane([[...distinctFields(3), VALID]])
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'tool_arguments_invalid', 'tool_arguments_invalid', 'ok'])
    expect(drafted).toBe(1)
    expect(requests).toBe(5)
  }, 60_000)

  it('三处错分属三层（每次照报错逐层修复）→ 3 步渐进修复后第 4 次成功执行，不再被误杀', async () => {
    const allThree = write({}, { variantId: 'turbo', shots: '[{"duration":4}' })
    const twoLeft = write({ duration: 4 }, { variantId: 'turbo' })
    const oneLeft = WRONG_VALUE
    const { results, drafted, requests } = await runLane([[allThree, twoLeft, oneLeft, VALID]])
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'tool_arguments_invalid', 'generation_input_invalid', 'ok'])
    expect(drafted).toBe(1)
    expect(requests).toBe(5)
    expect(results[0]!.text).toContain("not valid JSON")
    expect(results[0]!.text).not.toMatch(/did you mean "durationSec"|standard, fast, mini/)
    expect(results[1]!.text).toMatch(/did you mean "durationSec"/)
    expect(results[2]!.text).toMatch(/Use one of: standard, fast, mini/)
  }, 60_000)

  it('用户再说一句话，墙倒掉：同一个工具改对了就照常执行', async () => {
    const { results, drafted, perTurn } = await runLane([[...Array(3).fill(WRONG_SHAPE), CLOSED], [VALID]])
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'tool_arguments_invalid', 'tool_retry_stopped', 'ok'])
    expect(drafted).toBe(1)
    expect(perTurn, '被收掉的那一轮 3 次；下一句话照常开始，起草 + done 两次').toEqual([3, 2])
  }, 60_000)

  it('桌面端的话（nomi.input）同样清零：每句话错一次、错满三句之后，第四句话里的调用照常执行', async () => {
    // 真 App 里用户的话不是 pi 的 user 消息；只认 user 时连败跨回合累加，第四句话的第一次调用就被收掉。
    const { results, drafted, perTurn } = await runLane([[WRONG_SHAPE], [WRONG_SHAPE], [WRONG_SHAPE], [VALID]], { desktopInput: true })
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'tool_arguments_invalid', 'tool_arguments_invalid', 'ok'])
    expect(drafted).toBe(1)
    expect(perTurn).toEqual([2, 2, 2, 2])
  }, 60_000)
})

describe('停点之后：这一轮真的结束了', () => {
  it('不再请求模型、不再执行工具、运行结束；停点之前做成的保留，没有悬着的调用或卡', async () => {
    const { results, requests, executed, drafted, projection } = await runLane([[VALID, ...Array(3).fill(WRONG_VALUE), ...Array(4).fill(VALID)]])
    expect(codes(results)).toEqual(['ok', 'generation_input_invalid', 'generation_input_invalid', 'tool_retry_stopped'])
    expect(requests, '停点那一次之后一次都没再请求').toBe(4)
    expect(executed, '第一次成功 + 两次同参被准入拒；停点那一次和它之后的都没执行').toBe(3)
    expect(drafted, '停点之前起草成功的那一条还在').toBe(1)
    expect(projection.running).toBe(false)
    expect(projection.pending, '没有一张卡悬着等人').toBeUndefined()
    const calls = projection.parts.filter((part) => part.kind === 'tool')
    expect(calls.filter((part) => part.kind === 'tool' && part.toolCall.status === 'in_progress')).toEqual([])
    expect(results.map((result) => result.toolCallId), '每一个调用都有结果，没有一条悬着').toEqual(
      calls.map((part) => (part.kind === 'tool' ? part.toolCall.toolCallId : '')))
  }, 60_000)

  it('停点那一刻用户排着的话不丢：这一轮收掉时还回队里（看得见、能撤回），下一句话连同它一起发给模型', async () => {
    const LATER = '另外，第二镜换成黄昏。'
    const { perTurn, bodies, queuedAfterTurn } = await runLane([[...Array(3).fill(WRONG_SHAPE), CLOSED], [VALID]],
      { duringRequest: { at: 3, run: (lane) => lane.execute({ kind: 'follow-up', text: LATER }) } })
    expect(perTurn).toEqual([3, 2])
    expect(queuedAfterTurn[0], '收掉那一轮时它被 pi 从队里拿走，宿主得把它放回去').toEqual([LATER])
    expect(bodies.slice(0, 3).some((body) => body.includes(LATER)), '它排在这一轮之后，这一轮的请求里不该有它').toBe(false)
    expect(bodies[3]).toContain(LATER)
    expect(queuedAfterTurn[1]).toEqual([])
  }, 60_000)

  it('同一批里：墙立着时先发被拦的、再发一个对的——两条都不执行，这一轮结束', async () => {
    const { results, requests, drafted } = await runLane([[...Array(2).fill(WRONG_SHAPE), batch(WRONG_SHAPE, VALID)]])
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'tool_arguments_invalid', 'tool_retry_stopped', 'tool_retry_stopped'])
    expect(results[3]!.text).toMatch(TURN_OVER)
    expect(drafted).toBe(0)
    expect(requests).toBe(3)
  }, 60_000)

  it('未知工具名（模型把名字写错）×10：不经过任何工具的入参边界，在未知工具上限后收掉，6 次请求', async () => {
    const { results, requests, executed, projection, bodies } = await runLane([Array(10).fill(named('draft_shot', VALID))])
    expect(results).toHaveLength(6)
    expect(results.every((result) => result.isError && result.toolName === 'draft_shot')).toBe(true)
    expect(bodies[4]).not.toContain('one more call to it ends this turn')
    expect(bodies[5]).toContain('one more call to it ends this turn')
    expect(requests).toBe(6)
    expect(executed).toBe(0)
    expect(projection.running).toBe(false)
  }, 60_000)
})

describe('宿主设了请求上限：上限判在请求入口，立即结果也绕不过去', () => {
  it('同一个形状错 ×10、上限 5：在同参停点（第 3 次）就停了，到不了上限', async () => {
    const { requests } = await runLane([Array(10).fill(WRONG_SHAPE)], { maxModelRequests: 5 })
    expect(requests).toBe(3)
  }, 60_000)

  it('全部执行成功、上限 5：5 次请求，5 次起草都执行（最后一次回复里的调用照常跑完），第 6 次请求不发', async () => {
    const { requests, drafted, results } = await runLane([Array(10).fill(VALID)], { maxModelRequests: 5 })
    expect(requests).toBe(5)
    expect(drafted).toBe(5)
    expect(results.some((result) => result.isError)).toBe(false)
  }, 60_000)

  it('同一批一个对的一个错的、上限 1：对的照常执行，下一次请求不发（修前错的那条是立即结果，绕过上限多要了 1 次）', async () => {
    const { requests, results, drafted, projection } = await runLane([[batch(VALID, WRONG_SHAPE)]], { maxModelRequests: 1 })
    expect(codes(results)).toEqual(['ok', 'tool_arguments_invalid'])
    expect(drafted).toBe(1)
    expect(requests).toBe(1)
    expect(projection.running).toBe(false)
  }, 60_000)
})

describe('正对照：做成的工作不被停', () => {
  it('30 步全成功（生产缺省不设上限）：31 次请求，30 次起草全执行，一次不被停', async () => {
    const { requests, drafted, results } = await runLane([Array(30).fill(VALID)])
    expect(requests).toBe(31)
    expect(drafted).toBe(30)
    expect(results.some((result) => result.isError)).toBe(false)
  }, 120_000)

  it('反例：起草 → 改参数 → 再起草，每步都成功，不被拦（不设上限、上限 5 都一样）', async () => {
    const steps = [VALID, params({ duration: 6, resolution: '720p', generate_audio: false }), write({ title: '纸船 · 第二版' })]
    for (const options of [{}, { maxModelRequests: 5 }]) {
      const { requests, results, drafted } = await runLane([steps], options)
      expect(drafted).toBe(3)
      expect(requests).toBe(4)
      expect(results.some((result) => result.isError)).toBe(false)
    }
  }, 60_000)

  it('错两次、第 3 次写对：这个工具的连败归零，之后照常', async () => {
    const { results, requests } = await runLane([[WRONG_SHAPE, WRONG_VALUE, VALID, WRONG_SHAPE, WRONG_VALUE, VALID]])
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'generation_input_invalid', 'ok', 'tool_arguments_invalid', 'generation_input_invalid', 'ok'])
    expect(results.some((result) => STOP.test(result.text))).toBe(false)
    expect(requests).toBe(7)
  }, 60_000)

  it('2 次同参错 + 7 对：同一轮里前面连错触发同参停点、后面换工具连对 7 次，止损不把后面的好请求掐掉', async () => {
    let readCount = 0
    const readScript = bindLaneTool({
      name: 'read_script',
      contractId: 'document.read',
      description: 'Read a script section.',
      nextAction: 'none',
      describe: {
        does: 'Read a script section.',
        useWhen: 'When reading a section.',
        notWhen: 'Not when drafting shots; use add_shots.',
        params: 'section is 1-based.',
      },
      effect: 'read',
      execution: { timeoutMs: 10_000 },
      schema: z.object({ section: z.number() }).strict(),
      examples: [{ when: 'Read a section:', arguments: { section: 1 } }],
    }, async (args) => {
      readCount += 1
      return { ok: true, text: `section ${(args as { section: number }).section}` }
    })
    const goodCalls = Array.from({ length: 7 }, (_unused, index) => named('read_script', { section: index + 1 }))
    const { results, requests, projection } = await runLane([[WRONG_SHAPE, WRONG_SHAPE, ...goodCalls]], {
      extraTools: [readScript],
    })
    expect(codes(results)).toEqual([
      'tool_arguments_invalid', 'tool_arguments_invalid',
      'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok',
    ])
    expect(results[1]!.text).toMatch(STOP_IDENTICAL)
    expect(results.some((result) => failureOf(result)?.code === 'tool_retry_stopped')).toBe(false)
    expect(readCount, '前面连错后换工具，后面 7 次好调用必须全部执行').toBe(7)
    expect(requests, '2 次错 + 7 次对 + 最后一句 done = 10 次请求，一次都没被提前掐掉').toBe(10)
    expect(projection.running).toBe(false)
  }, 60_000)

  it('before_tool 的 toolLifecycle.prepare 拒收（unknown_model）必须把 problem 落进结果信封', async () => {
    const toolLifecycle: OpenLaneOptions['toolLifecycle'] = {
      prepare: async () => {
        throw new LaneDomainFailure({
          code: 'generation_input_invalid',
          message: 'add_shots could not complete the requested action (generation_input_invalid): model ghost@apimart is not in the model list.',
          nextAction: 'Copy a full name from list_models.',
          problem: { code: 'unknown_model', field: 'model', nearest: 'doubao-seedance-2.0@apimart', next: 'use_nearest_model', retryable: true, charged: false },
        })
      },
      approved: async () => undefined,
      settled: () => undefined,
    }
    const { results, events } = await runLane([[VALID]], { toolLifecycle })
    expect(results).toHaveLength(1)
    expect(failureOf(results[0]!)).toMatchObject({
      code: 'generation_input_invalid',
      problem: { code: 'unknown_model', field: 'model', nearest: 'doubao-seedance-2.0@apimart' },
    })
    expect(events).toMatchObject([{ toolName: 'add_shots', code: 'generation_input_invalid', reason: 'unknown_model', issues: ['model'] }])
  }, 60_000)

  it('malformed JSON string in prepareArguments attaches structured failure envelope and trips repeated-failure breaker', async () => {
    const { results, events } = await runLane([
      [
        { shots: '[{"clientId":"s1","kind":"image"' },
        { shots: '[{"clientId":"s1","kind":"image"' },
      ],
    ])
    expect(codes(results)).toEqual(['tool_arguments_invalid', 'tool_arguments_invalid'])
    expect(results[0]!.text).toContain('not valid JSON')
    expect(failureOf(results[0]!)).toMatchObject({
      code: 'tool_arguments_invalid',
      issues: [{ path: 'shots', kind: 'invalid', expected: 'valid JSON' }],
    })
    expect(events.at(-1)).toMatchObject({ toolName: 'add_shots', code: 'tool_arguments_invalid', attempt: 2, breakerTripped: true })
  }, 60_000)
})

// 一格参数有好几种填法时，说明只认模型写的那一种：给错的可填值，它会照着再错一次。
it.each([
  ['改字写错动作', { kind: 'text', action: 'delete', clipId: 'c' }, 'action', 'Use one of: add, edit, style, time, layout, remove.'],
  ['转场写错动作', { kind: 'transition', action: 'add', fromClipId: 'a', toClipId: 'b' }, 'action', 'Use one of: set, remove.'],
  ['没有这种操作：列出全部', { kind: 'caption', action: 'remove', clipId: 'a' }, 'kind', 'Use one of: place, replace, move, remove, split, trim, source-window, ripple, transition, text, clip-audio, clip-framing, aspect.'],
  ['多写一格：只列这种操作能填的', { kind: 'move', clipId: 'a', startFrame: 3, targetTrackId: 'v' }, 'targetTrackId', 'Fields allowed here: kind, clipId, beforeClipId, startFrame, layer.'],
])('%s', (_name, operation, field, says) => {
  const boundary = createLaneToolInputBoundary({ turn: { batch: createLaneRepeatedFailureTracker().forMessage(['edit_plan']), isOver: () => false, end: () => {} }, specs: [] })
  const [tool] = boundary.wrap([{ name: 'edit_plan', parameters: toModelVisibleSchema(timelineEditPlanModelSchema, { toolName: 'edit_plan' }) }] as never)
  let text = ''
  try { (tool as unknown as { prepareArguments(args: unknown): unknown }).prepareArguments({ planId: 'p', baseRevision: 'r', summary: 's', operations: [operation] }) } catch (error) { text = String(error) }
  const lines = text.split('\n').filter((line) => line.includes('operations.0.'))
  expect(lines).toHaveLength(1)
  expect(lines[0]).toContain(`operations.0.${field}:`)
  expect(lines[0]).toContain(says)
})

it('preserves the caller identity through parsing, preflight, settlement and the retry wall', async () => {
  const events: LaneToolFailureEvent[] = []
  let stopped = false
  const boundary = createLaneToolInputBoundary({
    turn: { batch: createLaneRepeatedFailureTracker().forMessage(['read_script', 'write_script', 'look_at_canvas', 'read_script']),
      isOver: () => stopped, end: () => { stopped = true } },
    specs: [], onFailure: event => events.push(event),
  })
  const [tool] = boundary.wrap([{ name: 'read_script', parameters: { type: 'object' },
    prepareArguments: () => { throw new TypeError('Invalid field') } }])
  boundary.beginPreparingCall('parse')
  expect(() => tool!.prepareArguments()).toThrow()
  boundary.endPreparingCall('parse')
  await boundary.prepare('write_script', {}, () => z.string().parse(5), 'preflight')
  boundary.settle('look_at_canvas', true, undefined, {}, 'settled')
  stopped = true
  boundary.beginPreparingCall('stopped')
  boundary.endPreparingCall('parse')
  expect(() => tool!.prepareArguments()).toThrow(/tool_retry_stopped/)
  boundary.endPreparingCall('stopped')
  expect(events.map(event => event.toolCallId)).toEqual(['parse', 'preflight', 'settled', 'stopped'])
})

describe('options 1-turn self-healing & zeroed schema/tool-face baselines', () => {
  const SEEDANCE_OPTIONS_LINE = 'Allowed options for doubao-seedance-2.0@apimart (variant=fast) [mode=t2v]: generate_audio: boolean, resolution: "480p"|"720p", seed: number'

  it('unknown options key on add_shots and update_shots returns the exact allowed options table for the resolved model+mode', async () => {
    const created = await runLane([[params({ foo: 'bar' })]])
    expect(created.results).toHaveLength(1)
    expect(created.results[0]!.isError).toBe(false)
    expect(created.results[0]!.text).toContain('Not used: foo')
    expect(created.results[0]!.text).toContain(SEEDANCE_OPTIONS_LINE)

    const updated = await runLane([[
      write(),
      named('update_shots', { items: [{ shotId: 'shot-1', options: [{ name: 'foo', value: 'bar' }] }] }),
    ]], { includeExtendedTools: ['update_shots'] })
    expect(updated.results).toHaveLength(2)
    expect(updated.results[0]!.isError).toBe(false)
    expect(updated.results[0]!.text).not.toContain('Allowed options for')
    expect(updated.results[1]!.isError).toBe(false)
    expect(updated.results[1]!.text).toContain('Not used: foo')
    expect(updated.results[1]!.text).toContain(SEEDANCE_OPTIONS_LINE)
  }, 30_000)

  it('out-of-enum options value (resolution: "8k") returns exact allowed values in receipt, and invalid option type includes allowed options in rejection', async () => {
    const snapped = await runLane([[params({ resolution: '8k' })]])
    expect(snapped.results).toHaveLength(1)
    expect(snapped.results[0]!.isError).toBe(false)
    expect(snapped.results[0]!.text).toContain('Changed to fit: shot-1 resolution "8k" -> "720p"')
    expect(snapped.results[0]!.text).toContain(SEEDANCE_OPTIONS_LINE)

    const rejected = await runLane([[params({ generate_audio: 'yes' })]])
    expect(rejected.results).toHaveLength(1)
    expect(rejected.results[0]!.isError).toBe(true)
    expect(rejected.results[0]!.text).toContain('Allowed options: generate_audio: boolean, resolution: "480p"|"720p", seed: number.')
  }, 30_000)

  it('valid options entry emits zero spurious allowed-options noise', async () => {
    const { results } = await runLane([[params({ resolution: '720p', generate_audio: false })]])
    expect(results).toHaveLength(1)
    expect(results[0]!.isError).toBe(false)
    expect(results[0]!.text).not.toContain('Allowed options')
    expect(results[0]!.text).not.toContain('Not used:')
    expect(results[0]!.text).not.toContain('Changed to fit:')
  }, 30_000)

  it('keeps both model-schema thin-description and tool-face field-descriptions-complete baselines at 0', () => {
    const thin = 'thin-description' in modelSchemaBaseline
      ? (modelSchemaBaseline as { 'thin-description'?: readonly string[] })['thin-description'] ?? []
      : []
    const missingDesc = 'field-descriptions-complete' in toolFaceBaseline
      ? (toolFaceBaseline as { 'field-descriptions-complete'?: readonly string[] })['field-descriptions-complete'] ?? []
      : []
    expect(thin).toEqual([])
    expect(missingDesc).toEqual([])
  })
})
