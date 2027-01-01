import type { ProgressNarrationContext, RunLifecyclePhase } from '../../observability/narrate'
import type { TaskCancelRoute } from './taskCancelRoute'
import type { GenerationNodeKind } from './generationNodeKinds'
import type { BuiltinCategoryId, NodeRenderKind } from '../../project/projectCategories'
import type { GenerationNodeStatus as SharedGenerationNodeStatus } from '../../../../electron/shared/canvas/generationNodeStatus'
import type { CanvasPluginNodeState } from '../plugins/canvasPluginTypes'
import type { CanvasWorkflowTemplate } from '../plugins/canvasWorkflowTemplates'
import type { CanvasPreviewState } from '../../../../electron/shared/canvas/canvasMediaPreview'
import type { RecordedCost } from '../../../../electron/shared/contracts/vendorCharge'

export type { GenerationNodeKind } from './generationNodeKinds'

// recoverable：异步任务超时但上游可能仍在跑/已出片——可「重新拉取结果」找回，不是失败。
// 刻意独立于 error：① 不进红色错误桶误导用户 ② 批量/下游逻辑不把它当真失败传染。
export type GenerationNodeStatus = SharedGenerationNodeStatus

export type GenerationResultType = 'image' | 'video' | 'text' | 'audio' | 'model3d'

export type GenerationNodeTaskKind = 'text' | 'image' | 'video' | 'audio' | 'model3d' | 'workflow' | 'asset' | 'unknown'

/** 内置 5 分类 id（闭合）。真源在 `project/projectCategories.ts`；自定义顶层分类用任意字符串 id，故 CategoryId 放宽为 string。 */
export type { BuiltinCategoryId as BuiltinCanvasCategoryId } from '../../project/projectCategories'

export type CategoryId = string

/**
 * 按 kind 推断节点默认所属分类——kind→分类的唯一真相源。
 * 创建（默认画布/手动添加/agent 工具）与迁移（projectCategoryMigration）共用本函数；
 * 此前两处各持一份映射且互相矛盾（text 在迁移侧被判 null 删除），是「新建空白项目
 * 走 legacy 迁移并删默认节点」的根因（2026-06-13 审计 A4）。
 * - character → 'cast'（角色）
 * - scene / panorama / director / model3d → 'scene'（场景资产）
 * - 其余（image/video/keyframe/shot/output/text…）→ 'shots'（分镜）
 * prop/audio 无独占 kind，由各自创建流程显式指定，不在此推断。
 */
export function getDefaultCategoryForNodeKind(kind: GenerationNodeKind): BuiltinCategoryId {
  switch (kind) {
    case 'character':
      return 'cast'
    case 'scene':
    case 'panorama':
    case 'director':
    case 'model3d':
      return 'scene'
    case 'audio':
      return 'audio'
    default:
      return 'shots'
  }
}

/**
 * Phase E Task E11 — Complete provenance record for a generated asset.
 *
 * Recorded at generation time so a user can: (a) see WHY a node looks
 * the way it does (full prompt + params), (b) re-run with the same exact
 * configuration months later to reproduce, (c) compare V1 vs V2 of the
 * same shot. All fields optional for backward compatibility with legacy
 * v0.4.0 results that don't have provenance.
 */
export type GenerationProvenance = {
  provider?: string
  modelKey?: string
  modelVersion?: string
  prompt?: string
  negativePrompt?: string
  seed?: number
  params?: Record<string, unknown>
  vendorRequestId?: string
  /** 花了多少只问 `spentOf`，别自己读这一格。 */
  cost?: RecordedCost
  timestamp: number
  agentRunId?: string
}

export type GenerationNodeResult = {
  id: string
  /** Persistent version number within its node; assigned at the history entry boundary. */
  versionNo?: number
  type: GenerationResultType
  url?: string
  /** 画布上挂的独立小图（图片缩略 / 视频 poster）。永不等于 url：没有小图就不带，事实写在 previewState。 */
  thumbnailUrl?: string
  /** Old image-preview locators still used by saved references to this result. */
  referenceAliases?: string[]
  /**
   * 预览事实（落盘回执给的，见 electron/shared/canvas/canvasMediaPreview）：ready / source / missing。
   * 没有这一栏 = 未知（升级前的旧数据或只交了 URL 的入口），打开项目后 resultMediaBackfillBridge 补齐。
   */
  previewState?: CanvasPreviewState
  /** 原始 CDN URL（https://...）。url 是本地 nomi-local://，providerUrl 是 vendor 返回的公网地址。 */
  providerUrl?: string
  text?: string
  model?: string
  durationSeconds?: number
  taskId?: string
  taskKind?: GenerationNodeTaskKind
  assetId?: string
  assetRefId?: string
  settledCredits?: number
  settledUsd?: number
  /** 来历里那个点头价是「至少」这么多。 */
  priceAtLeast?: true
  remoteExpiresAt?: number
  /** 要了「返回尾帧」的视频才有：`url: null` = 这次没给；`cardId` = 已经落成哪张图片卡。 */
  lastFrame?: { url: string | null; cardId?: string }
  raw?: unknown
  createdAt: number
  /** Phase E E11: Complete provenance for reproducibility. */
  provenance?: GenerationProvenance
}

/**
 * 运行器这一侧知道的事实：走到哪一步、还活着、已等多久。只有运行器（含轮询那一圈）写，每次整份替换这一栏。
 * 这里**没有**百分比和供应商阶段：那是干活的一方才知道的事，轮询写不进来（2026-12-18 ComfyUI 百分比被轮询盖掉）。
 */
export type GenerationProgressHeartbeat = {
  phase: RunLifecyclePhase
  message?: string
  narrationContext?: ProgressNarrationContext
  updatedAt: number
}

/**
 * 干活的那一方报的事实：供应商（ComfyUI 的 ws、查询回包里的 progress）或本机处理自己报的阶段、百分比、第几步。
 * 只由它自己的通道写，每次整份替换这一栏；运行器的心跳碰不到它。
 */
export type GenerationProgressReport = {
  phase?: string
  percent?: number
  message?: string
  narrationContext?: ProgressNarrationContext
  updatedAt: number
}

/**
 * 一次运行（或一段本机处理）的进度。身份（运行号、任务号、取消路径）同一次运行里写过就一直在；
 * 心跳和报数是两栏，各归各的通道整份写，谁也覆盖不了谁。读的人只经 model/progressView 的 progressView。
 */
export type GenerationNodeProgress = {
  runId?: string
  taskId?: string
  taskKind?: GenerationNodeTaskKind
  /**
   * 这次在跑的是从这条样片出高清（样片号，和运行记录 attempt.draftTaskId 同一个值）。
   * 花钱的那条路在主进程准入前只占显示、不写记录，那一段只有进度认得出是出高清（runOwnOutcomes 每一帧都盖上）。
   */
  draftTaskId?: string
  /** 这次在跑的是「改一块」：照着改的那一版（和运行记录 attempt.editedFrom 同一个值）。 */
  editedFrom?: string
  /** 这次运行能怎么停：干活的一方在拿到回执 / 开始处理时声明（model/taskCancelRoute）。没有 = 没有真能停下上游的路。 */
  cancel?: TaskCancelRoute
  heartbeat?: GenerationProgressHeartbeat
  report?: GenerationProgressReport
  updatedAt: number
}

export type GenerationNodeRunStatus = Exclude<GenerationNodeStatus, 'idle'> | 'cancelled'

/**
 * 一次运行**实际发给的**是哪家供应商的哪个模型。运行开始那一刻从被执行的节点读出、随运行记录落盘，
 * 之后失败、找回都读这一份——失败属于「发出去的那一次」，不属于「节点现在选着谁」。
 * （2026-09-29：用户点了提示里的「切到另一家」，旧失败还挂在节点上，提示按新选的那家去点名，说它失败了。）
 * 旧记录没有这一栏：读不出是谁失败的，就不替它点名。
 */
export type GenerationNodeRunAttempt = {
  vendorKey: string
  modelKey: string
  /** 这次是从这条样片出高清（提交那一刻从请求的 draft_task_id 记下）；普通发送不带。 */
  draftTaskId?: string
  /** 出高清当次选择。旧记录没有这个字段，按样片规格的默认档读取。 */
  sampleFinalResolution?: string
  /** 这次是「改一块」：照着改的那一版（`resultIdentity`，点下去那一刻记下）；普通发送不带。 */
  editedFrom?: string
}

/**
 * 文本运行写着的字。写完之前一个字都不进正文，跟着这条运行记录存盘；写完（或停下、断掉）由
 * runner/textGenerationDocument 的 landWriting 并进当时的正文。并进去了就没有这一栏；还在 = 没换上，原文没动。
 */
export type TextWriting = {
  /** 已经收到的字。 */
  text: string
  /** 起跑时定好的落处：接在末尾 / 换掉整篇 / 换掉选的那段（位置跟着编辑走，字对不上就不换）。 */
  into: 'end' | 'whole' | { from: number; to: number; text: string }
  /** 起跑时的正文指纹：换掉整篇之前拿它问原文动过没有。 */
  before: string
  /** 写完了，但原文动过，没换上。没有 = 没写完。 */
  done?: true
}

export type GenerationNodeRunRecord = {
  id: string
  status: GenerationNodeRunStatus
  /** 这次运行发给谁（提交那一刻固定，见 GenerationNodeRunAttempt）。制作流程写的记录不带它。 */
  attempt?: GenerationNodeRunAttempt
  /** 运行所属项目（提交那一刻固定）。旧记录没有这一栏：由记录所在项目派生，派生不出即拒绝找回。 */
  projectId?: string
  taskId?: string
  taskKind?: GenerationNodeTaskKind
  assetId?: string
  assetRefId?: string
  progress?: GenerationNodeProgress
  resultId?: string
  /** Identities landed by this run, including versions the creator later deleted. */
  resultIds?: string[]
  /** Sealed atomically with this run's generated document, never ordinary editing. */
  textDocumentDigest?: string
  writing?: TextWriting
  /** 这次把原文换掉了：换之前的那一篇。落地时节点没开着，编辑器里没有撤销步，打开时靠它补。下一次运行起跑时清掉。 */
  replaced?: TiptapDocJson
  settledCredits?: number
  settledUsd?: number
  remoteExpiresAt?: number
  error?: string
  raw?: unknown
  startedAt: number
  updatedAt: number
  completedAt?: number
  durationSeconds?: number
}

/**
 * Phase C5: Tiptap document JSON for inline-editable `text`-kind node bodies.
 * Kept structurally loose so the canvas model doesn't couple to @tiptap types;
 * consumers cast to JSONContent at the editor boundary.
 */
export type TiptapDocJson = { type: 'doc'; content?: unknown[] }

export type GenerationCanvasNode = {
  id: string
  kind: GenerationNodeKind
  /** Optional host-owned plugin renderer identity; `kind` remains the closed semantic kind. */
  typeId?: string
  pluginState?: CanvasPluginNodeState
  title: string
  position: { x: number; y: number }
  size?: { width: number; height: number }
  prompt?: string
  references?: string[]
  result?: GenerationNodeResult
  history?: GenerationNodeResult[]
  /** Whether this node's result cards are currently laid out on the canvas. */
  resultStackOpen?: boolean
  /** 铺开时往哪边铺：在用户点开那一刻按可见画布定下、随项目存，之后平移 / 重开都不再变（不然节点滚出屏再滚回来，宫格会换边）。 */
  resultStackSide?: 'left' | 'right'
  /** 这个节点出过的最大版本号（删掉的也算）；新的一版 = 它 + 1，删了最新一版也不复用号。 */
  resultVersionMax?: number
  progress?: GenerationNodeProgress
  runs?: GenerationNodeRunRecord[]
  status?: GenerationNodeStatus
  error?: string
  meta?: Record<string, unknown> & {
    /** Original storyboard node fields explicitly edited on canvas; duration is excluded. */
    overriddenFields?: string[]
  }
  /**
   * Phase E: category this node belongs to within the project's directory tree.
   * Legacy v0.4 nodes have no value here; the project loader normalizes them
   * via projectCategoryMigration (E4). Optional for backward compat; after v0.6
   * normalization every node should have a categoryId.
   */
  categoryId?: CategoryId
  groupId?: string
  /**
   * E.2C-15 语义收窄：**仅用于跨分类独立副本**。
   * 当一个节点从 A 分类拖到 B 分类时，B 中的新副本 derivedFrom = A 节点 id。
   * 这是只读元数据，不做双向同步。
   * 同分类内"基于此重新生成"用 `regeneratedFrom` 字段，避免语义混淆。
   */
  derivedFrom?: string
  /**
   * E.2C-15 新增：同分类内"基于此节点重新生成变体"的关系。
   * 与 derivedFrom 不同，这是同分类血缘链（V1 → V2 → V3），UI 不显示"独立副本"角标。
   */
  regeneratedFrom?: string
  /**
   * E.2C-15 新增：分镜自动编号（所有分镜帧页面共用——'shots' 及自定义页；排除 cast/scene/prop/audio）。
   * 由 store / electron/shared/canvas/shotNumbering.ts 分配与维护，不依赖单一 'shots' 分类 id。
   */
  shotIndex?: number
  /**
   * E.2C-15 新增：节点渲染样式分发 key。
   * 决定 BaseGenerationNode 走哪个 render 组件（ShotFrameNode / CharacterCardNode 等）。
   * 新建节点时按 category.defaultNodeRenderKind 写入。可选，缺省时按 categoryId 推断。
   */
  renderKind?: NodeRenderKind
  /** Phase C5: rich-text document body for inline-editable `text` nodes (Tiptap JSON). */
  contentJson?: TiptapDocJson
}

export type NodeGroup = {
  id: string
  name: string
  categoryId: CategoryId
  nodeIds: string[]
  /** @deprecated 旧版自定义色（十六进制）。只为旧项目读盘兼容保留，不再进入渲染层——见 model/groupColor.ts。 */
  color?: string
  /** 用户在组工具条里亲手选的颜色（token 名）。没有 = 默认中性灰；只上边框和标题圆点。 */
  colorToken?: string
  /**
   * 框（Frame）的边界——**用户画出来的那个矩形**，2026-09-06 起是真相之一。
   * 画布渲染的框 = `union(frameBounds, 成员外接矩形 + padding)`：只长不缩，永不小于用户画的那个。
   * 几何算式的唯一 owner 是 `model/canvasFrameBounds.ts`；旧快照缺此字段的组在
   * `store/canvasSnapshotNormalizer.ts` 载入时按成员包围盒回填一次（幂等）。
   */
  frameBounds?: { x: number; y: number; w: number; h: number }
  /** 框头部那一句灰字说明（可空，画布上双击改）。旧快照无此字段 → optional。 */
  description?: string
  collapsed?: boolean
  /**
   * 组入参：连到这个组上的来源节点。**只是声明**——真边仍是普通 node→node 边（见 model/groupInputLinks.ts）。
   * 作用是让「以后新进组的成员自动补一根同款边」有据可依。旧快照无此字段 → optional。
   */
  inputLinks?: { sourceNodeId: string; mode?: GenerationCanvasEdgeMode }[]
  /**
   * 组出参：把这个组作为输入源的目标节点。每个当前/未来成员各物化一条 member→target 真边。
   * 旧快照无此字段 → optional。
   */
  outputLinks?: { targetNodeId: string }[]
  /**
   * P4 S5 分镜组幂等章：多镜产物落画布时打的操作 id（materializationOperationId）。作用同节点上的
   * 同名 meta——崩溃/重开项目补落时，先按此章找已建的分镜组复用，绝不重复建组（§3.4「组也打章」）。
   * 只有语义多镜物化通道会写；用户手动建组 / 旧快照无此字段 → optional。
   */
  materializationOperationId?: string
  createdAt: number
  updatedAt: number
}

export type GenerationCanvasEdge = {
  id: string
  source: string
  target: string
  mode?: GenerationCanvasEdgeMode
  /** Explicit destination parameter identity, independent of the reference semantic. */
  targetParamKey?: string
  /**
   * 落入同一 target 的放入顺序（0,1,2…）。数组参考槽（image_ref，characterIndexed）按它对应
   * prompt 的 character1..N；保住「谁是 character1」。建边时由 connectNodes 按「该 target 现有边数」
   * 赋递增值（全模式单调，全局插入序）。显示(resolveReferenceSlots)与生成(resolveGenerationReferences)
   * 都按 order 排序落槽——同一真相源、顺序稳定，杜绝「显示读 meta、生成读边」分裂（audit 2026-06-16 §1d）。
   * 旧快照无此字段：排序退化为保持原数组序（与历史行为一致），故 optional、向后兼容。
   */
  order?: number
  /**
   * 溯源：这条边是由哪个组的输入或输出声明物化出来的（见 model/groupInputLinks.ts）。
   * 只用于**撤边时不误伤手工边**——成员移出组时只撤 viaGroupId 命中的那些。
   * 手动连的边恒无此字段。不参与任何读边/落槽逻辑。
   */
  viaGroupId?: string
}

export type GenerationCanvasEdgeMode =
  | 'reference'
  | 'first_frame'
  | 'last_frame'
  | 'style_ref'
  | 'character_ref'
  | 'composition_ref'

export type GenerationCanvasSnapshot = {
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  /** S5-b-0:选区是会话态——工具视图(readSnapshot)带,持久化视图(readDocumentSnapshot)不带。 */
  selectedNodeIds?: string[]
  groups: NodeGroup[]
  /** User-authored local workflow templates; optional for pre-plugin projects. */
  workflowTemplates?: CanvasWorkflowTemplate[]
}
