// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { referenceFailure } from '../../../../../electron/shared/referenceFailure'
import { TooltipProvider } from '../../../../design'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { ShotRowExec } from '../exec/storyboardRowStatus'
import StoryboardShotRow from './StoryboardShotRow'

vi.mock('./ShotComposerBar', () => ({ default: () => null }))
vi.mock('./StoryboardShotFrame', () => ({ default: () => null }))
const lost = 'nomi-local://asset/p/assets/gone.preview.jpg'
const kept = 'nomi-local://asset/p/assets/kept.png'
let root: ReturnType<typeof createRoot>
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

/** 挂一行认不回 `lost` 那张参考而失败了的分镜行；返回读当前方案的口。 */
async function mountLost(referenceBindings: Record<string, Array<{ url: string; kind: 'image' }>>): Promise<() => PlanShot> {
  let shot = { index: 1, shotId: 's1', durationSec: 5, anchorIds: [], prompt: '雨夜巷口', referenceBindings } as unknown as PlanShot
  const errorMessage = referenceFailure({ address: lost, message: name => name }).message
  await act(async () => {
    root.render(<MantineProvider env="test"><TooltipProvider><StoryboardShotRow
      shot={shot} aspect="16:9" anchors={[]} frameBox={{ width: 240, height: 135 }}
      exec={{ status: 'failed', missingSlots: [], changedRefs: [], errorMessage } as unknown as ShotRowExec}
      promptSource={{ id: 's1', getSnapshot: () => shot.prompt, subscribe: () => () => {} }}
      onUpdate={(edit) => { shot = { ...shot, ...edit(shot) }; return shot }} onChangeAspect={() => {}} onRemove={() => {}}
      onKeyboardMove={() => {}} onKeyboardFocus={() => {}} onGenerate={() => {}}
    /></TooltipProvider></MantineProvider>)
  })
  return () => shot
}
const removeButton = () => [...document.querySelectorAll('button')].find(b => /去掉这张|Remove$/.test(b.textContent ?? ''))
const usualActions = () => document.querySelector('[data-storyboard-failure-actions]')

it('分镜行点「去掉这张」：两个格子里认不回的那张都拿掉，别的留着', async () => {
  const shot = await mountLost({ first_frame: [{ url: lost, kind: 'image' }], image_urls: [{ url: kept, kind: 'image' }, { url: lost, kind: 'image' }] })
  expect(removeButton(), document.body.textContent ?? '').toBeTruthy()
  expect(usualActions()).toBeNull()
  await act(async () => { removeButton()!.click() })
  expect(JSON.stringify(shot().referenceBindings)).not.toContain('gone')
  expect(JSON.stringify(shot().referenceBindings)).toContain('kept')
})

it('认不回的那张不在这一镜的绑定里（锚定卡带来的）：不给点了没用的键，原来的按钮照给', async () => {
  await mountLost({ image_urls: [{ url: kept, kind: 'image' }] })
  expect(removeButton()).toBeUndefined()
  expect(usualActions()).toBeTruthy()
})
