import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconLayoutSidebarLeftCollapse, IconMovie, IconPhoto, IconSubtitles } from '@tabler/icons-react'
import { PanelRail } from './PanelRail'
import { AddToTimelineButton } from '../adoption/AddToTimelineButton'
import { AssetPreviewDialog } from '../assets/AssetPreviewDialog'
import { canvasNodeToAssetRefs } from '../assets/assetTypes'
import { useAssetPreview } from '../assets/useAssetPreview'
import { cn } from '../../utils/cn'
import { DesignEmptyState, WorkbenchIconButton } from '../../design'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { startGenerationNodeDrag } from '../timeline/timelineDragPayload'
import { addGenerationNodeToTimelineEnd } from '../timeline/addNodeToTimelineEnd'
import { clipSource } from '../timeline/clipSource'
import { resolveClipFraming } from '../timeline/clipFraming'
import { selectShownAspect, shownTimeline } from '../timeline/timelineCommit'
import { pictureShownAt } from '../timeline/timelineMath'
import { timelineSeconds, timelineTimecodePrecise } from '../timeline/timelineTimecode'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { selectCanvasShotSourcesFromStore, type CanvasShotSource } from './canvasShotSources'
import { closestPreviewAspectRatio, previewRatioOf } from './previewAspectRatios'
import { ShotCover } from './ShotCover'
import { AutoCaptionsButton } from './AutoCaptions'
import { AspectThumb } from './PreviewControlBar'
import { nodeDisplayName } from '../generation/list/storyboardLabels'
import { useDisplayShotLabel } from '../generation/list/useDisplayShotLabel'
import { fullClipName } from '../timeline/timelineClipFace'

/**
 * 剪辑页左边的片库。两页：
 *  - 「镜头」= 画布上已出片的镜头，每张都按它自己的样子看全；点一下预览，悬停或键盘走到时右下角出「+」接到片尾，也能直接拖进时间轴。
 *  - 「字幕」= 片子里的每一句字，点一句就跳过去并选中它。
 * 选别的素材（配乐、导入的）在最左边那一列的「素材」，这里不放第二份。
 */
const CHIP = 'absolute h-[18px] rounded-field px-[5px] text-micro leading-[18px] tabular-nums bg-nomi-overlay-chip-strong text-nomi-media-ink'

const ShotCard = React.memo(function ShotCard({ source, seconds, cell, on, revealAdd = false, onPreview }: {
  source: CanvasShotSource
  seconds: string
  cell: PreviewAspectRatio
  on: boolean
  revealAdd?: boolean
  onPreview: ReturnType<typeof useAssetPreview>['open']
}): JSX.Element {
  const { t } = useTranslation()
  const name = nodeDisplayName(source.label, useDisplayShotLabel(source.nodeId), t)
  const label = fullClipName(name) || source.label
  const ratio = previewRatioOf(cell)
  const hint = t('previewSource.shots.itemHint', { name: label })
  const nodeNow = () => useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === source.nodeId)
  return (
    <div
      className="group/shot relative min-w-0 self-start snap-start scroll-mt-1"
      data-reveal-add={revealAdd ? 'true' : undefined}
    >
      <button
        type="button"
        draggable
        // 走查靠 nodeId 定位这张卡：按翻译串找会随文案漂。
        data-testid="preview-source-shot"
        data-node-id={source.nodeId}
        data-on={on || undefined}
        className="group block w-full min-w-0 cursor-grab border-0 bg-transparent p-0 text-left active:cursor-grabbing"
        title={hint}
        aria-label={hint}
        onDragStart={(event) => { const node = nodeNow(); if (node) startGenerationNodeDrag(event.dataTransfer, node) }}
        aria-haspopup="dialog"
        onClick={(event) => {
          const node = nodeNow()
          const asset = node && canvasNodeToAssetRefs(node).find((item) => item.renderUrl === source.url)
          if (asset) onPreview({ ...asset, name: label }, event.currentTarget)
        }}
      >
        <span
          className={cn('relative block overflow-hidden rounded-nomi-sm bg-nomi-ink-05 group-hover/shot:brightness-95 group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-nomi-ink', on && 'shadow-[0_0_0_2px_var(--nomi-paper),0_0_0_4px_var(--nomi-ink)]')}
          style={{ aspectRatio: ratio.css }}
        >
          <ShotCover type={source.mediaType} url={source.url} thumbnailUrl={source.thumbnailUrl} fit={resolveClipFraming({ type: source.mediaType, sourceAspectRatio: source.ratio ?? undefined }, cell).fit} />
          {name.number ? <b className={cn(CHIP, 'left-[5px] top-[5px] font-semibold')}>{name.number}</b> : null}
          {source.versions > 1 ? <span className={cn(CHIP, 'right-[5px] top-[5px]')}>{t('previewSource.shots.versions', { count: source.versions })}</span> : null}
          {seconds ? (
            <span
              data-shot-duration=""
              className={cn(
                CHIP,
                'bottom-[5px] right-[5px] transition-opacity duration-nomi-fast',
                'group-hover/shot:opacity-0 group-focus-within/shot:opacity-0 group-data-[reveal-add=true]/shot:opacity-0',
              )}
            >
              {t('timelinePreview.seconds', { value: seconds })}
            </span>
          ) : null}
        </span>
        <span className={cn('mt-1 block truncate text-caption leading-[18px] text-nomi-ink-80', on && 'font-semibold text-nomi-ink')}>{name.title || name.shot}</span>
      </button>
      <span className="pointer-events-none absolute inset-x-0 top-0" style={{ aspectRatio: ratio.css }} data-shot-add-anchor="true">
        <AddToTimelineButton
          className={cn(
            'pointer-events-auto absolute bottom-[5px] right-[5px] z-[2]',
            'opacity-0 transition-opacity duration-nomi-fast',
            'group-hover/shot:opacity-100 group-focus-within/shot:opacity-100 focus-visible:opacity-100',
            'group-data-[reveal-add=true]/shot:opacity-100',
          )}
          name={label}
          onAdd={() => { const node = nodeNow(); if (node) void addGenerationNodeToTimelineEnd(node) }}
        />
      </span>
    </div>
  )
})

const NOT_USED: ReadonlyMap<string, number> = new Map()

/** 这一组排成什么格子：都横着或都竖着，照里面最接近方的那种；横竖混着就用方格，横的竖的都看得全、一样大。 */
function cellOf(sources: readonly CanvasShotSource[], film: PreviewAspectRatio): PreviewAspectRatio {
  const shapes = sources.map(({ ratio }) => ratio ? closestPreviewAspectRatio(ratio) : film)
  const lean = (shape: PreviewAspectRatio) => { const { width, height } = previewRatioOf(shape); return Math.log(width / height) }
  const squarest = shapes.reduce((best, shape) => Math.abs(lean(shape)) < Math.abs(lean(best)) ? shape : best)
  return shapes.every((shape) => Math.sign(lean(shape)) === Math.sign(lean(squarest))) ? squarest : '1:1'
}

/** 左栏「目录」抽屉在剪辑页也用这一格（协调裁决第 32 项）。 */
export function ShotGrid({ revealAddNodeId }: { revealAddNodeId?: string } = {}): JSX.Element {
  const { t } = useTranslation()
  // 镜头栏按 result/shotIndex 派生已出片镜头；无号镜头（参考卡/首帧图/非分镜产物）按真实
  // position.y/x 排序 → 必须读真节点，不能喂位置无关投影（S3 F1：投影冻结旧位置 → 拖动后
  // 顺序不更新）。selectCanvasShotSourcesFromStore 读真 state.nodes 但按输出稳定 memo：位置无
  // 关的拖动帧产出同一列表引用 → 面板不重渲（保住 S3 画布外零重渲）；真发生重排才发新引用。
  const sources = useGenerationCanvasStore(selectCanvasShotSourcesFromStore)
  const preview = useAssetPreview()
  const aspect = useWorkbenchStore(selectShownAspect)
  const tracks = useWorkbenchStore((state) => shownTimeline(state).tracks)
  const fps = useWorkbenchStore((state) => shownTimeline(state).fps) || 30
  const selected = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  // 这一镜在片子里一共用了多久：角标写它（没用上的写原片多长），选中它时这一格也标出来。
  const { used, on } = React.useMemo(() => {
    const uses = new Map<string, number>()
    let selectedNode = ''
    for (const clip of tracks.flatMap((track) => track.clips)) {
      const source = clipSource(clip)
      if (source?.kind !== 'canvas-node') continue
      uses.set(source.nodeId, (uses.get(source.nodeId) ?? 0) + clip.endFrame - clip.startFrame)
      if (selected.length === 1 && selected[0] === clip.id) selectedNode = source.nodeId
    }
    return { used: uses.size ? uses : NOT_USED, on: selectedNode }
  }, [selected, tracks])

  if (sources.length === 0) {
    return (
      <DesignEmptyState
        density="inline"
        icon={<IconMovie size={30} stroke={1.4} className="text-nomi-ink-30" />}
        title={t('previewSource.shots.emptyTitle')}
      />
    )
  }

  // 领了号的一组，人物、场景、首帧这些没号的一组：各按自己那组的形状排。
  const groups = [sources.filter((source) => source.shotIndex !== null), sources.filter((source) => source.shotIndex === null)].filter((group) => group.length > 0)
  return <>
    {groups.map((group) => {
      const cell = cellOf(group, aspect)
      const { width, height } = previewRatioOf(cell)
      // 332 宽：竖的一排四张，横的、方的三张；窄到 240 各少一张。
      return <div key={group[0].shotIndex === null ? 'others' : 'shots'} data-shot-cell={cell} className={cn('grid gap-x-2 gap-y-[9px] px-2.5 pb-2.5 pt-1', width >= height ? 'grid-cols-[repeat(auto-fill,minmax(96px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(68px,1fr))]')}>
        {group.map((source) => {
          const frames = used.get(source.nodeId)
          return <ShotCard
            key={source.nodeId} source={source} cell={cell} on={on === source.nodeId} revealAdd={revealAddNodeId === source.nodeId} onPreview={preview.open}
            seconds={frames ? timelineSeconds(frames, fps) : source.seconds ? timelineSeconds(source.seconds, 1) : ''}
          />
        })}
      </div>
    })}
    {preview.asset && <AssetPreviewDialog asset={preview.asset} onClose={preview.close} />}
  </>
}

/** 「字幕」：片子里的每一句字按先后排，点一句就跳过去并选中。 */
function CaptionList(): JSX.Element {
  const { t } = useTranslation()
  const lines = useWorkbenchStore((state) => shownTimeline(state).textClips)
  const tracks = useWorkbenchStore((state) => shownTimeline(state).tracks)
  const fps = useWorkbenchStore((state) => shownTimeline(state).fps)
  const selected = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const aspect = useWorkbenchStore(selectShownAspect)
  const { width, height } = previewRatioOf(aspect)
  const rows = React.useMemo(() => [...lines].sort((a, b) => a.startFrame - b.startFrame).map((line) => ({
    line,
    cover: pictureShownAt({ tracks }, line.startFrame),
  })), [lines, tracks])
  if (rows.length === 0) {
    return <DesignEmptyState density="inline" icon={<IconSubtitles size={30} stroke={1.4} className="text-nomi-ink-30" />} title={t('previewSource.captions.emptyTitle')} description={t('previewSource.captions.emptyDescription')} action={<AutoCaptionsButton />} />
  }
  return (
    <ul className="m-0 list-none px-2 pb-2 pt-1">
      {rows.map(({ line, cover }) => {
        const on = selected.includes(line.id)
        return (
          <li key={line.id} className="snap-start">
            <button
              type="button" data-caption-line={line.id} aria-current={on || undefined}
              className={cn('flex h-[59px] w-full cursor-pointer items-center gap-3 rounded-nomi-sm border-0 bg-transparent px-2 text-left text-nomi-ink hover:bg-nomi-ink-05', on && 'bg-[color-mix(in_srgb,var(--workbench-text)_10%,var(--nomi-paper))] hover:bg-[color-mix(in_srgb,var(--workbench-text)_10%,var(--nomi-paper))]')}
              onClick={() => { const store = useWorkbenchStore.getState(); store.selectTimelineClip(line.id); store.setTimelinePlayhead(line.startFrame) }}
            >
              <AspectThumb aspect={aspect} clip={cover} height={width > height ? 34 : 49} />
              <span className="min-w-0">
                <span className={cn('block truncate text-body font-medium leading-5', on && 'font-semibold')}>{line.text || t('timelineEditor.textTrack.empty')}</span>
                <span className="block text-caption leading-[18px] tabular-nums text-nomi-ink-60">{timelineTimecodePrecise(line.startFrame, fps)}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export type PreviewSourcePanelProps = {
  /** 画收起条还是展开内容——由剪辑页按本栏此刻的真实宽度定（PreviewWorkspace），不读存档开关：
   *  存档说开、窗口却放不下时，这里必须画收起条，不能把展开内容挤进 32px。 */
  collapsed: boolean
  onExpand: () => void
  onCollapse: () => void
}

export default function PreviewSourcePanel({ collapsed, onExpand, onCollapse }: PreviewSourcePanelProps): JSX.Element {
  const { t } = useTranslation()
  const tab = useWorkbenchStore((state) => state.previewSourceTab)
  const setTab = useWorkbenchStore((state) => state.setPreviewSourceTab)

  if (collapsed) {
    // 图标下带微字：一列孤图标认不出这是片库（2026-07-12 方案 A）。
    return <PanelRail icon={<IconPhoto size={16} stroke={1.7} />} label={t('previewSource.railLabel')} title={t('previewSource.expand')} onClick={onExpand} />
  }

  return (
    <aside className="workbench-preview-source flex h-full w-full min-w-0 flex-col overflow-hidden bg-nomi-paper" aria-label={t('previewSource.aria')}>
      <div className="flex h-12 flex-none items-center gap-1 px-3">
        <div className="flex min-w-0 flex-1 gap-1" role="tablist" aria-label={t('previewSource.aria')}>
          {([['shots', 'previewSource.tabs.shots'], ['captions', 'previewSource.tabs.captions']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              className={cn(
                'h-8 cursor-pointer whitespace-nowrap rounded-nomi-sm border-0 bg-transparent px-3 text-body text-nomi-ink-60 transition-colors duration-nomi-fast ease-nomi-fast hover:text-nomi-ink',
                tab === value && 'bg-nomi-ink-05 font-semibold text-nomi-ink',
              )}
              onClick={() => setTab(value)}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <WorkbenchIconButton size="sm" icon={<IconLayoutSidebarLeftCollapse />} label={t('previewSource.collapse')} onClick={onCollapse} data-preview-source-collapse="true" />
      </div>
      {/* 停下来总在整排上，不会切半张图。 */}
      <div className="min-h-0 flex-1 snap-y snap-proximity overflow-y-auto" role="tabpanel">
        {tab === 'shots' ? <ShotGrid /> : <CaptionList />}
      </div>
    </aside>
  )
}
