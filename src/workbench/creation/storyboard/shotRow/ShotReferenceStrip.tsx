import { stripNomiErrorCode } from '../../../../../electron/shared/nomiErrorCodes'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { isProjectExecutionContextCurrent, isProjectImportCancellation, withProjectAction } from '../../../project/projectCanvasReadSurface'
import { useOpenProjectId } from '../../../project/useOpenProjectId'
import { AnchoredPopover } from '../../../../design'
import AssetTile, { AssetRow } from '../../../assets/AssetTile'
import AssetPicker from '../../../assets/AssetPicker'
import AssetPickerPopover from '../../../assets/AssetPickerPopover'
import { PromptMentionPicker } from '../../../assets/PromptSuggestionPanel'
import type { MentionSuggestionItem, MentionUploadControls } from '../../../assets/AssetMentionSuggestionList'
import type { AssetKind, AssetRef } from '../../../assets/assetTypes'
import { importWorkbenchLocalAssetFile } from '../../../api/assetUploadApi'
import { assetUrl } from '../../../generationCanvas/nodes/controls/parameterControlModel'
import { referenceSlotAccept } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import type { ArchetypeMode, ArchetypeReferenceSlot, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import { assertKeyframeReferenceBindings, bindingsOf, type ReferenceBindingMap } from './shotReferenceSlots'
import { modeTakingReferences, placeReference, type ReferenceOwner, type RefusedReference } from './shotReferencePlacement'
import type { ReferenceNotice } from './shotReferenceEdits'
import type { PlannedFirstFrame } from '../exec/storyboardRowStatus'
import { IconPhoto, IconPlus } from '../../../../vendor/tablerIcons'
import { useStoryboardRowNarrow } from './storyboardRowDensity'
import { cn } from '../../../../utils/cn'
import { densityBox } from './shotFrameGeometry'

/**
 * 视觉列里、预览框下面那一条**参考缩略图条**（2026-10-06 第二轮：「我们原来的设计是为了空间，
 * 把参考的图片放到了左边」——放回左边，换成小方块）。
 *
 * 每张是画布同款 `AssetTile`（cover 裁切、hover 放大、右上角 ×），宽档 36、窄档 28、间距 4，
 * 在视觉列宽度里折行；左上角的序号就是这张在**提示词芯片编号**里的位置（`@图片1` ↔ 1）——
 * 序号与芯片读同一份有序列表（这一行所有绑定按槽展开），所以两边永远对得上。
 * 最后一格是同尺寸的「+」，点开同一个素材选择器（`AssetPicker`）。
 * 窄档一行放不下：前几张 + 「+N」+「+」，「+N」点开浮层看全部（同样带 ×）。
 *
 * 当前模式收不了参考（如「文生视频」）、同一个模型里有能收参考图的模式、且这一镜还没出过结果：
 * 「+」照样在，选完素材 = 切到那个模式再放进去（设计卡 §B 方案 A）。没有这样的模式就不摆「+」。
 */

const GAP = 4
/** 竖版时预览框与右边参考带之间的间距（视觉列内）。 */
const RIGHT_GAP = 8

type Props = {
  mode: ArchetypeMode | null
  archetype?: ModelArchetype | null
  bindings: ReferenceBindingMap | undefined
  /** 改这一行：最新的那一行进、补丁出。切模式和放参考是**一次**改动——分两次写，后一次会把前一次冲掉。null = 没写进去。 */
  onEdit: (edit: (latest: ReferenceOwner) => ReferenceOwner) => object | null
  /** 删一张：调用方负责把提示词里对应的 @ 一起删（`removeReferenceWithMention`）。 */
  onRemove: (slotKey: string, url: string) => void
  /** 点缩略图 = 在提示词光标处插一枚指向它的 @（画布同一手势）。 */
  onInsertMention?: ((url: string) => void) | undefined
  /** 没有可识别的档案时复用 @ 列表，确认前不动提示词。 */
  mention?: {
    search(query: string): MentionSuggestionItem[]
    upload?: MentionUploadControls | undefined
    start(): ((item: MentionSuggestionItem) => void) | null
  } | undefined
  /** 允许为放参考切模式（已出过结果的行不允许：切了就和它手上的结果对不上）。 */
  canSwitchMode: boolean
  /** 图没放进去时说的那句话，一行一份：提示词里 @、粘贴放不下，说在同一个地方。 */
  notice: ReferenceNotice
  /**
   * 计划首帧（图片+视频镜：生成时先出首帧图、再把它发进这一槽）。排在最前面，没有 ×、没有序号——
   * 它不是用户摆的参考（删不掉也换不了），也不是提示词里的芯片；还没出图时是一格虚线占位。
   */
  planned?: PlannedFirstFrame | null
  requireAll?: boolean
  /** 始终保留「+」加参考入口；模型真不收参考图时置灰并悬停说明原因。 */
  alwaysShowAdd?: boolean
  disabledAddReason?: string
  /**
   * 摆在哪、占多大（宽档值；窄档在这里按行的档位缩，与画面格同一个 context）：
   *   · `below`：横版 / 方图，排在预览框下面，宽 = 预览框宽，折行（窄档一行放不下折成 +N）；
   *   · `right`：竖版（2026-10-06 用户选 A「竖版参考挪右边」），排在预览框右边的那条窄带里，
   *     宽 = 视觉列宽 − 框宽 − 8，高 = 框高，竖着排、可多列，「+」在最后；放不下折成 +N。
   *   · `above`：镜头行（B3 / E1a，2026-10-19）：参考在提示词**上面一行**，「+」后面跟 28px 小图 + 名字，
   *     放不下就折行，不折「+N」；参考卡（锚点行）仍用上面两种。
   */
  layout: { placement: 'above' } | { placement: 'below'; width: number } | { placement: 'right'; columnWidth: number; frameWidth: number; frameHeight: number }
}

type Tile = { slot: ArchetypeReferenceSlot | undefined; slotKey: string; indexInSlot: number; number: number; url: string; name: string; kind: AssetKind }

function buildReferenceTiles(
  declared: ReadonlyMap<string, ArchetypeReferenceSlot>,
  bindings: ReferenceBindingMap | undefined,
  requireAll: boolean | undefined,
): Tile[] {
  let counter = 0
  return Object.keys(bindings ?? {}).flatMap((slotKey) => bindingsOf(bindings, slotKey).map((binding, indexInSlot) => {
    counter += 1
    const slot = declared.get(slotKey)
    if (!slot && !requireAll) return null
    return {
      slot,
      slotKey,
      indexInSlot,
      number: counter,
      url: binding.url,
      name: binding.name?.trim() || translateModelDisplayText(slot?.label ?? slotKey),
      kind: slot ? referenceSlotAccept(slot.kind) as AssetKind : 'image' as const,
    }
  }).filter((tile): tile is Tile => tile !== null))
}

function keyframeBindingError(mode: ArchetypeMode | null | undefined, bindings: ReferenceBindingMap | undefined, requireAll: boolean | undefined): string {
  if (!requireAll || !mode) return ''
  try {
    assertKeyframeReferenceBindings(mode, bindings)
    return ''
  } catch (cause) {
    return stripNomiErrorCode(cause instanceof Error ? cause.message : String(cause))
  }
}

function stripGeometry(layout: Props['layout'], narrow: boolean): { size: number; width: number; height: number } {
  const above = layout.placement === 'above'
  const size = narrow || above ? 28 : 36
  const scaled = (value: number): number => densityBox({ width: value, height: 0 }, narrow).width
  if (layout.placement === 'right') {
    return {
      size,
      width: scaled(layout.columnWidth) - scaled(layout.frameWidth) - RIGHT_GAP,
      height: densityBox({ width: layout.frameWidth, height: layout.frameHeight }, narrow).height,
    }
  }
  return { size, width: layout.placement === 'below' ? scaled(layout.width) : 0, height: 0 }
}

function renderDisabledAddTile(tileClass: string, ariaLabel: string, reason?: string): JSX.Element {
  return (
    <span className="inline-flex shrink-0" title={reason}>
      <button
        type="button"
        disabled
        aria-label={reason || ariaLabel}
        data-storyboard-ref-add="disabled"
        className={cn(
          tileClass,
          'grid cursor-not-allowed place-items-center rounded-nomi-sm border border-dashed border-nomi-line bg-nomi-ink-05 text-nomi-ink-30 opacity-60',
        )}
      >
        <IconPlus size={13} stroke={1.8} aria-hidden />
      </button>
    </span>
  )
}

function isStripEmpty(parts: {
  tileCount: number
  canAdd: boolean
  showDisabledAdd: boolean
  planned: Props['planned']
  mentionEntry: Props['mention']
  noticeMessage: string | null
  bindingError: string
}): boolean {
  return parts.tileCount === 0 && !parts.canAdd && !parts.showDisabledAdd && !parts.planned && !parts.mentionEntry && !parts.noticeMessage && !parts.bindingError
}

export default function ShotReferenceStrip({
  mode, archetype, bindings, onEdit, onRemove, onInsertMention, mention, canSwitchMode, notice, planned, layout, requireAll, alwaysShowAdd, disabledAddReason,
}: Props): JSX.Element | null {
  const { t } = useTranslation()
  const projectId = useOpenProjectId()
  const narrow = useStoryboardRowNarrow()
  const above = layout.placement === 'above'
  const right = layout.placement === 'right'
  const { size, width, height } = stripGeometry(layout, narrow)
  const [pickerOpen, setPickerOpen] = React.useState(false)
  // @ 列表开着时 = 挑中一项后要执行的那一下（起 @ 时定下的光标位置）。
  const [insertMention, setInsertMention] = React.useState<((item: MentionSuggestionItem) => void) | null>(null)
  const closeMention = (): void => setInsertMention(null)
  const [overflowOpen, setOverflowOpen] = React.useState(false)
  const [uploading, setUploading] = React.useState(false)
  const overflowRef = React.useRef<HTMLButtonElement>(null)
  // 序号 = 这张在「所有绑定按槽展开」那份有序列表里的位置——与提示词芯片编号同一份列表。
  const declared = new Map((mode?.slots ?? []).map((slot) => [slot.kind as string, slot]))
  const tiles = buildReferenceTiles(declared, bindings, requireAll)

  const row = { mode, archetype: archetype ?? null, canSwitchMode }
  const targetMode = modeTakingReferences(row)
  const accepts = [...new Set((targetMode?.slots ?? []).map((slot) => referenceSlotAccept(slot.kind)))]
  const canAdd = Boolean(targetMode) && accepts.length > 0

  const bindingError = keyframeBindingError(mode, bindings, requireAll)
  const mentionEntry = !mode && !archetype ? mention : undefined
  const showDisabledAdd = Boolean(alwaysShowAdd && !canAdd && !mentionEntry)
  if (isStripEmpty({ tileCount: tiles.length, canAdd, showDisabledAdd, planned, mentionEntry, noticeMessage: notice.message, bindingError })) return null

  const place = (asset: { url: string; kind: AssetKind; name?: string; sourceNodeId?: string }): boolean => {
    const tried: { refused?: RefusedReference; error?: string } = {}
    const landed = onEdit((latest) => {
      const placement = placeReference(row, latest, asset, true)
      if (placement.status === 'placed') {
        const error = placement.patch.referenceBindings ? keyframeBindingError(targetMode, placement.patch.referenceBindings, requireAll) : ''
        if (error) { tried.error = error; return {} }
        return placement.patch
      }
      tried.refused = placement
      return {}
    })
    if (!landed) return false
    if (tried.error) { notice.show(tried.error); return false }
    if (tried.refused) {
      if (tried.refused.status !== 'no-slot') notice.showRefused(tried.refused)
      return false
    }
    notice.clear()
    return true
  }

  const upload = async (file: File): Promise<void> => {
    await withProjectAction(async (context) => {
      setUploading(true)
      try {
        const kind: AssetKind = file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : 'image'
        const uploaded = await importWorkbenchLocalAssetFile(file, file.name, {
          projectBinding: context.binding, assertCurrent: context.assertCurrent,
          ...(kind === 'image' ? { taskKind: 'image_edit' as const } : {}),
        })
        context.assertCurrent()
        if (place({ url: assetUrl(uploaded), kind, name: uploaded.name || file.name })) setPickerOpen(false)
      } catch (cause) {
        if (!isProjectExecutionContextCurrent(context) || isProjectImportCancellation(cause)) return
        notice.show(cause instanceof Error ? cause.message : String(cause))
      } finally {
        if (isProjectExecutionContextCurrent(context)) setUploading(false)
      }
    })
  }

  const tileClass = narrow || above ? 'w-7 h-7' : 'w-9 h-9'
  const renderTile = (tile: Tile): JSX.Element => above ? renderChip(tile) : (
    <span key={`${tile.slotKey}-${tile.url}-${tile.indexInSlot}`} title={tile.slot ? translateModelDisplayText(tile.slot.label) : t('storyboardEditor.anchorPolicy.ignoredReason', { mode: mode?.id ?? '' })} data-storyboard-ref-thumb={tile.number}>
      <AssetTile
        className={tileClass}
        asset={{ id: tile.url, kind: tile.kind, name: tile.name, renderUrl: tile.url, source: 'project', origin: { source: 'project', projectId: '', relativePath: '' } }}
        onRemove={() => onRemove(tile.slotKey, tile.url)}
        onClick={onInsertMention ? () => onInsertMention(tile.url) : undefined}
      />
    </span>
  )

  // 镜头行的「小图 + 名字」：名字就是提示词里同一块的名字（绑定里存的），超长截断（和 @ 块一样不换行）。
  const renderChip = (tile: Tile): JSX.Element => (
    <span key={`${tile.slotKey}-${tile.url}-${tile.indexInSlot}`} title={tile.slot ? translateModelDisplayText(tile.slot.label) : t('storyboardEditor.anchorPolicy.ignoredReason', { mode: mode?.id ?? '' })} data-storyboard-ref-thumb={tile.number}
      className="inline-flex h-7 max-w-[160px] items-center gap-1.5 rounded-pill bg-nomi-accent-soft pr-2.5">
      <AssetTile
        className="w-7 h-7"
        asset={{ id: tile.url, kind: tile.kind, name: tile.name, renderUrl: tile.url, source: 'project', origin: { source: 'project', projectId: '', relativePath: '' } }}
        onRemove={() => onRemove(tile.slotKey, tile.url)}
        onClick={onInsertMention ? () => onInsertMention(tile.url) : undefined}
      />
      <span className="min-w-0 truncate text-caption text-nomi-ink">{tile.name}</span>
    </span>
  )

  // 窄档只排一行：放得下几格（含「+」）就放几张，其余收进「+N」。宽档折行，全摆。
  const perRow = Math.max(1, Math.floor((width + GAP) / (size + GAP)))
  const perColumn = right ? Math.max(1, Math.floor((height + GAP) / (size + GAP))) : 0
  const reserved = (canAdd ? 1 : 0) + (planned ? 1 : 0)
  // 放得下的格数：竖版 = 右边那条带的列数 × 行数；横版窄档 = 一行；横版宽档折行不限。
  const capacity = above ? Number.POSITIVE_INFINITY : right ? perRow * perColumn : narrow ? perRow : Number.POSITIVE_INFINITY
  const fold = tiles.length + reserved > capacity
  const shown = fold ? tiles.slice(0, Math.max(0, capacity - reserved - 1)) : tiles
  const hidden = tiles.length - shown.length

  return (
    <div className={cn('flex flex-col gap-1', !right && !above && 'mt-1.5', above && 'px-2 pt-2')} data-storyboard-refs={layout.placement} data-storyboard-refs-size={size}>
      <AssetRow
        className={right ? 'grid' : above ? 'flex flex-wrap items-center' : 'flex flex-wrap'}
        style={above ? { gap: GAP + 2 } : right
          // 竖着排：先填满一列再换下一列（序号 1、2、3 从上往下读）。
          ? { gap: GAP, width, gridAutoFlow: 'column', gridTemplateRows: `repeat(${perColumn}, ${size}px)`, gridAutoColumns: `${size}px` }
          : { gap: GAP, width }}
        add={mentionEntry ? {
          'data-asset-add-tile': 'true', 'data-storyboard-ref-add': 'mention', className: tileClass,
          'aria-label': t('storyboardEditor.row.atRefAria'), selected: Boolean(insertMention),
          onClick: () => {
            const next = insertMention ? null : mentionEntry.start()
            setInsertMention(() => next)
          },
          picker: insertMention ? (
            <AssetPickerPopover onClose={closeMention}>
              <PromptMentionPicker search={mentionEntry.search} upload={mentionEntry.upload} onSelect={(item) => { closeMention(); insertMention(item) }} />
            </AssetPickerPopover>
          ) : null,
        } : canAdd ? {
          'data-asset-add-tile': 'true', 'data-storyboard-ref-add': targetMode === mode ? 'own' : 'switch-mode', className: tileClass,
          selected: pickerOpen, onClick: () => setPickerOpen((open) => !open),
          picker: pickerOpen ? (
            <AssetPickerPopover onClose={() => setPickerOpen(false)}>
              <AssetPicker
                projectId={projectId}
                accept={accepts}
                uploading={uploading}
                onPick={(asset: AssetRef) => {
                  if (place({ url: asset.renderUrl, kind: asset.kind, name: asset.name, ...(asset.origin.source === 'canvas' ? { sourceNodeId: asset.origin.nodeId } : {}) })) setPickerOpen(false)
                }}
                onUpload={(file) => { void upload(file) }}
                onBrowseAll={() => { setPickerOpen(false); window.dispatchEvent(new CustomEvent('nomi-open-files-panel')) }}
              />
            </AssetPickerPopover>
          ) : null,
        } : null}
      >
        {planned ? (
          <span title={t('storyboardEditor.slot.plannedFirstFrameTitle', { label: translateModelDisplayText(declared.get(planned.slotKind)?.label ?? '') })} data-storyboard-ref-planned="first-frame">
            {planned.url ? (
              <AssetTile
                className={tileClass}
                asset={{ id: planned.url, kind: 'image', name: t('storyboardEditor.slot.plannedFirstFrame'), renderUrl: planned.url, source: 'project', origin: { source: 'project', projectId: '', relativePath: '' } }}
              />
            ) : (
              <span className="grid place-items-center rounded-nomi-sm border border-dashed border-nomi-ink-20 bg-nomi-ink-05 text-nomi-ink-30" style={{ width: size, height: size }} aria-hidden>
                <IconPhoto size={14} stroke={1.6} />
              </span>
            )}
          </span>
        ) : null}
        {shown.map(renderTile)}
        {showDisabledAdd ? renderDisabledAddTile(tileClass, t('storyboardEditor.row.atRefAria'), disabledAddReason) : null}
        {fold && hidden > 0 ? (
          <button
            ref={overflowRef}
            type="button"
            onClick={() => setOverflowOpen((open) => !open)}
            aria-expanded={overflowOpen}
            aria-label={t('storyboardEditor.slot.moreAria', { count: hidden })}
            data-storyboard-ref-more={hidden}
            className="grid place-items-center rounded-nomi-sm border border-nomi-line bg-nomi-ink-05 text-micro tabular-nums text-nomi-ink-80 hover:border-nomi-ink-30"
            style={{ width: size, height: size }}
          >
            +{hidden}
          </button>
        ) : null}
      </AssetRow>
      {overflowOpen ? (
        <AnchoredPopover anchorRef={overflowRef} align="start" gap={6} onClose={() => setOverflowOpen(false)}>
          <div className="flex max-w-[240px] flex-wrap gap-1 rounded-nomi-sm border border-nomi-line bg-nomi-paper p-2 shadow-nomi-md" data-storyboard-ref-overflow="true">
            {tiles.map((tile) => (
              <span key={`all-${tile.slotKey}-${tile.url}-${tile.indexInSlot}`} title={tile.slot ? translateModelDisplayText(tile.slot.label) : t('storyboardEditor.anchorPolicy.ignoredReason', { mode: mode?.id ?? '' })}>
                <AssetTile
                  className="w-9 h-9"
                  asset={{ id: tile.url, kind: tile.kind, name: tile.name, renderUrl: tile.url, source: 'project', origin: { source: 'project', projectId: '', relativePath: '' } }}
                  onRemove={() => onRemove(tile.slotKey, tile.url)}
                  onClick={onInsertMention ? () => onInsertMention(tile.url) : undefined}
                />
              </span>
            ))}
          </div>
        </AnchoredPopover>
      ) : null}
      {notice.message || bindingError ? <span className="text-micro leading-tight text-workbench-danger" role="alert" style={above ? undefined : { maxWidth: width }}>{notice.message || bindingError}</span> : null}
    </div>
  )
}
