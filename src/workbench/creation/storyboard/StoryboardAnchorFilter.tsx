import { IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'

type Props = {
  name?: string
  count: number
  hiddenGenerating: number
  onClear: () => void
}

/** 筛选时仍显示筛选外正在生成的数量，即使当前没有命中的镜头。 */
export default function StoryboardAnchorFilter({ name, count, hiddenGenerating, onClear }: Props) {
  const { t } = useTranslation()
  return (
    <>
      <div className="mb-2 flex items-center gap-2 rounded-nomi-sm border border-nomi-line-soft bg-nomi-ink-05 px-2.5 py-1.5 text-caption text-nomi-ink-60" data-storyboard-filter="true">
        <span className="min-w-0 truncate">{t('storyboardEditor.filter.active', { name: name || t('storyboardEditor.unnamed'), count: count })}</span>
        {hiddenGenerating > 0 ? <span className="shrink-0 text-nomi-warning">{t('storyboardEditor.filter.hiddenGenerating', { count: hiddenGenerating })}</span> : null}
        <button type="button" onClick={onClear} aria-label={t('storyboardEditor.filter.clear')} className="ml-auto shrink-0 size-5 grid place-items-center rounded-full text-nomi-ink-40 hover:bg-nomi-ink-10 hover:text-nomi-ink-80">
          <IconX size={13} stroke={1.8} />
        </button>
      </div>
      {count === 0 ? <div className="mb-2 text-caption text-nomi-ink-40">{t('storyboardEditor.filter.empty')}</div> : null}
    </>
  )
}
