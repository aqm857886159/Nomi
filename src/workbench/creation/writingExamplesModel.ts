import type { RichTextActionId } from '../common/richTextActions'
import type { SELECTION_ACTIONS } from './selectionActions'
import type { REWRITE_PRESET_INSTRUCTIONS, REWRITE_TONE_INSTRUCTIONS, REWRITE_TRANSLATE_INSTRUCTIONS } from './aiRewrite/rewritePrompt'

type WritingAction = RichTextActionId | typeof SELECTION_ACTIONS[number]['id']
  | keyof typeof REWRITE_PRESET_INSTRUCTIONS
  | `tone:${keyof typeof REWRITE_TONE_INSTRUCTIONS}`
  | `translate:${keyof typeof REWRITE_TRANSLATE_INSTRUCTIONS}`

// 每个可选动作都有归属。增加动作时，明确哪张卡能试到，或为什么留在原处。
const formatting = { omit: '格式直接在正文工具栏选择，无需样稿' }
const history = { omit: '撤销和重做依赖已有的编辑记录' }
const guide = {
  storyboard: 'split', image: 'make', video: 'make',
  rewrite: 'edit', shorter: 'edit', longer: 'edit',
  'tone:formal': 'edit', 'tone:casual': 'edit', 'tone:restrained': 'edit', 'tone:warm': 'edit',
  'translate:en': 'edit', 'translate:zh': 'edit', 'translate:ja': 'edit',
  bold: formatting, italic: formatting, strike: formatting, highlight: formatting, code: formatting,
  h1: formatting, h2: formatting, h3: formatting, blockquote: formatting, 'horizontal-rule': formatting,
  'bullet-list': formatting, 'ordered-list': formatting, 'task-list': formatting, table: formatting, link: formatting,
  undo: history, redo: history,
} as const satisfies Record<WritingAction, 'split' | 'make' | 'edit' | { omit: string }>

export const WRITING_EXAMPLES = [guide.storyboard, guide.image, guide.rewrite] as const
export type WritingExample = typeof WRITING_EXAMPLES[number] | 'sample'
