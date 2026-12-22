// 顶栏右上的「导出」：大按钮出 MP4；Mac 上旁边一个小箭头，里面是同一件事的另一个去处「去剪映接着改」。
// 挤到只剩图标时，两颗合成一颗、点开就是那张菜单——箭头不许再占让位的宽（拍板图 NomiEntryTopbar 的顺序）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { IconChevronDown, IconDownload, IconExternalLink } from '@tabler/icons-react'
import { AnchoredPopover, NomiLoadingMark, WorkbenchButton, WorkbenchMenu } from '../../../design'
import { getDesktopBridge } from '../../../desktop/bridge'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import {
  cancelJianyingHandoff,
  dismissJianyingReceipt,
  openJianying,
  startJianyingHandoff,
  useJianyingHandoff,
} from '../../../workbench/export/jianying/jianyingHandoff'
import { storyboardLabelSource, timelineClipDisplayName } from '../../../workbench/generation/list/storyboardLabels'
import {
  canExportPreviewTimeline,
  isPreviewExportBusy,
  previewExportStageKey,
  requestPreviewExport,
  requestPreviewExportCancel,
  usePreviewExportState,
} from '../../../workbench/preview/previewExportRequest'
import { selectCompositionAspectRatio, selectCompositionResolution } from '../../../workbench/timeline/composition'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { isProjectOpen } from '../../../workbench/project/projectCanvasReadSurface'
import { shellChromePlatform } from '../shellGeometry'
import { BarTooltip } from './BarTooltip'
import { JianyingReceipt } from './JianyingReceipt'

const PILL = 'app-no-drag inline-flex h-8 items-center border-0 text-caption font-medium bg-nomi-ink text-nomi-paper hover:bg-nomi-ink-80 disabled:pointer-events-none disabled:opacity-60'

/** `compact` = 顶栏挤的时候只留图标。分辨率不在按钮上：菜单、右栏「导出分辨率」和悬停提示里都有。 */
export function ShellExportButton({ compact, projectName }: { compact: boolean; projectName: string }): JSX.Element {
  const { t } = useTranslation()
  const previewExport = usePreviewExportState()
  const exportBusy = isPreviewExportBusy(previewExport.status)
  const cancelling = exportBusy && Boolean(previewExport.cancelling)
  const content = useWorkbenchStore(useShallow((state) => ({ tracks: state.timeline.tracks, textClips: state.timeline.textClips })))
  const empty = !canExportPreviewTimeline(content)
  const aspect = useWorkbenchStore(selectCompositionAspectRatio)
  const resolution = useWorkbenchStore(selectCompositionResolution)
  const stageKey = previewExportStageKey(previewExport.status)
  const percent = Math.round(previewExport.progress * 100)
  const sending = useJianyingHandoff((state) => state.sending)
  const jianyingAvailable = shellChromePlatform() === 'mac' && Boolean(getDesktopBridge()?.exports?.sendToJianying)
  const hasMenu = jianyingAvailable && !exportBusy && !sending
  const merged = hasMenu && compact
  const disabled = !sending && (empty || cancelling)

  const label = sending ? t('timelinePreview.jianying.sending')
    : cancelling ? t('timelinePreview.exportCancelling')
      : exportBusy && stageKey
        ? t('timelinePreview.exportBusyReason', { stage: t(stageKey), percent })
        : t('timelinePreview.exportMp4')
  const text = sending ? t('timelinePreview.jianying.sending')
    : cancelling ? t('timelinePreview.exportCancelling')
      : exportBusy
        ? t('timelinePreview.exporting', { percent })
        : t('timelinePreview.exportMp4')
  const tooltip = sending || exportBusy ? label
    : empty ? t('timelinePreview.exportEmptyReason')
      : `${label} · ${aspect} · ${resolution}`
  const onMainClick = sending ? cancelJianyingHandoff : exportBusy ? requestPreviewExportCancel : requestPreviewExport
  const anchorRef = React.useRef<HTMLSpanElement | null>(null)
  const [menuOpen, setMenuOpen] = React.useState(false)
  // 顶栏这组按钮在送出前后会换样子（小箭头卸掉、窄窗那颗换一层外壳），键盘的焦点会掉到页面上。
  // 最后一下是按键就接回导出按钮（进行中它就是「取消」）；是鼠标就不抢（抢了会让悬停名字点完还挂着）。
  // 不看 :focus-visible：先用过键盘、再用鼠标点菜单时，它还记着上一次。
  const byKeyboard = React.useRef(false)
  React.useEffect(() => {
    const onKey = (): void => { byKeyboard.current = true }
    const onPointer = (): void => { byKeyboard.current = false }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer, true)
    }
  }, [])
  const mainOf = React.useCallback(() => anchorRef.current?.querySelector<HTMLElement>('[data-shell-export]') ?? null, [])
  React.useEffect(() => {
    if (byKeyboard.current && document.activeElement === document.body) mainOf()?.focus({ preventScroll: true })
  }, [sending, mainOf])

  const items = [
    { id: 'mp4', label: t('timelinePreview.exportMp4WithResolution', { resolution }), icon: IconDownload, onSelect: requestPreviewExport },
    {
      id: 'jianying',
      label: t('timelinePreview.jianying.continue'),
      description: t('timelinePreview.jianying.oneWay'),
      icon: IconExternalLink,
      onSelect: () => { void startJianyingHandoff(projectName) },
    },
  ]
  const mainButton = (
    <WorkbenchButton
      className={cn(
        PILL,
        'gap-1.5',
        hasMenu && !merged ? 'rounded-l-full rounded-r-none' : 'rounded-pill',
        compact ? 'w-8 justify-center px-0' : 'px-3',
      )}
      iconTier="tool"
      aria-label={merged ? t('timelinePreview.exportMenu') : label}
      aria-busy={cancelling || sending || undefined}
      data-export-busy={exportBusy ? 'true' : 'false'}
      data-export-cancelling={cancelling ? 'true' : undefined}
      data-shell-export
      data-shell-export-compact={compact ? 'true' : undefined}
      disabled={disabled}
      onClick={merged ? undefined : onMainClick}
    >
      {exportBusy || sending ? <NomiLoadingMark size={14} className="shrink-0" /> : <IconDownload />}
      <span className={cn('whitespace-nowrap', compact && 'hidden')}>{text}</span>
    </WorkbenchButton>
  )

  return (
    <span ref={anchorRef} className="app-no-drag mx-1 inline-flex items-center gap-px" data-shell-export-group data-board="topbar.export">
      <BarTooltip label={tooltip} muted={merged && menuOpen}>
        <span className={cn('inline-flex', disabled && 'cursor-not-allowed')} tabIndex={disabled ? 0 : undefined}>
          {merged ? <WorkbenchMenu align="end" ariaLabel={t('timelinePreview.exportMenu')} items={items} trigger={mainButton} onOpenChange={setMenuOpen} /> : mainButton}
        </span>
      </BarTooltip>
      {hasMenu && !merged ? (
        <WorkbenchMenu
          align="end"
          ariaLabel={t('timelinePreview.jianying.moreExports')}
          items={items}
          trigger={(
            <WorkbenchButton
              className={cn(PILL, 'w-6 justify-center rounded-l-none rounded-r-full px-0')}
              iconTier="tool"
              aria-label={t('timelinePreview.jianying.moreExports')}
              data-shell-export-more
              disabled={empty}
            >
              <IconChevronDown aria-hidden="true" />
            </WorkbenchButton>
          )}
        />
      ) : null}
      <JianyingReceiptHost anchorRef={anchorRef} returnFocus={() => (byKeyboard.current ? mainOf() : null)} />
    </span>
  )
}

function JianyingReceiptHost({ anchorRef, returnFocus }: {
  anchorRef: React.RefObject<HTMLSpanElement | null>
  returnFocus: () => HTMLElement | null
}): JSX.Element | null {
  const { t } = useTranslation()
  const result = useJianyingHandoff((state) => state.result)
  const timeline = useWorkbenchStore((state) => state.timeline)
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  // 做的那段时间里换了项目：回执里的镜头名对不上这条时间轴，回到原项目再看。
  if (!result || !isProjectOpen(result.projectId)) return null
  // 片段叫什么和时间轴、画布、Agent 同一个函数；查不到名字的按时间顺序说。
  const clipName = (clipId: string): string => {
    const clips = timeline.tracks.filter((track) => track.type !== 'audio').flatMap((track) => track.clips).sort((a, b) => a.startFrame - b.startFrame)
    const index = clips.findIndex((clip) => clip.id === clipId)
    const clip = clips[index] ?? timeline.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clipId)
    if (!clip) return ''
    const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === clip.sourceNodeId)
    return timelineClipDisplayName(clip, node, storyboardLabelSource(designs), t)
      || (index >= 0 ? t('timelinePreview.jianying.shotByOrder', { index: index + 1 }) : '')
  }
  return (
    <AnchoredPopover anchorRef={anchorRef} align="end" gap={8} onClose={dismissJianyingReceipt} returnFocusFallback={returnFocus}>
      <JianyingReceipt result={result} clipName={clipName} onOpen={openJianying} onClose={dismissJianyingReceipt} />
    </AnchoredPopover>
  )
}
