import React, { type JSX } from 'react'
import type { Editor } from '@tiptap/react'
import { IconLayoutRows, IconListTree, IconTypography } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { NomiOverflowRow, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, WORKBENCH_MENU_TRIGGER_OPEN_CLASS, WorkbenchButton, WorkbenchMenu } from '../../design'
import { cn } from '../../utils/cn'
import { useRichTextActions, type RichTextAction } from '../common/richTextActions'
import { RichTextActionButton } from '../common/RichTextActionButton'
import { toMenuItem } from './editorToolbarMenuItem'
import type { WritingOutline } from './useWritingOutline'

const headingIds = ['h1', 'h2', 'h3']
const historyIds = ['undo', 'redo']
const inlineIds = ['bold', 'italic', 'strike', 'highlight', ...headingIds, 'link']
const triggerClass = cn(
  'h-[30px] justify-start [&>svg]:shrink-0 gap-1 rounded-nomi-sm px-1.5 font-normal text-workbench-muted hover:bg-workbench-hover hover:text-workbench-ink',
  WORKBENCH_MENU_TRIGGER_OPEN_CLASS,
)
// 两种触发按钮收起文字后，正文样式还要容下箭头，大纲只留图标。菜单本身由内容定宽。
const styleTriggerClass = cn(triggerClass, 'min-w-[45px]')
const outlineTriggerClass = cn(triggerClass, 'min-w-8')
const iconClass = 'workbench-editor-toolbar__button size-[30px] text-workbench-muted hover:bg-workbench-hover hover:text-workbench-ink [&>svg]:size-4 [&>svg]:stroke-2'

// 保留文字的自然宽度，按按钮实际分到的空间决定是否只露图标。隐藏不改槽宽，避免反复收放。
function useWritingLabel(text: string | undefined) {
  const ref = React.useRef<HTMLSpanElement>(null)
  const [clipped, setClipped] = React.useState(false)
  React.useLayoutEffect(() => {
    const slot = ref.current
    if (!slot) return
    const measure = () => setClipped(slot.scrollWidth > slot.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(slot)
    return () => observer.disconnect()
  }, [text])
  return {
    clipped,
    label: text && <span ref={ref} className={cn('min-w-0 overflow-hidden', clipped && 'invisible')}>{text}</span>,
  }
}

export function DocumentSplitLabel(): JSX.Element {
  const { t } = useTranslation()
  const split = useWritingLabel(t('creationAi.editor.splitDocument'))
  return (
    <>
      <IconLayoutRows aria-hidden="true" className={split.clipped ? 'relative left-1/2 -translate-x-1/2' : undefined} />
      {split.label}
    </>
  )
}

function WritingStyleMenu({ editor, actions, compact = false }: {
  editor: Editor
  actions: RichTextAction[]
  compact?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const headings = actions.filter(action => headingIds.includes(action.id))
  const options = [{ id: 'paragraph', label: t('creationAi.editor.paragraph') }, ...headings]
  const active = headings.find(action => action.active) ?? options[0]
  const style = useWritingLabel(compact ? undefined : active.label)
  return (
    <Tooltip>
      <WorkbenchMenu
        trigger={(
          <TooltipTrigger asChild>
            <WorkbenchButton variant="text" chevron data-writing-style aria-label={active.label}
              className={styleTriggerClass}>
              {compact || style.clipped ? <IconTypography aria-hidden="true" className={compact ? undefined : 'absolute left-1.5'} /> : null}
              {style.label}
            </WorkbenchButton>
          </TooltipTrigger>
        )}
        items={[{
          kind: 'radio', id: 'style', value: active.id,
          options: options.map(({ id, label }) => ({ id, label, value: id })),
          onValueChange(id) {
            if (id === 'paragraph') editor.chain().focus().setParagraph().run()
            else if (id !== active.id) headings.find(action => action.id === id)?.onClick()
          },
        }]}
      />
      <TooltipContent side={compact ? 'top' : 'bottom'}>{active.label}</TooltipContent>
    </Tooltip>
  )
}

export function WritingFormats({ editor, outline }: { editor: Editor; outline: WritingOutline }): JSX.Element {
  const { t } = useTranslation()
  const actions = useRichTextActions(editor)
  const more = actions.filter(action => !headingIds.includes(action.id) && !historyIds.includes(action.id))
  return (
    <>
      <WritingStyleMenu editor={editor} actions={actions} />
      {!outline.expanded && outline.items.length > 0 && <OutlineNavigation outline={outline} />}
      <span className="flex-1" />
      {actions.filter(action => historyIds.includes(action.id)).map(action => (
        <RichTextActionButton key={action.id} action={action} className={iconClass} />
      ))}
      <NomiOverflowRow
        overflowDivider={false}
        groups={[]}
        overflowItems={more.map(toMenuItem)}
        overflowLabel={t('creationAi.editor.moreTools')}
        overflowButtonClassName={iconClass}
        className="flex-none"
      />
    </>
  )
}

export function SelectionFormats({ editor }: { editor: Editor }): JSX.Element {
  const actions = useRichTextActions(editor, inlineIds)
  const render = (action: RichTextAction) => <RichTextActionButton key={action.id} action={action} className={iconClass} side="top" />
  return (
    <TooltipProvider delayDuration={250} disableHoverableContent>
      <div className="inline-flex items-center" data-selection-cluster="format">
        {actions.filter(action => !headingIds.includes(action.id) && action.id !== 'link').map(render)}
        <WritingStyleMenu editor={editor} actions={actions} compact />
        {actions.filter(action => action.id === 'link').map(render)}
      </div>
    </TooltipProvider>
  )
}

export function OutlineNavigation({ outline }: { outline: WritingOutline }): JSX.Element | null {
  const { t } = useTranslation()
  const { items, current, expanded, jump } = outline
  const label = t('creationAi.editor.outline')
  const list = React.useRef<HTMLElement>(null)
  React.useLayoutEffect(() => {
    const rail = list.current
    const item = rail?.querySelector<HTMLElement>('[aria-current]')
    if (!rail || !item) return
    if (item.offsetTop < rail.scrollTop) rail.scrollTop = item.offsetTop
    else if (item.offsetTop + item.offsetHeight > rail.scrollTop + rail.clientHeight) {
      rail.scrollTop = item.offsetTop + item.offsetHeight - rail.clientHeight
    }
  }, [current, items, expanded])
  const outlineLabel = useWritingLabel(!expanded && items.length ? label : undefined)
  if (!items.length) return null
  const title = (index: number) => items[index].text || t('creationAi.editor.untitledHeading', { number: index + 1 })
  if (!expanded) return (
    <Tooltip>
      <WorkbenchMenu
        trigger={(
          <TooltipTrigger asChild>
            <WorkbenchButton variant="text" data-writing-outline aria-label={label} className={outlineTriggerClass}>
              <IconListTree aria-hidden="true" className={outlineLabel.clipped ? 'relative left-1/2 -translate-x-1/2' : undefined} />
              {outlineLabel.label}
            </WorkbenchButton>
          </TooltipTrigger>
        )}
        items={items.map((_, index) => ({
          id: 'heading-' + index, label: title(index), kind: 'checkbox' as const, checked: index === current,
          onCheckedChange: () => jump(index),
        }))}
      />
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
  return (
    <nav ref={list} data-writing-outline aria-label={label}
      className="absolute left-[calc(50%+402px)] right-3 top-[72px] max-h-[calc(100%-96px)] z-10 max-w-[220px] overflow-y-auto text-body-sm text-nomi-ink-60">
      <div className="mb-2 text-caption">{label}</div>
      {items.map(({ depth }, index) => (
        <WorkbenchButton key={index} variant="text" title={title(index)} onClick={() => jump(index)}
          aria-current={index === current ? 'location' : undefined}
          className="block w-full truncate rounded-nomi-sm py-1 text-left font-normal hover:text-nomi-ink aria-[current=location]:font-semibold aria-[current=location]:text-nomi-ink"
          style={{ paddingInlineStart: (depth - 1) * 12 }}>
          {title(index)}
        </WorkbenchButton>
      ))}
    </nav>
  )
}
