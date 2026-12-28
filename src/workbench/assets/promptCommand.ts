import type { Mark, Node as ProseMirrorNode } from '@tiptap/pm/model'

// 框里的「/帮写 换成黄昏」带着这个记号。它是对 Nomi 说的话，不是提示词：
// 往外交字的地方（contentToPrompt、promptTextBetween）整段跳过，存盘、报价、发送都看不到它。

export const PROMPT_COMMAND = 'promptCommand'

export const isPromptCommand = (marks: readonly (Mark | { type: string })[] | undefined): boolean =>
  Boolean(marks?.some((mark) => (typeof mark.type === 'string' ? mark.type : mark.type.name) === PROMPT_COMMAND))

export type PromptCommand = Readonly<{ from: number; to: number; text: string }>

/** 现在框里的那一段；只认第一段。 */
export function findPromptCommand(doc: ProseMirrorNode): PromptCommand | null {
  let found: PromptCommand | null = null
  doc.descendants((node, at) => {
    if (!node.isText || !isPromptCommand(node.marks)) return
    if (!found) found = { from: at, to: at + node.nodeSize, text: node.text! }
    else if (found.to === at) found = { from: found.from, to: at + node.nodeSize, text: found.text + node.text! }
  })
  return found
}
