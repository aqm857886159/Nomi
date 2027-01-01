import { getDesktopTwoLetterLanguage } from '../desktopLocale'
import { desktopT } from '../desktopStrings'
import { ProtocolError, ProtocolErrorCode, type CallToolResult } from '@modelcontextprotocol/server'
import { readIpcFailureMessage, readStructuredIpcFailure } from '../shared/contracts/ipcInvokeFailure'
import { MCP_READ_TOOL_NAME } from '../shared/agentCapabilities/mcpTransportNames'
import { rec, type ResultLocale } from './mcpToolResultsFormat'
import { confirmPublicError, parseVendorErrorFromMessage, stripVendorErrorMarker } from '../shared/generationFailureWire'
import { encodeStructuredErrorMessage, VENDOR_ERROR_IPC_MARKER } from '../shared/vendorFailure'
import { GENERATION_INPUT_INVALID_CODE, MCP_MEDIA_SEARCH } from '../shared/agentCapabilities/admissionRejectionHints'
import { generationProblemNextActionEn, type GenerationProblem } from '../shared/generationProblem'
import { toolErrorHint, toolUserActionHint } from '../shared/generationFailureCopy'
import {
  capabilityProjectionSpecFor, externalPlanModelScopeAdvice, safeGenerationProblem, sanitizeCapabilityErrorText, toolFailureAdvice, toolField,
} from '../shared/agentCapabilities/capabilityErrorProjection'
import { zodIssuesOfError } from '../shared/agentLane/toolInputIssues'
import { formatInvalidInputLines, normalizeInvalidInputDetails } from './mcpInputValidationDetails'
import { isSecretFieldName } from '../shared/redaction/redactKernel'

// The machine instruction and the text-only client hint describe the same authorized operation.
const OPEN_SESSION = 'mcp.openSession'

// GUI RPC may carry prose from the internal lane. Project internal verb names at the external exit.
function externalCopy(text: string): string {
  return text
    .replace(/\blist_models\b/g, MCP_READ_TOOL_NAME + ' (target="models")')
    .replace(/\b(?:search_media|inspect_media)\b/g, MCP_MEDIA_SEARCH)
    .replace(/\blook_at_canvas\b/g, MCP_READ_TOOL_NAME + ' (target="canvas")')
    .replace(/\bstart_model_setup\b/g, 'nomi_model_setup')
    .replace(/\bread_timeline\b/g, MCP_READ_TOOL_NAME + ' (target="timeline")')
    .replace(/\bread_canvas\b/g, MCP_READ_TOOL_NAME + ' (target="canvas")')
    .replace(/\bedit_canvas\b/g, 'nomi_canvas_edit')
    .replace(/\bsave_skill\b/g, 'save the skill')
}

/** Project only public diagnostic fields. No opaque exception object travels over RPC. */
const PUBLIC_FACTS = new Set([
  'issues', 'diagnostics', 'field', 'fields', 'path', 'expected', 'allowed', 'missing', 'hint', 'message', 'reason', 'code', 'operationIndex',
  // executionContract.rejectionDetails and canvasModelIdentity supply these repair facts.
  'at', 'allowedKeys', 'closestKey', 'expectedType', 'allowedValues', 'min', 'max', 'allowedVariantIds', 'useField',
  'modelKey', 'nodeKind', 'expectedModelKind', 'vendor', 'closest',
])

function publicDetails(raw: unknown, depth = 0): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || depth > 2) return null
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw).slice(0, 24)) {
    if (!toolField(key) || isSecretFieldName(key) || (!PUBLIC_FACTS.has(key) && !/^[a-zA-Z]*(?:[Rr]evision|Id)$/.test(key))) continue
    const scalar = (v: unknown) => typeof v === 'string' ? externalCopy(sanitizeCapabilityErrorText(v, 400)) || undefined
      : typeof v === 'number' || typeof v === 'boolean' ? v : publicDetails(v, depth + 1) ?? undefined
    const safe = Array.isArray(value) ? value.slice(0, 48).map(scalar).filter(v => v !== undefined) : scalar(value)
    if (safe !== undefined) result[key] = safe
  }
  return Object.keys(result).length ? result : null
}

export async function readDiscovery<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch {
    throw new ProtocolError(ProtocolErrorCode.InternalError, 'Could not read the skill catalog. Reconnect Nomi and refresh the list.')
  }
}

/** Local refusals keep their decision. The SDK only carries it inside structuredContent. */
export function publicToolReply(result: Record<string, unknown>): CallToolResult {
  if (!result.isError || typeof result.nextAction !== 'string') return result as CallToolResult
  const { nextAction, ...reply } = result
  const structured = rec(reply.structuredContent)
  return {
    ...reply, structuredContent: { ...structured, nomiOutcome: { ...rec(structured.nomiOutcome), nextAction } },
  } as CallToolResult
}

export function toolErrorResult(toolName: string, error: unknown, locale: ResultLocale): CallToolResult {
  const { text, outcome } = buildToolErrorOutcome(toolName, error, locale)
  return { content: [{ type: 'text', text }], isError: true, structuredContent: { nomiOutcome: outcome } }
}

// Only versioned collection endpoints, never userinfo, item IDs, queries or fragments.
function publicLoopbackEndpoint(url: string): string {
  return /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?\/v\d+\/[a-z]{1,32}$/.test(url) ? url : '<url>'
}

/** The structured receipt retains public IPC evidence. Never forward an unchecked opaque blob. */
function legacyReceipt(source: string, message: string): string {
  if (!source.includes(VENDOR_ERROR_IPC_MARKER)) {
    return message.includes('<url>')
      ? externalCopy(sanitizeCapabilityErrorText(stripVendorErrorMarker(source), 1800, publicLoopbackEndpoint))
      : message
  }
  if (source.length > 1800) return message
  const payload = rec(parseVendorErrorFromMessage(source))
  for (const [key, value] of Object.entries(payload)) {
    if (key === 'url') {
      const host = typeof value === 'string' && /^https:\/\/([a-z0-9.-]+)\/v\d+\/[a-z]{1,32}$/.exec(value)?.[1]
      if (!toolField(host)) return message
    } else if (key === 'httpStatus' && typeof value === 'number') continue
    else if (key === 'retryable' && typeof value === 'boolean') continue
    else if (key === 'upstreamMsg') {
      if (typeof value !== 'string' || sanitizeCapabilityErrorText(value, 256) !== value) return message
    } else if (!['vendorKey', 'method', 'category', 'upstreamCode'].includes(key) || !toolField(value)) return message
  }
  return encodeStructuredErrorMessage(payload, message) === source ? source : message
}

/** Project only the model facts attached by the external gate owner. */
function planModelScopeFacts(raw: unknown) {
  const scope = rec(raw)
  const safe = publicDetails({ allowed: scope.allowed, missing: scope.missing })
  const allowed = Array.isArray(safe?.allowed) && safe.allowed.length === 1 && typeof safe.allowed[0] === 'string'
    ? safe.allowed[0] : undefined
  const missing = Array.isArray(safe?.missing) ? safe.missing.filter((value): value is string => typeof value === 'string') : []
  return { allowed, missing, details: { allowed: allowed ? [allowed] : [], missing } }
}

export function buildToolErrorOutcome(
  toolName: string,
  error: unknown,
  locale: ResultLocale = 'zh-CN',
): { text: string; outcome: Record<string, unknown> & { message: string; nextAction: string; errorCode: string | null; problem?: GenerationProblem } } {
  // 共享错误注册表提供已翻译的字段和步骤，保留它们的唯一来源。
  const language = getDesktopTwoLetterLanguage(locale)
  const validationCode = zodIssuesOfError(error) ? 'capability_input_invalid' : undefined
  const source = validationCode ?? (error instanceof TypeError || error instanceof SyntaxError || error instanceof RangeError
    ? '' : readIpcFailureMessage(error))
  const rawMessage = externalCopy(sanitizeCapabilityErrorText(stripVendorErrorMarker(source), 1800))
  const missingExport = (toolName === 'nomi_export_job' || readStructuredIpcFailure(error)?.channel === 'nomi:exports:status')
    && /^Export job(?: .+)? (?:was )?not found\.?$/i.test(rawMessage)
  const errorRecord = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const structuredCode = validationCode ?? (missingExport ? 'export_job_not_found' : undefined) ?? (typeof errorRecord.code === 'string'
    ? errorRecord.code
    : typeof errorRecord.errorCode === 'string' ? errorRecord.errorCode : null)
  // 公开码「确证」只在共享判定处做：字段里的码（登记过的）或原文里的整词码；这里只做外部助手的受众投影。
  const confirmed = confirmPublicError(structuredCode ?? undefined, rawMessage)
  const code = confirmed.code
  const modelScope = code === 'external_plan_model_scope' ? planModelScopeFacts(errorRecord.details) : undefined
  const scopeAdvice = modelScope && externalPlanModelScopeAdvice(modelScope.allowed, modelScope.missing, locale)
  const problem = structuredCode === GENERATION_INPUT_INVALID_CODE && code === structuredCode
    ? safeGenerationProblem(errorRecord.problem) : undefined
  const problemAction = generationProblemNextActionEn(problem, 'mcp')
  const hint = code ? toolErrorHint(code, toolName) : null
  const userAction = code ? toolUserActionHint(code) : null
  const headlineCode = code ?? (structuredCode && capabilityProjectionSpecFor(structuredCode) ? structuredCode : null)
  const spec = !hint ? capabilityProjectionSpecFor(headlineCode ?? undefined)?.external : undefined
  const recover = scopeAdvice ? [scopeAdvice.nextAction] : hint ? hint.recover.map(r => externalCopy(r[language]))
    : spec ? spec[`${language}Steps`].map(externalCopy) : []
  const userText = userAction ? userAction[language] : undefined
  const publicMessage = scopeAdvice?.message ?? (hint && code !== GENERATION_INPUT_INVALID_CODE ? hint[language]
    : spec ? spec[`${language}Line`] : confirmed.codeOnly ? '' : rawMessage)
  const supplied = confirmed.policy && !errorRecord.derivedAction && typeof errorRecord.nextAction === 'string'
    ? externalCopy(sanitizeCapabilityErrorText(errorRecord.nextAction, 600)) : ''
  // Direct lease failures have no RPC instruction. Keep the machine step independent of localized user copy.
  const session = userAction?.action === 'reselect_project' ? desktopT(OPEN_SESSION, {}, locale) : undefined
  const advice = toolFailureAdvice(headlineCode ?? undefined, {
    message: publicMessage,
    nextAction: supplied || problemAction || recover[0] || (session && desktopT(OPEN_SESSION, {}, 'en')) || userText,
  }, locale)
  const nextAction = externalCopy(advice.nextAction)
  const message = confirmed.codeOnly && structuredCode ? structuredCode : externalCopy(advice.message)
  const capability = confirmed.policy ? toolField(errorRecord.capability) : ''
  const isInput = headlineCode === 'capability_input_invalid' || headlineCode === 'tool_arguments_invalid'
  const rejected = isInput ? normalizeInvalidInputDetails(error) : null
  const details = modelScope ? modelScope.details : isInput ? rejected : publicDetails(errorRecord.details)
  const detailLines = rejected ? formatInvalidInputLines(rejected, locale)
    : details ? [Object.entries(details).map(([key, value]) =>
      `${key}=${typeof value === 'object' ? JSON.stringify(value) : String(value)}`).join(' ').slice(0, 600)] : []
  // Only confirmed domain actions belong in the list. Generic advice stays in nextAction.
  const recoveryActions = userText ? [userText] : recover
  if (session) recoveryActions.push(session)
  const instructions = recoveryActions.length ? recoveryActions : [nextAction]
  const text = [
    `✗ ${userText || advice.message}`,
    session,
    !userText && headlineCode ? `${desktopT('mcp.diagnostic', {}, locale)} ${headlineCode}` : null,
    ...detailLines,
    // Plain legacy cancellation/expiry text is a stable receipt. Its action travels in the outcome.
    ...(!userText && (headlineCode || !rawMessage || advice.message !== rawMessage) ? instructions.map((line, index) => `${index + 1}. ${line}`) : []),
  ].filter(Boolean).join('\n')
  return {
    text: externalCopy(text),
    outcome: {
      kind: 'error', tool: toolField(toolName) || 'tools/call', errorCode: headlineCode,
      ...(problem ? { problem } : {}),
      message: !headlineCode && message === rawMessage ? legacyReceipt(source, message) : message,
      ...(details ? { details } : {}),
      recoveryActions, nextAction,
      ...(userAction ? { nextActions: [userAction.action] } : {}),
      ...(capability ? { capability } : {}),
    },
  }
}
