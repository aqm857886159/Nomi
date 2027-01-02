import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import { DesignEmptyState, WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { useModalEscapeHandler } from '../../../design/modalInputLayer'
import { toast } from '../../../ui/toast'
import { cn } from '../../../utils/cn'
import { projectOperationFailureText } from '../../project/projectOperationFailureText'
import { useWorkbenchStore } from '../../workbenchStore'
import { useTimelineGestureActive } from '../timelineGesture'
import { timelineTimecodePrecise } from '../timelineTimecode'
import { goBackToCut, readCut } from './goBackToCut'
import { contentNow } from './timelineVersionContent'
import { openVersionKeeper, settleTimelineVersions } from './timelineVersionKeeper'
import { versionName, versionRowName, versionWhen } from './timelineVersionName'
import { listOpenVersions, timelineVersionsListed, useTimelineVersionStore, type KeptCut } from './timelineVersionStore'
import { isShortcutTextTarget } from '../../../design/textEntry'

/** 列表开着时，剪完停一下就留：最上面那行一直是现在这版。 */
const SETTLE_MS = 2000

/** 现在这版是哪一行。手还按着、还没留下来的那一会儿没有。 */
function useCurrentContent(): string | undefined {
  const timeline = useWorkbenchStore((state) => state.timeline)
  const unreadTimelineContent = useWorkbenchStore((state) => state.unreadTimelineContent)
  const dragging = useTimelineGestureActive()
  const [current, setCurrent] = React.useState<{ timeline: typeof timeline; content: string }>()
  const settled = React.useRef(false)
  React.useEffect(() => {
    if (dragging) return undefined
    let live = true
    void contentNow({ timeline, unreadTimelineContent }).then((content) => { if (live) setCurrent({ timeline, content }) })
    const settle = setTimeout(() => { settled.current = true; void settleTimelineVersions() }, settled.current ? SETTLE_MS : 0)
    return () => { live = false; clearTimeout(settle) }
  }, [dragging, timeline, unreadTimelineContent])
  return current?.timeline === timeline ? current.content : undefined
}

let asked = 0
/** 先看这一版。连点几行，只认最后点的那一行。 */
async function look(id: string): Promise<void> {
  const mine = ++asked
  const keeper = openVersionKeeper()
  const { timeline } = await readCut(id, keeper)
  const state = useWorkbenchStore.getState()
  if (mine === asked && keeper && openVersionKeeper() === keeper && state.timelineVersionsOpen) state.viewTimelineVersion(id, timeline)
}

const Row = React.memo(function Row({ row, below, current, viewed, onLook, onGoBack, going }: {
  row: KeptCut
  /** 下面那一行（早一版）动了什么。 */
  below: KeptCut['done'] | undefined
  current: boolean
  viewed: boolean
  onLook: (row: KeptCut) => void
  onGoBack: (row: KeptCut) => void
  going: boolean
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const item = React.useRef<HTMLLIElement>(null)
  React.useEffect(() => { if (viewed) item.current?.scrollIntoView({ block: 'nearest' }) }, [viewed])
  return (
    <li ref={item} className={cn('scroll-my-5 rounded-nomi-sm', viewed ? 'bg-nomi-ink-05' : 'hover:bg-nomi-ink-05')} data-version-row={row.id}>
      <WorkbenchButton
        variant="text"
        className="grid w-full grid-cols-[40px_minmax(0,1fr)_auto] items-baseline justify-normal gap-x-2 gap-y-0 whitespace-normal rounded-nomi-sm p-2 text-left font-normal text-nomi-ink enabled:active:scale-100"
        aria-current={viewed || undefined}
        onClick={() => onLook(row)}
      >
        <time dateTime={row.at} className="tabular-nums text-nomi-ink-60">{versionWhen(row, t, i18n.language).time}</time>
        <span data-version-summary="true" title={versionName(row.done, t)}>
          {row.by === 'assistant' ? <span className={cn('mr-1.5 inline-block rounded-nomi-sm px-1.5 text-caption font-medium leading-[18px]', viewed ? 'bg-nomi-paper' : 'bg-nomi-ink-10')}>{t('timelineVersions.assistant')}</span>
            : row.by === 'you' ? <span className="mr-1.5 text-nomi-ink-60">{t('timelineVersions.you')}</span> : null}
          <span className="font-semibold">{versionRowName(row.done, below, t)}</span>
        </span>
        {current ? <span className="text-caption font-semibold" data-version-current="true">{t('timelineVersions.now')}</span>
          : <span className="text-caption tabular-nums text-nomi-ink-60">{timelineTimecodePrecise(row.seconds, 1, true)}</span>}
        {row.said ? <span className="col-span-2 col-start-2 truncate text-caption leading-[18px] text-nomi-ink-60" title={row.said}>{t('timelineVersions.titled', { title: row.said })}</span> : null}
      </WorkbenchButton>
      {viewed ? (
        <WorkbenchButton variant="primary" className="mb-2.5 ml-14 h-[30px] rounded-nomi-sm text-body-sm font-semibold" loading={going} onClick={() => onGoBack(row)} data-version-go-back="true">
          {t('timelineVersions.goBack')}
        </WorkbenchButton>
      ) : null}
    </li>
  )
})

/** 右边那张卡是「历史版本」时的样子：点一行先看，再点「回到这版」才换。 */
export default function TimelineVersionList(): JSX.Element {
  const { t, i18n } = useTranslation()
  const rows = useTimelineVersionStore((state) => state.rows)
  const viewedId = useWorkbenchStore((state) => state.timelineVersionsOpen?.viewed?.id)
  const close = useWorkbenchStore((state) => state.closeTimelineVersions)
  const leave = useWorkbenchStore((state) => state.leaveTimelineVersion)
  const content = useCurrentContent()
  const contentRef = React.useRef(content)
  contentRef.current = content
  const [going, setGoing] = React.useState('')
  const [listed, setListed] = React.useState(false)
  React.useEffect(() => { void timelineVersionsListed().then(() => setListed(true)) }, [])

  const onLook = React.useCallback((row: KeptCut) => {
    // 现在这版就在眼前，点它等于「不看了」。
    if (row.content === contentRef.current) { asked += 1; leave(); return }
    const keeper = openVersionKeeper()
    look(row.id).catch(() => { if (keeper && openVersionKeeper() === keeper) toast(t('timelineVersions.cannotOpen'), 'error') })
  }, [leave, t])
  const onGoBack = React.useCallback((row: KeptCut) => {
    setGoing(row.id)
    goBackToCut(row.id)
      .catch((error: unknown) => toast(t('timelineVersions.notBack', { reason: projectOperationFailureText('save', error, t) }), 'error'))
      .finally(() => setGoing(''))
  }, [t])

  // Esc 先放下正在看的那一版，再按一次关掉列表；经 modalInputLayer 栈顶派发，弹层和输入框先接。
  useModalEscapeHandler(true, {
    canHandle: (event) => !event || !isShortcutTextTarget(event.target),
    onEscape: () => {
      asked += 1
      if (viewedId) leave()
      else close()
    },
  })

  const below = new Map(rows?.map((row, index) => [row.id, rows[index + 1]?.done]))
  const days: { day: string; rows: KeptCut[] }[] = []
  for (const row of rows ?? []) {
    const { day } = versionWhen(row, t, i18n.language)
    const last = days.at(-1)
    if (last?.day === day) last.rows.push(row)
    else days.push({ day, rows: [row] })
  }
  const retry = () => {
    const keeper = openVersionKeeper()
    if (keeper) void listOpenVersions(keeper.projectId, () => openVersionKeeper() === keeper).catch(() => toast(t('timelineVersions.unread'), 'error'))
  }
  return (
    <>
      <header className="flex h-12 flex-none items-center gap-2 pl-4 pr-2.5">
        <h3 className="m-0 min-w-0 flex-1 truncate text-body font-semibold text-nomi-ink">{t('timelineVersions.title')}</h3>
        <WorkbenchIconButton size="sm" className="text-nomi-ink-80" icon={<IconX />} label={t('timelineVersions.close')} onClick={close} />
      </header>
      {days.length ? (
        // 点中了一行，下面那一问一答先让：那一行连同「回到这版」总放得下。
        <div className={cn('min-h-0 flex-1 overflow-y-auto px-2 pb-6 [mask-image:linear-gradient(#000_calc(100%-18px),transparent)]', viewedId && 'basis-40')} data-version-list="true">
          {days.map(({ day, rows: kept }) => (
            <section key={day}>
              <h4 className="m-0 px-2 pb-1 pt-2 text-caption font-medium leading-[18px] text-nomi-ink-60">{day}</h4>
              <ol className="m-0 list-none p-0">
                {kept.map((row) => <Row key={row.id} row={row} below={below.get(row.id)} current={row.content === content} viewed={row.id === viewedId} onLook={onLook} onGoBack={onGoBack} going={going === row.id} />)}
              </ol>
            </section>
          ))}
        </div>
      ) : rows ? <DesignEmptyState density="inline" title={t('timelineVersions.empty')} description={t('timelineVersions.emptyHint')} />
        : listed ? <DesignEmptyState density="inline" title={t('timelineVersions.unread')} action={<WorkbenchButton size="sm" onClick={retry}>{t('timelineVersions.retry')}</WorkbenchButton>} /> : null}
    </>
  )
}
