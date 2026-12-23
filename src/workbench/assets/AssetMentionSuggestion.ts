import { insertAssetMentionWhenReady } from './insertAssetMentionWhenReady'
import type { Editor, Range } from '@tiptap/core'
import type { MentionSuggestionItem } from './AssetMentionSuggestionList'

/**
 * 选中一条候选的结果：最终该插的 chip 编号（建边 / 落槽后算出来的）；null = 没插成（如能力校验没过）；
 * 或一份还在路上的结果——别的项目的素材要先复制进本项目，复制品的地址和编号到手后再插（地址就是复制品的地址）。
 */
export type MentionSelection = number | null | Promise<{ url: string; index: number; onSettled?: () => void } | null>

export function selectAssetMention(editor: Editor, range: Range, item: MentionSuggestionItem, selection: MentionSelection): void {
  const chain = editor.chain().deleteRange(range)
  if (typeof selection === 'number') {
    chain.insertAssetMention(item.url, selection, item.kind).run()
    return
  }
  // 复制进本项目还在路上：先删触发段，复制品落进槽之后按书签插 chip。
  chain.run()
  if (selection) insertAssetMentionWhenReady(editor, selection, item.kind)
}
