// 顶栏右上的「导出」：大按钮出 MP4；Mac 上旁边一个小箭头，里面是同一件事的另一个去处「去剪映接着改」。
// 挤到只剩图标时，两颗合成一颗、点开就是那张菜单——箭头不许再占让位的宽（拍板图 NomiEntryTopbar 的顺序）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { IconChevronDown, IconDownload, IconExternalLink } from '@tabler/icons-react'
import { AnchoredPopover, ICON_TIERS, NomiLoadingMark, WorkbenchButton, WorkbenchMenu } from '../../../design'
import { getDesktopBridge } from '../../../desktop/bridge'
import { usePausedFeature } from '../../../desktop/pausedFeatureStore'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import {
  cancelJianyingHandoff,
  dismissJianyingReceipt,
  openJianying,
  startJianyingHandoff,
  useJianyingHandoff,
} from '../../../workbench/export/jianying/jianyingHandoff'
import { storyboardLabelSource, timelineClipName } from '../../../workbench/generation/list/storyboardLabels'
import {
  canExportPreviewTimeline,
  isPreviewExportBusy,
  previewExportStageKey,
  requestPreviewExport,
  requestPreviewExportCancel,
  usePreviewExportState,
} from '../../../workbench/preview/previewExportRequest'
import { selectViewedAspect, selectCompositionResolution } from '../../../workbench/timeline/composition'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { isProjectOpen } from '../../../workbench/project/projectCanvasReadSurface'
import { fullClipName } from '../../../workbench/timeline/timelineClipFace'
import { timelineTimecodePrecise } from '../../../workbench/timeline/timelineTimecode'
import type { TimelineClip } from '../../../workbench/timeline/timelineTypes'
import { shellChromePlatform } from '../shellGeometry'
import { BarTooltip } from './BarTooltip'
import { JianyingReceipt } from './JianyingReceipt'

const PILL = 'app-no-drag inline-flex h-8 items-center border-0 text-caption font-medium bg-nomi-ink text-nomi-paper hover:bg-nomi-ink-80 disabled:pointer-events-none disabled:opacity-60'

/** `compact` = 顶栏挤的时候只留图标。分辨率不在按钮上：菜单、右栏「导出分辨率」和悬停提示里都有。 */
export function ShellExportButton({ compact, projectName }: { compact: boolean; projectName: string }): JSX.Element {
  const { t } = useTranslation()
  const previewExport = usePreviewExportState()
  const sending = previewExport.status === 'sending'
  const busy = isPreviewExportBusy(previewExport.status)
  const exportBusy = busy && !sending
  const cancelling = exportBusy && Boolean(previewExport.cancelling)
  const content = useWorkbenchStore(useShallow((state) => ({ tracks: state.timeline.tracks, textClips: state.timeline.textClips })))
  const empty = !canExportPreviewTimeline(content)
  const aspect = useWorkbenchStore(selectViewedAspect)
  const resolution = useWorkbenchStore(selectCompositionResolution)
  const stageKey = previewExportStageKey(previewExport.status)
  const percent = Math.round(previewExport.progress * 100)
  const jianyingPaused = usePausedFeature('jianying')
  const jianyingAvailable = shellChromePlatform() === 'mac' && Boolean(getDesktopBridge()?.exports?.sendToJianying)
  // 进行中菜单打不开，但触发按钮原地不动：撤掉它，键盘的焦点就没地方回了。
  const merged = jianyingAvailable && compact
  const menuOnClick = merged && !busy
  const disabled = !sending && (empty || cancelling)

  const label = sending ? t('timelinePreview.jianying.sending')
    : cancelling ? t('timelinePreview.exportCancelling')
      : exportBusy && stageKey
        ? t('timelinePreview.exportBusyReason', { stage: t(stageKey), percent })
        : t('timelinePreview.exportMp4')
  // 按钮多宽和它在忙什么无关：几句字叠在同一格，宽度恒按最宽的一句算（中英各自撑开），顶栏不用重量。
  // 按钮上只写短的；完整说法在 `label`（悬停提示和读屏名字）。
  const exportingFace = (value: number) => t('timelinePreview.exporting', { percent: value })
  const widest = { idle: t('timelinePreview.exportMp4'), sending: t('timelinePreview.jianying.cancel'), cancelling: t('timelinePreview.exportCancelling'), exporting: exportingFace(100) }
  const text = sending ? widest.sending : cancelling ? widest.cancelling : exportBusy ? exportingFace(percent) : widest.idle
  const tooltip = sending || exportBusy ? label
    : empty ? t('timelinePreview.exportEmptyReason')
      : `${label} · ${aspect} · ${resolution}`
  const onMainClick = sending ? cancelJianyingHandoff : exportBusy ? requestPreviewExportCancel : requestPreviewExport
  const anchorRef = React.useRef<HTMLSpanElement | null>(null)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const items = [
    { id: 'mp4', label: t('timelinePreview.exportMp4WithResolution', { resolution }), icon: IconDownload, onSelect: requestPreviewExport },
    {
      id: 'jianying',
      label: t('timelinePreview.jianying.continue'),
      description: t(jianyingPaused ? 'common.featurePaused' : 'timelinePreview.jianying.oneWay'),
      disabled: jianyingPaused,
      icon: IconExternalLink,
      onSelect: () => { void startJianyingHandoff(projectName) },
    },
  ]
  const mainButton = (
    <WorkbenchButton
      className={cn(
        PILL,
        'gap-1.5',
        jianyingAvailable && !merged ? 'rounded-l-full rounded-r-none' : 'rounded-pill',
        compact ? 'w-8 justify-center px-0' : 'px-3',
      )}
      iconTier="tool"
      aria-label={menuOnClick ? t('timelinePreview.exportMenu') : label}
      data-export-busy={exportBusy ? 'true' : 'false'}
      data-export-cancelling={cancelling ? 'true' : undefined}
      data-shell-export
      data-shell-export-compact={compact ? 'true' : undefined}
      disabled={disabled}
      // 窄窗忙的时候这颗就是「取消」，别再对读屏说它带菜单。
      {...(merged && busy ? { 'aria-haspopup': false } : {})}
      onClick={menuOnClick ? undefined : onMainClick}
    >
      {busy ? <NomiLoadingMark size={ICON_TIERS.tool.size} className="shrink-0" /> : <IconDownload />}
      <span className={cn('inline-grid justify-items-center whitespace-nowrap tabular-nums', compact && 'hidden')}>
        {Object.entries(widest).map(([id, sizer]) => (
          <span key={id} className="invisible [grid-area:1/1]" aria-hidden="true" data-shell-export-sizer={id}>{sizer}</span>
        ))}
        <span className="[grid-area:1/1]" data-shell-export-text>{text}</span>
      </span>
    </WorkbenchButton>
  )

  return (
    <span ref={anchorRef} className="app-no-drag mx-1 inline-flex items-center gap-px" data-shell-export-group data-board="topbar.export">
      <BarTooltip label={tooltip} muted={menuOnClick && menuOpen}>
        <span className={cn('inline-flex', disabled && 'cursor-not-allowed')} tabIndex={disabled ? 0 : undefined}>
          {merged ? <WorkbenchMenu align="end" ariaLabel={t('timelinePreview.exportMenu')} items={items} trigger={mainButton} disabled={busy} onOpenChange={setMenuOpen} /> : mainButton}
        </span>
      </BarTooltip>
      {jianyingAvailable && !merged ? (
        <WorkbenchMenu
          align="end"
          disabled={busy}
          ariaLabel={t('timelinePreview.jianying.moreExports')}
          items={items}
          trigger={(
            <WorkbenchButton
              className={cn(PILL, 'w-6 justify-center rounded-l-none rounded-r-full px-0 aria-disabled:pointer-events-none aria-disabled:opacity-60')}
              iconTier="tool"
              aria-label={t('timelinePreview.jianying.moreExports')}
              data-shell-export-more
              // 忙的时候只压淡：原生 disabled 会让焦点掉到页面上。
              disabled={empty && !busy}
              aria-disabled={busy || undefined}
            >
              <IconChevronDown aria-hidden="true" />
            </WorkbenchButton>
          )}
        />
      ) : null}
      <JianyingReceiptHost anchorRef={anchorRef} />
    </span>
  )
}

function JianyingReceiptHost({ anchorRef }: { anchorRef: React.RefObject<HTMLSpanElement | null> }): JSX.Element | null {
  const { t } = useTranslation()
  const result = useJianyingHandoff((state) => state.result)
  const timeline = useWorkbenchStore((state) => state.timeline)
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  // 做的那段时间里换了项目：回执里的镜头名对不上这条时间轴，回到原项目再看。
  if (!result || !isProjectOpen(result.projectId)) return null
  // 片段叫什么和时间轴、画布、Agent 同一个函数；没名字的按时间位置说，同名的后面带上时间。
  const nameOf = (clip: TimelineClip): string => {
    const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === clip.sourceNodeId)
    return fullClipName(timelineClipName(clip, node, storyboardLabelSource(designs), t))
  }
  const clipName = (clipId: string): { name: string; time?: string } => {
    const clips = timeline.tracks.flatMap((track) => track.clips)
    const clip = clips.find((candidate) => candidate.id === clipId)
    if (!clip) return { name: '' }
    const time = timelineTimecodePrecise(clip.startFrame, timeline.fps, true)
    const name = nameOf(clip)
    return !name || clips.some((other) => other !== clip && nameOf(other) === name) ? { name, time } : { name }
  }
  return (
    <ReceiptPopover anchorRef={anchorRef}>
      <JianyingReceipt result={result} clipName={clipName} onOpen={openJianying} onClose={dismissJianyingReceipt} />
    </ReceiptPopover>
  )
}

/** 回执是自己冒出来的：弹出那一刻焦点还在导出按钮这组上才接过去，否则创作者按的空格会落到「打开剪映」上。 */
function ReceiptPopover({ anchorRef, children }: { anchorRef: React.RefObject<HTMLSpanElement | null>; children: React.ReactNode }): JSX.Element {
  const [takeFocus] = React.useState(() => Boolean(anchorRef.current?.contains(document.activeElement)))
  return (
    <AnchoredPopover anchorRef={anchorRef} align="end" gap={8} initialFocus={takeFocus} onClose={dismissJianyingReceipt}>
      {children}
    </AnchoredPopover>
  )
}
