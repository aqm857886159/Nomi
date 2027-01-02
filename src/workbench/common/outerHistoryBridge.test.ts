// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { describe, expect, it, vi } from 'vitest'
import { outerHistoryBridge } from './useNomiRichTextEditor'

const pressUndo = (editor: Editor) => editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, metaKey: false, bubbles: true, cancelable: true }))

describe('光标在框里按撤销', () => {
  it('框里有没撤完的字先撤字；没有了这一下交给外层', () => {
    const host = { replay: vi.fn((run: () => void) => run()), undo: vi.fn(), redo: vi.fn() }
    const editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: [StarterKit, outerHistoryBridge(() => host)], content: '<p></p>' })
    pressUndo(editor)
    expect(host.undo).toHaveBeenCalledTimes(1) // 点完生成、框里什么也没打：这一下就要到画布
    editor.commands.insertContent('雨夜')
    pressUndo(editor)
    expect([editor.getText(), host.undo.mock.calls.length]).toEqual(['', 1])
    pressUndo(editor)
    expect(host.undo).toHaveBeenCalledTimes(2)
    editor.destroy()
  })
})
