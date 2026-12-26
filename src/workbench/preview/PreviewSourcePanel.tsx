import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconLayoutSidebarLeftCollapse, IconMovie, IconPhoto, IconSubtitles } from '@tabler/icons-react'
import { PanelRail } from './PanelRail'
import { cn } from '../../utils/cn'
import { DesignEmptyState, WorkbenchIconButton } from '../../design'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { startGenerationNodeDrag } from '../timeline/timelineDragPayload'
import { addGenerationNodeToTimelineEnd } from '../timeline/addNodeToTimelineEnd'
import { clipSource } from '../timeline/clipSource'
import { resolveClipFraming } from '../timeline/clipFraming'
import { selectViewedAspect } from '../timeline/composition'
import { resolveActiveClipsAtFrame } from '../timeline/timelineMath'
import { timelineSeconds, timelineTimecodePrecise } from '../timeline/timelineTimecode'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useFilmstrip } from '../../media/useFilmstrip'
import { NomiImage } from '../../design/media'
import { filmFrame } from '../../../electron/shared/filmFrameColors'
import { selectCanvasShotSourcesFromStore, type CanvasShotSource } from './canvasShotSources'
import { previewRatioOf } from './previewAspectRatios'
import { storyboardLabelSource, timelineClipName } from '../generation/list/storyboardLabels'

/**
 * 剪辑页左边的片库。两页：
 *  - 「镜头」= 画布上已出片的镜头，小图就是它在片子里的样子（跟着正在看的画幅）；拖进时间轴，点一下加到片尾。
 *  - 「字幕」= 片子里的每一句字，点一句就跳过去并选中它。
 * 选别的素材（配乐、导入的）在最左边那一列的「素材」，这里不放第二份。
 */
export function ShotCover({ source, fit }: { source: Pick<CanvasShotSource, 'mediaType' | 'url'> & { thumbnailUrl?: string }; fit: 'cover' | 'contain' }): JSX.Element {
  // 视频缺封面时复用胶片条缓存取第 1 格（与素材库封面同一份缓存，不重复抽）
  const filmstrip = useFilmstrip(source.mediaType === 'video' && !source.thumbnailUrl ? source.url : '')
  const staticSrc = source.thumbnailUrl || (source.mediaType === 'image' ? source.url : '')
  if (staticSrc) {
    return <NomiImage className={cn('absolute inset-0 h-full w-full', fit === 'cover' ? 'object-cover' : 'object-contain')} src={staticSrc} alt="" />
  }
  if (filmstrip?.status === 'ready') {
    return (
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: `url(${JSON.stringify(filmstrip.url)})`,
          backgroundSize: `${filmstrip.tiles * 100}% 100%`,
          backgroundPosition: 'left center',
          backgroundRepeat: 'no-repeat',
        }}
        aria-hidden="true"
      />
    )
  }
  return <div className="absolute inset-0 bg-nomi-ink-05" aria-hidden="true" />
}

const CHIP = 'absolute h-[18px] rounded-field px-[5px] text-micro leading-[18px] tabular-nums bg-nomi-overlay-chip-strong text-nomi-media-ink'

const ShotCard = React.memo(function ShotCard({ source, name, ratio, fit, on }: { source: CanvasShotSource; name: { number: string; text: string }; ratio: string; fit: 'cover' | 'contain'; on: boolean }): JSX.Element {
  const { t } = useTranslation()
  const nodeNow = () => useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === source.nodeId)
  return (
    <button
      type="button"
      draggable
      // 走查靠 nodeId 定位这张卡：按翻译串找会随文案漂。
      data-testid="preview-source-shot"
      data-node-id={source.nodeId}
      data-on={on || undefined}
      className="group block min-w-0 cursor-grab snap-start scroll-mt-1 border-0 bg-transparent p-0 text-left active:cursor-grabbing"
      title={t('previewSource.shots.itemHint', { name: source.label })}
      aria-label={t('previewSource.shots.itemHint', { name: source.label })}
      onDragStart={(event) => { const node = nodeNow(); if (node) startGenerationNodeDrag(event.dataTransfer, node) }}
      onClick={() => { const node = nodeNow(); if (node) void addGenerationNodeToTimelineEnd(node) }}
    >
      <span
        className={cn('relative block overflow-hidden rounded-nomi-sm group-hover:brightness-95 group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-nomi-ink', on && 'shadow-[0_0_0_2px_var(--nomi-paper),0_0_0_4px_var(--nomi-ink)]')}
        style={{ aspectRatio: ratio, background: filmFrame.background }}
      >
        <ShotCover source={source} fit={fit} />
        {name.number ? <b className={cn(CHIP, 'left-[5px] top-[5px] font-semibold')}>{name.number}</b> : null}
        {source.versions > 1 ? <span className={cn(CHIP, 'right-[5px] top-[5px]')}>{t('previewSource.shots.versions', { count: source.versions })}</span> : null}
        {source.seconds ? <span className={cn(CHIP, 'bottom-[5px] right-[5px]')}>{timelineSeconds(source.seconds, 1, 1)}</span> : null}
      </span>
      <span className={cn('mt-[5px] block truncate text-caption leading-[18px] text-nomi-ink-80', on && 'font-semibold text-nomi-ink')}>{name.text}</span>
    </button>
  )
})

const NO_CLIPS: ReadonlyMap<string, TimelineClip> = new Map()

/** 左栏「目录」抽屉在剪辑页也用这一格（协调裁决第 32 项）。 */
export function ShotGrid(): JSX.Element {
  const { t } = useTranslation()
  // 镜头栏按 result/shotIndex 派生已出片镜头；无号镜头（参考卡/首帧图/非分镜产物）按真实
  // position.y/x 排序 → 必须读真节点，不能喂位置无关投影（S3 F1：投影冻结旧位置 → 拖动后
  // 顺序不更新）。selectCanvasShotSourcesFromStore 读真 state.nodes 但按输出稳定 memo：位置无
  // 关的拖动帧产出同一列表引用 → 面板不重渲（保住 S3 画布外零重渲）；真发生重排才发新引用。
  const sources = useGenerationCanvasStore(selectCanvasShotSourcesFromStore)
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  const aspect = useWorkbenchStore(selectViewedAspect)
  const tracks = useWorkbenchStore((state) => state.timeline.tracks)
  const selected = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  // 这一镜在片子里用的是哪一段：黑边照它的，选中它时这一格也标出来。
  const { used, on } = React.useMemo(() => {
    const first = new Map<string, TimelineClip>()
    let selectedNode = ''
    for (const clip of tracks.flatMap((track) => track.clips)) {
      const source = clipSource(clip)
      if (source?.kind !== 'canvas-node') continue
      if (!first.has(source.nodeId)) first.set(source.nodeId, clip)
      if (selected.length === 1 && selected[0] === clip.id) selectedNode = source.nodeId
    }
    return { used: first.size ? first : NO_CLIPS, on: selectedNode }
  }, [selected, tracks])
  const names = React.useMemo(() => {
    const labels = storyboardLabelSource(designs)
    return new Map(sources.map(({ nodeId, label, storyboard }) => {
      const name = timelineClipName({}, { title: label, meta: storyboard ? { storyboardDesignId: storyboard.designId, shotId: storyboard.shotId } : null }, labels, t)
      return [nodeId, { number: name.number, text: name.title || name.shot }] as const
    }))
  }, [designs, sources, t])

  if (sources.length === 0) {
    return (
      <DesignEmptyState
        density="inline"
        icon={<IconMovie size={30} stroke={1.4} className="text-nomi-ink-30" />}
        title={t('previewSource.shots.emptyTitle')}
        description={t('previewSource.shots.emptyDescription')}
      />
    )
  }

  const { width, height } = previewRatioOf(aspect)
  return (
    // 332 宽：竖片一排四张，横片三张；窄到 240 各少一张。
    <div className={cn('grid gap-x-2 gap-y-[9px] px-2.5 pb-2.5 pt-1', width > height ? 'grid-cols-[repeat(auto-fill,minmax(96px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(68px,1fr))]')}>
      {sources.map((source) => (
        <ShotCard
          key={source.nodeId} source={source} name={names.get(source.nodeId)!} ratio={`${width} / ${height}`}
          fit={resolveClipFraming(used.get(source.nodeId), aspect).fit} on={on === source.nodeId}
        />
      ))}
    </div>
  )
}

/** 「字幕」：片子里的每一句字按先后排，点一句就跳过去并选中。 */
function CaptionList(): JSX.Element {
  const { t } = useTranslation()
  const lines = useWorkbenchStore((state) => state.timeline.textClips)
  const tracks = useWorkbenchStore((state) => state.timeline.tracks)
  const fps = useWorkbenchStore((state) => state.timeline.fps)
  const selected = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const rows = React.useMemo(() => [...lines].sort((a, b) => a.startFrame - b.startFrame).map((line) => ({
    line,
    cover: resolveActiveClipsAtFrame({ ...useWorkbenchStore.getState().timeline, tracks }, line.startFrame).find((clip) => clip.type !== 'audio' && clip.thumbnailUrl)?.thumbnailUrl,
  })), [lines, tracks])
  if (rows.length === 0) {
    return <DesignEmptyState density="inline" icon={<IconSubtitles size={30} stroke={1.4} className="text-nomi-ink-30" />} title={t('previewSource.captions.emptyTitle')} description={t('previewSource.captions.emptyDescription')} />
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
              <span className="block h-[49px] w-7 flex-none overflow-hidden rounded" style={{ background: filmFrame.background }}>
                {cover ? <NomiImage className="size-full object-cover" src={cover} alt="" /> : null}
              </span>
              <span className="min-w-0">
                <span className={cn('block truncate text-body font-medium leading-5', on && 'font-semibold')}>{line.text}</span>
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
          {(['shots', 'captions'] as const).map((value) => (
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
              {t(`previewSource.tabs.${value}`)}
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
