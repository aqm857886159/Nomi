import React from 'react'
import type { Editor } from '@tiptap/react'
import type { LibraryPrompt } from '../../api/promptLibraryApi'
import { insertPromptCommand } from '../../assets/promptCommandExtension'
import { preparePromptRewrite, type PromptIntent } from '../../assets/promptRewrite'
import { canvasSlashRows } from '../../assets/promptSlashRows'
import type { PromptSlashSource } from '../../assets/promptSuggestionMenu'
import { useAiRewrite, type AiRewrite } from '../../creation/aiRewrite/aiRewriteBinding'
import { PromptAssistIcon } from './NodePromptOptimizer'

export type NodePromptAssist = AiRewrite & {
  /** 点 N、或在「/帮写 …」里按回车。没说要求就接着他的字往下写。模型只在这两下才调。 */
  write(requirement?: string): void
  /** 此刻点 N 会发给模型的字，给气泡算约多少；点了不会叫模型时是 null。 */
  writePrompt(): string | null
  translate(): void
}

export function canvasSlashMenu({ items, hasTextModel, editor, assist, getDraft, onPrompt }: {
  items: readonly LibraryPrompt[]
  hasTextModel: boolean | null
  editor: Editor | null
  assist: NodePromptAssist
  getDraft(): string
  onPrompt(item: LibraryPrompt): void
}): PromptSlashSource {
  return {
    host: 'canvas',
    assistIcon: <PromptAssistIcon />,
    rows: query => canvasSlashRows(items, query, hasTextModel, getDraft().trim() === ('/' + query).trim()),
    onSelect(row) {
      if (row.prompt) onPrompt(row.prompt)
      else if (row.id === 'translate') assist.translate()
      else if (row.id === 'assist' && editor) insertPromptCommand(editor)
    },
    onCommand: assist.write,
  }
}

/** `shot` 是分镜里这一镜写的字，查不到就是空的。 */
export function useNodePromptAssist({ editor, nodeId, enabled, isVideo, getDraft, shot }: {
  editor: Editor | null
  nodeId: string
  enabled: boolean
  isVideo: boolean
  getDraft(): string
  shot(): string
}): NodePromptAssist {
  const rewrite = useAiRewrite(editor, enabled ? nodeId : null)
  const { controller, session } = rewrite
  const intent = isVideo ? 'video' : 'image'
  // 框空着，也查不到这一镜写了什么：没有可接的，点 N 是请他说一句。
  const hasWords = () => Boolean(getDraft().trim() || shot().trim())
  const start = (promptIntent: PromptIntent, requirement: string, context?: string) => {
    if (!controller?.open(promptIntent)) return
    controller.submit({ text: requirement, instruction: requirement, skill: null, shot: context })
    // 没什么可写、可翻的，这一次就没开始。
    if (controller.session()?.status === 'menu') controller.discard()
  }
  return {
    ...rewrite,
    write(requirement = '') {
      if (!editor || editor.isDestroyed) return
      editor.commands.focus('end')
      if (!requirement && !hasWords()) insertPromptCommand(editor)
      else start(intent, requirement, shot())
    },
    writePrompt: () => controller && session?.status !== 'running' && hasWords()
      ? preparePromptRewrite(getDraft(), '', intent, shot())?.prompt ?? null
      : null,
    translate: () => start('translate', ''),
  }
}
