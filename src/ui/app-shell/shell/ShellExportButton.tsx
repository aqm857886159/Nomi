// 空闲先选导出设置，MP4 进行中只打开任务。送剪映仍由交接入口处理。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { IconDownload } from '@tabler/icons-react'
import { AnchoredPopover, ICON_TIERS, NomiLoadingMark, WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import {
  cancelJianyingHandoff,
  dismissJianyingReceipt,
  openJianying,
  useJianyingHandoff,
} from '../../../workbench/export/jianying/jianyingHandoff'
import { storyboardLabelSource, timelineClipName } from '../../../workbench/generation/list/storyboardLabels'
import {
  canExportPreviewTimeline,
  isPreviewExportBusy,
  PREVIEW_EXPORT_CARD_EVENT,
  usePreviewExportState,
} from '../../../workbench/preview/previewExportRequest'
import { SaveFilmHint } from '../../../workbench/onboarding/FirstFilmHint'
import { useTaskCenterOverlayStore } from '../../../workbench/taskCenter/taskCenterOverlayStore'
import { selectCompositionResolution, selectViewedAspect } from '../../../workbench/timeline/composition'
import { isLookingBack } from '../../../workbench/timeline/timelineCommit'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { isProjectOpen } from '../../../workbench/project/projectCanvasReadSurface'
import { fullClipName } from '../../../workbench/timeline/timelineClipFace'
import { timelineTimecodePrecise } from '../../../workbench/timeline/timelineTimecode'
import type { TimelineClip } from '../../../workbench/timeline/timelineTypes'
import { BarTooltip } from './BarTooltip'
import { JianyingReceipt } from './JianyingReceipt'
import { ShellExportCard } from './ShellExportCard'

/** `compact` = 顶栏挤的时候只留图标（32 圆），悬停出字。 */
export function ShellExportButton({ compact, projectName }: { compact: boolean; projectName: string }): JSX.Element {
  const { t } = useTranslation()
  const { status, cancelling: asked, run } = usePreviewExportState()
  const sending = status === 'sending'
  const busy = isPreviewExportBusy(status)
  const exportBusy = busy && !sending
  const cancelling = exportBusy && Boolean(asked)
  const empty = !canExportPreviewTimeline(useWorkbenchStore(useShallow((state) => ({ tracks: state.timeline.tracks, textClips: state.timeline.textClips }))))
  const aspect = useWorkbenchStore(selectViewedAspect)
  const resolution = useWorkbenchStore(selectCompositionResolution)
  // 回看时不许从当前工程导出。原先已在运行的任务仍能查看，在任务行单独取消。
  const lookingBack = useWorkbenchStore(isLookingBack) && !busy
  const elsewhere = exportBusy && run && !isProjectOpen(run.projectId)
  const disabled = busy ? Boolean(cancelling || elsewhere) : empty || lookingBack
  const showTasks = () => useTaskCenterOverlayStore.setState(({ openRequestSeq }) => ({ openRequestSeq: openRequestSeq + 1 }))
  const buttonRef = React.useRef<HTMLButtonElement>(null)
  const [cardAsked, setCardAsked] = React.useState(false)
  // 在忙、没东西可导：卡都不在。
  const cardOpen = cardAsked && !busy && !empty && !lookingBack
  if (cardAsked && !cardOpen) setCardAsked(false)
  React.useEffect(() => {
    const open = (): void => setCardAsked(true)
    window.addEventListener(PREVIEW_EXPORT_CARD_EVENT, open)
    return () => window.removeEventListener(PREVIEW_EXPORT_CARD_EVENT, open)
  }, [])

  const label = sending ? t('timelinePreview.jianying.sending')
    : cancelling ? t('timelinePreview.exportCancelling')
      : elsewhere ? t('timelinePreview.exportOtherProject')
        : exportBusy ? t('timelinePreview.exportBusyReason')
          : t('timelinePreview.exportMp4')
  // 按钮多宽和它在忙什么无关：几句字叠在同一格，宽度恒按最宽的一句算（中英各自撑开），顶栏不用重量。
  const widest = { idle: t('timelinePreview.exportMp4'), sending: t('timelinePreview.jianying.cancel'), cancelling: t('timelinePreview.exportCancelling'), exporting: t('timelinePreview.exporting') }
  const text = sending ? widest.sending : cancelling ? widest.cancelling : exportBusy ? widest.exporting : widest.idle
  const tooltip = busy ? label
    : lookingBack ? t('timelineVersions.exportFirst')
      : empty ? t('timelinePreview.exportEmptyReason')
      : `${label} · ${aspect} · ${resolution}`
  return (
    <>
      <BarTooltip label={tooltip}>
        <span className={cn('app-no-drag inline-flex', disabled && 'cursor-not-allowed')} tabIndex={disabled ? 0 : undefined} data-board="topbar.export">
          <WorkbenchButton
            ref={buttonRef}
            className={cn(
              'app-no-drag inline-flex h-8 items-center gap-1.5 rounded-pill border-0 text-caption font-medium',
              cardOpen ? 'bg-nomi-ink-10 text-nomi-ink' : 'bg-nomi-ink text-nomi-paper hover:bg-nomi-ink-80',
              'disabled:pointer-events-none disabled:opacity-60',
              compact ? 'w-8 justify-center px-0' : 'px-3',
            )}
            iconTier="tool"
            aria-label={label}
            aria-busy={cancelling || undefined}
            data-export-busy={exportBusy ? 'true' : 'false'}
            data-export-cancelling={cancelling ? 'true' : undefined}
            data-shell-export
            data-shell-export-compact={compact ? 'true' : undefined}
            disabled={disabled}
            aria-haspopup={sending ? undefined : 'dialog'}
            aria-expanded={busy ? undefined : cardOpen}
            onClick={sending ? cancelJianyingHandoff : exportBusy ? showTasks : () => setCardAsked((open) => !open)}
          >
            {sending ? <NomiLoadingMark size={ICON_TIERS.tool.size} decorative className="shrink-0" /> : <IconDownload />}
            <span className={cn('inline-grid justify-items-center whitespace-nowrap tabular-nums', compact && 'hidden')}>
              {Object.entries(widest).map(([id, sizer]) => (
                <span key={id} className="invisible [grid-area:1/1]" aria-hidden="true" data-shell-export-sizer={id}>{sizer}</span>
              ))}
              <span className="[grid-area:1/1]" data-shell-export-text>{text}</span>
            </span>
          </WorkbenchButton>
        </span>
      </BarTooltip>
      {cardOpen ? <ShellExportCard anchorRef={buttonRef} projectName={projectName} onClose={() => setCardAsked(false)} /> : busy ? null : <SaveFilmHint anchorRef={buttonRef} />}
      <JianyingReceiptHost anchorRef={buttonRef} />
    </>
  )
}

function JianyingReceiptHost({ anchorRef }: { anchorRef: React.RefObject<HTMLElement | null> }): JSX.Element | null {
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
function ReceiptPopover({ anchorRef, children }: { anchorRef: React.RefObject<HTMLElement | null>; children: React.ReactNode }): JSX.Element {
  const [takeFocus] = React.useState(() => Boolean(anchorRef.current?.contains(document.activeElement)))
  return (
    <AnchoredPopover anchorRef={anchorRef} align="end" gap={8} initialFocus={takeFocus} onClose={dismissJianyingReceipt}>
      {children}
    </AnchoredPopover>
  )
}
