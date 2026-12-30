// 新接入型号由 capabilityTables.contract.test.ts 对比主线目录与能力表。
// 这里直接查渠道解析后的参数和上限，允许供应商共用同一份合法的默认参数。
import fs from 'node:fs'
import path from 'node:path'
import { assert, describe, expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../catalog/seedBuiltins'
import { getArchetypeById, MODEL_ARCHETYPES } from '../shared/modelArchetypes/builtInCatalog'
import { EVERY_VARIANT, rescopeArchetypeVariant, resolveModelArchetype } from '../shared/modelArchetypes/entry'
import { validateModeConstraints, type ReferenceCounts } from '../shared/videoCapabilities/crossFieldConstraints'
import { buildVideoModelCandidates, recommendVideoGeneration, videoArchetypeIdFromMeta } from '../shared/videoCapabilities/index'
import type { ArchetypeMode, ModelArchetype } from '../shared/modelArchetypes/types'

const VENDOR_OFFICIAL_DIR = path.resolve(__dirname, '../../tests/fixtures/vendor-official')

function findReferenceCeilingDowngrades(
  archetype: ModelArchetype,
  fixtureModes: Record<string, { referenceKeys?: Record<string, { max?: unknown }> }>,
  label: string,
): string[] {
  const violations: string[] = []
  for (const [modeId, modeSpec] of Object.entries(fixtureModes)) {
    const mode = archetype.modes.find((item) => item.id === modeId)
    if (!modeSpec?.referenceKeys) continue
    const limits = Object.entries(modeSpec.referenceKeys).filter(([, spec]) => typeof spec.max === 'number')
    if (!limits.length) continue
    // 夹具也列出同端点互斥的字段。首尾帧、参考视频不会在同一模式同时出现。
    // 真正的报文形状与角色由 officialWire.matrix 比较。这里只比同模式同槽或改图唯一的图槽。
    if (!mode?.slots.length) {
      violations.push(label + '/' + modeId + ': 档案缺少官方参考模式或输入槽')
      continue
    }
    const imageSlots = mode.slots.filter((slot) => slot.kind === 'image_ref')
    for (const [inputKey, spec] of limits) {
      const slot = mode.slots.find((item) => item.inputKey === inputKey)
        ?? (modeId === 'i2i' && inputKey === 'image_urls' && imageSlots.length === 1 ? imageSlots[0] : undefined)
      if (slot?.max === undefined || typeof spec.max !== 'number') continue
      // 共用图片额度时，官方总数含必填首尾帧。可选帧不能抵扣参考图槽的容量。
      const imageBudget = mode.attachmentLimits?.maxImages
      const ceiling = slot.kind === 'image_ref' && imageBudget !== undefined
        ? Math.min(imageBudget, slot.max + mode.slots.reduce((n, item) =>
          item.kind === 'first_frame' || item.kind === 'last_frame' ? n + item.min : n, 0))
        : slot.max
      if (ceiling < spec.max) {
        violations.push(`${label}/${modeId}/${inputKey}: 档案参考上限 ${ceiling} 低于官方夹具上限 ${spec.max}`)
      }
    }
  }
  return violations
}

function minimalRequiredCounts(mode: ArchetypeMode): ReferenceCounts {
  const counts: ReferenceCounts = {}
  for (const slot of mode.slots) {
    if (slot.min > 0) counts[slot.kind] = Math.max(counts[slot.kind] ?? 0, slot.min)
  }
  // 单个槽均可选时，整组仍可能要求至少一份参考。按槽的容量补足，不能跳过校验。
  let remaining = (mode.attachmentLimits?.minCount ?? 0) - Object.values(counts).reduce((n, value) => n + value, 0)
  for (const slot of mode.slots) {
    if (remaining <= 0) break
    const current = counts[slot.kind] ?? 0
    const add = Math.min(remaining, (slot.max ?? Infinity) - current)
    if (add <= 0) continue
    counts[slot.kind] = current + add
    remaining -= add
  }
  return counts
}

function defaultParamsOf(mode: ArchetypeMode): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  for (const control of mode.params) {
    if (control.defaultValue !== undefined) params[control.key] = control.defaultValue
  }
  for (const [key, value] of Object.entries(mode.fixedParams ?? {})) params[key] = value
  return params
}

const seededState = applyBuiltinSeeds(
  { version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
  '2026-12-30T00:00:00.000Z',
).state

describe('model capability ceilings and generation constraints', () => {
  it('detects both a missing reference slot and a reduced official limit', () => {
    const seedance25 = getArchetypeById('seedance-2.5-apimart')!
    const lowered: ModelArchetype = {
      ...seedance25,
      modes: seedance25.modes.map((mode) => (
        mode.id === 'omni'
          ? { ...mode, slots: mode.slots.map((slot) => (slot.kind === 'image_ref' ? { ...slot, max: 14 } : slot)) }
          : mode
      )),
    }
    const downgrades = findReferenceCeilingDowngrades(
      lowered,
      { omni: { referenceKeys: { image_urls: { max: 30 } } } },
      'apimart/doubao-seedance-2.5',
    )
    expect(downgrades).toHaveLength(1)
    expect(downgrades[0]).toContain('14')
    expect(downgrades[0]).toContain('30')
    expect(findReferenceCeilingDowngrades({ ...seedance25, modes: [] }, {
      omni: { referenceKeys: { image_urls: { max: 30 } } },
    }, 'missing')).toHaveLength(1)
  })

  it('counts only mandatory frames toward a shared image budget and honors group minimums', () => {
    const muse = getArchetypeById('muse-video-ext')!
    const mode = muse.modes.find((item) => item.id === 'first_last')!
    const limits = { first_last: { referenceKeys: { image_urls: { max: 20 } } } }
    expect(findReferenceCeilingDowngrades(muse, limits, 'muse')).toEqual([])
    const reduced = { ...mode, slots: mode.slots.map((slot) => slot.kind === 'image_ref' ? { ...slot, max: 17 } : slot) }
    expect(findReferenceCeilingDowngrades({ ...muse, modes: [reduced] }, limits, 'muse')).toHaveLength(1)
    const reference = muse.modes.find((item) => item.id === 'reference')!
    expect(validateModeConstraints(reference, defaultParamsOf(reference), {})).toEqual({ kind: 'parameter', key: 'references' })
    expect(minimalRequiredCounts(reference)).toEqual({ image_ref: 1 })
    expect(minimalRequiredCounts(muse.modes.find((item) => item.id === 'auto')!)).toEqual({})
  })

  it('checks the recorded reference limits against the resolved vendor model', () => {
    const violations: string[] = []
    const files = fs.readdirSync(VENDOR_OFFICIAL_DIR, { recursive: true, encoding: 'utf8' })
    let checked = 0
    for (const file of files.filter((file) => file.endsWith('.json')).sort()) {
      const [vendor] = file.split(path.sep)
      const raw = JSON.parse(fs.readFileSync(path.join(VENDOR_OFFICIAL_DIR, file), 'utf8')) as {
        modelKey?: string
        modes?: Record<string, { referenceKeys?: Record<string, { max?: unknown }> }>
      }
      if (!raw.modes || !Object.values(raw.modes).some((m) =>
        Object.values(m.referenceKeys ?? {}).some((r) => typeof r.max === 'number'),
      )) continue
      const model = seededState.models.find((item) => item.vendorKey === vendor && item.modelKey === raw.modelKey)
      if (!model) {
        violations.push(file + ': 缺少渠道型号')
        continue
      }
      const archetype = resolveModelArchetype(model, { variant: { variantId: undefined, modelId: model.modelKey } })
      if (!archetype) {
        violations.push(file + ': 未解析到型号档案')
        continue
      }
      checked++
      violations.push(...findReferenceCeilingDowngrades(archetype, raw.modes, file))
    }
    expect(checked).toBeGreaterThan(0)
    expect(violations).toEqual([])
  })

  it('checks default domains across base and vendor-specific archetypes and every variant', () => {
    const problems: string[] = []
    const scopes = MODEL_ARCHETYPES.map((archetype) => ({ key: archetype.id, archetype }))
    for (const model of seededState.models) {
      if (model.kind === 'text' || !videoArchetypeIdFromMeta(model.meta)) continue
      const archetype = resolveModelArchetype(model, { variant: EVERY_VARIANT })
      const key = model.vendorKey + '/' + model.modelKey
      if (archetype) scopes.push({ key, archetype })
      else problems.push(key + ': 解析档案失败')
    }
    for (const { key, archetype } of scopes) {
      const variants = archetype.variants?.length ? archetype.variants.map((variant) => variant.id) : [undefined]
      for (const variantId of variants) {
        const scoped = rescopeArchetypeVariant(archetype, { variantId, modelId: undefined })
        const label = `${key}[${variantId ?? 'base'}]`
        for (const mode of scoped.modes) {
          for (const control of mode.params) {
            if (control.type === 'select') {
              if (control.options.length === 0) problems.push(`${label}/${mode.id}/${control.key}: empty select options`)
              if (
                control.defaultValue !== undefined
                && control.options.length > 0
                && !control.options.some((option) => String(option.value) === String(control.defaultValue))
              ) {
                problems.push(`${label}/${mode.id}/${control.key}: defaultValue ${String(control.defaultValue)} not in options`)
              }
            }
            if (control.type === 'number') {
              if (typeof control.min === 'number' && typeof control.max === 'number' && control.min > control.max) {
                problems.push(`${label}/${mode.id}/${control.key}: min(${control.min}) > max(${control.max})`)
              }
              if (typeof control.defaultValue === 'number' && control.defaultValue !== control.autoValue) {
                if (typeof control.min === 'number' && control.defaultValue < control.min) {
                  problems.push(`${label}/${mode.id}/${control.key}: defaultValue(${control.defaultValue}) < min(${control.min})`)
                }
                if (typeof control.max === 'number' && control.defaultValue > control.max) {
                  problems.push(`${label}/${mode.id}/${control.key}: defaultValue(${control.defaultValue}) > max(${control.max})`)
                }
              }
            }
          }
          const violation = validateModeConstraints(mode, defaultParamsOf(mode), minimalRequiredCounts(mode))
          if (violation) problems.push(`${label}/${mode.id}: default params violated ${JSON.stringify(violation)}`)
        }
      }
    }
    expect(problems).toEqual([])
  })

  it('guarantees recommendVideoGeneration never recommends a constraint-violating combination across all seeded video models', () => {
    const candidates = buildVideoModelCandidates(
      seededState.models
        .filter((model) => model.kind === 'video')
        .map((model) => ({
          provider: model.vendorKey,
          modelKey: model.modelKey,
          label: model.labelZh,
          archetypeId: videoArchetypeIdFromMeta(model.meta),
        })),
    )
    const probes = [
      { name: 'text_10s_final', input: { prompt: 't', goals: { durationSeconds: 10, quality: 'final' as const } } },
      { name: 'first_only', input: { prompt: 't', references: [{ kind: 'image' as const, role: 'first_frame' as const }] } },
      { name: 'first_last', input: { prompt: 't', references: [{ kind: 'image' as const, role: 'first_frame' as const }, { kind: 'image' as const, role: 'last_frame' as const }] } },
      {
        name: 'over_total_13',
        input: {
          prompt: 't',
          references: [
            ...Array.from({ length: 9 }, () => ({ kind: 'image' as const, role: 'reference' as const })),
            ...Array.from({ length: 3 }, () => ({ kind: 'video' as const, role: 'reference' as const })),
            { kind: 'audio' as const, role: 'audio' as const },
          ],
        },
      },
      { name: 'audio_only', input: { prompt: 't', references: [{ kind: 'audio' as const, role: 'audio' as const }] } },
    ]
    const violations: string[] = []
    for (const probe of probes) {
      const result = recommendVideoGeneration(probe.input, candidates)
      const refs = probe.input.references ?? []
      const counts: ReferenceCounts = {
        first_frame: refs.filter((item) => item.role === 'first_frame').length,
        last_frame: refs.filter((item) => item.role === 'last_frame').length,
        image_ref: refs.filter((item) => item.kind === 'image' && item.role !== 'first_frame' && item.role !== 'last_frame').length,
        video_ref: refs.filter((item) => item.kind === 'video').length,
        audio_ref: refs.filter((item) => item.kind === 'audio').length,
      }
      for (const rec of result.recommendations) {
        const candidate = candidates.find((item) => item.provider === rec.provider && item.modelKey === rec.modelKey)
        assert.isDefined(candidate, probe.name + ': 推荐的型号必须在候选中')
        const scoped = rescopeArchetypeVariant(candidate.archetype, { variantId: rec.variantId, modelId: candidate.modelKey })
        const mode = scoped.modes.find((item) => item.id === rec.modeId)
        assert.isDefined(mode, probe.name + ': 推荐模式必须存在')
        const violation = validateModeConstraints(mode, rec.params, counts)
        if (violation) violations.push(`${probe.name}/${rec.provider}/${rec.modelKey}/${rec.modeId}: ${JSON.stringify(violation)}`)
      }
    }
    expect(violations).toEqual([])
  })
})
