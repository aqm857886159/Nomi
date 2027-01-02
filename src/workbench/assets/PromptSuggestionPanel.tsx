import React from 'react'
import { flip, offset, shift, useFloating } from '@floating-ui/react'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { IconBooks, IconFileText, IconLanguage } from '@tabler/icons-react'
import type { Editor } from '@tiptap/react'
import { useTranslation } from 'react-i18next'
import { trackAnchoredPopover } from '../../design/AnchoredPopover'
import { BodyPortal, WorkbenchButton, ICON_TIERS, useFloatingOutsideDismiss } from '../../design'
import { cn } from '../../utils/cn'
import { useEditorValue } from '../common/useNomiRichTextEditor'
import { SkillMedia } from '../skillLibrary/SkillMedia'
import { CanvasMentionFooter, MentionContent, MentionUpload } from './AssetMentionSuggestionList'
import { mentionLabel, type MentionSuggestionItem } from './mentionSuggestionItem'
import { selectAssetMention } from './AssetMentionSuggestion'
import type { PromptEditorProps } from './PromptEditor'
import { activeSuggestion, AgentSuggestionContext, dismissSuggestion, selectSlashRow, type PromptSlashRow, type SuggestionKeys } from './promptSuggestionMenu'
import { isImeComposing } from '../../design/textEntry'

const GROUP_LABEL_KEY: Record<MentionSuggestionItem['group'], string> = {
  current: 'assetLibrary.mentionGroupCurrent',
  canvas: 'assetLibrary.mentionGroupCanvas',
  library: 'assetLibrary.mentionGroupLibrary',
  upload: 'assetLibrary.mentionGroupUpload',
}

type Row = PromptSlashRow & { mention?: MentionSuggestionItem }
type ListProps = {
  host: 'canvas' | 'agent' | 'mention'
  rows: readonly Row[]
  editor?: Editor
  assistIcon?: React.ReactNode
  loading?: boolean
  onSelect(row: Row): void
  onManage?: () => void
  upload?: PromptEditorProps['mentionUpload']
  search?: { value: string; change(next: string): void; onKeyDown: React.KeyboardEventHandler<HTMLInputElement> }
}

function SlashContent({ row, assistIcon }: { row: Row; assistIcon?: React.ReactNode }) {
  const description = row.disabledReason || row.desc
  // Browsing suggestions must never fetch third-party example media.
  const local = (url?: string) => url && /^(nomi-local|data|blob|file):/i.test(url)
  return <>
    <span aria-hidden className={cn('flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-nomi-sm bg-nomi-ink-05 text-nomi-ink-60', row.disabledReason && 'opacity-40')}>
      {row.id === 'assist' ? assistIcon : row.id === 'translate' ? <IconLanguage size={16} /> :
        <SkillMedia cover={local(row.cover) ? row.cover : undefined} preview={local(row.preview?.url) ? row.preview : undefined} illustration={row.illustration} preferCover thumbnailWidth={56}
          iconSize={16} fallback={row.prompt ? <IconFileText size={16} /> : undefined} className="size-7 object-cover" />}
    </span>
    <span className="min-w-0 flex-1">
      <span className={cn('block truncate text-caption leading-4', row.disabledReason ? 'text-nomi-ink-40' : 'text-nomi-ink-80')}>{row.name}</span>
      <span className={cn('block truncate text-micro leading-[15px]', row.disabledReason ? 'text-nomi-ink-60' : 'text-nomi-ink-40')}>{description}</span>
    </span>
  </>
}

export const PromptSuggestionList = React.forwardRef<SuggestionKeys, ListProps>(function PromptSuggestionList({ rows, host, editor, onSelect, onManage, upload, assistIcon, loading, search }, ref) {
  const { t } = useTranslation()
  const id = React.useId()
  const [highlight, setHighlight] = React.useState<string | null>(null)
  const available = rows.filter(row => !row.disabledReason)
  const selected = available.find(row => row.id === highlight) ?? available[0]
  const selectedIndex = selected ? rows.indexOf(selected) : -1
  const activeId = selected ? id + '-' + selectedIndex : undefined
  const mention = host === 'mention'
  const [pointerLeft, setPointerLeft] = React.useState(false)
  const sourceId = pointerLeft ? undefined : selected?.mention?.sourceNodeId
  React.useLayoutEffect(() => {
    if (!sourceId) return
    const source = document.querySelector<HTMLElement>(`[data-mention-source="${CSS.escape(sourceId)}"]`)
    source?.setAttribute('data-mention-hover-highlight', 'true')
    return () => source?.removeAttribute('data-mention-hover-highlight')
  }, [sourceId])
  const agent = host === 'agent'
  const empty = !rows.length || rows[0]?.noMatchFallback

  const filter = React.useRef<HTMLInputElement>(null)
  const scroll = React.useRef<HTMLDivElement>(null)
  const windowed = rows.length > 24
  const sectionStart = (index: number) => rows[index]?.section !== rows[index - 1]?.section
  const virtualizer = useVirtualizer({
    enabled: windowed,
    count: rows.length,
    getScrollElement: () => scroll.current,
    getItemKey: index => rows[index]!.id,
    estimateSize: index => (mention ? 36 : 39) + (sectionStart(index) ? 22 : 0),
    initialRect: { width: 288, height: 320 },
    overscan: 4,
    // A wrapped keyboard selection must have a mounted aria-activedescendant before scrolling.
    rangeExtractor(range) {
      const visible = defaultRangeExtractor(range)
      if (selectedIndex >= 0 && !visible.includes(selectedIndex)) visible.push(selectedIndex)
      return visible
    },
  })

  React.useLayoutEffect(() => {
    const input = filter.current ?? editor?.view.dom
    if (!input) return
    input.setAttribute('aria-controls', id)
    input.setAttribute('aria-expanded', 'true')
    if (activeId) {
      input.setAttribute('aria-activedescendant', activeId)
      document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
    }
    return () => {
      input.removeAttribute('aria-controls')
      input.removeAttribute('aria-expanded')
      input.removeAttribute('aria-activedescendant')
    }
  }, [activeId, editor, id])

  React.useImperativeHandle(ref, () => ({
    onKeyDown(event) {
      if (!selected) return true
      if (event.key === 'Enter' || event.key === 'Tab') onSelect(selected)
      else {
        setPointerLeft(false)
        const step = event.key === 'ArrowDown' ? 1 : -1
        setHighlight(available[(available.indexOf(selected) + step + available.length) % available.length]!.id)
      }
      return true
    },
  }))

  const renderRow = (index: number, top?: number) => {
    const row = rows[index]!
    return (
      <div key={row.id} data-index={index} ref={top === undefined ? undefined : virtualizer.measureElement}
        className={top === undefined ? undefined : 'absolute left-0 top-0 w-full'}
        style={top === undefined ? undefined : { transform: `translateY(${top}px)` }}>
        {sectionStart(index) && <div className="px-1.5 pb-0.5 pt-1.5 text-micro leading-[14px] text-nomi-ink-40">{row.section}</div>}
        <WorkbenchButton size="sm" role="option" id={id + '-' + index} tabIndex={-1}
          data-board={row.id === 'assist' ? 'slash.canvas.tool-assist' : undefined}
          data-v4-command={agent ? row.id : undefined} data-mention-item={row.mention?.key}
          data-mention-group={row.mention?.group} data-mention-kind={row.mention ? row.mention.kind ?? 'image' : undefined}
          aria-posinset={index + 1} aria-setsize={rows.length} aria-label={row.name} aria-selected={selected === row} aria-disabled={Boolean(row.disabledReason)}
          disabled={Boolean(row.disabledReason)} title={[row.name, row.disabledReason || row.desc].filter(Boolean).join('\n')}
          onMouseEnter={() => { setPointerLeft(false); setHighlight(row.id) }} onMouseLeave={() => setPointerLeft(true)} onClick={() => onSelect(row)}
          className={cn('group flex h-auto w-full justify-start whitespace-normal font-normal disabled:opacity-100 cursor-pointer items-center gap-2 rounded-nomi-sm border-0 px-1.5 py-1 text-left disabled:cursor-default',
            selected === row ? 'bg-nomi-accent-soft hover:bg-nomi-accent-soft' : 'bg-transparent hover:bg-transparent enabled:hover:bg-nomi-ink-05')}>
          {row.mention ? <MentionContent item={row.mention} /> : <SlashContent row={row} assistIcon={assistIcon} />}
        </WorkbenchButton>
      </div>
    )
  }

  return (
    <div data-board="slash.kernel.panel" data-v4-popover={agent ? 'skill' : undefined} data-v4-popover-anchor={agent || undefined} data-mention-list={mention || undefined}
      onMouseDown={event => { if (event.target !== filter.current) event.preventDefault() }}
      className={cn('flex max-h-[min(320px,60vh)] max-w-[calc(100vw-32px)] flex-col gap-px rounded-nomi border border-nomi-line bg-nomi-paper p-[5px] shadow-nomi-md',
        agent ? 'w-72' : 'w-[300px]')}>
      {search && <input ref={filter} autoFocus role="combobox" aria-label={t('assetLibrary.picker.searchAria')}
        aria-controls={id} aria-expanded="true" placeholder={t('assetLibrary.picker.searchPlaceholder')}
        value={search.value} onChange={event => search.change(event.currentTarget.value)} onKeyDown={search.onKeyDown}
        className="min-w-0 rounded-nomi-sm bg-transparent px-1.5 py-1 text-caption text-nomi-ink placeholder:text-nomi-ink-40" />}
      <div ref={scroll} id={id} role="listbox" aria-label={t(agent ? 'agentPanelV4.skillMenuAria' : mention ? 'assetLibrary.mentionGroupCurrent' : 'generationCommon.slash.hint')}
        data-board={agent ? 'slash.agent.groups' : mention ? undefined : 'slash.canvas.groups'}
        className="min-h-0 overflow-y-auto overscroll-contain">
        {windowed ? <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map(item => renderRow(item.index, item.start))}
        </div> : rows.map((_, index) => renderRow(index))}
        {empty && <div role="status" data-board={mention ? undefined : 'slash.empty-match'} className="px-1.5 py-2 text-caption text-nomi-ink-40">
          {t(loading ? 'common.loading' : mention ? 'assetLibrary.mentionEmpty' : agent ? 'agentPanelV4.skillNoMatch' : 'libraries.prompt.noMatch')}
        </div>}
      </div>
      {upload && ('pick' in upload ? <CanvasMentionFooter actions={upload} /> : <MentionUpload upload={upload} />)}
      {agent && <WorkbenchButton size="sm" data-board="slash.agent.footer" data-v4-skill-footer="true" tabIndex={-1}
        className="mt-1 flex h-auto justify-start border-0 bg-transparent font-normal shrink-0 items-center gap-1.5 border-t border-nomi-line px-2 py-1.5 text-caption text-nomi-ink-60 hover:text-nomi-accent"
        onClick={onManage}><IconBooks {...ICON_TIERS.tool} />{t('agentPanelV4.goToSkillLibrary')}</WorkbenchButton>}
    </div>
  )
})

function mentionRows(items: readonly MentionSuggestionItem[], t: (key: string) => string): Row[] {
  return items.map(item => ({
    id: item.key, name: mentionLabel(item), desc: '', section: t(item.groupLabelKey ?? GROUP_LABEL_KEY[item.group]), mention: item,
  }))
}

/** 按钮打开的参考列表，搜索字留在选择器，手打 @ 仍由编辑器管理。 */
export function PromptMentionPicker({ search, upload, onSelect }: {
  search(query: string): MentionSuggestionItem[]
  upload?: PromptEditorProps['mentionUpload']
  onSelect(item: MentionSuggestionItem): void
}) {
  const { t } = useTranslation()
  const [query, change] = React.useState('')
  const list = React.useRef<SuggestionKeys>(null)
  const onKeyDown: React.KeyboardEventHandler<HTMLInputElement> = event => {
    if (isImeComposing(event)) { event.stopPropagation(); return }
    if (!['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.stopPropagation()
    event.preventDefault()
    if (event.key !== 'Enter' || !event.repeat) list.current?.onKeyDown(event.nativeEvent)
  }
  return <PromptSuggestionList ref={list} host="mention" rows={mentionRows(search(query), t)} upload={upload}
    search={{ value: query, change, onKeyDown }} onSelect={row => { if (row.mention) onSelect(row.mention) }} />
}

type PanelProps = Pick<PromptEditorProps, 'mentionSearch' | 'mentionUpload' | 'onMentionSelect' | 'mentionReferences' | 'slashMenu'> & {
  editor: Editor
  listRef: React.RefObject<SuggestionKeys | null>
}

export function PromptSuggestionPanel(props: PanelProps) {
  const match = useEditorValue(props.editor, (editor) => activeSuggestion(editor.state))
  const agent = props.slashMenu?.host === 'agent' ? props.slashMenu : null
  const onOpenChange = React.useRef(agent?.onOpenChange)
  onOpenChange.current = agent?.onOpenChange
  const slashOpen = match?.char === '/'
  React.useLayoutEffect(() => {
    if (!slashOpen) return
    const notify = onOpenChange.current
    notify?.(true)
    return () => notify?.(false)
  }, [slashOpen])
  if (!match || (slashOpen ? !props.slashMenu : !props.mentionSearch)) return null
  return <FloatingList {...props} match={match} />
}

function FloatingList({ editor, listRef, match, mentionSearch, mentionUpload, onMentionSelect, mentionReferences, slashMenu }: PanelProps & {
  match: NonNullable<ReturnType<typeof activeSuggestion>>
}) {
  const { t } = useTranslation()
  const { char, range, query } = match
  const [mentions, setMentions] = React.useState<MentionSuggestionItem[] | null>(null)
  React.useLayoutEffect(() => {
    if (char !== '@' || !mentionSearch) return
    const result = mentionSearch(query)
    // Cached matches must be visible before the first paint. Only a pending search shows loading.
    if (Array.isArray(result)) {
      setMentions(result)
      return
    }
    setMentions(null)
    let live = true
    void result.then(items => {
      if (live) setMentions(items)
    }, () => { if (live) setMentions([]) })
    return () => { live = false }
  }, [char, query, mentionSearch])

  const reference = React.useMemo(() => ({
    contextElement: editor.view.dom,
    getBoundingClientRect() {
      if (editor.isDestroyed) return new DOMRect()
      const { top, bottom, left } = editor.view.coordsAtPos(Math.min(range.to, editor.state.doc.content.size))
      return new DOMRect(left, top, 0, bottom - top)
    },
  }), [editor, range.to])
  const { refs, floatingStyles } = useFloating({
    placement: slashMenu?.host === 'agent' ? 'top-start' : 'bottom-start',
    strategy: 'fixed', whileElementsMounted: trackAnchoredPopover,
    middleware: [offset(4), flip({ padding: 16 }), shift({ padding: 16 })],
  })
  const { setPositionReference } = refs
  React.useLayoutEffect(() => { setPositionReference(reference) }, [reference, setPositionReference])
  const { getFloatingProps } = useFloatingOutsideDismiss({
    open: true, reference: editor.view.dom,
    // 开列表的钮自己管开合：按下它不算「点在外面」，不然先收掉又被点开。
    isInside: target => target instanceof Element && Boolean(target.closest('[data-v4-control="skill"]')), floating: refs.floating, onDismiss: () => dismissSuggestion(editor),
  })
  const canvas = slashMenu?.host === 'canvas' ? slashMenu : null
  const rows = char === '/' ? canvas?.rows(query) ?? [] :
    mentionRows(mentions ?? [], t)
  const select = (row: Row) => {
    if (canvas && !row.mention) return selectSlashRow(editor, match, canvas, row, mentionReferences ?? [])
    if (editor.isDestroyed || !editor.isEditable || editor.view.composing) return
    const live = activeSuggestion(editor.state)
    if (live?.char !== char || live.range.from !== range.from || live.text !== match.text) return
    const { mention } = row
    if (mention) selectAssetMention(editor, range, mention, () => onMentionSelect?.(mention) ?? null)
  }
  return <BodyPortal>
    <div {...getFloatingProps()} ref={refs.setFloating} style={floatingStyles} className="nodrag nopan nowheel z-popover"
      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
      {char === '/' && slashMenu?.host === 'agent'
        ? <AgentSuggestionContext value={{ editor, match }}>{slashMenu.content}</AgentSuggestionContext>
        : <PromptSuggestionList key={char + query} ref={listRef} editor={editor} rows={rows} onSelect={select}
            host={char === '@' ? 'mention' : 'canvas'} upload={char === '@' ? mentionUpload : undefined}
            loading={char === '@' && mentions === null} assistIcon={canvas?.assistIcon} />}
    </div>
  </BodyPortal>
}
