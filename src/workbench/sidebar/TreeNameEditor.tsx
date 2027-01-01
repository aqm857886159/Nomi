import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { GROUP_VISUAL_CLASS } from '../generationCanvas/components/groupVisualContract'
import { CUSTOM_CATEGORY_ICON_NAME, type ProjectCategory } from '../project/projectCategories'
import { getCategoryIcon } from './categoryIcons'
import { isImeComposing } from '../../design/textEntry'
import { textEntryKey } from '../../design/textEntry'

type Props = {
  level: 'category' | 'group'
  iconName?: ProjectCategory['iconName']
  expanded?: boolean
  /** 没有旧名就是新建。新建只在 Enter 确认，旧行改名仍可失焦提交。 */
  initialValue?: string
  onCommit?: ((name: string) => void) | undefined
  onCancel?: (() => void) | undefined
}

export default function TreeNameEditor({ level, iconName, expanded, initialValue, onCommit, onCancel }: Props): JSX.Element {
  const { t } = useTranslation()
  const settled = React.useRef(false)
  const category = level === 'category'
  const Icon = getCategoryIcon(iconName ?? CUSTOM_CATEGORY_ICON_NAME)
  const creating = initialValue === undefined
  const settle = (name?: string) => {
    if (settled.current) return
    settled.current = true
    if (name) onCommit?.(name)
    else onCancel?.()
  }
  return (
    <div className={category
      ? 'w-full flex items-center gap-2 px-2 py-1.5 rounded-nomi-sm border border-transparent bg-nomi-accent/10 text-caption'
      : 'w-full flex items-center gap-2 px-2 py-1.5 rounded-nomi-sm text-micro text-nomi-ink-60'}>
      <span className={category ? 'w-3 shrink-0 text-micro text-nomi-ink-40' : 'w-3 text-micro text-nomi-ink-40'} aria-hidden>
        {expanded ? '▾' : '▸'}
      </span>
      {category
        ? <Icon size={16} stroke={1.5} className="shrink-0" aria-hidden />
        : <span className={cn('size-2.5 shrink-0 rounded-full border', GROUP_VISUAL_CLASS.marker)} aria-hidden />}
      <input
        autoFocus
        defaultValue={initialValue ?? ''}
        placeholder={creating ? t(category ? 'runtime.project.newGroup' : 'libraries.sidebar.createGroup') : undefined}
        aria-label={t(category ? 'sidebar.categoryName' : 'libraries.sidebar.subgroupName')}
        onFocus={event => event.currentTarget.select()}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          const key = textEntryKey(event)
          if (!key && !isImeComposing(event)) return
          event.stopPropagation()
          if (!key) return
          event.preventDefault()
          const name = event.currentTarget.value.trim()
          if (key === 'cancel') settle()
          else if (!creating || name) settle(name)
        }}
        onBlur={event => settle(creating ? undefined : event.currentTarget.value.trim())}
        className={category
          ? 'min-w-0 flex-1 bg-transparent border-b border-nomi-ink-40 text-caption text-nomi-ink outline-none'
          : 'min-w-0 flex-1 border-b border-nomi-ink-30 bg-transparent text-micro text-nomi-ink outline-none focus:border-nomi-ink-60'}
      />
    </div>
  )
}
