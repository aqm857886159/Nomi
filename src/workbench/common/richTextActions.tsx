import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconBlockquote,
  IconBold,
  IconCode,
  IconH1,
  IconH2,
  IconH3,
  IconHighlight,
  IconItalic,
  IconLink,
  IconList,
  IconListCheck,
  IconListNumbers,
  IconSeparatorHorizontal,
  IconStrikethrough,
  IconTable,
} from '@tabler/icons-react'
import type { Editor } from '@tiptap/react'
import { getMarkRange, isTextSelection } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { promptDialog } from '../../design/confirmDialogStore'
import i18n from '../../i18n'
import { isEditorReady, useEditorValue } from './useNomiRichTextEditor'

/**
 * Toolbar action definitions for the shared rich-text kernel. 一份定义，三个壳：创作区顶栏、创作区选区浮条、
 * 画布文本节点的格式浮条——都经 useRichTextActions 取，不许再抄一份按钮清单。
 *
 * 按下态 / 可用态必须**订阅编辑器事务**：编辑器为了 React 19 的选区稳定关掉了 shouldRerenderOnTransaction
 * （useNomiRichTextEditor），于是「渲染时读一次 isActive」只在壳碰巧重渲时才刷新——光标挪进粗体、
 * 空选区按一下「代码」（只改存储标记、不改文档），按钮都不动，看起来就是「点了没反应」（2026-10-23 用户实测）。
 */
export type RichTextAction = {
  id: string
  label: string
  icon: JSX.Element
  active?: boolean
  disabled?: boolean
  onClick: () => void
}

type RichTextActionDefinition = {
  id: string
  labelKey: string
  icon: JSX.Element
  isActive?: (editor: Editor) => boolean
  isDisabled?: (editor: Editor) => boolean
  run: (editor: Editor) => void
}

// 普通选区只改标记。链接里的光标或局部选区改整条，跨多条链接时不猜目标。
function linkTarget(editor: Editor) {
  const { doc, selection } = editor.state
  const link = editor.schema.marks.link
  if (!link || !isTextSelection(selection) || !selection.$from.sameParent(selection.$to)) return null
  const { from, to, empty } = selection
  const linked = !empty && doc.rangeHasMark(from, to, link)
  const range = (empty || linked) && getMarkRange(selection.$from, link)
  if (range && range.from <= from && range.to >= to) {
    const href: unknown = doc.nodeAt(range.from)?.marks.find(mark => mark.type === link)?.attrs.href
    return { ...range, existing: true, href: typeof href === 'string' ? href : '' }
  }
  if (linked || !editor.can().setMark(link)) return null
  return { from, to, existing: false, href: '' }
}

function webAddress(value: string): boolean {
  if (!/^https?:\/\/[^/?#]/i.test(value) || /[\s\p{Cc}\\]/u.test(value) || /^https?:\/\/[^/?#]*@/i.test(value)) return false
  try {
    return Boolean(new URL(value).hostname)
  } catch {
    return false
  }
}

async function editLink(editor: Editor) {
  if (!isEditorReady(editor) || !editor.isEditable || editor.view.composing) return
  const target = linkTarget(editor)
  if (!target) return
  const { doc, selection } = editor.state
  const validate = (input: string) => input.trim() ? webAddress(input.trim()) : target.existing
  const answer = await promptDialog({
    title: i18n.t('creationAi.selection.linkAddress'),
    placeholder: i18n.t('creationAi.selection.linkHint'),
    initialValue: target.href,
    ...(target.existing ? {
      message: i18n.t('creationAi.selection.linkEditHint'),
      emptyConfirmLabel: i18n.t('creationAi.selection.linkRemove'),
    } : {}),
    validate,
  })
  if (!isEditorReady(editor) || !editor.isEditable || !editor.view.dom.isConnected
    || doc !== editor.state.doc || !selection.eq(editor.state.selection)) return
  if (answer === null || !validate(answer)) {
    editor.commands.focus()
    return
  }
  const href = answer.trim()
  if (href && !editor.can().setLink({ href })) return
  const chain = editor.chain().focus().command(({ tr }) => { closeHistory(tr); return true })
  const { from, to } = target
  if (from === to) chain.insertContent({ type: 'text', text: href })
  const end = from === to ? from + href.length : to
  chain.setTextSelection({ from, to: end })
  if (href) chain.setLink({ href })
  else chain.unsetLink()
  // 光标留在链接后。只去掉后续输入的标记，不反过来删掉刚加的链接。
  chain.setTextSelection(end).unsetMark('link').run()
  editor.view.dispatch(closeHistory(editor.state.tr))
}

const DEFINITIONS = [
  { id: 'bold', labelKey: 'creationAi.selection.bold', icon: <IconBold size={15} />, isActive: (editor) => editor.isActive('bold'), run: (editor) => editor.chain().focus().toggleBold().run() },
  { id: 'italic', labelKey: 'creationAi.selection.italic', icon: <IconItalic size={15} />, isActive: (editor) => editor.isActive('italic'), run: (editor) => editor.chain().focus().toggleItalic().run() },
  { id: 'strike', labelKey: 'creationAi.selection.strike', icon: <IconStrikethrough size={15} />, isActive: (editor) => editor.isActive('strike'), run: (editor) => editor.chain().focus().toggleStrike().run() },
  { id: 'code', labelKey: 'creationAi.selection.code', icon: <IconCode size={15} />, isActive: (editor) => editor.isActive('code'), run: (editor) => editor.chain().focus().toggleCode().run() },
  { id: 'highlight', labelKey: 'creationAi.selection.highlight', icon: <IconHighlight size={15} />, isActive: (editor) => editor.isActive('highlight'), run: (editor) => editor.chain().focus().toggleHighlight().run() },
  { id: 'h1', labelKey: 'creationAi.selection.heading1', icon: <IconH1 size={16} />, isActive: (editor) => editor.isActive('heading', { level: 1 }), run: (editor) => editor.chain().focus().toggleHeading({ level: 1 }).run() },
  { id: 'h2', labelKey: 'creationAi.selection.heading2', icon: <IconH2 size={16} />, isActive: (editor) => editor.isActive('heading', { level: 2 }), run: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run() },
  { id: 'h3', labelKey: 'creationAi.selection.heading3', icon: <IconH3 size={16} />, isActive: (editor) => editor.isActive('heading', { level: 3 }), run: (editor) => editor.chain().focus().toggleHeading({ level: 3 }).run() },
  { id: 'blockquote', labelKey: 'creationAi.selection.blockquote', icon: <IconBlockquote size={15} />, isActive: (editor) => editor.isActive('blockquote'), run: (editor) => editor.chain().focus().toggleBlockquote().run() },
  { id: 'horizontal-rule', labelKey: 'creationAi.selection.horizontalRule', icon: <IconSeparatorHorizontal size={15} />, run: (editor) => editor.chain().focus().setHorizontalRule().run() },
  { id: 'bullet-list', labelKey: 'creationAi.selection.bulletList', icon: <IconList size={15} />, isActive: (editor) => editor.isActive('bulletList'), run: (editor) => editor.chain().focus().toggleBulletList().run() },
  { id: 'ordered-list', labelKey: 'creationAi.selection.orderedList', icon: <IconListNumbers size={15} />, isActive: (editor) => editor.isActive('orderedList'), run: (editor) => editor.chain().focus().toggleOrderedList().run() },
  { id: 'task-list', labelKey: 'creationAi.selection.taskList', icon: <IconListCheck size={15} />, isActive: (editor) => editor.isActive('taskList'), run: (editor) => editor.chain().focus().toggleTaskList().run() },
  { id: 'table', labelKey: 'creationAi.selection.insertTable', icon: <IconTable size={15} />, run: (editor) => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: 'link', labelKey: 'creationAi.selection.link', icon: <IconLink size={15} />, isActive: (editor) => editor.isActive('link'), isDisabled: editor => !linkTarget(editor), run: editor => { void editLink(editor) } },
  { id: 'undo', labelKey: 'creationAi.selection.undo', icon: <IconArrowBackUp size={15} />, isDisabled: (editor) => !editor.can().undo(), run: (editor) => editor.chain().focus().undo().run() },
  { id: 'redo', labelKey: 'creationAi.selection.redo', icon: <IconArrowForwardUp size={15} />, isDisabled: (editor) => !editor.can().redo(), run: (editor) => editor.chain().focus().redo().run() },
] as const satisfies readonly RichTextActionDefinition[]

export type RichTextActionId = typeof DEFINITIONS[number]['id']

/** 每个可用按钮此刻的按下 / 禁用态。只放布尔，供 useEditorValue 做深比较——没变就不重渲。 */
function readActionStates(editor: Editor | null, ids: readonly string[] | undefined): Array<[string, boolean, boolean]> {
  if (!isEditorReady(editor)) return []
  return DEFINITIONS
    .filter((definition) => !ids || ids.includes(definition.id))
    .map((definition: RichTextActionDefinition) => [definition.id, Boolean(definition.isActive?.(editor)), Boolean(definition.isDisabled?.(editor))])
}

/**
 * 取格式按钮：订阅编辑器事务，按下 / 禁用态一变就重渲，没变不重渲。
 * `ids` 给了就只取这几颗（按定义顺序）；不给取全部。传进来的数组请保持引用稳定（模块常量）。
 */
export function useRichTextActions(editor: Editor | null, ids?: readonly string[]): RichTextAction[] {
  const { t } = useTranslation()
  const states = useEditorValue(editor, (current) => readActionStates(current, ids))
  return React.useMemo(() => {
    if (!isEditorReady(editor)) return []
    const byId = new Map<string, RichTextActionDefinition>(DEFINITIONS.map((definition) => [definition.id, definition]))
    return states.flatMap(([id, active, disabled]) => {
      const definition = byId.get(id)
      if (!definition) return []
      // 只有开关类（加粗 / 列表…）有按下态；撤销、插入表格这类一次性动作不带 active，按钮也就不报 aria-pressed。
      return [{ id, label: t(definition.labelKey), icon: definition.icon, active: definition.isActive ? active : undefined, disabled, onClick: () => definition.run(editor) }]
    })
  }, [editor, states, t])
}
