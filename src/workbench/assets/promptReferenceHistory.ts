import { Extension } from '@tiptap/core'
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { Step, StepMap, StepResult } from '@tiptap/pm/transform'
import type { EditorView } from '@tiptap/pm/view'
import { rewriteSessionKey } from '../creation/aiRewrite/rewriteSession'

// 字里的头像和它背后的参考是一件事：一起出现，一起没，⌘Z 一次一起退。
// 参考住在宿主那儿（画布的线），撤销归提示词框这份管：参考的变化作为一步记进同一笔事务，编辑器自己的撤销历史带着它走。

/** 宿主那边已经做完的一次参考改动：撤销时放回去，重做时再放过来。 */
export type HostReferenceChange = Readonly<{ replay: (direction: 'undo' | 'redo') => void }>

/** 提示词框的宿主管参考的那一半。没有给的框（助手、分镜表）参考各走各的路，这里什么都不做。 */
export type PromptReferenceHost = Readonly<{
  /** 参考和字一起改：整段算宿主那边的一步。 */
  gesture: (run: () => void) => void
  /** 跑一遍，交回这次参考变了什么；没变是 null。 */
  record: (run: () => void) => HostReferenceChange | null
  /** 字里最后一枚头像被他删了：这几张不再是参考。 */
  remove: (urls: readonly string[]) => void
}>

/** 一步不改字的改动：撤销历史照常存它、反过来放它。 */
class ReferenceStep extends Step {
  constructor(readonly change: HostReferenceChange, readonly direction: 'undo' | 'redo') { super() }
  apply(doc: ProseMirrorNode) { return StepResult.ok(doc) }
  getMap() { return StepMap.empty }
  invert() { return new ReferenceStep(this.change, this.direction === 'undo' ? 'redo' : 'undo') }
  map() { return this }
  toJSON() { return { stepType: 'reference' } }
}

function mentionUrls(doc: ProseMirrorNode): Set<string> {
  const urls = new Set<string>()
  doc.descendants((node) => { if (node.type.name === 'assetMention') urls.add(String(node.attrs.url ?? '')) })
  return urls
}

/** 整段换掉的都不是他亲手删的：外面写进来的（助手、画布撤销）、采纳改写、翻译、套模板。 */
const isWholeReplacement = (transaction: Transaction) =>
  Boolean(transaction.getMeta('preventUpdate') || transaction.getMeta('promptReplacement') || transaction.getMeta(rewriteSessionKey))

/** 参考和字一起改，记成一步：⌘Z 一次全退，前后打的字不并进来。 */
export function commitWithReferences(view: EditorView, host: PromptReferenceHost, change: () => void, write: (transaction: Transaction) => void): void {
  host.gesture(() => {
    const done = host.record(change)
    const transaction = view.state.tr
    if (done) transaction.step(new ReferenceStep(done, 'redo'))
    write(transaction)
    if (transaction.docChanged) view.dispatch(closeHistory(transaction))
  })
  view.dispatch(closeHistory(view.state.tr))
}

export const createPromptReferenceHistory = (host: () => PromptReferenceHost | undefined) => Extension.create({
  name: 'promptReferenceHistory',
  dispatchTransaction({ transaction, next }) {
    const owner = host()
    if (!owner || !transaction.docChanged) return next(transaction)
    if (isHistoryTransaction(transaction)) {
      const steps = transaction.steps.filter((step) => step instanceof ReferenceStep)
      if (!steps.length) return next(transaction)
      return owner.gesture(() => {
        for (const step of steps) step.change.replay(step.direction)
        next(transaction)
      })
    }
    if (isWholeReplacement(transaction) || transaction.steps.some((step) => step instanceof ReferenceStep)) return next(transaction)
    const kept = mentionUrls(transaction.doc)
    const dropped = [...mentionUrls(transaction.before)].filter((url) => !kept.has(url))
    if (!dropped.length) return next(transaction)
    owner.gesture(() => {
      const done = owner.record(() => owner.remove(dropped))
      if (done) closeHistory(transaction.step(new ReferenceStep(done, 'redo')))
      next(transaction)
    })
  },
})
