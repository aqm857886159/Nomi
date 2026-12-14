import { readIpcFailureMessage, readStructuredIpcFailure } from '../shared/contracts/ipcInvokeFailure'
import { MCP_READ_TOOL_NAME } from '../shared/agentCapabilities/mcpTransportNames'
import type { ResultLocale } from './mcpToolResults'
import { confirmPublicError } from '../shared/generationFailureWire'
import { GENERATION_INPUT_INVALID_CODE } from '../shared/agentCapabilities/admissionRejectionHints'
import { toolErrorHint, toolUserActionHint } from '../shared/generationFailureCopy'
import {
  hasCapabilityErrorProjection,
  type CapabilityProjectedCode,
} from '../shared/agentCapabilities/capabilityErrorProjection'
import {
  formatInvalidInputLines,
  normalizeInvalidInputDetails,
  mcpValidationErrorCode,
  sanitizeValidationText,
} from './mcpInputValidationDetails'

type Ctx = { locale: ResultLocale }
const L = (ctx: Ctx, zh: string, en: string): string => (ctx.locale === 'en' ? en : zh)

// GUI RPC may carry prose from the internal lane. Project internal verb names at the external exit.
function externalCopy(text: string): string {
  return text
    .replace(/\blist_models\b/g, MCP_READ_TOOL_NAME + ' (target="models")')
    .replace(/\bread_timeline\b/g, MCP_READ_TOOL_NAME + ' (target="timeline")')
    .replace(/\bread_canvas\b/g, MCP_READ_TOOL_NAME + ' (target="canvas")')
    .replace(/\bedit_timeline\b/g, 'nomi_timeline_edit')
    .replace(/\bedit_canvas\b/g, 'nomi_canvas_edit')
    .replace(/\bsave_skill\b/g, 'save the skill')
}

// IPC diagnostics may nest recovery text in validation issues. Keep field names and non-text data intact.
function externalDetail(value: unknown): unknown {
  if (typeof value === 'string') return externalCopy(value)
  if (Array.isArray(value)) return value.map(externalDetail)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, externalDetail(item)]))
}

const OPEN_NEW_PROJECT_SESSION = 'Open a new project session and retry'

type McpProjectionText = Readonly<{
  zhLine: string
  enLine: string
  zhSteps: readonly string[]
  enSteps: readonly string[]
}>

const MCP_PROJECTION_COPY = {
  surface_authority_denied: {
    zhLine: '当前页面不能直接执行这项改动，请先切换到对应的工作区。',
    enLine: 'This action cannot run from the current page; switch to the matching workspace first.',
    zhSteps: ['切换到对应工作区后再重试'],
    enSteps: ['Switch to the matching workspace surface and retry'],
  },
  document_position_unavailable: {
    zhLine: '要用文稿里选中的那段或光标位置，得在创作页里说；不在创作页时只能读、改整篇。',
    enLine: 'Using selected text or the cursor position in the script only works from the creation page; elsewhere it can only read or edit the whole script.',
    zhSteps: ['切换到创作页后重试，或直接指定整篇文稿'],
    enSteps: ['Switch to the creation page and retry, or target the full script'],
  },
  timeline_plan_invalid: {
    zhLine: '时间轴编辑计划里有一项参数或操作对不上，没有执行。',
    enLine: 'The timeline edit plan contains invalid operations, so nothing was applied.',
    zhSteps: ['先调用 nomi_read (target="timeline") 核对当前片段与 revision，再修正计划重试'],
    enSteps: ['Call nomi_read (target="timeline") to check current clips and revision, then fix the plan and retry'],
  },
  move_overlap: {
    zhLine: '移动后的片段会和同一轨道上的其他片段重叠，这一步没有执行。',
    enLine: 'Moving that clip would overlap another clip on the same track, so nothing was changed.',
    zhSteps: ['调用 nomi_read (target="timeline") 查看同轨片段起止帧，避开重叠区间后重试'],
    enSteps: ['Call nomi_read (target="timeline") to inspect clip ranges and retry with a non-overlapping startFrame'],
  },
  stale_revision: {
    zhLine: '时间轴或目标内容在这期间已经更新，版本已过期，这一步没有执行。',
    enLine: 'The target changed in the meantime (stale revision), so nothing was changed.',
    zhSteps: ['重新读取当前状态拿到最新 revision 后再重试'],
    enSteps: ['Re-read current state to get the latest revision and retry'],
  },
  clip_not_found: {
    zhLine: '时间轴上找不到要改的那段片段，这一步没有执行。',
    enLine: 'The requested clip was not found on the timeline, so nothing was changed.',
    zhSteps: ['先调用 nomi_read (target="timeline") 核对最新 clipId，再重试'],
    enSteps: ['Call nomi_read (target="timeline") to fetch valid clipIds and retry'],
  },
  text_clip_not_found: {
    zhLine: '时间轴上找不到对应的字幕片段，这一步没有执行。',
    enLine: 'The requested text clip was not found on the timeline, so nothing was changed.',
    zhSteps: ['先调用 nomi_read (target="timeline") 核对最新字幕片段 id，再重试'],
    enSteps: ['Call nomi_read (target="timeline") to list current text clip ids and retry'],
  },
  undo_stale_revision: {
    zhLine: '那次改动之后时间轴又被改过，不能按旧版本自动撤销。',
    enLine: 'The timeline changed after that edit, so it cannot be undone at the old revision.',
    zhSteps: ['调用 nomi_read (target="timeline") 查看当前状态并告知用户'],
    enSteps: ['Call nomi_read (target="timeline") and report the current timeline state to the user'],
  },
  undo_token_invalid: {
    zhLine: '找不到对应的撤销记录，没有改动任何内容。',
    enLine: 'No matching undo record was found for this project, so nothing was undone.',
    zhSteps: ['使用当前项目写入返回的真实 changeId 重试'],
    enSteps: ['Retry with the exact changeId returned by the write in this project'],
  },
  undo_conflict: {
    zhLine: '这项改动之后同一对象又被改过，不能安全撤销。',
    enLine: 'The same object changed after this action, so it was not safely undone.',
    zhSteps: ['先读取当前状态再决定后续修改'],
    enSteps: ['Read the current state before making further edits'],
  },
  plan_id_conflict: {
    zhLine: '编辑计划编号和之前的计划重复了，这一步没有执行。',
    enLine: 'That edit plan reused an earlier planId with different operations, so it did not run.',
    zhSteps: ['换用新的 planId 重新提交编辑计划'],
    enSteps: ['Retry with a fresh planId'],
  },
  project_scope_required: {
    zhLine: '当前没有可操作的项目上下文，请重新打开项目后再试。',
    enLine: 'An active project is required for this step; reopen the project and retry.',
    zhSteps: ['确认当前已打开项目后重试'],
    enSteps: ['Ensure the target project is open and retry'],
  },
  skill_invalid: {
    zhLine: '技能文件的格式或前置信息校验没通过，没有保存。',
    enLine: 'The skill package failed SKILL.md validation and was not saved.',
    zhSteps: ['按错误提示修正 SKILL.md frontmatter 后重新保存'],
    enSteps: ['Fix the SKILL.md frontmatter errors and save the skill again'],
  },
  tool_retry_stopped: {
    zhLine: '同一步连续失败已达上限，这一轮先停在这里，这一步没有执行。',
    enLine: 'It kept retrying a failing step, so this turn stopped here and nothing ran.',
    zhSteps: ['向用户说明阻塞原因并等待下一条指令'],
    enSteps: ['Explain what failed and wait for the user next instruction'],
  },
  surface_port_unavailable: {
    zhLine: '要改的那个页面没开着，打开它再让它做。',
    enLine: 'The page it needs to change is not open. Open it, then ask again.',
    zhSteps: ['打开或切换到对应页面后再试'],
    enSteps: ['Open or switch to the target surface and retry'],
  },
  surface_port_stale: {
    zhLine: '刚才那一步针对的位置已经变了，没有执行。回到那个页面再让它做一次。',
    enLine: 'What that step targeted has changed, so nothing ran. Go back to that page and ask again.',
    zhSteps: ['重新读取当前页面状态后重试'],
    enSteps: ['Re-read the surface state and retry'],
  },
  surface_port_suspended: {
    zhLine: '那个页面现在不接受改动，先把它打开再让它做。',
    enLine: 'That page is not accepting changes right now. Open it, then ask again.',
    zhSteps: ['切换到对应页面后重试'],
    enSteps: ['Switch to that page and retry'],
  },
  capability_input_invalid: {
    zhLine: '它给的参数不对，这一步没有执行。',
    enLine: 'It passed the wrong arguments, so the step did not run.',
    zhSteps: ['按报错字段名修正入参后重试'],
    enSteps: ['Fix the listed fields and retry'],
  },
  tool_arguments_invalid: {
    zhLine: '它这次的参数没填对，这一步没有执行。',
    enLine: 'It passed the wrong arguments, so the step did not run.',
    zhSteps: ['按报错字段名修正入参后重试'],
    enSteps: ['Fix the listed fields and retry'],
  },
  generation_input_invalid: {
    zhLine: '这个模型不接受这组参数，这一步没有执行。',
    enLine: 'This model does not accept these settings, so the step did not run.',
    zhSteps: ['按模型支持的参数范围修正后重试'],
    enSteps: ['Adjust parameters to match the selected model and retry'],
  },
  capability_target_stale: {
    zhLine: '它针对的那个对象已经变了，这一步没有执行。',
    enLine: 'What it targeted has changed, so the step did not run.',
    zhSteps: ['重新读取当前状态与版本后重试'],
    enSteps: ['Re-read current identifiers and revision before retrying'],
  },
  capability_unsupported: {
    zhLine: '这件事在当前页面做不了，需要到对应的页面再试一次。',
    enLine: 'That cannot be done on the current page; try again from the page it belongs to.',
    zhSteps: ['切换到对应工作区后重试'],
    enSteps: ['Switch to the matching workspace and retry'],
  },
  capability_surface_unavailable: {
    zhLine: '当前工作区页面暂时不可用，打开对应页面后再试。',
    enLine: 'The target workspace surface is unavailable right now. Open it and retry.',
    zhSteps: ['打开对应工作区页面后重试'],
    enSteps: ['Open the target surface and retry'],
  },
  generation_surface_unavailable: {
    zhLine: '生成面现在用不了，打开画布再让它生成。',
    enLine: 'Generation is unavailable right now. Open the canvas, then ask it to generate.',
    zhSteps: ['打开画布页面后重试'],
    enSteps: ['Open the generation canvas and retry'],
  },
  generation_provider_unavailable: {
    zhLine: '当前生成服务无法执行这一步。请检查服务设置，并先核对已有任务。',
    enLine: 'The generation service cannot perform this action. Check its settings and reconcile existing tasks first.',
    zhSteps: ['前往设置检查模型服务配置'],
    enSteps: ['Check provider configuration in Model settings'],
  },
  capability_receipt_unresolved: {
    zhLine: '这一步不确定做成了没有。先看一眼改动在不在，再决定要不要让它重做。',
    enLine: 'Not sure whether that step went through. Check whether the change is there before asking it to redo it.',
    zhSteps: ['先读取当前状态核对改动是否已经生效'],
    enSteps: ['Read current state to verify whether the change landed'],
  },
  capability_authority_invalid: {
    zhLine: '这次调用没有通过权限校验，什么都没改。',
    enLine: 'That call was not authorized. Nothing was changed.',
    zhSteps: ['重新发起请求并确认'],
    enSteps: ['Issue a fresh request rather than reusing an old approval'],
  },
  capability_cancelled: {
    zhLine: '这一步被中断了，没有改动。',
    enLine: 'That step was interrupted. Nothing was changed.',
    zhSteps: ['等待用户确认后继续'],
    enSteps: ['Wait for user instruction before retrying'],
  },
  capability_timeout: {
    zhLine: '这一步等太久被停掉了，可能没做完。看一眼当前状态再决定要不要重来。',
    enLine: 'That step took too long and was stopped; it may be half-done. Check the current state before retrying.',
    zhSteps: ['先读取当前状态，再缩小范围重试'],
    enSteps: ['Check current state and retry with a narrower scope'],
  },
  capability_execution_failed: {
    zhLine: '这一步没做成。看一眼当前状态，再让它重试。',
    enLine: 'That step did not go through. Check the current state, then ask it to retry.',
    zhSteps: ['读取当前状态核对后重试'],
    enSteps: ['Review current state and retry'],
  },
  tool_execution_failed: {
    zhLine: '这一步没做成。看一眼当前状态，再让它重试。',
    enLine: 'That step did not go through. Check the current state, then ask it to retry.',
    zhSteps: ['核对当前状态并调整参数后重试'],
    enSteps: ['Check current state and retry with updated arguments'],
  },
  tool_timed_out: {
    zhLine: '这一步等太久被停掉了。看一眼当前状态再决定要不要重来。',
    enLine: 'That step took too long and was stopped. Check the current state before retrying.',
    zhSteps: ['检查状态并拆小范围重试'],
    enSteps: ['Check current state and retry with a narrower scope'],
  },
  wrong_verb: {
    zhLine: '它用错了方式，这一步没有执行——它会换一种再来。',
    enLine: 'It used the wrong action, so nothing ran — it will try a different one.',
    zhSteps: ['改用推荐的对应工具重试'],
    enSteps: ['Call the suggested tool instead'],
  },
} as const satisfies Record<CapabilityProjectedCode, McpProjectionText>

/** A6 · 错误 → 人话原因 + 恢复动作 + 诊断信息（未知错误不编内容，原样透传 message）。 */
export function buildToolErrorOutcome(
  toolName: string,
  error: unknown,
  locale: ResultLocale = 'zh-CN',
): { text: string; outcome: Record<string, unknown> } {
  const ctx: Ctx = { locale }
  const validationCode = mcpValidationErrorCode(error)
  const rawMessage = validationCode ?? externalCopy(readIpcFailureMessage(error))
  const missingExport = (toolName === 'nomi_export_job' || readStructuredIpcFailure(error)?.channel === 'nomi:exports:status')
    && /^Export job(?: .+)? (?:was )?not found\.?$/i.test(rawMessage)
  const errorRecord = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const structuredCode = validationCode ?? (missingExport ? 'export_job_not_found' : undefined) ?? (typeof errorRecord.code === 'string'
    ? errorRecord.code
    : typeof errorRecord.errorCode === 'string' ? errorRecord.errorCode : null)
  // 公开码「确证」只在共享判定处做：字段里的码（登记过的）或原文里的整词码；这里只做外部助手的受众投影。
  const confirmed = confirmPublicError(structuredCode ?? undefined, rawMessage)
  const code = confirmed.code
  const hint = code ? toolErrorHint(code, toolName) : null
  const userAction = code ? toolUserActionHint(code) : null
  const projectionCode = code ?? (structuredCode && hasCapabilityErrorProjection(structuredCode) ? structuredCode : null)
  const mcpSpec = !hint && projectionCode && hasCapabilityErrorProjection(projectionCode)
    ? MCP_PROJECTION_COPY[projectionCode]
    : null
  const mcpHeadline = mcpSpec ? L(ctx, mcpSpec.zhLine, mcpSpec.enLine) : null
  const recover = hint
    ? hint.recover.map((r) => externalCopy(L(ctx, r.zh, r.en)))
    : mcpSpec
      ? [...(locale === 'en' ? mcpSpec.enSteps : mcpSpec.zhSteps)].map(externalCopy)
      : []
  const headlineCode = code ?? projectionCode ?? null
  const message = confirmed.codeOnly && structuredCode
    ? structuredCode
    // 有登记过 zh/en 人话时 `message` 也跟着 locale 走：否则 en 宿主拿到的是中文原句（R15）。
    // 没登记的码仍原样透传 rawMessage（不编内容）。
    // `generation_input_invalid` 的正文是我们写的那句可行动的话，原样保留（只补恢复动作）。
    : hint && code !== GENERATION_INPUT_INVALID_CODE
      ? L(ctx, hint.zh, hint.en)
      : mcpHeadline
        ? mcpHeadline
        : rawMessage
  const nextAction = typeof errorRecord.nextAction === 'string'
    ? externalCopy(sanitizeValidationText(errorRecord.nextAction, 600))
    : undefined
  const recovery = nextAction ?? recover[0] ?? (userAction?.action === 'reselect_project' ? OPEN_NEW_PROJECT_SESSION : undefined)
  const policyDetails = confirmed.policy
    ? {
        ...(recovery ? { nextAction: recovery } : {}),
        // `phase` 随三段式 rollout 一起删除（2026-09-21）：没有生产者了，再透传就是永远为空的一格。
        ...(typeof errorRecord.capability === 'string' ? { capability: errorRecord.capability } : {}),
      }
    : {}
  // 可执行细节（currentRevision / missing 字段名 / 被拒字段路径与可选值…）。人话原因说的是「哪一类错」，
  // 细节说的是「该拿什么值」——只有后者能让模型不用再猜。
  const rawDetails = errorRecord.details && typeof errorRecord.details === 'object' && !Array.isArray(errorRecord.details)
    ? errorRecord.details as Record<string, unknown>
    : null
  const invalidInputDetails = code === 'capability_input_invalid'
    ? normalizeInvalidInputDetails(errorRecord, error)
    : null
  const details: Record<string, unknown> | null = code === 'capability_input_invalid'
    ? invalidInputDetails
    : rawDetails
  const detailLines: string[] = code === 'capability_input_invalid'
    ? invalidInputDetails
      ? formatInvalidInputLines(invalidInputDetails, locale)
      : nextAction
        ? [sanitizeValidationText(nextAction, 200)].filter(Boolean)
        : []
    : rawDetails
      ? [
          Object.entries(rawDetails)
            .map(([key, value]) => {
              const rendered = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
                ? String(value)
                : JSON.stringify(value)
              return `${key}=${sanitizeValidationText(rendered ?? '', 160)}`
            })
            .join(' '),
        ].filter(Boolean)
      : []
  const text = [
    `✗ ${userAction ? L(ctx, userAction.zh, userAction.en) : hint && code !== GENERATION_INPUT_INVALID_CODE ? L(ctx, hint.zh, hint.en) : mcpHeadline ?? message}`,
    userAction ? null : headlineCode ? `${L(ctx, '诊断', 'diagnostic')} ${headlineCode}` : null,
    ...detailLines,
    ...(!userAction ? recover.map((line, index) => `${index + 1}. ${line}`) : []),
  ].filter(Boolean).join('\n')
  return {
    text: externalCopy(text),
    outcome: {
      kind: 'error', tool: toolName, errorCode: headlineCode, message: externalCopy(message),
      ...(details ? { details: externalDetail(details) } : {}),
      recoveryActions: userAction ? [externalCopy(L(ctx, userAction.zh, userAction.en))] : recover,
      ...(userAction ? { nextActions: [userAction.action] } : {}),
      ...policyDetails,
    },
  }
}
