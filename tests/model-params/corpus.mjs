import { applyBuiltinSeeds } from '../../electron/catalog/seedBuiltins.ts'
import { EVERY_VARIANT, resolveModelArchetype, resolveArchetypeVariant, rescopeArchetypeVariant } from '../../electron/shared/modelArchetypes/index.ts'
import { isParamValueAllowed, numericRangeOf } from '../../electron/shared/videoCapabilities/paramConstraints.ts'

export const intentions = [3, 5, 8, 12, 20]
const state = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-11-09T00:00:00Z').state
export const missing = []
export const models = state.models.filter(model => ['image', 'video'].includes(model.kind)).flatMap(model => {
  const archetype = resolveModelArchetype({ modelKey: model.modelKey, vendorKey: model.vendorKey, meta: model.meta }, { variant: EVERY_VARIANT })
  if (!archetype) { missing.push({ model: `${model.vendorKey}/${model.modelKey}`, reason: '未验证：缺量具（无档案）' }); return [] }
  const option = { value: model.modelKey, modelKey: model.modelKey, vendor: model.vendorKey, kind: model.kind, label: model.labelZh, meta: model.meta }
  return [{ model, archetype, option }]
})
const defaultVariantCache = new WeakMap()
function defaultVariantId(row) {
  if (defaultVariantCache.has(row)) return defaultVariantCache.get(row)
  const id = resolveArchetypeVariant(row.archetype, { modelId: row.model.modelKey })?.id
  defaultVariantCache.set(row, id)
  return id
}
// Surface construction and the canvas metadata reader share each specialization.
const rescopedCache = new WeakMap()
export function cachedRescope(archetype, variantId) {
  let byVariant = rescopedCache.get(archetype)
  if (!byVariant) rescopedCache.set(archetype, (byVariant = new Map()))
  const key = variantId ?? '\u0001'
  let cached = byVariant.get(key)
  if (!cached) {
    cached = rescopeArchetypeVariant(archetype, { variantId, modelId: undefined })
    byVariant.set(key, cached)
  }
  return cached
}
const surfaceCache = new WeakMap()
export function surface(row, modeId = row.archetype.defaultModeId, variantId = defaultVariantId(row)) {
  let byKey = surfaceCache.get(row)
  if (!byKey) surfaceCache.set(row, (byKey = new Map()))
  const key = `${modeId}\0${variantId ?? '\u0001'}`
  const cached = byKey.get(key)
  if (cached) return cached
  const specialized = cachedRescope(row.archetype, variantId)
  const mode = specialized.modes.find(mode => mode.id === modeId) ?? specialized.modes[0]
  const value = { row, mode, variantId }
  byKey.set(key, value)
  return value
}
const defaultsCache = new WeakMap()
export const defaults = mode => {
  let cached = defaultsCache.get(mode)
  if (!cached) {
    cached = Object.fromEntries(mode.params.filter(control => control.defaultValue !== undefined).map(control => [control.key, control.defaultValue]))
    defaultsCache.set(mode, cached)
  }
  return cached
}
const paramKeysCache = new WeakMap()
export function paramKeysOf(mode) {
  let keys = paramKeysCache.get(mode)
  if (!keys) {
    keys = new Set(mode.params.map(control => control.key))
    paramKeysCache.set(mode, keys)
  }
  return keys
}

// One field changes at a time; every declared option/boundary is visited, without an unrelated Cartesian product of fields.
const seedCache = new Map()
export function seeds(target) {
  const cacheKey = identity(target)
  if (seedCache.has(cacheKey)) return seedCache.get(cacheKey)
  const base = defaults(target.mode)
  const inputs = [base, ...intentions.map(duration => ({ ...base, duration }))]
  for (const control of target.mode.params) {
    const values = [...control.options.map(option => option.value), control.min, control.max].filter(value => value !== undefined)
    if (control.type === 'boolean') values.push(false, true)
    if (typeof control.min === 'number') values.push(control.min - 1)
    if (typeof control.max === 'number') values.push(control.max + 1)
    for (const value of values) inputs.push({ ...base, [control.key]: value })
    if (control.type === 'number' && !numericRangeOf(control)) missing.push({ model: target.row.model.modelKey, mode: target.mode.id, key: control.key, reason: '未验证：缺量具（未声明范围）' })
  }
  const result = [...new Map(inputs.map(input => [JSON.stringify(input), input])).values()]
  seedCache.set(cacheKey, result)
  return result
}
export const identity = target => `${target.row.model.vendorKey}/${target.row.model.modelKey}/${target.mode.id}/${target.variantId ?? '-'}`

// seeds() appends to missing on first access. Keep the original three passes in catalog order.
function prepare(target) {
  defaults(target.mode)
  paramKeysOf(target.mode)
  seeds(target)
  return target
}
const modelDefaults = models.map(row => prepare(surface(row)))
const defaultModes = models.map(row => row.archetype.modes.map(mode => prepare(surface(row, mode.id))))
const variantModes = models.map(row => {
  const variants = row.archetype.variants?.map(variant => variant.id) ?? [undefined]
  return variants.map(id => row.archetype.modes.map(mode => prepare(surface(row, mode.id, id))))
})
const sameKind = new Map(), otherKind = new Map()
for (const kind of new Set(models.map(row => row.model.kind))) {
  sameKind.set(kind, modelDefaults.filter(target => target.row.model.kind === kind))
  otherKind.set(kind, modelDefaults.filter(target => target.row.model.kind !== kind))
}

// Both cases() and the batch planner traverse this one source → target → seed order.
function* segments(axis, only) {
  const firstFrame = axis === 'first-frame'
  function* pair(source, target) {
    // Entrance filters select whole surfaces (currently video only).
    if (only && !only({ source, target })) return
    yield { source, target, seedStart: 0, seedEnd: seeds(source).length, firstFrame }
  }
  if (axis === 'models' || axis === 'same-kind-models' || axis === 'kinds') {
    for (const source of modelDefaults) {
      const kind = source.row.model.kind
      const targets = axis === 'kinds' ? otherKind.get(kind) : axis === 'same-kind-models' ? sameKind.get(kind) : modelDefaults
      for (const target of targets) yield* pair(source, target)
    }
    return
  }
  for (const [index, variants] of variantModes.entries()) {
    if (axis === 'variants' && variants.length < 2) continue
    const groups = axis === 'variants' || axis === 'values' || firstFrame ? variants : [defaultModes[index]]
    for (const modes of groups) {
      for (const [modeIndex, source] of modes.entries()) {
        const targets = axis === 'modes' ? modes : axis === 'variants' ? variants.map(group => group[modeIndex]) : [source]
        for (const target of targets) yield* pair(source, target)
      }
    }
  }
}

export function* samplesOf(segments) {
  for (const { source, target, seedStart, seedEnd, firstFrame } of segments) {
    const inputs = seeds(source)
    for (let i = seedStart; i < seedEnd; i++) {
      const params = inputs[i]
      if (firstFrame) {
        for (const enabled of [false, true]) yield { source, target, params, enabled }
      } else yield { source, target, params }
    }
  }
}
export function* cases(axis) {
  yield* samplesOf(segments(axis))
}

export function planWrites({ axis, only, batchSize }) {
  const batches = []
  let expected = 0, batch
  const width = axis === 'first-frame' ? 2 : 1
  if (!Number.isInteger(batchSize) || batchSize < width) throw new Error(`Invalid batch size for ${axis}`)
  for (const segment of segments(axis, only)) {
    expected += (segment.seedEnd - segment.seedStart) * width
    let seedStart = segment.seedStart
    while (seedStart < segment.seedEnd) {
      if (!batch || batch.sampleCount + width > batchSize) {
        batch = { segments: [], sampleCount: 0 }
        batches.push(batch)
      }
      const capacity = Math.floor((batchSize - batch.sampleCount) / width)
      const seedEnd = Math.min(segment.seedEnd, seedStart + capacity)
      batch.segments.push({ ...segment, seedStart, seedEnd })
      batch.sampleCount += (seedEnd - seedStart) * width
      seedStart = seedEnd
    }
  }
  return { batches, expected }
}
export function illegal(target, params) {
  const problems = []
  for (const control of target.mode.params) {
    const value = params[control.key]
    if (value !== undefined && !isParamValueAllowed(control, value)) problems.push({ key: control.key, value })
  }
  return problems
}

export function planOpens() {
  const surfaces = { canvas: [], storyboard: [], operation: [] }
  for (const test of cases('values')) {
    const invalid = illegal(test.target, test.params)
    if (!invalid.length) continue
    surfaces.canvas.push({ test, invalid })
    // Storyboard storage has no variant field. Its readers use the default variant.
    if (test.target.variantId !== surface(test.target.row).variantId) continue
    surfaces.storyboard.push({ test, invalid })
    surfaces.operation.push({ test, invalid })
  }
  return new Map(Object.entries(surfaces).map(([readSurface, items]) => {
    const batches = []
    for (let i = 0; i < items.length; i += 32) {
      batches.push({ readSurface, items: items.slice(i, i + 32) })
    }
    return [readSurface, { items, batches }]
  }))
}
