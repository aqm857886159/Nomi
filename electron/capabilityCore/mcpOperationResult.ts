import { desktopT } from '../desktopStrings'
import { mediaKindFromUrl } from '../assets/mediaTypes'
import type { ProductionDirectionCandidate } from '../productionRun/productionRunTypes'
import { aspectRatioParameter } from '../shared/aspectRatioValue'
import { sanitizeCapabilityErrorText } from '../shared/agentCapabilities/capabilityErrorProjection'
import { isSecretFieldName, redactKernel } from '../shared/redaction/redactKernel'
import { paramSeconds } from '../shared/videoCapabilities/paramValue'
import { stripInternalEnrichFields } from './mcpResultEnrich'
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
      const kind = /video/i.test(type) || mediaKindFromUrl(url) === 'video' ? 'video' : 'image'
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
    return key && title ? [{ key, title, oneLiner: str(candidate.oneLiner) }] : []
  })
}

export function publicRunData(value: unknown, diagnostic = false): unknown {
  return projectData(value, diagnostic ? 'diagnostic' : 'run')
}

export function projectArtifactData(value: unknown): unknown {
  return projectData(value, 'artifact')
}

/** Nomi-minted previews may carry a scoped preview handle. Supplier-signed URLs cannot. */
export function safeArtifactPreviewUrl(value: unknown): string | undefined {
  const raw = str(value)
  if (safeMediaUrl(raw)) return raw
  try {
    const url = new URL(raw)
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1'
      && url.pathname === '/production-preview' && !url.username && !url.password && !url.hash
      && [...url.searchParams.keys()].join() === 'preview') return raw
  } catch { /* Invalid preview. */ }
}

/** Only actual author-owned slots in these typed envelopes bypass diagnostic projection.
 * A similarly named object inside a receipt or error never gains author permissions. */
type DataContext = 'operation' | 'candidate' | 'shot' | 'run' | 'gate' | 'stage' | 'gateContract'
  | 'claim' | 'evidence' | 'batch' | 'landing' | 'shotCollection' | 'artifact' | 'preview' | 'diagnostic' | 'receipt'

function authorField(context: DataContext, key: string): boolean {
  if (context === 'operation' && ['plan', 'draft', 'candidates'].includes(key)) return true
  if (context === 'artifact') return ['content', 'plan', 'brief', 'instruction', 'title', 'description'].includes(key)
  if (context === 'candidate' || context === 'shot' || context === 'operation') {
    return ['prompt', 'title', 'description', 'parameters', 'storyboard', 'sceneOneLiner', 'shotSummary'].includes(key)
      || ((context === 'operation' || context === 'shot') && key === 'candidate')
      || (context === 'candidate' && key === 'references')
      || (context === 'shot' && key === 'label')
  }
  if (context === 'gate') return key === 'title' || key === 'summary'
  if (context === 'stage') return key === 'title'
  if (context === 'claim') return key === 'text'
  if (context === 'evidence') return key === 'label'
  return false
}

function childContext(context: DataContext, key: string): DataContext {
  if (context === 'diagnostic' || ['message', 'notice', 'error', 'detail', 'failure', 'diagnostics', 'nextAction',
    'retryReason', 'providerStatus', 'vendorStatus', 'recoveryNotice', 'qaSummary', 'warnings'].includes(key)) return 'diagnostic'
  if (context === 'operation') {
    if (['operation', 'started', 'approved', 'challenge'].includes(key)) return 'operation'
    if (key === 'contract') return 'candidate'
    if (key === 'shots') return 'shot'
  }
  if (context === 'shot' && key === 'contract') return 'candidate'
  if (context === 'shotCollection' && ['shots', 'anchorChips'].includes(key)) return 'shot'
  if (context === 'run') {
    if (key === 'gates') return 'gate'
    if (key === 'stages') return 'stage'
    if (key === 'batchProgress') return 'batch'
    if (key === 'landing' || key === 'stopped') return 'landing'
  }
  if (context === 'operation' && key === 'batchProgress') return 'batch'
  if (context === 'batch' && ['completedShots', 'inFlightShots', 'attentionShots'].includes(key)) return 'shot'
  if (context === 'landing' && ['sent', 'notPlaced', 'removed', 'notSent'].includes(key)) return 'shot'
  if (context === 'gate' && key === 'contract') return 'gateContract'
  if (context === 'gateContract' && key === 'claims') return 'claim'
  if (context === 'gateContract' && key === 'evidence') return 'evidence'
  if (key === 'preview' || key === 'poster') return 'preview'
  return 'receipt'
}

function projectData(value: unknown, context: DataContext = 'operation'): unknown {
  const diagnostic = context === 'diagnostic'
  if (Array.isArray(value)) return value.map(item => projectData(item, context))
  if (typeof value === 'string') return sanitizeCapabilityErrorText(value, diagnostic ? 500 : 4000)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(rec(stripInternalEnrichFields(value)))
    .filter(([key]) => !isSecretFieldName(key) && !/(?:private|provider|vendor).?url/i.test(key)
      && (key === 'projectRelativePath' || !/(?:^path$|^file$|Path$|File$|_path$|_file$)/.test(key))
      && !['handoff', 'raw', 'stack', 'cause', 'schema', 'providerRequest', 'envelope'].includes(key)
      && (!diagnostic || ['code', 'message', 'nextAction', 'reason', 'field', 'status'].includes(key)))
    .flatMap(([key, item]) => {
      // Both branches are selected by the envelope's author-owned field, before inspecting its content.
      if (authorField(context, key)) return [[key, item]]
      if ((context === 'gate' && key === 'directionCandidates') || (context === 'artifact' && key === 'candidates')) return [[key, publicDirectionCandidates(item)]]
      if (context === 'gate' && key === 'decidedChoiceKey') return [[key, directionKey(item)]]
      if (!diagnostic && typeof item === 'string') {
        if (key === 'openInNomi') return [[key, safeNomiDeepLink(item) || undefined]]
        if (key === 'nomiUri') return /^nomi:\/\/project\/[A-Za-z0-9._-]+\/run\/[A-Za-z0-9._-]+\/artifact\/[A-Za-z0-9._-]+$/.test(item) ? [[key, item]] : []
        if (/(?:url|poster)$/i.test(key)) {
          const url = context === 'preview' ? safeArtifactPreviewUrl(item) : safeMediaUrl(item)
          return url ? [[key, url]] : []
        }
        // Protocol identities are opaque values. Do not convert a hash or ID into a redaction marker.
        if (/^(?:id|hash|digest|uuid)$|(?:Id|Hash|Digest|Uuid)$/.test(key)) return /^[A-Za-z0-9._:-]{1,256}$/.test(item) ? [[key, item]] : []
      }
      if (!diagnostic && /Ids$/.test(key) && Array.isArray(item)) {
        return [[key, item.filter(id => typeof id === 'string' && /^[A-Za-z0-9._:-]{1,256}$/.test(id))]]
      }
      // Collection context is valid only for a single declared array of rows.
      const next = childContext(context, key)
      if (Array.isArray(item)) return [[key, item.map(row => projectData(row, Array.isArray(row) && next !== 'diagnostic' ? 'receipt' : next))]]
      if (context === 'operation' && key === 'shots' && item && typeof item === 'object') return [[key, projectData(item, 'shotCollection')]]
      if (['gate', 'stage', 'shot', 'claim', 'evidence'].includes(next)) return [[key, projectData(item, 'receipt')]]
      return [[key, projectData(item, next)]]
    }))
}

export function safeNomiDeepLink(value: string): string {
  if (
    /^nomi:\/\/project\/[A-Za-z0-9._-]{1,160}(?:\/run\/[A-Za-z0-9._-]{1,160}(?:\?artifact=[A-Za-z0-9._-]{1,160})?|\/node\/[A-Za-z0-9._-]{1,160})?$/.test(
      value,
    )
  )
    return value;
  return "";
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
  const ratio = str(aspectRatioParameter(params, 'recommendation') ?? source.aspectRatio)
  // A document receipt's duration covers the storyboard. Candidate parameters describe one clip.
  const duration = scalar(source.durationSeconds ?? paramSeconds(params) ?? source.duration)
  const total = rec(rec(source.pricing).total)
  const budget = rec(source.budget)
  const actual = budget.actual ?? source.cost
  const maximum = 'maximumCost' in source ? source.maximumCost : challenge.maximumCost
  const amount = actual ?? maximum ?? total.knownSubtotal
  const unknown = Number(total.unknownShotCount ?? challenge.unknownShotCount ?? source.unknownShotCount) > 0
  const label = actual != null ? desktopT('operation.spent', {}, locale) : maximum != null ? desktopT('operation.maximum', {}, locale) : desktopT('operation.estimate', {}, locale)
  const cost = typeof amount === 'number' && !(unknown && !amount)
    ? [label, desktopT('spend.points', { points: amount }, locale), unknown ? desktopT('operation.unpriced', {}, locale) : ''].join(' ').trim()
    : unknown || maximum === null || budget.actual === null ? desktopT('operation.unknownCost', {}, locale) : ''
  const status = operationState(source) || operationState(operation)
  const media = operationMedia(source)
  const link = str(source.openInNomi ?? value.openInNomi)
  const openInNomi = safeNomiDeepLink(link) || safeNomiDeepLink(`nomi://project/${projectId}/run/${operationId}`)
  const failed = ['failed', 'needs_attention'].includes(status)
  const message = sanitizeCapabilityErrorText(str(source.notice) || str(rec(source.recovery).message) || str(rec(source.error).message) || str(source.error) || str(rec(operation.stop).note))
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
  const batch = rec(data.scriptBatch)
  const continuation = draft && batch.hasMore && typeof batch.nextStartSegment === 'number'
    ? desktopT('operation.continueScript', {
      start: scalar(batch.startSegment), end: scalar(batch.endSegment), total: scalar(batch.totalSegments), next: batch.nextStartSegment,
    }, locale) : ''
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
    view.message, outputUrl, view.openInNomi, ...(batchLines ? batchLines.nextLines : []), continuation || desktopT('operation.next', {}, locale) + next,
  ].filter(Boolean).join('\n')
  return { text, outcome: { ...data, ...view, kind: 'generation', outputUrl, nextActions: [next] } }
}
