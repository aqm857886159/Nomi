import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { AssetMention } from './AssetMentionNode'
import { promptToContent } from './promptEditorContent'

const schema = getSchema([StarterKit, AssetMention])

/** 存着的提示词 → 编辑框里的那份文档。 */
export const promptDoc = (prompt: string) => schema.nodeFromJSON(promptToContent(prompt))

/** 光标在第几个字后面；`|` 标在提示词里。 */
export function promptWithCaret(marked: string) {
  const [before = '', after = ''] = marked.split('|')
  return { doc: promptDoc(before + after), caret: promptDoc(before).content.size - 1 }
}
