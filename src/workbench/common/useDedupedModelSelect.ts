// 去重模型选择 view-model（单一真相，节点/镜卡共用 —— P1 消除三处选模型不一致）。
//
// 把平铺的 ModelOption[] 收成「按 canonical 身份去重」的两段式选择：
//   ① 模型下拉：同模型只一条，多家供应商在行尾排成一列 chip；选中=自动选最优供应商（写其 value）。
//   ② 供应商下拉：仅当选中模型有多家可用时出现，让用户锁定某家（写该家 value）。
// 节点仍存 (vendor, modelKey)，生成路径与失败换家逻辑不变 —— 去重纯发生在选择层。
import React from 'react'
import { IconChevronRight } from '@tabler/icons-react'
import type { ModelOption } from '../../config/models'
import type { NomiSelectOption } from '../../design'
import type { NomiSelectProps } from '../../design/NomiSelect'
import i18n from '../../i18n'
import { dedupeModelOptions, isTranscriptionModel, sortModelProviders, modelCatalogLifecycle, type DedupedModel } from '../../config/modelIdentity'
import { pickImplicitVendorMatch } from '../../../electron/shared/contracts/vendorPreference'
import { partitionByModelBoxPreference, rememberedProviderIndex, rememberedVendorFor } from '../../config/modelBoxPreference'
import type { ModelBoxPreferenceSettings } from '../../../electron/shared/contracts/modelBoxPreference'
import { useVendorPreferenceOrder } from './useVendorPreference'
import { rememberVendorForModel, useModelBoxPreference } from './useModelBoxPreference'
import { isModelRecentlyAiling } from '../generationCanvas/runner/modelHealthMemory'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import { modelDisplayName, modelGroupLabeler, modelGroupLabelSource, modelMenuLabeler, modelProviderLabel, modelProviderLabeler } from './modelChannelLabel'
import { providerIdentityIcon } from '../../config/modelProviderIdentity'
import { modelArchetypeOf, modelBrandIcon } from '../../config/modelFamilyIcons'
import { modelCapabilityLine } from '../../config/modelCapabilityLine'
import { applyModelBoxDefaults } from '../../config/modelBoxDefaults'
import { openApimartConnect } from '../../ui/onboarding/apimartConnectRoute'
import { EVERY_VARIANT } from '../../../electron/shared/modelArchetypes'

import type { ModelProviderRef } from '../../config/modelIdentity'

export { modelProviderLabel } from './modelChannelLabel'

/**
 * 模型在模型框里的显示名：组名按当前语言走现成的翻译表（`translateModelDisplayText`，与上面的供应商名同一张）。
 *
 * 为什么在这一层、不在 `dedupeModelOptions` / `toCatalogModelOptions`：那两层的 label 还是**身份的输入**——
 * 没显式声明身份的行按 `normalizeModelLabel(label)` 归组，模型框偏好（排序 / 隐藏 / 记住的那家）按 canonicalId 存。
 * 在那里翻译，身份就随语言变：切一次英文，组会拆开、偏好会对不上。显示名只在这里翻，身份一个字不动。
 * 2026-09-29 之前供应商名在这里翻、模型名漏了：英文界面的模型框里是「Gemini 3 Pro 图像」「可灵 3.0」。
 */
export function modelDisplayLabel(model: Pick<DedupedModel, 'label'>): string {
  return modelDisplayName(model)
}

/** 一个目录项在模型菜单里归的那一行。 */
const groupOf = (groups: readonly DedupedModel[], option: ModelOption): DedupedModel | undefined => groups.find((model) => (
  model.providers.some((provider) => provider.option === option || (provider.option.value === option.value && provider.vendor === option.vendor))))

/** 好几家都接着这个型号时，`option` 是哪一家（和菜单行尾那几枚供应商标签同一个名字）；只有一家接着就没得分，不写。 */
export function sharedModelProviderLabel(modelOptions: readonly ModelOption[], option: ModelOption): string | undefined {
  const providers = groupOf(dedupeModelOptions([...modelOptions]), option)?.providers ?? []
  const provider = providers.find((each) => each.vendor === option.vendor)
  return provider && new Set(providers.map((each) => each.vendor)).size > 1 ? modelProviderLabeler(providers)(provider) : undefined
}

/**
 * 一个已选模型在底栏模型钮上写的名字（= 模型框里它那一组的显示名）。界面别处要写模型名（参考行行尾
 * 「X 最多用 N 张」等）都问它，不直接拿 `option.label`——那是身份的输入、不翻译，英文界面会混进「可灵 4.0」（2026-11-12 验收 C1）。
 * 给了 `variantId` = 要连档位一起说：写的就是菜单里那一档的行名（「Seedance 2.0 Mini」）。
 */
export function modelOptionDisplayLabel(modelOptions: readonly ModelOption[], option: ModelOption | null | undefined, variantId?: string): string {
  if (!option) return ''
  const groups = dedupeModelOptions([...modelOptions])
  const group = groupOf(groups, option)
  if (!group) return modelDisplayLabel({ label: option.label || option.value || '' })
  if (variantId) {
    const rows = groups.flatMap(model => expandModelRows(model, { activeVariantId: variantId, onPick: () => undefined }))
    const variantRow = rows.find(row => row.model === group && row.variant?.source === 'archetype' && row.variant.id === variantId)
    if (variantRow) return menuModelLabeler(rows)(variantRow)
  }
  return modelGroupLabeler(groups)(group)
}

/** 一个目录项在模型菜单里那一行的名字和品牌图（别处要「画一行同样的模型」时问它，不另算）。 */
export function modelOptionIdentity(modelOptions: readonly ModelOption[], option: ModelOption): { label: string; icon: NomiSelectOption['icon'] } {
  const groups = dedupeModelOptions([...modelOptions])
  const group = groupOf(groups, option)
  const label = group ? modelGroupLabeler(groups)(group) : modelDisplayLabel({ label: option.label || option.value || '' })
  return { label, icon: modelBrandIcon(group ?? { label, providers: [] }) }
}

/** 该模型是否「病」了：**每一家**供应商都在避让期才算。注入判据便于纯函数单测。 */
type AilingProbe = (identity: { modelKey: unknown; vendor: unknown }) => boolean

/**
 * 「病」= 该模型每一家供应商近 24h 都连败 ≥2（modelHealthMemory 记的本地实测经验，不是写死名单；
 * 服务商修好后成功一次即清零回位）。
 *
 * 必须是**供应商级**而不是模型级：下拉里一条 = 去重后的模型，底下可能挂 2-4 家。只要还有一家健康，
 * pickHealthiestProvider 就会走那家，整条不该被标病——否则 Nano Banana 挂三家里的一家就误伤整个模型。
 */
function isModelAiling(model: DedupedModel, isAiling: AilingProbe): boolean {
  if (model.providers.length === 0) return false
  return model.providers.every((p) => isAiling({ modelKey: p.option.modelKey || p.option.value, vendor: p.vendor }))
}

/**
 * 一家供应商都没接入时，模型框里放的那一行。
 *
 * 为什么不能就让它空着：空白下拉的意思是「没有匹配项」，而这里的真相是「你还没接入任何供应商」——
 * 两件事差得远，用户读到空白只会以为是加载失败或程序坏了（D4 诚实交付：缺口明着标）。
 * 这一行既说清现状，也自带出路：点它 = 打开整窗「连接 APIMart」接入大页
 * （与全仓其它「连接模型」入口共用同一条 `nomi-open-apimart-connect` 路由，不另起第二条路）。
 */
export const CONNECT_VENDOR_OPTION_VALUE = '\u0000nomi-connect-vendor'

/**
 * 节点、列表和分镜共用同一入口。下拉只展开折叠行，显隐与排序由设置里的整理页负责。
 * 即使所有模型都已隐藏，也要保留找回入口。
 */
export function modelVisibilityFooterAction(
  { hiddenCount, rows }: Pick<ModelMenu, 'hiddenCount' | 'rows'>,
): NomiSelectProps['footerAction'] {
  if (rows.size === 0 && hiddenCount === 0) return undefined
  const manage = i18n.t('generationCommon.parameters.manageModels')
  return {
    boardAnchor: 'picker.hidden-footer',
    label: hiddenCount > 0
      ? `${manage} ${i18n.t('generationCommon.parameters.hiddenModelCount', { count: hiddenCount })}`
      : manage,
    trailingIcon: React.createElement(IconChevronRight, { size: 14, stroke: 1.6, 'aria-hidden': true }),
    onSelect: openModelVisibilitySettings,
  }
}

function openModelVisibilitySettings(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'ai', section: 'model-box-subpage' } }))
  }
}

export function openModelCatalog(): void {
  openApimartConnect()
}

function connectVendorOption(): NomiSelectOption {
  return {
    value: CONNECT_VENDOR_OPTION_VALUE,
    label: i18n.t('generationCommon.parameters.noVendorConnected'),
    trailing: i18n.t('generationCommon.parameters.connectVendorAction'),
    trailingTone: 'accent',
  }
}

/**
 * 这一行是**只自检过、还没真跑过一次**的模型吗。
 *
 * 2026-09-11 之后，一个中转模型进模型框的凭据是一次免费自检（鉴权 + 模型清单 + 说明卡形状），
 * 它证明「地址和形状对」，不证明「点了一定能出片」。诚实交付要求把这个差别说出来，
 * 而不是让用户以为列在这里的东西都验过了（D4）。印记由主进程在发布时写下（promotionMeta.ts）；
 * 老装机上由真实付费生成认证过的行没有这个印记，因此不会被误标。
 */
/**
 * 这一行是不是「供应商清单里暂时没有它」。
 *
 * **要每一家都没列出才算**：同一个模型可能同时挂在两家上，其中一家的清单抖了一下。
 * 只要还有一家列着它，这一行就不该标——标了等于对用户说「这个模型没了」，而他点下去
 * 明明能用。与「最近连败」同一口径（那条也是每家都在避让期才成立）。
 */
function unlistedByModel(model: DedupedModel): boolean {
  return model.providers.length > 0 && model.providers.every((provider) => provider.option.unlisted === true)
}

/**
 * 变体行的**声明**：调用方（画布节点 / 画布列表 / 分镜行）说「我存得了变体」，菜单里这类模型就把每个变体展成自己的一行。
 * 不声明（没有存变体的字段）→ 菜单里每个模型只一行。
 * 判断只此一处（有没有这个参数），组件里不按页面名分支。
 */
export type ModelVariantMenu = Readonly<{
  /** 节点上现在存的变体 id（当前所选模型的）。 */
  activeVariantId: string
  /** 某一行的变体轴是不是真的起作用：渠道把型号名写死的行（如 Runway）不展开变体，点了也不会换型号。缺省 = 起作用。 */
  axisLiveOf?: (model: DedupedModel) => boolean
  /** 点某个变体行：先落到该行的模型（value / vendor），再写变体。 */
  onPick: (picked: { value: string; vendor?: string }, variantId: string) => void
}>

type MenuVariant = Readonly<{
  id: string
  /** 变体自己的名字（已按语言翻译）。 */
  label: string
  source: 'archetype' | 'catalog'
  /** 目录变体（Antigravity 文本模型）：这一行对应的精确模型条目。 */
  provider?: ModelProviderRef
}>

/** 菜单里的一行 = 一个模型，或一个模型的一个变体。`key` 是行的寻址（= NomiSelect 的 option.value）。 */
type ModelMenuRow = Readonly<{ key: string; model: DedupedModel; variant?: MenuVariant }>

type ModelMenu = Readonly<{
  options: NomiSelectOption[]
  rows: ReadonlyMap<string, ModelMenuRow>
  /** 创作者自己藏起来的模型数，不含默认折叠的行。 */
  hiddenCount: number
}>

function menuRowKey(canonicalId: string, variantId?: string): string {
  return variantId ? `${canonicalId}#${variantId}` : canonicalId
}

/** 一个模型在菜单里的行：目录变体 / 档案变体（调用方声明了才展开）/ 单行。 */
function expandModelRows(model: DedupedModel, variantMenu: ModelVariantMenu | undefined): ModelMenuRow[] {
  const catalogProviders = sortModelProviders(model.providers.filter((provider) => provider.option.variant), [])
  const catalogVendor = catalogProviders[0]?.vendor
  const catalogVariants = catalogProviders.filter((provider) => provider.vendor === catalogVendor)
  if (catalogVariants.length > 1) {
    return catalogVariants.map((provider) => {
      const label = provider.option.variant!.variantLabel
      return { key: menuRowKey(model.canonicalId, label), model, variant: { id: label, label, source: 'catalog' as const, provider } }
    })
  }
  const archetype = variantMenu ? modelArchetypeOf(model, { variantId: undefined, modelId: undefined }) : null
  const variants = archetype?.variants
  if (variantMenu && archetype && variants && variants.length > 1 && (variantMenu.axisLiveOf?.(model) ?? true)) {
    return variants.map((variant) => ({
      key: menuRowKey(model.canonicalId, variant.id),
      model,
      variant: { id: variant.id, label: translateModelDisplayText(variant.label), source: 'archetype' as const },
    }))
  }
  return [{ key: model.canonicalId, model }]
}

/** 行上写的名字：变体行 = 模型名 + 变体名（变体名已含模型名、或就是「标准」则不重复）。 */
function menuRowLabel(row: ModelMenuRow): string {
  const base = modelDisplayLabel(row.model)
  if (isTranscriptionModel(row.model)) return i18n.t('generationCommon.parameters.transcribesRow', { model: base })
  const variant = row.variant
  if (!variant) return base
  const lower = variant.label.trim().toLowerCase()
  const baseLower = base.trim().toLowerCase()
  if (variant.id === 'standard' || lower === baseLower) return base
  if (lower.includes(baseLower)) return variant.label
  return `${base} ${variant.label}`
}

/** 独立模型行同名时由公共标签规则补齐身份。 */
function menuModelLabeler(rows: readonly ModelMenuRow[]) {
  const sources = new Map(rows.map(row => [
    row.key, modelGroupLabelSource(row.model, menuRowLabel(row), row.variant?.provider, row.key),
  ] as const))
  const label = modelMenuLabeler([...sources.values()], false, undefined, 'compact')
  return (row: ModelMenuRow) => {
    const source = sources.get(row.key)
    return source ? label(source) : menuRowLabel(row)
  }
}

/** 行上的一句能力描述：按这一行的档案（变体行按变体收窄后的档案）现算。 */
function menuRowDescription(row: ModelMenuRow): string {
  // 没分档的行说的是这个模型任一档能做的（并集）；变体行按那一档收窄。
  const variant = row.variant?.source === 'archetype' ? { variantId: row.variant.id, modelId: undefined } : EVERY_VARIANT
  const providers = row.variant?.provider ? [row.variant.provider] : row.model.providers
  return modelCapabilityLine(providers.flatMap(provider => {
    const archetype = modelArchetypeOf({ providers: [provider] }, variant)
    return archetype ? [{ archetype, vendor: provider.vendor }] : []
  }))
}

/** 菜单上默认走的那家：被最多行选作生效供应商的那家（并列取全局顺序里靠前的）。 */
function defaultMenuVendor(activeVendors: readonly string[], orderedVendorKeys: readonly string[]): string {
  const counts = new Map<string, number>()
  for (const vendor of activeVendors) counts.set(vendor, (counts.get(vendor) ?? 0) + 1)
  const order = (vendor: string): number => {
    const index = orderedVendorKeys.findIndex((key) => key.toLowerCase() === vendor.toLowerCase())
    return index < 0 ? Number.MAX_SAFE_INTEGER : index
  }
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || order(left[0]) - order(right[0]))[0]?.[0] ?? ''
}

/** 病的沉到最后 + 灰化 + 右侧标注换成「最近多次失败」；健康的保持原有顺序不动。 */
export function buildModelMenu(
  deduped: readonly DedupedModel[],
  isAiling: AilingProbe,
  orderedVendorKeys: readonly string[] = [],
  preference?: ModelBoxPreferenceSettings | null,
  variantMenu?: ModelVariantMenu,
): ModelMenu {
  // 空 = 一家都没接入（catalog 层的 keepUsableModelRows 只放行现在真能用的行），不是「碰巧没模型」。
  if (deduped.length === 0) return { options: [connectVendorOption()], rows: new Map(), hiddenCount: 0 }
  // 「藏起来的不进来、排过的排在前面」只在这一处判（`partitionByModelBoxPreference` 是唯一解析点）。
  const { visible, hidden } = partitionByModelBoxPreference(deduped, preference)
  const expanded = visible.flatMap((model) => expandModelRows(model, variantMenu))
  // 没整理过模型框的创作者：按默认顺序排、默认收起的进「更多」；整理过的原样（见 modelBoxDefaults 文件头）。
  const withDefaults = applyModelBoxDefaults(expanded, preference)
  const rows = new Map(withDefaults.map(({ row }) => [row.key, row]))
  // 每一行的供应商表达：多家 → 行尾 chip；单家 → 只有「菜单里有 ≥2 家供应商、且这行不在默认那家」才写厂商名。
  const perRow = withDefaults.map(({ row, collapsed }) => {
    const providers = sortModelProviders(row.model.providers, orderedVendorKeys)
    const byVendor = new Map<string, ModelProviderRef>()
    for (const provider of providers) {
      const key = provider.vendor || provider.option.value
      if (!byVendor.has(key)) byVendor.set(key, provider)
    }
    const uniqueProviders = [...byVendor.values()]
    const rememberedIndex = rememberedProviderIndex(uniqueProviders, rememberedVendorFor(row.model, preference))
    return { row, collapsed, providers, uniqueProviders, activeIndex: rememberedIndex >= 0 ? rememberedIndex : 0 }
  })
  const allVendors = new Set(perRow.flatMap(({ providers }) => providers.map((provider) => (provider.vendor || '').toLowerCase())))
  const defaultVendor = defaultMenuVendor(perRow.map(({ uniqueProviders, activeIndex }) => uniqueProviders[activeIndex]?.vendor || ''), orderedVendorKeys)
  const showVendorName = allVendors.size >= 2
  const menuLabel = menuModelLabeler(expanded)
  const toOption = ({ row, collapsed, providers, uniqueProviders, activeIndex }: (typeof perRow)[number]): NomiSelectOption => {
    const m = row.model
    const multiVendor = uniqueProviders.length > 1
    const providerLabel = modelProviderLabeler(uniqueProviders, true)
    const chips = multiVendor
      ? uniqueProviders.map((provider, index) => ({
          value: providerAddress(provider),
          label: providerLabel(provider),
          active: index === activeIndex,
        }))
      : undefined
    const description = menuRowDescription(row)
    const common = {
      more: collapsed || modelCatalogLifecycle(m) === 'legacy',
      value: row.key,
      label: menuLabel(row),
      icon: modelBrandIcon(m),
      ...(description ? { description } : {}),
    }
    if (isModelAiling(m, isAiling)) {
      // 「最近多次失败」是行级判断（每一家都在避让期才成立），压过 chip 的换家提示——
      // 这一行现在没有一家能走，摆一排可点的 chip 是在骗人。
      return { ...common, trailing: i18n.t('generationCommon.parameters.recentlyFailing'), trailingTone: 'danger', dimmed: true }
    }
    if (multiVendor) return { ...common, chips }
    // 单家：厂商名只在「看得出区别」时才出现；「暂未列出」这句实话照旧附在后面，
    // 不另起新元素（2026-09-06 拍板：别把模型名挤没）。这里曾经还附「未试跑」——没有验证这回事，
    // 就没有「没试跑」这一档（D-1117-delete-verification，用户 2026-11-18 追认）。
    const provider = providers[0]
    const vendorName = showVendorName && common.label === menuRowLabel(row) && provider && (provider.vendor || '').toLowerCase() !== defaultVendor.toLowerCase() ? [modelProviderLabel(provider)] : []
    const notes = unlistedByModel(m) ? [i18n.t('generationCommon.parameters.unlisted')] : []
    const trailing = [...vendorName, ...notes].join(' · ')
    return { ...common, ...(trailing ? { trailing } : {}) }
  }
  // 用户选**之前**就避开坏的，而不是撞了才知道。仍可点（手动选择永不拦，2026-07-30 拍板）。
  const healthy = perRow.filter(({ row }) => !isModelAiling(row.model, isAiling))
  const ailing = perRow.filter(({ row }) => isModelAiling(row.model, isAiling))
  return { options: [...healthy, ...ailing].map(toOption), rows, hiddenCount: hidden.length }
}

/** @internal 只给测试用 */
export function buildModelSelectOptions(
  deduped: readonly DedupedModel[],
  isAiling: AilingProbe,
  orderedVendorKeys: readonly string[] = [],
  preference?: ModelBoxPreferenceSettings | null,
  variantMenu?: ModelVariantMenu,
): NomiSelectOption[] {
  return buildModelMenu(deduped, isAiling, orderedVendorKeys, preference, variantMenu).options
}

/**
 * 换家优先于换模型：先只在健康供应商里挑；全病（用户明知故选）才回退全集，绝不空选。
 *
 * `rememberedVendor` 压在最前面（用户在这个模型上手点过的那家）：样张原话「你手点过的，永远听你的」。
 * 它比「避开最近连败的家」更强——手动选择永不拦是 2026-07-30 拍板过的原则，记住的家就是手动选择的
 * 延长线；同一家里仍优先挑健康的那个变体。记住的家已经不在了（禁用/删除）时由
 * `rememberedVendorFor` 返回 null，这里自然退回原有两级判据，不报错不卡住。
 */
export function pickHealthiestProvider(
  model: DedupedModel,
  isAiling: AilingProbe,
  orderedVendorKeys: readonly string[] = [],
  rememberedVendor: string | null = null,
): ModelProviderRef | null {
  const sick = (provider: ModelProviderRef): boolean => isAiling({ modelKey: provider.option.modelKey || provider.option.value, vendor: provider.vendor })
  if (rememberedVendor) {
    const remembered = model.providers.filter((provider) => (provider.vendor || '').trim().toLowerCase() === rememberedVendor.trim().toLowerCase())
    if (remembered.length > 0) return remembered.find((provider) => !sick(provider)) || remembered[0]
  }
  const healthy = sortModelProviders(model.providers.filter((provider) => !sick(provider)), orderedVendorKeys)
  return healthy[0] || sortModelProviders(model.providers, orderedVendorKeys)[0] || null
}

// ── 供应商锁定下拉的寻址 ──
// 下拉项的 value 不能用裸 option.value：两个中转站可以提供同名模型（modelKey 相同），
// 裸值会让两项撞值——选哪家都分不清、当前锁定哪家也显示不出。用 vendor+value 复合串寻址。
const PROVIDER_ADDRESS_SEP = '\u0000'

function providerAddress(p: ModelProviderRef): string {
  return `${p.vendor || ''}${PROVIDER_ADDRESS_SEP}${p.option.value}`
}

/** 供应商下拉选项：按 vendor 折叠（用户锁的是「走哪家」），value=复合寻址串。仅多家时非空。 */
export function buildProviderSelectOptions(model: DedupedModel | null, orderedVendorKeys: readonly string[] = []): Array<NomiSelectOption & { vendor?: string }> {
  if (!model || model.providers.length <= 1) return []
  const byVendor = new Map<string, NomiSelectOption & { vendor?: string }>()
  const providerLabel = modelProviderLabeler(model.providers)
  for (const p of sortModelProviders(model.providers, orderedVendorKeys)) {
    const key = p.vendor || p.option.value
    if (!byVendor.has(key)) byVendor.set(key, {
      value: providerAddress(p),
      label: providerLabel(p),
      icon: providerIdentityIcon(p.vendor, p.option.vendorName),
      vendor: p.vendor,
    })
  }
  return byVendor.size > 1 ? [...byVendor.values()] : []
}

/** 当前生效供应商的复合寻址串：优先 (value, vendor) 双键命中；vendor 缺失/没命中回退首个同 value 家。 */
export function resolveProviderSelectValue(
  model: DedupedModel | null,
  value: string,
  vendor?: string | null,
): string {
  if (!model) return value
  const sameValue = model.providers.filter((p) => p.option.value === value)
  if (sameValue.length === 0) return value
  const locked = vendor ? sameValue.find((p) => p.vendor === vendor) : undefined
  return providerAddress(locked || sameValue[0])
}

export interface DedupedModelSelectView {
  /** 模型菜单的行（value=行键：整模型 = canonicalId；变体行 = canonicalId#变体；多家的行尾带供应商 chip）。 */
  modelOptions: NomiSelectOption[]
  /** 当前选中那一行的行键（无则空串）。 */
  modelValue: string
  /** 选一行：解析最优供应商后回写其 (option.value, vendor) 给原 onChange；变体行还要把变体交给调用方声明的 variantMenu。 */
  onModelPick: (rowKey: string) => void
  /** 点模型行尾供应商 chip：这次直接使用该家，未配置则打开接入页。 */
  onModelProviderPick: (rowKey: string, addressValue: string) => void
  /** 供应商下拉选项（仅多家时非空）。value=vendor+option.value 复合寻址串（同名 modelKey 跨厂商不撞值）。 */
  providerOptions: NomiSelectOption[]
  /** 当前锁定/生效供应商的复合寻址串。 */
  providerValue: string
  /** 锁定某家供应商：解析寻址串后回写该家 (option.value, vendor)。 */
  onProviderPick: (addressValue: string) => void
  /** 当前选中的去重模型（供上层取档案/变体等）。 */
  selectedModel: DedupedModel | null
  /** 模型框底部的显示与排序入口。 */
  visibilityFooter: ReturnType<typeof modelVisibilityFooterAction>
}

/**
 * @param modelOptions 该 kind 下全部已接入模型（平铺）
 * @param value        当前节点存的 option.value（某具体供应商的 modelKey）
 * @param onChange     原选模型回调（接收 option.value + 该家 vendor，写 node.meta 的 vendor+modelKey）
 * @param vendor       当前节点存的供应商 key（同名 modelKey 跨厂商时区分锁定哪家；缺省=首家）
 * @param variantMenu  调用方存得了变体就声明它（画布节点 / 列表 / 分镜行）；不声明 = 每个模型只一行
 */
export function useDedupedModelSelect(
  modelOptions: readonly ModelOption[],
  value: string,
  onChange: (value: string, vendor?: string) => void,
  vendor?: string | null,
  groupLabels?: Record<'image' | 'video', string>,
  variantMenu?: ModelVariantMenu,
): DedupedModelSelectView {
  const deduped = React.useMemo(() => dedupeModelOptions([...modelOptions]), [modelOptions])
  const orderedVendorKeys = useVendorPreferenceOrder()
  const preference = useModelBoxPreference()

  // 「当前存的是哪一家」只有一个判定口：记了 vendor → (value, vendor) 精确命中，那家不在就是没选中
  // （不许悄悄换成同名的别家）；没记 vendor（旧数据）→ pickImplicitVendorMatch，与执行侧落地同一把尺。
  // 以前没记 vendor 时取「第一个含同名 value 的组」——目录新接入的在前，于是自定义同名模型一加，
  // 回显就换成了它（2026-09-21 分镜三处复现）。
  const effectiveVendor = React.useMemo(() => {
    if (!value) return null
    const candidates = deduped.flatMap((m) => m.providers).filter((p) => p.option.value === value)
    if (vendor) return candidates.some((p) => p.vendor === vendor) ? vendor : null
    return pickImplicitVendorMatch(candidates, (p) => p.vendor, orderedVendorKeys)?.vendor ?? null
  }, [deduped, value, vendor, orderedVendorKeys])
  const selectedModel = React.useMemo(
    () => (value && (effectiveVendor !== null || !vendor)
      ? deduped.find((m) => m.providers.some((p) => p.option.value === value && (effectiveVendor === null || p.vendor === effectiveVendor))) || null
      : null),
    [deduped, value, vendor, effectiveVendor],
  )

  const menu = React.useMemo<ModelMenu>(
    () => buildModelMenu(deduped, isModelRecentlyAiling, orderedVendorKeys, preference, variantMenu),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- i18n.language：切语言要重算 trailing / 描述文案
    [deduped, i18n.language, orderedVendorKeys, preference, variantMenu?.axisLiveOf, variantMenu !== undefined],
  )

  const modelOptionsView = React.useMemo<NomiSelectOption[]>(
    () => {
      if (!groupLabels) return menu.options
      const kinds = new Map([...menu.rows.values()].map(row => [row.key, row.model.providers[0]?.option.kind] as const))
      const grouped = menu.options.map(option => {
        const kind = kinds.get(option.value)
        return { ...option, ...(kind === 'image' || kind === 'video' ? { group: groupLabels[kind] } : {}) }
      })
      return [...(['image', 'video'] as const).flatMap(kind => grouped.filter(option => option.group === groupLabels[kind])), ...grouped.filter(option => !option.group)]
    },
    [menu, groupLabels],
  )

  // 当前选中的是哪一行：变体行按「存着的变体」认（目录变体按精确条目认）；没有变体的模型就是它自己的一行。
  const selectedRowKey = React.useMemo(() => {
    if (!selectedModel) return ''
    const own = [...menu.rows.values()].filter((row) => row.model.canonicalId === selectedModel.canonicalId)
    if (own.length === 0) return ''
    if (own.length === 1 && !own[0].variant) return own[0].key
    const catalogHit = own.find((row) => row.variant?.source === 'catalog' && row.variant.provider?.option.value === value && (effectiveVendor === null || row.variant.provider.vendor === effectiveVendor))
    if (catalogHit) return catalogHit.key
    const archetypeHit = own.find((row) => row.variant?.source === 'archetype' && row.variant.id === variantMenu?.activeVariantId)
    return (archetypeHit ?? own.find((row) => row.variant?.source === 'archetype'))?.key ?? own[0].key
  }, [menu, selectedModel, value, effectiveVendor, variantMenu?.activeVariantId])

  const onModelPick = React.useCallback(
    (rowKey: string) => {
      if (rowKey === CONNECT_VENDOR_OPTION_VALUE) { openModelCatalog(); return }
      const row = menu.rows.get(rowKey)
      if (!row) return
      const model = row.model
      // 目录变体行就是一个精确的模型条目：点它 = 选它，不再解析「最优供应商」。
      if (row.variant?.source === 'catalog' && row.variant.provider) { onChange(row.variant.provider.option.value, row.variant.provider.vendor); return }
      // Reopening/reselecting the family must not reset a saved reasoning tier.
      const current = model.providers.find((p) => p.option.value === value && (effectiveVendor === null || p.vendor === effectiveVendor))
      const best = current ?? pickHealthiestProvider(model, isModelRecentlyAiling, orderedVendorKeys, rememberedVendorFor(model, preference))
      const preferred = current ?? (model.providers.find((p) => p.vendor === best?.vendor && p.option.variant?.defaultVariant) || best)
      if (!preferred) return
      if (row.variant?.source === 'archetype' && variantMenu) { variantMenu.onPick({ value: preferred.option.value, vendor: preferred.vendor }, row.variant.id); return }
      onChange(preferred.option.value, preferred.vendor)
    },
    [menu, onChange, value, effectiveVendor, orderedVendorKeys, preference, variantMenu],
  )

  const onModelProviderPick = React.useCallback(
    (rowKey: string, addressValue: string) => {
      const row = menu.rows.get(rowKey)
      const picked = row?.model.providers.find((provider) => providerAddress(provider) === addressValue)
      if (!row || !picked) return
      if (row.variant?.source === 'archetype' && variantMenu) variantMenu.onPick({ value: picked.option.value, vendor: picked.vendor }, row.variant.id)
      else onChange(picked.option.value, picked.vendor)
      // 点 chip 本身就是「记住」的触发点——不需要再多一个「记住我的选择」开关（方案 §5 ④：
      // 把用户已经在做的事包一层开关是纯噪音）。写失败只影响下次的默认家，不该打断这次选择。
      void rememberVendorForModel(row.model.canonicalId, picked.vendor)
    },
    [menu, onChange, variantMenu],
  )

  const providerOptionsView = React.useMemo<NomiSelectOption[]>(
    () => buildProviderSelectOptions(selectedModel, orderedVendorKeys),
    [selectedModel, orderedVendorKeys],
  )

  const onProviderPick = React.useCallback(
    (addressValue: string) => {
      const picked = selectedModel?.providers.find((p) => providerAddress(p) === addressValue)
      if (!picked) return
      onChange(picked.option.value, picked.vendor)
      // 第二段「供应商」下拉与行尾 chip 是同一个动作的两种入口，记忆写在同一处，不分两套。
      if (selectedModel) void rememberVendorForModel(selectedModel.canonicalId, picked.vendor)
    },
    [selectedModel, onChange],
  )

  const providerValue = resolveProviderSelectValue(selectedModel, value, effectiveVendor)

  return {
    modelOptions: modelOptionsView,
    modelValue: selectedRowKey,
    onModelPick,
    onModelProviderPick,
    providerOptions: providerOptionsView,
    providerValue,
    onProviderPick,
    selectedModel,
    visibilityFooter: modelVisibilityFooterAction(menu),
  }
}
