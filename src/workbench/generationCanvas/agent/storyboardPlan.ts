import { autoReferenceFromCanvas, upgradeShotReferenceUrls } from '../../creation/storyboard/exec/storyboardAutoReference'
import { resolveFrameModel } from '../../creation/storyboard/shotRow/shotRowModel'
import { shotReferenceMetaPatch } from '../../creation/storyboard/shotRow/shotReferenceSlots'
import type { ArchetypeMode, ArchetypeReferenceSlotKind } from '../../../../electron/shared/modelArchetypes/types'
import { SLOT_ACCEPTS } from '../../../../electron/shared/modelArchetypes/anchorPolicy'
import { archetypeForMeta } from '../../../../electron/shared/canvas/edgeAdmission'
import { plannedModelSurface } from '../../../../electron/shared/canvas/plannedNodeMeta'
import { storyboardDefaultForTask, type AgentModelEntry, type StoryboardDefaultChoice } from './availableModels'
import { peekGenerationRecommendations } from '../../../config/modelCatalogCache'
import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import type { BuiltinCanvasCategoryId, GenerationCanvasEdgeMode, GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { GenerationQueueEntry } from '../runner/generationQueueStore'
import { storyboardFrameStampId, storyboardShotStampId } from './materializationStamp'
import { DEFAULT_IMAGE_SECONDS } from '../model/buildClipFromGenerationNode'
import i18n from '../../../i18n'
import {
  anchorCarriesOwnMaterial,
  buildAnchorSheetPrompt,
  compileShotOutbound,
  isVisualAnchor,
} from './storyboardPromptCompiler'
import { landedSeconds, resolveFrameParams, resolveShotParams, shotModeControls, withDefaultStoryboardAspect } from './storyboardShotScope'
import { storyboardProjectAspect } from './storyboardProfiles'

import { LEGACY_OMITTED_SHOT_KIND, planModelChoiceOf, type PlanAnchor, type PlanModelChoice, type PlanShot, type StoryboardPlan } from '../../../../electron/shared/storyboard/storyboardPlan'
import { openingGeneratedFrame, shotFrameById } from '../../../../electron/shared/storyboard/shotFrames'
import { isLegacySingleKeyframeShot, resolveShotModeFromInputs } from '../../../../electron/shared/storyboard/shotFrameResolver'
import { placeShotInputs } from '../../../../electron/shared/storyboard/shotInputPlacement'
import { stableShotId } from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { anchorKindToNodeKind } from '../../../../electron/shared/visualAnchorKind'
export type { PlanAnchorKind, StoryboardProfile, PromptSegmentRange, PlanAnchor, PlanModelChoice, PlanReferenceBinding, PlanShot, StoryboardPlan } from '../../../../electron/shared/storyboard/storyboardPlan'

/**
 * Blank starter rows for a newly-created project or storyboard design. These rows
 * carry no authored story content; they only make the first storyboard editing
 * surface reachable before the user (or Agent) supplies the actual prompts.
 * New plans default to the project aspect ratio (16:9 unless overridden by the caller).
 */
export function createEmptyStoryboardPlan(defaultAspectRatio?: string, explicit = false): StoryboardPlan {
  return withDefaultStoryboardAspect({
    title: '',
    anchors: [],
    shots: [1, 2].map((index) => ({
      index,
      shotId: `shot-${index}`,
      shotKind: 'video' as const,
      durationSec: 5,
      anchorIds: [],
      prompt: '',
    })),
  }, storyboardProjectAspect(defaultAspectRatio, explicit))
}

export function isEmptyStoryboardPlan(plan: StoryboardPlan): boolean {
  return plan.title.trim() === ''
    && plan.anchors.length === 0
    && plan.shots.length === 2
    && plan.shots.every((shot, index) => (
      shot.index === index + 1
      && shot.prompt.trim() === ''
      && shot.anchorIds.length === 0
    ))
}

/**
 * 还是那份没人动过的起手式：每一格都和 `createEmptyStoryboardPlan` 刚发出来时一样（画幅除外——写的人会跟着它走）。
 * 助手写分镜时落进它，不另起一份；他放过任何一样（字、素材、模型、时长……以后新加的字段也算）就是他的东西，原样留着。
 */
export function isUntouchedStarterPlan(plan: StoryboardPlan): boolean {
  const { aspectRatio: _aspect, ...fresh } = createEmptyStoryboardPlan()
  const same = (value: object, blank: object): boolean => Object.entries(value)
    .every(([key, held]) => held === undefined || JSON.stringify(held) === JSON.stringify((blank as Record<string, unknown>)[key]))
  const { shots, aspectRatio: _chosen, ...rest } = plan
  return shots.length === fresh.shots.length && same(rest, fresh) && shots.every((shot, index) => same(shot, fresh.shots[index]))
}

/**
 * 该镜计入合计/顺播/时间轴的**有效时长**（秒）——图片镜的停留语义唯一换算点。
 * 图片镜：durationSec>0 用它，否则回落 `DEFAULT_IMAGE_SECONDS`（旧 planner 对图片镜吐 0 的向后兼容）；
 * 视频镜：这个模型真会发的那一档（`landedSeconds`）。方案卡合计、场组头小结、行角标全走这里（P1 单一真相源）。
 */
export function effectiveShotDurationSec(shot: PlanShot): number {
  if ((shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND) === 'image') {
    return Number.isFinite(shot.durationSec) && shot.durationSec > 0 ? shot.durationSec : DEFAULT_IMAGE_SECONDS
  }
  return Number.isFinite(shot.durationSec) && shot.durationSec > 0 ? landedSeconds(shotModeControls(shot), shot.durationSec) : 0
}

// ── 落画布转换器：StoryboardPlan → create_canvas_nodes 参数（纯函数，可单测）──

/** create_canvas_nodes 节点参数（镜像 canvasTools.plannedNodeSchema 的渲染层用子集）。 */
export type PlanCreatedNode = PlanModelChoice & {
  clientId: string
  kind: string
  title: string
  prompt: string
  modelAuto?: true
  params?: Record<string, unknown>
  /** Structured provenance/shot-language metadata. applyCanvasToolCall maps this to node.meta. */
  metadata?: Record<string, unknown>
  /** 参考卡身份（角色/场景/道具锚）：落画布写进 node.meta.referenceSheet → 永不占镜头编号（shotNumbering）。 */
  referenceSheet?: true
  /** 身份 DNA（W2 圣经 static 层）：落画布写进 node.meta.staticFeatures → 身份轴对照基准、冻结门可显示。 */
  staticFeatures?: string
  /** 服装/配饰/状态（W2 圣经 dynamic 层）：落画布写进 node.meta.dynamicFeatures → 允许跨镜变、不进身份匹配。 */
  dynamicFeatures?: string
  /**
   * 图片+视频分镜的首帧图身份：落画布写进 node.meta.storyboardKeyframe → 创建时不自动领号
   * （shotNumbering 跳过），随后由落地层把所属视频的镜号写回（与手动「转视频」桥共号同语义）。
   * 否则 18 镜落出 1..36 交错编号，角标与「镜头 N」标题对不上（A2 类编号错位）。
   */
  storyboardKeyframe?: true
}

type PlanCreatedEdge = {
  sourceClientId: string
  targetClientId: string
  mode?: GenerationCanvasEdgeMode
  /** @ token 在提示词中的首次出现序，投影到画布边的唯一参考顺序。 */
  order?: number
}

export type PlanCreateNodesArgs = {
  summary: string
  nodes: PlanCreatedNode[]
  edges: PlanCreatedEdge[]
  /**
   * 前 anchorCount 个 node 是参考卡（角色/场景/道具，按构造序先 push），其余是镜头。
   * 落画布时交给 layoutStoryboardNodes 做「参考行在上 + 镜头折行网格」布局——道具锚 kind=image
   * 与镜头 image 无法靠 kind 区分，故由域层用计数显式给出角色边界。
   */
  anchorCount: number
  /**
   * 整批强制落进同一分类（用户拍板：一个分镜方案的角色/场景/镜头落在一起）。
   * 不设则按 kind 各归各类（cast/scene/shots）——agent 直接建卡仍走 kind 默认。
   * 设 'shots'：角色/场景与镜头同处「分镜」视图，参考边同屏可见可连、谁没生成一眼看到，
   * 且不破坏编号（character/scene kind 不参与 shotIndex，见 model/shotNumbering.ts）。
   */
  groupCategoryId?: BuiltinCanvasCategoryId
  /** Script provenance copied into the storyboard artifact and attach binding. */
  sourceScriptArtifactId?: string
  sourceScriptVersion?: number
  sourceScriptHash?: string
}

export type StoryboardPlanToArgsOptions = {
  /** 定妆卡/场景卡默认图片模型（偏好 GPT Image 2，通用解析）；调用方传入，不在此硬编码目录。 */
  defaultImageModelKey?: string
  /** 默认图片模型的供应商 key（与 key 成对，构成身份唯一键）。 */
  defaultImageModelVendor?: string
  /** 定妆卡（纯文生）默认模式 id；调用方传入。 */
  defaultImageModeId?: string
  /** （图片）图生图模式 id：保留给定妆卡变体等场景；调用方传入。 */
  defaultImageRefModeId?: string
  defaultImageVariantId?: string
  defaultImageAuto?: true
  /** 镜头默认视频模型（用户没在编辑器为该镜选模型时兜底，通用解析偏好 Seedance）；调用方传入。 */
  defaultVideoModelKey?: string
  /** 默认视频模型的供应商 key（与 key 成对，构成身份唯一键）。 */
  defaultVideoModelVendor?: string
  /** 镜头默认视频模式 id（优先带 image_ref/first_frame 槽的 i2v，定妆卡参考才喂得进）；调用方传入。 */
  defaultVideoModeId?: string
  defaultVideoVariantId?: string
  defaultVideoStarterResolution?: StarterVideoResolution
  defaultVideoAuto?: true
  /** 模型清单：有的模型只有目录行上才记着是哪个档案，光凭名字认不出收几张图。 */
  modelEntries?: ReadonlyMap<string, AgentModelEntry>
  /** Stable id used to make a production materialization retry converge on existing nodes. */
  materializationOperationId?: string
  /** Creation resource provenance used to trace canvas nodes back to their source. */
  creationDocumentId?: string
  storyboardDesignId?: string
}

/**
 * 该镜的稳定绑定 id（落画布写进 node.meta.shotId）——分镜表按它把行绑回画布节点
 * （B：行状态/结果/重跑全从「designId × shotId」的节点 derive）。定义住分镜主体身份的唯一 owner。
 */
export { stableShotId }

function shotClientId(shot: PlanShot): string {
  return stableShotId(shot)
}

export function shotFrameClientId(shot: PlanShot, frameId: string): string {
  return storyboardFrameStampId(stableShotId(shot), frameId)
}

function storyboardShotMetadata(
  plan: StoryboardPlan,
  shot: PlanShot,
  materializationOperationId?: string,
  materializationClientId?: string,
  creationDocumentId?: string,
  storyboardDesignId?: string,
): Record<string, unknown> {
  const metadata: Record<string, unknown> = { shotId: stableShotId(shot) }
  if (creationDocumentId) metadata.creationDocumentId = creationDocumentId
  if (storyboardDesignId) metadata.storyboardDesignId = storyboardDesignId
  if (materializationOperationId && materializationClientId) {
    metadata.materializationOperationId = materializationOperationId
    metadata.materializationClientId = materializationClientId
  }
  if (typeof plan.sourceScriptArtifactId === 'string' && plan.sourceScriptArtifactId.trim()) {
    metadata.sourceScriptArtifactId = plan.sourceScriptArtifactId.trim()
  }
  if (typeof plan.sourceScriptVersion === 'number' && Number.isInteger(plan.sourceScriptVersion) && plan.sourceScriptVersion > 0) {
    metadata.sourceScriptVersion = plan.sourceScriptVersion
  }
  if (typeof plan.sourceScriptHash === 'string' && plan.sourceScriptHash.trim()) {
    metadata.sourceScriptHash = plan.sourceScriptHash.trim()
  }
  if (typeof shot.ffDesc === 'string' && shot.ffDesc.trim()) metadata.ffDesc = shot.ffDesc.trim()
  if (typeof shot.motionDesc === 'string' && shot.motionDesc.trim()) metadata.motionDesc = shot.motionDesc.trim()
  if (typeof shot.lfDesc === 'string' && shot.lfDesc.trim()) metadata.lfDesc = shot.lfDesc.trim()
  if (shot.variationType) metadata.variationType = shot.variationType
  if (typeof shot.camIdx === 'number' && Number.isInteger(shot.camIdx) && shot.camIdx >= 0) metadata.camIdx = shot.camIdx
  if (shot.continuity !== undefined) metadata.continuity = shot.continuity
  return metadata
}

/** Match each new row's actual task and duration with the same host recommendation. */
export function defaultModelOf(options: StoryboardPlanToArgsOptions, kind: 'image' | 'video', wantsReference = false, parameters: Record<string, unknown> = {}): StoryboardDefaultChoice {
  const recommendations = peekGenerationRecommendations()
  if (options.modelEntries && recommendations) {
    const task = kind === 'image' ? (wantsReference ? 'image_edit' : 'text_to_image') : (wantsReference ? 'image_to_video' : 'text_to_video')
    return storyboardDefaultForTask([...new Set(options.modelEntries.values())], task, parameters, recommendations)
  }
  if (!recommendations && (kind === 'image' ? options.defaultImageAuto : options.defaultVideoAuto)) return {}
  return kind === 'image'
    ? { modelKey: options.defaultImageModelKey, modelVendor: options.defaultImageModelVendor, modeId: wantsReference ? options.defaultImageRefModeId ?? options.defaultImageModeId : options.defaultImageModeId, variantId: options.defaultImageVariantId, modelAuto: options.defaultImageAuto }
    : { modelKey: options.defaultVideoModelKey, modelVendor: options.defaultVideoModelVendor, modeId: options.defaultVideoModeId, variantId: options.defaultVideoVariantId, modelAuto: options.defaultVideoAuto, starterResolution: options.defaultVideoStarterResolution }
}

export function hasReferenceBindings(row: { referenceBindings?: Record<string, readonly unknown[]> }): boolean {
  return Object.entries(row.referenceBindings ?? {}).some(([slot, bindings]) => bindings.length > 0 && SLOT_ACCEPTS[slot as ArchetypeReferenceSlotKind]?.includes('image'))
}

export function shotDefaultModel(shot: PlanShot, options: StoryboardPlanToArgsOptions): StoryboardDefaultChoice {
  const kind = (shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND) === 'image' ? 'image' : 'video'
  return defaultModelOf(options, kind, hasReferenceBindings(shot) || Boolean(shot.frames?.length), { duration: shot.durationSec })
}

function automaticFields(row: PlanModelChoice, fallback: StoryboardDefaultChoice): { modelAuto?: true } {
  return !row.modelKey && fallback.modelAuto ? { modelAuto: true } : {}
}

function starterParameters(row: PlanModelChoice, fallback: StoryboardDefaultChoice): Record<string, unknown> {
  return !row.modelKey && fallback.starterResolution ? { resolution: fallback.starterResolution } : {}
}

/**
 * 这一行（参考卡 / 镜头 / 首帧图）落到画布上用哪个模型：自己选过就**整份**用自己的（模型、供应商、方式、档位），
 * 没选就整份用默认模型那一家。两份不许混搭——行上残留的供应商或档位是给别的模型记的，配到默认模型上就是
 * 「选 A 家发去 B 家」（2026-09-21 同类扫描）；默认模型的方式也不套到自己选的模型上。
 */
export function landedModelOf(row: PlanModelChoice | undefined, fallback: PlanModelChoice): PlanModelChoice {
  if (row?.modelKey) return planModelChoiceOf(row)
  return planModelChoiceOf({ ...fallback, modeId: row?.modeId || fallback.modeId })
}

/** 视觉锚 → 定妆卡/场景卡节点（clientId = anchor.id）。整方案落画布与单锚按需 materialize（B）共用。 */
function buildAnchorCardNode(anchor: PlanAnchor, options: StoryboardPlanToArgsOptions): PlanCreatedNode {
  const fallback = defaultModelOf(options, 'image')
  return {
    clientId: anchor.id,
    kind: anchorKindToNodeKind(anchor.kind),
    title: anchor.name,
    prompt: buildAnchorSheetPrompt(anchor),
    // 参考卡永不占镜号（道具锚 kind=image 落 shots 分类，不标记会吃掉「镜头 1/2」，R13 抓出）。
    referenceSheet: true,
    // W2 圣经：static/dynamic 落画布写进 node.meta（passthrough 自动持久化）→ 身份轴基准 + 冻结门可显示。
    // 提示词正文就是 description（buildAnchorSheetPrompt）；static/dynamic 只留在 meta，不追加进提示词（框里看不到的字不发）。
    ...(anchor.staticFeatures && anchor.staticFeatures.trim() ? { staticFeatures: anchor.staticFeatures.trim() } : {}),
    ...(anchor.dynamicFeatures && anchor.dynamicFeatures.trim() ? { dynamicFeatures: anchor.dynamicFeatures.trim() } : {}),
    metadata: {
      // 锚绑定 id（B）：分镜表按「designId × anchorId」把参考卡绑回画布节点（重生成/锁定/反查都靠它）。
      anchorId: anchor.id,
      ...(options.materializationOperationId ? {
        materializationOperationId: options.materializationOperationId,
        materializationClientId: anchor.id,
      } : {}),
      ...(options.creationDocumentId ? { creationDocumentId: options.creationDocumentId } : {}),
      ...(options.storyboardDesignId ? { storyboardDesignId: options.storyboardDesignId } : {}),
    },
    ...landedModelOf(anchor, fallback),
    ...automaticFields(anchor, fallback),
    ...(anchor.params ? { params: anchor.params } : {}),
  }
}

/** 单镜建行选项（B 单行 materialize）：已建过的依赖节点传真实 id 复用，不重建。 */
export type StoryboardShotRowArgsOptions = StoryboardPlanToArgsOptions & {
  /** 已建过的首帧图节点（图片+视频镜）：真实节点 id，复用不重建。 */
  existingKeyframeNodeId?: string
  /** 已建过的多画面生成节点（frameId → 真实节点 id），复用不重建。 */
  existingFrameNodeIds?: Readonly<Record<string, string>>
  /** 这一镜选出来的方式：带哪几张画面、各进哪格照它算（`shotLandingMode` / 分镜行的同一份）。 */
  mode?: ArchetypeMode | null
}

/**
 * 这一镜落到画布上那个模型（自己选的，没选就是默认模型）这次按哪种方式发。
 * 默认模型带的方式不是他选的，不当成手选：放了什么就按什么挑。
 */
export function shotLandingMode(shot: PlanShot, options: StoryboardPlanToArgsOptions): ArchetypeMode | null {
  const { modelKey, modelVendor, variantId } = landedModelOf(shot, shotDefaultModel(shot, options))
  if (!modelKey) return null
  const listed = options.modelEntries && plannedModelSurface({ modelKey, modelVendor, variantId }, options.modelEntries)?.archetype
  const archetype = listed ?? archetypeForMeta({ modelKey, modelVendor, archetype: { variantId } })
  return resolveShotModeFromInputs(archetype, { ...shot, modelKey, modelVendor, variantId }).mode
}

function buildShotFrameNode(
  plan: StoryboardPlan,
  shot: PlanShot,
  frameId: string,
  options: StoryboardShotRowArgsOptions,
): PlanCreatedNode | null {
  const frame = shotFrameById(shot, frameId)
  if (!frame || frame.source.kind !== 'generate') return null
  const fallback = defaultModelOf(options, 'image', hasReferenceBindings(frame.source))
  const { modeId: frameModeId, mode: frameMode } = resolveFrameModel(shot, frameId, fallback)
  const outbound = compileShotOutbound(shot, { kind: 'frame', frameId })
  const clientId = shotFrameClientId(shot, frameId)
  return {
    clientId,
    kind: 'image',
    title: i18n.t('generationCommon.agentRuntime.shotKeyframeTitle', { index: shot.index }),
    prompt: outbound.prompt,
    storyboardKeyframe: true,
    ...landedModelOf({ ...frame.source, ...(frameModeId ? { modeId: frameModeId } : {}) }, fallback),
    ...automaticFields(frame.source, fallback),
    params: { ...starterParameters(frame.source, fallback), ...resolveFrameParams(plan, shot, frameId) },
    metadata: {
      ...storyboardShotMetadata(plan, shot, options.materializationOperationId, clientId, options.creationDocumentId, options.storyboardDesignId),
      storyboardFrameId: frame.id,
      ...shotReferenceMetaPatch(frameMode, outbound.referenceBindings, true),
    },
  }
}

/**
 * 一镜 → 节点+边（不含锚卡节点本身）。整方案转换与单行 materialize（B）共用的唯一构造器：
 * - 图片镜头 → image 节点（无 duration、绑图片模型）；视频镜头 → video 节点（带 duration、绑视频模型）。
 * - 0 帧与旧 1-首帧镜头严格保持原有节点与边结构一字不差；
 * - 多画面镜头只为当前模型**包含且待生成**的画面建图节点，按语义（首尾或有序）连边。
 */
function buildShotRowNodes(
  plan: StoryboardPlan,
  shot: PlanShot,
  options: StoryboardShotRowArgsOptions,
): { nodes: PlanCreatedNode[]; edges: PlanCreatedEdge[] } {
  const nodes: PlanCreatedNode[] = []
  const edges: PlanCreatedEdge[] = []
  const id = shotClientId(shot)
  const kind = shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND
  const isImageShot = kind === 'image'
  const frames = isImageShot ? [] : (shot.frames ?? [])
  // 只为这次会发的待生成画面建图节点、连边；「这次不发」的不建、不连，免得它出了图又被带出去。
  const { pictures } = placeShotInputs(shot, options.mode)
  const legacySingle = isLegacySingleKeyframeShot(shot)
  const openingFrame = openingGeneratedFrame(shot)
  const edgeFrameIds = new Set<string>()
  for (const { frame, slot, position } of pictures) {
    if (frame.source.kind !== 'generate') continue
    const existingId = options.existingFrameNodeIds?.[frame.id]
      ?? (openingFrame?.id === frame.id ? options.existingKeyframeNodeId : undefined)
    if (!existingId) {
      const frameNode = buildShotFrameNode(plan, shot, frame.id, options)
      if (frameNode) nodes.push(frameNode)
    }
    edgeFrameIds.add(frame.id)
    // 落进参考图格的按参考连、带上镜内顺序；旧 1-首帧镜头一直是首帧边，保持不变。
    const named = slot === 'first_frame' || slot === 'last_frame' ? slot : legacySingle ? 'first_frame' : null
    edges.push({
      sourceClientId: existingId || shotFrameClientId(shot, frame.id),
      targetClientId: id,
      ...(named ? { mode: named } : { mode: 'reference', order: position }),
    })
  }

  const outbound = compileShotOutbound(shot, 'shot', { mode: options.mode, edgeFrameIds })
  const fallback = shotDefaultModel(shot, options)
  nodes.push({
    clientId: id,
    kind,
    title: i18n.t('generationCommon.agentRuntime.shotTitle', { index: shot.index }),
    prompt: outbound.prompt,
    ...landedModelOf(shot, fallback),
    ...automaticFields(shot, fallback),
    params: {
      ...starterParameters(shot, fallback),
      ...resolveShotParams(plan, shot),
      ...(!isImageShot && Number.isFinite(shot.durationSec) ? { duration: shot.durationSec } : {}),
    },
    metadata: {
      ...storyboardShotMetadata(
        plan,
        shot,
        options.materializationOperationId,
        storyboardShotStampId(id, kind),
        options.creationDocumentId,
        options.storyboardDesignId,
      ),
      ...(isImageShot ? { imageDurationSec: effectiveShotDurationSec(shot) } : {}),
      // 0 帧与旧 1-首帧镜头建节点时不带参考（随后的投影写），保持老项目落出来的节点一字不差。
      ...(options.mode && frames.length > 0 && !legacySingle ? shotReferenceMetaPatch(options.mode, outbound.referenceBindings) : {}),
      ...(outbound.frameOrder && !legacySingle ? { storyboardFrameOrder: outbound.frameOrder } : {}),
    },
  })
  return { nodes, edges }
}

/** 该镜落到节点上的最终提示词——行编辑写回节点（B sync）与建节点同一渲染。 */
export function renderShotNodePrompt(plan: StoryboardPlan, shot: PlanShot): string {
  return compileShotOutbound(shot, 'shot').prompt
}

/** 该镜首帧图节点的最终提示词（keyframe.prompt > ffDesc > shot.prompt）。 */
export function renderShotKeyframePrompt(plan: StoryboardPlan, shot: PlanShot): string {
  return compileShotOutbound(shot, 'keyframe').prompt
}

/**
 * 确认后：把方案转成 create_canvas_nodes 参数，照常走 applyCanvasToolCall 落画布
 * （复用现有建节点+连边+依赖波次「参考层先生成」，零重写）。
 * - 视觉锚（character/scene/prop）→ 卡片节点；旧的文本锚不建节点，字也不发。
 * - 每镜经 buildShotRowNodes（与单行 materialize 同一构造器，P1 无并行版）。
 * 现役调用方：MCP production.materialize-storyboard（整方案落画布）与引导 tour；
 * 分镜表的行内/批量生成走 storyboardShotToCreateNodesArgs 按需建行。
 */
export function storyboardPlanToCreateNodesArgs(
  plan: StoryboardPlan,
  options: StoryboardPlanToArgsOptions = {},
): PlanCreateNodesArgs {
  return prepareStoryboardPlanMaterialization(plan, options).args
}

/** Keep the normalized plan with its create payload so the subsequent projection uses the same prompt and bindings. */
export function prepareStoryboardPlanMaterialization(
  plan: StoryboardPlan,
  options: StoryboardPlanToArgsOptions = {},
  nodesOnCanvas: GenerationCanvasNode[] = [],
  queueEntries: readonly GenerationQueueEntry[] = [],
) {
  plan = autoReferenceFromCanvas(plan, options.storyboardDesignId ?? '', nodesOnCanvas, queueEntries, { image: defaultModelOf(options, 'image'), video: defaultModelOf(options, 'video') })
  const nodes: PlanCreatedNode[] = []
  const edges: PlanCreatedEdge[] = []

  // 视觉锚 → 定妆卡/场景卡节点。prompt 用「卡片大图」构造器：多视图+多变体集中一张图、整张喂参考（用户拍板）。
  for (const anchor of plan.anchors) {
    if (!isVisualAnchor(anchor) || anchorCarriesOwnMaterial(anchor)) continue
    nodes.push(buildAnchorCardNode(anchor, options))
  }

  // 锚已全部 push 完，此刻节点数 = 参考卡数（镜头随后 push）→ 落画布布局的角色边界。
  const anchorCount = nodes.length

  // 镜头 → image/video 节点 + 定妆卡参考边。按 shot.index 排序后再建节点（审计 A5 防御）：
  // 布局按数组顺序排格子，若 LLM 把镜头乱序吐出来，画布空间顺序就会与镜头编号错位。钉死「数组序=镜序」。
  const orderedShots = [...plan.shots].sort((a, b) => a.index - b.index)
  for (const shot of orderedShots) {
    const resolvedShot = upgradeShotReferenceUrls(shot, nodesOnCanvas)
    const row = buildShotRowNodes(plan, resolvedShot, { ...options, mode: shotLandingMode(resolvedShot, options) })
    nodes.push(...row.nodes)
    edges.push(...row.edges)
  }

  // 整批落「分镜」分类：角色/场景与镜头同处一个视图，参考边同屏可见可连（用户拍板 A）。
  const candidateSourceScriptVersion = plan.sourceScriptVersion
  const sourceScriptVersion = typeof candidateSourceScriptVersion === 'number'
    && Number.isInteger(candidateSourceScriptVersion)
    && candidateSourceScriptVersion > 0
    ? candidateSourceScriptVersion
    : undefined
  const args: PlanCreateNodesArgs = {
    summary: plan.title.trim() || '分镜方案',
    nodes,
    edges,
    anchorCount,
    groupCategoryId: 'shots',
    ...(plan.sourceScriptArtifactId?.trim() ? { sourceScriptArtifactId: plan.sourceScriptArtifactId.trim() } : {}),
    ...(sourceScriptVersion !== undefined ? { sourceScriptVersion } : {}),
    ...(plan.sourceScriptHash?.trim() ? { sourceScriptHash: plan.sourceScriptHash.trim() } : {}),
  }
  return { plan, args }
}

/**
 * 单行 materialize（分镜表 v5 B）：把**一镜**转成 create_canvas_nodes 参数——只建这一镜自己（图片+视频镜
 * 按需带首帧图节点）。**不再顺手建它引用的定妆卡**：定妆卡不再喂给任何镜，没有理由因为生成一镜而多出一张卡。
 * 与整方案转换共用同一构造器（buildShotRowNodes）。
 */
export function storyboardShotToCreateNodesArgs(
  plan: StoryboardPlan,
  shot: PlanShot,
  options: StoryboardShotRowArgsOptions = {},
): PlanCreateNodesArgs {
  const row = buildShotRowNodes(plan, shot, options)
  return {
    summary: `${plan.title.trim() || '分镜方案'} · shot-${shot.index}`,
    nodes: row.nodes,
    edges: row.edges,
    anchorCount: 0,
    groupCategoryId: 'shots',
  }
}

/** 单帧「生成图片」materialize：只建这一张生成画面的图节点，不建视频或其他画面节点。 */
export function storyboardShotFrameToCreateNodesArgs(
  plan: StoryboardPlan,
  shot: PlanShot,
  frameId: string,
  options: StoryboardShotRowArgsOptions = {},
): PlanCreateNodesArgs | null {
  const frameNode = buildShotFrameNode(plan, shot, frameId, options)
  if (!frameNode) return null
  return {
    summary: `${plan.title.trim() || '分镜方案'} · shot-${shot.index} · ${frameId}`,
    nodes: [frameNode],
    edges: [],
    anchorCount: 0,
    groupCategoryId: 'shots',
  }
}

/**
 * 单锚 materialize（B3 参考卡就地生成）：把一张视觉锚转成 create_canvas_nodes 参数。
 * 文本锚（仅提示词）不建节点 → null（调用方按钮态就不该出现，这里兜底防误调）。
 */
export function storyboardAnchorToCreateNodesArgs(
  plan: StoryboardPlan,
  anchor: PlanAnchor,
  options: StoryboardPlanToArgsOptions = {},
): PlanCreateNodesArgs | null {
  if (!isVisualAnchor(anchor)) return null
  return {
    summary: `${plan.title.trim() || '分镜方案'} · ${anchor.name || anchor.id}`,
    nodes: [buildAnchorCardNode(anchor, options)],
    edges: [],
    anchorCount: 1,
    groupCategoryId: 'shots',
  }
}
