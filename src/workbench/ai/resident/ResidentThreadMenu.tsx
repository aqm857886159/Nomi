import React, { type JSX } from 'react'
import { IconPlus, IconTrash } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useAgentTraceDirectory } from '../../../desktop/useAgentTraceDirectory'
import { AnchoredPopover, WORKBENCH_MENU_PANEL_CLASS, WORKBENCH_MENU_SEPARATOR_CLASS } from '../../../design'
import { cn } from '../../../utils/cn'
import { LANE_UNDO_MS, laneMenuOrder, pendingLaneDeletes, subscribeLaneDeletes, type PendingLaneDelete } from '../lane/pendingLaneDeletes'

export type ResidentThreadEntry = Readonly<{
  laneName: string
  sessionId: string
  updatedAt: number
  /** 他在这条对话里说的第一句话；一句都没说过就没有，只贴了东西没写字是空串。 */
  title?: string
}>

/** 一行里看得见的大约就这么长；到这里还一样，他就分不出来了。 */
const TELL_APART_CHARS = 16
const opening = (thread: ResidentThreadEntry): string => (thread.title ?? '').slice(0, TELL_APART_CHARS)

/** 哪几条开头一样、得靠日期认：没有字的（没说过话、只贴了图）总是算。 */
function lookAlikes(lanes: readonly ResidentThreadEntry[]): ReadonlySet<string> {
  const seen = new Map<string, number>()
  for (const lane of lanes) seen.set(opening(lane), (seen.get(opening(lane)) ?? 0) + 1)
  return new Set(lanes.filter((lane) => !lane.title || seen.get(opening(lane))! > 1).map((lane) => lane.sessionId))
}

/**
 * 历史小窗：贴着面板头右端垂下来，点外面、按 Esc 就收（归 `AnchoredPopover` 管）。
 * 删掉的那一行留在原地变成「已删 · 撤销」，底色走满才真删——他正看着这一行，不用去别处找撤销。
 */
export function ResidentThreadMenu({
  anchorRef,
  lanes,
  activeLane,
  onNewThread,
  onActivateThread,
  onRemoveThread,
  onClose,
}: {
  anchorRef: React.RefObject<HTMLElement | null>
  lanes: readonly ResidentThreadEntry[]
  activeLane: string
  onNewThread: () => void
  onActivateThread: (laneName: string) => void
  onRemoveThread: (laneName: string) => void
  onClose: () => void
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const trace = useAgentTraceDirectory()
  const deleting = React.useSyncExternalStore(subscribeLaneDeletes, pendingLaneDeletes, pendingLaneDeletes)
  const [ordered] = React.useState(() => laneMenuOrder(lanes))
  const dated = lookAlikes(lanes)
  const when = new Intl.DateTimeFormat(i18n.language, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
  return (
    <AnchoredPopover anchorRef={anchorRef} anchorContainerSelector="[data-agent-panel-header]" align="end" gap={4} onClose={onClose}>
      <div
        className={cn(WORKBENCH_MENU_PANEL_CLASS, 'mr-2 flex max-h-[min(420px,70vh)] w-[280px] flex-col text-caption text-nomi-ink')}
        data-agent-thread-menu="true"
        role="dialog"
        aria-label={t('agentResident.threads')}
      >
        <button type="button" className={cn(ROW, 'gap-2 px-2 text-left hover:bg-nomi-ink-05')} onClick={() => { onNewThread(); onClose() }}>
          <IconPlus size={16} stroke={1.5} className="shrink-0 text-nomi-ink-60" />
          {t('agentResident.newThread')}
        </button>
        <div className={cn(WORKBENCH_MENU_SEPARATOR_CLASS, 'shrink-0')} role="separator" />
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
          {ordered(lanes).map((thread) => {
            const gone = deleting.get(thread.sessionId)
            if (gone) return <DeletedRow key={thread.sessionId} gone={gone} />
            const current = thread.laneName === activeLane
            const name = thread.title === undefined ? t('agentResident.untitledThread') : thread.title || t('agentResident.imageThread')
            return (
              <div key={thread.sessionId} className={cn(ROW, 'group/thread', current ? 'bg-nomi-ink-05' : 'hover:bg-nomi-ink-05')} data-agent-thread-row={thread.laneName}>
                <button
                  type="button"
                  className={cn('flex h-full min-w-0 flex-1 items-center gap-2 rounded-nomi px-2 text-left group-hover/thread:pr-9 group-has-[:focus-visible]/thread:pr-9', current && 'font-medium', thread.title === undefined && 'text-nomi-ink-60')}
                  aria-current={current ? 'true' : undefined}
                  title={thread.title || undefined}
                  onClick={() => { onActivateThread(thread.laneName); onClose() }}
                >
                  <span className="min-w-0 truncate">{name}</span>
                  {dated.has(thread.sessionId) ? (
                    <time className="ml-auto shrink-0 font-normal tabular-nums text-nomi-ink-60 group-hover/thread:hidden group-has-[:focus-visible]/thread:hidden">{when.format(thread.updatedAt)}</time>
                  ) : null}
                </button>
                <button
                  type="button"
                  className="absolute right-0.5 grid size-7 place-items-center rounded-nomi-sm text-nomi-ink-60 opacity-0 hover:bg-nomi-ink-10 hover:text-nomi-ink focus-visible:opacity-100 group-hover/thread:opacity-100"
                  aria-label={t('agentResident.removeThread')}
                  title={t('agentResident.removeThread')}
                  onClick={() => onRemoveThread(thread.laneName)}
                >
                  <IconTrash size={16} stroke={1.5} />
                </button>
              </div>
            )
          })}
        </div>
        {trace.available ? (
          <div className="shrink-0">
            <div className={WORKBENCH_MENU_SEPARATOR_CLASS} role="separator" />
            <button
              type="button"
              data-agent-trace-open="session"
              disabled={trace.busy}
              className={cn(ROW, 'w-full px-2 text-left text-nomi-ink-60 hover:bg-nomi-ink-05 disabled:opacity-50')}
              onClick={() => { void trace.open(activeLane) }}
            >
              {t(trace.busy ? 'settings.general.trace.opening' : 'agentResident.viewTrace')}
            </button>
            {trace.message ? <p role="alert" className="px-2 py-1 text-caption text-nomi-ink-60">{trace.message}</p> : null}
          </div>
        ) : null}
      </div>
    </AnchoredPopover>
  )
}

const ROW = 'relative flex h-8 w-full shrink-0 items-center rounded-nomi'

/** 走掉多少底色 = 离真删还有多久；重新打开小窗时从走到的地方接着走。 */
function DeletedRow({ gone }: { gone: PendingLaneDelete }): JSX.Element {
  const { t } = useTranslation()
  const [elapsed] = React.useState(() => Math.min(LANE_UNDO_MS, Math.max(0, LANE_UNDO_MS - (gone.deadline - Date.now()))))
  return (
    <div className={cn(ROW, 'overflow-hidden px-2 text-nomi-ink-60')} data-agent-thread-deleted="true" role="status">
      <span className="absolute inset-0 origin-left bg-nomi-ink-05 motion-safe:animate-nomi-undo-fill" style={{ animationDelay: `-${elapsed}ms` }} aria-hidden="true" />
      <span className="relative min-w-0 flex-1 truncate">{t('agentResident.threadDeleted')}</span>
      {gone.undo ? (
        <button type="button" className="relative -mr-1 h-7 shrink-0 rounded-nomi-sm px-2 font-medium text-nomi-ink hover:bg-nomi-ink-10" onClick={gone.undo}>
          {t('common.undo')}
        </button>
      ) : null}
    </div>
  )
}
