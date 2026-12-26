import { BoundedCache } from '../boundedCache'
import { synchronousSha256 } from '../synchronousSha256'
import { stableStringify } from './modelVisibleJsonSchema'

export type Scope = Readonly<{ immutableProjectUuid: string; projectGeneration: number; sessionId: string }>
export type Origin = Readonly<{ kind: 'desktop' | 'external'; scope: Scope }>
export type Target =
  | readonly ['plan', documentId: string, designId: string]
  | readonly ['shot' | 'anchor', documentId: string, designId: string, subjectId: string]
  | readonly ['draft', operationId: string, subjectId: string]
  | readonly ['canvas', nodeId: string]
  | readonly ['timeline', kind: string, id: string]
type Reference = { target: Target; field: string }
type Cell = Reference & { stamp: string | null }
export type Evidence = Cell & { coverage: 'full' | 'partial' | 'notice-only' }
export type Edit = Cell & (
  | { effect: 'depends' | 'keep' }
  | { effect: 'replace' | 'append' | 'create'; next: Cell['stamp']; result: 'exact' | 'derived' }
)
export type Basis = { origin: Origin; fields: readonly Evidence[] }
export type Observation = { fields: readonly Evidence[]; revision?: string }
export type WriteFeedback = { now: string; fields: readonly Evidence[] }
export type EditReader = { origin: Origin; capture(targets: readonly Target[]): Basis; show(feedback: WriteFeedback): void }
export class UnseenEdit extends Error {
  constructor(readonly feedback: WriteFeedback) { super('The current content differs from what you saw. Nothing was changed.') }
}
export type OwnWrites = { origin: Origin; writes: readonly Evidence[] }
type Permit = { origin: Origin; writes: Evidence[]; changedElsewhere: Reference[]; overwritten: Reference[] }
type Conflict = Reference & { why: 'unseen' | 'incomplete' | 'changed' | 'exists' }

export const key = ({ target, field }: Reference) => JSON.stringify([target, field])
const ref = ({ target, field }: Reference): Reference => ({ target, field })
const stampTarget = (target: Target) => JSON.stringify(target)
export const stamp = (value: unknown) => value === undefined ? null : 'sha256-' + synchronousSha256(typeof value === 'string' ? value : '\u0000' + stableStringify(value))

// Null denotes absence. A summary can support a non-destructive append but never
// authorizes replacement. Evidence is returned only for the cells actually written.
export function checkSeenWrite(origin: Origin, basis: Basis, edits: readonly Edit[]) {
  if (!basis || stableStringify(origin) !== stableStringify(basis.origin)) throw new Error('wrong edit origin')
  const prior = new Map(basis.fields.map(field => [key(field), field]))
  const targets = new Set(edits.filter(e => e.effect !== 'keep').map(e => stampTarget(e.target)))
  if (!targets.size) throw new Error('missing edit footprint')
  const touched = new Set<string>()
  const conflicts: Conflict[] = []
  const permit: Permit = { origin, writes: [], changedElsewhere: [], overwritten: [] }
  for (const edit of edits) {
    const id = key(edit)
    if (touched.has(id)) throw new Error('merge repeated edits at the canonical owner')
    touched.add(id)
    const seen = prior.get(id)
    const matches = seen && seen.stamp === edit.stamp
    if (edit.effect === 'keep') {
      if (seen && !matches && targets.has(stampTarget(edit.target))) permit.changedElsewhere.push(ref(edit))
      continue
    }
    if ('next' in edit && edit.next === edit.stamp) continue
    if (edit.effect === 'create') {
      if (edit.stamp !== null || (seen && !matches)) conflicts.push({ ...ref(edit), why: edit.stamp !== null ? 'exists' : 'changed' })
    } else if (origin.kind === 'external') {
      if (edit.effect === 'replace' && edit.stamp !== null) permit.overwritten.push(ref(edit))
    } else if (!matches || !(seen?.coverage === 'full' || (edit.effect === 'append' && seen?.coverage === 'partial'))) {
      conflicts.push({ ...ref(edit), why: !seen ? 'unseen' : !matches ? 'changed' : 'incomplete' })
    }
    if ('next' in edit) {
      const full = edit.result === 'exact' && (edit.effect !== 'append' || seen?.coverage === 'full')
      permit.writes.push({ ...ref(edit), stamp: edit.next, coverage: full ? 'full' : 'partial' })
    }
  }
  return conflicts.length ? { action: 'refresh' as const, conflicts } : { action: 'apply' as const, permit }
}

export function createSeenWriteMemory(scope: Scope, maxEntries = 2048) {
  const origin: Origin = { kind: 'desktop', scope }
  const known = new BoundedCache<string, Evidence>({ maxEntries, order: 'write' })
  function remember(field: Evidence) {
    const prior = known.get(key(field))
    if (prior?.coverage !== 'full' || prior.stamp !== field.stamp) known.set(key(field), field)
  }
  return {
    origin,
    delivered(fields: readonly Evidence[]) { fields.forEach(remember) },
    capture(targets: readonly Target[]): Basis {
      const rows = new Set(targets.map(stampTarget))
      // A replacement also removes subjects absent from its input.
      return { origin, fields: Array.from(known.values()).filter(({ target }) => rows.has(stampTarget(target))
        || ((target[0] === 'shot' || target[0] === 'anchor') && rows.has(stampTarget(['plan', target[1], target[2]])))) }
    },
  }
}

export function changedFields(target: Target, before: Record<string, unknown>, after: Record<string, unknown>): Edit[] {
  return Array.from(new Set([...Object.keys(before), ...Object.keys(after)]), field => {
    const current = stamp(before[field]), next = stamp(after[field])
    if (current === next) return { target, field, stamp: current, effect: 'keep' }
    return { target, field, stamp: current, next, effect: current === null ? 'create' : 'replace', result: 'exact' }
  })
}

export type DraftRow = { target: Target; before: object; after: object; live?: Record<string, unknown> }
export type DraftCheck = { status: 'changed'; feedback: WriteFeedback }
  | { status: 'ready'; written: readonly Evidence[]; notice?: string }

// Compare the actual result after aliases, implicit clears and named setting merges.
// A landed node can have a newer prompt than its originating operation.
export function checkDraftRows(rows: DraftRow[], seen: Basis | undefined): DraftCheck {
  const current = new Map<string, unknown>()
  const edits = rows.flatMap(({ target, before, after, live }) => {
    const prior = fieldsOf(before)
    return changedFields(target, prior, fieldsOf(after)).map(edit => {
      const draft = prior[edit.field]
      // A fresh operation can precede its canvas projection. Neither owner may hide the other.
      const differs = live && Object.prototype.hasOwnProperty.call(live, edit.field) && edit.stamp !== stamp(live[edit.field])
      const value = differs ? { draft, canvas: live[edit.field] } : draft
      current.set(key(edit), value)
      if (!differs) return edit
      const replacement = edit.effect === 'create' ? { ...edit, effect: 'replace' as const } : edit
      return { ...replacement, stamp: stamp(value) }
    })
  })
  if (!edits.some(edit => edit.effect !== 'keep')) return { status: 'ready', written: [] }
  const basis: Basis = seen ?? { origin: { kind: 'external', scope: {
    immutableProjectUuid: '', projectGeneration: 0, sessionId: '',
  } }, fields: [] }
  const result = checkSeenWrite(basis.origin, basis, edits)
  const label = ({ target, field }: Reference) => target.at(-1) + ' ' + field
  if (result.action === 'refresh') {
    const fields: Evidence[] = []
    const lines = result.conflicts.map(cell => {
      const value = current.get(key(cell))
      fields.push({ ...ref(cell), stamp: stamp(value), coverage: 'full' })
      const visible = cell.field === 'referenceBindings' && value
        ? Object.entries(value).map(([slot, bindings]) => ({
          slot: /^(first_frame|last_frame|image_ref|video_ref|audio_ref|source_video)$/.test(slot) ? slot : stamp(slot),
          identities: Array.isArray(bindings) ? bindings.map(stamp) : [stamp(bindings)],
        })) : cell.field === 'referenceUrl' ? stamp(value) : value
      return label(cell) + ': ' + JSON.stringify(visible ?? null)
    })
    return { status: 'changed', feedback: { now: lines.join('\n'), fields } }
  }
  const { changedElsewhere, overwritten, writes } = result.permit
  const notice = changedElsewhere.length ? 'Kept user changes to ' + changedElsewhere.map(label).join(', ')
    : overwritten.length ? 'Replaced ' + overwritten.map(label).join(', ') : undefined
  return { status: 'ready', written: writes, ...(notice ? { notice } : {}) }
}

function fieldsOf(row: object, prefix = ''): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(row)) {
    if (field === 'keyframe' || field === 'params' || field === 'parameters') {
      if (value) Object.assign(result, fieldsOf(value, prefix + field + '.'))
    } else result[prefix + field] = value
  }
  return result
}
