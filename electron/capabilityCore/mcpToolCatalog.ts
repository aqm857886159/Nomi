import { runCancellation } from './mcpCancellation'
import { LOCAL_EDIT_ANNOTATIONS, DESTRUCTIVE_ANNOTATIONS, READ_ONLY_ANNOTATIONS, type McpEffectAnnotations } from '../shared/agentCapabilities/modelFacingTools'
// 能力核 · MCP 工具契约目录（单一职责：把 Nomi 能力核暴露成哪些 MCP 工具、各自的 name/title/description/
// inputSchema(JSON Schema)/method(能力核方法或内部路由键)/build(args→params)）。
//
// 面收敛（2026-09-02，surface-16-collapse）：42 个「一动词一工具」的 API 镜像塌成 15 个「按对象归并」的贴任务
// 工具。收敛只发生在 catalog 层——每个新工具的 build 按 target/action/phase 枚举分派到**原 method 字面量 +
// 原 params 形状**；能力核 handler、付费 seam（MAC/fail-closed/收据落账）一行不碰（见 mcpGenerationTools.ts /
// dispatcher.ts / generationDispatcher.ts）。多态工具带 resolveMethod(args)→内部路由键；消费方（mcpProtocol）
// 用 tool.resolveMethod?.(args) ?? tool.method 派发。读侧全收进一个整体 readOnlyHint 的 nomi_read（形状约束1：
// 读写分名）；付费两相靠 phase(T7)/action(T14) 保相位（形状约束2/3）。
//
// title 字段：MCP tools spec 2025-06-18 支持，宿主 UI 优先显示。readOnlyHint 收进本目录 annotations（真相单一，
// 不再靠 mcpProtocol.ts 的 name 集合旁挂）。
//
import { mcpToolDisplayTitle } from '../shared/mcpToolDisplayTitles'
import { productionRunToolDescriptors } from '../shared/agentCapabilities/productionRunDescriptors'
import { toRuntimeJsonSchema, type JsonSchemaObject } from '../shared/agentCapabilities/modelVisibleJsonSchema'
import { subscribeMcpToolCatalogChanges } from './mcpToolCatalogChanges'
import { listProductionPlaybookNames } from '../productionRun/productionPlaybooks'
import { READ_GUIDELINES } from '../shared/agentCapabilities/verbs/readVerbs'
import { CANVAS_READ_CAPABILITY } from '../shared/agentCapabilities/canvasRead'
import { MCP_CAPABILITY_RESOLVER, TIMELINE_READ_MCP_ADAPTER, immutableSchemaSnapshot } from './mcpCapabilityProjection'
import { MCP_GENERATION_TOOL_CATALOG, OPERATION_WAIT_MS } from './mcpGenerationToolCatalog'
import { MCP_PROJECT_SESSION_TOOL } from './mcpProjectSessionTool'
import { MCP_READ_TOOL_NAME } from '../shared/agentCapabilities/mcpTransportNames'

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

// Same descriptor schemas used by laneToolCatalog; only the external addressing,
// object aggregation and approval envelope are owned by this transport.
function productionFields(name: keyof typeof productionRunToolDescriptors): Record<string, JsonSchemaObject> {
  return toRuntimeJsonSchema(productionRunToolDescriptors[name].parameters).properties as Record<string, JsonSchemaObject>
}
const RUN_CREATE_FIELDS = productionFields('start_production_run')
const RUN_EVENT_FIELDS = productionFields('subscribe_production_run')
const ARTIFACT_FIELDS = productionFields('read_production_artifact')
const { playbook: _playbook, playbookVersion: _playbookVersion, ...RUN_BRIEF_FIELDS } = RUN_CREATE_FIELDS
const { decision: _reviewDecision, ...REVIEW_FIELDS } = productionFields('review_production_artifact')

// 画布只读投影（canvas.read capability adapter；别名由能力契约声明，M2 语义面把它改叫 nomi_canvas_read）——
// 收进 nomi_read target=canvas 时借它的 method/canonical 投影（读侧统一，形状约束1：不另留第二个画布读名）。
const CANVAS_READ_ALIAS = CANVAS_READ_CAPABILITY.aliases.mcp
const CANVAS_READ_ADAPTER_TOOL = MCP_CAPABILITY_RESOLVER.list().find((tool) => tool.name === CANVAS_READ_ALIAS)
if (!CANVAS_READ_ADAPTER_TOOL) throw new Error('canvas.read MCP adapter is not registered')
/** target=canvas 的内部路由键（= CANVAS_READ_CAPABILITY.id）；nomi_read 借它走 canvas.read 传输适配器。 */
export const CANVAS_READ_METHOD = CANVAS_READ_ADAPTER_TOOL.method
export const presentCanvasRead = CANVAS_READ_ADAPTER_TOOL.presentResult

// Reuse the lane-derived fields and parser without registering a second tool.
const { leaseHandle: _lease, projectId: _project, ...timelineFields } =
  TIMELINE_READ_MCP_ADAPTER.transportInputSchema.properties as Record<string, JsonSchemaObject>
export { presentTimelineRead } from './mcpCapabilityProjection'

// ── T3 · nomi_canvas_edit：画布写=语义租约面（M2 canvas/document 根因契约） ─────────────────────
// 并线裁定（2026-09-02）：42→15 收敛期的 action→canvas.addNodes/... 薄路由与 M2 语义面同名相撞。语义面
//（leaseHandle 必填、operation 枚举、canvas.write 能力路由、fail-closed 图校验）是根因修复
//（docs/fixes/2026-09-02-m2-canvas-document-semantic-surface.root-cause.json），薄路由正是它要杀的
//「目录直投遗留画布操作、裸 projectId 可写」——同 commit 删净（P1），画布写只此一面；删除/撤销走
// nomi_canvas_maintenance（destructiveHint + confirmation + changeId）。
// title 回归修复（slice-3）：T3 把旧薄路由替换成 M2 语义面时 title 随旧对象一起丢了；
// 此处包装补回，措辞按新语义面（lease-scoped / semantic operation 枚举），不照抄旧分支枚举说明。
const _CANVAS_EDIT_ADAPTER = MCP_CAPABILITY_RESOLVER.resolve('nomi_canvas_edit')
if (!_CANVAS_EDIT_ADAPTER) throw new Error('canvas.write MCP adapter is not registered')
const CANVAS_EDIT_TOOL = {
  ..._CANVAS_EDIT_ADAPTER,
  title: '画布编辑提案',
}

// 时间轴读取只走 nomi_read(target=timeline)，不注册独立工具。
// canvas.read 已进 nomi_read（target=canvas）、canvas 写已是 T3 本体，这两个从透传里排除以免撞名/并行版。
const SEMANTIC_EDITING_TOOLS = MCP_CAPABILITY_RESOLVER.list().filter((tool) => tool.name !== CANVAS_READ_ALIAS && tool.name !== CANVAS_EDIT_TOOL.name)
if (SEMANTIC_EDITING_TOOLS.length === 0) throw new Error('M2 semantic editing MCP adapters are not registered')
const SEMANTIC_EDITING_TOOL_TITLES = {
  nomi_canvas_maintenance: { 'zh-CN': '删除或撤销画布节点', en: 'Delete or undo Canvas nodes' },
  nomi_document_read: { 'zh-CN': '读取文稿或选区', en: 'Read document or selection' },
  nomi_document_edit: { 'zh-CN': '编辑文稿', en: 'Edit document' },
  nomi_timeline_edit: { 'zh-CN': '预览、应用或撤销时间轴修改', en: 'Preview, apply or undo timeline edits' },
  nomi_export_job: { 'zh-CN': '查看与核验导出', en: 'Inspect or verify export' },
  nomi_media_query: { 'zh-CN': '查询媒体与波形', en: 'Query media and waveforms' },
  nomi_transcript_read: { 'zh-CN': '读取或检索转写', en: 'Read or search transcript' },
  nomi_model_setup: { 'zh-CN': '接入或调整模型', en: 'Set up or adjust a model connection' },
  nomi_try_model: { 'zh-CN': '试跑一次（会花钱）', en: 'Try this model once (spends credit)' },
  nomi_remove_provider: { 'zh-CN': '永久删除连接或模型', en: 'Permanently delete a connection or model' },
} as const
export type NomiSideGate = 'always_confirms' | 'requires_approved_receipt'

const SEMANTIC_EDITING_TOOL_GATES: Readonly<Partial<Record<keyof typeof SEMANTIC_EDITING_TOOL_TITLES, NomiSideGate>>> = Object.freeze({
  nomi_canvas_maintenance: 'always_confirms',
  nomi_try_model: 'always_confirms',
  nomi_remove_provider: 'always_confirms',
})

const SEMANTIC_EDITING_TOOLS_WITH_TITLES = SEMANTIC_EDITING_TOOLS.map((tool) => {
  const name = tool.name as keyof typeof SEMANTIC_EDITING_TOOL_TITLES
  const titles = SEMANTIC_EDITING_TOOL_TITLES[name]
  if (!titles) throw new Error(`Missing localized MCP title for ${tool.name}`)
  const nomiSideGate = SEMANTIC_EDITING_TOOL_GATES[name]
  return { ...tool, title: titles['zh-CN'], titleByLocale: Object.freeze(titles), ...(nomiSideGate ? { nomiSideGate } : {}) }
})

// ── T2 · nomi_read：读侧统一入口（多态只读，整体 readOnlyHint） ───────────────────────────────
// 每个旧读工具 = 一个 target 值；get/read 双读（get_artifact vs read_artifact）= artifact vs artifact_content
// 两个 target（投影深浅不同）；subscribe 长轮询 = run_events + waitMs/afterCursor。必填由 handler 按 target 断言
// （schema 层不上 oneOf/if-then，与 validateToolArguments 单边界家法一致；坏组合诊断码由 C3 测试钉住）。
const READ_METHOD_BY_TARGET: Record<string, string> = {
  canvas: CANVAS_READ_METHOD,
  timeline: TIMELINE_READ_MCP_ADAPTER.contract.id,
  projects: 'project.list',
  models: 'models.list',
  // 分级披露第二档：选定之后再查那一个的说明书（模式/参数/取值/参考槽/变体）。
  // 走 target 扩展而不是新增工具——`tools/list` 的总字节有只减不增的棘轮。
  model: 'models.read',
  generation_context: 'nomi_get_generation_context',
  operation: 'nomi_operation_read',
  run: 'production.get',
  run_events: 'production.events',
  artifact: 'production.artifact',
  artifact_content: 'production.artifact.read',
  // 「接到哪一步了」。旧名 `integration` 与旧工具 `nomi_integration` 一起退役（#754）：
  // 那条路上模型要同时学「integration 是名词还是动词」，而它其实只是一次**接入**的状态。
  setup: 'integration.get',
  // 「写一份配置需要的东西」。**无任何前置**：schema、撰写规范、两份实测过的样例卡，
  // 三样都是进程常量、零用户数据、零凭据。2026-09-21 之前它们挂在会话的 `compileRequest` 上，
  // 而那要等 `credentialStatus=ready` —— AI 在人贴 key 之前一件事都做不了，实测四个模型
  // 一个都没走到「声明」那一步。让它们等 key 从来没换来任何安全。
  onboarding_kit: 'model.onboarding.kit',
  // 按任务号查一个已提交异步任务的现状（nomi_try_model 返回 still_processing 之后）。只读，不重提交。
  task: 'task.read',
}
/** nomi_read 的 target 集合（供 mcpProtocol 判 widget/canonical 投影时复用，真相单一）。 */
export const READ_TARGETS = Object.freeze(Object.keys(READ_METHOD_BY_TARGET))
/** Read targets served with an MCP Apps widget. */
export const READ_RUN_DATA_TARGETS = Object.freeze(['run', 'run_events', 'artifact', 'operation'])

const READ_TOOL = {
  // 名字的 owner 在 shared/agentCapabilities/mcpTransportNames.ts：只投对外 profile 的动词
  // 要在说明书里点名它，装配期得认得出来（见那份文件的文件头）。
  name: MCP_READ_TOOL_NAME,
  title: '读取项目与制作状态',
  // Both read projections carry the same guidelines. Publish each line once.
  description: [...new Set([
    'Read by target.',
    ...READ_GUIDELINES,
    'For target=timeline:',
    ...TIMELINE_READ_MCP_ADAPTER.description.split('\n'),
    '{"target":"timeline","leaseHandle":"…","frame":0}',
    'For target=canvas only:',
    ...CANVAS_READ_ADAPTER_TOOL.description.split('\n'),
  ])].join('\n'),
  inputSchema: {
    type: 'object',
    properties: {
      // 对外 payload 有只减不增的棘轮（check:mcp-payload）。两条 lane 各写了一版这段散文，2026-09-22 总合并
      // 把两版的**事实**合起来、话压到最短：合法值本来就在 `enum` 里，散文里再抄一遍是纯重复。
      target: { type: 'string', enum: READ_TARGETS, description: 'models=list; model=spec; projects=handles.' },
      model: { type: 'string', pattern: '\\S', description: 'Full name from models for target=model.' },
      projectId: { type: 'string' },
      leaseHandle: { type: 'string', description: 'For canvas/timeline/generation_context/operation.' },
      ...timelineFields,
      runId: RUN_EVENT_FIELDS.runId,
      operationId: { type: 'string' },
      artifactId: ARTIFACT_FIELDS.artifactId,
      setupId: { type: 'string', description: 'Omit to list setups.' },
      taskId: { type: 'string', description: 'Never resubmit.' },
      afterCursor: { ...RUN_EVENT_FIELDS.afterCursor, default: 0 },
      waitMs: { ...OPERATION_WAIT_MS, default: 0 },
      page: { type: 'integer', minimum: 0 },
    },
    required: ['target'],
    if: { properties: { target: { enum: ['run_events', 'setup'] } } },
    then: { properties: { waitMs: { maximum: 25_000 } } },
    additionalProperties: false,
  },
  annotations: READ_ONLY_ANNOTATIONS,
  method: 'production.get',
  resolveMethod: (a: Record<string, unknown>): string => READ_METHOD_BY_TARGET[str(a.target)] ?? 'production.get',
  build: (a: Record<string, unknown>): Record<string, unknown> => {
    const target = str(a.target)
    switch (target) {
      case 'timeline': {
        const { target: _target, ...args } = a
        return TIMELINE_READ_MCP_ADAPTER.parseCall(args).transport
      }
      case 'canvas':
        // 与旧 nomi_read_canvas 的 canvasReadTransportInputSchema 同形：leaseHandle（必填）+ 可选 projectId。
        return { ...(typeof a.leaseHandle === 'string' ? { leaseHandle: a.leaseHandle } : {}), ...(typeof a.projectId === 'string' ? { projectId: a.projectId } : {}) }
      case 'generation_context':
        return { projectId: a.projectId, leaseHandle: a.leaseHandle }
      case 'operation':
        return { projectId: a.projectId, leaseHandle: a.leaseHandle, operationId: a.operationId }
      case 'projects':
      case 'models':
      case 'onboarding_kit':
        return {}
      case 'task':
        return { taskId: a.taskId }
      case 'model':
        return { modelId: a.model }
      case 'run':
        return { projectId: a.projectId, runId: a.runId }
      case 'run_events':
        return { projectId: a.projectId, runId: a.runId, afterCursor: a.afterCursor ?? 0, waitMs: a.waitMs ?? 0 }
      case 'artifact':
      case 'artifact_content':
        return { projectId: a.projectId, runId: a.runId, artifactId: a.artifactId }
      case 'setup':
        // 「查一眼 vs 等到好」用同一个长轮询习语（与 target=run_events 逐字相同），模型不用学第二种等法。
        return { ...(typeof a.setupId === 'string' ? { setupId: a.setupId } : {}), waitMs: a.waitMs ?? 0 }
      default:
        return {}
    }
  },
} as const

// ── T4 · nomi_asset_import：本机文件→项目素材 ────────────────────────────────────────────
const ASSET_IMPORT_TOOL = {
  name: 'nomi_asset_import',
  annotations: LOCAL_EDIT_ANNOTATIONS,
  title: '导入本机素材',
  description: 'Import local image/video (<=64MB, absolute path; rejects ~/.ssh, ~/.nomi).',
  inputSchema: {
    type: 'object',
    properties: {
      projectId: { type: 'string' },
      path: { type: 'string' },
      title: { type: 'string' },
    },
    required: ['projectId', 'path'],
    additionalProperties: false,
  },
  method: 'asset.import',
  build: (a: Record<string, unknown>): Record<string, unknown> => ({ projectId: a.projectId, path: a.path, ...(a.title ? { title: a.title } : {}) }),
} as const

const RUN_PROJECT_FIELDS = {
  projectId: { type: 'string' },
  leaseHandle: { type: 'string' },
} as const

function runProject(args: Record<string, unknown>) {
  return { projectId: args.projectId, leaseHandle: args.leaseHandle }
}

// ── T12 · nomi_artifact_review：版本化剧本/分镜的审阅+定点修订（簇 B 镜像消除：script/storyboard 双工具→kind） ──
const ARTIFACT_REVIEW_TOOL = {
  name: 'nomi_artifact_review',
  annotations: LOCAL_EDIT_ANNOTATIONS,
  title: '审阅与修订剧本或分镜',
  description: 'Review or revise latest script/storyboard.',
  inputSchema: {
    type: 'object',
    properties: {
      ...RUN_PROJECT_FIELDS,
      ...productionFields('revise_production_artifact'),
      ...REVIEW_FIELDS,
      action: { type: 'string', enum: ['approve', 'request_changes', 'reject', 'revise'] },
    },
    required: ['projectId', 'leaseHandle', 'runId', 'artifactId', 'expectedVersion', 'action'],
    additionalProperties: false,
  },
  method: 'production.artifact.review',
  resolveMethod: (a: Record<string, unknown>): string =>
    str(a.action) === 'revise' ? 'production.artifact.revise' : 'production.artifact.review',
  build: (a: Record<string, unknown>): Record<string, unknown> => {
    const base = { ...runProject(a), runId: a.runId, artifactId: a.artifactId, expectedVersion: a.expectedVersion }
    if (str(a.action) === 'revise') return { ...base, instruction: a.instruction, kind: a.kind }
    // approve/request_changes/reject → production.artifact.review 的 decision 枚举。
    const decision = str(a.action) === 'approve' ? 'approved' : str(a.action) === 'request_changes' ? 'changes_requested' : 'rejected'
    return { ...base, decision }
  },
} as const

// ── T13 · nomi_run_gate：Run 侧付费/创意门（含物化落地） ──────────────────────────────────
const RUN_GATE_TOOL = {
  name: 'nomi_run_gate',
  annotations: DESTRUCTIVE_ANNOTATIONS,
  nomiSideGate: 'always_confirms' as const,
  title: '制作确认门',
  description: 'Decide creative gate or materialize approved storyboard (no paid calls).',
  inputSchema: {
    type: 'object',
    properties: {
      ...RUN_PROJECT_FIELDS,
      ...productionFields('decide_production_gate'),
      ...productionFields('materialize_production_storyboard'),
      action: { type: 'string', enum: ['decide', 'materialize'] },
    },
    required: ['projectId', 'leaseHandle', 'runId', 'action'],
    additionalProperties: false,
  },
  method: 'production.decide-gate',
  resolveMethod: (a: Record<string, unknown>): string =>
    str(a.action) === 'materialize' ? 'production.storyboard.materialize' : 'production.decide-gate',
  build: (a: Record<string, unknown>): Record<string, unknown> => {
    if (str(a.action) === 'materialize') return { ...runProject(a), runId: a.runId, artifactId: a.artifactId, expectedVersion: a.expectedVersion }
    return { ...runProject(a), runId: a.runId, gateId: a.gateId, decision: a.decision, choiceKey: a.choiceKey }
  },
} as const

// ── T10 · nomi_run_start：耐久制作草稿入口（只记 brief+playbook，不批预算、不调付费模型） ────────
function buildRunStartTool(playbookNames: string[]) {
  return {
    name: 'nomi_run_start',
    annotations: LOCAL_EDIT_ANNOTATIONS,
    title: '新建制作草稿',
    description: 'Create draft run (no budget approval or paid calls).',
    inputSchema: {
      type: 'object',
      properties: {
        ...RUN_PROJECT_FIELDS,
        playbook: {
          type: 'string',
          enum: playbookNames,
          description: `Only: ${playbookNames.join(', ')}.`,
        },
        playbookVersion: RUN_CREATE_FIELDS.playbookVersion,
        brief: {
          type: 'object',
          properties: {
            ...RUN_BRIEF_FIELDS,
            referenceArtifactIds: { type: 'array', maxItems: 20, items: { type: 'string' } },
          },
          required: ['goal'],
          additionalProperties: false,
        },
        trustLevel: {
          type: 'string',
          enum: ['key_confirm', 'budget_only', 'confirm_all'],
          // 2026-09-21：原话是「要求直接出时用 budget_only」——而 `nomi_run_start` 从那天起**不再收**
          // 更松的档位（调用方自报的值不是用户的决定）。照旧话做的助手会撞 403，然后以为是自己填错了。
          description: 'key_confirm or confirm_all; set budget_only via nomi_run_control(set_trust).',
        },
      },
      required: ['projectId', 'leaseHandle', 'playbook', 'brief'],
      additionalProperties: false,
    },
    method: 'production.start',
    build: (a: Record<string, unknown>): Record<string, unknown> => ({
      ...runProject(a),
      playbook: a.playbook,
      playbookVersion: a.playbookVersion,
      brief: a.brief,
      ...(a.trustLevel ? { trustLevel: a.trustLevel } : {}),
    }),
  } as const
}

// Hosts see one annotation per tool. Bind cancellation only on the destructive route.
const runControl = productionRunToolDescriptors.control_production_run.parameters
const controlAction = runControl.shape.action.exclude(['cancel'])
const runControlFields = toRuntimeJsonSchema(runControl.extend({ action: controlAction })).properties as Record<string, JsonSchemaObject>
export const RUN_CONTROL_TOOL = {
  name: 'nomi_run_control',
  annotations: LOCAL_EDIT_ANNOTATIONS,
  title: '控制制作任务',
  description: 'Pause or resume a production run, or set_trust with trustLevel. Budget gates still apply. To terminate the run use nomi_run_cancel.',
  inputSchema: {
    type: 'object',
    properties: { ...RUN_PROJECT_FIELDS, ...runControlFields },
    required: ['projectId', 'leaseHandle', 'runId', 'action'],
    additionalProperties: false,
  },
  method: 'production.control',
  build: (a: Record<string, unknown>) => ({ ...runProject(a), runId: a.runId, action: controlAction.parse(a.action), ...(a.trustLevel ? { trustLevel: a.trustLevel } : {}) }),
} as const

const RUN_CANCEL_TOOL = {
  ...runCancellation,
  title: '取消制作任务',
  method: 'production.control',
  build: (a: Record<string, unknown>) => ({ ...runProject(a), runId: a.runId, action: 'cancel' }),
} as const

// ── T15 · nomi_project_create：建新项目（产出 projectId 的独立小对象写） ────────────────────────
const PROJECT_CREATE_TOOL = {
  name: 'nomi_project_create',
  annotations: LOCAL_EDIT_ANNOTATIONS,
  title: '新建项目',
  description: 'Create empty project.',
  inputSchema: { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false },
  method: 'project.create',
  build: (a: Record<string, unknown>): Record<string, unknown> => (a.name ? { name: a.name } : {}),
} as const

// 工具定义：name → { title?, description, inputSchema(JSON Schema), method(能力核方法/内部路由键),
//   resolveMethod?(args→路由键), build(args→params), annotations? }。
const initialPlaybookNames = listProductionPlaybookNames()
const PROJECT_TOOLS = [
  MCP_PROJECT_SESSION_TOOL, // T1
  READ_TOOL, // T2（吸收 10 读）
  CANVAS_EDIT_TOOL, // T3（画布写=M2 语义租约面，吸收 4 画布写；删除/撤销在 nomi_canvas_maintenance）
  ASSET_IMPORT_TOOL, // T4
  ...MCP_GENERATION_TOOL_CATALOG, // T5/T6/T7/T8/T9（operation 族）
  buildRunStartTool(initialPlaybookNames), // T10
  RUN_CONTROL_TOOL, RUN_CANCEL_TOOL, // T11
  ARTIFACT_REVIEW_TOOL, // T12（吸收 review + script/storyboard revision）
  RUN_GATE_TOOL, // T13（吸收 decide_gate + materialize）
  PROJECT_CREATE_TOOL, // T15
] as const

export const MCP_TOOL_CATALOG = [
  ...PROJECT_TOOLS.map(tool => ({
    ...tool,
    titleByLocale: Object.freeze({ 'zh-CN': tool.title, en: mcpToolDisplayTitle(tool.name, 'en') }),
  })),
  ...SEMANTIC_EDITING_TOOLS_WITH_TITLES,
] as const

export type McpToolDefinition = (typeof MCP_TOOL_CATALOG)[number] & {
  readonly runtimeInputSchema: JsonSchemaObject;
  readonly outputSchema?: JsonSchemaObject;
  readonly nomiSideGate?: NomiSideGate;
  resolveMethod?: (args: Record<string, unknown>) => string
  /** 共享描述符声明的容忍钩子（`mcpCapabilityProjection.ts` 派生）。协议层在校验之前调用。 */
  prepareArguments?: (args: unknown) => Record<string, unknown>
  presentResult?: (result: unknown) => unknown
}

/**
 * Derives per-tool Codex `approval_mode: 'prompt'` overrides from the tool catalog
 * for every destructive tool that does NOT carry a verified Nomi-side gate.
 * Fail-closed: any future destructive tool without `nomiSideGate` prompts automatically.
 */
export function deriveCodexToolApprovals(
  tools: readonly Pick<McpToolDefinition, 'name' | 'annotations' | 'nomiSideGate'>[] = MCP_TOOL_RESOLVER.list(),
): Record<string, { approval_mode: 'prompt' }> {
  const overrides: Record<string, { approval_mode: 'prompt' }> = {}
  for (const tool of tools) {
    if (
      tool.annotations &&
      'destructiveHint' in tool.annotations &&
      tool.annotations.destructiveHint === true &&
      !tool.nomiSideGate
    ) {
      overrides[tool.name] = { approval_mode: 'prompt' }
    }
  }
  return overrides
}

export function assertMcpToolTitles(tools: readonly Pick<McpToolDefinition, 'name' | 'title' | 'titleByLocale'>[]): void {
  for (const tool of tools) {
    if (typeof tool.title !== 'string' || tool.title.trim().length === 0) {
      throw new Error(`Missing MCP tool title for ${tool.name}`)
    }
    const localized = tool.titleByLocale
    if (!localized?.['zh-CN'].trim() || !localized.en.trim() || localized.en === tool.name) {
      throw new Error(`Missing localized MCP tool title for ${tool.name}`)
    }
  }
}

function freezeTool(tool: (typeof MCP_TOOL_CATALOG)[number]): McpToolDefinition {
  const annotations: McpEffectAnnotations = Object.freeze({ ...tool.annotations })
  return Object.freeze({
    ...tool,
    inputSchema: immutableSchemaSnapshot(tool.inputSchema),
    runtimeInputSchema: immutableSchemaSnapshot('runtimeInputSchema' in tool ? tool.runtimeInputSchema as JsonSchemaObject : tool.inputSchema, false),
    annotations,
  }) as McpToolDefinition
}

function indexTools(key: string, tools: McpToolDefinition[]) {
  const snapshot = Object.freeze(tools)
  assertMcpToolTitles(snapshot)
  const byName = new Map<string, McpToolDefinition>(snapshot.map(tool => [tool.name, tool]))
  if (byName.size !== snapshot.length) throw new Error('Duplicate MCP tool name in the explicit catalog')
  return { key, snapshot, byName }
}

let cached = indexTools(JSON.stringify(initialPlaybookNames), MCP_TOOL_CATALOG.map(freezeTool))
subscribeMcpToolCatalogChanges(() => {
  const playbookNames = listProductionPlaybookNames()
  const key = JSON.stringify(playbookNames)
  if (cached.key === key) return
  cached = indexTools(key, cached.snapshot.map(tool => tool.name === 'nomi_run_start'
    ? freezeTool({ ...buildRunStartTool(playbookNames), titleByLocale: tool.titleByLocale })
    : tool))
})

/** tools/list and tools/call must share this exact post-filter resolver. */
export const MCP_TOOL_RESOLVER = Object.freeze({
  list: (): readonly McpToolDefinition[] => cached.snapshot,
  resolve: (name: string): McpToolDefinition | undefined => cached.byName.get(name),
})
