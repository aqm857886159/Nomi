import i18n from '../../i18n'
import { matchesPromptQuery, type LibraryPrompt } from '../api/promptLibraryApi'
import { matchesLibraryQuery } from '../library/libraryDiscovery'
import { promptDisplayTitle } from '../promptLibrary/promptDisplay'
import type { PromptSlashRow } from './promptSuggestionMenu'

export function promptRow(item: LibraryPrompt, section: string) {
  return {
    id: item.id, name: promptDisplayTitle(item), desc: item.prompt, section,
    ...(item.mediaType === 'image' && item.mediaUrl ? { cover: item.mediaUrl } : {}),
    preview: item.mediaUrl ? { url: item.mediaUrl, type: item.mediaType } : undefined,
    illustration: item.curation?.preview?.provenance === 'illustration',
  }
}

export function promptSlashRows(items: readonly LibraryPrompt[], query: string, selectedId?: string | null): PromptSlashRow[] {
  const mine: PromptSlashRow[] = []
  const builtin: PromptSlashRow[] = []
  const mineLabel = i18n.t('generationCommon.slash.mine')
  const builtinLabel = i18n.t('generationCommon.slash.builtin')
  for (const item of items) {
    if (query && !matchesPromptQuery(item, query)) continue
    const user = item.origin === 'user'
    const summary = item.curation?.summary[i18n.language.startsWith('zh') ? 'zh-CN' : 'en']
    const row = promptRow(item, user ? mineLabel : builtinLabel)
    const target = user ? mine : builtin
    target.push({ ...row, id: 'prompt:' + item.id, desc: summary || row.desc, prompt: item, selected: selectedId === item.id })
  }
  return [...mine, ...builtin]
}

export function canvasSlashRows(items: readonly LibraryPrompt[], query: string, hasTextModel: boolean | null, empty: boolean): PromptSlashRow[] {
  const section = i18n.t('generationCommon.slash.tools')
  const unavailable = hasTextModel === false ? i18n.t('generationCommon.slash.connectFirst') : undefined
  const assist = { id: 'assist', section, name: i18n.t('generationCommon.slash.assist'), desc: i18n.t('generationCommon.slash.assistDescription'), disabledReason: unavailable }
  const translate = { id: 'translate', section, name: i18n.t('creationAi.rewrite.preset.translate'), desc: i18n.t('generationCommon.slash.translateDescription'),
    disabledReason: unavailable ?? (empty ? i18n.t('generationCommon.translator.emptyReason') : undefined) }
  const tools = [assist, translate].filter(row => matchesLibraryQuery({
    title: row.name, keywords: row === assist ? [row.id, i18n.t('generationCommon.slash.assist', { lng: 'zh-CN' })] : [row.id],
  }, query))
  const rows = [...tools, ...promptSlashRows(items, query)]
  return rows.length ? rows : [{ ...assist, noMatchFallback: true }]
}
