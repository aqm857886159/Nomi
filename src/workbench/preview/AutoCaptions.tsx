import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconSubtitlesAi, IconX } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchIconButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { cn } from '../../utils/cn'
import { startAutoCaptions, stopAutoCaptions, useAutoCaptions, type AutoCaptions } from '../timeline/autoCaptions'
import { speakingClips } from '../timeline/spokenCaptions'
import { useWorkbenchStore } from '../workbenchStore'

/** 「自动字幕」那一下。「文字」菜单和字幕栏用同一个；长相由放它的地方给。 */
export function AutoCaptionsButton({ onClick, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>): JSX.Element {
  const { t } = useTranslation()
  const timeline = useWorkbenchStore((state) => state.timeline)
  const listening = useAutoCaptions((state) => state.kind === 'listening')
  const silent = React.useMemo(() => !getDesktopBridge() || speakingClips(timeline).length === 0, [timeline])
  return (
    <span className="contents" title={listening ? t('timelinePreview.autoCaptions.busy') : silent ? t('timelinePreview.autoCaptions.noSound') : undefined}>
      <button type="button" {...props} disabled={listening || silent} onClick={(event) => { onClick?.(event); startAutoCaptions() }}>
        <IconSubtitlesAi size={14} /><span>{t('timelinePreview.autoCaptions.action')}</span>
      </button>
    </span>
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
  const { head, detail, title, actions } = noticeOf(state, t)
  return (
    <div role="status" data-auto-captions={state.kind} title={title} className={cn('flex min-h-8 items-center gap-1 rounded-nomi border border-workbench-border bg-nomi-paper py-1 pl-3 pr-1 text-caption text-workbench-ink shadow-workbench-pop', className)}>
      <span className="line-clamp-2 min-w-0 flex-1 break-words pr-1">{head}{detail ? <span className="text-workbench-muted">{head ? ' · ' : ''}{detail}</span> : null}</span>
      {actions}
    </div>
  )
}

function noticeOf(state: Exclude<AutoCaptions, { kind: 'idle' }>, t: ReturnType<typeof useTranslation>['t']): { head: string; detail?: string; title?: string; actions: JSX.Element } {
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
  const missed = state.missed.length > 0 ? t('timelinePreview.autoCaptions.missed', { clips: state.missed.length, names: state.missed.join(t('timelinePreview.autoCaptions.comma')) }) : undefined
  return {
    head: state.added > 0 ? t('timelinePreview.autoCaptions.added', { lines: state.added }) : state.spoke ? t('timelinePreview.autoCaptions.already') : missed ? '' : t('timelinePreview.autoCaptions.silent'),
    detail: missed, title: missed,
    actions: <>
      {missed ? <WorkbenchButton className={cn(TEXT_BUTTON, 'font-medium text-workbench-ink')} onClick={() => startAutoCaptions()}>{t('timelinePreview.autoCaptions.retry')}</WorkbenchButton> : null}
      <WorkbenchIconButton className="size-6 shrink-0 border-0 bg-transparent text-workbench-muted hover:bg-workbench-hover" label={t('timelinePreview.autoCaptions.close')} icon={<IconX size={13} />} onClick={stopAutoCaptions} />
    </>,
  }
}
