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
/** unseenOnly：没有一处是「看过以后又变了」，只是这条对话还没看过。给它看现状即可，不算失败。 */
export type WriteFeedback = { now: string; fields: readonly Evidence[]; unseenOnly?: boolean; changedSinceSeen?: true }
// 「还没看过，现在是这样」是一份普通结果：什么都没写。模型读到的正文只在这里拼，现状原样带上（记忆按原文认它送到了）。
export const showFirst = (now: string) => ({ seenFirst: now })
export function seenFirstText(result: unknown): string | undefined {
  const now = (result as { seenFirst?: unknown } | null)?.seenFirst
  return typeof now === 'string'
    ? 'You have not seen this yet, so nothing was changed. Here is how it is now; make your change again from this:\n' + now
    : undefined
}
export type EditReader = { origin: Origin; capture(targets: readonly Target[]): Basis; show(feedback: WriteFeedback): void }
export class UnseenEdit extends Error {
  constructor(readonly feedback: WriteFeedback) { super('The current content differs from what you saw. Nothing was changed.') }
}
export type OwnWrites = { origin: Origin; writes: readonly Evidence[] }
type Permit = { origin: Origin; writes: Evidence[]; changedElsewhere: Reference[]; overwritten: Reference[] }
type Conflict = Reference & { why: 'unseen' | 'incomplete' | 'changed' | 'exists' }
// A dropped source can still reveal a change, but a matching value needs only a fresh view.
const outOfContext = Symbol()
// Local to the ledger. An append call contains only the suffix, not the body it extends.
const appendedTo = new WeakMap<Evidence, Cell['stamp']>()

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
      conflicts.push({ ...ref(edit), why: !seen ? 'unseen' : !matches ? 'changed' : outOfContext in seen ? 'unseen' : 'incomplete' })
    }
    if ('next' in edit) {
      const full = edit.result === 'exact' && (edit.effect !== 'append' || seen?.coverage === 'full')
      const field: Evidence = { ...ref(edit), stamp: edit.next, coverage: full ? 'full' : 'partial' }
      if (full && edit.effect === 'append') appendedTo.set(field, edit.stamp)
      permit.writes.push(field)
    }
  }
  return conflicts.length
    ? { action: 'refresh' as const, conflicts, unseenOnly: conflicts.every(cell => cell.why === 'unseen'),
        // A clipped preview can differ from the full body even without an edit.
        ...(conflicts.some(cell => cell.why === 'changed' && prior.get(key(cell))?.coverage === 'full')
          ? { changedSinceSeen: true as const } : {}) }
    : { action: 'apply' as const, permit }
}

export function createSeenWriteMemory(scope: Scope, maxEntries = 2048) {
  const origin: Origin = { kind: 'desktop', scope }
  type Entry = { field: Evidence; input?: symbol; sources?: Map<symbol, Evidence['coverage'] | 'append'> }
  const known = new BoundedCache<string, Entry>({ maxEntries, order: 'write' })
  function refresh(entry: Entry) {
    const levels = new Set(entry.sources?.values())
    const coverage = levels.has('full') ? 'full' : levels.has('partial') || levels.has('append') ? 'partial' : 'notice-only'
    if (entry.field.coverage === coverage) return
    const field: Evidence = { ...ref(entry.field), stamp: entry.field.stamp, coverage }
    entry.field = levels.size ? field : Object.assign(field, { [outOfContext]: true })
  }
  function remember(field: Evidence, input?: symbol, source?: symbol) {
    const id = key(field)
    const prior = known.get(id)
    const same = prior?.field.stamp === field.stamp ? prior : undefined
    if (same?.field.coverage === 'full' && !same.input && !same.sources) return
    if (!source && !input) {
      if (!same?.input || field.coverage === 'full') known.set(id, { field })
      return
    }
    const base = source ? appendedTo.get(field) : undefined
    const entry: Entry = prior && base === prior.field.stamp ? prior : same ?? { field }
    const sources = entry.sources ??= new Map<symbol, Evidence['coverage'] | 'append'>()
    if (input) {
      if (entry.input) sources.delete(entry.input)
      entry.input = input
      sources.set(input, field.coverage)
    }
    if (source) sources.set(source, base !== undefined ? 'append' : field.coverage)
    if (base !== undefined) entry.field = { ...ref(field), stamp: field.stamp, coverage: field.coverage }
    refresh(entry)
    known.set(id, entry)
  }
  return {
    origin,
    delivered(fields: readonly Evidence[], source?: symbol) { for (const field of fields) remember(field, undefined, source) },
    retain(visible: ReadonlySet<symbol>) {
      for (const entry of known.values()) {
        if (!entry.sources?.size) continue
        const before = entry.sources.size
        for (const [source, kind] of entry.sources) {
          if (source === entry.input || visible.has(source)) continue
          // A missing suffix invalidates every earlier base. A later full read stands alone.
          if (kind === 'append') {
            for (const earlier of entry.sources.keys()) {
              if (earlier === source) break
              if (earlier === entry.input) delete entry.input
              entry.sources.delete(earlier)
            }
          }
          entry.sources.delete(source)
        }
        if (entry.sources.size !== before) refresh(entry)
      }
    },
    forInput(fields: readonly Evidence[]) {
      const input = Symbol()
      for (const field of fields) remember(field, input)
      return () => {
        for (const field of fields) {
          const id = key(field)
          const entry = known.peek(id)
          if (entry?.input !== input || !entry.sources?.delete(input)) continue
          delete entry.input
          if (entry.sources.size) refresh(entry)
          else known.delete(id)
        }
      }
    },
    capture(targets: readonly Target[]): Basis {
      const rows = new Set(targets.map(stampTarget))
      // A replacement also removes subjects absent from its input.
      return { origin, fields: Array.from(known.values(), entry => entry.field).filter(({ target }) => rows.has(stampTarget(target))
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

/** 落画布这一笔自己写上去的格子和落地值；`created` = 节点是这一笔新建的。写之前就在画布上的手改不在里面。 */
export type LandedWrite = { shotId: string; created: boolean; fields: string[]; live: Record<string, unknown> }
export type DraftRow = { target: Target; before: object; after: object; live?: Record<string, unknown> }
// 提示的原句与写入凭据分开。只有后者可以交给会话记忆。
export type PromptOmission = { shotId: string; field: string; parts: string[] }
export type DraftCheck = { status: 'changed'; feedback: WriteFeedback }
  | { status: 'ready'; written: readonly Evidence[]; notice?: string; omissions?: PromptOmission[] }

// 只比较原句是否还在，空白只用于比较。链接不是要转述的原句。
function missingSentences(before: unknown, after: unknown): string[] {
  if (typeof before !== 'string' || before === after) return []
  const compact = (text: string) => text.replace(/\s+/gu, '')
  const next = compact(typeof after === 'string' ? after : '')
  const lines = before.replace(/\b(?:https?|file|nomi-local):\/\/[^\s，。！？；、【】]+/giu, '\n').split(/[，。！？；、\n,.!?;【】]|(?<=[:：])/u)
  return [...new Set(lines.map(line => line.trim()).filter(line => compact(line).length > 1 && !next.includes(compact(line))))]
}

// Compare the actual result after aliases, implicit clears and named setting merges.
// A landed node can have a newer prompt than its originating operation.
export function checkDraftRows(rows: DraftRow[], seen: Basis | undefined): DraftCheck {
  const prompts = new Map<string, [unknown, unknown]>()
  const current = new Map<string, unknown>()
  const edits = rows.flatMap(({ target, before, after, live }) => {
    const prior = fieldsOf(before)
    const next = fieldsOf(after)
    return changedFields(target, prior, next).map(edit => {
      if (seen?.origin.kind === 'desktop' && edit.effect === 'replace' && (edit.field === 'prompt' || edit.field === 'keyframe.prompt')) {
        prompts.set(key(edit), [live?.[edit.field] ?? prior[edit.field], next[edit.field]])
      }
      const { value, differs } = cellValue(edit.field, prior, live)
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
    return { status: 'changed', feedback: { now: lines.join('\n'), fields, unseenOnly: result.unseenOnly,
      ...(result.changedSinceSeen ? { changedSinceSeen: true as const } : {}) } }
  }
  const { changedElsewhere, overwritten, writes } = result.permit
  const omissions = writes.flatMap(cell => {
    const pair = prompts.get(key(cell))
    const missing = pair && missingSentences(...pair)
    return missing?.length ? [{ shotId: cell.target.at(-1)!, field: cell.field, parts: missing }] : []
  })
  const notice = changedElsewhere.length ? 'Kept user changes to ' + changedElsewhere.map(label).join(', ')
    : overwritten.length ? 'Replaced ' + overwritten.map(label).join(', ') : undefined
  return { status: 'ready', written: writes, ...(notice ? { notice } : {}), ...(omissions.length ? { omissions } : {}) }
}

// 一格此刻的值：画布上另有一份就两份一起算。核对和「落地后记成见过」只从这里取。
function cellValue(field: string, draft: Record<string, unknown>, live?: Record<string, unknown>) {
  const own = draft[field]
  if (!live || !Object.prototype.hasOwnProperty.call(live, field)) return { value: own, differs: false }
  let canvas = live[field]
  // Do not turn a renderer-supplied default into a manual change on an unqualified model.
  if (field === 'model' && live.automaticMode && canvas && typeof canvas === 'object'
    && !(own as { modeId?: string } | undefined)?.modeId) canvas = { ...canvas, modeId: undefined }
  const differs = stamp(own) !== stamp(canvas)
  return { value: differs ? { draft: own, canvas } : own, differs }
}

export function landedCells(target: Target, draft: object, { created, fields, live }: LandedWrite): Evidence[] {
  const own = fieldsOf(draft)
  const names = new Set(created ? [...Object.keys(own), ...fields] : fields)
  return Array.from(names, field => ({ target, field, stamp: stamp(cellValue(field, own, live).value), coverage: 'full' as const }))
}

/** 一行摊成一格一格（`params.aspect_ratio`）。核「看过」比的就是这些格，记的那一头也从这里取。 */
export function fieldsOf(row: object, prefix = ''): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(row)) {
    if (field === 'keyframe' || field === 'params' || field === 'parameters') {
      if (value) Object.assign(result, fieldsOf(value, prefix + field + '.'))
    } else result[prefix + field] = value
  }
  return result
}
