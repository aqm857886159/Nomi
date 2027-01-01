import type { VendorMappingsReader } from '../../../generationCanvas/nodes/controls/useChannelCreateBody'
import type { ModelOption } from '../../../../config/models'
import type { ModelParameterControl } from '../../../../config/modelCatalogMeta'
import { buildAgentModelEntries } from '../../../generationCanvas/agent/availableModels'
import { buildModelEntryIndex, buildPlannedNodeMeta, reconcileModeSwitchParams } from '../../../../../electron/shared/canvas/plannedNodeMeta'
import type { AgentModelEntry } from '../../../../../electron/shared/agentCapabilities/availableModels'
import type { PlanModelChoice, PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import { planModelSelection } from '../../../generationCanvas/agent/storyboardPlanEdits'
import { resolveArchetypeForOption, resolveRenderedControls } from '../../../generationCanvas/nodes/nodeModelArchetype'
import { isParameterControl, type DynamicModelControl } from '../../../generationCanvas/nodes/controls/parameterControlModel'
import { resolveShotModeFromInputs } from '../../../../../electron/shared/storyboard/shotFrameResolver'
import { placeShotInputs } from '../../../../../electron/shared/storyboard/shotInputPlacement'
import { resolveParameterBounds } from '../../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { archetypeModeById } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import { admitNumber, parseControlInput } from '../../../../../electron/shared/videoCapabilities/paramValue'
import { aspectRatioControlsOf, authoredRatioOf, placeAspectRatio, readAspectRatioGeometry, shapeControlKey } from '../../../../../electron/shared/aspectRatioValue'
import { archetypeChoiceInMeta, type ArchetypeMode } from '../../../../../electron/shared/modelArchetypes'

/**
 * 分镜行（镜头 / 参考卡）复用画布节点底栏（`InlineParameterBar`）时的**数据适配层**——只做两件事：
 *
 * ① 「这一行现在是什么参数」→ 画布节点那份 `meta`。不自己拼：走落画布同一个构造器
 *    `buildPlannedNodeMeta`（`projectShotNode` 建节点 / 写回节点也用它），模型清单也按落地那条路
 *    用这一行自己的 (modelKey, vendor) 建。于是面板上显示的 = 这一镜落到画布上发出去的（比例按模式翻成真实键、
 *    没写的参数是档案默认），不会出现「表上一个值、请求里另一个值」。
 * ② 「面板里改了一个控件」→ 写回分镜的哪一个字段。比例有自己的家（行级覆盖 / 锚参数里的语义槽），
 *    视频时长的家是 `durationSec`，其余写进 `params`。
 *
 * 控件长什么样、有几个、怎么摆，一律是 `InlineParameterBar` 的事（与画布节点同一套），这里不管。
 */

export type ComposerTarget = Readonly<PlanModelChoice & {
  requiresModelSelection?: true
  /** 这一行**发出去时**携带的参数（镜头 = `resolveShotParams` 合过整片默认的那份；锚 = `anchor.params`）。 */
  params?: Readonly<Record<string, unknown>>
}>

/**
 * 这一行的模型在**真实目录**里的那一条，建成落画布用的模型索引。
 *
 * 不拿 (modelKey, vendor) 现拼一条：档案有时只能从目录元数据（`meta.archetypeId`）认出来——自建中转、导入的模型、
 * 回环夹具都是这样——现拼的那条没有元数据，`buildAgentModelEntries` 认不出档案就整条丢掉，meta 成了 `{}`。
 * 2026-10-06 真 App 审计走查实测：参考卡换成这类模型再点重试，节点还是旧模型（界面说的 ≠ 发出的）。
 */
export function composerEntryIndex(option: ModelOption | null): ReadonlyMap<string, AgentModelEntry> {
  return buildModelEntryIndex(option ? buildAgentModelEntries([option]) : [])
}

/**
 * 画布节点 meta（与落画布同一个构造器）。模型索引由调用方从真实目录给：界面用 `composerEntryIndex(当前选中的目录项)`，
 * 跑之前的写回用 `listAvailableModelsForAgent()` 那一份（与镜头写回同一口）。
 * 没选模型、或选的模型不在目录 → 空：不知道是哪个模型就不假装知道它有什么参数。
 */
export function storyboardComposerMeta(target: ComposerTarget, entries: ReadonlyMap<string, AgentModelEntry>): Record<string, unknown> {
  if (!target.modelKey) return {}
  return buildPlannedNodeMeta({
    modelKey: target.modelKey,
    ...(target.modelVendor ? { modelVendor: target.modelVendor } : {}),
    ...(target.modeId ? { modeId: target.modeId } : {}),
    ...(target.variantId ? { variantId: target.variantId } : {}),
    params: { ...(target.params ?? {}) },
  }, entries) ?? {}
}

/**
 * 说了一个画幅，这一行（镜头 / 参考卡）会出来哪个——画面框、角标、行上那句话都读这一个，自己不再判。
 * 有这一档 = 说的那个；没有 = 会发的那个，从落画布那份 meta 里读；`null` = 由模型自己定，说不准。
 * 没有画幅可选、但带图的方式跟着图走，首帧图本来就按这一行的画幅出，算说的那个。
 */
export function storyboardSentAspect(said: string, row: ComposerTarget, option: ModelOption | null, mode: ArchetypeMode | null): string | null {
  if (!mode || !readAspectRatioGeometry(said)) return said
  const controls = aspectRatioControlsOf(mode.params)
  const key = shapeControlKey(controls)
  if (!key) return mode.slots.some((slot) => slot.kind !== 'audio_ref') ? said : null
  if (placeAspectRatio({ aspect_ratio: said }, controls).outcome === 'placed') return said
  const sent = authoredRatioOf(storyboardComposerMeta({ ...row, params: { ...row.params, aspect_ratio: said } }, composerEntryIndex(option))[key], controls)
  return typeof sent === 'string' && readAspectRatioGeometry(sent) ? sent : null
}

/**
 * 底栏要渲染的控件：画布节点同一个函数（`resolveRenderedControls`）。分镜行还没有输入可算，参数按方案写明的方式
 * （面板顶上那组分镜方式），不按「没放图就是文生」现算——否则行头写着首帧、参数却是文生的（2026-11-12）。
 */
export function storyboardComposerControls(
  option: ModelOption | null,
  meta: Record<string, unknown>,
  kind: 'image' | 'video',
  readMappings?: VendorMappingsReader,
  shot?: PlanShot,
): DynamicModelControl[] {
  if (!option) return []
  const plannedModeId = archetypeChoiceInMeta(meta).modeId
  const archetype = shot && resolveArchetypeForOption(option, { variantId: shot.variantId, modelId: option.modelKey })
  const mode = archetype && archetypeModeById(archetype, plannedModeId)
  const counts = shot && mode ? placeShotInputs(shot, mode).counts : undefined
  const controls = resolveRenderedControls(option, meta, kind === 'image', kind === 'video', { plannedModeId, readMappings, counts })
  // 分镜行的时长住 durationSec（合计时长、时间轴都按它排，只收正秒数）：时长的「自动」档（-1）只在画布节点上出，
  // 分镜行的时长控件里没有这一档——点不出来，durationSec 就写不进 -1（D-1220-duration-auto）。
  return controls.map((control) => {
    if (!isParameterControl(control) || control.key !== 'duration' || control.autoValue === undefined) return control
    const { autoValue: _auto, ...plain } = control
    return plain
  })
}

/** 面板里改了一个控件之后，分镜要写的那一处。 */
export type ComposerChange =
  | Readonly<{ kind: 'aspect'; value: string }>
  | Readonly<{ kind: 'duration'; value: number }>
  | Readonly<{ kind: 'param'; key: string; value: string | number | boolean | null }>

/**
 * 控件 → 分镜字段。定画面形状的那个控件按选项判（`shapeControlKey`，落地那一层同一把尺），
 * 不按键名猜：Z-Image 的比例叫 `size`，Agnes 叫 `ratio`，Seedream 选 `1440x2560` 也就是选了竖屏。
 */
export function storyboardComposerChange(
  control: Pick<ModelParameterControl, 'key' | 'type' | 'options'>,
  raw: string,
  controls: readonly DynamicModelControl[],
): ComposerChange {
  const ratioKey = shapeControlKey(aspectRatioControlsOf(controls.filter(isParameterControl)))
  if (control.key === ratioKey) return { kind: 'aspect', value: raw }
  const value = control.type ? parseControlInput(control as ModelParameterControl, raw) : raw
  // 视频时长只有一个家 durationSec：值过门（admitNumber），读得出秒数就写那里，不按 typeof 分流——
  // 以前选项是 "12" 的模型落进 params、发送时被 durationSec 的 5 盖掉（选 12 秒发出 5 秒）。
  const seconds = control.key === 'duration' ? admitNumber(value) : undefined
  if (seconds !== undefined) return { kind: 'duration', value: seconds }
  return { kind: 'param', key: control.key, value }
}

type ParameterRow = ComposerTarget & Partial<Pick<PlanShot, 'durationSec' | 'shotKind' | 'referenceBindings' | 'frames' | 'endpointChoice'>>

/** 在同一个行编辑里收窄关联数值。视频时长只写 durationSec，不让 params 里多一份。 */
export function storyboardParameterEdit(
  row: ParameterRow,
  option: ModelOption | null,
  params: Record<string, unknown> | undefined,
): Pick<PlanShot, 'params'> & Partial<Pick<PlanShot, 'durationSec'>> {
  return resolveStoryboardParameterEdit(row, option, params).patch
}

export function resolveStoryboardParameterEdit(
  row: ParameterRow,
  option: ModelOption | null,
  params: Record<string, unknown> | undefined,
) {
  const archetype = resolveArchetypeForOption(option, { variantId: row.variantId, modelId: option?.modelKey })
  if (!archetype) return { patch: { params }, changes: [] }
  const mode = archetypeModeById(archetype, row.modeId)
  const hasSeconds = archetype.kind === 'video' && row.durationSec !== undefined
  const current = hasSeconds ? { ...params, duration: row.durationSec } : params ?? {}
  const counts = row.shotKind ? placeShotInputs({ ...row, shotKind: row.shotKind }, mode).counts : undefined
  const { params: adjusted, changes } = resolveParameterBounds(mode.params, current, counts, 'numeric')
  if (!hasSeconds) return { patch: { params: params && adjusted }, changes }
  const { duration, ...other } = adjusted
  const seconds = admitNumber(duration)
  const patch = {
    params: params && other,
    ...(seconds !== undefined && seconds > 0 && seconds !== row.durationSec ? { durationSec: seconds } : {}),
  }
  return { patch, changes }
}

/**
 * 分镜行 / 参考卡切换生成模式或档位时的参数收敛（与画布/发送复查共用唯一核 `resolveModelParams`）：
 * 保留目标模式合法参数、夹紧数值范围、回退非法枚举、剔除旧模式专属未知键，绝不粗暴写 `params: undefined` 把用户已选参数清空。
 */
function resolveStoryboardModeParams(
  option: ModelOption | null | undefined,
  row: ParameterRow,
  next: Readonly<Pick<PlanModelChoice, 'modeId' | 'variantId'>>,
  kind: 'image' | 'video',
) {
  if (!option || !row.params || !Object.keys(row.params).length) return reconcileModeSwitchParams([], [], row.params)
  const entries = composerEntryIndex(option)
  const identity = { modelKey: option.modelKey || option.value, modelVendor: option.vendor }
  const archetype = resolveArchetypeForOption(option, { variantId: row.variantId, modelId: option.modelKey })
  const oldMode = row.shotKind && archetype
    ? resolveShotModeFromInputs(archetype, { ...row, shotKind: row.shotKind }).mode?.id
    : row.modeId
  const previousMeta = storyboardComposerMeta({ ...row, ...identity, modeId: oldMode }, entries)
  const nextMeta = storyboardComposerMeta({ ...identity, ...next, params: row.params }, entries)
  const previous = storyboardComposerControls(option, previousMeta, kind).filter(isParameterControl)
  const controls = storyboardComposerControls(option, nextMeta, kind).filter(isParameterControl)
  return reconcileModeSwitchParams(previous, controls, row.params)
}

export function buildStoryboardModeChangeParams(...args: Parameters<typeof resolveStoryboardModeParams>) {
  return resolveStoryboardModeParams(...args).params
}

/** 方式先决定保留哪些参数，随后收窄依赖和独立的时长。回执要包括两个阶段，只有补丁进项目。 */
export function storyboardModeEdit(
  row: ParameterRow,
  option: ModelOption | null,
  next: Pick<PlanModelChoice, 'modeId' | 'variantId'>,
  kind: 'image' | 'video',
) {
  const retained = resolveStoryboardModeParams(option, { ...row, variantId: row.variantId ?? next.variantId }, next, kind)
  const adjusted = resolveStoryboardParameterEdit({ ...row, ...next }, option, retained.params)
  return { patch: { modeId: next.modeId, ...adjusted.patch }, changes: [...retained.changes, ...adjusted.changes] }
}

/** 模型菜单里点中的那一行。`variantId` 缺省 = 点的是没分档的行。 */
export type ComposerModelPick = Readonly<{ modelKey: string; modelVendor?: string | undefined; variantId?: string | undefined }>

/**
 * 点了模型菜单的一行，分镜行 / 参考卡要写的那几样。规则和画布节点点档位行一样（`applyArchetypeVariantSwitch`）：
 * 只换档位 = 方式和参数留着，新档位没有的方式、收不下的值才收回；换了模型 = 整份换（`planModelSelection`）。
 */
export function storyboardModelPick(
  row: ComposerTarget,
  current: ModelOption | null | undefined,
  picked: ComposerModelPick,
  kind: 'image' | 'video',
): Omit<ReturnType<typeof planModelSelection>, 'modeId' | 'params'> & Pick<PlanShot, 'modeId' | 'params'> {
  const fresh = planModelSelection(picked.modelKey, picked.modelVendor, picked.variantId)
  const sameModel = Boolean(row.modelKey) && current?.value === picked.modelKey && (!picked.modelVendor || current.vendor === picked.modelVendor)
  if (!sameModel || !picked.variantId) return fresh
  const archetype = resolveArchetypeForOption(current, { variantId: picked.variantId, modelId: current.modelKey })
  const modeId = archetype?.modes.some((mode) => mode.id === row.modeId) ? row.modeId : undefined
  return { ...fresh, modeId, params: buildStoryboardModeChangeParams(current, row, { modeId, variantId: picked.variantId }, kind) }
}
