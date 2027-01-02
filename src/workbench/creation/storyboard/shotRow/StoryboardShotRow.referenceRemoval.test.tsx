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
vi.mock('./StoryboardFrameActions', () => ({ default: () => null }))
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

it('分镜行点「去掉这张」：两个格子里认不回的那张都拿掉，别的留着', async () => {
  let shot = { index: 1, shotId: 's1', durationSec: 5, anchorIds: [], prompt: '雨夜巷口',
    referenceBindings: { first_frame: [{ url: lost, kind: 'image' }], image_urls: [{ url: kept, kind: 'image' }, { url: lost, kind: 'image' }] } } as unknown as PlanShot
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
  const button = [...document.querySelectorAll('button')].find(b => /去掉这张|Remove$/.test(b.textContent ?? ''))
  expect(button, document.body.textContent ?? '').toBeTruthy()
  await act(async () => { button!.click() })
  expect(JSON.stringify(shot.referenceBindings)).not.toContain('gone')
  expect(JSON.stringify(shot.referenceBindings)).toContain('kept')
})
