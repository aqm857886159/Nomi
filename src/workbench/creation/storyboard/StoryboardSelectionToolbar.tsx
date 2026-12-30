import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPlay, IconRobot, IconTrash, IconX } from '../../../vendor/tablerIcons'
import { WorkbenchButton } from '../../../design'
import { SelectionToolbarFrame } from '../../generationCanvas/components/SelectionToolbarFrame'

export default function StoryboardSelectionToolbar({
  selectedCount,
  onGenerate,
  generateDisabled = false,
  onDelete,
  onClear,
  onAgentHandoff,
}: {
  selectedCount: number
  onGenerate?: (() => void) | undefined
  generateDisabled?: boolean
  onDelete: () => void
  onClear: () => void
  onAgentHandoff?: (() => void) | undefined
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <SelectionToolbarFrame
      className="flex w-fit sticky bottom-2 z-10 mx-auto mt-4 mb-2 max-w-full flex-wrap justify-center gap-1.5 overflow-x-visible rounded-3xl"
      ariaLabel={t('storyboardEditor.selection.aria')}
      dataStoryboardSelectionToolbar
      onPointerDown={(event) => event.stopPropagation()}
    >
      <span className="whitespace-nowrap pl-1.5 pr-1 text-body-sm text-nomi-ink-60">
        {t('storyboardEditor.selection.count', { count: selectedCount })}
      </span>
      <button
        type="button"
        onClick={onClear}
        aria-label={t('storyboardEditor.selection.clear')}
        className="grid size-7 shrink-0 -ml-1 place-items-center rounded-full text-nomi-ink-40 hover:bg-nomi-ink-10 hover:text-nomi-ink-80"
      >
        <IconX size={14} stroke={1.8} />
      </button>
      {onGenerate ? (
        <WorkbenchButton
          variant="primary"
          size="xs"
          iconTier="corner"
          disabled={generateDisabled}
          onClick={onGenerate}
          data-storyboard-selection-generate="true"
          className="h-7 shrink-0 rounded-full px-2.5 text-micro"
        >
          <IconPlayerPlay aria-hidden />
          {t('storyboardEditor.selection.generate')}
        </WorkbenchButton>
      ) : null}
      {onAgentHandoff ? (
        <button
          type="button"
          onClick={onAgentHandoff}
          data-storyboard-agent-handoff="selection"
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-nomi-line px-2 text-micro text-nomi-ink-80 hover:border-nomi-ink-30 hover:text-nomi-ink"
        >
          <IconRobot size={13} stroke={1.8} />
          {t('storyboardEditor.agentHandoff.selection')}
        </button>
      ) : null}
      <button
        type="button"
        onClick={onDelete}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-workbench-danger px-2 text-micro text-workbench-danger hover:bg-workbench-danger-soft"
      >
        <IconTrash size={13} stroke={1.8} />
        {t('storyboardEditor.selection.delete')}
      </button>
    </SelectionToolbarFrame>
  )
}
