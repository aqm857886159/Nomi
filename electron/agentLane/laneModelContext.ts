import { isDeepStrictEqual } from 'node:util'
import { isCanvasResult, isCanvasResultId, projectAgentContextSnapshot, type CanvasResultSubject } from '../shared/agentContextSnapshot'
import { MODEL_ANCHOR_GUIDANCE } from '../shared/agentCapabilities/availableModels'
import type { AgentModelEntry } from '../shared/agentCapabilities/availableModels'
import { modelCatalogReadSpec } from '../shared/agentCapabilities/modelFacingToolRegistry'
import { modelHandleOf } from '../shared/agentCapabilities/modelHandle'
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'
import { aspectRatioControlsOf, isAutoOptionValue, isPixelSize, offeredAspectRatios, readAspectRatioGeometry, shapeControlKey } from '../shared/aspectRatioValue'
import type { GenerationDefaultTaskKind } from '../shared/contracts/generationModelDefaultsContract'
import { STARTER_SHORT_MAX_SECONDS } from '../shared/generationAutoPolicy'
import { contentTypeFromPath, readLocalAssetAddress } from '../assets/assetPaths'
import { findNodeResultUrl, type ResultSource } from '../shared/canvas/canvasReferenceUrl'
import { loweringAsArray } from '../shared/generationLowering/slotInputKeys'
import { SECONDS_KEYS } from '../shared/videoCapabilities/paramValue'

/** 完整模型目录住在哪个动词上：与 lane 装配的是同一个（`modelCatalogReadSpec`）。 */
const MODEL_CATALOG_READ_VERB = modelCatalogReadSpec().name

/**
 * 用户在设置里按任务声明的默认模型（此刻真能用的那几条）。**唯一的主人**是主进程的
 * `createGenerationDefaultModelResolver`（读设置 + 目录 + 可用性闸）；这里只是把它读出来的事实原样交给模型，
 * 不自己解释、不留副本。缺席的任务 = 用户没设，或设了但此刻用不了。
 */
type LaneDefaultModel = Readonly<{ vendor: string; modelId: string }>
/** 新装的人视频走「自动」：短、长两个和先按哪一档。有它时只说怎么挑，不给完整名字——模型照抄名字就绕过了 Nomi 的挑法。 */
export type LaneStarterDefault = Readonly<{
  resolution: string
  short: LaneDefaultModel & Readonly<{ variantId?: string }>
  long: (LaneDefaultModel & Readonly<{ variantId?: string }>) | null
}>
export type LaneDeclaredDefaults = Readonly<Partial<Record<GenerationDefaultTaskKind, LaneDefaultModel & Readonly<{ starter?: LaneStarterDefault }>>>>

const DEFAULT_LINE: ReadonlyArray<readonly [GenerationDefaultTaskKind, string]> = [
  ['text_to_image', '图片默认（文生图）'], ['image_edit', '图片默认（改图 / 带参考图）'],
  ['text_to_video', '视频默认（文生视频）'], ['image_to_video', '视频默认（图生视频）'],
]

const SLOT_KIND_LABEL: Readonly<Record<string, string>> = {
  image_ref: '图',
  first_frame: '首帧',
  last_frame: '尾帧',
  video_ref: '视频',
  audio_ref: '音频',
}

/** 一个方式做得了哪些画幅。哪个控件是画幅、像素档叫几比几，只问画幅的主人；自动档不算一种比例。 */
function modeRatios(mode: AgentModelEntry['modes'][number]): { ratios: string[]; defaultRatio?: string; pixelMapped: boolean } {
  const controls = aspectRatioControlsOf(mode.params)
  const control = controls.find((item) => item.key === shapeControlKey(controls))
  if (!control) return { ratios: [], pixelMapped: false }
  const named = (options: typeof control.options) => offeredAspectRatios([{ ...control, options }]).filter((value) => !isAutoOptionValue(value))
  const fallback = control.options.find((option) => option.value === control.defaultValue)
  return {
    ratios: named(control.options),
    ...(fallback ? { defaultRatio: named([fallback])[0] } : {}),
    pixelMapped: control.options.some(({ value }) => {
      const size = readAspectRatioGeometry(value)
      return size !== null && isPixelSize(size)
    }),
  }
}

/** 为已声明的默认生成模型提取紧凑首轮规格（合法比例、时长、清晰度、参考槽上限），严禁裸露小写下划线内部键名。 */
function formatModelCapabilityBrief(entry: AgentModelEntry): string {
  const defaultMode = entry.modes.find((m) => m.modeId === entry.defaultModeId) ?? entry.modes[0]
  const shapes = entry.modes.map(modeRatios)
  const ratios = [...new Set(shapes.flatMap((shape) => shape.ratios))]
  const pixelMapped = shapes.some((shape) => shape.pixelMapped)
  const defaultRatioLabel = defaultMode ? modeRatios(defaultMode).defaultRatio : undefined

  let durationSpec = ''
  for (const mode of entry.modes) {
    const dur = mode.params.find((p) => (SECONDS_KEYS as readonly string[]).includes(p.key))
    if (!dur) continue
    if (dur.options?.length) {
      const opts = dur.options.map((o) => `${o.value}${String(o.value) === String(dur.defaultValue) ? '*' : ''}`).join('/')
      durationSpec = `${opts}s`
    } else if (dur.min !== undefined && dur.max !== undefined) {
      durationSpec = `${dur.min}-${dur.max}s${dur.defaultValue !== undefined ? `(默${dur.defaultValue}s)` : ''}`
    }
    if (durationSpec) break
  }

  const resolutions: string[] = []
  let defaultRes: string | undefined
  for (const mode of entry.modes) {
    const res = mode.params.find((p) => p.key === 'resolution')
    if (!res?.options?.length) continue
    if (defaultRes === undefined && res.defaultValue !== undefined) defaultRes = String(res.defaultValue)
    for (const opt of res.options) {
      const val = String(opt.value)
      if (!resolutions.includes(val)) resolutions.push(val)
    }
  }

  const hasAnySlots = entry.modes.some((m) => (m.slots?.length ?? 0) > 0)
  const slotParts = hasAnySlots || entry.modes.length > 1
    ? entry.modes.slice(0, 4).map((m) => {
        if (!m.slots?.length) return `${m.modeId}:无`
        const desc = m.slots.map((s) => `${SLOT_KIND_LABEL[s.kind] ?? s.label}${s.max !== undefined ? `≤${s.max}` : loweringAsArray(s) ? '多张' : '≤1'}`).join('+')
        return `${m.modeId}:${desc}`
      })
    : []

  const segments: string[] = []
  if (ratios.length) {
    const shownRatios = ratios.slice(0, 6)
    const rendered = shownRatios.map((r) => `${r}${r === defaultRatioLabel ? '*' : ''}`).join(',')
    const overflow = ratios.length > shownRatios.length ? `,+${ratios.length - shownRatios.length}` : ''
    segments.push(`比例 ${rendered}${overflow}${pixelMapped ? '(像素档)' : ''}`)
  }
  if (durationSpec) segments.push(`时长 ${durationSpec}`)
  if (resolutions.length) {
    segments.push(`清晰度 ${resolutions.slice(0, 4).map((r) => `${r}${r === defaultRes ? '*' : ''}`).join(',')}`)
  }
  if (slotParts.length) segments.push(`参考 ${slotParts.join(',')}`)
  return segments.length ? `${modelHandleOf(entry)}：${segments.join(' | ')}` : ''
}

/**
 * 用户眼里这个模型叫什么：渲染层随这条消息一起给的 `displayName`（卡上 / 模型框 / 设置里同一个名字），
 * 没给就退回目录的 `label`，再没有才是 modelId。**id 永远不当名字**——找不到名字时括号里照样把 id 标成 id。
 */
function modelDisplayNameOf(context: Pick<LaneComposerContext, 'availableModels'>, vendor: string | null | undefined, modelId: string): string {
  const entry = (context.availableModels ?? []).find(item => item.modelId === modelId && (vendor === undefined || vendor === null || item.vendor === vendor))
  return entry?.displayName || entry?.label || modelId
}

/** 新装的人视频那两行：说清 Nomi 会怎么挑，和「没点名就别写」。 */
function starterDefaultLine(label: string, starter: LaneStarterDefault, context: Pick<LaneComposerContext, 'availableModels'>): string {
  const nameOf = ({ vendor, modelId, variantId }: LaneStarterDefault['short']): string => {
    const variant = variantId && (context.availableModels ?? []).find((item) => item.modelId === modelId && item.vendor === vendor)?.variants?.find((item) => item.id === variantId)?.label
    return [modelDisplayNameOf(context, vendor, modelId), variant].filter(Boolean).join(' ')
  }
  const long = starter.long ? `，更长的用 ${nameOf(starter.long)}` : ''
  return `${label}：自动。不超过 ${STARTER_SHORT_MAX_SECONDS} 秒用 ${nameOf(starter.short)}${long}，先按 ${starter.resolution}。用户没点名型号就不写 model、modeId、variantId，没说清晰度就不写 resolution，Nomi 按每条的时长填。`
}

/** 只有实时 resolver 的答案能声明缺省；目录增量 / 历史索引未读默认时不猜。 */
function formatDeclaredDefaults(defaults: LaneDeclaredDefaults | undefined, context: Pick<LaneComposerContext, 'availableModels'>): string[] {
  if (defaults === undefined) return []
  const lines = DEFAULT_LINE.map(([taskKind, label]) => {
    const declared = defaults[taskKind]
    if (declared?.starter) return starterDefaultLine(label, declared.starter, context)
    return declared
      ? `${label}：${modelDisplayNameOf(context, declared.vendor, declared.modelId)}（${modelHandleOf(declared)}——仅供工具参数）`
      : `${label}：没有能用的已保存默认（含「自动选」）。`
  })
  const seenHandles = new Set<string>()
  const specLines: string[] = []
  for (const [taskKind] of DEFAULT_LINE) {
    const declared = defaults[taskKind]
    if (!declared || declared.starter) continue
    const handle = modelHandleOf(declared)
    if (seenHandles.has(handle)) continue
    seenHandles.add(handle)
    const entry = (context.availableModels ?? []).find((item) => item.modelId === declared.modelId && item.vendor === declared.vendor)
    if (!entry) continue
    const brief = formatModelCapabilityBrief(entry)
    if (brief) specLines.push(brief)
  }
  return [
    '用户的默认模型状态：',
    ...lines,
    ...specLines,
    '用户没点名模型时用默认；无默认从可用目录里挑并在回话里用显示名告诉用户挑了谁；以用户点名的为准；默认做不了先在回话里说清为什么换。只说它的显示名，不要念括号里的完整名字。',
  ]
}

function clipAmbientField(value: unknown, maxChars = 64): string {
  const str = String(value ?? '').replace(/\s+/g, ' ').trim()
  return str.length > maxChars ? `${str.slice(0, maxChars - 1)}…` : str
}

// An explicit empty array is the user's ×, even if the corresponding canvas cards remain highlighted.
export function sentCanvasSelection({ target, contextSnapshot }: Pick<LaneComposerContext, 'target' | 'contextSnapshot'>) {
  const handles = contextSnapshot?.handles.filter(handle => handle.kind === 'canvasNode') ?? []
  if (target?.kind !== 'canvas' && !handles.length) return undefined
  const ids = new Set<string>(target?.kind === 'canvas'
    ? Array.isArray(target.nodeIds) ? target.nodeIds : []
    : handles.filter(handle => handle.intentRole === 'subject' || handle.intentRole === 'target').map(handle => handle.targetId))
  const subjects: CanvasResultSubject[] = []
  for (const { targetId, revision, intentRole, canvasResult } of handles) {
    if (target?.kind !== 'canvas' || intentRole !== 'subject' || !ids.has(targetId) || !isCanvasResult(canvasResult)) continue
    const { resultId, versionNo } = canvasResult
    subjects.push({ targetId, revision, canvasResult: { resultId, versionNo } })
  }
  return { ids, subjects }
}

// Both provider input and compaction must subtract exactly the rows they show.
export function formatLaneAmbientFocus(
  context: Pick<LaneComposerContext, 'target' | 'admissionSurface' | 'documentId' | 'contextSnapshot'>,
): string {
  const { target, documentId } = context
  const surface = context.admissionSurface ?? target?.kind
  const selectedCanvas = sentCanvasSelection(context)
  const snapshot = context.contextSnapshot
  const { text, listedHandles } = projectAgentContextSnapshot(selectedCanvas && snapshot ? {
    ...snapshot, handles: snapshot.handles.filter(handle => handle.kind !== 'canvasNode'
      || handle.intentRole !== 'subject' || selectedCanvas.ids.has(handle.targetId)),
  } : snapshot)
  const parts: string[] = []
  if (surface) parts.push(`surface=${clipAmbientField(surface, 32)}`)
  if (documentId) parts.push(`documentId=${clipAmbientField(documentId, 64)}`)

  function selected(label: string, ids: readonly string[] | undefined, covered?: ReadonlySet<string>) {
    if (!Array.isArray(ids)) return
    const missing = ids.filter(id => !covered?.has(id)).map(id => clipAmbientField(id)).filter(Boolean)
    if (missing.length) parts.push(`${label}=[${missing.join(',')}]`)
  }

  if (target?.kind === 'canvas' || target?.kind === 'timeline') {
    const covered = new Set<string>()
    for (const { kind, targetId, locator } of listedHandles) {
      if (target.kind === 'canvas') {
        if (kind === 'canvasNode') covered.add(targetId)
        if (locator?.type === 'canvasSelection') locator.nodeIds.forEach(id => covered.add(id))
      } else {
        if (kind === 'timelineClip') covered.add(targetId)
        if (locator?.type === 'clipSelection') locator.clipIds.forEach(id => covered.add(id))
      }
    }
    if (target.kind === 'canvas') {
      selected('selectedNodes', target.nodeIds, covered)
      selected('selectedGroups', target.groupIds)
      if (selectedCanvas?.subjects.length) parts.push(
        'Use the sent canvasResult.resultId for each versioned subject, even if currentResultId differs. If unavailable, ask the user to reselect it.',
      )
    } else selected('selectedClips', target.clipIds, covered)
  } else if (target?.kind === 'asset') {
    selected('selectedAssets', target.assetIds)
  } else if (target?.kind === 'canvas-result' && isCanvasResultId(target.resultId)) {
    parts.push(`selectedResult=${clipAmbientField(target.nodeId, 48)}/${clipAmbientField(target.resultId, 48)}`)
  } else if (target?.kind === 'document' && target.anchor && !listedHandles.some(handle =>
    handle.kind === 'document' && handle.targetId === target.documentId &&
    handle.locator?.type === 'documentAnchor' && isDeepStrictEqual(handle.locator.anchor, target.anchor)
  )) {
    parts.push(`documentAnchor=${clipAmbientField(target.anchor.kind, 32)}`)
  }
  const focus = parts.length ? `[Nomi active workspace focus] ${parts.join(' · ')}` : ''
  return [focus, text].filter(Boolean).join('\n\n')
}

/**
 * 画布上选中的图各在项目里哪个位置：助手想看就直接读，不用去找。只给路径，不发图本身。
 * 别的项目里的素材不给（读不到），也从不给绝对路径。
 */
export function formatSelectedPicturePaths(
  context: Pick<LaneComposerContext, 'target' | 'contextSnapshot'>,
  projectId: string,
  readNodes: () => readonly (ResultSource & Readonly<{ id: string }>)[],
): string {
  const selection = sentCanvasSelection(context)
  if (!selection?.ids.size) return ''
  const nodes = new Map(readNodes().map(node => [node.id, node]))
  const versions = new Map(selection.subjects.map(subject => [subject.targetId, subject.canvasResult.resultId]))
  const lines = [...selection.ids].flatMap(id => {
    const resultId = versions.get(id)
    const address = readLocalAssetAddress(findNodeResultUrl(nodes, resultId ? `${id}:${resultId}` : id))
    return address?.projectId === projectId && contentTypeFromPath(address.relativePath).startsWith('image/')
      ? [`${id}: ${address.relativePath}`] : []
  })
  return lines.length ? `[Pictures on the selected canvas cards — read a path to see it]\n${lines.join('\n')}` : ''
}

/** 当本轮输入省略 `availableModels` 时，从主进程目录源补齐只读视图（不写回转录）。 */
export function withResolvedLaneAvailableModels(
  context: LaneComposerContext,
  fallback?: () => readonly AgentModelEntry[],
): LaneComposerContext {
  if (context.availableModels !== undefined || !fallback) return context
  return { ...context, availableModels: fallback() }
}

/** A discovery index, not a second model contract. Full modes/slots stay behind the catalog read verb. */
export function formatLaneModelIndex(context: LaneComposerContext, defaults?: LaneDeclaredDefaults): string {
  const selected = context.model;
  const entries = (context.availableModels ?? []).filter(entry => entry.kind === 'image' || entry.kind === 'video');
  const lines: string[] = [];
  let kind = '';
  for (const entry of entries.slice().sort((a, b) => a.kind.localeCompare(b.kind) || a.modelId.localeCompare(b.modelId)
    || (a.vendor ?? '').localeCompare(b.vendor ?? ''))) {
    if (entry.kind !== kind) { kind = entry.kind; lines.push(`[${kind}]`); }
    const byResolution = new Map<string, string[]>();
    for (const mode of entry.modes) {
      const resolution = mode.params.find(param => param.key === 'resolution')?.options?.map(option => option.value).join(',') ?? '';
      const names = byResolution.get(resolution) ?? [];
      names.push(`${mode.modeId}${mode.modeId === entry.defaultModeId ? '*' : ''}`);
      byResolution.set(resolution, names);
    }
    const modes = [...byResolution].map(([resolution, names]) => `${names.join(',')}${resolution ? `[${resolution}]` : ''}`).join('/');
    const safeDisplay = entry.displayName?.replace(/[\r\n]+/g, ' ').trim();
    lines.push(`${modelHandleOf(entry)}: ${modes}${safeDisplay ? `（显示名：${safeDisplay}）` : ''}`);
  }
  const declaredLines = formatDeclaredDefaults(defaults, context);
  if (!lines.length && !selected && !declaredLines.length) return '';
  return [
    '可用模型索引（完整名字: modeId[resolution]（显示名：…）；* 是默认模式，逗号并列模式共用同一档位；add_shots、add_anchors、update_shots 的 model 原样抄「: 」前的完整名字）：',
    ...(selected ? [`text ${modelHandleOf({ modelId: selected.modelKey, vendor: selected.vendorKey })}（当前对话）`] : []),
    ...lines,
    ...MODEL_ANCHOR_GUIDANCE,
    `这里只列图片/视频任务。完整类别、参数、参考槽与各模式约束：${MODEL_CATALOG_READ_VERB}（可用 model 缩小）；使用未列参数或参考边前先查。不要猜档位或混用不同模式参数。对用户提到模型时只说显示名（索引里「显示名：」那一个），不要念完整名字。`,
    ...declaredLines,
  ].join('\n');
}

function identity(entry: AgentModelEntry): string { return JSON.stringify([entry.vendor, entry.modelId, entry.kind]) }

/** Pure adjacent-snapshot projection: reopening or projecting a message twice cannot consume its delta. */
export function formatLaneModelDelta(context: LaneComposerContext, previous?: LaneComposerContext): string {
  if (!previous || context.availableModels === undefined || previous.availableModels === undefined) return '';
  const before = new Map((previous.availableModels ?? []).map(entry => [identity(entry), JSON.stringify(entry)]));
  const after = new Map((context.availableModels ?? []).map(entry => [identity(entry), entry]));
  const changed = [...after].filter(([key, entry]) => before.get(key) !== JSON.stringify(entry)).map(([, entry]) => entry);
  const removed = (previous.availableModels ?? []).filter(entry => !after.has(identity(entry)));
  if (!changed.length && !removed.length) return '';
  return ['本回合模型目录变化（覆盖之前的同名条目；失效模型不可再用）：',
    ...(changed.length ? [formatLaneModelIndex({ ...context, availableModels: changed }),
      ...changed.filter(entry => entry.kind !== 'image' && entry.kind !== 'video').map(entry => `新增/更新 ${entry.kind} ${modelHandleOf(entry)}`)] : []),
    ...removed.map(entry => `失效 ${entry.kind} ${modelHandleOf(entry)}`),
  ].filter(Boolean).join('\n');
}
