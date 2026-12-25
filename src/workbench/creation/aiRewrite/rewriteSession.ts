import i18n from '../../../i18n'
import { Extension } from '@tiptap/core'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { PromptIntent } from '../../assets/promptRewrite'
import { promptTextBetween, replacePromptRange } from '../../assets/promptTranslateDoc'
import { parsePromptSegments, type PromptReference } from '../../assets/promptMentions'
import { diffRewrite } from './rewriteDiff'

/**
 * 「选中文字 → AI 编辑 → 就地出结果」在文稿和提示词里的**唯一状态与落地点**。
 *
 * 为什么是 ProseMirror 插件状态、不是 React state：区间要随文档编辑一起平移（`tr.mapping`），
 * 只有编辑器自己知道文档怎么变。结果只是「叠在原文上的画」（装饰），接受之前文档一个字没动；
 * 接受 = 一笔事务换掉区间，所以天然进编辑器的撤销栈（Ctrl+Z 一步回到改写前）。
 * 会话和任何一次模型调用的对应关系只靠 `id`：调用回来时会话已经不是它了（用户关了 /
 * 换了文档 / 原文被改过），结果就地丢弃，永远不会写到别处。
 */
export type RewriteSkillRef = { key: string; title: string; body: string }

/** 一次「怎么改」：输入框里显示的字、给模型的话、挂着的 Skill。 */
export type RewriteRequirement = { text: string; instruction: string; skill: RewriteSkillRef | null }

type RewriteStatus = 'menu' | 'running' | 'result' | 'failed' | 'stale'

export type RewriteSession = Readonly<{
  id: number
  /** 打开那一刻编辑器里的是哪篇文稿。接受前必须还是它：同一个编辑器会被不同文稿复用，正文还可能一模一样，只靠内容分不出来。 */
  documentId: string | null
  from: number
  to: number
  /** 打开那一刻区间里的文字：每一次「重来 / 追加要求」都从它出发，不从上一版结果出发。 */
  original: string
  promptIntent?: PromptIntent
  failureCode?: 'no-text-model' | 'unchanged'
  status: RewriteStatus
  requirement: RewriteRequirement | null
  result: string | null
  failure: string | null
  failureRaw: string | null
}>

type RewriteMeta =
  | { type: 'open'; session: RewriteSession }
  | { type: 'patch'; id: number; patch: Partial<Pick<RewriteSession, 'status' | 'requirement' | 'result' | 'failure' | 'failureRaw' | 'failureCode'>> }
  | { type: 'close' }
  | { type: 'document'; id: string | null }

/** 插件状态：当前编辑器里是哪篇文稿 + 至多一个会话。 */
type RewritePluginState = Readonly<{ documentId: string | null; session: RewriteSession | null }>

export const rewriteSessionKey = new PluginKey<RewritePluginState>('nomiAiRewrite')

export function getRewriteSession(state: EditorState): RewriteSession | null {
  return rewriteSessionKey.getState(state)?.session ?? null
}

export function getRewriteDocumentId(state: EditorState): string | null {
  return rewriteSessionKey.getState(state)?.documentId ?? null
}

/**
 * 会话身份 = 项目 + 文稿。只用文稿 id 不够：整份复制项目再打开，两个项目里有同 id、同正文的文稿，切项目时文稿 id 没变。
 */
export function rewriteDocumentIdentity(projectId: string | null, documentId: string): string {
  return `${projectId ?? ''}::${documentId}`
}

/**
 * 宿主在「编辑器里换了一篇文稿」时发的事务（正文一样、编辑器照旧复用时文档本身不会变，所以必须显式告诉插件）。
 * 换了文稿 = 属于旧文稿的会话当场作废（进行中的请求随之取消，结果回来也无处可写）。
 */
export function setRewriteDocumentIdentityTransaction(state: EditorState, id: string | null): Transaction {
  return state.tr.setMeta(rewriteSessionKey, { type: 'document', id } satisfies RewriteMeta)
}

// —— 区间里的文字与「文字偏移 → 文档位置」 ——————————————————————————————————————

/** 区间文字 + 每个字符对应的文档位置（块之间补的换行没有位置，记 -1）。 */
type RangeText = { text: string; positions: number[] }

function readRange(doc: ProseMirrorNode, from: number, to: number): RangeText {
  let text = ''
  const positions: number[] = []
  let seenBlock = false
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) {
      if (doc.type.schema.nodes.assetMention ? seenBlock : text.length > 0) {
        text += '\n'
        positions.push(-1)
      }
      seenBlock = true
      return true
    }
    if (doc.type.schema.nodes.assetMention && (node.type.name === 'hardBreak' || node.type.name === 'assetMention')) {
      // A chip occupies one editor position regardless of the encoded URL length.
      positions.push(pos)
      text += node.type.name === 'hardBreak' ? '\n' : '\ufffc'
      return false
    }
    if (node.isText) {
      const start = Math.max(from, pos)
      const end = Math.min(to, pos + node.nodeSize)
      const chunk = node.text!.slice(start - pos, end - pos)
      for (let index = 0; index < chunk.length; index += 1) positions.push(start + index)
      text += chunk
      return false
    }
    return true
  })
  return { text, positions }
}

export function rangeText(doc: ProseMirrorNode, from: number, to: number): string {
  return readRange(doc, from, to).text
}

/** 选区两头的空白不算要改的字：缩到第一个 / 最后一个非空白字符。 */
export function trimmedRange(doc: ProseMirrorNode, from: number, to: number): { from: number; to: number; text: string } | null {
  const { text, positions } = readRange(doc, from, to)
  let start = 0
  let end = text.length
  while (start < end && /\s/.test(text[start]!)) start += 1
  while (end > start && /\s/.test(text[end - 1]!)) end -= 1
  if (start >= end) return null
  let first = start
  while (first < end && positions[first] === -1) first += 1
  let last = end - 1
  while (last > first && positions[last] === -1) last -= 1
  const trimmedFrom = positions[first]
  const trimmedTo = positions[last]
  if (trimmedFrom === undefined || trimmedTo === undefined || trimmedFrom < 0 || trimmedTo < 0) return null
  const resolvedTo = trimmedTo + 1
  return { from: trimmedFrom, to: resolvedTo, text: rangeText(doc, trimmedFrom, resolvedTo) }
}

/** 「段尾」：区间最后一个字所在文字块的末尾，✓ ✕ 跟在这里。 */
function paragraphEnd(doc: ProseMirrorNode, to: number): number {
  const $to = doc.resolve(Math.min(to, doc.content.size))
  return $to.parent.isTextblock ? $to.end() : to
}

// —— 事务 ——————————————————————————————————————————————————————————————————————

export function openRewriteTransaction(state: EditorState, session: RewriteSession): Transaction {
  return state.tr.setMeta(rewriteSessionKey, { type: 'open', session } satisfies RewriteMeta)
}

export function patchRewriteTransaction(
  state: EditorState,
  id: number,
  patch: Extract<RewriteMeta, { type: 'patch' }>['patch'],
): Transaction {
  return state.tr.setMeta(rewriteSessionKey, { type: 'patch', id, patch } satisfies RewriteMeta)
}

export function closeRewriteTransaction(state: EditorState): Transaction {
  return state.tr.setMeta(rewriteSessionKey, { type: 'close' } satisfies RewriteMeta)
}

export function rewriteSourceMatches(state: EditorState, session: RewriteSession): boolean {
  const read = session.promptIntent ? promptTextBetween : rangeText
  return session.documentId === getRewriteDocumentId(state) && session.to <= state.doc.content.size
    && read(state.doc, session.from, session.to) === session.original
}

function liveReferences(doc: ProseMirrorNode): PromptReference[] {
  const references: PromptReference[] = []
  doc.descendants(node => {
    if (node.type.name === 'assetMention') {
      const { url, index, kind } = node.attrs
      references.push({ url, index, kind })
    }
  })
  return references
}

/**
 * 把 [from, to] 换成几块。Agent 写文稿、画布文字节点改写、AI 改写接受都从这里落。
 *
 * 位置怎么摆交给 ProseMirror 的 replaceRange，这里只告诉它两头接不接：
 *   · 同一段里换成一段普通的话、在字中间插一段普通的话：还是这一段；
 *   · 正文剩下的半段碰上普通段落：接上；其余各自成块，后半段留着自己的样子（正文不会变标题）；
 *   · `content.openStart`：调用方说首块接着前半段写（AI 改写只有字、没有块，首行跟着原来那块）。
 */
export function replaceWithBlocks(tr: Transaction, from: number, to: number, { content, openStart }: Slice): void {
  const $from = tr.doc.resolve(from)
  const $to = tr.doc.resolve(to)
  const isParagraph = (node: ProseMirrorNode | null) => node?.type === tr.doc.type.schema.nodes.paragraph
  const sameBlock = content.childCount === 1 && isParagraph(content.firstChild) && $from.parent.isTextblock && $from.sameParent($to)
    && (from < to || ($from.parentOffset > 0 && to < $to.end()))
  const start = sameBlock || openStart > 0 || (from < to && isParagraph($from.parent) && isParagraph(content.firstChild))
  const end = sameBlock || (from < to && isParagraph($to.parent) && isParagraph(content.lastChild))
  // 起点在一块的最开头：从这块前面换起，不留下一个空标题（replaceRange 只替正文段做这一步）。
  const atHead = !start && $from.parent.isTextblock && $from.parentOffset === 0 && (from < to || to < $to.end())
  const head = atHead ? $from.before() : from
  tr.replaceRange(head, from < to ? to : head, new Slice(content, Number(start), Number(end)))
}

/**
 * 接受 = 一笔事务：换掉区间 + 关会话。只在「结果已出、原文一字未动」时给事务，否则 null（什么都不写）。
 * 一笔事务 = 撤销栈里一条，Ctrl+Z 回到改写前。
 */
function acceptRewriteTransaction(state: EditorState): Transaction | null {
  const session = getRewriteSession(state)
  if (!session || session.status !== 'result' || !session.result) return null
  if (!rewriteSourceMatches(state, session)) return null
  const { from, to, result } = session
  const tr = session.promptIntent ? replacePromptRange(state, session, result, liveReferences(state.doc)) : state.tr
  if (!session.promptIntent) {
    const $from = state.doc.resolve(from)
    const lines = result.split(/\n+/).filter(Boolean)
    const marks = lines.length === 1 && $from.sameParent(state.doc.resolve(to)) ? $from.marks() : []
    const blocks = lines.map((line) => state.schema.nodes.paragraph.create(null, state.schema.text(line, marks)))
    if (blocks.length === 0) return null
    replaceWithBlocks(tr, from, to, new Slice(Fragment.from(blocks), blocks.length > 1 ? 1 : 0, 0))
  }
  const end = Math.min(tr.mapping.map(to, 1), tr.doc.content.size)
  tr.setSelection(TextSelection.near(tr.doc.resolve(end), -1))
  return tr.setMeta(rewriteSessionKey, { type: 'close' } satisfies RewriteMeta)
}

/**
 * 接受的唯一落地入口（控制器、段尾 ✓、键盘 Enter 都走它）：这一笔自己成一个撤销步，
 * 之后紧接着的输入也不并进它——编辑器历史默认把 500ms 内相邻的事务合成一组，不隔开的话 Ctrl+Z 会连前面刚打的字一起撤。
 */
export function acceptRewrite(target: { readonly state: EditorState; dispatch(transaction: Transaction): void }): boolean {
  const tr = acceptRewriteTransaction(target.state)
  if (!tr) return false
  target.dispatch(closeHistory(tr))
  target.dispatch(closeHistory(target.state.tr))
  return true
}

// —— 画 —————————————————————————————————————————————————————————————————————————

const PENDING_CLASS = 'nomi-ai-rewrite-pending rounded-nomi-sm bg-workbench-accent-soft'
const DEL_CLASS = 'nomi-ai-rewrite-del rounded-nomi-sm bg-workbench-danger-soft text-workbench-danger-ink line-through decoration-1'
const ADD_CLASS = 'nomi-ai-rewrite-add whitespace-pre-wrap rounded-nomi-sm bg-workbench-success-soft text-workbench-success-ink underline decoration-1 underline-offset-[3px]'
const ACTION_GROUP_CLASS = 'nomi-ai-rewrite-actions relative ml-2 inline-flex select-none gap-0.5 align-middle'
const ACTION_BUTTON_CLASS = 'group/btn relative inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-workbench-border bg-workbench-surface p-0 text-workbench-muted shadow-workbench-pop hover:text-workbench-ink'
const TIP_CLASS = 'pointer-events-none absolute left-0 top-[30px] z-30 hidden whitespace-nowrap rounded-nomi-sm bg-workbench-ink px-2 text-caption text-workbench-surface group-hover/btn:block'

// 文档里的 ✓ ✕ 是 ProseMirror 的裸 DOM 小部件，进不了 React 树：这里画的是 Tabler 的 check / x 两条路径
// （和界面其它地方用的 IconCheck / IconX 同一套几何，14px / 2.2）。
const ICON_PATHS = { check: ['M5 12l5 5l10 -10'], x: ['M18 6l-12 12', 'M6 6l12 12'] } as const

function iconElement(kind: 'check' | 'x'): SVGElement {
  const namespace = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(namespace, 'svg')
  svg.setAttribute('width', '14')
  svg.setAttribute('height', '14')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2.2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of ICON_PATHS[kind]) {
    const path = document.createElementNS(namespace, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

function actionButton(options: { icon: 'check' | 'x'; label: string; hint: string; className?: string; onPress: () => void }): HTMLElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = `${ACTION_BUTTON_CLASS} ${options.className ?? ''}`
  button.setAttribute('aria-label', options.label)
  button.setAttribute('data-rewrite-action', options.icon === 'check' ? 'accept' : 'discard')
  button.append(iconElement(options.icon))
  const tip = document.createElement('span')
  tip.className = TIP_CLASS
  tip.textContent = options.hint
  button.append(tip)
  // 编辑器要保住焦点和选区：按下时不让按钮抢焦点。
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', (event) => {
    event.preventDefault()
    options.onPress()
  })
  return button
}

function actionsWidget(view: EditorView): HTMLElement {
  const group = document.createElement('span')
  const prompt = getRewriteSession(view.state)?.promptIntent
  group.className = ACTION_GROUP_CLASS
  if (prompt) {
    group.dataset.board = 'assist.accept-discard'
    group.classList.add('!sticky', 'bottom-0', 'right-0', 'rounded-pill', 'bg-nomi-paper')
  }
  group.contentEditable = 'false'
  group.setAttribute('role', 'group')
  group.append(
    actionButton({
      icon: 'check',
      label: i18n.t('creationAi.rewrite.accept'),
      hint: i18n.t('creationAi.rewrite.acceptHint'),
      className: 'text-workbench-success-ink',
      onPress: () => {
        if (acceptRewrite(view)) view.focus()
      },
    }),
    actionButton({
      icon: 'x',
      label: i18n.t('creationAi.rewrite.discard'),
      hint: i18n.t('creationAi.rewrite.discardHint'),
      onPress: () => { view.dispatch(closeRewriteTransaction(view.state)); view.focus() },
    }),
  )
  return group
}

function addedWidget(text: string): () => HTMLElement {
  return () => {
    const span = document.createElement('span')
    span.className = ADD_CLASS
    span.setAttribute('data-rewrite-add', 'true')
    span.textContent = text
    return span
  }
}

/**
 * AI 编辑条的落脚处：一个跟在这一段后面的块级空位。条本身是 React 组件（AiRewriteBar），用 portal 挂进这个空位——
 * 它是文档流里的一块，下面的段落自然被它推开，不需要算坐标、不会盖住后面的字。
 */
export const REWRITE_SLOT_ATTRIBUTE = 'data-rewrite-slot'

function slotWidget(id: number): () => HTMLElement {
  return () => {
    const slot = document.createElement('div')
    slot.setAttribute(REWRITE_SLOT_ATTRIBUTE, String(id))
    slot.contentEditable = 'false'
    slot.className = 'workbench-ai-rewrite-slot my-1.5 max-w-[520px]'
    return slot
  }
}

// Compare only the text between protected references. No serialized URL can appear in an added widget.
function reviewParts(session: RewriteSession, result: string): ReturnType<typeof diffRewrite> {
  if (!session.promptIntent) return diffRewrite(session.original, result)
  const runs = (text: string) => {
    const chunks = ['']
    for (const segment of parsePromptSegments(text)) {
      if (segment.type === 'mention') chunks.push('')
      else chunks[chunks.length - 1] += segment.value
    }
    return chunks
  }
  const after = runs(result)
  return runs(session.original).flatMap((chunk, i) => [
    ...(i ? [{ kind: 'keep' as const, text: '\ufffc' }] : []),
    ...diffRewrite(chunk, after[i] ?? ''),
  ])
}

/** 纯函数：文档 + 会话 → 装饰。单测不需要 DOM，渲染时才真的造节点。 */
export function buildRewriteDecorations(doc: ProseMirrorNode, session: RewriteSession): DecorationSet {
  const decorations: Decoration[] = []
  if (!session.promptIntent) decorations.push(Decoration.widget(doc.resolve(session.to).after(), slotWidget(session.id), {
    side: 1,
    key: `rewrite-slot-${session.id}`,
    ignoreSelection: true,
    stopEvent: () => true,
  }))
  if (session.status !== 'result' || session.result === null || session.promptIntent === 'translate') {
    if (!session.promptIntent || session.status === 'running') decorations.push(Decoration.inline(session.from, session.to, { class: PENDING_CLASS }))
    return DecorationSet.create(doc, decorations)
  }
  const { positions } = readRange(doc, session.from, session.to)
  let cursor = 0
  const anchorAt = (offset: number): number => {
    const before = positions[offset - 1]
    if (offset > 0 && before !== undefined && before >= 0) return before + 1
    const here = positions[offset]
    if (here !== undefined && here >= 0) return here
    return session.from
  }
  reviewParts(session, session.result).forEach((part, index) => {
    if (part.kind === 'add') {
      decorations.push(Decoration.widget(anchorAt(cursor), addedWidget(part.text), { side: 1, key: `rewrite-add-${session.id}-${index}`, ignoreSelection: true }))
      return
    }
    if (part.kind === 'del') {
      let runStart = -1
      let runEnd = -1
      const flush = () => {
        if (runStart >= 0) decorations.push(Decoration.inline(runStart, runEnd, { class: DEL_CLASS }))
        runStart = -1
      }
      for (let offset = cursor; offset < cursor + part.text.length; offset += 1) {
        const position = positions[offset]
        if (position === undefined || position < 0) { flush(); continue }
        if (runStart >= 0 && position === runEnd) runEnd = position + 1
        else { flush(); runStart = position; runEnd = position + 1 }
      }
      flush()
    }
    cursor += part.text.length
  })
  decorations.push(
    Decoration.widget(session.promptIntent ? doc.content.size : paragraphEnd(doc, session.to), actionsWidget, {
      side: 2,
      key: `rewrite-actions-${session.id}`,
      ignoreSelection: true,
      stopEvent: () => true,
    }),
  )
  return DecorationSet.create(doc, decorations)
}

// —— 插件 ———————————————————————————————————————————————————————————————————————

function selectionInside(state: EditorState, session: RewriteSession, upTo: number): boolean {
  const { from, to } = state.selection
  return from >= session.from && to <= upTo
}

/**
 * AI 编辑条何时把焦点收到输入框：
 * - 刚打开菜单（`menu`）时一定收，方便直接输要求或按 Esc；
 * - 后续状态变化（`running` → `result` / `failed`）时，只有焦点本就在改写条里（或落回 `body`），
 *   或焦点在编辑器里且选区仍停在待改区间内，才把焦点放回输入框；
 *   若用户等待期间已去别的段落打字，或点去了别处的输入控件，绝不抢走焦点。
 */
export function shouldAutoFocusRewriteInput(input: {
  state: EditorState
  session: RewriteSession
  editorFocused: boolean
  barContainsFocus: boolean
  bodyOrNullFocused: boolean
}): boolean {
  if (input.session.status === 'menu') return true
  if (input.barContainsFocus || input.bodyOrNullFocused) return true
  if (input.editorFocused) return selectionInside(input.state, input.session, input.session.to)
  return false
}

export function createRewritePlugin(): Plugin<RewritePluginState> {
  const initial: RewritePluginState = { documentId: null, session: null }
  return new Plugin<RewritePluginState>({
    key: rewriteSessionKey,
    state: {
      init: () => initial,
      apply(tr, state, _old, next) {
        const meta = tr.getMeta(rewriteSessionKey) as RewriteMeta | undefined
        const withSession = (session: RewriteSession | null): RewritePluginState => (session === state.session ? state : { documentId: state.documentId, session })
        if (meta?.type === 'document') {
          if (meta.id === state.documentId) return state
          // 换了文稿：旧文稿的会话作废。
          return { documentId: meta.id, session: state.session && state.session.documentId === meta.id ? state.session : null }
        }
        if (meta?.type === 'open') return withSession(meta.session)
        if (meta?.type === 'close') return withSession(null)
        const previous = state.session
        if (!previous) return state
        if (meta?.type === 'patch') return withSession(meta.id === previous.id ? { ...previous, ...meta.patch } : previous)
        if (previous.promptIntent) {
          if (!tr.docChanged) return state
          // Include edits at either edge of a whole prompt. A reference renumbering changes no serialized text.
          const full = { from: 1, to: tr.doc.content.size - 1 }
          if (promptTextBetween(tr.doc, full.from, full.to) === promptTextBetween(tr.before, 1, tr.before.content.size - 1)) return state
          // A partial translation never expands to the entire prompt just because the caret moved.
          const partial = previous.promptIntent === 'translate' && (previous.from > 1 || previous.to < tr.before.content.size - 1)
          const range = partial ? { from: tr.mapping.map(previous.from, 1), to: tr.mapping.map(previous.to, -1) } : full
          if (partial && range.from >= range.to) return withSession(null)
          return withSession({
            ...previous, ...range, original: promptTextBetween(tr.doc, range.from, range.to),
            status: previous.status === 'menu' ? 'menu' : 'stale',
            result: null, failure: null, failureRaw: null, failureCode: undefined,
          })
        }
        let current = previous
        if (tr.docChanged) {
          const from = tr.mapping.map(previous.from, 1)
          const to = tr.mapping.map(previous.to, -1)
          // 原文被改过 / 被删了 = 这一版结果已经不是针对眼前这段字的，丢掉，不去猜。
          if (from >= to || rangeText(tr.doc, from, to) !== previous.original) return withSession(null)
          if (from !== previous.from || to !== previous.to) current = { ...previous, from, to }
        }
        // 菜单 / 失败态：还没开始改（或已报错），用户点去别处 = 收起条。进行中和结果已出都不因移开光标被掐断或丢掉。
        if (tr.selectionSet && (current.status === 'menu' || current.status === 'failed')) {
          const { from, to } = next.selection
          if (from < current.from || to > current.to) return withSession(null)
        }
        return withSession(current)
      },
    },
    props: {
      attributes(state): Record<string, string> {
        const session = getRewriteSession(state)
        if (session?.promptIntent) {
          if (session.status === 'running') return { 'data-board': 'assist.pending' }
          if (session.status === 'result') return { 'data-board': 'assist.diff' }
        }
        return {}
      },
      decorations(state) {
        const session = getRewriteSession(state)
        return session ? buildRewriteDecorations(state.doc, session) : DecorationSet.empty
      },
      handleKeyDown(view, event) {
        const session = getRewriteSession(view.state)
        if (!session || event.isComposing || event.keyCode === 229 || view.composing) return false
        if (event.key === 'Escape') {
          if (session.promptIntent) event.stopPropagation()
          view.dispatch(closeRewriteTransaction(view.state))
          return true
        }
        if (!selectionInside(view.state, session, paragraphEnd(view.state.doc, session.to))) return false
        if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && session.status === 'result') {
          return acceptRewrite(view)
        }
        return false
      },
    },
  })
}

/** 文稿与提示词编辑器共用（画布文字节点不挂）：文稿经 `useNomiRichTextEditor` 的 `aiRewrite` 打开。 */
export const AiRewriteExtension = Extension.create({
  name: 'aiRewrite',
  priority: 1050,
  addProseMirrorPlugins() {
    return [createRewritePlugin()]
  },
})
