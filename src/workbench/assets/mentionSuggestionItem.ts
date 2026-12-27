import type { VisualAnchorKind } from '../../../electron/shared/visualAnchorKind'

export type MentionSuggestionItem = {
  key: string
  url: string
  /** 仅供列表和搜索的镜名。落引用、跨项目复制仍用 label。 */
  displayLabel?: string
  label: string
  kind?: 'image' | 'video' | 'audio'
  /** 落盘边界派生的预览（图片缩略 / 视频封面）；列表画它，不为一个 28px 的格子解码原图或抽帧。 */
  thumbnailUrl?: string
  group: 'current' | 'canvas' | 'library' | 'upload'
  sourceNodeId?: string
  /** 角色 / 场景 / 道具卡：名字后面写一句它是什么。 */
  role?: VisualAnchorKind
  index?: number
  /** 分镜候选可把 canvas owner 的结果单独标成「某镜结果」，不复制 group 语义。 */
  groupLabelKey?: string
}

export const mentionLabel = (item: MentionSuggestionItem) => item.displayLabel ?? item.label
