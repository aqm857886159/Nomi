import type React from 'react'
import type { ModelOption } from '../../../config/models'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { EditStoryboardPlan } from '../../generationCanvas/agent/storyboardPlanEdits'
import type { AnchorCardRuntime, StoryboardRowRuntime } from './exec/storyboardRowStatus'
import type { ShotVariant } from './shotRow/shotVariants'
import type { NomiEditorOwner } from '../../common/useNomiRichTextEditor'

/** 方案的 owner 读口（store 的 subscribe / getSnapshot）：每一行的提示词框从它读这一镜此刻的提示词。 */
export type StoryboardPlanSource = Pick<NomiEditorOwner<StoryboardPlan | null>, 'subscribe' | 'getSnapshot'>

export type StoryboardShotTableProps = {
  /** 正式编辑器在滚动区外留出一行。独立预览按普通文流排列。 */
  selectionHost?: HTMLElement | null
  pendingActions?: ReadonlySet<string>
  plan: StoryboardPlan
  /** 提示词框出生时读真值的地方。设计实验室交 `fixedEditorOwner(方案)`。 */
  planSource: StoryboardPlanSource
  projectId?: string | null
  /** 行执行 runtime（与 plan.shots 同序；exec/storyboardRowStatus 单源 derive）。 */
  rows: StoryboardRowRuntime[]
  /** C1：参考卡 runtime（供行级 @ 候选）。缺省 = 不开 @ 面板。 */
  anchorCards?: AnchorCardRuntime[]
  imageModelOptions: ModelOption[]
  videoModelOptions: ModelOption[]
  /** 提示词为空的镜号（validatePlan 的 empty-shot-prompt 投影，行红边用）。 */
  emptyPromptShots: Set<number>
  /**
   * 执行计划的行内警示（返工 7 / D1）：键 = `stableShotId`，值 = 已渲染好的短句 + 完整理由。
   * 表与行都不认识引擎（不 import planResolver）——句子在编辑器用 `strategyText` 渲染好再传下来。
   */
  durationWarnings?: ReadonlyMap<string, { kind: 'overflow' | 'underflow'; text: string; detail: string }> | undefined
  /** 唯一写口：只收「怎么改」。上面的 `plan` 是画面用的，不拿它算要写回去的内容。 */
  onChange: EditStoryboardPlan
  /** The resident Agent receives the same stable storyboard reference as the row selection UI. */
  onStoryboardShotSelect?: (shot: StoryboardPlan['shots'][number]) => void
  /** 行内「生成」（画面格常驻按钮 / 失败重试）。 */
  onRevealAnchor?: (anchorId: string) => void
  onGenerateRow: (runtime: StoryboardRowRuntime) => void
  /** 单张画面「生成图片 / 重试」：只出这一张，不连带视频。 */
  onGenerateFrameRow?: ((runtime: StoryboardRowRuntime, frameId: string) => void) | undefined
  /** 选中工具栏第一颗「生成」：只生成当前勾选的可执行镜头。 */
  onGenerateSelected?: ((runtimes: StoryboardRowRuntime[]) => void) | undefined
  /** 浮条 ↻ 原地重生成。 */
  onRegenerateRow: (runtime: StoryboardRowRuntime) => void
  /**
   * 可找回行的**免费**续查（`recoverNodeResult`）。可选：设计实验室等只读取景不接执行通路，
   * 缺省时那枚按钮就不出现——但绝不许拿 `onGenerateRow` 顶替（那是付费重跑）。
   */
  onRecoverRow?: ((runtime: StoryboardRowRuntime) => void) | undefined
  /** 行 ⋯ 菜单里的「锁定 / 解锁」镜级开关。 */
  onToggleFrozenRow: (runtime: StoryboardRowRuntime) => void
  /** 结果态双击打开预览。 */
  onOpenPreviewRow: (runtime: StoryboardRowRuntime) => void
  onLocateInCanvasRow?: ((runtime: StoryboardRowRuntime) => void) | undefined
  /** 参考已变「用新图重跑」。 */
  onRerunFreshRefsRow: (runtime: StoryboardRowRuntime) => void
  onDeleteSelected: (runtimes: StoryboardRowRuntime[]) => void
  filterAnchorId?: string | null
  /** 每镜的历史变体（§2.9）；键 = `stableShotId`。本轮由调用方喂，落盘是下一刀。 */
  variantsByShotId?: Readonly<Record<string, readonly ShotVariant[]>>
  adoptedVariantByShotId?: Readonly<Record<string, string>>
  onAdoptVariant?: ((runtime: StoryboardRowRuntime, variant: ShotVariant) => void) | undefined
  onDeleteVariant?: ((runtime: StoryboardRowRuntime, variant: ShotVariant) => void) | undefined
  /** 每镜产出的 `@tag`（§2.10）；键 = `stableShotId`。 */
  outputTagByShotId?: Readonly<Record<string, string>>
  /** Agent 入口——选中浮条。 */
  onAgentHandoff?: ((runtimes: StoryboardRowRuntime[]) => void) | undefined
  /** 播放本场；整片播放复用同一 playback queue owner。 */
  onPlayGroup?: ((runtimes: StoryboardRowRuntime[]) => void) | undefined
  /** Keep IDs used by the current deletion undo available for restoration. */
  reservedShotIds?: readonly string[] | undefined
  /** Reveal a committed footer append and focus its prompt when the table mounts the row. */
  appendRevealRef?: React.Ref<(shotId: string) => void>
  /**
   * 表所在的滚动区（分镜页那条 `data-storyboard-scroll`）。窗口化按它的视口算挂哪几行；
   * 缺省（设计实验室取景、无滚动区）= 按 `FALLBACK_VIEWPORT` 那么高的视口挂。
   */
  scrollRef?: React.RefObject<HTMLElement | null>
}
