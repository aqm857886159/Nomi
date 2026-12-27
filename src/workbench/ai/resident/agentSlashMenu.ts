import React from 'react'
import type { ComposerPopover } from '../v4/agentPanelV4Types'
import { useTranslation } from 'react-i18next'
import type { SkillListItemDto } from '../../api/skillApi'
import type { LibraryPrompt } from '../../api/promptLibraryApi'
import { promptSlashRows } from '../../assets/promptSlashRows'
import type { PromptSlashRow, SuggestionKeys } from '../../assets/promptSuggestionMenu'
import { matchesLibraryQuery } from '../../library/libraryDiscovery'
import { skillDisplayTitle } from '../../skillLibrary/skillDisplay'

type AgentSlashItems = {
  skills: readonly SkillListItemDto[]
  promptItems: readonly LibraryPrompt[]
  userPromptItems: readonly LibraryPrompt[]
  activeSkillKey: string | null
  selectedPromptId: string | null
}

export function buildAgentSlashRows(input: AgentSlashItems & { query: string; language: string; sectionSkills: string }): PromptSlashRow[] {
  const locale = input.language.startsWith('zh') ? 'zh-CN' : 'en'
  const skills = input.skills
    .filter(skill => skill.curation?.kind !== 'effect')
    .sort((a, b) => a.origin === b.origin ? 0 : a.origin === 'user' ? -1 : 1)
    .map(skill => ({
      id: 'skill:' + skill.name, skillKey: skill.name,
      name: skillDisplayTitle(skill, input.language),
      desc: skill.curation?.summary[locale] ?? skill.description ?? skill.stageLabels.join(' · '),
      cover: skill.cover,
      preview: skill.preview,
      illustration: skill.curation?.preview?.provenance === 'illustration',
      section: input.sectionSkills,
      selected: input.activeSkillKey === skill.name,
    }))
    .filter(row => matchesLibraryQuery({ title: row.name, description: row.desc, keywords: [row.id] }, input.query))
  return [...skills, ...promptSlashRows([...input.userPromptItems, ...input.promptItems], input.query, input.selectedPromptId)]
}

export function useAgentSlashMenu(input: AgentSlashItems & {
  popover: ComposerPopover | null
  setPopover: React.Dispatch<React.SetStateAction<ComposerPopover | null>>
  onSelectSkill(key: string): void
  onSelectPrompt(prompt: LibraryPrompt | null): void
  getDraft(): string
  clearSlashDraft(): void
  focusComposer(): void
}) {
  const { t, i18n } = useTranslation()
  const pickerRef = React.useRef<SuggestionKeys | null>(null)
  const { setPopover } = input
  const closeSkill = React.useCallback(() => setPopover(current => current === 'skill' ? null : current), [setPopover])
  const togglePopover = React.useCallback((next: ComposerPopover, open?: boolean) => {
    // 说了开还是关就照做；关一个已经关着的不动：Esc 会从面板和弹窗两处各说一次「关」。
    setPopover(current => (open ?? current !== next) ? next : current === next ? null : current)
  }, [setPopover])
  const handleDraftWrite = React.useCallback((text: string) => {
    if (text === '') closeSkill()
  }, [closeSkill])
  return {
    togglePopover, handleDraftWrite, pickerRef,
    openedBySlash: input.popover === 'skill',
    dismissPopover: () => setPopover(null),
    handleComposerKeyDown: (event: KeyboardEvent) => pickerRef.current?.onKeyDown(event) ?? false,
    commandRows: (query: string) => buildAgentSlashRows({ ...input, query, language: i18n.language, sectionSkills: t('agentPanelV4.sectionSkills') }),
    selectRow(row: PromptSlashRow) {
      if (row.prompt) input.onSelectPrompt(row.prompt)
      else if (row.skillKey) input.onSelectSkill(row.skillKey)
    },
    // The resident shell also hosts model and permission pickers. Only the editor owns slash search.
    categories: undefined, commandQuery: undefined, setCommandQuery: undefined,
  }
}
