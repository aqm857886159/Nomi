// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { TimelineGenerationFeedback } from './TimelineGenerationFeedback'
import { createTimelineViewport, TimelineViewportContext } from './timelineViewport'

// 正在生成的那一段写到哪了：服务商报了数才写数，没报就不编；窄下去字让位，读屏始终听得到整句。

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

/** 画出来再从屏幕上读：看得见的字、读屏听到的字、转没转圈、进度条多宽。 */
function draw(width: number, percent: number | undefined, seen = { left: 0, width: 10_000 }) {
  const viewport = createTimelineViewport()
  viewport.update(seen.left, seen.width)
  const text = percent === undefined ? '排队中' : `生成中 ${percent}%`
  act(() => root.render(
    <TimelineViewportContext.Provider value={viewport}>
      <TimelineGenerationFeedback text={text} percent={percent} left={0} width={width} top={20} height={44} />
    </TimelineViewportContext.Provider>,
  ))
  const chip = host.querySelector<HTMLElement>('[data-timeline-generation-feedback]')!
  const spoken = chip.className.includes('sr-only')
  const words = [...chip.querySelectorAll('span')].filter((part) => part.children.length === 0 && part.textContent)
  return {
    written: spoken ? '' : words.filter((part) => !part.className.includes('sr-only')).map((part) => part.textContent).join(''),
    heard: words.filter((part) => part.getAttribute('aria-hidden') !== 'true').map((part) => part.textContent).join(''),
    bar: host.querySelector<HTMLElement>('[data-timeline-generation-progress] > span')?.style.width ?? '',
  }
}

it.each([
  [200, 46, '生成中 46%'],
  [44, 46, '46%'],
  [20, 46, ''],
  [6, 46, ''],
  [200, undefined, '排队中'],
  [30, undefined, ''],
])('%i 宽、报的数是 %s → 写「%s」', (width, percent, written) => {
  const text = percent === undefined ? '排队中' : `生成中 ${percent}%`
  expect(draw(width, percent)).toEqual({ written, heard: text, bar: percent === undefined ? '' : `${percent}%` })
})

it('这一段大半滚出了屏幕：按看得见的那截来写', () => {
  expect(draw(400, 46, { left: 360, width: 800 }).written).toBe('46%')
})
