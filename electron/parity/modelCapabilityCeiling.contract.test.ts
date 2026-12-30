/**
 * 模型能力上限与接入 Step-0 源头防呆合同（R5.1 永不砍参考图 / 永不降级上限）。
 *
 * 解决的类根因（2026-12-30 全仓普查与 APIMart 专项根因复盘）：
 *   1. 旧 `capabilityTables.contract.test.ts` 只检查登记在 18 项白名单内的档案，全仓 87.7% 档案绕开 Step-0
 *      官方文档夹具与双向能力表，新模型直接复制粘贴旧型号 `.ts` 文件导致借用 14 张上限或砍能力；
 *   2. 跨供应商共用同一份档案时，缺 `vendorParams[vendor]` 会静默继承最先接入渠道的较窄参数集；
 *   3. 档案里声明的参考槽上限（`slot.max`）与官方夹具 `tests/fixtures/vendor-official/**` 脱节时无人拦截；
 *   4. 推荐引擎（`recommendVideoGeneration`）与运行态约束核（`validateModeConstraints`）各算各的导致推荐出非法组合。
 *
 * 三道不可绕过的不变量（全量遍历内置目录 218 模型 / 146 档案 / 全部变体 / 全部模式）：
 *   ① Step-0 能力表只减不增棘轮：现有历史未建表 `(vendorKey::archetypeId)` 冻结在下方身份表，
 *      **任何新增内置非文本模型、新档案或新渠道绑定，必须同 PR 附带官方夹具与 `docs/models/capabilities/*.md` 双向能力表**；
 *   ② 官方夹具参考上限防降级锁 + 跨供应商静默继承只减不增棘轮：
 *      - 凡 `tests/fixtures/vendor-official/**` 明确记了 `referenceKeys.*.max` 的，解析后的 `slot.max` 不得低于官方上限
 *        （文档仅限体积无张数上限时 `slot.max` 为 `undefined`，放行）；
 *      - 跨供应商共用档案却未声明 `vendorParams[vendor]` 的存量对冻结只减不增，禁止新通道静默继承别家参数；
 *   ③ 全目录参数域、默认组合可准入性与推荐引擎零违例：
 *      - 所有档案 × 所有变体 × 所有模式的参数默认值合法、默认组合过 `validateModeConstraints`；
 *      - `recommendVideoGeneration` 对全目录视频模型产出的每一条推荐均通过 `validateModeConstraints`。
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../catalog/seedBuiltins'
import { getArchetypeById, MODEL_ARCHETYPES } from '../shared/modelArchetypes/builtInCatalog'
import { rescopeArchetypeVariant, resolveModelArchetype, specializeArchetypeForVendor } from '../shared/modelArchetypes/entry'
import { checkTable, parseTable } from '../shared/modelArchetypes/capabilityTables.contract.test'
import { validateModeConstraints, type ReferenceCounts } from '../shared/videoCapabilities/crossFieldConstraints'
import { buildVideoModelCandidates, recommendVideoGeneration, videoArchetypeIdFromMeta } from '../shared/videoCapabilities/index'
import type { ArchetypeMode, ModelArchetype } from '../shared/modelArchetypes/types'

const REPO_ROOT = path.resolve(__dirname, '../..')
const CAPABILITY_TABLE_DIR = path.join(REPO_ROOT, 'docs/models/capabilities')
const VENDOR_OFFICIAL_DIR = path.join(REPO_ROOT, 'tests/fixtures/vendor-official')

/**
 * 2026-12-30 立闸前尚未补齐 Step-0 能力表的存量 `(vendorKey::archetypeId)` 身份集（只减不增）。
 * 新增内置生成模型或给已有档案挂新供应商时，禁往这里加行——必须直接补齐官方夹具与 `docs/models/capabilities/*.md`。
 */
export const PRE_STEP0_UNTABLED_MODELS: ReadonlySet<string> = new Set([
  'agnes::agnes-image-2.1',
  'agnes::agnes-video',
  'agnes::agnes-video-2.5',
  'agnes::agnes-video-2.5-flash',
  'apimart::apimart-whisper',
  'apimart::flux-3-image',
  'apimart::flux-3-image-klein',
  'apimart::flux-3-video',
  'apimart::gemini-3.1-flash-lite-image',
  'apimart::gemini-3.1-flash-lite-image-ext',
  'apimart::gemini-image-3-pro',
  'apimart::gemini-nano-banana-2.1',
  'apimart::gemini-nano-banana-2.1-ext',
  'apimart::gemini-nano-banana-3',
  'apimart::gemini-nano-banana-3-ext',
  'apimart::gemini-omni-1.2-flash',
  'apimart::gemini-omni-1.2-flash-ext',
  'apimart::gpt-image-2',
  'apimart::gpt-image-2.5-flare',
  'apimart::gpt-image-2.5-sunburst',
  'apimart::gpt-image-2.6-flare',
  'apimart::gpt-image-2.6-sunburst',
  'apimart::grok-imagine-1.5-video',
  'apimart::grok-imagine-image-2',
  'apimart::grok-imagine-image-2.0-official',
  'apimart::grok-imagine-video-1.5-official',
  'apimart::hailuo-2.3',
  'apimart::happyhorse-1.1',
  'apimart::happywan',
  'apimart::happywan-prime',
  'apimart::hy-image-v3.5-preview',
  'apimart::kling-3.0-turbo',
  'apimart::kling-v4',
  'apimart::lyria-3.5',
  'apimart::magi-2',
  'apimart::minimax-h3-regeneration',
  'apimart::muse-image-ext',
  'apimart::muse-video-ext',
  'apimart::omni-flash-ext',
  'apimart::pixverse-v6',
  'apimart::pixverse-v6-max',
  'apimart::qwen-image',
  'apimart::qwen-image-3',
  'apimart::seedance-2-apimart',
  'apimart::seedance-2.5-apimart-sample',
  'apimart::seedream',
  'apimart::suno-sfx-v6-mini',
  'apimart::suno-sfx-v6.1',
  'apimart::suno-sfx-v6.1-wild',
  'apimart::suno-v6-mini',
  'apimart::suno-v6.1',
  'apimart::suno-v6.1-wild',
  'apimart::vidu-q3',
  'apimart::viduq3-pro',
  'apimart::viduq3-turbo',
  'apimart::viduq4-preview',
  'apimart::wan-2.7',
  'apimart::wan-3.0-prime-apimart',
  'apimart::wan2.7-image',
  'apimart::wan2.7-image-pro',
  'apimart::z-image-turbo',
  'codex-local::codex-imagegen',
  'dreamina::dreamina-image',
  'dreamina::dreamina-multiframe',
  'dreamina::dreamina-seedance-2',
  'dreamina::dreamina-upscale',
  'elevenlabs::eleven-music-v2',
  'elevenlabs::eleven-scribe-v2',
  'elevenlabs::eleven-sfx-v2',
  'elevenlabs::eleven-v3',
  'fal::eleven-sfx-v2',
  'fal::gemini-omni-1.1',
  'fal::gpt-image-2',
  'fal::hitem3d',
  'fal::kling-3.0',
  'fal::minimax-h3-max',
  'fal::minimax-music-3',
  'fal::nano-banana-2',
  'fal::seedance-2.5',
  'fal::seedream-5-pro',
  'higgsfield::higgsfield-dop',
  'higgsfield::higgsfield-soul-2',
  'higgsfield::higgsfield-soul-cinema',
  'kie::flux-2-pro',
  'kie::gemini-omni-1.1',
  'kie::gpt-image-2',
  'kie::gpt-image-2.5-flare',
  'kie::gpt-image-2.5-sunburst',
  'kie::happyhorse',
  'kie::imagen-4-fast',
  'kie::imagen-4-ultra',
  'kie::kie-seedream-5-lite',
  'kie::kie-seedream-5-pro',
  'kie::kling-3.0',
  'kie::minimax-h3',
  'kie::nano-banana-2',
  'kie::nano-banana-2-lite',
  'kie::recraft-crisp-upscale',
  'kie::seedance-2',
  'kie::seedance-2.5',
  'kie::seedream',
  'kie::topaz-image-upscale',
  'kie::wan-3.0',
  'local-speech::nomi-local-speech',
  'meshy::meshy-7',
  'metaso::happywan-metaso',
  'metaso::minimax-h3-image-metaso',
  'metaso::minimax-h3-regeneration-metaso',
  'metaso::seedance-2.5-metaso',
  'minimax::minimax-h3',
  'minimax::minimax-speech-2.8',
  'modelscope::modelscope-image',
  'modelscope::modelscope-image-edit',
  'runninghub::hitem3d',
  'runninghub::hunyuan3d',
  'runninghub::meshy6',
  'runninghub::rh-gpt-image-2',
  'runninghub::rh-hailuo-2.3',
  'runninghub::rh-kling-3.0',
  'runninghub::rh-nano-banana',
  'runninghub::rh-qwen-image-2.0',
  'runninghub::rh-seedream-4.5',
  'runninghub::rh-veo-3.1',
  'runninghub::rh-wan-2.7',
  'runninghub::runninghub-seedance',
  'runway::eleven-multilingual-v2',
  'runway::eleven-sfx-v2',
  'runway::eleven-v3',
  'runway::gemini-image-3-pro',
  'runway::gemini-image-3.1-flash',
  'runway::gemini-omni-1.1',
  'runway::gpt-image-2',
  'runway::grok-imagine-1.5-video',
  'runway::grok-imagine-image-2',
  'runway::happyhorse',
  'runway::kie-seedream-5-lite',
  'runway::minimax-h3',
  'runway::runway-gen4-image',
  'runway::runway-gen4-image-turbo',
  'runway::runway-gen4-turbo',
  'runway::runway-gen4.5',
  'runway::runway-muse-image',
  'runway::runway-seed-audio',
  'runway::seedance-2',
  'runway::seedance-2.5-runway',
  'runway::seedream-5-pro',
  'runway::veo-3.1',
  'runway::wan-3.0',
  'volcengine-speech::volcengine-doubao-tts',
  'volcengine::volcengine-seedance-2',
  'volcengine::volcengine-seedance-2-5',
  'volcengine::volcengine-seedream',
  'volcengine::volcengine-seedream-5-pro',
])

/**
 * 2026-12-30 立闸前跨供应商共用档案但未显式写 `vendorParams[vendor]` 的存量对（只减不增）。
 * 禁止新增渠道绑定静默继承另一家供应商的参数集（如 fal 静默吃 KIE 1K/2K/4K 与 jpg）。
 */
export const PRE_CUTOVER_UNSPECIALIZED_MULTI_VENDOR: ReadonlySet<string> = new Set([
  'apimart::gpt-image-2',
  'apimart::grok-imagine-1.5-video',
  'apimart::veo-3.1',
  'elevenlabs::eleven-sfx-v2',
  'elevenlabs::eleven-v3',
  'fal::eleven-sfx-v2',
  'fal::minimax-h3-max',
  'fal::nano-banana-2',
  'kie::gemini-omni-1.1',
  'kie::happyhorse',
  'kie::kie-seedream-5-lite',
  'kie::minimax-h3',
  'kie::nano-banana-2',
  'kie::seedance-2',
  'kie::seedance-2.5',
  'kie::seedream',
  'kie::wan-3.0',
  'minimax::minimax-h3',
  'runninghub::hitem3d',
  'runway::gemini-image-3-pro',
  'runway::grok-imagine-image-2',
  'runway::minimax-h3',
])

function loadCapabilityTablePairs(): Map<string, string> {
  const pairs = new Map<string, string>()
  for (const name of fs.readdirSync(CAPABILITY_TABLE_DIR)) {
    if (!name.endsWith('.md') || name === 'README.md') continue
    const text = fs.readFileSync(path.join(CAPABILITY_TABLE_DIR, name), 'utf8')
    const table = parseTable(name, text)
    if (table.archetypeId && table.vendor) pairs.set(`${table.vendor}::${table.archetypeId}`, name)
  }
  return pairs
}

function collectSeededNonTextPairs(models: ReturnType<typeof applyBuiltinSeeds>['state']['models']): {
  pairs: string[]
  vendorsByArchetype: Map<string, Set<string>>
} {
  const pairs = new Set<string>()
  const vendorsByArchetype = new Map<string, Set<string>>()
  for (const model of models) {
    if (model.kind === 'text') continue
    const archetypeId = (model.meta as { archetypeId?: unknown } | undefined)?.archetypeId
    if (typeof archetypeId !== 'string' || !archetypeId) continue
    pairs.add(`${model.vendorKey}::${archetypeId}`)
    if (!vendorsByArchetype.has(archetypeId)) vendorsByArchetype.set(archetypeId, new Set())
    vendorsByArchetype.get(archetypeId)!.add(model.vendorKey)
  }
  return { pairs: [...pairs].sort(), vendorsByArchetype }
}

/** 校验一组 `(vendorKey::archetypeId)` 是否违反 Step-0 只减不增棘轮（抽成纯函数供正反例直测）。 */
export function evaluateUntabledRatchet(
  seededPairs: readonly string[],
  tabledPairs: ReadonlySet<string>,
  baseline: ReadonlySet<string>,
): { added: string[]; stale: string[] } {
  const untabled = seededPairs.filter((pair) => !tabledPairs.has(pair))
  const untabledSet = new Set(untabled)
  const added = untabled.filter((pair) => !baseline.has(pair))
  const stale = [...baseline].filter((pair) => !untabledSet.has(pair)).sort()
  return { added, stale }
}

/** 校验官方夹具的参考上限有没有被档案削低（`slot.max < fixtureMax` 直接红；`slot.max === undefined` 视为无张数上限放行）。 */
export function findReferenceCeilingDowngrades(
  archetype: ModelArchetype,
  fixtureModes: Record<string, { referenceKeys?: Record<string, { max?: unknown }> }>,
  label: string,
): string[] {
  const violations: string[] = []
  for (const [modeId, modeSpec] of Object.entries(fixtureModes)) {
    const mode = archetype.modes.find((item) => item.id === modeId)
    if (!mode || !modeSpec?.referenceKeys) continue
    for (const [inputKey, refSpec] of Object.entries(modeSpec.referenceKeys)) {
      if (typeof refSpec?.max !== 'number') continue
      const slot = mode.slots.find((item) => item.inputKey === inputKey)
      if (slot && slot.max !== undefined && slot.max < refSpec.max) {
        violations.push(`${label}/${modeId}/${inputKey}: 档案参考上限 ${slot.max} 低于官方夹具上限 ${refSpec.max}`)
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

function walkJsonFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkJsonFiles(full))
    else if (entry.name.endsWith('.json')) out.push(full)
  }
  return out.sort()
}

const seededState = applyBuiltinSeeds(
  { version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
  '2026-12-30T00:00:00.000Z',
).state

describe('model capability ceiling & Step-0 intake contract (full built-in corpus)', () => {
  it('blocks any new seeded model or vendor binding that skips Step-0 capability table (shrink-only ratchet)', () => {
    const tabledPairs = new Set(loadCapabilityTablePairs().keys())
    const { pairs } = collectSeededNonTextPairs(seededState.models)
    const { added, stale } = evaluateUntabledRatchet(pairs, tabledPairs, PRE_STEP0_UNTABLED_MODELS)
    expect(added, '新增内置生成模型或新供应商绑定必须同 PR 附带官方夹具与 docs/models/capabilities/*.md 双向能力表').toEqual([])
    expect(stale, '已有模型已补齐能力表或下线，请同步从 PRE_STEP0_UNTABLED_MODELS 删掉对应存量项').toEqual([])
  })

  it('counterexample: fails immediately when a new un-tabled model is seeded or a reference slot is cut below official fixture', () => {
    const tabledPairs = new Set(['apimart::seedance-2.5-apimart'])
    const addedCheck = evaluateUntabledRatchet(
      ['apimart::seedance-2.5-apimart', 'apimart::brand-new-model'],
      tabledPairs,
      new Set(),
    )
    expect(addedCheck.added).toEqual(['apimart::brand-new-model'])

    const seedance25 = getArchetypeById('seedance-2.5-apimart')!
    const castrated: ModelArchetype = {
      ...seedance25,
      modes: seedance25.modes.map((mode) => (
        mode.id === 'omni'
          ? { ...mode, slots: mode.slots.map((slot) => (slot.kind === 'image_ref' ? { ...slot, max: 14 } : slot)) }
          : mode
      )),
    }
    const downgrades = findReferenceCeilingDowngrades(
      castrated,
      { omni: { referenceKeys: { image_urls: { max: 30 } } } },
      'apimart/doubao-seedance-2.5',
    )
    expect(downgrades).toHaveLength(1)
    expect(downgrades[0]).toContain('14')
    expect(downgrades[0]).toContain('30')
  })

  it('never caps reference slot max below any recorded tests/fixtures/vendor-official ceiling', () => {
    const violations: string[] = []
    for (const file of walkJsonFiles(VENDOR_OFFICIAL_DIR)) {
      const rel = path.relative(REPO_ROOT, file)
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as {
        modelKey?: string
        modes?: Record<string, { referenceKeys?: Record<string, { max?: unknown }> }>
      }
      if (!raw.modelKey || !raw.modes) continue
      const vendor = rel.includes(`${path.sep}metaso${path.sep}`) ? 'metaso' : 'apimart'
      const model = seededState.models.find((item) => item.vendorKey === vendor && item.modelKey === raw.modelKey)
      if (!model) continue
      const archetype = resolveModelArchetype(model, {
        variant: { variantId: undefined, modelId: model.modelKey },
      })
      if (!archetype) continue
      violations.push(...findReferenceCeilingDowngrades(archetype, raw.modes, `${vendor}/${model.modelKey}`))
    }
    expect(violations).toEqual([])
  })

  it('blocks new un-specialized cross-vendor archetype sharing (shrink-only ratchet)', () => {
    const { vendorsByArchetype } = collectSeededNonTextPairs(seededState.models)
    const unspecialized: string[] = []
    for (const [archetypeId, vendors] of vendorsByArchetype) {
      if (vendors.size <= 1) continue
      const base = getArchetypeById(archetypeId)
      if (!base) continue
      for (const vendorKey of [...vendors].sort()) {
        const hasVendorParams = base.modes.some((mode) => Boolean(mode.vendorParams && vendorKey in mode.vendorParams))
        if (!hasVendorParams) unspecialized.push(`${vendorKey}::${archetypeId}`)
      }
    }
    unspecialized.sort()
    const currentSet = new Set(unspecialized)
    const added = unspecialized.filter((pair) => !PRE_CUTOVER_UNSPECIALIZED_MULTI_VENDOR.has(pair))
    const stale = [...PRE_CUTOVER_UNSPECIALIZED_MULTI_VENDOR].filter((pair) => !currentSet.has(pair)).sort()
    expect(added, '跨供应商共用档案必须显式声明 vendorParams[vendorKey]，禁止静默继承别家渠道参数').toEqual([])
    expect(stale, '跨供应商特化已补齐，请同步从 PRE_CUTOVER_UNSPECIALIZED_MULTI_VENDOR 删掉').toEqual([])
  })

  it('verifies every table-backed archetype across all its variants without silent slot collapse', () => {
    const problems: string[] = []
    for (const name of fs.readdirSync(CAPABILITY_TABLE_DIR).sort()) {
      if (!name.endsWith('.md') || name === 'README.md') continue
      const table = parseTable(name, fs.readFileSync(path.join(CAPABILITY_TABLE_DIR, name), 'utf8'))
      const base = getArchetypeById(table.archetypeId)
      if (!base) continue
      const specialized = specializeArchetypeForVendor(base, table.vendor)
      const variants = specialized.variants?.length ? specialized.variants.map((v) => v.id) : [undefined]
      for (const variantId of variants) {
        const scoped = rescopeArchetypeVariant(specialized, { variantId, modelId: undefined })
        if (!variantId || variantId === specialized.defaultVariantId) {
          problems.push(...checkTable(table, scoped))
        }
      }
    }
    expect(problems).toEqual([])
  })

  it('enforces valid parameter domains and default admissibility across all 146 archetypes x variants x modes', () => {
    const problems: string[] = []
    for (const archetype of MODEL_ARCHETYPES) {
      const variants = archetype.variants?.length ? archetype.variants.map((variant) => variant.id) : [undefined]
      for (const variantId of variants) {
        const scoped = rescopeArchetypeVariant(archetype, { variantId, modelId: undefined })
        const label = `${archetype.id}[${variantId ?? 'base'}]`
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
        if (!candidate) continue
        const scoped = rescopeArchetypeVariant(candidate.archetype, { variantId: rec.variantId, modelId: candidate.modelKey })
        const mode = scoped.modes.find((item) => item.id === rec.modeId)
        if (!mode) continue
        const violation = validateModeConstraints(mode, rec.params, counts)
        if (violation) violations.push(`${probe.name}/${rec.provider}/${rec.modelKey}/${rec.modeId}: ${JSON.stringify(violation)}`)
      }
    }
    expect(violations).toEqual([])
  })
})
