import { docToPlainText, type TiptapDocShape } from '../../../electron/shared/canvas/textNodeBody'
import { isEmptyStoryboardPlan } from '../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { STORYBOARD_DESIGN_STATUSES, StoryboardDesign, WorkbenchDocument, WorkspaceMode } from '../workbenchTypes'
import { isEmptyDocument } from './sameDocumentContent'
import { designCommittedNow, findShotKeyframeNode, findShotNode } from './storyboard/exec/storyboardNodeBinding'

export type StoryboardRowStatus = (typeof STORYBOARD_DESIGN_STATUSES)[number]

const MAX_SHOT_PREVIEW_THUMBS = 5

/** 纯函数：新建空白项目自带的零改动起始空方案（未改名、未落画布、所有镜头空着）。 */
export function isUntouchedStarterStoryboard(design: StoryboardDesign): boolean {
  return design.id.startsWith('starter-')
    && design.title.trim().length === 0
    && !design.committed
    && isEmptyStoryboardPlan(design.plan)
}

/**
 * 纯函数：抽屉里当前真正视为打开的分镜方案 ID。
 * 仅当 `activeStoryboardId` 指向未动过的起始空方案且当前不在分镜编辑器时才忽略它，
 * 避免空白项目初始化 `activeStoryboardId = starter-*` 抢走文稿选中态或撑破空白稿纸，同时保留普通方案的选中态。
 */
export function resolveDocsDrawerActiveStoryboardId(
  designsByDocumentId: Readonly<Record<string, readonly StoryboardDesign[] | undefined>>,
  activeStoryboardId: string | null,
  workspaceMode: WorkspaceMode,
): string | null {
  if (!activeStoryboardId || workspaceMode === 'storyboard') return activeStoryboardId
  for (const designs of Object.values(designsByDocumentId)) {
    const match = designs?.find((design) => design.id === activeStoryboardId)
    if (match) return isUntouchedStarterStoryboard(match) ? null : activeStoryboardId
  }
  return activeStoryboardId
}

/** 纯函数：抽屉里该露出的分镜方案——未动过的起始空方案不在普通列表里占一行，打开或写过后才露出。 */
export function visibleDocStoryboardDesigns(
  designs: readonly StoryboardDesign[] | undefined,
  activeStoryboardId: string | null,
): readonly StoryboardDesign[] {
  if (!designs || designs.length === 0) return []
  return designs.filter((design) => design.id === activeStoryboardId || !isUntouchedStarterStoryboard(design))
}

/** 纯函数：项目是否仍处于未写字、未命名、无可见方案的空白起点（对应图 12 空白稿纸）。 */
export function isDocsDrawerBlankProject(
  documents: readonly WorkbenchDocument[],
  designsByDocumentId: Readonly<Record<string, readonly StoryboardDesign[] | undefined>>,
  activeStoryboardId: string | null = null,
): boolean {
  if (documents.length !== 1) return false
  const only = documents[0]
  if (!only || only.title.trim().length > 0) return false
  if (!isEmptyDocument(only.contentJson)) return false
  return visibleDocStoryboardDesigns(designsByDocumentId[only.id], activeStoryboardId).length === 0
}

/** 纯函数：抽出文稿正文前几句纯文本供抽屉两行摘要展示。 */
export function deriveDocumentExcerpt(contentJson: unknown): string {
  if (isEmptyDocument(contentJson)) return ''
  return docToPlainText(contentJson as TiptapDocShape).replace(/\s+/g, ' ').trim()
}

function previewImageUrlOf(node: GenerationCanvasNode | null): string | null {
  const result = node?.result
  if (!result) return null
  if (typeof result.thumbnailUrl === 'string' && result.thumbnailUrl) return result.thumbnailUrl
  // 原始视频地址不直接塞进 <img>；只接受图片结果或带显式缩略图的视频结果。
  if (result.type === 'image' && typeof result.url === 'string' && result.url) return result.url
  return null
}

/** 纯函数：按分镜方案顺序从画布绑定节点收集已出片缩略图（最多 5 张）与真实总镜数。 */
export function deriveDesignShotPreview(
  design: StoryboardDesign,
  canvasNodes: readonly GenerationCanvasNode[],
): Readonly<{ shotCount: number; thumbnailUrls: readonly string[] }> {
  const shots = design.plan?.shots ?? []
  const urls: string[] = []
  for (const shot of shots) {
    if (urls.length >= MAX_SHOT_PREVIEW_THUMBS) break
    const node = findShotNode(canvasNodes, design.id, shot)
    const primary = previewImageUrlOf(node)
    if (primary) {
      urls.push(primary)
      continue
    }
    const keyframe = findShotKeyframeNode(canvasNodes, design.id, shot)
    const fallback = previewImageUrlOf(keyframe)
    if (fallback) urls.push(fallback)
  }
  return { shotCount: shots.length, thumbnailUrls: urls }
}

/** 纯函数：唯一的状态判定源（stale 优先，否则统一走 designCommittedNow 派生已落画布）。 */
export function deriveStoryboardRowStatus(
  doc: Pick<WorkbenchDocument, 'updatedAt'>,
  design: Pick<StoryboardDesign, 'id' | 'committed' | 'sourceDocumentUpdatedAt'>,
  canvasNodes: readonly GenerationCanvasNode[],
): StoryboardRowStatus {
  if (doc.updatedAt > design.sourceDocumentUpdatedAt) return 'stale'
  return designCommittedNow(design, canvasNodes) ? 'committed' : 'draft'
}
