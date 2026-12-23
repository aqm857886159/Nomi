// @vitest-environment jsdom
import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { EditorView } from '@tiptap/pm/view'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import '../../i18n'
import { AssetPreviewDialog } from './AssetPreviewDialog'

it('分镜 @ 胶囊打开全屏预览后，Escape 关闭预览，不再落给 ProseMirror', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const schema = new Schema({ nodes: { doc: { content: 'text*' }, text: {} } })
  const editor = new EditorView(document.body, { state: EditorState.create({ schema }) })
  const onClose = vi.fn(() => root.render(null))
  const pressEscape = () => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true })
    act(() => { document.activeElement!.dispatchEvent(event) })
    return event
  }
  try {
    editor.focus()
    expect(document.activeElement).toBe(editor.dom)
    expect(pressEscape().defaultPrevented).toBe(true)
    const editorKey = vi.fn()
    editor.dom.addEventListener('keydown', editorKey)
    act(() => root.render(<AssetPreviewDialog
      asset={{ id: 'hero', kind: 'image', name: '林薇', renderUrl: 'nomi-local://hero.png', source: 'canvas', origin: { source: 'canvas', nodeId: 'hero' } }}
      onClose={onClose}
    />))
    expect(document.activeElement).toBe(document.querySelector('[data-asset-preview-dialog] button'))
    expect(pressEscape().defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledOnce()
    expect(document.querySelector('[data-asset-preview-dialog]')).toBeNull()
    expect(editorKey).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    editor.destroy()
    host.remove()
    vi.unstubAllGlobals()
  }
})
