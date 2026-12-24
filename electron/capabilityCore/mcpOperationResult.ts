import { desktopT } from '../desktopStrings'
import type { ProductionDirectionCandidate } from '../productionRun/productionRunTypes'
import { sanitizeCapabilityErrorText } from '../shared/agentCapabilities/capabilityErrorProjection'
import { isSecretFieldName, redactKernel } from '../shared/redaction/redactKernel'
import { stripInternalEnrichFields } from './mcpResultEnrich'
import { safeNomiDeepLink } from './mcpToolResultsArtifact'
import { formatBatchProgressLines, readBatchProgress } from './mcpToolResultsRunHints'
import type { ResultLocale, ToolOutcome } from './mcpToolResults'

type Row = Record<string, unknown>
const rec = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const str = (value: unknown) => typeof value === 'string' ? value : ''
const scalar = (value: unknown) => typeof value === 'number' ? String(value) : str(value)

export function operationState(result: unknown): string {
  const value = rec(result)
  const operation = rec(value.operation)
  const state = str(value.executionState) || str(value.status) || str(operation.status) || str(value.state) || str(operation.state)
  if (state === 'completed') return 'succeeded'
  return state || (value.started === true ? 'submitted' : '')
}

export function isOperationTerminal(result: unknown): boolean {
  return ['succeeded', 'failed', 'needs_attention', 'cancelled', 'partial'].includes(operationState(result))
    || rec(result).nextAction === 'ask_user_to_check_provider_do_not_generate'
}

export function safeMediaUrl(input: unknown): string | undefined {
  const raw = str(input).trim()
  if (!raw) return
  try {
    const url = new URL(raw)
    if (url.username || url.password || url.hash || [...url.searchParams.keys()].some(isSecretFieldName)) return
    if (/\/(?:Users|home)\//i.test(decodeURIComponent(raw))) return
    if (url.protocol === 'nomi-local:') {
      if (url.hostname === 'asset' && !url.search) return raw
      if (url.hostname === 'production-preview' && [...url.searchParams.keys()].join() === 'preview') return raw
      return
    }
    if (['https:', 'http:'].includes(url.protocol) && redactKernel(raw, { urls: 'local', preserveOpaque: true }) === raw) return raw
  } catch { return }
}

export type OperationMedia = { kind: 'image' | 'video'; url: string; localUrl?: string; poster?: string }

export function operationMedia(result: unknown): OperationMedia[] {
  const value = rec(result)
  const operation = rec(value.operation)
  const outputs = new Map<string, OperationMedia>()
  for (const source of [value, operation, rec(value.result), rec(operation.result)]) {
    const items = [source.media, source.assets, source.artifacts, source.outputs].flatMap(list => Array.isArray(list) ? list : [])
    for (const item of [...items, source.output, source.asset, source.artifact, source]) {
      const row = rec(item)
      const preview = rec(row.preview)
      const url = safeMediaUrl(row.outputUrl ?? row.assetUrl ?? row.url ?? row.previewUrl ?? preview.url ?? preview.nomiUrl ?? row.thumbnailUrl ?? item)
      if (!url || outputs.has(url)) continue
      const type = str(row.kind) || str(row.type) || str(row.mimeType)
      if (/audio|text|script|document/i.test(type)) continue
      const kind = /video/i.test(type) || /\.(mp4|webm|mov)(\?|$)/i.test(url) ? 'video' : 'image'
      const localUrl = [preview.nomiUrl, row.thumbnailUrl, row.localUrl, url].map(safeMediaUrl).find(item => item?.startsWith('nomi-local:'))
      const poster = safeMediaUrl(row.thumbnailUrl ?? rec(row.poster).url ?? rec(row.poster).nomiUrl ?? row.poster)
      outputs.set(url, { kind, url, localUrl, poster })
    }
  }
  return [...outputs.values()]
}

// Match the direction gate's ID format. A masked ID must never become a selectable choice.
function directionKey(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(value) || /^sk[-_]/i.test(value)) return
  return redactKernel(value) === value ? value : undefined
}

// The Run summary and decision receipt also read candidates before the widget is built.
export function publicDirectionCandidates(value: unknown): ProductionDirectionCandidate[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    const candidate = rec(item)
    const key = directionKey(candidate.key)
    const title = str(candidate.title)
    return key && title ? [{ key, title: redactKernel(title), oneLiner: redactKernel(str(candidate.oneLiner)) }] : []
  })
}

export function publicRunData(value: unknown, diagnostic = false): unknown {
  return projectData(value, diagnostic ? 'diagnostic' : 'run')
}

// Only a root Run's gates[] can introduce direction candidates. Unknown objects and
// extra array levels lose that context. Diagnostics stay restricted at every depth.
function projectData(value: unknown, context: 'run' | 'gate' | 'diagnostic' | 'data' = 'data'): unknown {
  const diagnostic = context === 'diagnostic'
  if (Array.isArray(value)) return value.map(item => projectData(item, diagnostic ? 'diagnostic' : 'data'))
  if (typeof value === 'string') return diagnostic ? sanitizeCapabilityErrorText(value) : safeMediaUrl(value) ?? redactKernel(value)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(rec(stripInternalEnrichFields(value)))
    .filter(([key]) => !isSecretFieldName(key) && !/(?:private|provider|vendor).?url/i.test(key)
      && !['handoff', 'raw', 'stack', 'cause', 'schema', 'providerRequest', 'envelope'].includes(key)
      && (!diagnostic || ['code', 'message', 'nextAction', 'reason', 'field', 'status'].includes(key)))
    .map(([key, item]) => {
      if (context === 'run' && key === 'gates' && Array.isArray(item)) return [key, item.map(gate => projectData(gate, 'gate'))]
      if (context === 'gate' && key === 'directionCandidates') return [key, publicDirectionCandidates(item)]
      if (context === 'gate' && key === 'decidedChoiceKey') return [key, directionKey(item)]
      const sensitive = diagnostic || ['message', 'notice', 'error', 'detail', 'failure', 'diagnostics', 'nextAction'].includes(key)
      return [key, projectData(item, sensitive ? 'diagnostic' : 'data')]
    }))
}

export function generationView(result: unknown, args: Row = {}, locale: ResultLocale = 'en') {
  const value = rec(result)
  const started = rec(value.started)
  const source = Object.keys(started).length ? started : value
  const challenge = rec(value.challenge)
  const operation = rec(source.operation ?? value.operation ?? rec(value.approved).operation ?? challenge.operation)
  const candidate = rec(operation.candidate ?? source.candidate ?? source.contract ?? operation.contract ?? args.candidate)
  const params = rec(candidate.parameters ?? source.parameters ?? args.parameters)
  const operationId = str(source.operationId ?? operation.operationId ?? value.operationId ?? args.operationId ?? args.runId)
  const projectId = str(source.projectId ?? operation.projectId ?? challenge.projectId ?? value.projectId ?? args.projectId)
  const model = str(candidate.modelId ?? source.modelId ?? source.model ?? challenge.model ?? args.model)
  const mode = str(candidate.mode ?? source.mode ?? args.mode)
  const variant = str(candidate.variantId ?? source.variantId ?? args.variantId)
  const ratio = str(params.aspectRatio ?? params.aspect_ratio ?? source.aspectRatio)
  const duration = scalar(params.durationSeconds ?? params.duration ?? source.durationSeconds ?? source.duration)
  const total = rec(rec(source.pricing).total)
  const budget = rec(source.budget)
  const currency = str(budget.currency ?? total.currency ?? source.currency ?? challenge.currency)
  const actual = budget.actual ?? source.cost
  const maximum = 'maximumCost' in source ? source.maximumCost : challenge.maximumCost
  const amount = actual ?? maximum ?? total.knownSubtotal
  const unknown = Number(total.unknownShotCount ?? challenge.unknownShotCount ?? source.unknownShotCount) > 0
  const label = actual != null ? desktopT('operation.spent', {}, locale) : maximum != null ? desktopT('operation.maximum', {}, locale) : desktopT('operation.estimate', {}, locale)
  const cost = typeof amount === 'number' && !(unknown && !amount)
    ? [label, currency, amount, unknown ? desktopT('operation.unpriced', {}, locale) : ''].join(' ').trim()
    : unknown || maximum === null || budget.actual === null ? desktopT('operation.unknownCost', {}, locale) : ''
  const status = operationState(source) || operationState(operation)
  const media = operationMedia(source)
  const link = str(source.openInNomi ?? value.openInNomi)
  const openInNomi = safeNomiDeepLink(link) || safeNomiDeepLink(`nomi://project/${projectId}/run/${operationId}`)
  const failed = ['failed', 'needs_attention'].includes(status)
  const message = sanitizeCapabilityErrorText(str(source.notice) || str(rec(source.recovery).message) || str(rec(source.error).message) || str(source.error))
    || (failed ? desktopT('operation.review', {}, locale) : '')
  const chips = [model, variant, mode, ratio, duration ? duration.replace(/s?$/, 's') : '', scalar(params.resolution), cost].filter(Boolean)
  return { projectId, operationId, model, mode, variant, aspectRatio: ratio, duration, cost, status, media, chips, message, openInNomi }
}

export function operationOutcome(tool: string, args: Row, result: Row, locale: ResultLocale): ToolOutcome {
  const data = rec(projectData(result))
  // The upgraded project lease is a continuation handle for this client. Never echo receipt tokens.
  const leaseHandle = rec(result.approved).leaseHandle
  if (typeof leaseHandle === 'string') data.approved = { ...rec(data.approved), leaseHandle }
  if (tool === 'nomi_operation_gate' && args.phase === 'decide' && typeof result.leaseHandle === 'string') {
    data.leaseHandle = result.leaseHandle
  }
  const view = generationView(data, rec(projectData(args)), locale)
  const preview = tool === 'nomi_operation_preview'
  const draft = tool === 'nomi_operation_plan'
  const awaitingUser = data.nextAction === 'await_user'
  const status = preview ? desktopT('operation.preview', {}, locale)
    : awaitingUser ? desktopT('operation.awaitingConfirmation', {}, locale)
    : view.status || (draft ? desktopT('operation.draft', {}, locale) : desktopT('operation.unknownStatus', {}, locale))
  const batchProgress = readBatchProgress(data.batchProgress)
  const activeBatch = batchProgress && batchProgress.state !== 'awaiting_user' && batchProgress.state !== 'not_started' ? batchProgress : undefined
  const batchLines = activeBatch ? formatBatchProgressLines(activeBatch, locale) : undefined
  const next = activeBatch?.nextAction || (view.status === 'succeeded' ? 'view_output'
    : ['failed', 'cancelled', 'needs_attention'].includes(view.status) ? 'review_in_nomi'
    : str(rec(data.started).nextAction ?? data.nextAction) || (draft ? 'preview' : preview ? 'request_gate' : args.phase === 'decide' ? 'execute' : 'observe'))
  const outputUrl = view.media[0]?.url
  const recommendation = rec(data.recommendation)
  const suggestion = [str(recommendation.label), str(recommendation.modeLabel), ...(Array.isArray(recommendation.reasons) ? recommendation.reasons : [])].filter(Boolean).join(' · ')
  const text = [
    [batchLines ? batchLines.label : status, view.operationId].filter(Boolean).join(' · '),
    batchLines ? batchLines.details.join(' · ') : view.chips.join(' · '),
    suggestion && desktopT('operation.recommended', {}, locale) + suggestion,
    view.message, outputUrl, view.openInNomi, ...(batchLines ? batchLines.nextLines : []), desktopT('operation.next', {}, locale) + next,
  ].filter(Boolean).join('\n')
  return { text, outcome: { ...data, ...view, kind: 'generation', outputUrl, nextActions: [next] } }
}
