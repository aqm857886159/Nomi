// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { contactSheetReady, missingPictures } from './labSuspenseProbe'
import { findLabScreen, findLabState } from './labScreens'

it('defaults only absent ids', () => {
  const screen = findLabScreen(null)
  expect(findLabState(screen, null)).toBeNull()
  for (const id of ['', 'missing-id']) {
    expect(() => findLabScreen(id)).toThrow(/screen/)
    expect(() => findLabState(screen, id)).toThrow(/state/)
  }
})

it('requires decoded images and a ready frame for each state, propagating failures', async () => {
  const image = new Image()
  document.body.append(image)
  expect(await missingPictures()).toHaveLength(1)
  Object.defineProperty(image, 'naturalWidth', { value: 1 })
  expect(await missingPictures()).toEqual([])
  image.remove()
  const states = [{ id: 'a' }, { id: 'b' }]
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const frames = new Map([['a', frame]])
  Object.assign(frame.contentWindow!, { __designLabReady: true })
  expect(contactSheetReady(states, frames)).toBe(false)
  const other = document.createElement('iframe')
  document.body.append(other)
  frames.set('b', other)
  expect(contactSheetReady(states, frames)).toBe(false)
  Object.assign(other.contentWindow!, { __designLabReady: true })
  expect(contactSheetReady(states, frames)).toBe(true)
  Object.defineProperty(other.contentWindow!, '__designLabReady', { get() { throw new Error('broken') } })
  expect(() => contactSheetReady(states, frames)).toThrow(/b: .*broken/)
  frame.remove()
  other.remove()
})
