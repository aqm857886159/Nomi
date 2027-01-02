import { mediaImportFailureMessage } from '../assets/mediaImportMessage'
import { AssetImportError } from '../../../electron/shared/contracts/assetImportResult'
import { toolUserActionHint } from '../../../electron/shared/generationFailureCopy'
import i18n from '../../i18n'
import type { zhCN } from '../../i18n/resources'
import type { TranslationKey } from '../../i18n/translationKey'
import { LANE_ERROR_TEXT_KEY } from '../ai/lane/laneCommandFailure'
import { AGENT_TOOL_FAILURE_TEXT_KEY } from '../ai/lane/laneToolFailureText'
import { decideSurfaceProblem, uiFailureLocale } from './classifyError'
import { narrateErrorActionLabel, narrateFailureText, narrateGenerationError } from './narrate'

declare const userTextBrand: unique symbol
/** 界面可直接展示的文案。原始诊断只供分类和日志使用。 */
export type UserText = string & { readonly [userTextBrand]: true }

// 部分测试入口没有 i18next 的模块增强。TranslationKey 放宽时也不允许普通 string 进来。
type NoticeKey = TranslationKey & `${keyof typeof zhCN}.${string}`
const CHECK_RESULT = 'generationCommon.production.description.submissionUnknown'

// 键没找到时 i18next 默认原样返回。操作词条只允许无插值的固定句。
function fixedText(key: NoticeKey): string {
  if (!i18n.exists(key)) return ''
  const text: string = i18n.t(key)
  return text.includes('{{') ? '' : text
}

// IPC 拒绝值可能只剩普通对象。只读自有数据属性，既不执行 getter，也不把整个对象转成字符串。
function ownText(value: unknown, name: string): string | undefined {
  const text: unknown = value && typeof value === 'object' ? Object.getOwnPropertyDescriptor(value, name)?.value : undefined
  return typeof text === 'string' ? text : undefined
}

function shortFailure(error: unknown): { lines: string[]; preSendRefusal?: boolean } {
  const importFailure = mediaImportFailureMessage(error)
  if (importFailure) return { lines: [importFailure] }
  const message = typeof error === 'string' ? error : ownText(error, 'message') ?? ''
  const code = ownText(error, 'laneCode') ?? ownText(error, 'code')
  const action = toolUserActionHint(code ?? message)
  if (action) return { lines: [uiFailureLocale() === 'en' ? action.en : action.zh] }
  for (const keys of [LANE_ERROR_TEXT_KEY, AGENT_TOOL_FAILURE_TEXT_KEY]) {
    const key = ownText(keys, code ?? message)
    if (key) return { lines: [fixedText(key as NoticeKey)] }
  }
  let problem
  try {
    problem = decideSurfaceProblem(message, { code })
  } catch {
    // 旧诊断可能含损坏的机器码载荷。不能在处理失败时再抛一次，原诊断仍由调用处记录。
    return { lines: [] }
  }

  // 未知原话有时会被选作生成卡标题。短提示保留操作本身，已识别的网页媒体错误仍有独立词条。
  if (problem.kind === 'unknown' && problem.titleKey === 'generationCommon.observability.error.unknown.reason') return { lines: [] }

  // 只用分类指定的词条。原文、脚本回话、供应商参数都不能直接作为 i18next 选项。
  const params = { subject: i18n.t('generationCommon.provenance.model') }
  const defaults = narrateGenerationError(problem.kind, params)
  const reason = 'key' in problem.reason && !problem.reason.params?.detail
    ? narrateFailureText({ key: problem.reason.key, params })
    : defaults.reason
  // 旧任务在途或等待对账时，只让用户核对结果。不能把普通拒绝的再次生成建议带到扣费未明的操作。
  if (problem.primary === 'release-regenerate') return { lines: [reason, i18n.t(CHECK_RESULT)] }
  const preSendRefusal = problem.kind === 'local-refusal' || problem.kind === 'submission-not-sent'
  const hint = 'key' in problem.hint ? narrateFailureText({ key: problem.hint.key }) : defaults.hint
  // 本机处理的长说明指向技术详情，脚本的建议可能整句都是插值。短提示用同一分类的固定动作。
  if ('text' in problem.hint && !problem.hint.text && problem.kind !== 'submission-unknown') return { lines: [reason], preSendRefusal }
  const useAction = problem.kind === 'local-processing' || problem.primary === 'view-task' || hint.includes('{{')
  const next = useAction ? narrateErrorActionLabel(problem.primary, 'primary') : hint
  return { lines: [reason, next && !next.includes('{{') ? next : i18n.t(CHECK_RESULT)], preSendRefusal }
}

// 「图读不进画布」这个标题只在真读不进时是原因；写不进、盘满是没存下来，只说回执那一句。
// 「没有拿到生成结果」同样只在真发过请求时才对；发送前就被本机拦下时直接说为什么没发。
function titleMisstates(operation: NoticeKey, error: unknown, preSendRefusal?: boolean): boolean {
  if (operation === 'generationCommon.batchPlan.runFailed' && preSendRefusal) return true
  return operation === 'generationCommon.imageToolbar.editFailed' && error instanceof AssetImportError &&
    (error.reason === 'project-not-writable' || error.reason === 'media-write-failed' || error.reason === 'no-disk-space')
}

/** operation 是无插值的操作失败标题。仅原因未知时用 unknownHint，已有完整提示可传 null。 */
export function userFailureText(
  operation: NoticeKey,
  error: unknown,
  unknownHint: NoticeKey | null = CHECK_RESULT,
): UserText {
  const { lines: detail, preSendRefusal } = shortFailure(error)
  const title = titleMisstates(operation, error, preSendRefusal && detail.length > 0) ? '' : fixedText(operation)
  if (!detail.length && unknownHint) detail.push(fixedText(unknownHint))
  const lines = [title, ...detail].filter(Boolean)
  const english = uiFailureLocale() === 'en'
  const sentence = lines.map((line, i) => i === lines.length - 1 || /[。.!?！？]$/.test(line) ? line : line + (english ? '.' : '。'))
  return (sentence.join(english ? ' ' : '') || i18n.t(CHECK_RESULT)) as UserText
}
