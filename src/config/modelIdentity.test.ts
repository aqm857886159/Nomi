import { isLegacyCatalogMeta } from './modelIdentity'
import { describe, expect, it } from 'vitest'
import { dedupeModelOptions, deriveCanonicalModelId, modelCatalogLifecycle, normalizeModelLabel, sortModelProviders, sortModelsByCatalogLifecycle } from './modelIdentity'
import { vendorTier } from '../../electron/shared/contracts/vendorPreference'
import type { ModelOption } from './models'

const opt = (o: Partial<ModelOption>): ModelOption => ({ value: '', label: '', ...o })

describe('modelIdentity · canonical id 派生', () => {
  it('显式 meta.canonicalModelId 优先（跨供应商同模型的唯一真相）', () => {
    expect(deriveCanonicalModelId(opt({ label: '可灵 v3', meta: { canonicalModelId: 'kling-3.0' } }))).toBe('kling-3.0')
    expect(deriveCanonicalModelId(opt({ label: '可灵 3.0', meta: { canonicalModelId: 'kling-3.0' } }))).toBe('kling-3.0')
  })

  it('规范化 labelZh：去能力后缀 + 大小写 + 空格（GPT Image 2 三行 → 一个身份）', () => {
    expect(normalizeModelLabel('GPT Image 2 · 文生图')).toBe('gpt image 2')
    expect(normalizeModelLabel('GPT Image 2 · 图生图')).toBe('gpt image 2')
    expect(normalizeModelLabel('GPT Image 2')).toBe('gpt image 2')
  })

  it('认不出的中转模型兜底用 value，不会被错误合并', () => {
    expect(deriveCanonicalModelId(opt({ value: 'random-relay-model', label: '' }))).toBe('random-relay-model')
  })
})

describe('modelIdentity · 去重聚合', () => {
  it('同一模型跨 3 供应商 → 合并成 1 条，收集 3 个 providers', () => {
    const result = dedupeModelOptions([
      opt({ value: 'doubao-seedream-5-0-260128', label: 'Seedream 4.5', vendor: 'volcengine', modelKey: 'doubao-seedream-5-0-260128', meta: { archetypeId: 'volcengine-seedream' } }),
      opt({ value: 'doubao-seedream-4.5', label: 'Seedream 4.5', vendor: 'apimart', modelKey: 'doubao-seedream-4.5', meta: { archetypeId: 'seedream' } }),
      opt({ value: 'seedream', label: 'Seedream 4.5', vendor: 'kie', modelKey: 'seedream', meta: { archetypeId: 'seedream' } }),
    ])
    expect(result).toHaveLength(1)
    expect(result[0].canonicalId).toBe('seedream 4.5')
    expect(result[0].providers).toHaveLength(3)
    expect(result[0].providers.map((p) => p.vendor)).toEqual(['volcengine', 'apimart', 'kie'])
    expect(result[0].recognized).toBe(true)
  })

  it('不同版本不合并（Seedream 5.0 vs 4.5 各留）', () => {
    const result = dedupeModelOptions([
      opt({ value: 'a', label: 'Seedream 5.0', vendor: 'volcengine', modelKey: 'a' }),
      opt({ value: 'b', label: 'Seedream 4.5', vendor: 'volcengine', modelKey: 'b' }),
    ])
    expect(result).toHaveLength(2)
  })

  it('GPT Image 2 三行（apimart 1 + kie 2 拆能力）→ 1 条 3 providers', () => {
    const result = dedupeModelOptions([
      opt({ value: 'gpt-image-2', label: 'GPT Image 2', vendor: 'apimart', modelKey: 'gpt-image-2' }),
      opt({ value: 'gpt-image-2-text-to-image', label: 'GPT Image 2 · 文生图', vendor: 'kie', modelKey: 'gpt-image-2-text-to-image' }),
      opt({ value: 'gpt-image-2-image-to-image', label: 'GPT Image 2 · 图生图', vendor: 'kie', modelKey: 'gpt-image-2-image-to-image' }),
    ])
    expect(result).toHaveLength(1)
    expect(result[0].providers).toHaveLength(3)
  })

  it('同 vendor+modelKey 重复输入 → providers 去重', () => {
    const result = dedupeModelOptions([
      opt({ value: 'x', label: 'Sora 2', vendor: 'apimart', modelKey: 'sora-2' }),
      opt({ value: 'x', label: 'Sora 2', vendor: 'apimart', modelKey: 'sora-2' }),
    ])
    expect(result).toHaveLength(1)
    expect(result[0].providers).toHaveLength(1)
  })

  it('认不出的中转模型各自独立（不合并）', () => {
    const result = dedupeModelOptions([
      opt({ value: 'relay-foo', label: 'foo', vendor: 'myrelay', modelKey: 'relay-foo' }),
      opt({ value: 'relay-bar', label: 'bar', vendor: 'myrelay', modelKey: 'relay-bar' }),
    ])
    expect(result).toHaveLength(2)
    expect(result.every((m) => m.recognized === false)).toBe(true)
  })
})

describe('modelIdentity · sortModelProviders 先走哪家', () => {
  const model = dedupeModelOptions([
    opt({ value: 'a', label: 'Seedream 4.5', vendor: 'apimart', modelKey: 'a' }),
    opt({ value: 'b', label: 'Seedream 4.5', vendor: 'volcengine', modelKey: 'b' }),
    opt({ value: 'c', label: 'Seedream 4.5', vendor: 'myrelay', modelKey: 'c' }),
  ])[0]
  const vendorsOf = (providers: readonly { vendor?: string }[]): (string | undefined)[] => providers.map((p) => p.vendor)

  it('vendorTier：官方0 < 内置中转1 < 未知2', () => {
    expect(vendorTier('volcengine')).toBe(0)
    expect(vendorTier('apimart')).toBe(1)
    expect(vendorTier('myrelay')).toBe(2)
  })

  it('分级表只有一份：渲染层这个名字转的就是 electron/shared 那一个（2026-09-22 总合并）', async () => {
    // 执行侧（findExecutableModelAnyVendor）用的是同一个函数。这里比的是**同一个函数对象**——
    // 值相等挡不住「有人在渲染层又抄了一份一模一样的表」，而那正是当初分叉的样子。
    const shared = await import('../../electron/shared/contracts/vendorPreference')
    expect(vendorTier).toBe(shared.vendorTier)
  })

  it('用户没设过偏好 → 按分级排（官方在前），不是按厂商名字母序', () => {
    // 字母序会是 apimart < myrelay < volcengine——这条测试就是钉住「别退化成字母序」。
    expect(vendorsOf(sortModelProviders(model.providers))).toEqual(['volcengine', 'apimart', 'myrelay'])
  })

  it('用户设过偏好 → 偏好压过分级', () => {
    expect(vendorsOf(sortModelProviders(model.providers, ['myrelay', 'apimart']))).toEqual(['myrelay', 'apimart', 'volcengine'])
  })

  it('偏好只覆盖一部分家 → 其余仍按分级续排', () => {
    expect(vendorsOf(sortModelProviders(model.providers, ['myrelay']))).toEqual(['myrelay', 'volcengine', 'apimart'])
  })

  it('同级保持 catalog 顺序（稳定）', () => {
    const m = dedupeModelOptions([
      opt({ value: '1', label: 'X', vendor: 'apimart', modelKey: '1' }),
      opt({ value: '2', label: 'X', vendor: 'kie', modelKey: '2' }),
    ])[0]
    expect(vendorsOf(sortModelProviders(m.providers))).toEqual(['apimart', 'kie'])
  })
})

describe('modelIdentity · catalog lifecycle ordering', () => {
  const lifecycleOption = (value: string, catalogLifecycle?: string): ModelOption => opt({
    value,
    label: value,
    modelKey: value,
    vendor: 'provider',
    ...(catalogLifecycle ? { meta: { catalogLifecycle } } : {}),
  })

  it('显式旗舰/性价比在前、兼容旧款在后，同档保持目录顺序', () => {
    const models = dedupeModelOptions([
      lifecycleOption('custom-a'),
      lifecycleOption('old', 'legacy'),
      lifecycleOption('flagship-a', 'flagship'),
      lifecycleOption('custom-b'),
      lifecycleOption('value', 'value'),
      lifecycleOption('flagship-b', 'flagship'),
    ])
    expect(models.map((model) => model.canonicalId)).toEqual([
      'flagship-a',
      'flagship-b',
      'value',
      'custom-a',
      'custom-b',
      'old',
    ])
  })

  it('绝不从未知自建模型名称猜代际', () => {
    const [model] = dedupeModelOptions([lifecycleOption('obviously-best-v99-ultra')])
    expect(modelCatalogLifecycle(model)).toBeNull()
    expect(sortModelsByCatalogLifecycle([model])).toEqual([model])
  })

  it('同一模型多条线路时采用最强的显式生命周期', () => {
    const [model] = dedupeModelOptions([
      { ...lifecycleOption('relay:model'), value: 'relay:model', label: 'Shared', vendor: 'relay', meta: { catalogLifecycle: 'legacy' } },
      { ...lifecycleOption('official:model'), value: 'official:model', label: 'Shared', vendor: 'official', meta: { catalogLifecycle: 'flagship' } },
    ])
    expect(modelCatalogLifecycle(model)).toBe('flagship')
  })
})

describe('modelIdentity · vendor preference ordering', () => {
  it('偏好那家排第一，其余按分级续排，同名稳定', () => {
    const models = dedupeModelOptions([
      opt({ value: 'shared-kie', label: 'Shared', vendor: 'kie', modelKey: 'shared', vendorName: 'Kie' }),
      opt({ value: 'shared-z', label: 'Shared', vendor: 'relay-z', modelKey: 'shared', vendorName: 'Z relay' }),
      opt({ value: 'shared-a', label: 'Shared', vendor: 'relay-a', modelKey: 'shared', vendorName: 'A relay' }),
    ])
    const ordered = sortModelProviders(models[0].providers, ['relay-a', 'kie'])
    expect(ordered.map((provider) => provider.vendor)).toEqual(['relay-a', 'kie', 'relay-z'])
  })
})

it('folds only explicit legacy metadata without guessing from names', () => {
  expect(isLegacyCatalogMeta({ catalogLifecycle: 'legacy' })).toBe(true)
  expect(isLegacyCatalogMeta({ catalogLifecycle: 'value' })).toBe(false)
  expect(isLegacyCatalogMeta({ label: 'Old model v1' })).toBe(false)
  expect(isLegacyCatalogMeta(null)).toBe(false)
})
