// 穿 IPC 的结构化载荷、异步任务失败格式、外部助手的公开码确证：判定家族里「从原文里读事实」的那几处。
// 这里读出结构化证据，errorTaxonomy.decideProblem 决定分类。
import {
  VENDOR_ERROR_IPC_MARKER,
  categorizeVendorFailure,
  causeChain,
  isExternalTaskNotFoundMessage,
  isExternalTransientHttpMessage,
  isExternalUnreachableError,
  VendorRequestError,
} from './vendorFailure'
import { matchNomiErrorCode } from './nomiErrorCodes'
import { isDomainWireCode, isToolHintCode, POLICY_CODES, SAFE_CANVAS_READ_CODES, type PublicToolCode } from "./observability/errorTaxonomy";
import { TASK_FAILED_FALLBACK, type FailureLocale } from './generationFailureCopy'

// ---------------------------------------------------------------------------
// 穿 IPC 的结构化载荷 / 异步任务失败格式：唯一的产出、唯一的解析（原 vendorErrorIpc / taskFailureMessage）。
// ---------------------------------------------------------------------------

export type VendorErrorStructuredLite = {
  code?: string
  reason?: string
  /** 发送前拒绝：守卫自己带着的那一个给人看的值（服务商名 / 上限 / 素材名 / 脚本原话首行）。 */
  vendorKey?: string
  httpStatus?: number
  logicalCode?: number | string
  upstreamMsg?: string
  /** 上游自己给的错误码（`model_not_found` 这一类）；只有响应体里真有才会带。 */
  upstreamCode?: string
  category?: string
  reasonCode?: string
  /** 成片提交收到明确的 400 拒绝且无新任务号。旧记录无此证据。 */
  rejectedFinal?: { archetypeId: string; resolution: string }
  retryable?: boolean
  /** 见 VendorErrorStructured.neverSent。 */
  neverSent?: boolean
}

const LEGACY_VENDOR_ERROR_PREFIX = '[vendor-error:'

const INTERNAL_STRUCTURED_CODES: ReadonlySet<string> = new Set([
  'submission_not_sent',
  'node_generation_in_flight',
  'production_shot_claimed',
  'canvas_consent_predates_upgrade',
  'director_preview_blocked',
  'generation_input_changed',
  'storyboard_content_conflict',
])

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function finiteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim())
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function findLegacyVendorErrorSpan(text: string): { start: number; end: number; jsonText: string } | null {
  const lower = text.toLowerCase()
  const start = lower.indexOf(LEGACY_VENDOR_ERROR_PREFIX)
  if (start < 0) return null
  let cursor = start + LEGACY_VENDOR_ERROR_PREFIX.length
  while (cursor < text.length && /\s/.test(text[cursor]!)) cursor += 1
  if (text[cursor] !== '{') return null

  let depth = 0
  let inString = false
  let escaped = false
  const jsonStart = cursor
  for (; cursor < text.length; cursor += 1) {
    const ch = text[cursor]!
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        const jsonEnd = cursor + 1
        let after = jsonEnd
        while (after < text.length && /\s/.test(text[after]!)) after += 1
        if (text[after] !== ']') return null
        return { start, end: after + 1, jsonText: text.slice(jsonStart, jsonEnd) }
      }
    }
  }
  return null
}

function parseLegacyVendorErrorJson(jsonText: string): VendorErrorStructuredLite | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const record = parsed as Record<string, unknown>

  const vendorKey = nonEmptyString(record.vendorKey) ?? nonEmptyString(record.provider)
  const httpStatus = finiteNumber(record.httpStatus) ?? finiteNumber(record.status)
  const logicalCode = typeof record.logicalCode === 'number' || typeof record.logicalCode === 'string'
    ? record.logicalCode
    : undefined
  const upstreamMsg = nonEmptyString(record.upstreamMsg) ?? nonEmptyString(record.message)
  const rawCode = nonEmptyString(record.code) ?? (typeof record.code === 'number' && Number.isFinite(record.code) ? String(record.code) : undefined)
  const explicitUpstreamCode = nonEmptyString(record.upstreamCode)
  const isInternalCode = Boolean(rawCode && INTERNAL_STRUCTURED_CODES.has(rawCode))
  const code = explicitUpstreamCode || isInternalCode ? rawCode : undefined
  const upstreamCode = explicitUpstreamCode ?? (!isInternalCode ? rawCode : undefined)
  const reason = nonEmptyString(record.reason)
  const explicitCategory = nonEmptyString(record.category)
  const derived = httpStatus !== undefined || logicalCode !== undefined
    ? categorizeVendorFailure(httpStatus, logicalCode, { code: upstreamCode, message: upstreamMsg })
    : undefined
  const category = explicitCategory ?? derived?.category
  const retryable = typeof record.retryable === 'boolean' ? record.retryable : derived?.retryable

  return {
    ...(code !== undefined ? { code } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(typeof record.reasonCode === 'string' ? { reasonCode: record.reasonCode } : {}),
    ...(vendorKey !== undefined ? { vendorKey } : {}),
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...(logicalCode !== undefined ? { logicalCode } : {}),
    ...(upstreamMsg !== undefined ? { upstreamMsg } : {}),
    ...(upstreamCode !== undefined ? { upstreamCode } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(retryable !== undefined ? { retryable } : {}),
    ...(typeof record.neverSent === 'boolean' ? { neverSent: record.neverSent } : {}),
  }
}

/** 从错误 message 中解出 structured;没有标记/解析失败 → null(走 legacy 正则兜底)。 */
export function parseVendorErrorFromMessage(message: string): VendorErrorStructuredLite | null {
  const text = String(message || '')
  const start = text.indexOf(VENDOR_ERROR_IPC_MARKER)
  if (start >= 0) {
    const rest = text.slice(start + VENDOR_ERROR_IPC_MARKER.length)
    const end = rest.indexOf('::')
    if (end >= 0) {
      try {
        // base64 → UTF-8(upstreamMsg 可能是中文,atob 直接产 Latin-1 二进制串,需 TextDecoder)
        const binary = atob(rest.slice(0, end))
        const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
        return JSON.parse(new TextDecoder().decode(bytes)) as VendorErrorStructuredLite
      } catch {
        return null
      }
    }
  }
  const legacy = findLegacyVendorErrorSpan(text)
  return legacy ? parseLegacyVendorErrorJson(legacy.jsonText) : null
}

/** 展示用:把 message 里的标记段剥掉,只留人读得懂的部分。 */
export function stripVendorErrorMarker(message: string): string {
  let out = String(message || '')
  const start = out.indexOf(VENDOR_ERROR_IPC_MARKER)
  if (start >= 0) {
    const rest = out.slice(start + VENDOR_ERROR_IPC_MARKER.length)
    const end = rest.indexOf(':: ')
    out = end < 0 ? (out.slice(0, start).trim() || out) : (out.slice(0, start) + rest.slice(end + 3)).trim()
  }

  let fallbackUpstreamMsg: string | undefined
  for (;;) {
    const legacy = findLegacyVendorErrorSpan(out)
    if (!legacy) break
    const parsed = parseLegacyVendorErrorJson(legacy.jsonText)
    if (!parsed) break
    if (!fallbackUpstreamMsg && parsed.upstreamMsg) fallbackUpstreamMsg = parsed.upstreamMsg
    const before = out.slice(0, legacy.start).trimEnd()
    const after = out.slice(legacy.end).trimStart()
    out = before && after ? `${before} ${after}` : (before || after)
  }

  const trimmed = out.trim()
  return trimmed || fallbackUpstreamMsg || ''
}

type TaskFailureIds = { taskId?: string; kind?: string }

/** 产出：`<原话或我们的兜底句> (taskId=…, kind=…)`；没有任何 id 就不带后缀。 */
export function formatTaskFailureMessage(upstream: string, ids: TaskFailureIds, locale: FailureLocale): string {
  const prefix = upstream.trim() || TASK_FAILED_FALLBACK[locale]
  const suffix = [ids.taskId ? `taskId=${ids.taskId}` : '', ids.kind ? `kind=${ids.kind}` : ''].filter(Boolean).join(', ')
  return suffix ? `${prefix} (${suffix})` : prefix
}

const TASK_FAILURE_SUFFIX = /^([\s\S]+?) \(((?:taskId=[^,()]*)?(?:, )?(?:kind=[^,()]*)?)\)$/

/**
 * 解析：是这个形状 → 返回**供应商说的那句话**（没说就是 ''，兜底句不算它说的）；不是 → null。
 * 后缀里必须真有 `taskId=` 或 `kind=`，一句碰巧以括号收尾的人话不会被误认。
 */
export function parseTaskFailureMessage(message: string): { upstream: string } | null {
  const match = TASK_FAILURE_SUFFIX.exec(String(message || '').trim())
  if (!match || !/^(?:taskId=|kind=)/.test(match[2])) return null
  const prefix = match[1].trim()
  // 兜底句是我们自己的话（两种语言都认），不算供应商说的。
  return { upstream: Object.values(TASK_FAILED_FALLBACK).includes(prefix) ? '' : prefix }
}

// ---------------------------------------------------------------------------
// 公开错误码（外部助手 MCP 的 errorCode）：只认**确证**的码。
// ---------------------------------------------------------------------------

const CODE_IN_TEXT = /(?<![A-Za-z0-9_])[A-Za-z0-9_]+(?![A-Za-z0-9_])/g

type PublicError = {
  /** 确证过的码；没有 = null。 */
  code: PublicToolCode | null
  /** 码来自失败对象自带的 code 字段，且是登记过的策略码（带 nextAction / capability 透传）。 */
  policy: boolean
  /** 这个码本身就是全部公开信息（message 只留码）。 */
  codeOnly: boolean
}

/**
 * 确证码：① 失败对象自带的 code 字段，在登记表（策略码 ∪ 有词条的码）里；② 否则原文里的**整词**码，取**最先出现**的那一个
 * （包装错误外层通常在前，最先出现的就是最贴近调用方能做的那一步；不按表序，也不当子串）。
 * `not_node_not_found_extra` 不是 `node_not_found`；`unknown_model_identity node_not_found` 认 `unknown_model_identity`。
 */
export function confirmPublicError(code: string | undefined, message: string): PublicError {
  const field = isDomainWireCode('mcp', code) ? code : null
  const confirmed = field ?? String(message).match(CODE_IN_TEXT)?.find(isToolHintCode) ?? null
  return {
    code: confirmed,
    policy: Boolean(field && POLICY_CODES.has(field)),
    codeOnly: Boolean(field && SAFE_CANVAS_READ_CODES.has(field)),
  }
}

// ---------------------------------------------------------------------------
// 查结果轮询错误分类：统一复用 parseVendorErrorFromMessage 与连接层判据，不另写解码器和错误码表。
// ---------------------------------------------------------------------------

const TASK_NOT_FOUND_CODES: ReadonlySet<string> = new Set([
  'not_found', 'not_found_error', 'task_not_found', 'job_not_found', 'invalid_task_id',
])

function extractStructuredFailure(error: unknown): VendorErrorStructuredLite | null {
  for (const node of causeChain(error)) {
    if (node instanceof VendorRequestError) return node.structured
    if (node.structured && typeof node.structured === 'object') return node.structured as VendorErrorStructuredLite
    if (typeof node.message === 'string') {
      const parsed = parseVendorErrorFromMessage(node.message)
      if (parsed) return parsed
    }
  }
  return typeof error === 'string' ? parseVendorErrorFromMessage(error) : null
}

/**
 * 这次查询是不是「连不上供应商」（未收到 HTTP 答复的连接层/网络错误）。
 * 注意：这**不是**「系统断网」——系统有没有网只认 net.isOnline() / navigator.onLine。
 * 直接复用 outboundDispatchEvidence 的连接层判据（isTransportLevelFailure / outboundRequestWasNeverWritten）
 * 与 parseVendorErrorFromMessage，不另建第二张错误码表。
 */
export function isProviderUnreachableError(error: unknown): boolean {
  if (error == null) return false
  const structured = extractStructuredFailure(error)
  if (structured) {
    if (structured.httpStatus !== undefined || structured.logicalCode !== undefined) return false
    if (structured.retryable === false) return false
    if (structured.category === 'network' || structured.category === 'timeout') return true
  }
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  if (matchNomiErrorCode(message) !== null) return false
  return isExternalUnreachableError(error, message)
}

/** 供应商明说「没有这个任务」（404 / task_not_found），才是取不回来的确定结论。 */
export function isProviderTaskNotFoundError(error: unknown): boolean {
  if (error == null) return false
  const structured = extractStructuredFailure(error)
  if (structured) {
    if (structured.httpStatus === 404 || structured.logicalCode === 404 || structured.logicalCode === '404') return true
    const code = structured.upstreamCode?.trim().toLowerCase()
    if (code && TASK_NOT_FOUND_CODES.has(code)) return true
    if (structured.httpStatus !== undefined && structured.httpStatus >= 400 && structured.httpStatus < 500
      && isExternalTaskNotFoundMessage('', structured.upstreamMsg)) {
      return true
    }
  }
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return isExternalTaskNotFoundMessage(message)
}

/** 主进程查询时「一时查不到」：连不上供应商、429 限流、5xx 服务端抖动——留在内存接着问，不落 needs_attention。 */
export function isTransientPollError(error: unknown): boolean {
  if (error == null || isProviderTaskNotFoundError(error)) return false
  if (isProviderUnreachableError(error)) return true
  const structured = extractStructuredFailure(error)
  if (structured) {
    if (structured.retryable === false) return false
    if (structured.httpStatus === 429 || (structured.httpStatus !== undefined && structured.httpStatus >= 500)) return true
    if (structured.category === 'server' || structured.category === 'quota') return true
    return false
  }
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  if (matchNomiErrorCode(message) !== null) return false
  return isExternalTransientHttpMessage(message)
}
