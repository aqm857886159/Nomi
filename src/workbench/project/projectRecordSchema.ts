import { z } from 'zod'
import type { CategoryViewports } from '../../../electron/shared/canvas/canvasViewports'
import { canvasScopeStampSchema, type CanvasScopeStamp } from '../../../electron/shared/canvas/canvasNodeScopeSnapshot'

import { createDefaultTimeline, saveTimeline, type SavedTimeline } from '../timeline/kernel/timelineSavedForm'
import {
  createDefaultWorkbenchDocument,
  type WorkbenchDocument,
} from '../workbenchTypes'
import type { StoryboardDesign } from '../workbenchTypes'
import { createDefaultGenerationCanvasSnapshot } from '../generationCanvas/store/generationCanvasDefaults'
import type { GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import type { EditingPanelLayout } from '../preview/panelLayout'
import { cloneBuiltinCategories, type ProjectCategory } from './projectCategories'

// Persisted records come in two shapes that carry an identical `payload`:
//   v1 = legacy single-file project.json
//   v2 = workspace folder manifest (.nomi/project.json), adds lastKnownRootPath
// The renderer keeps a single in-memory representation (version 1); both
// persisted versions normalize into it, so we accept either tag here.
const workbenchProjectRecordVersionSchema = z
  .union([z.literal(1), z.literal(2)])
  .transform(() => 1 as const)

const workbenchProjectGenerationCanvasPayloadSchema = z.object({
  nodes: z.array(z.unknown()),
  edges: z.array(z.unknown()).default([]),
  selectedNodeIds: z.array(z.string()).default([]),
  groups: z.array(z.unknown()).optional(),
}).passthrough().transform((value) => value as GenerationCanvasSnapshot)

const workbenchProjectSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  createdAt: z.number().finite(),
  updatedAt: z.number().finite(),
  revision: z.number().int().nonnegative().optional(),
  savedAt: z.number().finite().optional(),
  thumbStyle: z.string().optional(),
  thumbnail: z.string().optional(),
  thumbnailUrls: z.array(z.string()).optional(),
  seedKey: z.string().min(1).optional(),
  autoName: z.boolean().optional(),
  draft: z.boolean().optional(),
})

/** 项目内容里「一项一项独立存」的那几类：某一项不合格只隔离那一项，不连累整份（`projectNormalize.normalizePayloadWithQuarantine`）。 */
export const pendingAssetDeletionSchema = z.object({ source: z.literal('asset-library').optional(), relativePath: z.string().min(1), failedAttempts: z.number().int().positive().optional() })

/**
 * 项目内容的**骨架**：结构不对（payload 不是对象、画布 nodes 不是数组、文档集合不是数组…）才整份拒。
 * 「一项一项」的字段在这里只认容器形状（对象 / 数组），每一项合不合格由 `projectNormalize` 逐项判：
 * 分镜设计（`storyboardDesignSchema`）、分类、版式、待删素材。2026-11-13：原来这里把每一项都写成严格形状，
 * 一处不合格就让整份项目存不下，那 15 分钟的改动都没存下（设计卡 D-main-thread-unblock ★9 A3）。
 */
export const workbenchProjectPayloadSkeletonSchema = z.object({
  // 健壮性根因（2026-06-22，真机 elicit走查 打不开）：workbenchDocument / timeline 的校验+默认
  // 本就由下游容错 normalizer（normalizeWorkbenchDocument / loadTimeline，吃 undefined/非法
  // 一律回工厂默认）全权负责。此处再用严格 z.object 当硬必填门是冗余且有害的——payload 只缺这两个
  // 可默认字段（画布内容完好）时会 safeParse 失败 → 整个项目硬抛「缺少必要字段」打不开。降为
  // z.unknown().optional()：缺失或 present-but-malformed 都交给 normalizer 降级，不再让项目锁死。
  // generationCanvas（真实画布内容）保持必填——它是关键字段，缺它才走空项目兜底/上报。
  // P2 多文档：workbenchDocuments[]（新）+ activeDocumentId 取代单 workbenchDocument；
  // 单 workbenchDocument 保留只读兼容（老项目迁移用）。
  workbenchDocument: z.unknown().optional(),
  workbenchDocuments: z.array(z.unknown()).optional(),
  activeDocumentId: z.string().optional(),
  timeline: z.unknown().optional(),
  previewAspect: z.unknown().optional(),
  // Keep project loading tolerant of legacy v0.5 category ids so the
  // v5→v6 migration can run before the stricter canvas schema is enforced.
  generationCanvas: workbenchProjectGenerationCanvasPayloadSchema,
  generationCanvasScopeStamp: canvasScopeStampSchema.optional(),
  categories: z.array(z.unknown()).optional(),
  /** S5-b-1:快照覆盖到事件日志的哪个 seq——hydrate 时重放其后的尾巴(崩溃恢复)。可选,老项目无。 */
  generationCanvasLastSeq: z.number().optional(),
  /** 每篇原稿的分镜设计（唯一持久化 owner）。每一项按 `storyboardDesignSchema` 逐项判。 */
  storyboardDesignsByDocumentId: z.record(z.unknown()).optional(),
  editingPanelLayout: z.unknown().optional(),
  categoryViewports: z.unknown().optional(),
  /** 删掉的版本还没真删的文件（撤销窗口内 / App 直接退出时来不及删的）；打开项目时清扫。 */
  pendingAssetDeletions: z.array(z.unknown()).optional(),
})

export const workbenchProjectRecordSchema = workbenchProjectSummarySchema.extend({
  version: workbenchProjectRecordVersionSchema,
  immutableProjectUuid: z.string().uuid().optional(),
  projectGeneration: z.number().int().positive().optional(),
  payload: workbenchProjectPayloadSkeletonSchema,
})

/** 项目来源：原生（默认根新建）/ 外部文件夹（「打开文件夹」绑定）。桌面端由后端按目录位置派生。 */
type WorkbenchProjectSource = 'native' | 'folder'

export type WorkbenchProjectSummary = {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  revision?: number
  savedAt?: number
  thumbStyle?: string
  /** 可 `<img>` 渲染的封面（图片结果 / 视频 poster）。thumbnail = thumbnailUrls[0]。 */
  thumbnail?: string
  thumbnailUrls?: string[]
  /**
   * 无任何可 `<img>` 封面时的兜底：首个视频结果 url，项目库卡片用 `<video>` 首帧当封面
   * （纯导入视频素材项目靠它有真封面）。**transient**：list/save 时从画布内容现场派生，
   * 刻意不进持久化 schema——封面 URL 持久化会随环境/会话腐坏（bundle-asset 教训同族）。
   */
  coverVideoUrl?: string
  /**
   * 播种来源的幂等键（如 `example:product-demo`）。「一键示例」等程序化创建入口
   * 用它识别「这个种子已经播过」——名字不是身份，靠名字去重必堆重复项目（审计 A8）。
   * 用户手动新建的项目无此字段。
   */
  seedKey?: string
  /** 系统生成的项目名可由剧本命名一次，首次保存后仍保留资格。 */
  autoName?: boolean
  /**
   * 草稿态：新建空白零编辑项目的标记。首次真实保存即清除（promote 为持久态）。
   * 列表照常返回带此标记的项目（读面不做展示上的取舍，2026-10-22）；零编辑空壳的整理并进「离开只写欠着的」那条线。
   * example（有 seedKey）/打开文件夹（有 rootPath）/老项目都无此字段。
   */
  draft?: boolean
  /** 仅桌面端有；Web 端无文件夹概念，缺省按 native 处理。 */
  source?: WorkbenchProjectSource
  /** 仅桌面端有；项目真实根目录，用于打开 assets / exports 所在文件夹。 */
  rootPath?: string
  /** 仅桌面端有；最近项目指向的文件夹已不存在。 */
  missing?: boolean
  /** 仅桌面端有；这一项的数据读不出来（越界 / 其余读不出），卡片置灰不可打开，删除只解绑不删盘。 */
  unreadableReason?: 'outside-workspace' | 'unreadable'
}

export type WorkbenchProjectPayload = {
  /** P2 多文档：原稿集合（新真相源）。旧项目读侧兼容见 normalizePayload。 */
  workbenchDocuments?: WorkbenchDocument[]
  activeDocumentId?: string
  /** @deprecated 单文档（旧字段，读侧迁移用，写侧不再产出）。 */
  workbenchDocument?: WorkbenchDocument
  timeline: SavedTimeline
  generationCanvas: GenerationCanvasSnapshot
  generationCanvasScopeStamp?: CanvasScopeStamp
  categories?: ProjectCategory[]
  /** S5-b-1:快照覆盖到日志的 seq(尾部重放游标);老项目无此字段则跳过重放。 */
  generationCanvasLastSeq?: number
  storyboardDesignsByDocumentId?: Record<string, StoryboardDesign[]>
  /** Preview editing surface dimensions and visibility are project-local UI state. */
  editingPanelLayout?: EditingPanelLayout
  categoryViewports?: CategoryViewports
  /** 素材库显式删除的待回收文件；无来源标记的旧条目在打开时失效。 */
  pendingAssetDeletions?: Array<{ relativePath: string; source?: 'asset-library'; failedAttempts?: number }>
}

export type WorkbenchProjectRecordV1 = WorkbenchProjectSummary & {
  immutableProjectUuid?: string
  projectGeneration?: number
  version: 1
  payload: WorkbenchProjectPayload
}

export type WorkbenchProjectRecordLegacy = {
  id?: unknown
  name?: unknown
  createdAt?: unknown
  updatedAt?: unknown
  thumbStyle?: unknown
  workbenchDocument?: unknown
  timeline?: unknown
  generationCanvas?: unknown
}

export function createDefaultWorkbenchProjectPayload(): WorkbenchProjectPayload {
  const doc = createDefaultWorkbenchDocument()
  return {
    workbenchDocuments: [doc],
    activeDocumentId: doc.id,
    timeline: saveTimeline(createDefaultTimeline(), null),
    generationCanvas: createDefaultGenerationCanvasSnapshot(),
    categories: cloneBuiltinCategories(),
  }
}
