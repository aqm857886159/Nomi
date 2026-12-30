import React from 'react'
import type { Editor } from '@tiptap/react'
import { isEditorReady } from '../common/useNomiRichTextEditor'

const headings = 'h1,h2,h3'
const topInset = 24
const columnWidth = 740 + 2 * 32
const railWidth = 170
type Heading = { node: HTMLElement; text: string; depth: number }
const emptyOutline: { items: Heading[]; anchors: HTMLElement[] } = { items: [], anchors: [] }

function changesStructure(record: MutationRecord): boolean {
  if (record.type !== 'childList') return false
  return [...record.addedNodes, ...record.removedNodes].some(node =>
    node instanceof Element && (node.matches(headings) || node.querySelector(headings)))
}

// Tiptap 的标题 DOM 是只读索引。跳转不写锚点属性、不移动插入点、不产生撤销记录。
export function useWritingOutline(editor: Editor | null, scrollRef: React.RefObject<HTMLElement | null>, assistantOpen: boolean) {
  const [{ items, anchors }, setOutline] = React.useState(emptyOutline)
  const [current, setCurrent] = React.useState(0)
  const [room, setRoom] = React.useState(false)

  React.useLayoutEffect(() => {
    if (!isEditorReady(editor)) {
      setOutline(emptyOutline)
      return
    }
    const dom = editor.view.dom
    const refresh = () => {
      const nodes = dom.querySelectorAll<HTMLElement>(headings)
      setOutline(nodes.length < 3 ? emptyOutline : {
        anchors: Array.from(nodes),
        items: Array.from(nodes, node => ({ node, text: node.textContent.trim(), depth: Number(node.tagName[1]) })),
      })
    }
    refresh()
    const observer = new MutationObserver(records => {
      if (records.some(changesStructure)) {
        refresh()
        return
      }
      // 只改标题内的文字时复用锚点。正文打字和输入法组合不遍历整篇。
      const edited = new Set<Element>()
      for (const { target } of records) {
        const parent = target instanceof Element ? target : target.parentElement
        const heading = parent?.closest(headings)
        if (heading) edited.add(heading)
      }
      if (edited.size) setOutline(previous => ({
        ...previous,
        items: previous.items.map(item =>
          edited.has(item.node) ? { ...item, text: item.node.textContent.trim() } : item),
      }))
    })
    observer.observe(dom, { childList: true, characterData: true, subtree: true })
    return () => observer.disconnect()
  }, [editor])

  React.useLayoutEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || !anchors.length || !isEditorReady(editor)) return
    let frame = 0
    const locate = () => {
      frame = 0
      const viewport = scroll.getBoundingClientRect()
      const atEnd = scroll.scrollTop > 0 && scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1
      const line = viewport.top + (atEnd ? viewport.height / 2 : topInset) + 1
      let lo = 0
      let hi = anchors.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (anchors[mid].getBoundingClientRect().top <= line) lo = mid + 1
        else hi = mid
      }
      setCurrent(Math.max(0, lo - 1))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(locate) }
    const resize = () => {
      setRoom(scroll.clientWidth >= columnWidth + 2 * railWidth)
      locate()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(scroll)
    observer.observe(editor.view.dom)
    scroll.addEventListener('scroll', schedule, { passive: true })
    return () => {
      observer.disconnect()
      scroll.removeEventListener('scroll', schedule)
      cancelAnimationFrame(frame)
    }
  }, [anchors, editor, scrollRef])

  React.useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || !isEditorReady(editor)) return
    const view = editor.view
    let frame = 0
    const followTail = () => {
      if (frame || !view.hasFocus() || view.composing) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (editor.isDestroyed || view.composing || !view.hasFocus()) return
        const { selection, doc } = editor.state
        if (!selection.empty || selection.to < doc.content.size - selection.$to.depth) return
        const bottom = view.coordsAtPos(selection.to).bottom
        const viewport = scroll.getBoundingClientRect()
        if (bottom > viewport.top + viewport.height / 2) scroll.scrollTop += Math.ceil(bottom - viewport.top - viewport.height / 2)
      })
    }
    editor.on('update', followTail)
    view.dom.addEventListener('compositionend', followTail)
    return () => {
      editor.off('update', followTail)
      view.dom.removeEventListener('compositionend', followTail)
      cancelAnimationFrame(frame)
    }
  }, [editor, scrollRef])

  function jump(index: number) {
    const scroll = scrollRef.current
    const target = items[index]?.node
    if (!scroll || !target?.isConnected) return
    scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - topInset
    setCurrent(index)
  }
  return { items: isEditorReady(editor) ? items : [], current, jump, expanded: !assistantOpen && room }
}

export type WritingOutline = ReturnType<typeof useWritingOutline>
