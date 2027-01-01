// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../../../design'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { ShotRowExec } from '../exec/storyboardRowStatus'
import StoryboardShotRow from './StoryboardShotRow'

vi.mock('./ShotComposerBar', () => ({ default: () => null }))
vi.mock('./StoryboardShotFrame', () => ({ default: () => null }))
vi.mock('./StoryboardFrameActions', () => ({ default: () => null }))

const shot: PlanShot = { index: 1, shotId: 's1', durationSec: 5, anchorIds: [], prompt: '雨夜巷口' }
const onMove = vi.fn()
const onFocus = vi.fn()
const onGenerate = vi.fn()
let root: ReturnType<typeof createRoot>

async function mount(exec?: ShotRowExec): Promise<{ row: HTMLElement; box: HTMLElement }> {
  await act(async () => {
    root.render(<MantineProvider env="test"><TooltipProvider><StoryboardShotRow
      shot={shot} aspect="16:9" anchors={[]} frameBox={{ width: 240, height: 135 }} exec={exec}
      promptSource={{ id: 's1', getSnapshot: () => shot.prompt, subscribe: () => () => {} }}
      onUpdate={() => shot} onChangeAspect={() => {}} onRemove={() => {}}
      onKeyboardMove={onMove} onKeyboardFocus={onFocus} onGenerate={onGenerate}
    /></TooltipProvider></MantineProvider>)
  })
  await act(async () => { await vi.waitFor(() => expect(document.querySelector('.ProseMirror')).toBeTruthy()) })
  return { row: document.querySelector<HTMLElement>('[data-storyboard-row]')!, box: document.querySelector<HTMLElement>('.ProseMirror')! }
}
const press = async (target: HTMLElement, key: string, init: KeyboardEventInit = {}) => act(async () => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
})

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('分镜行快捷键', () => {
  it('提示词框里按上下键（含 Alt）不跳到别的镜头、不改顺序；焦点在行上照旧', async () => {
    const { row, box } = await mount()
    await press(box, 'ArrowDown')
    await press(box, 'ArrowUp', { altKey: true })
    expect(onFocus).not.toHaveBeenCalled()
    expect(onMove).not.toHaveBeenCalled()
    await press(row, 'ArrowDown')
    await press(row, 'ArrowUp', { altKey: true })
    expect(onFocus).toHaveBeenCalledWith(1)
    expect(onMove).toHaveBeenCalledWith(-1)
  })

  it('锁定的镜头按 ⌘/Ctrl+回车开不出生成', async () => {
    const { row } = await mount({ status: 'locked', missingSlots: [], changedRefs: [] } as unknown as ShotRowExec)
    await press(row, 'Enter', { metaKey: true })
    await press(row, 'Enter', { ctrlKey: true })
    expect(onGenerate).not.toHaveBeenCalled()
  })

  it('Windows 的 Ctrl+回车和 Mac 的 ⌘+回车一样能开生成（框里也行）', async () => {
    const { box } = await mount()
    const before = box.innerHTML
    await press(box, 'Enter', { ctrlKey: true })
    expect(onGenerate).toHaveBeenCalledTimes(1)
    expect(box.innerHTML).toBe(before) // 这个键归行，编辑器不许顺手插一个换行
  })
})
