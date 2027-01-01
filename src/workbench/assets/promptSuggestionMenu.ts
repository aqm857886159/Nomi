import { Extension, type Editor, type Range } from '@tiptap/core'
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history'
import type { ResolvedPos } from '@tiptap/pm/model'
import { PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import Suggestion, { exitSuggestion, findSuggestionMatch, type SuggestionMatch } from '@tiptap/suggestion'
import { createContext, type ReactNode } from 'react'
import type { LibraryPickerRow } from '../library/LibraryPicker'
import type { LibraryPrompt } from '../api/promptLibraryApi'
import { isPromptCommand } from './promptCommand'
import type { PromptReference } from './promptMentions'
import { replacePromptRange } from './promptTranslateDoc'

export type PromptSlashRow = LibraryPickerRow & { prompt?: LibraryPrompt; skillKey?: string; disabledReason?: string; noMatchFallback?: true }
export type PromptSlashSource = {
  host: 'canvas'
  assistIcon?: ReactNode
  /** Only already-loaded rows. Filtering a draft cannot await a task. */
  rows(query: string): readonly PromptSlashRow[]
  onSelect(row: PromptSlashRow): void
  /** 「/帮写 …」按了回车：照这句要求写。 */
  onCommand(requirement: string): void
} | {
  host: 'agent'
  content: ReactNode
  onOpenChange(open: boolean): void
  onKeyDown(event: KeyboardEvent): boolean
}

export function isPromptCompositionKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}

export type SuggestionKeys = { onKeyDown(event: KeyboardEvent): boolean }
type Trigger = '@' | '/'
type ActiveMatch = NonNullable<SuggestionMatch> & { char: Trigger }
export const AgentSuggestionContext = createContext<{
  editor: Editor
  match: ActiveMatch
} | null>(null)

const keys = { '@': new PluginKey('promptMention'), '/': new PluginKey('promptSlash') }
const triggers = Object.keys(keys) as Trigger[]

export function activeSuggestion(state: EditorState): ActiveMatch | null {
  for (const char of triggers) {
    const match = keys[char].getState(state)
    if (match?.active) return { char, range: match.range, query: match.query, text: match.text }
  }
  return null
}

export function isAnySuggestionOpen(state: EditorState): boolean {
  return activeSuggestion(state) !== null
}

export function dismissSuggestion(editor: Editor): void {
  if (editor.isDestroyed) return
  const active = activeSuggestion(editor.state)
  if (active) exitSuggestion(editor.view, keys[active.char])
}

/** 点 + 是替他打一个 @，那个 @ 不是他写的字：不进撤销，列表一关就收走。 */
const borrowed = new WeakSet<Editor>()
const quietly = (tr: Transaction) => tr.setMeta('addToHistory', false)

/** 点钮开列表时东西落在哪一格。还没点进过这个框，光标停在最前面：落在他写完的字后面。 */
function focusAtButtonCaret(editor: Editor): number {
  const untouched = !editor.view.hasFocus() && editor.state.selection.to <= 1
  editor.view.focus()
  const end = editor.state.doc.content.size - 1
  return untouched ? end : Math.min(editor.state.selection.to, end)
}

export function insertMentionTrigger(editor: Editor): void {
  if (editor.isDestroyed || !editor.isEditable) return
  if (activeSuggestion(editor.state)?.char === '@') { editor.view.focus(); return }
  const at = focusAtButtonCaret(editor)
  borrowed.add(editor)
  const tr = quietly(editor.state.tr.insertText('@', at, at))
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView())
}

/** 钮开的「/」列表：只记是从哪一格开的，框里一个字也不写；开着时他打的字从这一格起当筛选词。 */
const openedAt = new WeakMap<Editor, number>()
const OPEN_SLASH = 'promptSlashOpen'

export function toggleSlashMenu(editor: Editor): void {
  if (editor.isDestroyed || !editor.isEditable) return
  // 开着的不管是哪张列表都先收掉；本来开的就是这张，第二下点钮到此为止。
  const open = activeSuggestion(editor.state)
  dismissSuggestion(editor)
  if (open?.char === '/') return
  const at = focusAtButtonCaret(editor)
  openedAt.set(editor, at)
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)).setMeta(OPEN_SLASH, true))
}

/** 光标退到开列表那一格之前、换了行、或他打了 / @，就不再是这张列表。 */
function openedMatch(editor: Editor, $position: ResolvedPos): SuggestionMatch {
  const from = openedAt.get(editor)
  if (from === undefined) return null
  const to = $position.pos
  const query = from >= $position.start() && from <= to ? $position.doc.textBetween(from, to, '\n', '\n') : null
  if (query === null || /[\n/@]/.test(query)) { openedAt.delete(editor); return null }
  return { range: { from, to }, text: query, query }
}

/** 触发的那段字用完了，交回东西该放的位置。他自己打的 @ 留给这一步一起换掉，⌘Z 会还给他；+ 打的那个当场收走。 */
export function takeTrigger(editor: Editor, range: Range): Range {
  if (!borrowed.delete(editor)) return range
  editor.view.dispatch(quietly(editor.state.tr.delete(range.from, range.to)))
  return { from: range.from, to: range.from }
}

/** A command consumes precisely its own trigger. Never write the entire draft back to the store. */
export function selectSlashRow(
  editor: Editor,
  match: ActiveMatch,
  source: { host: 'canvas' | 'agent'; onSelect(row: PromptSlashRow): void },
  row: PromptSlashRow,
  references: readonly PromptReference[],
): void {
  if (editor.isDestroyed || !editor.isEditable || editor.view.composing || row.disabledReason) return
  const live = activeSuggestion(editor.state)
  if (live?.char !== '/' || live.range.from !== match.range.from || live.text !== match.text) return
  const { range } = live
  const tr = source.host === 'canvas' && row.prompt
    ? replacePromptRange(editor.state, range, row.prompt.prompt, references)
    : editor.state.tr.deleteRange(range.from, range.to)
  editor.view.dispatch(closeHistory(tr.setMeta(keys['/'], { exit: true })))
  editor.view.dispatch(closeHistory(editor.state.tr))
  editor.view.focus()
  source.onSelect(row)
}

/** Suggestion owns matching, dismissed ranges and Escape. The editor owns the single visible list. */
export function createPromptSuggestionMenu(options: {
  enabled(char: Trigger): boolean
  list(char: Trigger): SuggestionKeys | null
  /** 按 Tab 收下高亮那一项（和回车一样）；不收的框，Tab 关掉列表、去下一个控件。 */
  tabTakes?(): boolean
}): Extension {
  return Extension.create({
    name: 'promptSuggestionMenu',
    priority: 1100,
    onBlur() { dismissSuggestion(this.editor) },
    addProseMirrorPlugins() {
      const editor = this.editor
      return triggers.map(char => Suggestion({
        editor, char, pluginKey: keys[char],
        allowedPrefixes: null, // Chinese sentences don't need a space before a trigger.
        allowSpaces: char === '/',
        findSuggestionMatch(config) {
          if (!options.enabled(char)) return null
          const previous = keys[char].getState(editor.state)
          if (editor.view.composing) return previous?.active ? previous : null
          const opened = char === '/' ? openedMatch(editor, config.$position) : null
          if (opened) return opened
          const typed = config.$position.nodeBefore
          // 「/帮写 」后面打的是要求，不再找东西。
          if (isPromptCommand(typed?.marks)) return null
          const text = typed?.text ?? ''
          const start = Math.max(text.lastIndexOf('/'), text.lastIndexOf('@'))
          if (start < 0 || text[start] !== char) return null
          if (char === '@') return findSuggestionMatch(config)
          if (/:\/\S*$/.test(text)) return null
          const to = config.$position.pos
          return { range: { from: to - text.length + start, to }, text: text.slice(start), query: text.slice(start + 1) }
        },
        shouldShow({ transaction, range }) {
          if (transaction.getMeta('preventUpdate') || transaction.getMeta('paste') ||
              transaction.getMeta('promptReplacement') || isHistoryTransaction(transaction)) return false
          const previous = keys[char].getState(editor.state)
          if (char === '/' && openedAt.get(editor) === range.from) {
            // 只认开着时打进来的字：他把光标挪走，列表就收。
            return Boolean(transaction.getMeta(OPEN_SLASH)) || editor.view.composing || transaction.docChanged || !transaction.selectionSet
          }
          if (previous?.active && previous.range.from === range.from) return true
          // Moving the caret back into a literal slash, or restoring a draft, isn't a new trigger.
          if (transaction.getMeta('promptCompositionEnd')) return true
          const inserted = transaction.mapping.invert()
          return transaction.docChanged && inserted.mapResult(range.from, 1).deleted && !inserted.mapResult(range.from, -1).deleted
        },
        // 按过 Esc 的那一格，再点钮照样开。
        shouldResetDismissed: ({ transaction }) => char === '/' && Boolean(transaction.getMeta(OPEN_SLASH)),
        render: () => ({
          onExit({ range: { from } }) {
            if (char === '/') openedAt.delete(editor)
            if (char !== '@' || !borrowed.has(editor)) return
            // 列表正关到一半，这一下改不得字。
            queueMicrotask(() => {
              if (!borrowed.delete(editor) || editor.isDestroyed || editor.state.doc.textBetween(from, from + 1) !== '@') return
              editor.view.dispatch(quietly(editor.state.tr.delete(from, from + 1)))
            })
          },
          onKeyDown({ event, view }) {
            if (isPromptCompositionKey(event) || view.composing) return false
            const takes = event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey && Boolean(options.tabTakes?.()))
            if (event.key === 'Tab' && !takes) { dismissSuggestion(editor); return false }
            if (event.key === 'Escape') { event.stopPropagation(); return true }
            if (!takes && !['ArrowUp', 'ArrowDown'].includes(event.key)) return false
            event.stopPropagation()
            if (!event.repeat || !takes) options.list(char)?.onKeyDown(event)
            return true // even while an @ source is loading or the filter matched nothing
          },
        }),
      }))
    },
  })
}
