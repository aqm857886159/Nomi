

type GenerationProposalNode = {
  clientId?: string
  kind?: string
  title?: string
  prompt?: string
  model?: string
  modeId?: string
  variantId?: string
  params?: Record<string, string | number | boolean>
  [key: string]: unknown
}

export type GenerationProposalArgs = {
  nodes: GenerationProposalNode[]
  [key: string]: unknown
}

/**
 * Semantic generation calls (`nomi_operation_create` / `nomi_submit_generation_plan`)
 * carry the same editable values as a real generation node, but they do not
 * have a `nodes` envelope. Keep this shape separate from the canvas proposal
 * type so canvas callers cannot accidentally accept an unvalidated semantic
 * payload.
 */
export type SemanticGenerationProposalArgs = {
  [key: string]: unknown
  prompt?: string
  taskKind?: string
  moduleId?: string
  providerId?: string
  modelId?: string
  mode?: string
  modeId?: string
  variantId?: string
  parameters?: Record<string, unknown>
  references?: unknown[]
  shots?: unknown[]
  patch?: Record<string, unknown>
  candidate?: Record<string, unknown>
}

export function asGenerationProposalArgs(value: unknown): GenerationProposalArgs | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (!Array.isArray(record.nodes)) return null
  const nodes = record.nodes.filter((node): node is GenerationProposalNode => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false
    const candidate = node as Record<string, unknown>
    if (candidate.kind !== undefined && candidate.kind !== 'image' && candidate.kind !== 'video' && candidate.kind !== 'text') return false
    if (candidate.params !== undefined && (!candidate.params || typeof candidate.params !== 'object' || Array.isArray(candidate.params))) return false
    return Object.values(candidate.params as Record<string, unknown> | undefined ?? {}).every((item) => ['string', 'number', 'boolean'].includes(typeof item))
  })
  if (!nodes.length || nodes.length !== record.nodes.length) return null
  return { ...record, nodes }
}

const SEMANTIC_EDIT_KEYS = new Set([
  'prompt', 'taskKind', 'moduleId', 'providerId', 'modelId', 'mode', 'modeId',
  'variantId', 'parameters', 'references', 'shots', 'scriptText', 'candidate',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasEditableSemanticValue(value: Record<string, unknown>): boolean {
  return [...SEMANTIC_EDIT_KEYS].some((key) => Object.prototype.hasOwnProperty.call(value, key))
}

function validPrimitiveRecord(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && Object.values(value).every((item) =>
    item === null || typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean'
      || (typeof item === 'object' && item !== null && !Array.isArray(item)),
  )
}

/** Parse a semantic proposal without accepting operation/lease bookkeeping as editable content. */
export function asSemanticGenerationProposalArgs(value: unknown): SemanticGenerationProposalArgs | null {
  if (!isRecord(value)) return null
  const patch = value.patch
  const candidate = value.candidate
  if (patch !== undefined && !validPrimitiveRecord(patch)) return null
  if (candidate !== undefined && !validPrimitiveRecord(candidate)) return null
  if (value.parameters !== undefined && !validPrimitiveRecord(value.parameters)) return null
  if (value.references !== undefined && !Array.isArray(value.references)) return null
  if (value.shots !== undefined && !Array.isArray(value.shots)) return null
  const editable = hasEditableSemanticValue(value)
    || (isRecord(patch) && hasEditableSemanticValue(patch))
    || (isRecord(candidate) && hasEditableSemanticValue(candidate))
  if (!editable) return null
  return {
    ...value,
    ...(isRecord(value.parameters) ? { parameters: { ...value.parameters } } : {}),
    ...(Array.isArray(value.references) ? { references: [...value.references] } : {}),
    ...(Array.isArray(value.shots) ? { shots: [...value.shots] } : {}),
    ...(isRecord(patch) ? { patch: { ...patch } } : {}),
    ...(isRecord(candidate) ? { candidate: { ...candidate } } : {}),
  }
}

