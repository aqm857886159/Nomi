import { peekVendorPreferenceOrder } from '../../../common/useVendorPreference'
import { projectReferenceWave } from './storyboardReferencePlan'
import { ignoredShotAnchors, type IgnoredAnchor } from '../../../generationCanvas/agent/storyboardAnchorPolicy'
import { isGenerationNodeBusy, isGenerationNodeQueued } from '../../../generationCanvas/components/canvasProductionScope'
import { progressViewOf } from '../../../generationCanvas/model/progressView'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import type { ArchetypeMode, ArchetypeReferenceSlot } from '../../../../../electron/shared/modelArchetypes/types'
import type { ModelOption } from '../../../../config/models'
import { defaultChoiceForShot, type StoryboardDefaultModels } from '../shotRow/useStoryboardDefaultModel'
import type { PlanAnchor, PlanShot, StoryboardPlan } from '../../../../../electron/shared/storyboard/storyboardPlan'
import { stableShotId } from '../../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { hasOpeningGeneratedFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { resolveShotFramesForModel } from '../../../../../electron/shared/storyboard/shotFrameResolver'
import { isVisualAnchor } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { isAnchorFrozen } from '../../../../../electron/shared/canvas/anchorBible'
import { resultUrl } from '../../../../../electron/shared/canvas/canvasReferenceUrl'
import { hasUsableResult, storyboardRowScopeItem } from '../../../generationCanvas/runner/generationScopeFacts'
import { classifyGenerationScope } from '../../../../../electron/shared/agentCapabilities/generationShotScope'
import { missingRequiredSlots, referencedVisualAnchors, resolveShotArchetypeMode, shotBindsAnchor, shotModelChoice, effectiveStoryboardModelOption } from '../shotRow/shotRowModel'
import { findAnchorNode, findShotFrameNode, findShotKeyframeNode, findShotNode, reservedFrameIdsByShot, storedAnchorImage } from './storyboardNodeBinding'

/**
 * 分镜行的**执行态 derive 层**（纯函数，v5 B）：行状态不是存的，是从「plan × 画布节点」推出来的
 * ——生成中/已生成/失败读绑定节点，等参考卡/缺必填读 plan×锚节点，锁定读节点 frozen 标记
 * （与参考卡定妆同一把锁、同一个 meta 键，anchorBible 单源）。
 * 组头/标题/footer 的计数全从同一份 derive 来（F2：禁静态快照）。
 */

/**
 * 行状态词表（本表格投影的唯一 owner）：
 * - ready            未生成，点「生成」即可跑（画面格 = 常驻生成按钮）；
 * - waiting-reference 缺的输入会由先出的参考卡补齐，和卡一起进批量；
 * - missing-required 该行模型必填参考无来源（红态；不进批量）；
 * - generating       本体或首帧图节点在排队/生成（进度覆盖）；
 * - failed           生成真的失败了（节点 `status === 'error'`；红边 + 人话错误；重试要重新花钱、计入「未生成」批量）；
 * - recoverable      本地轮询超时但**任务已提交、钱已花、上游多半已出片**（节点 `status === 'recoverable'`）：
 *                    中性态，只给免费的「重新拉取结果」（query 不是 generate）；**绝不**进批量——
 *                    进了批量就是把一次已付费的生成再付一次钱（画布 NodeRecoverableReport 同一语义）；
 * - done             有可用结果（画面格 = 结果图 + 悬停浮条）；
 * - locked           已定妆（结果满意，不进批量不被重跑；同画布定妆）。
 */
export const SHOT_ROW_STATUSES = ['ready', 'anchor-ignored', 'waiting-reference', 'missing-required', 'generating', 'failed', 'recoverable', 'done', 'locked'] as const
export type ShotRowStatus = (typeof SHOT_ROW_STATUSES)[number]

/** 单张画面的执行态（派生自 `ShotRowStatus`，停在原格展示进度、结果或失败原因与单独重试）。 */
export type ShotFrameExecState = {
  status: Extract<ShotRowStatus, 'ready' | 'generating' | 'done' | 'failed' | 'recoverable'>
  nodeId: string | null
  /** 画面条缩略图显示用（缩略图优先；只给界面看，不进参考/发送）。 */
  displayUrl: string | null
  progressPercent: number | null
  errorMessage: string | null
  /** 只在排队、还没轮到（`status` 仍是 `generating`）。 */
  queued?: boolean
}

export type ShotRowExec = {
  reservedFrameIds?: ReadonlySet<string>
  status: ShotRowStatus
  /** 该行绑定的画布节点（未 materialize 则 null）。 */
  node: GenerationCanvasNode | null
  /** 图片+视频镜的首帧图节点。 */
  keyframeNode: GenerationCanvasNode | null
  /** 每一张画面各自的执行态（frameId → 状态/缩略图/错误原因）。 */
  frameStates?: Readonly<Record<string, ShotFrameExecState>>
  /** 当前模型包含、尚未出图的待生成画面张数（用于页脚「先出画面再出视频」计数）。 */
  pendingFrameCount?: number
  /**
   * 处于「可找回」态的那个节点（本体或首帧图）。免费找回按钮要拿它的 id 调
   * `recoverNodeResult`——它可能是首帧图节点，所以不能让消费方拿 `node` 猜。
   */
  recoverableNode: GenerationCanvasNode | null
  /** The failed step may be the prerequisite keyframe. */
  failedNode: GenerationCanvasNode | null
  ignoredAnchors: IgnoredAnchor[]
  /**
   * 预演后仍然没有来源的必填槽。画面格、批量排除、场组头计数、
   * **参考列的红格**都读这一份——参考列不再自己拿「必填 + 没绑定」另判一遍（0.22.0 误报）。
   */
  missingSlots: ArchetypeReferenceSlot[]
  waitingFor?: PlanAnchor
  /**
   * 参考已变（v5 §v3-3）：本行产物生成时用的参考图版本（吃参考节点的 meta.refSnapshot，
   * 提交时由 runner 打戳）与锚节点**当前** result 不一致的锚。done 态才亮
   * （locked=用户定稿不闹；重跑本就会用新图）。亮标+「用新图重跑」，绝不自动跑。
   */
  changedRefs: PlanAnchor[]
  /** 已生成态的可显结果（缩略图优先；只给界面显示用，绝不拿去当参考图发送）。 */
  displayUrl: string | null
  /** 生成中的进度（0-100；无 percent 回报时 null，仅显示转圈文案）。 */
  progressPercent: number | null
  progressMessage: string | null
  errorMessage: string | null
  locked: boolean
  /** 这一行忙着的那几步全在排队、还没有一步在跑（`status` 仍是 `generating`）。 */
  queued?: boolean
  queuedNodeId?: string
}

function isNodeFailed(node: GenerationCanvasNode | null): boolean {
  return node?.status === 'error'
}

/**
 * 可找回 ≠ 失败：任务已提交、钱已扣、上游多半已出片，只是本地轮询超时没接住。
 * 曾经这里和 `isNodeFailed` 折成一条，于是分镜表把它画成红色「生成失败」并放进批量重跑——
 * 一次点击就是把已经付过的钱再付一遍（2026-09-06 验收：10 镜 × $0.34272 = $3.43 重复扣费）。
 */
function isNodeRecoverable(node: GenerationCanvasNode | null): boolean {
  return node?.status === 'recoverable'
}

function resultDisplayUrl(node: GenerationCanvasNode | null): string | null {
  const url = node?.result?.thumbnailUrl || node?.result?.url
  return typeof url === 'string' && url ? url : null
}

/**
 * 「这一镜拍完没有」的唯一判断（分镜表场组头、分镜表底栏、助手面板共用）：
 * - 绑定的主节点（按当前 `shot.shotKind` 绑定，整版从图改成视频后旧图不在 `exec.node` 里、不算）有可用成品即算拍完；
 * - 正在重出、重出失败、结果待找回时只要老成品还在，已完成数不倒退；
 * - 未挂画布节点的合成行（测试）按 `done` / `locked` 或已有 `displayUrl` 判定。
 */
export function isShotRowCompleted(exec: Pick<ShotRowExec, 'status' | 'node' | 'displayUrl'>): boolean {
  if (exec.node) return hasUsableResult(exec.node)
  return exec.status === 'done' || exec.status === 'locked' || Boolean(exec.displayUrl)
}

function deriveShotFrameStates(
  shot: PlanShot,
  designId: string,
  nodes: readonly GenerationCanvasNode[],
  mode: ArchetypeMode | null,
): {
  frameStates: Record<string, ShotFrameExecState>
  includedFrameNodes: GenerationCanvasNode[]
  pendingFrameCount: number
} {
  const frameStates: Record<string, ShotFrameExecState> = {}
  const includedFrameNodes: GenerationCanvasNode[] = []
  let pendingFrameCount = 0
  const display = resolveShotFramesForModel(shot, { mode })
  for (const item of display.items) {
    if (item.frame.source.kind !== 'generate') {
      const url = item.frame.source.binding.url || null
      frameStates[item.frame.id] = { status: url ? 'done' : 'ready', nodeId: null, displayUrl: url, progressPercent: null, errorMessage: null }
      continue
    }
    const frameNode = findShotFrameNode(nodes, designId, shot, item.frame.id)
    const frameActive = isGenerationNodeBusy(frameNode ?? undefined)
    const frameFailed = !frameActive && isNodeFailed(frameNode)
    const frameRecoverable = !frameActive && !frameFailed && isNodeRecoverable(frameNode)
    const frameDone = Boolean(frameNode && hasUsableResult(frameNode))
    const framePercent = frameActive ? progressViewOf(frameNode)?.percent : undefined
    frameStates[item.frame.id] = {
      status: frameActive ? 'generating' : frameFailed ? 'failed' : frameRecoverable ? 'recoverable' : frameDone ? 'done' : 'ready',
      nodeId: frameNode?.id ?? null,
      displayUrl: resultDisplayUrl(frameNode),
      progressPercent: typeof framePercent === 'number' && Number.isFinite(framePercent) ? Math.max(0, Math.min(100, framePercent)) : null,
      errorMessage: frameFailed || frameRecoverable ? frameNode?.error || null : null,
      ...(isGenerationNodeQueued(frameNode) ? { queued: true } : {}),
    }
    if (item.included) {
      if (frameNode) includedFrameNodes.push(frameNode)
      if (!frameDone) pendingFrameCount += 1
    }
  }
  return { frameStates, includedFrameNodes, pendingFrameCount }
}

function changedShotRefs(
  plan: StoryboardPlan,
  shot: PlanShot,
  designId: string,
  nodes: readonly GenerationCanvasNode[],
  refConsumer: GenerationCanvasNode | null,
): PlanAnchor[] {
  const rawSnapshot = (refConsumer?.meta as Record<string, unknown> | undefined)?.refSnapshot
  const snapshot = rawSnapshot && typeof rawSnapshot === 'object' && !Array.isArray(rawSnapshot)
    ? (rawSnapshot as Record<string, unknown>)
    : null
  if (!snapshot) return []
  const changed: PlanAnchor[] = []
  for (const anchor of referencedVisualAnchors(shot, plan.anchors)) {
    const anchorNode = findAnchorNode(nodes, designId, anchor)
    const currentResultId = anchorNode?.result?.id
    const usedResultId = anchorNode ? snapshot[anchorNode.id] : undefined
    if (
      typeof usedResultId === 'string' && usedResultId
      && typeof currentResultId === 'string' && currentResultId
      && currentResultId !== usedResultId
    ) {
      changed.push(anchor)
    }
  }
  return changed
}

type ShotRowInput = {
  plan: StoryboardPlan
  shot: PlanShot
  designId: string
  nodes: readonly GenerationCanvasNode[]
  /** 该行当前解析的档案模式（shotRowModel.resolveShotArchetypeMode；默认模型 → null）。 */
  mode: ArchetypeMode | null
  referenceWave?: () => ReturnType<typeof projectReferenceWave>
}

function requiredInputs(input: ShotRowInput, settled: boolean): Pick<ShotRowExec, 'missingSlots' | 'waitingFor'> {
  const { mode, plan, shot } = input
  const missingSlots = missingRequiredSlots(mode, shot)
  if (!mode || !missingSlots.length || settled || !plan.anchors.length) return { missingSlots }
  const wave = input.referenceWave?.() ?? projectReferenceWave({ ...plan, shots: [shot] }, deriveAnchorCardRuntimes(input), new Set(), {})
  const waitingFor = wave.firstRequiredCard(shot, mode)
  return waitingFor ? { missingSlots: [], waitingFor } : { missingSlots }
}

function idleStatus(inputs: Pick<ShotRowExec, 'missingSlots' | 'waitingFor' | 'ignoredAnchors'>): ShotRowStatus {
  if (inputs.missingSlots.length) return 'missing-required'
  if (inputs.waitingFor) return 'waiting-reference'
  return inputs.ignoredAnchors.length ? 'anchor-ignored' : 'ready'
}

export function deriveShotRowExec(input: ShotRowInput): ShotRowExec {
  const { plan, shot, designId, nodes, mode } = input
  const node = findShotNode(nodes, designId, shot)
  const keyframeEnabled = hasOpeningGeneratedFrame(shot)
  const keyframeNode = keyframeEnabled ? findShotKeyframeNode(nodes, designId, shot) : null

  const frames = shot.shotKind === 'image' ? [] : (shot.frames ?? [])
  const { frameStates, includedFrameNodes, pendingFrameCount } = frames.length > 0
    ? deriveShotFrameStates(shot, designId, nodes, mode)
    : { frameStates: {}, includedFrameNodes: [], pendingFrameCount: 0 }
  const activeFrameNode = includedFrameNodes.find((frame) => isGenerationNodeBusy(frame)) ?? (keyframeNode && isGenerationNodeBusy(keyframeNode) ? keyframeNode : null)
  const failedFrameNode = includedFrameNodes.find(isNodeFailed) ?? (isNodeFailed(keyframeNode) ? keyframeNode : null)
  const recoverableFrameNode = includedFrameNodes.find(isNodeRecoverable) ?? (isNodeRecoverable(keyframeNode) ? keyframeNode : null)

  // 这一行参考列里摆着、当前模式却用不上的参考图（逐张点名）。
  const ignoredAnchors = ignoredShotAnchors(plan, shot, mode)

  const locked = Boolean(node && isAnchorFrozen(node) && hasUsableResult(node))
  const generating = isGenerationNodeBusy(node ?? undefined) || Boolean(activeFrameNode)
  const activeNodes = [node, keyframeNode, ...includedFrameNodes].filter((each): each is GenerationCanvasNode => Boolean(each) && isGenerationNodeBusy(each ?? undefined))
  const queued = activeNodes.length > 0 && activeNodes.every(isGenerationNodeQueued)
  // 画面排在视频前面发，挪队时先挪还没出的画面。
  const queuedNodeId = queued ? (activeNodes.find((each) => each !== node) ?? activeNodes[0])!.id : undefined
  const failedNode = isNodeFailed(node) ? node : failedFrameNode
  const recoverableNode = isNodeRecoverable(node) ? node : recoverableFrameNode
  const done = Boolean(node && hasUsableResult(node))

  const inputs = requiredInputs(input, done || generating || Boolean(recoverableNode) || hasUsableResult(keyframeNode))

  // 真失败排在可找回之前：两个节点一个 error 一个 recoverable 时，红态才是那一行的真相
  // （error 那一步没出片，重跑它才是唯一出路）。
  const status: ShotRowStatus = generating
    ? 'generating'
    : failedNode
      ? 'failed'
      : recoverableNode
        ? 'recoverable'
        : locked
          ? 'locked'
          : done
            ? 'done'
            : idleStatus({ ...inputs, ignoredAnchors })

  const changedRefs = status === 'done'
    ? changedShotRefs(plan, shot, designId, nodes, keyframeNode ?? node)
    : []

  const activeNode = isGenerationNodeBusy(node ?? undefined) ? node : activeFrameNode
  const activeProgress = progressViewOf(activeNode)
  const percent = activeProgress?.percent
  return {
    status,
    node,
    keyframeNode,
    ...(frames.length > 0 ? { frameStates, pendingFrameCount } : {}),
    recoverableNode,
    failedNode,
    ignoredAnchors,
    ...inputs,
    changedRefs,
    displayUrl: resultDisplayUrl(node),
    progressPercent: typeof percent === 'number' && Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null,
    progressMessage: activeProgress?.message || null,
    errorMessage: failedNode?.error || null,
    locked,
    ...(queued ? { queued, queuedNodeId } : {}),
  }
}

/**
 * 左侧视频预览列的执行态投影：视频列只说视频自己有没有在出、有没有失败。
 * 某张画面在生成或失败时，只画在那一格缩略图和单框里，不把左侧视频框染红、变灰或叠出第二套错误与重试。
 */
export function videoVisualExec(
  shot: Pick<PlanShot, 'shotKind' | 'frames'>,
  exec: ShotRowExec,
): ShotRowExec {
  if (shot.shotKind === 'image' || !(shot.frames && shot.frames.length > 0)) return exec
  const videoGenerating = isGenerationNodeBusy(exec.node ?? undefined)
  const videoFailed = !videoGenerating && isNodeFailed(exec.node)
  const videoRecoverable = !videoGenerating && !videoFailed && isNodeRecoverable(exec.node)
  const videoDone = Boolean(exec.node && hasUsableResult(exec.node))
  const frameOnlyState = (exec.status === 'generating' && !videoGenerating)
    || (exec.status === 'failed' && !videoFailed)
    || (exec.status === 'recoverable' && !videoRecoverable)
  if (!frameOnlyState) return exec
  const status: ShotRowStatus = exec.locked
    ? 'locked'
    : videoDone
      ? 'done'
      : idleStatus(exec)
  return {
    ...exec,
    status,
    keyframeNode: null,
    failedNode: null,
    recoverableNode: null,
    progressPercent: null,
    progressMessage: null,
    errorMessage: null,
    queued: false,
  }
}

/**
 * **没有方案的行**——Run 落地的画布节点（Agent 分镜的唯一账本）。状态只从节点本身推：
 * 没有锚可等、没有必填参考可缺、没有首帧图可连。`external` 是 Run 那边对这一镜的看法
 * （占位三态：主进程调度器在跑 / 上游拒了），只在节点自己还没结果时补位——节点一旦有结果，
 * 它说了算。状态词表与方案行**同一份**（SHOT_ROW_STATUSES），不另立第二套。
 */
export function deriveNodeRowExec(
  node: GenerationCanvasNode,
  external?: { generating?: boolean; failedMessage?: string | null },
): ShotRowExec {
  const done = hasUsableResult(node)
  const locked = Boolean(isAnchorFrozen(node) && done)
  const generating = isGenerationNodeBusy(node ?? undefined) || (!done && external?.generating === true)
  const failedNode = isNodeFailed(node) ? node : null
  const externallyFailed = !failedNode && !done && external?.failedMessage !== undefined && external.failedMessage !== null
  const recoverableNode = isNodeRecoverable(node) ? node : null
  const status: ShotRowStatus = generating
    ? 'generating'
    : failedNode || externallyFailed
      ? 'failed'
      : recoverableNode
        ? 'recoverable'
        : locked
          ? 'locked'
          : done
            ? 'done'
            : 'ready'
  const activeProgress = isGenerationNodeBusy(node ?? undefined) ? progressViewOf(node) : undefined
  const percent = activeProgress?.percent
  return {
    status,
    node,
    keyframeNode: null,
    recoverableNode,
    failedNode,
    ignoredAnchors: [],
    missingSlots: [],
    changedRefs: [],
    displayUrl: resultDisplayUrl(node),
    progressPercent: typeof percent === 'number' && Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null,
    progressMessage: activeProgress?.message || null,
    errorMessage: failedNode?.error || (externallyFailed ? external?.failedMessage ?? null : null),
    locked,
    ...(isGenerationNodeQueued(node) ? { queued: true } : {}),
  }
}

// ── 表级 derive：每行 runtime（行渲染/批量/计数全吃这一份，F2 禁静态快照）──

export type StoryboardRowRuntime = {
  shot: PlanShot
  /** 该行解析出的档案模式（画面格红态/参考区/画幅胶囊与执行判定同源）。 */
  mode: ArchetypeMode | null
  exec: ShotRowExec
}

/** 整表 derive（编辑器每次渲染算一遍；行组件、组头小结、footer、批量判定共用）。 */
export function deriveStoryboardRowRuntimes(input: {
  plan: StoryboardPlan
  designId: string
  imageModelOptions: readonly ModelOption[]
  videoModelOptions: readonly ModelOption[]
  nodes: readonly GenerationCanvasNode[]
  /** 没选模型、也还没落过画布的镜头会用哪个模型（`useStoryboardDefaultModel` / `loadStoryboardDefaultModels`）。 */
  defaultModels?: StoryboardDefaultModels
  past?: readonly { before: StoryboardPlan }[]
}): StoryboardRowRuntime[] {
  const { plan, designId, imageModelOptions, videoModelOptions, nodes, defaultModels } = input
  const reserved = reservedFrameIdsByShot(designId, nodes, input.past)
  // 只有缺必填槽时才预演，整张表共用一份，行本身仍持有真实方案。
  let wave: ReturnType<typeof projectReferenceWave> | undefined
  const choice = (option?: ModelOption | null) => option ? { modelKey: option.modelKey ?? option.value, modelVendor: option.vendor } : {}
  const referenceWave = () => wave ??= projectReferenceWave(plan, deriveAnchorCardRuntimes(input), new Set(), {
    image: choice(defaultModels?.image), video: choice(defaultModels?.video), landing: defaultModels?.landing,
  })
  return plan.shots.map((shot) => {
    const kind = shot.shotKind === 'image' ? 'image' : 'video'
    const options = kind === 'image' ? imageModelOptions : videoModelOptions
    const node = findShotNode(nodes, designId, shot)
    // 与模型框回显、报价和执行落地同一个判定口（modeForInputs 单一主人）。
    const modelChoice = shotModelChoice(shot, node, defaultChoiceForShot(shot, defaultModels))
    const modelOption = effectiveStoryboardModelOption(options, modelChoice, peekVendorPreferenceOrder())
    const mode = resolveShotArchetypeMode(modelOption, { ...shot, ...modelChoice })?.mode ?? null
    const exec = deriveShotRowExec({ plan, shot, designId, nodes, mode, referenceWave })
    const ids = reserved.get(stableShotId(shot))
    if (ids) exec.reservedFrameIds = ids
    return { shot, mode, exec }
  })
}

// ── 参考卡（锚）执行态：节点投影（B3 图卡）。刻意**无独立状态词表**——卡面语义全是
// node.status（generating/failed）+ frozen（锁）+ result（有无图）既有 owner 的投影，
// 「N 镜在等它 / 被 N 镜引用」从行 derive 聚合（同一份，F2）。──

export type AnchorCardRuntime = {
  anchor: PlanAnchor
  node: GenerationCanvasNode | null
  /** 视觉锚才生成图；文本锚（仅提示词）恒 false → 文字卡。 */
  visual: boolean
  /** 给界面显示用的预览地址（缩略图优先，避免列表/卡片解码原图）；绝不拿去当参考图。 */
  displayUrl: string | null
  /** 当参考图绑定与 @ 引用用的身份地址（原图优先，来自 `canvasReferenceUrl.resultUrl`）。 */
  referenceUrl: string | null
  generating: boolean
  /** 只在排队、还没轮到（`generating` 同时为真）。 */
  queued?: boolean
  failed: boolean
  /** 同行状态的 `recoverable`：已付费、上游多半已出片，只给免费的「重新拉取结果」，绝不当失败重跑。 */
  recoverable: boolean
  errorMessage: string | null
  progressPercent: number | null
  locked: boolean
  /** 行上参考列里摆着这张锚的绑定的镜数（只数看得见的绑定，不数 anchorIds）。 */
  referencedByCount: number
}

export function deriveAnchorCardRuntimes(input: {
  plan: StoryboardPlan
  designId: string
  projectId?: string | null | undefined
  nodes: readonly GenerationCanvasNode[]
}): AnchorCardRuntime[] {
  const { plan, designId, nodes } = input
  return plan.anchors.map((anchor) => {
    const visual = isVisualAnchor(anchor)
    const node = visual ? findAnchorNode(nodes, designId, anchor) : null
    const generating = isGenerationNodeBusy(node ?? undefined)
    const failed = !generating && isNodeFailed(node)
    const recoverable = !generating && !failed && isNodeRecoverable(node)
    const percent = progressViewOf(node)?.percent
    const staticImage = !node && visual ? storedAnchorImage(anchor, input.projectId) : null
    return {
      anchor,
      node,
      visual,
      displayUrl: node ? resultDisplayUrl(node) : staticImage,
      referenceUrl: node ? (resultUrl(node.result) || null) : staticImage,
      generating,
      ...(isGenerationNodeQueued(node) ? { queued: true } : {}),
      failed,
      recoverable,
      errorMessage: failed || recoverable ? node?.error || null : null,
      progressPercent: generating && typeof percent === 'number' && Number.isFinite(percent)
        ? Math.max(0, Math.min(100, percent))
        : null,
      locked: Boolean(node && isAnchorFrozen(node) && hasUsableResult(node)),
      referencedByCount: plan.shots.filter((shot) => shotBindsAnchor(shot, anchor.id)).length,
    }
  })
}

// ── 批量（footer 主按钮）与计数：与行状态同一份 derive（F2 禁静态快照）──

export type StoryboardRowWithExec = { shot: PlanShot; exec: ShotRowExec }

type StoryboardBatchView<T extends StoryboardRowWithExec = StoryboardRowRuntime> = {
  /** 进批次的行（含先出卡和失败重试；镜序）。**不含 recoverable**——那一批已经付过钱了。 */
  runnable: T[]
  /** 不进批次的原因分桶（footer 写明原因）。 */
  excluded: {
    missingRequired: number
    locked: number
    generating: number
    queued: number
    /**
     * 可找回：**永远**不进批量。这一镜已经付过钱了，批量走的是 `confirmAndRunPlan`（新开一份付费出价 +
     * 重新提交），把它算进「未生成」就是让用户一键重复付费。它的出路是行内那枚免费的「重新拉取结果」。
     */
    recoverable: number
  }
  /** 按状态计数（底栏/批量进度用同一份）。 */
  countByStatus: Record<ShotRowStatus, number>
}

export function deriveStoryboardBatch<T extends StoryboardRowWithExec>(
  rows: readonly T[],
): StoryboardBatchView<T> {
  const countByStatus = Object.fromEntries(SHOT_ROW_STATUSES.map((status) => [status, 0])) as Record<ShotRowStatus, number>
  const view: StoryboardBatchView<T> = {
    runnable: [],
    excluded: { missingRequired: 0, locked: 0, generating: 0, queued: 0, recoverable: 0 },
    countByStatus,
  }
  // 谁进批次由共用主人的 storyboard-batch 意图定（可找回的已付费、不进；生成中 / 缺必填参考 / 已出图 / 定了妆的不进）；这里只按原因分桶计数。
  const scope = classifyGenerationScope('storyboard-batch', rows.map((row, index) => storyboardRowScopeItem(String(index), row.exec.status)))
  rows.forEach((row, index) => {
    countByStatus[row.exec.status] += 1
    const decided = scope[index]
    if (decided.state === 'checked') {
      view.runnable.push(row)
      return
    }
    switch (decided.reason) {
      case 'generating':
        view.excluded[row.exec.queued ? 'queued' : 'generating'] += 1
        break
      case 'recoverable':
        view.excluded.recoverable += 1
        break
      case 'missing-required':
        view.excluded.missingRequired += 1
        break
      case 'frozen':
        view.excluded.locked += 1
        break
    }
  })
  return view
}

/** 先出卡的镜头进批量，不能和被排除的镜头共用后缀。 */
export function batchProgressText({ excluded, countByStatus }: StoryboardBatchView<StoryboardRowWithExec>, t: (key: string, options?: { count: number }) => string): string {
  const reasons = ([
    ['storyboardEditor.footer.reasonMissing', excluded.missingRequired],
    ['storyboardEditor.footer.reasonGenerating', excluded.generating],
    ['storyboardEditor.footer.reasonQueued', excluded.queued],
    ['storyboardEditor.footer.reasonRecoverable', excluded.recoverable],
    ['storyboardEditor.footer.reasonFrozen', excluded.locked],
  ] as const).filter(([, count]) => count > 0).map(([key, count]) => t(key, { count }))
  const waiting = countByStatus['waiting-reference']
  const separator = t('storyboardEditor.footer.reasonSeparator')
  return [
    waiting ? t('storyboardEditor.footer.waitingReference', { count: waiting }) : '',
    reasons.length ? reasons.join(separator) + t('storyboardEditor.footer.excludedSuffix') : '',
  ].filter(Boolean).join(' · ')
}
