import { InputRule, Mark, type Editor } from '@tiptap/core'
import { Plugin, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import i18n from '../../i18n'
import { findPromptCommand, isPromptCommand, PROMPT_COMMAND } from './promptCommand'
import { isPromptCompositionKey } from './promptSuggestionMenu'

// 想说一句要求，就在同一个框里打「/帮写 换成黄昏」，回车才跑（这段字是什么、怎么不漏出去，见 promptCommand）。

/** 两种语言的叫法都认：换了界面语言，手上的习惯不变。 */
const names = (): string[] => ['zh-CN', 'en'].map((lng) => i18n.t('generationCommon.slash.assistCommand', { lng }))
const head = () => new RegExp(`^/(?:${names().join('|')})(?=\\s|$)`, 'i')

/** 往光标这里填「/帮写 」，等他说一句。 */
export function insertPromptCommand(editor: Editor): void {
  if (editor.isDestroyed || !editor.isEditable) return
  const { schema, tr, selection } = editor.state
  tr.replaceWith(selection.from, selection.to, schema.text(`/${i18n.t('generationCommon.slash.assistCommand')} `, [schema.marks[PROMPT_COMMAND]!.create()]))
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(selection.to))).scrollIntoView())
  editor.view.focus()
}

export const createPromptCommand = (run: () => ((requirement: string) => void) | undefined) => Mark.create({
  name: PROMPT_COMMAND,
  priority: 1060,
  inclusive: true,
  renderHTML: () => ['span', { 'data-prompt-command': '', 'data-board': 'assist.command', class: 'rounded-nomi-sm bg-workbench-accent-soft px-1 text-nomi-ink' }, 0],
  addInputRules() {
    return [new InputRule({
      // 「read/write 」和网址里的不算。
      find: new RegExp(`(?<![\\w:/])/(?:${names().join('|')})\\s$`, 'i'),
      handler: ({ state, range }) => {
        if (!run()) return null
        // 空格是正在打的这一下，还没进文档。
        state.tr.insertText(' ', range.to).addMark(range.from, range.to + 1, this.type.create())
        return undefined
      },
    })]
  },
  addProseMirrorPlugins() {
    const { type } = this
    return [new Plugin({
      // 开头那几个字被删残了，剩下的就是普通的字。
      appendTransaction(transactions, _old, state) {
        if (!transactions.some((transaction) => transaction.docChanged)) return null
        const command = findPromptCommand(state.doc)
        return command && !head().test(command.text) ? state.tr.removeMark(command.from, command.to, type) : null
      },
      props: {
        decorations(state) {
          const command = findPromptCommand(state.doc)
          const $end = command && state.doc.resolve(command.to)
          if (!$end || command.text.replace(head(), '').trim() || $end.pos !== $end.end()) return null
          // 提示画在这一段的末尾，不往光标旁边塞东西：塞了会打断输入法。
          return DecorationSet.create(state.doc, [Decoration.node($end.before(), $end.after(), {
            'data-command-hint': i18n.t('generationCommon.optimizer.commandHint'), class: 'after:text-nomi-ink-40 after:content-[attr(data-command-hint)]',
          })])
        },
        handleKeyDown(view, event) {
          const command = findPromptCommand(view.state.doc)
          const { $from, empty } = view.state.selection
          if (!command || isPromptCompositionKey(event) || view.composing || $from.pos < command.from || $from.pos > command.to) return false
          const requirement = command.text.replace(head(), '').trim()
          const wanted = event.key === 'Enter' && !event.shiftKey ? 'run' : event.key === 'Escape' || (event.key === 'Backspace' && empty && !requirement) ? 'drop' : null
          if (!wanted) return false
          event.stopPropagation()
          if (event.repeat && wanted === 'run') return true
          view.dispatch(view.state.tr.delete(command.from, command.to))
          if (wanted === 'run') run()?.(requirement)
          return true
        },
        /** 贴进这一段的，都是要求的一部分：只要字，不换行。 */
        handlePaste(view, event) {
          const { $from } = view.state.selection
          const text = event.clipboardData?.getData('text/plain').replace(/\s+/g, ' ').trim()
          if (!text || !isPromptCommand($from.marks())) return false
          view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(text, $from.marks()), false).scrollIntoView())
          return true
        },
      },
    })]
  },
})
