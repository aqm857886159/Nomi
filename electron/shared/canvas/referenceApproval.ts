import type { ApprovableRequest, ApprovedRequest, ApprovedRequestFill } from './approvedRequest'
import { matchApprovedRequest } from './approvedRequest'
import { asUrl, type ReferenceAssetId } from './canvasReferenceUrl'
import { GENERIC_REFERENCE_KEYS } from '../modelArchetypes/referenceKeys'

type ReferencePosition = Readonly<{ role: string; position: string; asset: ReferenceAssetId | null }>
declare const selected: unique symbol

/** The catalog selector supplies this ordered snapshot to both quote and submission. */
export type SelectedCanvasReferences = readonly ReferencePosition[] & { readonly [selected]: true }

export function selectCanvasReferencePositions(
  input: Readonly<Record<string, unknown>>,
  identityOf: (key: string) => ReferenceAssetId | null | undefined,
): SelectedCanvasReferences {
  const positions: ReferencePosition[] = []
  function visit(role: string, path: readonly (number | string)[], value: unknown) {
    if (typeof value === 'string') {
      const asset = identityOf(value)
      if (asset !== undefined) positions.push(Object.freeze({ role, position: JSON.stringify(path), asset }))
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(role, [...path, index], item))
    } else if (value && typeof value === 'object') {
      const fields = Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      for (const [key, item] of fields) visit(role, [...path, key], item)
    }
  }
  for (const role of Object.keys(input).sort()) visit(role, [], input[role])
  return Object.freeze(positions) as SelectedCanvasReferences
}

type RequestWithReferences = ApprovableRequest & { referenceSelection?: SelectedCanvasReferences }

function hasSamePositions(
  expected: SelectedCanvasReferences, actual: SelectedCanvasReferences,
): boolean {
  return expected.length === actual.length && expected.every((item, index) => {
    const next = actual[index]
    return item.role === next.role && item.position === next.position
      && (item.asset === next.asset || item.asset === null)
  })
}

function legacyCounts(request: RequestWithReferences): ReadonlyMap<string, number> {
  const result = new Map<string, number>()
  const count = (value: unknown): number => {
    if (typeof value === 'string') return asUrl(value) || value.startsWith('/') ? 1 : 0
    if (!value || typeof value !== 'object') return 0
    return Object.values(value).reduce<number>((sum, item) => sum + count(item), 0)
  }
  const extras = request.extras ?? {}
  for (const key of GENERIC_REFERENCE_KEYS) {
    const size = count(extras[key])
    if (size) result.set(key, size)
  }
  const slots = extras.archetypeInput
  if (slots && typeof slots === 'object') {
    for (const [key, value] of Object.entries(slots)) {
      const size = count(value)
      if (size) result.set('archetypeInput.' + key, size)
    }
  }
  return result
}

export function matchCanvasReferenceApproval(
  approved: ApprovedRequest<RequestWithReferences>, current: RequestWithReferences,
): { fill: ApprovedRequestFill | null; referencesChanged: boolean } {
  const currentCounts = legacyCounts(current)
  const eligible = approved.requests.map(expected => expected.referenceSelection && current.referenceSelection
    ? hasSamePositions(expected.referenceSelection, current.referenceSelection)
    : [...legacyCounts(expected)].every(([role, count]) => count <= (currentCounts.get(role) ?? 0)))
  if (!eligible.some(Boolean)) return { fill: null, referencesChanged: true }
  // Let the existing matcher choose variants and fill fields from its original snapshot.
  const fill = matchApprovedRequest(approved, current, index => eligible[index])
  return { fill, referencesChanged: false }
}
