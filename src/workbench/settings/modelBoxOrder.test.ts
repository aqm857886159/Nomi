// 设置区行数据的直测。重点是三件**用户会当场发现错了**的事：
// 行序、chip 顺序与高亮、以及「排完图片再去排视频，图片的顺序还在不在」。
import { afterEach, describe, expect, it } from 'vitest'
import i18n from '../../i18n'
import { dedupeModelOptions } from '../../config/modelIdentity'
import { buildModelMenu } from '../common/useDedupedModelSelect'
import { buildModelBoxRows, mergeModelOrderForKind, moveModelRow } from './modelBoxOrder'
import type { ModelOption } from '../../config/models'
import type { ModelBoxPreferenceSettings } from '../../../electron/shared/contracts/modelBoxPreference'

function option(canonicalId: string, vendor: string, label: string): ModelOption {
  return { value: `${vendor}:${canonicalId}`, label, modelKey: `${vendor}:${canonicalId}`, vendor, kind: 'image', meta: { canonicalModelId: canonicalId } } as ModelOption
}
const deduped = dedupeModelOptions([
  option('gpt-image-2', 'apimart', 'GPT Image 2'),
  option('gpt-image-2', 'kie', 'GPT Image 2'),
  option('nano-banana-2', 'apimart', 'Nano Banana 2'),
  option('nano-banana-2', 'kie', 'Nano Banana 2'),
  option('z-image-turbo', 'apimart', 'Z-Image Turbo'),
])
const preference = (patch: Partial<ModelBoxPreferenceSettings>): ModelBoxPreferenceSettings => ({
  schemaVersion: 1, modelOrder: [], hiddenModelIds: [], preferredVendorByModel: {}, ...patch,
})

describe('buildModelBoxRows', () => {
  it('orders provider tags by the global vendor list and highlights the first one by default', () => {
    const rows = buildModelBoxRows(deduped, null, ['kie', 'apimart'])
    expect(rows.visible[0].chips.map((chip) => chip.vendorKey)).toEqual(['kie', 'apimart'])
    expect(rows.visible[0].chips.map((chip) => chip.active)).toEqual([true, false])
    expect(rows.visible[0].chips.map((chip) => chip.label)).toEqual(['Kie', 'APIMart'])
  })

  // 样张原话「你手点过的，永远听你的」：手点过那家高亮，**顺序不动**（顺序永远是上面那张表）。
  it('highlights the hand-picked provider without reordering the tags', () => {
    const rows = buildModelBoxRows(deduped, preference({ preferredVendorByModel: { 'nano-banana-2': 'kie' } }), ['apimart', 'kie'])
    const nanoBanana = rows.visible.find((row) => row.canonicalId === 'nano-banana-2')!
    expect(nanoBanana.chips.map((chip) => chip.vendorKey)).toEqual(['apimart', 'kie'])
    expect(nanoBanana.chips.find((chip) => chip.active)?.vendorKey).toBe('kie')
    const gptImage = rows.visible.find((row) => row.canonicalId === 'gpt-image-2')!
    expect(gptImage.chips.find((chip) => chip.active)?.vendorKey).toBe('apimart')
  })

  it('splits hidden models into their own group, keeping their tags', () => {
    const rows = buildModelBoxRows(deduped, preference({ hiddenModelIds: ['z-image-turbo'] }), ['apimart', 'kie'])
    expect(rows.visible.map((row) => row.canonicalId)).toEqual(['gpt-image-2', 'nano-banana-2'])
    expect(rows.hidden.map((row) => row.canonicalId)).toEqual(['z-image-turbo'])
    expect(rows.hidden[0].chips.map((chip) => chip.vendorKey)).toEqual(['apimart'])
  })

  it('renders rows in the hand-sorted order', () => {
    const rows = buildModelBoxRows(deduped, preference({ modelOrder: ['z-image-turbo', 'nano-banana-2'] }), [])
    expect(rows.visible.map((row) => row.canonicalId)).toEqual(['z-image-turbo', 'nano-banana-2', 'gpt-image-2'])
  })
})

describe('buildModelBoxRows — 行名跟着界面语言走，身份不动（2026-09-29）', () => {
  afterEach(async () => { await i18n.changeLanguage('zh-CN') })

  it('英文界面：行名走现成的翻译表；canonicalId（偏好的存键）两种语言一字不差', async () => {
    const rowsOf = () => buildModelBoxRows(dedupeModelOptions([
      option('gemini image 3 pro', 'apimart', 'Gemini 3 Pro 图像'),
      option('gemini image 3 pro', 'runway', 'Runway Gemini 3 Pro Image'),
    ]), null, []).visible[0]
    await i18n.changeLanguage('zh-CN')
    const zh = rowsOf()
    await i18n.changeLanguage('en')
    const en = rowsOf()
    expect([zh.label, en.label]).toEqual(['Gemini 3 Pro 图像', 'Gemini 3 Pro Image'])
    expect(en.canonicalId).toBe(zh.canonicalId)
  })
})

describe('mergeModelOrderForKind', () => {
  // 分段开关一次只显示一类；直接覆盖会把另外两类排过的顺序悄悄抹掉。
  it('keeps other kinds’ order intact while replacing this kind’s', () => {
    expect(mergeModelOrderForKind(
      ['img-a', 'vid-a', 'img-b', 'vid-b'],
      ['img-b', 'img-a'],
      new Set(['img-a', 'img-b']),
    )).toEqual(['img-b', 'img-a', 'vid-a', 'vid-b'])
  })

  it('deduplicates and tolerates an empty previous order', () => {
    expect(mergeModelOrderForKind([], ['a', 'a', 'b'], new Set(['a', 'b']))).toEqual(['a', 'b'])
  })
})

describe('moveModelRow', () => {
  it('swaps neighbours and refuses to walk off either end', () => {
    expect(moveModelRow(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c'])
    expect(moveModelRow(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b'])
    expect(moveModelRow(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c'])
    expect(moveModelRow(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c'])
  })
})

describe('设置页「模型顺序」和菜单是同一份顺序', () => {
  const realKey = (modelKey: string, label: string): ModelOption => ({ value: `apimart:${modelKey}`, label, modelKey, vendor: 'apimart', kind: 'video' } as ModelOption)
  const catalog = dedupeModelOptions([
    realKey('z-image-turbo', 'Z-Image Turbo'),
    realKey('brand-new-model', 'Brand New'),
    realKey('doubao-seedance-2.5', 'Seedance 2.5'),
    realKey('kling-v4', '可灵 4.0'),
  ])
  const menuOrder = (pref: ModelBoxPreferenceSettings | null) =>
    buildModelMenu(catalog, () => false, [], pref).options.map((o) => o.value)
  const settingsOrder = (pref: ModelBoxPreferenceSettings | null) =>
    buildModelBoxRows(catalog, pref, []).visible.map((r) => r.canonicalId)

  it('没整理过：设置页显示的顺序 = 菜单里的默认顺序（不是目录原序）', () => {
    expect(settingsOrder(null)).toEqual(menuOrder(null))
    expect(settingsOrder(null)).not.toEqual(catalog.map((m) => m.canonicalId))
    expect(settingsOrder(null)[0]).toBe('seedance 2.5')
  })

  it('整理过的创作者两处都不变：存的顺序原样', () => {
    const pref = preference({ modelOrder: ['z-image turbo', 'brand new'] })
    expect(settingsOrder(pref)).toEqual(menuOrder(pref))
    expect(settingsOrder(pref).slice(0, 2)).toEqual(['z-image turbo', 'brand new'])
  })
})

it('disambiguates names in the settings rows and keeps the remembered provider on its real identity', async () => {
  const previous = i18n.language
  const rows = dedupeModelOptions([
    { ...option('shared', 'relay-a', 'Shared'), vendorName: 'My Relay' },
    { ...option('shared', 'relay-b', 'Shared'), vendorName: 'My Relay' },
    { ...option('a', 'relay-a', '可灵 4.0'), vendorName: 'My Relay' },
    { ...option('b', 'relay-b', 'Kling 4.0'), vendorName: 'My Relay' },
    option('unique', 'relay-a', 'Unique'),
  ])
  try {
    await i18n.changeLanguage('en')
    const pref = preference({ preferredVendorByModel: { shared: 'relay-b' } })
    const menu = buildModelMenu(rows, () => false, ['relay-a', 'relay-b'], pref)
    const settings = buildModelBoxRows(rows, pref, ['relay-a', 'relay-b']).visible
    const shared = settings.find(row => row.canonicalId === 'shared')!
    expect(shared.chips.map(chip => chip.label)).toEqual(['relay-a (My Relay)', 'relay-b (My Relay)'])
    expect(shared.chips.find(chip => chip.active)?.vendorKey).toBe('relay-b')
    for (const row of settings) expect(row.label).toBe(menu.options.find(option => option.value === row.canonicalId)?.label)
  } finally {
    await i18n.changeLanguage(previous)
  }
})
