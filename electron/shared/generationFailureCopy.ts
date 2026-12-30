// 展示 errorTaxonomy 决定的失败原因。外部助手使用闭合码的恢复建议；界面根据任务来源选择动作和 i18n 词条。
import { DOCUMENT_READ_ONLY_COPY } from "./surfacePortBinding";
import { ADMISSION_REJECTION_HINTS, GENERATION_INPUT_INVALID_CODE, GENERATION_INPUT_INVALID_HINT } from "./agentCapabilities/admissionRejectionHints";

import { isToolHintCode, type GenerationErrorAction, type GenerationReason, type NomiProblemDetails, type ToolHintCode } from "./observability/errorTaxonomy";

export type FailureLocale = "zh-CN" | "en";

/** 异步任务失败但服务商没留话时的兜底句（我们自己的话；两种界面语言都认：错误可能是另一种语言下落进项目的）。 */
export const TASK_FAILED_FALLBACK: Readonly<Record<FailureLocale, string>> = {
  "zh-CN": "模型任务执行失败",
  en: "The model task failed",
};

/** 外部助手（MCP）的公开错误码：已知错误码 → 人话原因 + 恢复动作（只登记确证的码，不编造；未知码原样透传）。 */
const TOOL_ERROR_HINT: Record<ToolHintCode, { zh: string; en: string; recover: ReadonlyArray<{ zh: string; en: string }> }> = {
  node_not_found: {
    zh: '目标画布节点已不存在或不在当前项目',
    en: 'The target canvas node is missing from the current project',
    recover: [{ zh: '先用 nomi_read（target=canvas）刷新节点 id，再重试', en: 'Use nomi_read (target=canvas) to refresh node ids, then retry' }],
  },
  unknown_node_kind: {
    zh: '画布快照含有 Nomi 当前不认识的节点类型，未写入',
    en: 'The canvas snapshot contains an unsupported node kind and was not written',
    recover: [{ zh: '修复或删除该节点后再保存', en: 'Repair or remove the node, then save again' }],
  },
  invalid_edge_mode: {
    zh: '连线模式无效，Nomi 没有静默改成普通引用',
    en: 'The edge mode is invalid; Nomi did not silently downgrade it',
    recover: [{ zh: '改用当前支持的 reference 模式重试', en: 'Retry with a supported reference mode' }],
  },
  // ── 准入层的拒绝（2026-09-21 那一刀新增，2026-09-22 接到这里）────────────────────────
  // 这一族的事实全在 `details`（allowedKeys / closestKey / allowedValues / min / max /
  // allowedVariantIds）——它们是键名与取值，语言中立；这里只出人话那一半，zh/en 两版。
  // MCP 2026-07-28：input validation error 归 tool execution error，客户端 SHOULD 交给模型自纠，
  // 而能自纠的前提正是这两半都到得了模型眼前。
  ...ADMISSION_REJECTION_HINTS,
  [GENERATION_INPUT_INVALID_CODE]: GENERATION_INPUT_INVALID_HINT,
  contract_invalid: {
    zh: '这份生成计划过不了准入校验',
    en: 'This generation plan failed admission validation',
    recover: [{ zh: '按 details 指出的字段修正后重试', en: 'Fix the field named in details, then retry' }],
  },
  ambiguous_model_vendor: {
    zh: '这个模型名下有好几家供应商，没说是哪一家就取不出说明书',
    en: 'Two or more providers carry that modelId, so it is ambiguous which model you mean',
    recover: [{ zh: '补上 vendor（details.vendorsForModelId 列出了有哪几家）再查一次', en: 'Retry with vendor set to one of details.vendorsForModelId' }],
  },
  unknown_model_identity: {
    zh: '目录里没有这个模型，或它的类型挂不到这个节点上',
    en: 'The catalog has no such model, or its kind does not fit this node',
    recover: [
      { zh: '先用 nomi_read{target:"models"} 取薄名单，再用 target:"model" 查那一个的详情', en: 'Call nomi_read{target:"models"} for the thin list, then target:"model" for that one\'s detail' },
    ],
  },
  export_job_not_found: {
    zh: '未找到导出任务', en: 'Export job not found',
    recover: [{ zh: '请使用 Nomi 导出时返回的 jobId，生成任务编号不能用于导出查询', en: 'Use the jobId from an export started in Nomi. Generation IDs are not export IDs.' }],
  },
  document_not_found: {
    zh: '找不到目标剧本文档',
    en: 'The target creation document was not found',
    recover: [{ zh: '省略 documentId 读取当前文稿。新项目用 nomi_document_edit 写入第一稿', en: 'Omit documentId to read the active script. Use nomi_document_edit to create the first draft.' }],
  },
  asset_not_localized: {
    zh: '参考素材还没落到本地，生成端拿不到它',
    en: 'A referenced asset is not localized yet, so the generator cannot read it',
    recover: [
      { zh: '在 Nomi 里打开该节点让素材完成本地化后重试', en: 'Open the node in Nomi to finish localizing the asset, then retry' },
    ],
  },
  // 接入会话（nomi_model_setup / nomi_read target=setup）的写前置条件。
  // 修复前这一族全是英文裸 Error，而且四种不同的失败共用同一句 "revision is stale" ——
  // 实测里 22 次失败调用有 6 次栽在这句话上，「stale」还把模型教向「那我别传了」，恰好最错。
  integration_session_not_found: {
    zh: '这个接入会话不存在（可能是 id 记错了，或它从来不在这台机器上）',
    en: 'That integration session does not exist on this machine',
    recover: [{ zh: '用 nomi_read（target=setup，不传 setupId）列出你的接入会话', en: 'List your setups with nomi_read (target=setup, no setupId)' }],
  },
  integration_owner_mismatch: {
    zh: '这个接入会话属于另一个客户端',
    en: 'That integration session belongs to a different client',
    recover: [{ zh: '用 nomi_read（target=setup）看你自己的接入会话，或用 nomi_model_setup action=connect_provider 建一个新的', en: 'List your own setups with nomi_read (target=setup), or start a new one with nomi_model_setup action=connect_provider' }],
  },
  integration_expected_revision_missing: {
    zh: '没传 expectedRevision——这不是过期，是缺字段',
    en: 'expectedRevision was not sent — this is a missing field, not a stale value',
    recover: [{ zh: '把上一次返回里的 revision 原样填进 expectedRevision', en: 'Copy the revision from the previous response into expectedRevision' }],
  },
  integration_revision_stale: {
    zh: '你手上的 expectedRevision 比服务端旧了（会话已经往前走了一步）',
    en: 'Your expectedRevision is behind the session; it has moved on',
    recover: [{ zh: '用 nomi_read（target=setup）重读会话再重试', en: 'Re-read the setup with nomi_read (target=setup) and retry' }],
  },
  integration_revision_ahead: {
    zh: '这个 expectedRevision Nomi 从来没发过——它是猜的（别自己 +1）',
    en: 'Nomi never issued that expectedRevision — do not increment it yourself',
    recover: [{ zh: '用 nomi_read（target=setup）重读会话，只用它返回的值', en: 'Re-read the setup with nomi_read (target=setup) and use only what it returns' }],
  },
  integration_stage_not_allowed: {
    zh: '会话当前阶段不接受这个动作',
    en: 'The session stage does not allow this action',
    recover: [{ zh: '用 nomi_read（target=setup）看 stage 和 nextAction，按它走', en: 'Read stage and nextAction with nomi_read (target=setup) and follow them' }],
  },
  integration_required_fields_missing: {
    zh: '这个 action 的必填字段没给全（错误里已经一次列全）',
    en: 'This action is missing required fields (all of them are listed in the message)',
    recover: [{ zh: '把消息里列出的字段一次补齐后重试', en: 'Send every field listed in the message, then retry' }],
  },
  mcp_connection_unauthenticated: {
    zh: 'Nomi 无法验证这个客户端的连接', en: 'Nomi could not verify this client connection',
    recover: [{ zh: '在 Nomi 设置里重新连接这个助手，再重启客户端', en: 'Reconnect the assistant in Nomi settings, then restart the client' }],
  },
  capability_execution_failed: {
    zh: '操作未能完成', en: 'The operation could not be completed',
    recover: [{ zh: '先重新读取目标，核对已生效的部分，再处理剩余改动', en: 'Read the target again and check what changed before completing any remaining edits' }],
  },
  capability_cancelled: {
    zh: '操作已取消', en: 'The operation was cancelled',
    recover: [{ zh: '等待用户发出新指令', en: 'Wait for a new instruction from the user' }],
  },
  capability_receipt_unresolved: {
    zh: '暂时无法确认这次改动是否生效', en: 'The result of this change is still unknown',
    recover: [{ zh: '先回读目标核对结果，已生效的改动不要重复提交', en: 'Read the target and verify the result. Do not resubmit a change already in place' }],
  },
  capability_target_stale: {
    zh: '目标内容已更新', en: 'The target has changed',
    recover: [{ zh: '重新读取目标，用最新版本重新准备改动', en: 'Read the target again and prepare the edit against the latest revision' }],
  },
  capability_unsupported: {
    zh: '当前位置不支持这项操作', en: 'This operation is unavailable here',
    recover: [{ zh: '查看工具列出的可用操作，选择适用的操作', en: 'Check the operations listed for this tool and choose a supported one' }],
  },
  document_read_only: {
    ...DOCUMENT_READ_ONLY_COPY,
    recover: [{ zh: '未改动文稿。仍可读取全文，请勿重复写入', en: 'Nothing changed. You can still read the script. Do not retry the write.' }],
  },
  document_position_unavailable: {
    zh: '当前文稿没有可用的光标或选区', en: 'No cursor or selection is available for this document',
    recover: [{ zh: '不需要指定位置的新内容，用 where="end" 加在文末。需要光标或选区时，请用户在创作页点好光标或选中文字。读取全文用 scope=full', en: 'Use where="end" to add new text that needs no exact position. For a cursor or selection, ask the user to place the cursor or select text on the creation page. Use scope=full to read the document' }],
  },
  media_not_found: {
    zh: '素材库里没有这个编号', en: 'The media library has nothing with this id',
    recover: [{ zh: '画布镜头的编号不用在这里查，放上时间轴时直接写进 sourceId。要找素材就按名字搜', en: 'A canvas shot needs no lookup here: write its id as sourceId when you put it on the timeline. To find media, search by name' }],
  },
  project_identity_unavailable: {
    zh: '无法核实项目身份', en: 'The project identity could not be verified',
    recover: [{ zh: '用 nomi_read（target=projects）重新查找项目，再用 nomi_session_open 建立会话', en: 'Find the project with nomi_read (target=projects), then open a session with nomi_session_open' }],
  },
  project_binding_stale: {
    zh: '项目身份已变化', en: 'The project identity changed',
    recover: [{ zh: '请重新选择当前项目', en: 'Select the project again' }],
  },
  surface_port_suspended: {
    zh: '编辑器暂时停用', en: 'The editor is temporarily suspended',
    recover: [{ zh: '等待编辑器恢复后重新读取目标', en: 'Wait for the editor to resume, then read the target again' }],
  },
  surface_port_unavailable: {
    zh: '这项操作需要的编辑器尚未就绪', en: 'The editor required for this action is unavailable',
    recover: [{ zh: '在 Nomi 打开目标项目，等编辑器就绪后重试', en: 'Open the target project in Nomi and retry when the editor is ready' }],
  },
  surface_port_stale: {
    zh: '编辑器连接已过期', en: 'The editor connection has expired',
    recover: [{ zh: '请重新打开项目，再读取最新内容', en: 'Reopen the project and read its current state' }],
  },
  surface_owner_mismatch: {
    zh: '编辑器所属项目与请求不一致', en: 'The editor belongs to a different project',
    recover: [{ zh: '请核对目标项目，再用 nomi_session_open 打开对应会话', en: 'Check the intended project and open its session with nomi_session_open' }],
  },
  undo_conflict: {
    zh: '后续改动与撤销操作有冲突', en: 'Later changes conflict with this undo request',
    recover: [{ zh: '先回读当前内容，和用户确认要保留哪些改动', en: 'Read the current state and ask the user which edits to keep' }],
  },
  capability_invocation_unverified: {
    zh: '请求未通过身份校验', en: 'The request could not be verified',
    recover: [{ zh: '重新连接助手并打开新的项目会话', en: 'Reconnect the assistant and open a new project session' }],
  },
  capability_authority_invalid: {
    zh: '当前会话没有这项操作的权限', en: 'This session lacks the required permission',
    recover: [{ zh: '核对项目和所需权限，再向用户申请授权', en: 'Check the project and required permissions before asking the user to authorize the action' }],
  },
  capability_policy_stale: {
    zh: '授权规则已更新', en: 'The authorization policy changed',
    recover: [{ zh: '请重新打开项目会话，按当前授权规则操作', en: 'Reopen the project session and follow its current authorization requirements' }],
  },
  capability_output_invalid: {
    zh: '操作返回了无法核实的结果', en: 'The returned result could not be verified',
    recover: [{ zh: '重新读取目标核对实际结果，避免重复执行', en: 'Read the target to verify the result before repeating the action' }],
  },
  capability_timeout: {
    zh: '等待操作结果超时', en: 'Timed out waiting for the operation',
    recover: [{ zh: '先查询当前状态，确认操作是否完成，避免重复提交', en: 'Check whether the operation finished before submitting it again' }],
  },
  capability_input_invalid: {
    zh: '参数不合法，请核对被拒字段的命名、必填项与允许取值',
    en: 'The arguments were rejected; check the rejected field names, required fields, and allowed values',
    recover: [
      { zh: '按上面列出的被拒字段与可选值修正后重试，别整包重猜', en: 'Fix the rejected fields and expected values listed above, then retry; do not re-guess the whole payload' },
    ],
  },
  integration_session_limit_reached: {
    zh: '这台机器上没做完的接入会话已经占满上限，再建一条就会挤掉一条在做的活',
    en: 'This machine is at its limit of unfinished model setups; another one would evict work in progress',
    recover: [
      { zh: '用 nomi_read（target=setup）看你的接入会话', en: 'List your setups with nomi_read (target=setup)' },
      { zh: '用 nomi_model_setup action=cancel 取消不再需要的那条后重试', en: 'Cancel one you no longer need with nomi_model_setup action=cancel, then retry' },
    ],
  },
  renderer_or_provider_unknown: {
    zh: '找不到能执行这次生成的渲染器或供应商配置',
    en: 'No renderer or provider configuration can execute this generation',
    recover: [
      { zh: '用 nomi_read（target=models）核对可用模型后换一个', en: 'Check available models with nomi_read (target=models) and switch' },
      { zh: '在 Nomi 设置里补齐该供应商的接入', en: 'Complete the provider setup in Nomi settings' },
    ],
  },
}

/** User projection deliberately has only four actions; protocol codes stay in structuredContent for machines. */
const TOOL_USER_ACTION_HINT: Record<string, { action: string; zh: string; en: string }> = {
  // 2026-09-21：这个码不止用在生成上（降档、闸决定都会抛它），原话「确认这次生成」会让助手
  // 去找一张根本不会出现的生成确认卡。改成中性的一句：要你本人在 Nomi 里确认一次。
  human_approval_required: { action: 'in_nomi', zh: '这一步要你本人在 Nomi 里确认一次。', en: 'This step needs you to confirm it once in Nomi.' },
  receipt_invalid: { action: 'in_nomi', zh: '这次确认已失效，请在 Nomi 重新确认。', en: 'This confirmation is no longer valid; confirm again in Nomi.' },
  receipt_expired: { action: 'in_nomi', zh: '确认已过期，请在 Nomi 重新确认。', en: 'The confirmation expired; confirm again in Nomi.' },
  lease_required: { action: 'reselect_project', zh: '请重新选择当前项目。', en: 'Select the current project again.' },
  lease_invalid: { action: 'reselect_project', zh: '项目连接已失效，请重新选择当前项目。', en: 'The project connection expired; select the current project again.' },
  project_scope_changed: { action: 'reselect_project', zh: '项目范围已变化，请重新选择项目。', en: 'The project scope changed; select the project again.' },
  project_binding_stale: { action: 'reselect_project', zh: '项目身份已变化，请重新选择当前项目。', en: 'The project identity changed; select the current project again.' },
  lease_expired: { action: 'reselect_project', zh: '项目连接已过期，请重新选择当前项目。', en: 'The project connection expired; select the current project again.' },
  lease_revoked: { action: 'reselect_project', zh: '项目连接已撤销，请重新选择当前项目。', en: 'The project connection was revoked; select the current project again.' },
}

/** 模型名认不出、又没有可选的几个时指的那一步（`nomi_operation_plan` 与方案写入口同一句）。 */
export const MODEL_NAME_CHECK_HINT = {
  zh: '用 nomi_read（target=models）核对 model 完整名称',
  en: 'Check the full model name with nomi_read (target=models)',
}

export function toolErrorHint(code: string, toolName?: string) {
  if (!isToolHintCode(code)) return undefined
  const hint = TOOL_ERROR_HINT[code]
  // Drafts use the exact name printed in the model list.
  if (code !== 'capability_input_invalid' || toolName !== 'nomi_operation_plan') return hint
  return { ...hint, recover: [...hint.recover, MODEL_NAME_CHECK_HINT] }
}

export function toolUserActionHint(code: string) {
  return Object.prototype.hasOwnProperty.call(TOOL_USER_ACTION_HINT, code) ? TOOL_USER_ACTION_HINT[code] : undefined
}

/**
 * 没有可以再查的任务时（2026-10-28）：同步供应商把结果放在创建请求的那一次回答里，Nomi 本机没能把它落进项目——
 * 节点上没有任务号，结果地址也只在那一次回答里，再取一次无从谈起。默认动作 / 说明会把人领去「重新取回」的那几类，
 * 这里给不暗示能取回的那一版：动作按「有没有任务号」选（主动作重试 = 重新生成），说明换成 hintWithoutTask 词条。
 * 不在表里的类照默认。守门：narrateWithoutTask.test 遍历全部类别。
 */
const WITHOUT_TASK_BY_KIND: Readonly<Partial<Record<GenerationReason, Pick<NomiProblemDetails, 'primary' | 'secondary' | 'unchangedResend'> & { hintKey: string }>>> = {
  'retrieval-incomplete': { primary: 'retry', secondary: null, unchangedResend: 'same-request', hintKey: 'generationCommon.observability.error.retrievalIncomplete.hintWithoutTask' },
  'output-retrieval-failed': { primary: 'retry', secondary: null, unchangedResend: 'same-request', hintKey: 'generationCommon.observability.error.retrievalIncomplete.hintWithoutTask' },
}

/** 这一类失败在「没有可以再查的任务」时的说明键与动作；`null` = 照默认。 */
export function withoutTaskOfKind(kind: GenerationReason): (Pick<NomiProblemDetails, 'primary' | 'secondary' | 'unchangedResend'> & { hintKey: string }) | null {
  const entry = WITHOUT_TASK_BY_KIND[kind]
  return entry ?? null
}

export type FailureRunFacts = Readonly<{ taskId?: string; productionRunId?: string; isProductionRecord: boolean }>

/**
 * 三个制作页面和任务中心读同一个「失败动作」判据：任务来源决定动作。
 * 没有可再查的任务（无任务号、也不是制作记录）→ 用无任务那一版；有任务号且不是制作 Run → 把「去任务面板」换成「去重新取回」。
 */
export function failureActionsFor(
  decision: Pick<NomiProblemDetails, 'kind' | 'primary' | 'secondary' | 'unchangedResend'>,
  run?: FailureRunFacts,
): Pick<NomiProblemDetails, 'primary' | 'secondary' | 'unchangedResend'> & { hintKey: string | null } {
  const hasTask = Boolean(run?.taskId?.trim())
  const withoutTask = decision.primary !== 'release-regenerate' && !hasTask && !run?.isProductionRecord
    ? withoutTaskOfKind(decision.kind) : null
  const primary = withoutTask?.primary ?? decision.primary
  const secondary = withoutTask ? withoutTask.secondary : decision.secondary
  return {
    primary: primary === 'view-task' && hasTask && !run?.productionRunId ? 'open-recoverable' : primary,
    secondary,
    unchangedResend: withoutTask?.unchangedResend ?? decision.unchangedResend,
    hintKey: withoutTask?.hintKey ?? null,
  }
}

type FailureButtons = Readonly<{ primary: GenerationErrorAction; secondary: GenerationErrorAction | null }>

/**
 * 能不能一键付费重跑（各失败面「重试」「仍要重试」、任务中心的重试行、整组「重试失败的 N 个」都读它）：主或次里含 retry。
 * 结果不明的 release-regenerate 不算——那是确认可能已扣费之后的另一扇门。只认表给的主次，不认某个面退让后的按钮。
 */
export function offersPaidRerun(actions: FailureButtons): boolean {
  return actions.primary === 'retry' || actions.secondary === 'retry'
}

/** 对话条上表里没有可摆的动作时，还给不给「重试」：要改节点参考才能过的不给（那里没有改参考的去处，原样再按不会成）。 */
export function allowsFallbackRetry({ unchangedResend }: Pick<NomiProblemDetails, 'unchangedResend'>): boolean {
  return unchangedResend !== 'trimmed-request'
}

/**
 * 整组「重试失败的 N 个」和任务中心「全部重试」带不带上。只读表里那一句「原样再发会怎样」，不按按钮名猜：
 * 发同一份的、还会停在本机的带上（后者一个请求都不发）；会改少了再发的不带——批量一点就少发几张参考还照常收钱，
 * 创作者事先看不到。那种节点改好参考后在节点上点「生成」，或在「整组生成」的勾选卡里勾上。
 */
export function joinsBatchRetry({ unchangedResend }: Pick<NomiProblemDetails, 'unchangedResend'>): boolean {
  return unchangedResend === 'same-request' || unchangedResend === 'stops-here'
}

/**
 * 一个失败面实际出哪两颗按钮：表给主次，面只报自己接得上哪些动作。主动作接不上就让次动作顶上，
 * 都接不上才用这个面自己的兜底；次动作接不上就不出（不出一颗点了没反应的按钮）。节点卡、分镜、任务中心、Agent 条都走这一处。
 */
export function pickFailureButtons<Fallback>(
  actions: FailureButtons,
  runnable: (action: GenerationErrorAction) => boolean,
  fallback: Fallback,
): { primary: GenerationErrorAction | Fallback; secondary: GenerationErrorAction | null } {
  const { secondary } = actions
  const primary = runnable(actions.primary) ? actions.primary : secondary && runnable(secondary) ? secondary : fallback
  return { primary, secondary: secondary && secondary !== primary && runnable(secondary) ? secondary : null }
}
