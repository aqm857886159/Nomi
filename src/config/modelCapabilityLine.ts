// 模型菜单每行第二行那句能力描述——**一处算出**，不手写每个模型一句话。
//
// 数据来自模型档案（`electron/shared/modelArchetypes`）自己声明的东西：各方式（文生 / 图生 / 首尾帧 /
// 参考 / 编辑）、分辨率选项、时长选项。档案变了，这句话自动跟着变；没有档案的模型（自定义 / 未识别）
// 不编，返回空串（菜单那一行就只有名字）。
//
// 至多 3 项（输入方式 · 最高分辨率 · 最长时长），文案走 i18n（zh / en 两套）。
import type { ModelArchetype } from '../../electron/shared/modelArchetypes/types'
import { highestResolution, projectChannelFacts, type ChannelFacts } from '../../electron/shared/modelArchetypes'
import i18n from '../i18n'

const MAX_ITEMS = 3

type Translate = (key: string, options?: Record<string, unknown>) => string

function tr(key: string, options?: Record<string, unknown>): string {
  return (i18n.t as Translate)(`generationCommon.parameters.modelLine.${key}`, options)
}

function inputPhrase(kind: ModelArchetype['kind'], channels: readonly ChannelFacts[]): string {
  const intents = new Set(channels.flatMap(channel => channel.intents))
  const hasSlot = (slot: string): boolean => channels.some(channel => slot in channel.maxReferencesBySlotKind)
  if (kind === 'image') {
    const parts = [
      ...(intents.has('text') ? [tr('textImage')] : []),
      ...(hasSlot('image_ref') || intents.has('edit') || intents.has('single') ? [tr('imageEdit')] : []),
    ]
    return parts.join('/')
  }
  if (kind !== 'video') return ''
  const parts = [
    ...(intents.has('text') ? [tr('text')] : []),
    ...(intents.has('single') || hasSlot('first_frame') ? [tr('image')] : []),
    ...(intents.has('firstlast') || hasSlot('last_frame') ? [tr('firstLast')] : []),
    ...(intents.has('character') || hasSlot('video_ref') || hasSlot('audio_ref') ? [tr('reference')] : []),
    ...(intents.has('edit') || hasSlot('source_video') ? [tr('edit')] : []),
  ]
  return parts.join('/')
}

type ChannelRoute = { archetype: ModelArchetype; vendor?: string | null }

/** 一行能力描述；档案缺失或什么都没算出来 → 空串（不编）。 */
export function modelCapabilityLine(
  model: ModelArchetype | readonly ChannelRoute[] | null | undefined,
  vendorKeys?: string | null | readonly (string | null | undefined)[],
): string {
  if (!model) return ''
  const vendors = typeof vendorKeys === 'string' || vendorKeys == null ? [vendorKeys] : vendorKeys
  const routes = 'modes' in model ? (vendors.length ? vendors : [undefined]).map(vendor => ({ archetype: model, vendor })) : model
  const channels = routes.map(({ archetype, vendor }) => projectChannelFacts(archetype, vendor))
  const first = channels[0]
  if (!first) return ''
  const kind = first.specialized.kind
  const resolution = highestResolution(channels.map(channel => channel.maxResolution))
  const seconds = kind === 'video' ? Math.max(...channels.map(channel => channel.maxDurationSeconds)) : 0
  const items = (first.sampleDraftResolution ? [
    tr('sampleDraft', { value: first.sampleDraftResolution }),
    tr('sampleFinal', { value: first.sampleFinalResolution }),
    seconds > 0 ? tr('maxSeconds', { count: seconds }) : '',
  ] : [
    inputPhrase(kind, channels),
    resolution ? tr('upTo', { value: resolution }) : '',
    seconds > 0 ? tr('maxSeconds', { count: seconds }) : '',
  ]).filter(Boolean)
  return items.slice(0, MAX_ITEMS).join(' · ')
}
