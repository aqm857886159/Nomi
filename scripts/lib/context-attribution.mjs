import fs from 'node:fs'

const schema = JSON.parse(fs.readFileSync(new URL('./context-attribution.json', import.meta.url), 'utf8'))

export const CONTEXT_ATTRIBUTION_SINCE = schema.since
export const CONTEXT_ATTRIBUTION_KINDS = Object.freeze(schema.kinds)
export const CONTEXT_ATTRIBUTION_LABELS = Object.freeze(schema.labels)
export const CONTEXT_LAYERS = Object.freeze(schema.layers)

const staleFields = ['layer', 'source', 'authoritative']
const fields = new Set(['kind', ...staleFields, 'evidence'])
const choices = `closed enum: ${CONTEXT_ATTRIBUTION_KINDS.join(' | ')}; use "not-context-related" for ${CONTEXT_ATTRIBUTION_LABELS['not-context-related']}`

function hasText(value, minimum = 1) {
  return typeof value === 'string' && value.trim().length >= minimum && !/TODO|TBD|FIXME/i.test(value)
}

// classifyFindings 只把以「: context 」标识的归因错误升级为阻断。
export function validateContextAttribution(value, { label, required = false } = {}) {
  const prefix = `${label}: context `
  if (value === undefined) {
    return required ? [`${prefix}is required from ${CONTEXT_ATTRIBUTION_SINCE} onward (${choices})`] : []
  }
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  ) {
    return [`${prefix}must be a plain object`]
  }

  const errors = []
  for (const key of Reflect.ownKeys(value)) {
    if (!fields.has(key)) errors.push(`${prefix}unknown field ${String(key)}`)
  }
  if (!CONTEXT_ATTRIBUTION_KINDS.includes(value.kind)) {
    errors.push(`${prefix}kind must be one of the allowed values (${choices})`)
    return errors
  }

  if (value.kind === 'stale-context') {
    if (!CONTEXT_LAYERS.includes(value.layer))
      errors.push(`${prefix}layer must be one of ${CONTEXT_LAYERS.join(' | ')}`)
    for (const key of ['source', 'authoritative']) {
      if (!hasText(value[key])) errors.push(`${prefix}${key} must be non-empty text without TODO/TBD/FIXME`)
    }
  } else {
    for (const key of staleFields) {
      if (Object.hasOwn(value, key)) errors.push(`${prefix}${key} must be omitted for ${value.kind}`)
    }
  }

  const optional = value.kind === 'not-context-related'
  const minimum = optional ? 1 : 8
  if ((!optional || Object.hasOwn(value, 'evidence')) && !hasText(value.evidence, minimum)) {
    errors.push(`${prefix}evidence must be text of trimmed length >= ${minimum} without TODO/TBD/FIXME`)
  }
  return errors
}

export function normalizeContextAttribution(value) {
  if (value === undefined) return { status: 'unclassified', kind: null, layer: null }
  if (validateContextAttribution(value, { label: 'context', required: true }).length === 0) {
    return { status: 'valid', kind: value.kind, layer: value.kind === 'stale-context' ? value.layer : null }
  }
  return { status: 'invalid', kind: typeof value?.kind === 'string' ? value.kind : null, layer: null }
}
