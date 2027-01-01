import { Decoration, Extension, type Editor } from '@tiptap/core'
import { isHistoryTransaction } from '@tiptap/pm/history'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { ReactWidgetRenderer } from '@tiptap/react'
import { acceptRewrite, getRewriteSession, isContinuation, rewriteSessionKey } from '../creation/aiRewrite/rewriteSession'
import { nameEndingAt } from './promptMentions'
import { commitWithReferences, isWholeReplacement, mentionUrls, type PromptReferenceHost } from './promptReferenceHistory'
import PromptReferenceTag from './PromptReferenceTag'
import { promptReferenceOffer, stillSkipped, wordsWithReferences, writtenWordsOffer, type CalledImage, type PromptCallSheet, type PromptOffer, type WordsOffer } from './promptReferenceOffer'
import { findPromptCommand } from './promptCommand'
import { isAnySuggestionOpen } from './promptSuggestionMenu'
import { replacePromptRange } from './promptTranslateDoc'
import { isImeComposing } from '../../design/textEntry'

// 写到名字，字后面出一颗标签；写到一半，灰着接出这一镜写好的字。按 Tab 收下；不理它，接着打字它就没了。
// 他停手了才问宿主一次「现在叫得到谁」（PromptReferenceHost.sheet），放着不动、每敲一下都不算。

declare module '@tiptap/core' {
  interface Storage { promptReferenceTag: { host: () => PromptReferenceHost | undefined } }
}

/** 停手多久才出（毫秒）。空着的框没有正在打的字，立刻出。 */
export const TAG_WAIT = 200
const isBlank = (state: EditorState) => !state.doc.textBetween(0, state.doc.content.size, '\n', '\uFFFC').trim()

type TagState = Readonly<{
  offer: PromptOffer | null
  /** 组字时标签的节点还在，只是藏起来：拆掉它会打断输入法。 */
  hidden: boolean
  /** 这段字不是他刚一个个打出来的：早写好的、刚贴进来的。 */
  whole: boolean
  skipped: ReadonlySet<string>
  /** 刚连上的几个名字，读屏念一次。 */
  linked: readonly string[]
  /** 字里这几张头像还有同名的别的图，可以换。 */
  choices: ReadonlySet<string>
  /** 变一次，停手的钟就从头数。 */
  beat: number
}>

const key = new PluginKey<TagState>('promptReferenceTag')
const NONE: ReadonlySet<string> = new Set()
const START: TagState = { offer: null, hidden: false, whole: true, skipped: NONE, linked: [], choices: NONE, beat: 0 }

/** 读屏念的、头像能不能换，都读这一份。 */
export const referenceTagState = (state: EditorState): TagState => key.getState(state) ?? START

/** 宿主那边变了（别处删了一张、开始生成了）：停手以后重看一眼。 */
export const refreshReferenceTag = (transaction: Transaction) => transaction.setMeta(key, {})

/** 收下会落什么：哪些字、哪几张图、在哪儿。小头像拿哪个文件画不算，图存一次盘它就可能换。 */
const whatLands = (offer: PromptOffer | null) => JSON.stringify(offer, (field, value) => (field === 'thumbnailUrl' ? undefined : value))

/** 他写的字变了没有；只重编了头像的号不算。 */
const edited = (transaction: Transaction) => transaction.docChanged && transaction.getMeta('addToHistory') !== false

function advance(previous: TagState, transaction: Transaction, composing: boolean): TagState {
  const own = transaction.getMeta(key) as Partial<TagState> | undefined
  const moved = transaction.docChanged && previous.offer ? { ...previous.offer, at: transaction.mapping.map(previous.offer.at) } : previous.offer
  if (edited(transaction)) {
    const text = transaction.doc.textBetween(0, transaction.doc.content.size, '\n', '\uFFFC')
    return {
      ...previous,
      offer: composing ? moved : null,
      hidden: composing,
      // 撤销、重做、收下标签都不改变这段字是怎么来的。
      whole: own || isHistoryTransaction(transaction) ? previous.whole : isWholeReplacement(transaction) || Boolean(transaction.getMeta('paste')),
      skipped: previous.skipped.size ? stillSkipped(text, previous.skipped) : previous.skipped,
      linked: [],
      beat: previous.beat + 1,
      ...own,
    }
  }
  if (transaction.getMeta(rewriteSessionKey)) return { ...previous, offer: null, hidden: false, beat: previous.beat + 1 }
  if (own) return { ...previous, beat: previous.beat + (Object.keys(own).length ? 0 : 1), ...own }
  const left = Boolean(transaction.getMeta('blur'))
  if (!left && !transaction.selectionSet && !transaction.getMeta('focus') && !transaction.getMeta('promptCompositionEnd')) return moved === previous.offer ? previous : { ...previous, offer: moved }
  // 整段给的跟光标在哪无关，挪光标、点进点出都不闪。
  const stays = !previous.hidden && (previous.offer?.kind === 'text' || (previous.offer?.kind === 'words' && previous.offer.whole))
  return { ...previous, offer: stays ? previous.offer : null, hidden: false, whole: left || previous.whole, beat: previous.beat + 1 }
}

function choicesIn(sheet: PromptCallSheet, called: PromptReferenceHost['called'], url: string): readonly CalledImage[] {
  const images = sheet.images(called[url] ?? '')
  return images.some((image) => image.url === url) ? images : []
}

/** 收下灰字：字落进去，写到的图一起连上。哪张没真连上，就只落它的名字。 */
function takeWords(editor: Editor, host: PromptReferenceHost | undefined, offer: WordsOffer): void {
  const images = offer.picks.map((pick) => pick.image)
  commitWithReferences(editor, () => images.length && host ? host.connect(images) : [], (placed) => {
    const landed = new Set(placed.map((item) => item.url))
    const transaction = replacePromptRange(editor.state, { from: offer.at, to: offer.at }, wordsWithReferences(offer, landed), placed.map((item) => ({ ...item, kind: 'image' })))
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(transaction.mapping.map(offer.at)), -1))
    editor.view.dispatch(transaction.setMeta(key, { offer: null, linked: images.filter((image) => landed.has(image.url)).map((image) => image.name) }).scrollIntoView())
  })
}

/** 收下这几枚：字、头像、参考一笔做完；有一张没真连上就整笔不算。 */
function take(editor: Editor, host: PromptReferenceHost | undefined, offer: PromptOffer, all: boolean): void {
  if (offer.kind === 'words') return takeWords(editor, host, offer)
  if (offer.kind === 'full' || !host) return
  const [first] = offer.picks
  // 参考那一排的先后跟着字里的先后，不管标签停在哪个名字后面。
  const picks = all || offer.kind === 'text' ? [...offer.picks].sort((a, b) => a.at - b.at) : [first]
  commitWithReferences(editor, () => host.connect(picks.map((pick) => pick.image)), (placed) => {
    if (placed.length !== picks.length) return
    const { schema, tr: transaction } = editor.state
    // 从后往前插，前面的位置不动。
    for (const { image, at } of [...picks].reverse()) {
      const chip = schema.nodes.assetMention!.create({ url: image.url, index: placed.find((item) => item.url === image.url)?.index ?? null, kind: 'image' })
      const written = image === first.image && offer.kind === 'name' ? offer.replace ? image.name : offer.complete : undefined
      const [from, to] = image === first.image && offer.kind === 'name' && offer.replace ? offer.replace : [at, at]
      transaction.replaceWith(from, to, written ? [schema.text(written), chip] : chip)
    }
    editor.view.dispatch(transaction.setMeta(key, { offer: null, linked: picks.map((pick) => pick.image.name) }).scrollIntoView())
  })
}

export const createPromptReferenceTag = (host: () => PromptReferenceHost | undefined) => Extension.create({
  name: 'promptReferenceTag',
  // 在 @、/ 列表（1100）之后、别的键之前。
  priority: 1050,
  addStorage: () => ({ host }),
  addDecorations() {
    const { editor } = this
    return {
      shouldUpdate: ({ tr, oldState, newState }) => tr.docChanged || Boolean(tr.getMeta(key)) || key.getState(oldState)?.offer !== key.getState(newState)?.offer,
      create: ({ state }) => {
        const { offer, hidden } = referenceTagState(state)
        const called = host()?.called ?? {}
        const faces: Decoration[] = []
        // 前面的字就是它的名字：头像不再把名字写一遍（样子在 AssetInlineReference）。
        state.doc.descendants((node, at, parent, index) => {
          const name = node.type.name === 'assetMention' ? called[String(node.attrs.url)] : undefined
          const before = name && index ? parent!.child(index - 1).text : undefined
          if (name && before && nameEndingAt(before, before.length, [name])) faces.push(Decoration.Node(at, at + node.nodeSize, { 'data-called': '', 'data-board': 'tab.face' }))
        })
        if (!offer) return faces
        return [...faces, ReactWidgetRenderer(PromptReferenceTag, {
          editor, pos: offer.at, key: 'prompt-reference-tag', side: 1, ignoreSelection: true, stopEvent: () => true,
          props: { offer, hidden, onFocus: () => { if (!editor.isFocused) editor.commands.focus('end') }, onTake: (all: boolean) => take(editor, host(), offer, all) },
        })]
      },
    }
  },
  addProseMirrorPlugins() {
    const { editor } = this
    let timer: number | undefined
    /** 上一下 Tab 归不归标签管：按住不放的那些跟着它走，免得刚连上焦点就跳了。 */
    let held = false

    const look = (): Pick<TagState, 'offer' | 'choices'> => {
      const { state } = editor
      const view = editor.view
      const none = { offer: null, choices: NONE }
      if (!editor.isEditable || isAnySuggestionOpen(state) || findPromptCommand(state.doc)) return none
      const session = getRewriteSession(state)
      const sheet = host()?.sheet()
      // 正在帮他写、写好了还没收：只有写出来接在后面的字，别的都让开。没写成的那句提示不碍着他接着写。
      if (session?.status === 'result' && session.result && isContinuation(session)) return { ...none, offer: writtenWordsOffer(state.doc, session.result, sheet ?? null) }
      if (session && session.status !== 'failed' && session.status !== 'stale') return none
      if (!sheet) return none
      const { whole, skipped } = referenceTagState(state)
      const choices = new Set([...mentionUrls(state.doc)].filter((url) => choicesIn(sheet, host()!.called, url).length > 1))
      const picking = view.hasFocus() && !state.selection.empty
      return { choices, offer: picking ? null : promptReferenceOffer({ doc: state.doc, caret: view.hasFocus() ? state.selection.from : null, whole, skipped }, sheet) }
    }
    const show = (): PromptOffer | null => {
      window.clearTimeout(timer)
      timer = undefined
      // 组字时一下都不动，字上屏了再看（promptCompositionEnd 会重新开始数）。
      if (editor.isDestroyed || editor.view.composing) return null
      const seen = look()
      const now = referenceTagState(editor.state)
      if (now.hidden || JSON.stringify([seen.offer, ...seen.choices]) !== JSON.stringify([now.offer, ...now.choices])) {
        editor.view.dispatch(editor.state.tr.setMeta(key, { ...seen, hidden: false }))
        // 灰字撑开了几行，框就留几行：打下第一个字、按了 Tab，外框都不跳。
        if (seen.offer?.kind === 'words' && seen.offer.whole) window.requestAnimationFrame(() => { if (!editor.isDestroyed) editor.view.dom.style.minHeight = `${editor.view.dom.offsetHeight}px` })
      }
      return seen.offer
    }
    const press = (all: boolean): boolean => {
      const session = getRewriteSession(editor.state)
      // 还在写，Tab 不跳走；改写的那一版（红删绿增），Tab 收下。
      if (session?.promptIntent && (session.status === 'running' || (session.status === 'result' && !isContinuation(session)))) return session.status === 'running' || acceptRewrite(editor.view)
      const shown = referenceTagState(editor.state).offer
      // 手比标签快：这一下只把它叫出来，不连也不跳走。没有可给的，Tab 照旧去下一个控件。
      if (!shown) return timer !== undefined && show() !== null
      // 说的和落的是同一颗：他看着的那颗已经不对了，先换成对的。
      if (whatLands(show()) === whatLands(shown)) take(editor, host(), shown, all)
      return true
    }

    return [new Plugin<TagState>({
      key,
      state: { init: () => START, apply: (transaction, previous) => advance(previous, transaction, editor.view.composing) },
      view(mounted) {
        let beat = -1
        const follow = (state: EditorState) => {
          const now = referenceTagState(state).beat
          const session = getRewriteSession(state)
          if (now === beat || !(host() || session)) return
          beat = now
          window.clearTimeout(timer)
          timer = window.setTimeout(show, session?.status === 'result' || isBlank(state) ? 0 : TAG_WAIT)
        }
        follow(mounted.state)
        return { update: (view) => follow(view.state), destroy: () => window.clearTimeout(timer) }
      },
      props: {
        handleKeyDown(view, event) {
          if (isImeComposing(event) || view.composing) return false
          const offer = referenceTagState(view.state).offer
          if (event.key === 'Escape' && offer) {
            view.dispatch(view.state.tr.setMeta(key, { offer: null, skipped: new Set([...referenceTagState(view.state).skipped, ...offer.skip]) }))
          } else {
            if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return false
            if (!event.repeat) held = press(event.shiftKey)
            if (!held) return false
          }
          event.stopPropagation()
          return true
        },
      },
    })]
  },
})

/** 这张头像能换成哪几张：同一个名字的都在，包括它自己。 */
export function referenceChoices(editor: Editor, url: string): readonly CalledImage[] {
  const host = editor.storage.promptReferenceTag.host()
  const sheet = host?.sheet()
  return host && sheet ? choicesIn(sheet, host.called, url) : []
}
