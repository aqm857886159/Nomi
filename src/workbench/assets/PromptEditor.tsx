import React, { type JSX } from 'react'
import { EditorContent, ReactNodeViewRenderer, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { cn } from '../../utils/cn'
import { TIPTAP_PLACEHOLDER_CLASSES } from './tiptapPlaceholderClasses'
import { AssetMention } from './AssetMentionNode'
import AssetMentionChip from './AssetMentionChip'
import type { MentionSelection } from './AssetMentionSuggestion'
import type { CanvasMentionActions, MentionSuggestionItem, MentionUploadControls } from './AssetMentionSuggestionList'
import { createPromptSuggestionMenu, type PromptSlashSource, type SuggestionKeys } from './promptSuggestionMenu'
import { PromptSuggestionPanel } from './PromptSuggestionPanel'
import { createPromptCommand } from './promptCommandExtension'
import { createPromptReferenceHistory, type PromptReferenceHost } from './promptReferenceHistory'
import { createPromptReferenceTag, referenceTagState } from './referenceTagExtension'
import PromptReferenceStatus from './PromptReferenceStatus'
import { AiRewriteExtension, getRewriteSession } from '../creation/aiRewrite/rewriteSession'
import { promptToContent, contentToPrompt } from './promptEditorContent'
import { useNomiTiptapEditor, type NomiEditorOwner } from '../common/useNomiRichTextEditor'
import { promptRangeToDocRanges, promptRunsFromDocument, type PromptEditorSegment } from './promptEditorSkeleton'
import { isImeComposing } from '../../design/textEntry'

const AssetMentionWithView = AssetMention.extend({
  addNodeView() {
    return ReactNodeViewRenderer(AssetMentionChip)
  },
})

// 生成节点的描述框(规范 §4):Tiptap 编辑器替换原 textarea —— 句中可放 18px 缩略图 chip(@ 内联媒体引用),
// 内容与 node.prompt 字符串双向同步(持久化用 @[asset:url] 标记,见 promptMentions)。
// 纯文字 prompt 完全等价于以前的 textarea 体验;只有插入 chip 时才出现内联媒体块。

export type PromptEditorProps = {
  slashMenu?: PromptSlashSource
  inputAttributes?: Record<string, string>
  onKeyDownCapture?: React.KeyboardEventHandler<HTMLDivElement>
  onFocus?: () => void
  /**
   * 提示词的 owner：分镜镜头 / 画布节点 / 助手草稿各自 store 的 subscribe / getSnapshot，加写口。
   * 不收渲染时的值：编辑器每个实例出生时按 owner 此刻的值造文档（见 useNomiTiptapEditor）。
   */
  owner: NomiEditorOwner<string>
  placeholder?: string
  /** 可编辑区的可访问名（提示词框是主输入面，读屏必须报得出它属于哪一镜）。 */
  ariaLabel?: string
  className?: string
  onBlur?: () => void
  /** 暴露 editor 实例,供「点 tile 插入 chip」等外部命令(insertAssetMention)。 */
  onReady?: (editor: Editor) => void
  /**
   * **有序图片参考 url 列表**（= 发送时 `@imageN` 的那一份）。只管兼容旧图片 chip 编号：初次渲染定编号 + 参考顺序变了实时重编。
   * 与下面的 @ 候选是两件事：候选可以来自素材库/画布（还没成为参考），编号只认已经在槽里的。
   */
  mentionCandidates?: string[]
  /** All media references used to keep chip labels type-aware. */
  mentionReferences?: { url: string; kind: 'image' | 'video' | 'audio'; index: number }[]
  /** 打 @ 时按 query 给候选（当前参考 / 画布 / 素材库三组）。缺省 = 不开 @ 面板。可以异步（素材库打了 @ 才去取）。 */
  mentionSearch?: (query: string) => MentionSuggestionItem[] | Promise<MentionSuggestionItem[]>
  /**
   * 这一版字里哪几张图放不进参考（按 url）。给了它，新来的图放不下就不会留在字里：
   * @、粘贴、撤销回来都一样，去掉它和插进它是同一个撤销步。
   */
  refusedMentions?: (prompt: string) => readonly string[]
  /** 选中候选：负责真的建立引用（建边/落上传槽），返回最终 chip 编号；返回 null = 没插成。 */
  onMentionSelect?: (item: MentionSuggestionItem) => MentionSelection
  /** 分镜提供附件入口，画布提供点选与上传动作。 */
  mentionUpload?: MentionUploadControls | CanvasMentionActions
  /** 写到名字按 Tab 连上，写到一半按 Tab 接上这一镜写好的字；字里的头像和它背后的参考一起来、一起没、一次 ⌘Z 一起退。只有画布给；不给的宿主参考各走各的路。 */
  references?: PromptReferenceHost
  /** S6-4 节点锁:false=只读(Tiptap 官方 editable/setEditable);缺省可编辑。 */
  editable?: boolean
  /** 可选的提示词内联结构标注；标注是易失视图，不参与 prompt 持久化。 */
  promptSegments?: PromptEditorSegment[]
  /** 点击提示词内联结构标注；菜单由调用方渲染在编辑器外壳内。 */
  onPromptSegmentClick?: (segment: PromptEditorSegment, rect: DOMRect) => void
}

function createPromptSkeletonPlugin(options: {
  getSegments: () => PromptEditorSegment[]
  onClick: (segment: PromptEditorSegment, rect: DOMRect) => void
}): Plugin {
  return new Plugin({
    props: {
      decorations: (state) => {
        const runs = promptRunsFromDocument(state.doc)
        const decorations = options.getSegments().flatMap((segment) => promptRangeToDocRanges(segment, runs).map(({ from, to }) => Decoration.inline(from, to, {
          class: 'storyboard-prompt-segment',
          role: 'button',
          tabindex: '0',
          ...(segment.ariaLabel ? { 'aria-label': segment.ariaLabel } : {}),
          'data-prompt-segment-key': segment.key,
          'data-storyboard-prompt-segment': segment.key,
          'data-prompt-segment-start': String(segment.start),
          'data-prompt-segment-end': String(segment.end),
        })))
        return DecorationSet.create(state.doc, decorations)
      },
      handleClick: (_view, _pos, event) => {
        const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-prompt-segment-key]') : null
        if (!target) return false
        const key = target.dataset.promptSegmentKey
        const start = Number(target.dataset.promptSegmentStart)
        const end = Number(target.dataset.promptSegmentEnd)
        if (!key || !Number.isInteger(start) || !Number.isInteger(end)) return false
        options.onClick({ key, start, end }, target.getBoundingClientRect())
        return true
      },
    },
  })
}

function createRefusedMentionsPlugin(refusedMentions: () => PromptEditorProps['refusedMentions']): Plugin {
  return new Plugin({
    appendTransaction(transactions, _before, state) {
      const ask = refusedMentions()
      // 外面写进来的字（助手、自动引用、接回撤销历史）带着自己的参考，不问。
      if (!ask || !transactions.some((tr) => tr.docChanged && !tr.getMeta('preventUpdate'))) return null
      const mentions: { from: number; to: number; url: string }[] = []
      state.doc.descendants((node, pos) => {
        if (node.type.name === 'assetMention') mentions.push({ from: pos, to: pos + node.nodeSize, url: String(node.attrs.url || '') })
      })
      if (!mentions.length) return null
      const refused = new Set(ask(contentToPrompt(state.doc.toJSON())))
      const { tr } = state
      for (const { from, to, url } of mentions.reverse()) if (refused.has(url)) tr.delete(from, to)
      return tr.docChanged ? tr : null
    },
  })
}

export default function PromptEditor({ slashMenu, owner, placeholder, ariaLabel, className, onBlur, onReady, mentionCandidates, mentionReferences, mentionSearch, refusedMentions, onMentionSelect, mentionUpload, editable, promptSegments, onPromptSegmentClick, inputAttributes, onKeyDownCapture, onFocus, references }: PromptEditorProps): JSX.Element {
  const listRef = React.useRef<SuggestionKeys | null>(null)
  const slashRef = React.useRef(slashMenu)
  slashRef.current = slashMenu
  const enabled = React.useRef({ '@': false, '/': false })
  enabled.current = { '@': Boolean(mentionSearch), '/': Boolean(slashMenu) }
  const promptSegmentsRef = React.useRef<PromptEditorSegment[]>(promptSegments ?? [])
  React.useEffect(() => { promptSegmentsRef.current = promptSegments ?? [] }, [promptSegments])
  const promptSegmentClickRef = React.useRef(onPromptSegmentClick)
  React.useEffect(() => { promptSegmentClickRef.current = onPromptSegmentClick }, [onPromptSegmentClick])
  const refusedMentionsRef = React.useRef(refusedMentions)
  refusedMentionsRef.current = refusedMentions
  // placeholder 同理走 ref：扩展只在 editor 创建时配一次，直接把 prop 传进 configure 的话，
  // 切换语言后也要读到最新占位词。
  // 官方类型允许传函数（PlaceholderOptions.placeholder: ((props) => string) | string），
  // 函数在每次装饰重算时被调用，于是 ref 一更新就能读到最新值。
  const placeholderRef = React.useRef(placeholder ?? '')
  const referencesRef = React.useRef(references)
  referencesRef.current = references
  const suggestionExt = React.useMemo(
    () => createPromptSuggestionMenu({
      enabled: char => enabled.current[char],
      list: char => char === '/' && slashRef.current?.host === 'agent' ? slashRef.current : listRef.current,
      tabTakes: () => Boolean(referencesRef.current),
    }),
    [],
  )
  const referenceExts = React.useMemo(() => [createPromptReferenceHistory(() => referencesRef.current), createPromptReferenceTag(() => referencesRef.current)], [])
  const promptSkeletonExt = React.useMemo(
    () => Extension.create({
      name: 'promptSkeletonDecoration',
      addProseMirrorPlugins() {
        return [createPromptSkeletonPlugin({
          getSegments: () => promptSegmentsRef.current,
          onClick: (segment, rect) => promptSegmentClickRef.current?.(segment, rect),
        }), createRefusedMentionsPlugin(() => refusedMentionsRef.current)]
      },
    }),
    [],
  )
  // 传给 useEditor 的选项必须引用稳定：tiptap 按引用比较 extensions 的每一项以及 editorProps，
  // 变了就 setOptions + view.updateState——原来每次渲染（每敲一个字）都白做一遍（2026-09-25 画布跟手）。
  const canvas = slashMenu?.host === 'canvas'
  const extensions = React.useMemo(() => [
    StarterKit.configure({ heading: false, bulletList: false, orderedList: false, blockquote: false, codeBlock: false, horizontalRule: false }),
    // 灰字出着的时候，原来那句提示让开。
    Placeholder.configure({ placeholder: ({ editor }) => getRewriteSession(editor.state)?.status === 'result' || referenceTagState(editor.state).offer?.kind === 'words' ? '' : placeholderRef.current }),
    AssetMentionWithView,
    ...(canvas ? [AiRewriteExtension, createPromptCommand(() => slashRef.current?.host === 'canvas' ? slashRef.current.onCommand : undefined)] : []),
    suggestionExt,
    promptSkeletonExt,
    ...referenceExts,
  ], [canvas, suggestionExt, promptSkeletonExt, referenceExts])
  const editorProps = React.useMemo(
    () => ({ attributes: { class: 'generation-canvas-v2-node__prompt-input outline-0', ...(ariaLabel ? { 'aria-label': ariaLabel } : {}), ...inputAttributes } }),
    [ariaLabel, inputAttributes],
  )

  // 提示词的值归 owner（分镜镜头 / 画布节点 / 助手草稿）：编辑器只拿 owner 绑定。首填、实例重建后再填、
  // 外部写入、防回写都在入口里——这里没有、也写不出「建时塞一份内容」。
  // 只有改变 prompt 字符串的文档事务才回写；胶囊编号事务（串不变）不回写，不覆盖外部 plan 编辑。
  const editor = useNomiTiptapEditor({
    owner,
    codec: {
      toDoc: (prompt) => promptToContent(prompt, mentionReferences ?? mentionCandidates),
      fromDoc: contentToPrompt,
      keyOf: (prompt) => prompt,
    },
    extensions,
    editable: editable !== false,
    editorProps,
  }, [canvas])

  React.useEffect(() => {
    if (!editor || !onReady) return
    // TipTap can expose its Editor before React has mounted the ProseMirror view.
    // Notify every host only at the shared mounted lifecycle boundary.
    const ready = () => { if (!editor.isDestroyed) onReady(editor) }
    if (editor.isInitialized) ready()
    else editor.on('create', ready)
    return () => { editor.off('create', ready) }
  }, [editor, onReady])

  // placeholder 变了要**主动重画一次**：装饰只在有事务时重算，而「加了一张参考图」这类外部变化
  // 不会在编辑器里产生任何事务，光更新 ref 是看不到的。
  // 空事务安全：core 的 dispatchTransaction 里 `!transactions.some(tr => tr.docChanged)` 直接 return，
  // 不会触发 onUpdate，也就不会把 prompt 误标成用户改过（index.js:5193）。
  React.useEffect(() => {
    const next = placeholder ?? ''
    if (placeholderRef.current === next) return
    placeholderRef.current = next
    if (!editor || editor.isDestroyed) return
    editor.view.dispatch(editor.state.tr)
  }, [editor, placeholder])

  // 锁切换时同步只读态(官方 setEditable;emitUpdate=false,只读切换不产出内容变更)。
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const next = editable !== false
    if (editor.isEditable !== next) editor.setEditable(next, false)
  }, [editor, editable])

  // 参考拖拽重排后，prompt 字符串仍是同一批 url，但 chip 的媒体编号必须按最新列表立即刷新。
  // 只改易失的 index 属性，不改持久化内容、不重建编辑器，也不打断当前光标。
  // 编号是参考顺序的投影，不是他的一笔：不占撤销步，也不清掉还能重做的那些；按属性改，前后的位置一个不动。
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const orderedUrls = mentionReferences ?? mentionCandidates ?? []
    let transaction = editor.state.tr
    let changed = false
    editor.state.doc.descendants((docNode, pos) => {
      if (docNode.type.name !== 'assetMention') return
      const url = String(docNode.attrs.url || '')
      const reference = typeof orderedUrls[0] === 'string'
        ? (() => {
          const orderedIndex = (orderedUrls as string[]).indexOf(url)
          return orderedIndex >= 0 ? { kind: 'image' as const, index: orderedIndex + 1 } : null
        })()
        : (orderedUrls as { url: string; kind: 'image' | 'video' | 'audio'; index: number }[]).find((candidate) => candidate.url === url) ?? null
      const nextIndex = reference?.index ?? null
      const nextKind = reference?.kind ?? 'image'
      if (docNode.attrs.index === nextIndex && docNode.attrs.kind === nextKind) return
      transaction = transaction.setNodeAttribute(pos, 'index', nextIndex).setNodeAttribute(pos, 'kind', nextKind)
      changed = true
    })
    if (changed) editor.view.dispatch(transaction.setMeta('addToHistory', false))
  }, [editor, mentionCandidates, mentionReferences])

  // 外部范围变化不一定伴随文档事务，发一个空事务让 decoration 按最新标注重算；不触发 onUpdate。
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    editor.view.dispatch(editor.state.tr)
  }, [editor, promptSegments])

  return (
    <>
      <EditorContent
        editor={editor}
        onBlur={onBlur}
        onFocus={onFocus}
        onKeyDownCapture={event => {
          if (isImeComposing(event) || editor?.view.composing) {
            // Leave the native default to the IME. Neither the editor keymap nor a host action owns this key.
            event.stopPropagation()
            return
          }
          onKeyDownCapture?.(event)
        }}
        data-prompt-box="true"
        data-board={slashMenu?.host === 'canvas' ? 'slash.placeholder-hint' : undefined}
        onCompositionEnd={() => queueMicrotask(() => {
          if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta('promptCompositionEnd', true))
        })}
        aria-readonly={editable === false}
        data-placeholder={placeholder}
        className={cn('text-nomi-ink text-body-sm leading-[1.7] [&_.ProseMirror]:outline-0 [&_.ProseMirror]:min-h-[38px] [&_.ProseMirror_p]:m-0', TIPTAP_PLACEHOLDER_CLASSES, '[&_.storyboard-prompt-segment]:border-b [&_.storyboard-prompt-segment]:border-dashed [&_.storyboard-prompt-segment]:border-nomi-ink-30 [&_.storyboard-prompt-segment]:cursor-pointer [&_.storyboard-prompt-segment:hover]:border-nomi-ink-60 [&_.storyboard-prompt-segment:hover]:text-nomi-ink', className)}
      />
      {editor && editable !== false && (slashMenu || mentionSearch) && <PromptSuggestionPanel editor={editor} listRef={listRef} slashMenu={slashMenu} mentionReferences={mentionReferences}
        mentionSearch={mentionSearch} mentionUpload={mentionUpload} onMentionSelect={onMentionSelect} />}
      {editor && references && <PromptReferenceStatus editor={editor} references={references} media={mentionReferences} />}
    </>
  )
}
