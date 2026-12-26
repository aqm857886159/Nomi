import { insertAssetMentionWhenReady, type ReadyMention } from './insertAssetMentionWhenReady'
import { commitWithReferences } from './promptReferenceHistory'
import { takeTrigger } from './promptSuggestionMenu'
import type { Editor, Range } from '@tiptap/core'
import type { MentionSuggestionItem } from './AssetMentionSuggestionList'

/**
 * 选中一条候选的结果：最终该插的 chip 编号（建边 / 落槽后算出来的）；null = 没插成（如能力校验没过）；
 * 或一份还在路上的结果——别的项目的素材要先复制进本项目，复制品到手后再落槽、再插（地址就是复制品的地址）。
 */
export type MentionSelection = number | null | Promise<ReadyMention | null>

/** `select` 先把参考真的建立好，头像再进字里：有宿主管参考的框里两样算一步，⌘Z 一次全退。 */
export function selectAssetMention(editor: Editor, range: Range, item: MentionSuggestionItem, select: () => MentionSelection): void {
  const at = takeTrigger(editor, range)
  commitWithReferences(editor, select, (selection) => {
    const chain = editor.chain().deleteRange(at)
    if (typeof selection === 'number') {
      chain.insertAssetMention(item.url, selection, item.kind).run()
      return
    }
    // 复制进本项目还在路上：先删触发段，复制品到手之后按书签插 chip。
    chain.run()
    if (selection) insertAssetMentionWhenReady(editor, selection, item.kind)
  })
}
