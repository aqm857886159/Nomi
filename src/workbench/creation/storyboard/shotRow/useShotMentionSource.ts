/**
 * 分镜行提示词框的 @ 引用候选源（C1）。
 *
 * 复用 owner：
 * - `AssetMentionSuggestionList`（下拉 UI + 键盘导航）
 * - `useAssetPool`（AssetPicker/AssetLibraryPanel 共用的素材库数据源；整张表取一份，见 `useShotMentionPool`）
 * - 持久化格式 `@[asset:url]`（promptMentions.ts 单源）
 *
 * 候选来源：
 *   「当前绑定」 = 这一行参考列里已摆着的、来自某张锚的绑定（有 referenceUrl 才进；下拉预览另带 displayUrl）
 *   「某镜结果」 = 画布结果
 *   「素材库」   = 项目图片/视频/音频资产
 *   「上传」     = useComposerAttachments 完成的上传
 *
 * 选中只管把图插进字里。发出去的参考图只有参考列里摆着的；字里多出来的图由 `followMentions` 放进参考列，
 * 这里不写方案。@ 不往 anchorIds 里记关系，那个关系会被展开成看不见的追加与参考边（「巨龙」变人物的成因）。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { mentionShotNames } from '../../../assets/assetShotNames'
import { isLibraryCharacterAnchor } from '../../../assets/characterLibraryAnchor'
import { CHARACTER_IMAGES } from '../../../../../electron/shared/contracts/characterLibrary'
import { enAssetLibrary, zhAssetLibrary } from '../../../../i18n/locales/assetLibrary'
import { useAssetPool, type AssetPool } from '../../../assets/useAssetPool'
import type { MentionSuggestionItem } from '../../../assets/AssetMentionSuggestionList'
import type { AnchorCardRuntime } from '../exec/storyboardRowStatus'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import { shotBindsAnchor } from './shotRowModel'
import { orderedReferenceUrls, referenceFromAddress, type ShotReferencePick } from './shotReferenceSlots'
import { useComposerAttachments } from '../../../ai/composer/useComposerAttachments'
import type { ComposerAttachment } from '../../../ai/composer/composerAttachmentTypes'
import { useOpenProjectId } from '../../../project/useOpenProjectId'

const MENTION_LIMIT = 24
const MEDIA_KINDS = new Set(['image', 'video', 'audio'])

type ShotMentionCallbacks = {
  /** 按地址认出一张图是谁（参考卡 → 画布结果 → 项目文件 → 刚上传的）；都不是就只按地址认。 */
  referenceByUrl: (url: string) => ShotReferencePick
  /** 按原图地址查小图预览地址（参考行小方块只解码缩略图，不解码原图）。 */
  thumbnailByUrl: (url: string) => string | undefined
  characterNameByUrl: (url: string) => string | undefined
  /** 按 query 返回候选列表（传给 PromptEditor.mentionSearch）。 */
  mentionSearch: (query: string) => MentionSuggestionItem[]
  /** 选中候选后插进字里的编号（1-based）：已在参考列里的是它的位置，新来的排在最后。 */
  onMentionSelect: (item: MentionSuggestionItem) => number
  /** @ 候选中的当前绑定媒体 url 有序列表（传给 PromptEditor.mentionCandidates 供 chip 编号）。 */
  currentReferenceUrls: string[]
  mentionUpload: ReturnType<typeof useComposerAttachments>
}

/** @ 候选里「某镜结果」与「素材库」两组的数据源：整张表一份（`useShotMentionPool`），各行只读。 */
export type ShotMentionPool = Pick<AssetPool, 'canvasAssets' | 'projectAssets'> & { projectId?: string | null }

/**
 * 整张分镜表**一份**素材池。复用 AssetPicker/AssetLibraryPanel 的素材池；不在分镜页维护第二份素材列表。
 *
 * 为什么不在每行各取一份：素材池挂载即列一次项目文件（`useWorkspaceFiles` → 主进程扫目录，上限 2000 个），
 * 每行一份 = 打开 N 镜的方案就让主进程扫 N 遍同一个目录（2026-10-16 C-trace：320 镜打开的放大项之一）。
 * 同一张表所有行看到的是同一个项目、同一份文件，所以只取一次、递给每一行。
 */
export function useShotMentionPool(projectId?: string | null): ShotMentionPool {
  const openProjectId = useOpenProjectId()
  const owner = projectId ?? openProjectId
  const { canvasAssets, projectAssets } = useAssetPool(owner)
  return React.useMemo(() => ({ canvasAssets, projectAssets, projectId: owner }), [canvasAssets, projectAssets, owner])
}

/**
 * 分镜行 @ 引用候选源。
 *
 * @param shot      当前镜头（读 referenceBindings 以判断「已绑定」）
 * @param anchorCards   锚 runtime 列表（含 referenceUrl / displayUrl；deriveAnchorCardRuntimes 产出）
 * @param pool      整张表共用的素材池（`useShotMentionPool`）
 */
export function useShotMentionSource(
  shot: PlanShot,
  anchorCards: readonly AnchorCardRuntime[],
  pool: ShotMentionPool,
): ShotMentionCallbacks {
  const { t } = useTranslation()
  const { canvasAssets, projectAssets, projectId } = pool
  const [attachments, setAttachments] = React.useState<ComposerAttachment[]>([])
  const mentionUpload = useComposerAttachments({ attachments, setAttachments })

  // 已绑定的 visual 锚（有 referenceUrl 的才进「当前参考」组）
  const boundVisualCards = React.useMemo(
    () =>
      anchorCards.filter(
        (card) => card.visual && card.referenceUrl && shotBindsAnchor(shot, card.anchor.id),
      ),
    [anchorCards, shot],
  )

  // 未绑定的锚（「所有锚」组，选中后先绑再插 chip；包含 visual 有图的）
  const unboundCards = React.useMemo(
    () => anchorCards.filter((card) => !shotBindsAnchor(shot, card.anchor.id) && card.visual && card.referenceUrl),
    [anchorCards, shot],
  )

  // 有序参考 url = 这一行参考列里摆着的全部绑定（供 chip 编号；发出去的就是它们）
  const currentReferenceUrls = React.useMemo(
    () => orderedReferenceUrls(shot.referenceBindings),
    [shot.referenceBindings],
  )

  const characterReferences = React.useMemo(() => {
    const views = {
      headshot: t('assetLibrary.characters.headshot'),
      fullBody: t('assetLibrary.characters.fullBody'),
      expressions: t('assetLibrary.characters.expressions'),
      turnaround: t('assetLibrary.characters.turnaround'),
    }
    const references = new Map<string, ShotReferencePick>()
    for (const { anchor } of anchorCards) {
      if (!isLibraryCharacterAnchor(anchor)) continue
      const name = anchor.name.trim() || t('storyboardEditor.unnamed')
      for (const image of anchor.referenceBindings?.image_ref ?? []) {
        if (references.has(image.url)) continue
        const view = CHARACTER_IMAGES.find(role => image.name === zhAssetLibrary.characters[role]
          || image.name === enAssetLibrary.characters[role])
        const viewName = view ? views[view] : image.name?.trim()
        references.set(image.url, { url: image.url, name: viewName ? `${name} · ${viewName}` : name, kind: 'image', anchorId: anchor.id })
      }
    }
    return references
  }, [anchorCards, t])

  const characterNameByUrl = React.useCallback((url: string) => characterReferences.get(url)?.name, [characterReferences])

  // 素材库图片/视频资产（library 组）
  const libraryAssets = React.useMemo(
    () => projectAssets
      .filter((asset): asset is typeof asset & { kind: 'image' | 'video' | 'audio' } => Boolean(asset.renderUrl) && MEDIA_KINDS.has(asset.kind))
      .map((asset) => ({ id: asset.id, name: asset.name, url: asset.renderUrl, kind: asset.kind, origin: asset.origin, ...(asset.thumbUrl ? { thumbnailUrl: asset.thumbUrl } : {}) })),
    [projectAssets],
  )

  const resultAssets = React.useMemo(
    () => canvasAssets.filter((asset) => Boolean(asset.renderUrl) && !currentReferenceUrls.includes(asset.renderUrl)),
    [canvasAssets, currentReferenceUrls],
  )
  const uploadedAssets = React.useMemo(
    () => attachments.filter((item) => item.status === 'ready' && item.url),
    [attachments],
  )

  const mentionSearch = React.useCallback(
    (query: string): MentionSuggestionItem[] => {
      const match = mentionShotNames(query, projectId)
      const out: MentionSuggestionItem[] = []
      const seen = new Set<string>()

      // 「当前参考」组（已绑定 + 有图：身份用原图 referenceUrl，列表小图用 displayUrl）
      boundVisualCards.forEach((card, idx) => {
        const url = card.referenceUrl!
        const label = characterNameByUrl(url) ?? (card.anchor.name.trim() || t('storyboardEditor.unnamed'))
        if (!match(label)) return
        seen.add(url)
        out.push({
          key: `current:${card.anchor.id}`,
          url,
          label,
          kind: 'image',
          group: 'current',
          index: idx, // 0-based，List 组件里 +1 显示
          ...(card.displayUrl && card.displayUrl !== url ? { thumbnailUrl: card.displayUrl } : {}),
        })
      })

      // 「其他锚」组（参考列里还没摆、但有图的：选中后放进参考列）
      unboundCards.forEach((card) => {
        const url = card.referenceUrl!
        if (seen.has(url)) return
        const label = characterNameByUrl(url) ?? (card.anchor.name.trim() || t('storyboardEditor.unnamed'))
        if (!match(label)) return
        seen.add(url)
        // 用 canvas 组渲染「连上」角标来区分「选中后要先放进参考列」
        out.push({
          key: `anchor:${card.anchor.id}`,
          url,
          label,
          kind: 'image',
          group: 'canvas',
          ...(card.displayUrl && card.displayUrl !== url ? { thumbnailUrl: card.displayUrl } : {}),
        })
      })

      // Newly imported views are already in the storyboard before the shared file pool refreshes.
      for (const [url, image] of characterReferences) {
        if (out.length >= MENTION_LIMIT) break
        const label = image.name
        if (!label || seen.has(url) || !match(label)) continue
        seen.add(url)
        const index = currentReferenceUrls.indexOf(url)
        out.push({
          key: `character:${url}`, url, label, kind: 'image',
          group: index < 0 ? 'library' : 'current',
          ...(index < 0 ? {} : { index }),
        })
      }

      // 某镜结果组直接来自 AssetPicker 的画布源，不把结果复制进分镜状态。
      resultAssets.forEach((asset) => {
        if (seen.has(asset.renderUrl) || out.length >= MENTION_LIMIT) return
        const label = asset.name.trim() || asset.renderUrl.split('/').pop() || asset.id
        const name = match(label, asset.renderUrl, asset.origin)
        if (!name) return
        seen.add(asset.renderUrl)
        const origin = asset.origin.source === 'canvas'
          ? `${asset.origin.nodeId}:${asset.origin.resultId}`
          : asset.id
        out.push({ key: `shot-result:${origin}`, url: asset.renderUrl, label, ...name, kind: asset.kind as 'image' | 'video' | 'audio', group: 'canvas', groupLabelKey: 'assetLibrary.mentionGroupShotResult', ...(asset.thumbUrl ? { thumbnailUrl: asset.thumbUrl } : {}) })
      })

      // 「素材库」组
      for (const asset of libraryAssets) {
        if (out.length >= MENTION_LIMIT) break
        if (seen.has(asset.url)) continue
        const label = characterNameByUrl(asset.url) ?? (asset.name.trim() || asset.url.split('/').pop() || asset.id)
        const name = match(label, asset.url, asset.origin)
        if (!name) continue
        seen.add(asset.url)
        out.push({
          key: `library:${asset.id}`,
          url: asset.url,
          label,
          ...name,
          kind: asset.kind,
          group: 'library',
          ...(asset.thumbnailUrl ? { thumbnailUrl: asset.thumbnailUrl } : {}),
        })
      }

      uploadedAssets.forEach((attachment) => {
        if (seen.has(attachment.url!) || out.length >= MENTION_LIMIT) return
        if (!match(attachment.fileName)) return
        seen.add(attachment.url!)
        const kind = attachment.kind === 'image' ? 'image' : attachment.contentType.startsWith('audio/') ? 'audio' : 'video'
        out.push({ key: `upload:${attachment.id}`, url: attachment.url!, label: attachment.fileName, kind, group: 'upload' })
      })

      const candidates = out.slice(0, MENTION_LIMIT)
      return candidates
    },
    [boundVisualCards, characterNameByUrl, characterReferences, currentReferenceUrls, libraryAssets, projectId, resultAssets, t, unboundCards, uploadedAssets],
  )

  const onMentionSelect = React.useCallback((item: MentionSuggestionItem): number => {
    const position = currentReferenceUrls.indexOf(item.url)
    return (position < 0 ? currentReferenceUrls.length : position) + 1
  }, [currentReferenceUrls])

  const referenceByUrl = React.useCallback((url: string): ShotReferencePick => {
    const characterImage = characterReferences.get(url)
    if (characterImage) return characterImage
    const card = anchorCards.find((candidate) => candidate.visual && (candidate.referenceUrl === url || candidate.displayUrl === url))
    if (card) return { url, name: card.anchor.name.trim() || t('storyboardEditor.unnamed'), kind: 'image', anchorId: card.anchor.id }
    const asset = [...canvasAssets, ...projectAssets].find((candidate) => candidate.renderUrl === url)
    if (asset) return { url, name: asset.name, kind: asset.kind, ...(asset.origin.source === 'canvas' ? { sourceNodeId: asset.origin.nodeId } : {}) }
    const uploaded = uploadedAssets.find((attachment) => attachment.url === url)
    return { ...referenceFromAddress(url), ...(uploaded ? { name: uploaded.fileName } : {}) }
  }, [anchorCards, canvasAssets, characterReferences, projectAssets, t, uploadedAssets])

  const thumbnailByUrl = React.useCallback((url: string): string | undefined => {
    const card = anchorCards.find((candidate) => candidate.visual && candidate.referenceUrl === url)
    if (card?.displayUrl && card.displayUrl !== url) return card.displayUrl
    const asset = [...canvasAssets, ...projectAssets].find((candidate) => candidate.renderUrl === url)
    return asset?.thumbUrl && asset.thumbUrl !== url ? asset.thumbUrl : undefined
  }, [anchorCards, canvasAssets, projectAssets])

  return { mentionSearch, onMentionSelect, referenceByUrl, characterNameByUrl, thumbnailByUrl, currentReferenceUrls, mentionUpload }
}

export function useShotRowMentions(
  shot: PlanShot,
  anchorCards: readonly AnchorCardRuntime[],
  pool: ShotMentionPool,
) {
  // 画面选择由单框持有。这里只把共用池传下去，不能在选中之前就把第二套候选固定在首张。
  const shotMentions = useShotMentionSource({ ...shot, frames: undefined }, anchorCards, pool)
  return { ...shotMentions, frameMentionInput: { anchorCards, pool } }
}
