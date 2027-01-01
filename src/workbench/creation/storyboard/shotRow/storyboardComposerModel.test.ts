import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../../config/models'
import { planModelSelection } from '../../../generationCanvas/agent/storyboardPlanEdits'
import { parameterPlacement } from '../../../generationCanvas/nodes/controls/parameterControlModel'
import { storyboardModeEdit, storyboardParameterEdit, composerEntryIndex, storyboardComposerChange, storyboardComposerControls, storyboardComposerMeta, storyboardModelPick } from './storyboardComposerModel'

/**
 * 分镜行复用画布底栏的数据适配层：显示值走落画布同一个构造器，改一个控件写回分镜的那一处。
 * 用真档案（seedance-2-5 / gpt-image-2），参数集合由档案 derive。
 */
const SEEDANCE = { value: 'seedance-2-5', label: 'Seedance 2.5', vendor: 'kie', modelKey: 'seedance-2-5' } as ModelOption
const GPT_IMAGE = { value: 'gpt-image-2', label: 'GPT Image 2', vendor: 'apimart', modelKey: 'gpt-image-2' } as ModelOption

describe('storyboardParameterEdit', () => {
  const model = { value: 'MiniMax-H3', modelKey: 'MiniMax-H3', label: 'MiniMax H3', vendor: 'metaso', kind: 'video' } as ModelOption
  const row = { modelKey: 'MiniMax-H3', modelVendor: 'metaso', modeId: 't2v', durationSec: 20, params: Object.freeze({ resolution: '480p', seed: 17 }) }
  it('keeps duration in durationSec and commits the new resolution and seconds together', () => {
    const patch = storyboardParameterEdit(row, model, { ...row.params, resolution: '2K' })
    expect(patch).toEqual({ durationSec: 15, params: { resolution: '2K', seed: 17 } })
    expect(row.durationSec).toBe(20)
    expect(storyboardParameterEdit(row, model, { ...row.params, resolution: '768P' })).toEqual({ params: { resolution: '768P', seed: 17 } })
  })
})

describe('storyboardModeEdit', () => {
  const nano = { value: 'gemini-nano-banana-3-ext', modelKey: 'gemini-nano-banana-3-ext', label: 'Nano Banana 3 Ext', vendor: 'apimart', kind: 'image' } as ModelOption
  const row = { modelKey: nano.modelKey, modelVendor: nano.vendor, modeId: 'upscale', shotKind: 'image' as const }
  it('does not store automatic defaults but keeps the authored selection even when it equals the former default', () => {
    const entries = composerEntryIndex(nano)
    expect(storyboardComposerMeta(row, entries).resolution).toBe('2K')
    const next = { modeId: 't2i' }
    const implicit = storyboardModeEdit(row, nano, next, 'image').patch
    expect(implicit.params).toBeUndefined()
    expect(storyboardComposerMeta({ ...row, ...implicit }, entries).resolution).toBe('1K')
    const explicit = storyboardModeEdit({ ...row, params: { resolution: '2K', aspect_ratio: '9:16' } }, nano, next, 'image').patch
    expect(explicit.params).toEqual({ resolution: '2K', aspect_ratio: '9:16' })
    expect(storyboardComposerMeta({ ...row, ...explicit }, entries).resolution).toBe('2K')
  })

  it('preserves old parameters when no target is known and retires a known old mode-only field otherwise', () => {
    const params = { media_resolution: 'ultra_high', resolution: '4K', aspect_ratio: '9:16' }
    const old = { ...row, modeId: 'i2i', params }
    const next = { modeId: 't2i' }
    expect(storyboardModeEdit(old, null, next, 'image').patch.params).toEqual(params)
    expect(storyboardModeEdit(old, nano, next, 'image').patch.params).toEqual({ resolution: '4K', aspect_ratio: '9:16' })
  })
})

describe('storyboardComposerMeta：面板显示 = 落画布的 meta', () => {
  it('镜头的模式 / 生效画幅 / 已写参数都进 meta，没写的取档案默认', () => {
    const meta = storyboardComposerMeta({ modelKey: 'seedance-2-5', modelVendor: 'kie', modeId: 'omni', params: { aspect_ratio: '9:16', resolution: '480p' } }, composerEntryIndex(SEEDANCE))
    expect((meta.archetype as { modeId: string }).modeId).toBe('omni')
    expect(meta.aspect_ratio).toBe('9:16')
    expect(meta.resolution).toBe('480p')
    expect(meta.modelVendor).toBe('kie')
  })

  it('没选模型 → 空：不知道是哪个模型就不假装知道它有什么参数', () => {
    expect(storyboardComposerMeta({}, composerEntryIndex(null))).toEqual({})
    expect(storyboardComposerControls(null, {}, 'video')).toEqual([])
  })

  it('参考卡（图片模型）按档案拿到比例与清晰度（反馈 #3 #11：参考卡也要按模型给全参数）', () => {
    const meta = storyboardComposerMeta({ modelKey: 'gpt-image-2', modelVendor: 'apimart', params: { aspect_ratio: '3:4' } }, composerEntryIndex(GPT_IMAGE))
    const keys = storyboardComposerControls(GPT_IMAGE, meta, 'image').map((control) => control.key)
    expect(keys).toEqual(expect.arrayContaining(['aspect_ratio', 'resolution']))
    expect(meta.aspect_ratio).toBe('3:4')
  })

  it('只靠目录元数据（archetypeId）认档案的模型：用目录项建索引，meta 照样有模型与档案（不现拼）', () => {
    const relay = { value: 'relay-image', label: 'Relay Image', vendor: 'my-relay', modelKey: 'relay-image', kind: 'image', meta: { archetypeId: 'agnes-image-2.1' } } as ModelOption
    const meta = storyboardComposerMeta({ modelKey: 'relay-image', modelVendor: 'my-relay' }, composerEntryIndex(relay))
    expect(meta.modelKey).toBe('relay-image')
    expect((meta.archetype as { id: string }).id).toBe('agnes-image-2.1')
  })
})

describe('storyboardComposerChange：控件 → 分镜字段', () => {
  const meta = storyboardComposerMeta({ modelKey: 'seedance-2-5', modelVendor: 'kie', modeId: 't2v' }, composerEntryIndex(SEEDANCE))
  const controls = storyboardComposerControls(SEEDANCE, meta, 'video')
  const control = (key: string) => controls.find((candidate) => candidate.key === key)! as Parameters<typeof storyboardComposerChange>[0]

  it('比例控件 → 画幅（行级覆盖 / 锚的语义槽），不进 params', () => {
    expect(storyboardComposerChange(control('aspect_ratio'), '9:16', controls)).toEqual({ kind: 'aspect', value: '9:16' })
  })

  it('时长 → durationSec（合计时长与时间轴都读它），按声明的数值类型', () => {
    expect(storyboardComposerChange(control('duration'), '8', controls)).toEqual({ kind: 'duration', value: 8 })
  })

  // 没过声明门、选项还是数字串的时长控件（用户目录 / 旧目录配置自带的控件）：值门认出秒数照样进 durationSec，
  // 不按 typeof 分流进 params（2026-11-17 以前：选 12 落进 params、发送时被 durationSec 的 5 盖掉）。
  it('选项是数字串的时长控件，点 12 → durationSec 12，不进 params', () => {
    const stringDuration = { key: 'duration', type: 'select', options: [{ value: '5', label: '5s' }, { value: '12', label: '12s' }] } as Parameters<typeof storyboardComposerChange>[0]
    expect(storyboardComposerChange(stringDuration, '12', controls)).toEqual({ kind: 'duration', value: 12 })
  })

  it('其余参数 → params，按声明类型（开关是布尔）', () => {
    expect(storyboardComposerChange(control('resolution'), '480p', controls)).toEqual({ kind: 'param', key: 'resolution', value: '480p' })
    expect(storyboardComposerChange(control('generate_audio'), 'false', controls)).toEqual({ kind: 'param', key: 'generate_audio', value: false })
  })
})

/**
 * 2026-11-14 三处一套：分镜行底栏换成画布同一只组件、五类参数搬进「高级设置」之后，
 * **存的字段和发出去的字段一项不变**——搬的只是「在哪儿改」，不是「存什么、发什么」。
 * 发出去的 = 落画布同一个构造器（`buildPlannedNodeMeta`，projectShotNode 也用它）算出的 meta，所以冻结 meta 就是冻结请求字段。
 * 用真档案 doubao-seedance-2.5（apimart）：它一个模式里五类里占四类 + 返回尾帧，是高级项最多的一档。
 */
describe('分镜行搬进高级设置后：存的、发的字段改前改后一样', () => {
  const SEEDANCE_APIMART = { value: 'doubao-seedance-2.5', label: 'Seedance 2.5', vendor: 'apimart', modelKey: 'doubao-seedance-2.5' } as ModelOption
  const target = { modelKey: 'doubao-seedance-2.5', modelVendor: 'apimart', modeId: 't2v', params: { seed: 7, watermark: true } } as const
  const meta = storyboardComposerMeta(target, composerEntryIndex(SEEDANCE_APIMART))
  const controls = storyboardComposerControls(SEEDANCE_APIMART, meta, 'video')

  it('时长控件里没有「自动」档：分镜行的时长是排时间轴的正秒数，画布节点上才有「自动」', () => {
    const duration = controls.find((candidate) => candidate.key === 'duration')
    expect(duration).toMatchObject({ type: 'number', min: 4, max: 30 })
    expect(duration).not.toHaveProperty('autoValue')
  })

  it('发出去的字段（meta）逐项冻结：老镜头存的种子 / 水印照发，没写的取档案默认，不多不少', () => {
    const { archetype: _archetype, ...fields } = meta
    expect(fields).toEqual({
      modelKey: 'doubao-seedance-2.5', modelAlias: 'doubao-seedance-2.5', modelLabel: 'Seedance 2.5', modelVendor: 'apimart', vendor: 'apimart',
      size: 'adaptive', resolution: '720p', duration: 5, generate_audio: true,
      return_last_frame: false, watermark: true, output_format: 'mp4', nsfw_check: false, seed: 7,
    })
  })

  it('每个控件不在面板就在高级设置，一个都不丢；高级里那几项改了照样写回 params', () => {
    const panel = controls.filter((control) => parameterPlacement(control) === 'panel').map((control) => control.key)
    const advanced = controls.filter((control) => parameterPlacement(control) === 'advanced').map((control) => control.key)
    expect(panel).toEqual(['size', 'resolution', 'duration', 'generate_audio'])
    expect(advanced).toEqual(['return_last_frame', 'seed', 'watermark', 'output_format', 'nsfw_check'])
    const control = (key: string) => controls.find((candidate) => candidate.key === key)! as Parameters<typeof storyboardComposerChange>[0]
    expect(storyboardComposerChange(control('seed'), '42', controls)).toEqual({ kind: 'param', key: 'seed', value: 42 })
    expect(storyboardComposerChange(control('watermark'), 'false', controls)).toEqual({ kind: 'param', key: 'watermark', value: false })
    expect(storyboardComposerChange(control('output_format'), 'mov', controls)).toEqual({ kind: 'param', key: 'output_format', value: 'mov' })
    expect(storyboardComposerChange(control('return_last_frame'), 'true', controls)).toEqual({ kind: 'param', key: 'return_last_frame', value: true })
  })

  it('「默认模型」那一行换了样子（品牌图 + 说明），点它存的仍是空：不存模型、不存供应商，跟随默认', () => {
    // InlineParameterBar：点 value '' 的那一行 → onModelChange('')，两个宿主都接 planModelSelection(value, vendor)。
    expect(planModelSelection('', undefined)).toEqual({ modelKey: undefined, modelVendor: undefined, modeId: undefined, params: undefined })
    // 点别的行再点回来：同一个写口，结果一样是空。
    const picked = planModelSelection('doubao-seedance-2.5', 'apimart')
    expect(picked).toMatchObject({ modelKey: 'doubao-seedance-2.5', modelVendor: 'apimart' })
    expect(planModelSelection('', picked.modelVendor)).toEqual({ modelKey: undefined, modelVendor: undefined, modeId: undefined, params: undefined })
  })
})

/** 点模型菜单的一行：分档的模型每档一行（标准 / Fast / Mini），和画布节点同一条规则。 */
describe('storyboardModelPick：点了哪一行，这一镜就写哪几样', () => {
  const SEEDANCE_2 = { value: 'doubao-seedance-2.0', label: 'Seedance 2.0', vendor: 'apimart', modelKey: 'doubao-seedance-2.0', kind: 'video' } as ModelOption
  const row = { modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', modeId: 'omni', variantId: 'standard', params: { resolution: '1080p', aspect_ratio: '9:16', seed: 7 } }
  const mini = { modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', variantId: 'mini' }

  it('只换档位：方式、画幅、种子留着；Mini 没有的 1080p 换成它收得下的那一档', () => {
    const patch = storyboardModelPick(row, SEEDANCE_2, mini, 'video')
    expect(patch).toMatchObject({ ...mini, modeId: 'omni', params: { aspect_ratio: '9:16', seed: 7 } })
    expect(['480p', '720p']).toContain(patch.params?.resolution)
  })

  it('换档位时清晰度两档都有就不动', () => {
    expect(storyboardModelPick({ ...row, params: { resolution: '480p' } }, SEEDANCE_2, mini, 'video').params).toEqual({ resolution: '480p' })
  })

  it('换了模型：和以前一样整份换，档位只认这次点的那一行', () => {
    expect(storyboardModelPick(row, SEEDANCE_2, { modelKey: 'seedance-2-5', modelVendor: 'kie' }, 'video')).toEqual(planModelSelection('seedance-2-5', 'kie'))
    const other = { ...mini, modelVendor: 'kie' }
    expect(storyboardModelPick(row, SEEDANCE_2, other, 'video')).toEqual(planModelSelection('doubao-seedance-2.0', 'kie', 'mini'))
  })

  it('跟着默认模型的一行点了 Mini：模型和档位一起写下', () => {
    expect(storyboardModelPick({}, SEEDANCE_2, mini, 'video')).toEqual(planModelSelection('doubao-seedance-2.0', 'apimart', 'mini'))
  })

  it('回到「默认模型」：档位跟着清掉', () => {
    expect(storyboardModelPick(row, SEEDANCE_2, { modelKey: '' }, 'video')).toMatchObject({ modelKey: undefined, variantId: undefined, modeId: undefined, params: undefined })
  })
})
