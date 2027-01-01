/**
 * 生成浮框底栏参数 chip 的「两个值」摘要（docs/design/2026-09-10-node-composer-bar-v1.md §v1.1，
 * 2026-09-11 用户拍板）。
 *
 * 要权衡的那一个东西：chip 过去串接**所有**参数的当前值，视频节点上就成了
 * `1080p · 16:9 · 5 · 音频`——110px 的 pill 装不下，真机上截断成「1080p · 16:…」。
 * v1.1 改成只报**最影响结果和价格的几个**：视频 = 比例 + 清晰度 + 时长（B3 清单合同 10-19：「16:9 · 720p · 5s」，有清晰度参数就印），
 * 图 = 比例 + 清晰度。代价是生成音频这类值要点开 chip 才看得到——它们仍在同一块面板里，一次点击可达。
 *
 * 两个值**从档案 derive**，不写死文案：换个模型（没有时长、清晰度叫别的名字）照样说得对，
 * 一个都没有就返回 undefined → InlineParameterBar 回到它自己的默认串接，不假装有摘要。
 */
import {
  catalogControlInitialValue,
  controlDiffersFromDefault,
  controlInitialValue,
  controlValueToString,
  dropdownFallbackChange,
  isAutoTierValue,
  isParameterControl,
  optionLabel,
  optionValue,
  parameterAffectsPrice,
  parameterControlRole,
  type DynamicModelControl,
} from './controls/parameterControlModel'
import { displayResolution, localizeAutoOption } from './parameterOptionPresentation'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import i18n from '../../../i18n'
import { isVoiceVideoOutput, selectedSubtitleFormats, subtitleChoices, subtitleGroupLabelKey, voiceOutputEnabled } from './controls/voiceOutputModel'
import { ASPECT_RATIO_META_KEYS, aspectRatioControlsOf, shapeControlKey } from '../../../../electron/shared/aspectRatioValue'
import { LAYER_COUNT_KEY, LAYER_SIZE_KEY } from '../../../../electron/shared/modelArchetypes/modeForInputs'

/**
 * 一个控件当前值的显示文字。「自动」档（`auto` / `adaptive`）一律换成调用方给的本地化字样——
 * 面板里那一格早就这么显示了（`localizeAutoOption`），摘要里却露出英文原值（2026-10-05 审计 A11：
 * 中文界面里出现 `adaptive`），同一个值两种说法。
 */
export function controlDisplayValue(control: DynamicModelControl, meta: Record<string, unknown>, autoLabel: string): string {
  if (!isParameterControl(control)) {
    const value = catalogControlInitialValue(control, meta)
    const matched = control.options.find((option) => optionValue(option) === value)
    return localizeAutoOption(value, matched ? optionLabel(matched) : value, autoLabel).text
  }
  const value = controlInitialValue(control, meta)
  if (control.omitToFollowSource && !value) return translateModelDisplayText('跟随原片')
  if (isAutoTierValue(control, value)) return autoLabel
  const matched = control.options.find((option) => controlValueToString(option.value) === value)
  return localizeAutoOption(value, matched ? matched.label : value, autoLabel).text
}

/**
 * 底栏挤的时候摘要按整值往回退，先退谁（边界样张 K4，用户 2026-11-12「按推荐做」）：比例 → 清晰度 → 时长。
 * 数小的先退；时长最后（它直接决定价格）。摘要里也按这个顺序排。
 */
const HEADLINE_SLOT_RANK = { aspect: 0, resolution: 2, duration: 3 } as const
type HeadlineSlot = keyof typeof HEADLINE_SLOT_RANK

/**
 * 这个控件在摘要里占哪一格；不进摘要 → null。谁是画幅只问主人，不认键名（各家叫 `aspect_ratio` / `aspectRatio` /
 * `ratio` / `size`）：界面角色是比例的，或者是定画面形状的那个控件（`1024x1024` 这种像素串也算，选它就定了横竖）。
 * 叫着比例类名字、选的却是清晰度的（`size` = 1K / 2K）照旧写在清晰度那一格。
 */
function headlineSlot(control: DynamicModelControl, shapeKey: string | undefined, isVideoLike: boolean): HeadlineSlot | null {
  const role = parameterControlRole(control)
  if (role === 'aspect' || control.key === shapeKey) return 'aspect'
  if (control.key === 'resolution' || (role === 'resolution' && (ASPECT_RATIO_META_KEYS as readonly string[]).includes(control.key))) return 'resolution'
  return isVideoLike && role === 'duration' ? 'duration' : null
}

/** `aspect` = 这一格是画幅（自动档在窄浮框里可以不画，见 `compactHeadlineParts`）。 */
export type HeadlinePart = { key: string; text: string; dropRank: number; aspect?: boolean }

type HeadlineInput = {
  isImageLike: boolean
  isVideoLike: boolean
  controls: readonly DynamicModelControl[]
  meta: Record<string, unknown>
  /** 时长要带单位（`5` 读不出是秒还是帧）。文案留给调用方翻译，本模块不碰 i18n。 */
  formatSeconds: (value: string) => string
  /** 「自动」档的本地化字样（`generationCommon.parameters.auto`）。 */
  autoLabel: string
  /** 摘要里没有参数名，时长需和自动比例区分，窄栏只剩时长时也能认出。 */
  autoDurationLabel: string
}

export function composerHeadlineSummary(input: HeadlineInput): string | undefined {
  const parts = composerHeadlineParts(input)
  return parts.length ? parts.map((part) => part.text).join(' · ') : undefined
}

/** 摘要的每一个整值（带退让顺序）。底栏放不下时按 dropRank 从小到大整值地退，一个值不截半截。 */
export function composerHeadlineParts({ isImageLike, isVideoLike, controls, meta, formatSeconds, autoLabel, autoDurationLabel }: HeadlineInput): HeadlinePart[] {
  // 只有图和视频有拍板过的「那两个值」。声音 / 文本 / 3D 没定过，就别替它们挑——
  // 挑错两个比不挑更糟（用户会以为那就是全部）。
  if (!isVideoLike && !isImageLike) return []
  const shapeKey = shapeControlKey(aspectRatioControlsOf(controls.filter(isParameterControl)))
  const parts = controls
    .flatMap((control) => {
      const slot = headlineSlot(control, shapeKey, isVideoLike)
      return slot ? [{ control, slot }] : []
    })
    .sort((a, b) => HEADLINE_SLOT_RANK[a.slot] - HEADLINE_SLOT_RANK[b.slot])
    .map(({ control, slot }) => {
      const raw = controlDisplayValue(control, meta, slot === 'duration' ? autoDurationLabel : autoLabel)
      // 时长补单位只在**纯数字**时做：档案里 duration 的选项标签有的是「5」、有的已经写成
      // 「5s」/「5 秒」。无条件套单位会渲出「5ss」——一条只在某些模型上才现形的假文案。
      const value = raw && slot === 'duration' && /^\d+(\.\d+)?$/.test(raw) ? formatSeconds(raw) : raw
      const fallback = isParameterControl(control) ? dropdownFallbackChange(control, meta) : undefined
      const text = fallback ? `${displayResolution(String(fallback.from))} → ${value}` : value
      return { key: control.key, text, dropRank: HEADLINE_SLOT_RANK[slot], ...(slot === 'aspect' ? { aspect: true } : {}) }
    })
    .filter((part) => part.text)
  return parts
}

/** 只改变浮框量宽与绘制的候选，悬停、分镜和成品详情仍能看到完整的自动比例。 */
export function compactHeadlineParts<T extends { aspect?: boolean; text: string }>(parts: readonly T[], autoLabel: string): readonly T[] {
  const compact = parts.filter(({ aspect, text }) => !aspect || text !== autoLabel)
  return compact.length ? compact : parts
}

/** 摘要从全到简的几档：全部 → 去掉退让序最小的一批 → …，至少留一个值。 */
export function summaryFitCandidates(parts: readonly { text: string; dropRank: number }[]): string[] {
  if (!parts.length) return []
  const ranks = [...new Set(parts.map((part) => part.dropRank))].sort((a, b) => a - b)
  const out = [parts.map((part) => part.text).join(' · ')]
  for (const rank of ranks.slice(0, -1)) out.push(parts.filter((part) => part.dropRank > rank).map((part) => part.text).join(' · '))
  return out
}

/**
 * 图层分离那一格（板 2026-11-26-layer-split · layers.composer-cell；裁定 C-E5）：一格 = 方式名 · 层数 · 清晰度。
 * 归参数摘要那一档让位：清晰度先退，层数后退，方式名不退（再挤就只剩叠层图标，由底栏加一档「只剩图标」）。
 * 层数写死的模型（5.0 Pro：没有层数参数）写「最多 N 层」，不带 ▾（调用方据 `fixed` 画成静态格）。
 * 文案留给调用方翻译，本模块不碰 i18n。
 */
export function layerSplitHeadlineParts({ modeName, controls, meta, maxLayers, formatLayers, formatUpTo, autoLabel }: {
  modeName: string
  controls: readonly DynamicModelControl[]
  meta: Record<string, unknown>
  /** 方式声明的层数上限（含底图）；层数可选时不用它。 */
  maxLayers: number
  formatLayers: (count: string) => string
  formatUpTo: (count: number) => string
  autoLabel: string
}): { parts: HeadlinePart[]; fixed: boolean } {
  const count = controls.find((control) => control.key === LAYER_COUNT_KEY)
  const size = controls.find((control) => control.key === LAYER_SIZE_KEY)
  const head: HeadlinePart = { key: 'layer_split', text: modeName, dropRank: 9 }
  if (!count) return { parts: [head, { key: LAYER_COUNT_KEY, text: formatUpTo(maxLayers), dropRank: 1 }], fixed: true }
  const countText = controlDisplayValue(count, meta, autoLabel)
  const sizeText = size ? controlDisplayValue(size, meta, autoLabel) : ''
  return {
    parts: [
      head,
      ...(countText ? [{ key: LAYER_COUNT_KEY, text: formatLayers(countText), dropRank: 1 }] : []),
      ...(sizeText ? [{ key: LAYER_SIZE_KEY, text: sizeText, dropRank: 0 }] : []),
    ],
    fixed: false,
  }
}

/** 滑杆 / 数字框：值就是一个数，没有选项给它起名字。 */
const isBareNumber = (control: DynamicModelControl): boolean => isParameterControl(control) && control.type === 'number' && !control.options.length

/**
 * 摘要 pill 的单参数短文本：当前值的纯 label（不带价签）。boolean=开显示参数名/关跳过；空值跳过；
 * 数字带上参数名（「语速 +20」，能调成负数的带正负号）——光一个数认不出是哪一项。
 * 文本只在值是叫得出名字的常用值时写它的名字（「Vivi」）；自己填的（音色号这类）在这里读不出意思，不写。
 */
function summaryPart(control: DynamicModelControl, meta: Record<string, unknown>, autoLabel: string): string {
  if (!isParameterControl(control)) {
    const value = catalogControlInitialValue(control, meta)
    const matched = control.options.find((o) => optionValue(o) === value)
    const label = matched ? (typeof matched === 'string' ? matched : matched.label) : value
    return localizeAutoOption(value, label, autoLabel).text
  }
  if (control.type === 'boolean') {
    return (controlInitialValue(control, meta) || 'false') === 'true'
      ? translateModelDisplayText(control.label)
      : ''
  }
  const value = controlInitialValue(control, meta)
  if (!value) return ''
  if (isAutoTierValue(control, value)) return autoLabel
  const matched = [...control.options, ...(control.presets ?? [])].find((o) => controlValueToString(o.value) === value)
  if (control.type === 'text') return matched ? translateModelDisplayText(matched.label) : ''
  if (isBareNumber(control)) {
    const sign = (control.min ?? 0) < 0 && Number(value) > 0 ? '+' : ''
    return `${translateModelDisplayText(control.label)} ${sign}${value}`
  }
  return localizeAutoOption(value, matched ? matched.label : value, autoLabel).text
}

/**
 * 没有拍板过「那几个值」的执行类（声音 / 文本 / 3D）的摘要：叫得出名字的（音色、语言、模型档）照写；
 * 数字只写决定价钱的和他动过的——没动过的数排在一起是「0 · 0 · 0」，认不出是什么。每个值是一个整值，放不下从后往前整值地减
 * （2026-11-14 验收条件 2：Eleven v3 曾被截成「JBFqnCBs… · … · B…」）。
 */
export function fallbackSummaryParts(controls: readonly DynamicModelControl[], meta: Record<string, unknown>, autoLabel: string): { text: string; dropRank: number }[] {
  const hasSource = controls.some(control => control.key.startsWith('include_source_'))
  const texts = controls
    .filter((control) => !isBareNumber(control) || parameterAffectsPrice(control) || controlDiffersFromDefault(control, meta))
    .map((control) => {
      const formats = subtitleChoices(control, controls)
      if (formats) {
        if (formats[0] !== control) return ''
        const selected = selectedSubtitleFormats(formats, meta)
        return selected.length ? `${i18n.t(subtitleGroupLabelKey(formats, hasSource))} ${selected.join(' + ')}` : ''
      }
      if (isVoiceVideoOutput(control)) {
        return voiceOutputEnabled(control, meta) ? i18n.t('generationCommon.parameters.videoCopy') : ''
      }
      return summaryPart(control, meta, autoLabel)
    })
    .filter(Boolean)
  return texts.map((text, index) => ({ text, dropRank: texts.length - index }))
}
