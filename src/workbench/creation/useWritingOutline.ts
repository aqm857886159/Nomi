import React from 'react'
import type { Editor } from '@tiptap/react'
import { isEditorReady } from '../common/useNomiRichTextEditor'

const headings = 'h1,h2,h3'
const topInset = 24
const columnWidth = 740 + 2 * 32
const railWidth = 170

function changesStructure(record: MutationRecord): boolean {
  if (record.type !== 'childList') return false
  return [...record.addedNodes, ...record.removedNodes].some(node =>
    node instanceof Element && (node.matches(headings) || node.querySelector(headings)))
}

// Tiptap 的标题 DOM 是只读索引。跳转不写锚点属性、不移动插入点、不产生撤销记录。
export function useWritingOutline(editor: Editor | null, scrollRef: React.RefObject<HTMLElement | null>, assistantOpen: boolean) {
  const [items, setItems] = React.useState<{ node: HTMLElement; text: string; depth: number }[]>([])
  const [current, setCurrent] = React.useState(0)
  const [room, setRoom] = React.useState(false)

  React.useLayoutEffect(() => {
    if (!isEditorReady(editor)) return
    const dom = editor.view.dom
    const refresh = () => {
      const nodes = dom.querySelectorAll<HTMLElement>(headings)
      setItems(nodes.length < 3 ? [] : Array.from(nodes, node => ({
        node, text: node.textContent.trim(), depth: Number(node.tagName[1]),
      })))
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
      if (edited.size) setItems(previous => previous.map(item =>
        edited.has(item.node) ? { ...item, text: item.node.textContent.trim() } : item))
    })
    observer.observe(dom, { childList: true, characterData: true, subtree: true })
    return () => observer.disconnect()
  }, [editor])

  React.useLayoutEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || !items.length) return
    let frame = 0
    const locate = () => {
      frame = 0
      const viewport = scroll.getBoundingClientRect()
      const atEnd = scroll.scrollTop > 0 && scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1
      const line = viewport.top + (atEnd ? viewport.height / 2 : topInset) + 1
      let lo = 0
      let hi = items.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (items[mid].node.getBoundingClientRect().top <= line) lo = mid + 1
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
    scroll.addEventListener('scroll', schedule, { passive: true })
    return () => {
      observer.disconnect()
      scroll.removeEventListener('scroll', schedule)
      cancelAnimationFrame(frame)
    }
  }, [items, scrollRef])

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
  return { items: editor ? items : [], current, jump, expanded: !assistantOpen && room }
}

export type WritingOutline = ReturnType<typeof useWritingOutline>
