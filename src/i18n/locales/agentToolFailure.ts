import { PAUSED_MODEL_SENTENCE } from '../../../electron/shared/contracts/pausedFeatures'
import type { LaneToolDisplayCode } from '../../../electron/shared/observability/errorTaxonomy'
import { enGenerationCommon, zhGenerationCommon } from './generationCommon'

// Agent 工具失败码 → 用户读到的那句话（C5，2026-09-18）。
//
// 为什么要这张表：失败正文由主进程的 `renderLaneToolFailure` 拼成**英文散文**给模型读
// （「message + Next: …」），而 `laneViewModel` 过去只摘掉成功信封的尾行，失败正文原样进
// `.tsx`。中文界面上于是出现
// `The current target could not accept this action (surface_port_stale). Next: …`
// ——审计 §5 / B03 截图。老的翻译门 `humanizeToolFailure` 只能去**正则那段英文**，
// 认得出的只有 schema 校验一种，其余一律落回英文。
//
// 现在结构化信封（`details.failure`）一路带到渲染层，这里按 `code` 查词条。
// LaneToolDisplayCode 从传输层和 lane 工具各自的码表推导，类型检查逐码核对。
//
// 写法约束（R2 用户视角 + 极简）：每句只说**发生了什么** + **他现在该做什么**。
// 不出现 lane / port / capability / binding 这些我们内部的词——用户那里没有这些指称。
type DetailTextInitial =
  | 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J' | 'K' | 'L' | 'M'
  | 'N' | 'O' | 'P' | 'Q' | 'R' | 'S' | 'T' | 'U' | 'V' | 'W' | 'X' | 'Y' | 'Z'
type DetailTextKey = 'unknown' | 'argumentsWithField' | 'allowedValues'
  | `${'problem' | 'issue' | 'type' | 'list'}${DetailTextInitial}${string}`

export const zhAgentToolFailure = {
  generation_held_by_user: '照你说的，先没生成。想生成了再跟它说。',
  coding_access_denied: '它没有权限动这个文件，所以没做。',
  generation_approval_unavailable: '没等到你点头，没有生成。',
  question_has_no_one_to_ask: '现在没法问你，这个问题没问出去。',
  director_preview_pending: '3D 预演还用不上，先没生成。',
  generation_unconfirmed: '没等到你点头，没有生成。',
  generation_declined: '照你说的，先没生成。想生成了再跟它说。',
  task_reference_required: '任务信息不完整。请刷新任务或画布后重试，尚未取消任何任务。',
  generation_operation_not_found: '当前项目中没有找到这个生成任务。请刷新任务信息，先核对原任务，勿重复提交。',
  production_run_not_found: '当前项目中没有找到这个任务。请刷新任务信息，勿重复提交。',
  generation_execution_failed: '生成操作未能完成，原任务可能已经提交。请先查询并核对结果，勿再次提交。',
  generation_cancelled: '已停下',
  generation_not_started: '这一步没成，Nomi 没有开始生成。',
  generation_provider_unavailable: '当前生成服务无法执行这一步。请检查服务设置，并先核对已有任务。',
  generation_state_unreadable: '现在读不到这份分镜有没有在生成。已经发出去的会照常出片，可以在「任务」里看和停。',
  // ── 传输：端口身份那一族 ──
  surface_port_stale: '刚才那一步针对的位置已经变了，没有执行。回到那个页面再让它做一次。',
  surface_port_suspended: '那个页面现在不接受改动，先把它打开再让它做。',
  surface_port_unavailable: '要改的那个页面没开着，打开它再让它做。',
  surface_owner_mismatch: '另一个窗口正拿着这个项目，关掉那个窗口再试。',
  project_binding_stale: '项目在这一步执行途中换了，什么都没改。回到项目里重新让它做。',
  project_identity_unavailable: '找不到项目文件夹，重新打开一次项目。',
  // ── 传输：这次调用本身 ──
  capability_execution_failed: '这一步没做成。看一眼当前状态，再让它重试。',
  capability_cancelled: '这一步被中断了，没有改动。',
  capability_input_invalid: '它给的参数不对，这一步没有执行。',
  capability_target_stale: '它针对的那个对象已经变了，这一步没有执行。',
  capability_unsupported: '这件事在当前页面做不了，它会换一种做法。要做的话，到对应的页面再说一次。',
  media_not_found: '素材库里没有它要找的这份素材。告诉它素材叫什么名字，再让它找。',
  document_read_only: zhGenerationCommon.textDocument.unread,
  document_position_unavailable: '找不到文稿里的选区或光标位置。请在创作页选中文字或放好光标，再发送请求。',
  capability_receipt_unresolved: '这一步不确定做成了没有。先看一眼改动在不在，再决定要不要让它重做。',
  capability_invocation_unverified: '这次调用没通过校验，什么都没改。',
  capability_authority_invalid: '这次调用没有权限，什么都没改。',
  capability_policy_stale: '权限设置在执行途中变了，这一步没有执行。',
  capability_output_invalid: '它返回的结果不合规，已经丢掉，没有落到项目里。',
  capability_timeout: '这一步等太久被停掉了，可能没做完。看一眼当前状态再决定要不要重来。',
  undo_conflict: '这项改动之后同一对象又被改过，不能安全撤销。',
  // ── lane 工具自有 ──
  tool_arguments_invalid: '它这次的参数没填对，这一步没有执行。',
  // 同一个工具连败 3 次后模型又发了它：这一次没执行，这一轮到此结束（不会再「问你」——这一轮没有下一次请求了）。
  tool_retry_stopped: '同一步连着失败 3 次后它还在重试，这一轮先停在这里，这一步没有执行。你回一句话，它就能接着做。',
  export_not_started: '这次没有导出。',
  tool_execution_failed: '这一步没做成。看一眼当前状态，再让它重试。',
  tool_timed_out: '这一步等太久被停掉了。看一眼当前状态再决定要不要重来。',
  wrong_verb: '它用错了方式，这一步没有执行。再让它做一次，它会换一种。',
  generation_surface_unavailable: '生成面现在用不了，打开画布再让它生成。',
  generation_input_invalid: '这个模型不接受这组参数，这一步没有执行。',
  // ── 起草被拒的闭合原因（`generationProblem.ts`，2026-11-08）：码在抛出时定，这里一码一句 ──
  // 「这一步没有执行」前面尽量不超过 20 个字（用户 11-07「字有点多」）。
  problemUnknownModel: '没有这个模型，这一步没有执行。',
  problemModelPaused: `这个模型${PAUSED_MODEL_SENTENCE.zh}，这一步没有执行。`,
  problemNoDefaultImage: '没有能用的默认图片模型，这一步没有执行。',
  problemNoDefaultVideo: '没有能用的默认视频模型，这一步没有执行。',
  problemModeNotInModel: '这个模型做不了这种镜头，这一步没有执行。',
  problemRatioNotOffered: '这个模型出不了这个画幅比例，这一步没有执行。',
  problemRatioNone: '这个模型不能选画幅比例，这一步没有执行。',
  problemDurationRange: '时长要在 {{min}}–{{max}} 秒之间，这一步没有执行。',
  problemDurationValues: '时长只能选 {{values}} 秒，这一步没有执行。',
  problemDurationAtLeast: '时长至少 {{min}} 秒，这一步没有执行。',
  problemDurationAtMost: '时长最多 {{max}} 秒，这一步没有执行。',
  problemDurationNone: '这个模型不能设时长，这一步没有执行。',
  problemReferenceOverCapacity: '参考素材最多 {{max}} 个，这一步没有执行。',
  problemReferenceRole: '这个模型不接这种参考用法，这一步没有执行。',
  problemNeedsCanvas: '这份草稿带参考卡（视频要用它们的图），要在 Nomi 画布上生成，这一步没有执行。',
  // ── 兜底：本语言的一句人话，**不带码**（码给排查看，不给创作者看）──
  unknown: '这一步没做成。看一眼当前状态，再决定要不要让它重试。',
  // ── 结构化细节：「哪个字段 · 该填什么」（把信封里的字段摆出来，不是散文）──
  argumentsWithField: '参数没填对：{{issue}}',
  issueRoot: '参数',
  issueUnknownField: '{{field}} · 这里没有这个字段',
  issueUnknownFieldNearest: '{{field}} · 没有这个字段，应写 {{nearest}}',
  issueNotAllowed: '{{field}} · 要填 {{values}} 之一',
  issueWrongType: '{{field}} · 应是{{expected}}',
  issueMissing: '{{field}} · 必须填',
  issueRange: '{{field}} · 要在 {{min}} 到 {{max}} 之间',
  issueAtLeast: '{{field}} · 至少 {{min}}',
  issueAtMost: '{{field}} · 最多 {{max}}',
  issueTooFew: '{{field}} · 至少要 {{min}} 项',
  issueTooMany: '{{field}} · 最多 {{max}} 项',
  issueInvalid: '{{field}} · 这一项不对',
  typeObject: '一组字段',
  typeArray: '列表',
  typeString: '文字',
  typeNumber: '数字',
  typeInteger: '整数',
  typeBoolean: '是或否',
  listSeparator: '、',
  listMore: '{{values}} 等',
  allowedValues: '可选值：{{values}}',
} as const satisfies Record<LaneToolDisplayCode, string> & Partial<Record<DetailTextKey, string>>

export const enAgentToolFailure = {
  generation_held_by_user: 'Nothing was generated, as you asked. Tell it when you want it.',
  coding_access_denied: 'It isn’t allowed to touch this file, so it didn’t.',
  generation_approval_unavailable: 'Your approval didn’t come through, so nothing was generated.',
  question_has_no_one_to_ask: 'It couldn’t reach you, so the question wasn’t asked.',
  director_preview_pending: 'The 3D preview can’t be used yet, so nothing was generated.',
  generation_unconfirmed: 'Your approval didn’t come through, so nothing was generated.',
  generation_declined: 'Nothing was generated, as you asked. Tell it when you want it.',
  task_reference_required: 'The task reference is incomplete. Refresh tasks or the canvas and try again. No task was cancelled.',
  generation_operation_not_found: 'This generation task was not found in the current project. Refresh task information and reconcile the original task before submitting it again.',
  production_run_not_found: 'This task was not found in the current project. Refresh task information before submitting again.',
  generation_execution_failed: 'The generation action could not complete. The original task may already be submitted. Query and reconcile it before submitting again.',
  generation_cancelled: 'Stopped',
  generation_not_started: 'That did not go through. Nomi has not started generating.',
  generation_provider_unavailable: 'The generation service cannot perform this action. Check its settings and reconcile existing tasks first.',
  generation_state_unreadable: 'Cannot tell right now whether this storyboard is generating. Shots already sent will finish. You can see and stop them in Tasks.',
  surface_port_stale: 'What that step targeted has changed, so nothing ran. Go back to that page and ask again.',
  surface_port_suspended: 'That page is not accepting changes right now. Open it, then ask again.',
  surface_port_unavailable: 'The page it needs to change is not open. Open it, then ask again.',
  surface_owner_mismatch: 'Another window is holding this project. Close that window and try again.',
  project_binding_stale: 'The project changed while this step was running, so nothing was changed. Reopen the project and ask again.',
  project_identity_unavailable: 'The project folder could not be found. Reopen the project.',
  capability_execution_failed: 'That step did not go through. Check the current state, then ask it to retry.',
  capability_cancelled: 'That step was interrupted. Nothing was changed.',
  capability_input_invalid: 'It passed the wrong arguments, so the step did not run.',
  capability_target_stale: 'What it targeted has changed, so the step did not run.',
  capability_unsupported: 'That cannot be done on the current page; it will try another way. To do it, ask again from the page it belongs to.',
  media_not_found: 'The media library does not have what it looked for. Tell it what the media is called, then ask again.',
  document_read_only: enGenerationCommon.textDocument.unread,
  document_position_unavailable: 'The requested selection or cursor is unavailable. Select the text or place the cursor on the creation page, then send a new request.',
  capability_receipt_unresolved: 'Not sure whether that step went through. Check whether the change is there before asking it to redo it.',
  capability_invocation_unverified: 'That call failed verification. Nothing was changed.',
  capability_authority_invalid: 'That call was not authorized. Nothing was changed.',
  capability_policy_stale: 'Permissions changed while it was running, so the step did not run.',
  capability_output_invalid: 'What it returned was malformed and was discarded. Nothing reached the project.',
  capability_timeout: 'That step took too long and was stopped; it may be half-done. Check the current state before retrying.',
  undo_conflict: 'The same object changed after this action, so it was not safely undone.',
  tool_arguments_invalid: 'It passed the wrong arguments, so the step did not run.',
  tool_retry_stopped: 'It kept retrying a step that had failed 3 times in a row, so this turn stopped here and the step did not run. Reply and it can carry on.',
  export_not_started: 'Nothing was exported.',
  tool_execution_failed: 'That step did not go through. Check the current state, then ask it to retry.',
  tool_timed_out: 'That step took too long and was stopped. Check the current state before retrying.',
  wrong_verb: 'It used the wrong action, so the step did not run. Ask again and it will use a different one.',
  generation_surface_unavailable: 'Generation is unavailable right now. Open the canvas, then ask it to generate.',
  generation_input_invalid: 'This model does not accept these settings, so the step did not run.',
  problemUnknownModel: 'There is no such model, so the step did not run.',
  problemNoDefaultImage: 'No usable default image model, so the step did not run.',
  problemNoDefaultVideo: 'No usable default video model, so the step did not run.',
  problemModeNotInModel: 'This model can’t make this kind of shot, so the step did not run.',
  problemRatioNotOffered: 'This model can’t make that aspect ratio, so the step did not run.',
  problemRatioNone: 'This model has no aspect-ratio choice, so the step did not run.',
  problemDurationRange: 'Duration must be {{min}}–{{max}} seconds, so the step did not run.',
  problemDurationValues: 'Duration can only be {{values}} seconds, so the step did not run.',
  problemDurationAtLeast: 'Duration must be at least {{min}} seconds, so the step did not run.',
  problemDurationAtMost: 'Duration must be at most {{max}} seconds, so the step did not run.',
  problemDurationNone: 'This model doesn’t take a duration, so the step did not run.',
  problemReferenceOverCapacity: 'This model takes at most {{max}} references, so the step did not run.',
  problemReferenceRole: 'This model doesn’t take a reference used that way, so the step did not run.',
  problemModelPaused: `${PAUSED_MODEL_SENTENCE.en.replace('Paused', 'This model is paused')} The step did not run.`,
  problemNeedsCanvas: 'This draft has reference cards its videos must use, so it has to be generated on the Nomi canvas. The step did not run.',
  unknown: 'That step did not go through. Check the current state before deciding whether to retry.',
  argumentsWithField: 'Wrong argument: {{issue}}',
  issueRoot: 'arguments',
  issueUnknownField: '{{field}} · no such field here',
  issueUnknownFieldNearest: '{{field}} · no such field; use {{nearest}}',
  issueNotAllowed: '{{field}} · use one of {{values}}',
  issueWrongType: '{{field}} · should be {{expected}}',
  issueMissing: '{{field}} · required',
  issueRange: '{{field}} · must be between {{min}} and {{max}}',
  issueAtLeast: '{{field}} · at least {{min}}',
  issueAtMost: '{{field}} · at most {{max}}',
  issueTooFew: '{{field}} · needs {{min}} or more entries',
  issueTooMany: '{{field}} · allows at most {{max}} entries',
  issueInvalid: '{{field}} · not valid',
  typeObject: 'a set of fields',
  typeArray: 'a list',
  typeString: 'text',
  typeNumber: 'a number',
  typeInteger: 'a whole number',
  typeBoolean: 'yes or no',
  listSeparator: ', ',
  listMore: '{{values}} etc.',
  allowedValues: 'Allowed: {{values}}',
} satisfies TranslationShape<typeof zhAgentToolFailure>

type TranslationShape<T> = {
  [K in keyof T]: T[K] extends string ? string : TranslationShape<T[K]>
}
