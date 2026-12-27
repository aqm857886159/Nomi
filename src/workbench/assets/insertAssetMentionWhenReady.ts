import type { Editor } from '@tiptap/react'
import type { Transaction } from '@tiptap/pm/state'
import { logRendererError } from '../../desktop/rendererLog'
import { commitWithReferences } from './promptReferenceHistory'

/** 到手的那一张。`index` 给函数 = 插的那一刻才把它落进参考，和头像算一步；null = 没落成。 */
export type ReadyMention = { url: string; index: number | (() => number | null); onSettled?: () => void }

/** Track the insertion point through edits while the original asset is imported. */
export function insertAssetMentionWhenReady(editor: Editor, selection: Promise<ReadyMention | null>, kind: 'image' | 'video' | 'audio' = 'image'): void {
  let bookmark = editor.state.selection.getBookmark()
  const map = ({ transaction }: { transaction: Transaction }) => { bookmark = bookmark.map(transaction.mapping) }
  editor.on('transaction', map)
  void selection.then(placed => {
    try {
      if (!placed || editor.isDestroyed) return
      const { url, index: place } = placed
      commitWithReferences(editor, () => typeof place === 'function' ? place() : place, (index) => {
        if (index === null) return
        const at = bookmark.resolve(editor.state.doc).from
        editor.commands.insertContentAt(at, { type:'assetMention', attrs:{ url, index, kind } }, { updateSelection:editor.state.selection.from === at })
      })
    } finally { placed?.onSettled?.() }
  }).catch(error => { logRendererError('media-reference-insertion-failed', error) }).finally(() => { editor.off('transaction', map) })
}
