import React from 'react'
import { useEditor, useEditorState, type Editor, type JSONContent, type UseEditorOptions } from '@tiptap/react'
import { createNodeFromContent, Extension, selectionToInsertionEnd, type EditorOptions } from '@tiptap/core'
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history'
import { Fragment, Slice } from '@tiptap/pm/model'
import { EditorState, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import Placeholder from '@tiptap/extension-placeholder'
import { markdownToTiptapContent } from '../../../electron/shared/document/markdownToTiptap'
import { sanitizePastedHtml } from './sanitizePastedHtml'
import { PersistentSelectionExtension } from './persistentSelection'
import { createControlledEditorSync, type ControlledEditorSync } from './controlledEditorSync'
import { AiRewriteExtension } from '../creation/aiRewrite/rewriteSession'
import { RICH_TEXT_CONTENT_EXTENSIONS, editorDocumentContent, parseRichText, replaceChanged, replaceWithBlocks, trimmedRange, type TextSpan } from './richTextContent'

const EMPTY_EDITOR_PROPS: EditorOptions['editorProps'] = {}

/**
 * The React adapter must keep one mounted TipTap instance as the owner of the
 * ProseMirror view. React 19 can render a parent again while a native DOM
 * selection is settling; allowing transaction-driven React renders or an
 * implicit client/server mode to choose the lifecycle makes the DOM and the
 * editor state diverge. Both rich-text surfaces consume this one contract.
 */
const NOMI_TIPTAP_EDITOR_OPTIONS = {
  immediatelyRender: true,
  shouldRerenderOnTransaction: false,
} as const

/**
 * 编辑器的 owner 绑定：值归 owner（项目里存着的那一份：分镜 / 节点的提示词、文稿正文、助手草稿），
 * 形状就是 React `useSyncExternalStore` 那一套（subscribe / getSnapshot），外加一个写口。
 * 入口只从 owner 的 getSnapshot 读真值——不收「初始内容」，也不收渲染那一刻的值，
 * 所以造不出一个拿着旧副本的编辑器：藏起期间 owner 变了，实例出生时读到的也是变了以后的。
 */
export type NomiEditorOwner<V> = {
  /** 这是谁的字（文稿号、节点号、镜头号、项目加对话）。换了就换一个编辑器实例：撤销只退得到这一份自己的字。 */
  id: string
  /** 字还是这一份、只是不许撤销回上一段（助手草稿换对话）：换了就清撤销记录，实例和光标都不动，正打着的字不掉。 */
  history?: string
  /** 框外还有一层撤销（画布卡片的提示词框）。不给 = 框里撤到头就停。 */
  outerHistory?: {
    /** 框里撤 / 重做的那一笔写回 owner 时包在这里面：它退的是框里自己记过的字，外层不能再记一遍。 */
    replay: (run: () => void) => void
    /** 框里没得撤 / 重做了，这一下交给外层。 */
    undo: () => void
    redo: () => void
  }
  /** owner 的值变了就通知（zustand store 的 `subscribe` 直接能用）。 */
  subscribe: (onStoreChange: () => void) => () => void
  /** owner 此刻的值。值没变时必须返回同一个引用（useSyncExternalStore 的要求）。 */
  getSnapshot: () => V
  /** 编辑器里的内容变了（创作者编辑）。`previous` 按需取：这次编辑之前的那一版；`mapping`：之前的位置到了现在的哪里。 */
  write: (next: V, previous: () => V, mapping: Mapping) => void
  /** 外面每写一次都是一整份（节点：一次运行落一次），退一步退一份。不给 = 可能一截一截长出来（Agent 往稿子里接着写），挨着的几截算一份。 */
  wholeWrites?: { followEnd: () => boolean }
  /** 要让撤销记录活过实例的才给（文稿）。按那一版值的对象记：值换过就认不到；没人再用那个对象，记录跟着回收。 */
  leftUndo?: WeakMap<object, EditorState>
  /** 编辑器没开着时，此刻的值整个换掉过原来的：换之前的那一版。实例出生时补成一个撤销步，退一步就是它。 */
  replaced?: () => V | undefined
}

/** owner 的读口（谁的字、subscribe / getSnapshot）：宿主一层层往下交，到编辑器那一层再配上写口。 */
export type NomiEditorSource<V> = Omit<NomiEditorOwner<V>, 'write'>

/** 值与 TipTap 文档的互转。归编辑器种类（提示词框 / 文稿），不归 owner。 */
export type NomiEditorCodec<V> = {
  /** 值 → TipTap 文档。 */
  toDoc: (value: V, schema: Editor['schema']) => JSONContent
  /** TipTap 文档 → 值。 */
  fromDoc: (doc: JSONContent) => V
  /** 值的比较键：同一版值键相同（提示词就是它自己，文档是它的 JSON 串）。 */
  keyOf: (value: V) => string
}

/**
 * 入口只收这几样：owner 绑定 + 编解码 + 扩展与视图选项（白名单）。没有 `content`、没有 `value`、没有 `onUpdate`，
 * 也没有 `onBeforeCreate` / `onCreate` / `onTransaction` 这些能在实例出生时塞进旧值的口。
 */
type NomiTiptapEditorOptions<V> = {
  owner: NomiEditorOwner<V>
  codec: NomiEditorCodec<V>
  extensions: EditorOptions['extensions']
  editorProps?: EditorOptions['editorProps']
  editable?: boolean
  onSelectionUpdate?: EditorOptions['onSelectionUpdate']
  /**
   * 外部写入以后，光标和选区留在原来的字上。不开 = 落到写入内容之后。
   * 文稿编辑器开（Agent / AI 往正在写的文稿里写，光标不跳）；提示词框维持原样不开。
   */
  keepSelectionOnExternalWrite?: boolean
}

/** 这一笔是谁写的。创作者打的字不标；标的是同一个，才算同一份。 */
const WRITER = 'nomiWriter'

/**
 * 表格、待办和代码块后面的空段由 StarterKit 的 TrailingNode 自动补。
 * 同一笔 applyTransaction 中，等它补完再取落点，视图只更新一次，不会先把光标交给最后一个单元格。
 */
const followEnd = new PluginKey('followWriteEnd')
const FollowWriteEnd = Extension.create({
  name: 'followWriteEnd',
  priority: 90, // 在 TrailingNode（默认 100）之后
  addProseMirrorPlugins() {
    return [new Plugin({
      key: followEnd,
      appendTransaction(transactions, _before, state) {
        if (!transactions.some((tr) => tr.getMeta(followEnd))) return null
        // 预览已跟到底，或创作者已上翻。定稿只放光标，保留眼前那一行。
        return state.tr.setSelection(Selection.atEnd(state.doc))
      },
    })]
  },
})

/**
 * 写的人换了，下一笔就另起一个撤销步：外面写进来的和创作者前后打的字，退的时候各退各的。
 * 不靠时间分：撤销历史把相隔半秒以内的并成一步，写完时编辑器自动补的空段（表格、待办后面那行）又把时间记成了现在。
 */
const UndoStepPerWriter = Extension.create<object, { last: unknown }>({
  name: 'undoStepPerWriter',
  addStorage: () => ({ last: undefined }),
  dispatchTransaction({ transaction, next }) {
    if (transaction.docChanged) {
      const writer: unknown = transaction.getMeta(WRITER)
      if (writer !== this.storage.last) closeHistory(transaction)
      this.storage.last = writer
    }
    next(transaction)
  },
})

/** 框里的撤销先走；走到头了交给外层（owner.outerHistory）。排在所有扩展前面，撤字写回的整条链路都在 replay 里。 */
export const outerHistoryBridge = (outer: () => NomiEditorOwner<unknown>['outerHistory']) => Extension.create({
  name: 'outerHistoryBridge',
  priority: 1000,
  dispatchTransaction({ transaction, next }) {
    const host = outer()
    if (host && transaction.docChanged && isHistoryTransaction(transaction)) return host.replay(() => next(transaction))
    next(transaction)
  },
  addKeyboardShortcuts() {
    const beyond = (direction: 'undo' | 'redo') => () => {
      const host = outer()
      if (!host || this.editor.can()[direction]()) return false
      host[direction]()
      return true
    }
    const [undo, redo] = [beyond('undo'), beyond('redo')]
    return { 'Mod-z': undo, 'Mod-я': undo, 'Shift-Mod-z': redo, 'Shift-Mod-я': redo, 'Mod-y': redo }
  },
})

/**
 * 重做到头再按，什么都不变。Windows 开着大写锁定时，Ctrl+Shift+Z 给的键值是小写 z：
 * 重做没有下一步就不接这一下，键位表会接着去找不带 Shift 的那条，变成撤销，退掉最后一个字。
 */
const RedoStopsAtEnd = Extension.create({
  name: 'redoStopsAtEnd',
  priority: 110, // 在 UndoRedo（默认 100）之前
  addKeyboardShortcuts() {
    const redo = () => {
      this.editor.commands.redo()
      return true
    }
    return { 'Shift-Mod-z': redo, 'Shift-Mod-я': redo, 'Mod-y': redo }
  },
})

/** 换掉的那一刻编辑器没开着：从换之前的那一版写到现在这一版，和开着时写进来的一样是一个撤销步。 */
function stateAfterReplacing(editor: Editor, before: JSONContent, truth: JSONContent): EditorState | undefined {
  const [doc, now] = [parseRichText(before, editor.schema), parseRichText(truth, editor.schema)]
  if (!doc || !now) return undefined
  const state = EditorState.create({ doc, plugins: editor.extensionManager.plugins })
  const { tr } = state
  replaceChanged(tr, now)
  const replaced = state.apply(tr.setSelection(Selection.atStart(tr.doc)))
  return replaced.apply(closeHistory(replaced.tr))
}

/**
 * The only door to TipTap's `useEditor` (eslint `no-restricted-imports` bans it
 * elsewhere): every Nomi editor gets the lifecycle policy above, and a caller
 * cannot override it. Callers still own keeping their option collections stable.
 *
 * 编辑器是自己文本的唯一 owner、owner 的值才是真值，两件事都在这里做完，调用方没有地方再写一份：
 *   · 出生即真值：每个实例（首次挂载、deps 变化重建、React `<Activity>` 藏起再放出后重建）在 TipTap 用 content
 *     造文档之前（`beforeCreate`，@tiptap/core Editor 构造顺序）调 owner 的 getSnapshot()，把 content 设成它。
 *     读的是 owner 此刻的值，不是上一次渲染拿到的值（藏起期间 effect 断开、渲染可能被 memo 挡住，渲染值会旧）。
 *     这是初始文档，不是一次编辑：不进撤销历史、不发 update（不回写），也不会空一帧。受控同步账从这一版重开。
 *   · 一个实例只属于一份字：owner 的 id 变了（换篇、换节点）就换一个实例，撤销历史跟着旧的那个走，退不到别人的字里；
 *     旧实例拆掉之前来的字，仍写给它自己那一份。owner 给了 leftUndo，回到同一版内容时撤销接着用。
 *   · 回写：只有改了文档、且值真的变了的编辑才写给 owner（账见 controlledEditorSync.ts）。
 *   · 外部写入：owner 的值真来自外部才写进编辑器（不发 update）；自己发出去的回声、和当前文档等价的写法都不写。
 *   · 认不出就不交出编辑器：owner 的内容里有这一版不认识的格式，返回 null，调用方只能给看。
 *     TipTap 自己的做法是换成空文档接着让人写，一打字原来的内容就没了。
 */
export function useNomiTiptapEditor<V>(options: NomiTiptapEditorOptions<V>, deps?: React.DependencyList): Editor | null {
  const { owner, codec, extensions, editorProps = EMPTY_EDITOR_PROPS, editable, onSelectionUpdate, keepSelectionOnExternalWrite = false } = options
  // 渲染时就更新：TipTap 在渲染里（首次）或 effect 里（重建）造实例，用的必须是最近一次交进来的 owner 与编解码。
  const nextOwnerRef = React.useRef(owner)
  nextOwnerRef.current = owner
  // 现在这个实例的 owner：同一份字才跟着更新；换成别的一份，要等新实例出生才换过去。
  const ownerRef = React.useRef(owner)
  if (ownerRef.current.id === owner.id) ownerRef.current = owner
  const codecRef = React.useRef(codec)
  codecRef.current = codec
  // 跟 owner：值变了就重渲染，下面的外部写入 effect 才会跑。
  // 第三参同样是 owner.getSnapshot：静态渲染（renderToStaticMarkup）也按 owner 此刻的值出字。
  const value = React.useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot)
  const syncRef = React.useRef<ControlledEditorSync | null>(null)
  if (!syncRef.current) syncRef.current = createControlledEditorSync(codec.keyOf(value))
  const sync = syncRef.current
  // owner 的内容认不出的那个实例。
  const unreadRef = React.useRef<Editor | null>(null)
  const [, refresh] = React.useReducer((count: number) => count + 1, 0)

  const editor = useEditor(
    {
      extensions: [...extensions, RedoStopsAtEnd, UndoStepPerWriter, ...(owner.wholeWrites ? [FollowWriteEnd] : []),
        ...(owner.outerHistory ? [outerHistoryBridge(() => ownerRef.current.outerHistory as NomiEditorOwner<unknown>['outerHistory'])] : [])],
      // 出生时认不认得由 TipTap 自己查，发 contentError；之后写进来的由 parseRichText 查。
      enableContentCheck: true,
      onContentError: ({ editor: current }) => { if (!current.isInitialized) unreadRef.current = current },
      editorProps,
      // 显式的 undefined 会盖掉 TipTap 的默认值。
      ...(editable === undefined ? {} : { editable }),
      ...(onSelectionUpdate === undefined ? {} : { onSelectionUpdate }),
      onBeforeCreate: ({ editor: created }) => {
        ownerRef.current = nextOwnerRef.current
        const truth = ownerRef.current.getSnapshot()
        created.setOptions({ content: codecRef.current.toDoc(truth, created.schema) })
        sync.reset(codecRef.current.keyOf(truth))
        const replaced = ownerRef.current.replaced?.()
        const left = ownerRef.current.leftUndo?.get(truth as object)
          ?? (replaced && stateAfterReplacing(created, codecRef.current.toDoc(replaced, created.schema), codecRef.current.toDoc(truth, created.schema)))
        if (!left) return
        // 撤销记录里的字属于留下它的那份 schema，新实例沿用同一份才接得上。
        created.schema = created.extensionManager.schema = left.schema
        created.view.updateState(left)
      },
      onUnmount: ({ editor: gone }) => {
        const { leftUndo, getSnapshot } = ownerRef.current
        const truth = getSnapshot()
        if (!leftUndo || !parseRichText(codecRef.current.toDoc(truth, gone.schema), gone.schema)?.eq(gone.state.doc)) return
        // 只留撤销记录：选区、改写会话这些不跟着回来。
        const plugins = gone.state.plugins.filter((plugin) => (plugin as unknown as { key: string }).key === 'history$')
        const { tr } = gone.state
        leftUndo.set(truth as object, gone.state.apply(tr.setSelection(Selection.atStart(tr.doc))).reconfigure({ plugins }))
      },
      onUpdate: ({ editor: current, transaction, appendedTransactions }) => {
        if (!transaction.docChanged) return
        const { fromDoc, keyOf } = codecRef.current
        const next = fromDoc(current.getJSON())
        if (sync.emit(keyOf(next))) {
          const mapping = new Mapping([transaction, ...appendedTransactions].flatMap((tr) => tr.mapping.maps))
          ownerRef.current.write(next, () => fromDoc(transaction.before.toJSON() as JSONContent), mapping)
        }
      },
      ...NOMI_TIPTAP_EDITOR_OPTIONS,
    } satisfies UseEditorOptions,
    [owner.id, ...(deps ?? [])],
  )

  // 非空 deps 不变时 useEditor 会跳过选项更新。原地同步视图属性，让切换语言保留草稿和选区。
  React.useEffect(() => {
    if (isEditorReady(editor) && editor.options.editorProps !== editorProps) {
      editor.setOptions({ editorProps })
    }
  }, [editor, editorProps])

  const valueKey = codec.keyOf(value)
  const keepSelectionRef = React.useRef(keepSelectionOnExternalWrite)
  keepSelectionRef.current = keepSelectionOnExternalWrite
  React.useLayoutEffect(() => {
    if (!isEditorReady(editor)) return
    const truth = ownerRef.current.getSnapshot()
    if (!sync.receive(codecRef.current.keyOf(truth))) return
    const doc = parseRichText(codecRef.current.toDoc(truth, editor.schema), editor.schema)
    const wasUnread = unreadRef.current === editor
    unreadRef.current = doc ? null : editor
    if (wasUnread === Boolean(doc)) refresh()
    // owner 回流的是「同一篇文档的另一种写法」（键序 / 空段落省不省 content 不同，字符串比不等）时，
    // 这不是外部改写：再写一遍只会往撤销栈里压一条看不见的等价记录。按文档结构比，相等就什么都不做。
    if (!doc || doc.eq(editor.state.doc)) return
    // 外部写入（切节点 / AI / Agent 写入 / 撤销）是 owner 的值，不是用户编辑：不发 update，不回写。
    editor.commands.command(({ tr }) => {
      const picked = tr.selection.content()
      replaceChanged(tr, doc)
      if (ownerRef.current.wholeWrites?.followEnd()) tr.setMeta(followEnd, true)
      else if (!keepSelectionRef.current) tr.setSelection(Selection.atEnd(tr.doc))
      // 选着的那段字换掉了就不再选着，光标落到它后面：接着打字不会把刚写好的抹掉。
      else if (!picked.eq(tr.selection.content())) tr.setSelection(Selection.near(tr.doc.resolve(tr.selection.to), -1))
      tr.setMeta('preventUpdate', true)
      tr.setMeta(WRITER, ownerRef.current.wholeWrites ? Symbol('whole') : '')
      return true
    })
  }, [editor, valueKey, sync])

  // 放在外部写入后面：换过来的那一版先写进去，再从它起记。
  const historyRef = React.useRef(owner.history)
  React.useLayoutEffect(() => {
    if (!isEditorReady(editor) || historyRef.current === owner.history) return
    historyRef.current = owner.history
    const { doc, selection, plugins } = editor.state
    editor.view.updateState(EditorState.create({ doc, selection, plugins }))
  }, [editor, owner.history])

  return unreadRef.current === editor ? null : editor
}

/**
 * Shared Tiptap rich-text kernel — single source of truth for BOTH the creation
 * editor (WorkbenchEditor) and the canvas text node (TextDocumentNode). The
 * extension set, selection reading and markdown-apply commands live here so we
 * never run two Tiptap configs; controlled-content sync lives in the one entry
 * (useNomiTiptapEditor) that every editor goes through.
 *
 * Each surface renders its own shell (full-height toolbar vs floating bar) but
 * shares this kernel + useRichTextActions().
 */
type NomiRichTextTools = {
  readFullText: () => string
  readSelectionText: () => string
  /**
   * Put markdown in place of a ProseMirror range (from === to: at that position). One undo step.
   * 只落字，不碰键盘：键盘在哪是创作者的事，要放回正文由他按下的那个入口放。返回新字的末尾，没写就是 null。
   */
  applyAtRange: (content: string, range: { from: number; to: number }) => number | null
}

/**
 * 跟着编辑器重算的一个值（空不空、按没按下）。读的是交进来的这个实例：TipTap 自己的 `useEditorState` 换了实例以后，
 * 快照里还是旧的那个，要等新实例第一次事务才换（eslint 禁止别处直接用它）。
 */
export function useEditorValue<E extends Editor | null, T>(editor: E, read: (editor: E) => T): T {
  return useEditorState({ editor: editor as Editor | null, selector: () => read(editor) }) as T
}

export function isEditorReady(editor: Editor | null): editor is Editor {
  return Boolean(editor && !editor.isDestroyed)
}

function readSelection({ state: { doc, selection } }: Editor): TextSpan | null {
  return trimmedRange(doc, selection.from, selection.to)
}

/** 文稿的编解码：值就是 TipTap JSON，比较键是它的 JSON 串。 */
const DOC_CODEC: NomiEditorCodec<JSONContent> = {
  toDoc: editorDocumentContent,
  fromDoc: (doc) => doc,
  keyOf: JSON.stringify,
}

export function useNomiRichTextEditor(options: {
  /**
   * 文档的 owner（项目里存着的那一份 Tiptap JSON）：交 store 的 subscribe / getSnapshot 和写口。
   * 编辑器每个实例出生时都按 getSnapshot() 造文档，之后只在 owner 的值真来自外部时写进来。
   */
  owner: NomiEditorOwner<JSONContent>
  placeholder?: string
  editable?: boolean
  /** 选中文字 → AI 编辑 → 就地出结果。写作页的功能，不是一种内容。 */
  aiRewrite?: boolean
  /** 粘贴 HTML 清洗（Excel/Word 脏 HTML → 干净语义结构）。创作编辑器开，画布文字节点默认关。 */
  sanitizePaste?: boolean
  /** Keep a selected creation range visibly marked while a sibling surface owns focus. */
  persistentSelection?: boolean
  /** 选区变了：选中的那段字和它的位置；没选就是 null。 */
  onSelectionChange?: (selection: TextSpan | null) => void
}): { editor: Editor | null; tools: NomiRichTextTools } {
  const {
    owner,
    placeholder,
    editable = true,
    aiRewrite = false,
    sanitizePaste = false,
    persistentSelection = false,
    onSelectionChange,
  } = options

  // Keep the selection callback in a ref so changing it never re-creates the editor instance.
  const onSelectionChangeRef = React.useRef(onSelectionChange)
  React.useEffect(() => {
    onSelectionChangeRef.current = onSelectionChange
  }, [onSelectionChange])

  const extensions = React.useMemo(() => [
    ...RICH_TEXT_CONTENT_EXTENSIONS,
    Placeholder.configure({ placeholder: placeholder ?? '' }),
    ...(aiRewrite ? [AiRewriteExtension] : []),
    ...(persistentSelection ? [PersistentSelectionExtension] : []),
  ], [aiRewrite, persistentSelection, placeholder])

  const editorProps = React.useMemo(
    () => ({
      // 列表的样式写在这里，不写全局 CSS：Tailwind 的 preflight 把 ul / ol 的 list-style 清成 none，
      // 之前全局 CSS 只补了缩进没补符号——点「无序 / 有序列表」只看到整段右移，像没生效（2026-10-23 用户实测）。
      // 待办列表（ul[data-type=taskList]）在 workbench.css 里以更高优先级去掉符号。
      attributes: {
        class: 'workbench-editor__content [&_ul]:mb-3.5 [&_ul]:pl-6 [&_ul]:list-disc [&_ol]:mb-3.5 [&_ol]:pl-6 [&_ol]:list-decimal',
        // 只读的也要接得住键盘：prosemirror-view 被点时会让别处松开键盘、拦掉浏览器默认动作，自己又接不住，
        // 键盘就掉到页面上，在画布里按退格删的是整张卡。
        ...(editable ? {} : { tabindex: '-1' }),
      },
      transformPastedHTML: sanitizePaste ? (html: string) => sanitizePastedHtml(html) : undefined,
    }),
    [editable, sanitizePaste],
  )

  // 首填、重建后再填、防回写都在入口里（useNomiTiptapEditor）；这里只交 owner 与编解码。
  const editor = useNomiTiptapEditor(
    {
      owner,
      codec: DOC_CODEC,
      editable,
      extensions,
      editorProps,
      onSelectionUpdate: ({ editor: current }) => {
        onSelectionChangeRef.current?.(readSelection(current))
      },
      keepSelectionOnExternalWrite: true,
    },
    [placeholder],
  )

  React.useEffect(() => {
    if (isEditorReady(editor)) editor.setEditable(editable)
  }, [editor, editable])

  const tools = React.useMemo<NomiRichTextTools>(() => {
    return {
      readFullText: () => (isEditorReady(editor) ? editor.getText({ blockSeparator: '\n' }).trim() : ''),
      readSelectionText: () => (isEditorReady(editor) ? readSelection(editor)?.text ?? '' : ''),
      applyAtRange: (text, range) => {
        if (!isEditorReady(editor)) return null
        const content = markdownToTiptapContent(text)
        if (!content.length) return null
        const blocks = Fragment.from(createNodeFromContent(content, editor.schema))
        if (!blocks.childCount) return null
        let end: number | null = null
        editor.commands.command(({ tr }) => {
          const { anchor, head, from: caretFrom, to: caretTo } = tr.selection
          const { from, to } = range.from < range.to ? range : TextSelection.near(tr.doc.resolve(range.from))
          replaceWithBlocks(tr, from, to, new Slice(blocks, 0, 0))
          selectionToInsertionEnd(tr, tr.steps.length - 1, -1)
          const written = tr.selection
          end = written.head
          // 写在光标上（或者光标那几个字被换掉了），光标跟到新字后面；写在别处，光标留在他自己的字后面，他接着打的不会断成两截。
          const [$anchor, $head] = [anchor, head].map((position) => tr.mapping.mapResult(position, -1))
          const follow = (range.from === caretFrom && range.to === caretTo) || $anchor.deleted || $head.deleted
          tr.setSelection(follow ? written : TextSelection.between(tr.doc.resolve($anchor.pos), tr.doc.resolve($head.pos)))
          tr.setMeta(WRITER, Symbol('applyAtRange'))
          return true
        })
        return end
      },
    }
  }, [editor])

  return { editor, tools }
}
