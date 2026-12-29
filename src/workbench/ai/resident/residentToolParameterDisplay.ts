import type { TranslationKey } from '../../../i18n/translationKey'
import { TIMELINE_TOOLS } from '../../../../electron/shared/timeline/timelineTools'

type Translate = (key: string, options?: Record<string, unknown>) => string

// 整键，不拼命名空间（拼接会让死键门岗对整棵 agentResident 失明）。
const READABLE_PARAMETER_LABELS = {
  size: 'agentResident.toolParameterSize',
  aspectRatio: 'agentResident.toolParameterAspectRatio',
  aspect_ratio: 'agentResident.toolParameterAspectRatio',
  duration: 'agentResident.toolParameterDuration',
  durationSec: 'agentResident.toolParameterDuration',
  fps: 'agentResident.toolParameterFrameRate',
  frameRate: 'agentResident.toolParameterFrameRate',
  quality: 'agentResident.toolParameterQuality',
  count: 'agentResident.toolParameterCount',
  copies: 'agentResident.toolParameterCount',
  resolution: 'agentResident.toolParameterResolution',
  negative_prompt: 'agentResident.toolParameterNegativePrompt',
  negativePrompt: 'agentResident.toolParameterNegativePrompt',
  reason: 'agentResident.toolParameterReason',
  seed: 'agentResident.toolParameterSeed',
  steps: 'agentResident.toolParameterSteps',
  guidance_scale: 'agentResident.toolParameterGuidance',
  guidanceScale: 'agentResident.toolParameterGuidance',
} as const satisfies Record<string, TranslationKey>

type ParameterLabelKey = (typeof READABLE_PARAMETER_LABELS)[keyof typeof READABLE_PARAMETER_LABELS]

const TOOL_CONTEXT_KEYS = new Set([
  ...Object.values(TIMELINE_TOOLS)
    .flatMap(({ source }) => Object.keys(source))
    .filter((key) => !(key in READABLE_PARAMETER_LABELS)),
  'model', 'modelKey', 'modelId', 'providerId', 'moduleId', 'variantId', 'prompt', 'text', 'content',
  'nodes', 'edges', 'nodeIds', 'clientId', 'title', 'kind', 'summary', 'parameters', 'candidate', 'patch',
  'shots', 'references', 'scriptText', 'operationId', 'taskKind', 'mode', 'modeId', 'leaseHandle', 'operation',
  'baseRevision', 'expectedRevision', 'planId', 'clipId', 'clipIds', 'trackId', 'changeId',
  'shotId', 'shotIds', 'nodeId', 'projectId', 'documentId', 'scope', 'section', 'query',
  'kinds', 'limit', 'dirName', 'skillMarkdown', 'fileType', 'sourceClientId', 'targetClientId', 'jobId',
  'runId', 'assetId', 'offsetStartFrame', 'offsetEndFrame', 'gainDb', 'muted', 'fadeInFrames', 'fadeOutFrames',
  'durationFrames', 'startFrame', 'endFrame', 'deltaFrame', 'newPlan', 'replace', 'position', 'cursor',
  'fromIndex', 'toIndex', 'name', 'description',
])

const SECRET_PARAMETER_KEY = /(?:api[_-]?key|secret|password|auth[_-]?token|bearer)/i

function readableParameterValue(t: Translate, value: unknown): string {
  if (typeof value === 'boolean') return value ? t('agentResident.toolParameterOn') : t('agentResident.toolParameterOff')
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  return ''
}

/** Keep internal schema keys out of the first layer; controls expose exact values later. */
export function readableParameters(t: Translate, record: Record<string, unknown>): string {
  const readable: string[] = []
  let hidden = 0
  for (const [key, rawValue] of Object.entries(record)) {
    if (TOOL_CONTEXT_KEYS.has(key) || SECRET_PARAMETER_KEY.test(key)) continue
    const value = readableParameterValue(t, rawValue)
    if (!value) continue
    const labelKey = (READABLE_PARAMETER_LABELS as Record<string, ParameterLabelKey | undefined>)[key]
    if (!labelKey) {
      hidden += 1
      continue
    }
    readable.push(`${t(labelKey)}: ${value}`)
  }
  if (hidden) readable.push(t('agentResident.toolParameterHidden', { count: hidden }))
  return readable.join(' · ')
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/** Generation tools keep effective settings under patch/candidate/parameters or per-shot records. */
function nestedParameterRecords(record: Record<string, unknown>): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = []
  const patch = asRecord(record.patch)
  if (patch) {
    records.push(patch)
    const patchParameters = asRecord(patch.parameters)
    if (patchParameters) records.push(patchParameters)
  }
  const parameters = asRecord(record.parameters)
  if (parameters) records.push(parameters)
  const candidate = asRecord(record.candidate)
  if (candidate) {
    records.push(candidate)
    const candidateParameters = asRecord(candidate.parameters)
    if (candidateParameters) records.push(candidateParameters)
  }
  const shots = Array.isArray(record.shots) ? record.shots : []
  for (const shot of shots) {
    const shotRecord = asRecord(shot)
    if (!shotRecord) continue
    records.push(shotRecord)
    const shotCandidate = asRecord(shotRecord.candidate)
    if (shotCandidate) {
      records.push(shotCandidate)
      const shotCandidateParameters = asRecord(shotCandidate.parameters)
      if (shotCandidateParameters) records.push(shotCandidateParameters)
    }
    const shotParameters = asRecord(shotRecord.parameters)
    if (shotParameters) records.push(shotParameters)
  }
  return records
}

export function readableProposalParameters(t: Translate, record: Record<string, unknown>): string {
  return readableParameters(t, record)
    .replace(/21:9/g, t('agentResident.proposalAspectCinematic'))
    .replace(/16:9/g, t('agentResident.proposalAspectLandscape'))
    .replace(/9:16/g, t('agentResident.proposalAspectPortrait'))
    .replace(/1:1/g, t('agentResident.proposalAspectSquare'))
}

export function readableParameterSummary(t: Translate, record: Record<string, unknown>, proposal = false): string {
  const formatter = proposal ? readableProposalParameters : readableParameters
  return [formatter(t, record), ...nestedParameterRecords(record).map((nested) => formatter(t, nested))]
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index)
    .join(' · ')
}
