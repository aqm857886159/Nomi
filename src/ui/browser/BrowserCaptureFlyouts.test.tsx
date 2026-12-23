import { expect, it, vi } from 'vitest'
import { exitDurationMs, NOMI_DURATION_MS, usePrefersReducedMotion } from '../../design/motion'
import { BrowserCaptureFlyouts } from './BrowserCaptureFlyouts'

vi.mock('framer-motion', () => ({ AnimatePresence: 'div', motion: { div: 'div', span: 'span' } }))
vi.mock(import('../../design/motion'), async (original) => ({ ...await original(), usePrefersReducedMotion: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

it.each([false, true])('only morphs and pulses when allowed, then removes the capture (reduce=%s)', (reduce) => {
  vi.mocked(usePrefersReducedMotion).mockReturnValue(reduce)
  const removeCaptureFlyout = vi.fn()
  const sourceRect = { left: 10, top: 20, width: 180, height: 120 }
  const targetRect = { left: 300, top: 50, width: 96, height: 64 }
  const flyouts = BrowserCaptureFlyouts({
    captureFlyouts: [{ id: 'capture', url: 'capture.png', mediaType: 'image', sourceRect, targetRect }],
    removeCaptureFlyout,
    className: 'absolute',
  })
  const [capture] = flyouts.props.children
  const pulse = capture.props.children.find((child: React.ReactElement<{ animate?: unknown }> | false) => child && child.props.animate)
  if (reduce) {
    expect(capture.props.animate).toEqual({ opacity: 0 })
    expect(pulse).toBeUndefined()
  } else {
    expect(capture.props.animate.x).toEqual([sourceRect.left, sourceRect.left, targetRect.left])
    expect(pulse.props.animate.opacity).toEqual([0, 0.28, 0])
  }
  expect(capture.props.transition.duration).toBe(NOMI_DURATION_MS.morph / 1000)
  expect(capture.props.exit).toMatchObject({ opacity: 0, transition: { duration: exitDurationMs(NOMI_DURATION_MS.morph) / 1000 } })
  capture.props.onAnimationComplete()
  expect(removeCaptureFlyout).toHaveBeenCalledWith('capture')
})
