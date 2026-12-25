/**
 * 模型写的、还不在正文里的字：正在写的（ArrivingText），和写完没换上、停在半截的（WrittenResult）。
 * 字都来自运行记录上的 `writing`（runner/textGenerationDocument），这里只给看，不写任何东西。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconCopy } from '@tabler/icons-react'
import { EditorContent, type Editor } from '@tiptap/react'
import { useStickToBottom } from 'use-stick-to-bottom'
import { markdownToTiptapContent } from '../../../../../electron/shared/document/markdownToTiptap'
import { WorkbenchButton } from '../../../../design'
import { AnchoredPopover } from '../../../../design/AnchoredPopover'
import { cn } from '../../../../utils/cn'
import { useNomiRichTextEditor } from '../../../common/useNomiRichTextEditor'
import type { TextWriting } from '../../model/generationCanvasTypes'
import { NODE_SCROLL_REGION_CLASS_NAME } from '../nodeScrollRegionClassName'
import { TEXT_BODY_CLASS_NAME } from './textBodyClassName'

/** 和底部那行「停止」同一个样子：贴字的小按钮，移上去才有底。 */
const QUIET_BUTTON = 'h-6 gap-1 rounded-nomi-sm px-1.5 font-normal text-nomi-ink-80 hover:bg-nomi-ink-05'

/** 和正文同一个编辑器、同一套排版，只是不能写。 */
function useReadOnlyText(text: string): Editor | null {
  const owner = React.useMemo(() => {
    const doc = { type: 'doc', content: markdownToTiptapContent(text) }
    return { id: 'read-only', subscribe: () => () => undefined, getSnapshot: () => doc, write: () => undefined }
  }, [text])
  return useNomiRichTextEditor({ owner, placeholder: '', editable: false }).editor
}

function ArrivingBody({ text }: { text: string }): JSX.Element {
  return <EditorContent editor={useReadOnlyText(text)} />
}

/**
 * 正在写的字：紧接在正文后面、以后要落的位置，浅一档。
 * 一开始写就把视线带到这里，跟着新字往下走（和对话里同一个库）；创作者往上滚、在正文里打字就不再跟。只在写的时候挂着，下一次重新跟。
 */
export function ArrivingText({ text, body, bodyEmpty, onPress, scrollRegionRef }: {
  text: string
  body: Editor | null
  bodyEmpty: boolean
  /** 点在这段字上：它还不能改，写完这一块就没了，键盘不能留在这儿。 */
  onPress: () => void
  scrollRegionRef: React.RefObject<HTMLElement | null>
}): JSX.Element {
  const { scrollRef, contentRef, stopScroll } = useStickToBottom({ initial: 'instant', resize: 'instant' })
  React.useLayoutEffect(() => {
    scrollRef(scrollRegionRef.current)
    return () => { scrollRef(null) }
  }, [scrollRef, scrollRegionRef])
  React.useEffect(() => {
    // 模型写进正文的不发 update（useNomiRichTextEditor），来这里的只有创作者自己打的。
    body?.on('update', stopScroll)
    return () => { body?.off('update', stopScroll) }
  }, [body, stopScroll])
  return (
    <div
      ref={contentRef}
      data-text-writing
      data-streaming="true"
      onMouseDown={onPress}
      className={cn(
        '[&_.ProseMirror]:!whitespace-break-spaces [&_.ProseMirror]:!pt-0 [&_.ProseMirror]:!text-nomi-ink-60',
        // 正文底下留白 12px；正文还空着时，连它那一行也让出来。
        bodyEmpty ? '-mt-8' : '-mt-3',
      )}
    >
      {text ? <ArrivingBody text={text} /> : null}
    </div>
  )
}

/** 整篇复制进剪贴板：带格式的一份（贴回节点、文稿时表格、待办、高亮都在）和纯文字的一份。 */
async function copyWithFormat({ view }: Editor): Promise<boolean> {
  const { dom, text } = view.serializeForClipboard(view.state.doc.slice(0, view.state.doc.content.size))
  try {
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([dom.innerHTML], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' }),
    })])
    return true
  } catch {
    return false /* read-only env */
  }
}

/** 「看结果」点开的那一块：没进正文的字，能选、能整篇复制。 */
export function WrittenResult({ text, anchorRef, onClose }: {
  text: string
  anchorRef: React.RefObject<HTMLElement | null>
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const editor = useReadOnlyText(text)
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), 1200)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <AnchoredPopover anchorRef={anchorRef} align="end" onClose={onClose}>
      <div
        data-text-written-result
        // 点了字，键盘就在这一块里；退格、删除键到这儿为止，不会把底下那张卡删掉。
        tabIndex={-1}
        onKeyDown={(event) => { if (event.key === 'Backspace' || event.key === 'Delete') event.stopPropagation() }}
        className="flex w-64 flex-col gap-2 rounded-nomi border border-nomi-line bg-nomi-paper p-3 shadow-nomi-lg outline-none"
      >
        <div data-streaming="true" className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'max-h-40 select-text overflow-auto', TEXT_BODY_CLASS_NAME, '[&_.ProseMirror]:!p-0')}>
          <EditorContent editor={editor} />
        </div>
        <div className="flex justify-end">
          {editor ? (
            <WorkbenchButton variant="text" size="sm" iconTier="corner" data-text-written-copy className={QUIET_BUTTON} onClick={() => { void copyWithFormat(editor).then(setCopied) }}>
              <IconCopy aria-hidden="true" />
              {copied ? t('generationCommon.error.copied') : t('generationCommon.textDocument.copy')}
            </WorkbenchButton>
          ) : null}
        </div>
      </div>
    </AnchoredPopover>
  )
}

/** 节点底部那一行：没换进正文的原因，和「看结果」。 */
export function KeptWriting({ writing }: { writing: TextWriting }): JSX.Element {
  const { t } = useTranslation()
  const buttonRef = React.useRef<HTMLButtonElement>(null)
  const [open, setOpen] = React.useState(false)
  const kept = typeof writing.into === 'object'
    ? (writing.done ? 'generationCommon.textDocument.editedSelection' : 'generationCommon.textDocument.unfinishedSelection')
    : (writing.done ? 'generationCommon.textDocument.edited' : 'generationCommon.textDocument.unfinished')
  return (
    <>
      <span>{t(kept)}</span>
      <WorkbenchButton
        ref={buttonRef}
        variant="text"
        size="sm"
        data-text-see-result
        aria-expanded={open}
        className={QUIET_BUTTON}
        onClick={(event) => { event.stopPropagation(); setOpen((value) => !value) }}
      >
        {t('generationCommon.textDocument.seeResult')}
      </WorkbenchButton>
      {open ? <WrittenResult text={writing.text} anchorRef={buttonRef} onClose={() => setOpen(false)} /> : null}
    </>
  )
}
