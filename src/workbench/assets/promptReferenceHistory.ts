import { Extension, type Editor } from '@tiptap/core'
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { Step, StepMap, StepResult } from '@tiptap/pm/transform'
import type { CalledImage, PromptCallSheet } from './promptReferenceOffer'
import { rewriteSessionKey } from '../creation/aiRewrite/rewriteSession'

// 字里的头像和它背后的参考是一件事：一起出现，一起没，⌘Z 一次一起退。
// 参考住在宿主那儿（画布的线），撤销归提示词框这份管：参考的变化作为一步记进同一笔事务，编辑器自己的撤销历史带着它走。

/** 宿主那边已经做完的一次参考改动：撤销时放回去，重做时再放过来。 */
export type HostReferenceChange = Readonly<{ replay: (direction: 'undo' | 'redo') => void }>

/** 提示词框的宿主管参考的那一半。没有给的框（助手、分镜表）参考各走各的路，这里什么都不做。 */
export type PromptReferenceHost = Readonly<{
  /** 参考的地址 → 字里叫它什么。前面的字就是这个名字时，头像不再把名字写一遍。 */
  called: Readonly<Record<string, string>>
  /** 字里现在叫得到谁；参考此刻改不了（在排队、在跑）是 null。他停手了才问。 */
  sheet: () => PromptCallSheet | null
  /** 连上这几张，交回真落进参考的那几张排第几；已经连着的原样交回。 */
  connect: (images: readonly CalledImage[]) => { url: string; index: number }[]
  /** 参考和字一起改：整段算宿主那边的一步。 */
  gesture: (run: () => void) => void
  /** 跑一遍，交回这次参考变了什么；没变是 null。 */
  record: (run: () => void) => HostReferenceChange | null
  /** 他在框外拿掉一张参考（删线、叉格子），现在这版字是跟着那一下改的：参考变了什么。不是这么来的是 null。 */
  removedOutside: () => HostReferenceChange | null
  /** 字里最后一枚头像被他删了：这几张不再是参考，名字还在也不再提。 */
  remove: (urls: readonly string[]) => void
  /** 换成同名的另一张：原来那张不再是参考。 */
  swap: (url: string, image: CalledImage) => { url: string; index: number } | null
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

export function mentionUrls(doc: ProseMirrorNode): Set<string> {
  const urls = new Set<string>()
  doc.descendants((node) => { if (node.type.name === 'assetMention') urls.add(String(node.attrs.url ?? '')) })
  return urls
}

/** 整段换掉的都不是他亲手删的：外面写进来的（助手、画布撤销）、采纳改写、翻译、套模板。 */
export const isWholeReplacement = (transaction: Transaction) =>
  transaction.getMeta('preventUpdate') !== undefined || Boolean(transaction.getMeta('promptReplacement') || transaction.getMeta(rewriteSessionKey))

/**
 * 宿主先把参考落好（`place`），再写进字里（`write`），记成一步：⌘Z 一次全退，前后打的字不并进来。
 * 字没写进去，参考也放回去。没有宿主的框照旧各做各的。
 */
export function commitWithReferences<T>(editor: Editor, place: () => T, write: (placed: T) => void): void {
  const host = editor.storage.promptReferenceTag?.host()
  if (!host) return write(place())
  host.gesture(() => {
    let placed!: T
    const step: ReferenceCommit = { done: host.record(() => { placed = place() }) }
    commits.set(editor, step)
    try { write(placed) } finally { commits.delete(editor) }
    step.done?.replay('undo')
  })
  if (!editor.isDestroyed) editor.view.dispatch(closeHistory(editor.state.tr))
}

/** 正在写的那一步：里面第一笔改字的事务把参考带走。 */
type ReferenceCommit = { done: HostReferenceChange | null }
const commits = new WeakMap<Editor, ReferenceCommit>()

/** 字里这张图的头像全换成同名的另一张，线和参考一起换。 */
export function swapReference(editor: Editor, host: PromptReferenceHost, url: string, image: CalledImage): void {
  commitWithReferences(editor, () => host.swap(url, image), (placed) => {
    if (!placed) return
    const transaction = editor.state.tr
    transaction.doc.descendants((node, at) => {
      if (node.type.name === 'assetMention' && node.attrs.url === url) transaction.setNodeMarkup(at, undefined, { ...node.attrs, ...placed })
    })
    editor.view.dispatch(transaction)
  })
}

export const createPromptReferenceHistory = (host: () => PromptReferenceHost | undefined) => Extension.create({
  name: 'promptReferenceHistory',
  /** 他刚剪掉、删掉的那几枚头像，和跟着断掉的参考。同一段贴回来（换个位置），参考也照原样回来。 */
  addStorage: (): { cut: { urls: readonly string[]; change: HostReferenceChange } | null } => ({ cut: null }),
  dispatchTransaction({ transaction, next }) {
    const owner = host()
    if (!owner || !transaction.docChanged) return next(transaction)
    const commit = commits.get(this.editor)
    if (commit) {
      if (commit.done) transaction.step(new ReferenceStep(commit.done, 'redo'))
      commit.done = null
      return next(closeHistory(transaction))
    }
    if (isHistoryTransaction(transaction)) {
      const steps = transaction.steps.filter((step) => step instanceof ReferenceStep)
      if (!steps.length) return next(transaction)
      return owner.gesture(() => {
        for (const step of steps) step.change.replay(step.direction)
        next(transaction)
      })
    }
    const [had, kept] = [mentionUrls(transaction.before), mentionUrls(transaction.doc)]
    const dropped = [...had].filter((url) => !kept.has(url))
    if (isWholeReplacement(transaction)) {
      const removed = dropped.length && transaction.getMeta('preventUpdate') ? owner.removedOutside() : null
      if (removed) transaction.step(new ReferenceStep(removed, 'redo'))
      return next(transaction)
    }
    const { cut } = this.storage
    const back = cut?.urls.every((url) => kept.has(url) && !had.has(url)) ? cut.change : null
    if (!dropped.length && !back) return next(transaction)
    owner.gesture(() => {
      const done = owner.record(() => {
        if (dropped.length) owner.remove(dropped)
        back?.replay('undo')
      })
      this.storage.cut = done && !back ? { urls: dropped, change: done } : null
      if (done) closeHistory(transaction.step(new ReferenceStep(done, 'redo')))
      next(transaction)
    })
  },
})
