import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconSubtitles, IconX } from '@tabler/icons-react'
import { ICON_TIERS, WorkbenchButton, WorkbenchIconButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { cn } from '../../utils/cn'
import { lostClips, startAutoCaptions, stopAutoCaptions, useAutoCaptions, type AutoCaptions } from '../timeline/autoCaptions'
import { speakingClips } from '../timeline/spokenCaptions'
import { isLookingBack, shownTimeline } from '../timeline/timelineCommit'
import { focusPreviewTimeline } from '../timeline/timelineShortcuts'
import { useWorkbenchStore } from '../workbenchStore'

// eslint-disable-next-line react-refresh/only-export-components -- 与 AutoCaptionsButton 共用「自动字幕」名称/禁用/动作单一真源
export function useAutoCaptionsAction(): {
  label: string
  disabled: boolean
  disabledReason: string | undefined
  onSelect: () => void
} {
  const { t } = useTranslation()
  const timeline = useWorkbenchStore(shownTimeline)
  const lookingBack = useWorkbenchStore(isLookingBack)
  const listening = useAutoCaptions((state) => state.kind === 'listening')
  const silent = React.useMemo(() => !getDesktopBridge() || speakingClips(timeline).length === 0, [timeline])
  return {
    label: t('timelinePreview.autoCaptions.action'),
    disabled: lookingBack || listening || silent,
    disabledReason: lookingBack
      ? t('timelineVersions.editFirst')
      : listening
        ? t('timelinePreview.autoCaptions.busy')
        : silent
          ? t('timelinePreview.autoCaptions.noSound')
          : undefined,
    onSelect: () => { startAutoCaptions() },
  }
}

/** 「自动字幕」那一下。「文字」菜单和字幕栏用同一个；长相由放它的地方给。 */
export function AutoCaptionsButton({ onClick, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>): JSX.Element {
  const { label, disabled, disabledReason, onSelect } = useAutoCaptionsAction()
  return (
    <WorkbenchButton iconTier="corner" {...props} disabled={disabled} title={disabledReason} onClick={(event) => { onClick?.(event); onSelect() }}>
      <IconSubtitles /><span>{label}</span>
    </WorkbenchButton>
  )
}

const TEXT_BUTTON = 'h-6 shrink-0 rounded-nomi-sm border-0 bg-transparent px-2 text-caption text-workbench-muted hover:bg-workbench-hover hover:text-workbench-ink'

function timeLeft(t: ReturnType<typeof useTranslation>['t'], seconds: number): string {
  if (seconds <= 0) return ''
  return seconds > 90 ? t('timelinePreview.autoCaptions.minutesLeft', { minutes: Math.ceil(seconds / 60) }) : t('timelinePreview.autoCaptions.secondsLeft', { seconds: Math.ceil(seconds / 5) * 5 })
}

/** 要不要下载、听到哪了、加了几句，都在这一条里说；没在用的时候不占地方。 */
export function AutoCaptionsNotice({ className }: { className?: string }): JSX.Element | null {
  const { t } = useTranslation()
  const state = useAutoCaptions()
  if (state.kind === 'idle') return null
  const { head, detail, actions } = noticeOf(state, t)
  return (
    <div role="status" data-auto-captions={state.kind} className={cn('flex min-h-8 items-center gap-1 rounded-nomi border border-workbench-border bg-nomi-paper py-1 pl-3 pr-1 text-caption text-workbench-ink shadow-workbench-pop', className)}>
      <span className="line-clamp-2 min-w-0 flex-1 break-words pr-1">{head}{detail ? <span className="text-workbench-muted"> · {detail}</span> : null}</span>
      {actions}
    </div>
  )
}

function noticeOf(state: Exclude<AutoCaptions, { kind: 'idle' }>, t: ReturnType<typeof useTranslation>['t']): { head: string; detail?: string; actions: JSX.Element } {
  if (state.kind === 'ask') return {
    head: t('timelinePreview.autoCaptions.ask', { megabytes: state.megabytes, minutes: state.minutes }),
    actions: <>
      <WorkbenchButton className={TEXT_BUTTON} onClick={stopAutoCaptions}>{t('timelinePreview.autoCaptions.later')}</WorkbenchButton>
      <WorkbenchButton className={cn(TEXT_BUTTON, 'font-medium text-workbench-ink')} onClick={() => startAutoCaptions(true)}>{t('timelinePreview.autoCaptions.download')}</WorkbenchButton>
    </>,
  }
  if (state.kind === 'listening') return {
    head: state.download ?? t('timelinePreview.autoCaptions.listening', { at: state.at, of: state.of }),
    detail: state.download ? undefined : timeLeft(t, state.secondsLeft),
    actions: <WorkbenchButton className={TEXT_BUTTON} onClick={stopAutoCaptions}>{t('timelinePreview.autoCaptions.stop')}</WorkbenchButton>,
  }
  const lost = lostClips(state.lost)
  const missed = [
    state.failed > 0 ? t('timelinePreview.autoCaptions.failed', { clips: state.failed }) : '',
    lost.length > 0 ? t('timelinePreview.autoCaptions.lost', { clips: lost.length }) : '',
  ].filter(Boolean)
  const added = state.added > 0 ? t('timelinePreview.autoCaptions.added', { lines: state.added }) : state.spoke ? t('timelinePreview.autoCaptions.already') : missed.length > 0 ? '' : t('timelinePreview.autoCaptions.silent')
  // 一次只给一颗：先把还能听的听完，再去管文件不在了的。
  const [next, go] = state.failed > 0 ? ['retry', () => startAutoCaptions()] as const : lost.length > 0 ? ['view', () => goToFirst(state.lost)] as const : []
  return {
    head: [added, ...missed].filter(Boolean).join(t('timelinePreview.autoCaptions.join')),
    actions: <>
      {next ? <WorkbenchButton className={cn(TEXT_BUTTON, 'font-medium text-workbench-ink')} onClick={go}>{t(next === 'retry' ? 'timelinePreview.autoCaptions.retry' : 'timelinePreview.autoCaptions.view')}</WorkbenchButton> : null}
      <WorkbenchIconButton className="size-6 shrink-0 border-0 bg-transparent text-workbench-muted hover:bg-workbench-hover" label={t('timelinePreview.autoCaptions.close')} icon={<IconX {...ICON_TIERS.corner} />} onClick={stopAutoCaptions} />
    </>,
  }
}

/** 带他到第一段原文件不在的：选中、播放头过去。怎么换素材，时间轴上那一段自己会说。 */
function goToFirst(lost: readonly string[]): void {
  const [clip] = lostClips(lost)
  if (!clip) return stopAutoCaptions()
  const { selectTimelineClip, setTimelinePlayhead } = useWorkbenchStore.getState()
  selectTimelineClip(clip.id)
  setTimelinePlayhead(clip.startFrame)
  focusPreviewTimeline()
}
