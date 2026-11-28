import i18n from '../../../i18n'
import { tagNomiError } from '../../../../electron/shared/nomiErrorCodes'
import {
  type TaskKind,
  type TaskResultDto,
} from '../../api/taskApi'
import type {
  GenerationCanvasNode,
  GenerationNodeResult,
  GenerationProvenance,
  GenerationResultType,
} from '../model/generationCanvasTypes'
import { asFiniteNumber, asTrimmedString, selectedModelKey } from './catalogTaskResolve'
import { formatTaskFailureMessage } from '../../../../electron/shared/generationFailure'
import { uiFailureLocale } from '../../observability/classifyError'
import { readMediaDimensions, type MediaDimensions } from '../nodes/nodeSizing'
import { canvasPreviewFieldsFromReceipt } from '../../../../electron/shared/canvas/canvasMediaPreview'

// transcribe(Whisper) 也是「无 asset、文本在 raw」——同走文本支（raw.text 由 extractTextFromChatRaw 末尾捕获）。
const TEXT_TASK_KINDS = new Set<TaskKind>(['chat', 'prompt_refine', 'image_to_prompt', 'transcribe'])

/**
 * C5: 从 chat 任务的 raw 响应里取出模型生成的文本。runtime 文本分支直接 POST
 * /v1/chat/completions 并把响应原样放进 raw（assets 为空），所以这里要兼容
 * OpenAI（choices[].message.content）与 Anthropic Messages（content[].text）两种形状。
 */
function extractTextFromChatRaw(raw: unknown): string {
  if (!raw || typeof raw !== 'object') return ''
  const record = raw as Record<string, unknown>
  // APIMart MiniMax-H3 Context-IR 是异步 profile：完成态文本位于
  // data.result.prompt（不是 OpenAI choices，也不是视频 assets）。保留通用 shape 读取，
  // 让 prompt_refine mapping 与已有文本节点/优化器共用同一归一出口。
  const data = record.data
  if (data && typeof data === 'object') {
    const result = (data as Record<string, unknown>).result
    if (result && typeof result === 'object') {
      const prompt = asTrimmedString((result as Record<string, unknown>).prompt)
      if (prompt) return prompt
    }
  }
  const directResult = record.result
  if (directResult && typeof directResult === 'object') {
    const prompt = asTrimmedString((directResult as Record<string, unknown>).prompt)
    if (prompt) return prompt
  }
  const choices = record.choices
  if (Array.isArray(choices) && choices.length) {
    const first = choices[0] as Record<string, unknown> | undefined
    const message = first?.message as Record<string, unknown> | undefined
    const content = message?.content
    if (typeof content === 'string') return content.trim()
    if (Array.isArray(content)) {
      return content
        .map((part) => (typeof part === 'string' ? part : asTrimmedString((part as Record<string, unknown>)?.text)))
        .filter(Boolean)
        .join('')
        .trim()
    }
    const legacyText = asTrimmedString(first?.text)
    if (legacyText) return legacyText
  }
  const content = record.content
  if (Array.isArray(content)) {
    const joined = content
      .map((part) => asTrimmedString((part as Record<string, unknown>)?.text))
      .filter(Boolean)
      .join('')
      .trim()
    if (joined) return joined
  }
  return asTrimmedString(record.text)
}

function generationTypeForTask(taskKind: TaskKind): GenerationResultType {
  if (taskKind === 'text_to_video' || taskKind === 'image_to_video') return 'video'
  if (taskKind === 'text_to_audio') return 'audio'
  if (taskKind === 'text_to_3d' || taskKind === 'image_to_3d') return 'model3d'
  return 'image'
}

/**
 * 终态失败 → 抛给 runner 的 message。真实原因取 `result.error`（主进程按 profile 声明的
 * error_message 映射取出的上游原话，见 electron/tasks/responseParsing）。
 *
 * 这里**不再自己解析 raw**：那份形状猜测读不到 kie `data.failMsg`、runninghub `errorMessage`
 * 一类家族专属路径，也不下钻对象型的 `error`，于是每家的失败都退化成一句「模型任务执行失败」
 * （2026-07-30 用户真机报的就是它）。猜测逻辑已合并进主进程那个唯一读点。
 */
function describeTaskFailure(result: TaskResultDto): string {
  // 格式的产出与解析成对住在 electron/shared/generationFailure：分类器靠解析分清「供应商说的」与「我们自己的兜底句」。
  return formatTaskFailureMessage(asTrimmedString(result.error), { taskId: result.id, kind: result.kind }, uiFailureLocale())
}

function readDurationSeconds(asset: { durationSeconds?: unknown } | null | undefined): number | undefined {
  return asFiniteNumber(asset?.durationSeconds)
}

export type TaskSettlementMeta = {
  settledCredits?: number
  settledUsd?: number
  durationSeconds?: number
}

export function readTaskSettlementErrorMeta(error: unknown): TaskSettlementMeta {
  if (!error || typeof error !== 'object') return {}
  const meta = (error as { settlementMeta?: TaskSettlementMeta }).settlementMeta
  if (!meta || typeof meta !== 'object') return {}
  const settledCredits = asFiniteNumber(meta.settledCredits)
  const settledUsd = asFiniteNumber(meta.settledUsd)
  const durationSeconds = asFiniteNumber(meta.durationSeconds)
  return {
    ...(settledCredits !== undefined && settledCredits >= 0 ? { settledCredits } : {}),
    ...(settledUsd !== undefined && settledUsd >= 0 ? { settledUsd } : {}),
    ...(durationSeconds !== undefined && durationSeconds >= 0 ? { durationSeconds } : {}),
  }
}

/** 一次运行落下的全部结果：至少一个，按上游交回的顺序（最后一个是最新的版本）。 */
export type GenerationNodeResults = readonly [GenerationNodeResult, ...GenerationNodeResult[]]

/**
 * 任务结果 → 这次运行要落到节点上的结果。**每份带地址的媒体产物各一个结果**（一次出几张就是几张，
 * 都进这一镜的版本历史），不挑类型、不取第一个；文本任务是一个文本结果。
 * 结果号：第一份 `${节点}-${任务号}`，第 k 份再加 `-k`——同一次运行的几张共用任务号，各有自己的号。
 */
export function normalizeCatalogTaskResults(
  result: TaskResultDto,
  node: GenerationCanvasNode,
  onMediaDimensions?: (dimensions: MediaDimensions) => void,
): GenerationNodeResults {
  if (result.status === 'failed') {
    const failure = new Error(describeTaskFailure(result)) as Error & { settlementMeta?: TaskSettlementMeta }
    const settledCredits = asFiniteNumber(result.settledCredits)
    const settledUsd = asFiniteNumber(result.settledUsd)
    const durationSeconds = asFiniteNumber(result.actualDurationSec)
    if (settledCredits !== undefined || settledUsd !== undefined || durationSeconds !== undefined) {
      failure.settlementMeta = {
        ...(settledCredits !== undefined && settledCredits >= 0 ? { settledCredits } : {}),
        ...(settledUsd !== undefined && settledUsd >= 0 ? { settledUsd } : {}),
        ...(durationSeconds !== undefined && durationSeconds >= 0 ? { durationSeconds } : {}),
      }
    }
    throw failure
  }
  const baseId = `${node.id}-${result.id || Date.now()}`
  const createdAt = Date.now()
  const provenance = extractProvenanceFromTaskResult(result)
  const rawSettledCredits = asFiniteNumber(result.settledCredits)
    ?? (provenance?.cost?.unit === 'actual' && provenance.cost.currency === 'credits' ? provenance.cost.amount : undefined)
  const settledCredits = rawSettledCredits !== undefined && rawSettledCredits >= 0 ? rawSettledCredits : undefined
  const rawSettledUsd = asFiniteNumber(result.settledUsd)
  const settledUsd = rawSettledUsd !== undefined && rawSettledUsd >= 0 ? rawSettledUsd : undefined
  const rawExpiresAt = asFiniteNumber(result.remoteExpiresAt)
  const remoteExpiresAt = rawExpiresAt !== undefined && rawExpiresAt > 0 ? rawExpiresAt : undefined
  const actualDurationSec = asFiniteNumber(result.actualDurationSec)
  // C5: 文本任务没有 asset，文本在 raw 里。单独成支，不走下面的媒体 asset 逻辑。
  if (TEXT_TASK_KINDS.has(result.kind)) {
    const text = extractTextFromChatRaw(result.raw)
    if (!text) throw new Error(i18n.t('generationCommon.error.noText'))
    return [{
      id: baseId,
      type: 'text',
      text,
      model: selectedModelKey(node) || undefined,
      taskId: result.id,
      taskKind: 'text',
      ...(settledCredits !== undefined ? { settledCredits } : {}),
      ...(settledUsd !== undefined ? { settledUsd } : {}),
      ...(remoteExpiresAt !== undefined ? { remoteExpiresAt } : {}),
      raw: result.raw,
      createdAt,
      ...(provenance ? { provenance } : {}),
    }]
  }
  const inferredType = generationTypeForTask(result.kind)
  const assets = result.assets.filter((item) => asTrimmedString(item.url))
  // 上游说成了却没有产物：不是生成失败，是「读结果」这一步没成（#1213 原则 1）——带阶段码，落「可找回」。
  if (!assets.length) throw new Error(tagNomiError('retrieval-parse', i18n.t(inferredType === 'video' ? 'generationCommon.error.noVideoUrl' : inferredType === 'audio' ? 'generationCommon.error.noAudio' : 'generationCommon.error.noImageUrl')))
  const [first, ...rest] = assets.map((asset, index): GenerationNodeResult => {
    // 产物自己说是什么就用什么（API 回了视频就显示视频），没说才按任务类型推。
    const type: GenerationResultType = (asset.type === 'video' || asset.type === 'image' || asset.type === 'audio') ? asset.type : inferredType
    if (type === 'image' || type === 'video') {
      const dimensions = readMediaDimensions(asset.width, asset.height)
      if (dimensions) onMediaDimensions?.(dimensions)
    }
    return {
      id: index === 0 ? baseId : `${baseId}-${index + 1}`,
      type,
      url: asset.url,
      // 预览两栏只走落盘回执的那一个投影（小图 + 事实）；旧缓存结果里 thumbnailUrl = url 的形状在这里就被拒掉。
      ...canvasPreviewFieldsFromReceipt(type, asset, asset.url),
      ...(asset.providerUrl ? { providerUrl: asset.providerUrl } : {}),
      model: selectedModelKey(node) || undefined,
      durationSeconds: type === 'video' ? (readDurationSeconds(asset) ?? actualDurationSec) : undefined,
      taskId: result.id,
      taskKind: type,
      assetId: asset.assetId || undefined,
      assetRefId: asset.assetRefId || undefined,
      ...(settledCredits !== undefined ? { settledCredits } : {}),
      ...(settledUsd !== undefined ? { settledUsd } : {}),
      ...(remoteExpiresAt !== undefined ? { remoteExpiresAt } : {}),
      raw: result.raw,
      createdAt,
      // E11: propagate provenance from electron TaskResult into the node result.
      ...(provenance ? { provenance } : {}),
    }
  })
  return [first!, ...rest]
}

/**
 * E11: Extract provenance from electron TaskResult.
 *
 * The runtime attaches a `provenance` sibling field at the TaskResult level
 * (see electron/runtime.ts runTask). This helper validates the minimum
 * required field (`timestamp`) and returns a clean GenerationProvenance
 * for the renderer to embed in node.result.provenance.
 *
 * Returns undefined for legacy results (e.g., from v0.4.0 cached tasks).
 */
function extractProvenanceFromTaskResult(result: TaskResultDto): GenerationProvenance | undefined {
  const raw = (result as TaskResultDto & { provenance?: unknown }).provenance
  if (!raw || typeof raw !== 'object') return undefined
  const rec = raw as Record<string, unknown>
  const ts = typeof rec.timestamp === 'number' ? rec.timestamp : Date.now()
  return {
    timestamp: ts,
    ...(typeof rec.provider === 'string' ? { provider: rec.provider } : {}),
    ...(typeof rec.modelKey === 'string' ? { modelKey: rec.modelKey } : {}),
    ...(typeof rec.modelVersion === 'string' ? { modelVersion: rec.modelVersion } : {}),
    ...(typeof rec.prompt === 'string' ? { prompt: rec.prompt } : {}),
    ...(typeof rec.negativePrompt === 'string' ? { negativePrompt: rec.negativePrompt } : {}),
    ...(typeof rec.seed === 'number' ? { seed: rec.seed } : {}),
    ...(rec.params && typeof rec.params === 'object' ? { params: rec.params as Record<string, unknown> } : {}),
    ...(typeof rec.vendorRequestId === 'string' ? { vendorRequestId: rec.vendorRequestId } : {}),
    ...(rec.cost && typeof rec.cost === 'object'
      && typeof (rec.cost as Record<string, unknown>).amount === 'number'
      && Number.isFinite((rec.cost as Record<string, unknown>).amount)
      && typeof (rec.cost as Record<string, unknown>).currency === 'string'
      && ((rec.cost as Record<string, unknown>).unit === 'actual' || (rec.cost as Record<string, unknown>).unit === 'estimate')
      ? { cost: rec.cost as GenerationProvenance['cost'] }
      : {}),
    ...(typeof rec.agentRunId === 'string' ? { agentRunId: rec.agentRunId } : {}),
  }
}
