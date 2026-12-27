// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Editor } from '@tiptap/react'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import i18n from '../../../../i18n'
import { TooltipProvider } from '../../../../design'
import { encodeMention } from '../../../assets/promptMentions'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import StoryboardShotRow from './StoryboardShotRow'

vi.mock('./ShotComposerBar', () => ({ default: () => null }))
vi.mock('./StoryboardShotFrame', () => ({ default: () => null }))
vi.mock('./StoryboardFrameActions', () => ({ default: () => null }))

it('参考加号和 Esc 不碰正文、原选区或历史，确认当前参考才在选区末端插入一次', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const url = 'nomi-local://asset/a.png'
  const prompt = '夜中近景@尾'
  let shot: PlanShot = { index: 1, shotId: 's1', durationSec: 5, anchorIds: ['a'], prompt,
    referenceBindings: { image_ref: [{ url, anchorId: 'a', name: '猫' }] } }
  const writes: string[] = []
  const open = async () => act(async () => {
    const button = document.querySelector<HTMLButtonElement>('[data-storyboard-ref-add="mention"] button')!
    button.focus()
    button.click()
  })
  const option = () => document.querySelector<HTMLButtonElement>('[data-mention-item="current:a"]')
  try {
    await i18n.changeLanguage('zh-CN')
    await act(async () => {
      root.render(<MantineProvider env="test"><TooltipProvider><StoryboardShotRow
        shot={shot} aspect="16:9" anchors={[]} frameBox={{ width: 240, height: 135 }}
        promptSource={{ id: 's1', getSnapshot: () => shot.prompt, subscribe: () => () => {} }}
        currentRefUrls={[url]}
        mentionSearch={query => '猫'.includes(query) ? [{ key: 'current:a', label: '猫', url, group: 'current', kind: 'image' }] : []}
        onMentionSelect={() => 1}
        onUpdate={edit => {
          const patch = edit(shot)
          if (Object.keys(patch).length) {
            shot = { ...shot, ...patch }
            writes.push(shot.prompt)
          }
          return shot
        }} onChangeAspect={() => {}} onRemove={() => {}}
      /></TooltipProvider></MantineProvider>)
    })
    const editor = (document.querySelector('.ProseMirror') as HTMLElement & { editor: Editor }).editor
    await act(async () => { await vi.waitFor(() => expect(editor?.isInitialized).toBe(true)) })
    await act(async () => { editor.commands.setTextSelection({ from: 2, to: 5 }); editor.view.focus() })
    const original = editor.state
    await open()
    expect(writes).toEqual([])
    expect(option()).toBeTruthy()
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(option()).toBeNull()
    expect(editor.state.doc).toBe(original.doc)
    expect(editor.state.selection.eq(original.selection)).toBe(true)
    expect(editor.can().undo()).toBe(false)
    expect(writes).toEqual([])
    await open()
    await act(async () => { option()!.click() })
    expect(writes).toEqual(['夜中近景' + encodeMention(url) + '@尾'])
    expect(shot.referenceBindings?.image_ref).toHaveLength(1)
  } finally {
    await act(async () => root.unmount())
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
