// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import OverlaySelectionBox from './OverlaySelectionBox'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

it('舞台偏移 (400, 120) 时，左上角向外拖动持续放大', () => {
  const host = document.body.appendChild(document.createElement('div'))
  host.dataset.workspaceInputActive = 'true'
  const root = createRoot(host)
  const scales: number[] = []
  try {
    act(() => root.render(
      <OverlaySelectionBox centerNorm={{ x: 0.5, y: 0.5 }} stageWidth={400} stageHeight={200}
        scale={1} onTransform={({ scale }) => scales.push(scale!)} onSnapGuides={() => {}}>
        text
      </OverlaySelectionBox>,
    ))
    const box = host.firstElementChild!
    vi.spyOn(box, 'getBoundingClientRect').mockReturnValue(new DOMRect(550, 195, 100, 50))
    const drag = (type: string, x: number, y: number) => {
      const target = type === 'pointerdown' ? box.querySelector('[data-handle="nw"]')! : window
      act(() => { target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })) })
    }
    drag('pointerdown', 550, 195)
    drag('pointermove', 540, 190)
    drag('pointermove', 520, 180)
    drag('pointerup', 520, 180)
    expect(scales[0]).toBeCloseTo(1.2)
    expect(scales[1]).toBeCloseTo(1.6)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
