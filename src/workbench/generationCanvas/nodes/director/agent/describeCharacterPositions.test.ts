import { describe, expect, it } from 'vitest'
import type { DirectorObject, DirectorScene } from '../model/directorTypes'
import { describeCharacterPositions } from './describeCharacterPositions'

function character(id: string, name: string, position: { x: number; y: number; z: number }, extra: Partial<DirectorObject> = {}): DirectorObject {
  return {
    id,
    name,
    type: 'character',
    position,
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    visible: true,
    locked: false,
    ...extra,
  }
}

const frontCamera = { position: { x: 0, y: 1.5, z: 5 }, yaw: 180, pitch: 0, roll: 0, fov: 50 }

function makeScene(objects: DirectorObject[], visible = true): Pick<DirectorScene, 'objects' | 'visible'> {
  return { visible, objects }
}

describe('describeCharacterPositions', () => {
  it('returns empty string for 0 characters, hidden scene, or missing camera', () => {
    expect(describeCharacterPositions({ scene: makeScene([]), camera: frontCamera, locale: 'zh' })).toBe('')
    expect(describeCharacterPositions({ scene: makeScene([character('a', 'Alice', { x: 0, y: 0, z: 0 })], false), camera: frontCamera, locale: 'en' })).toBe('')
    expect(describeCharacterPositions({ scene: makeScene([character('a', 'Alice', { x: 0, y: 0, z: 0 })]), camera: null, locale: 'zh' })).toBe('')
  })

  it('describes a single character position in zh and en', () => {
    const scene = makeScene([character('a', '林小雨', { x: -1.5, y: 0, z: 0 })])
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'zh' })).toBe('林小雨（画面左侧）')
    expect(describeCharacterPositions({ scene: makeScene([character('a', 'Alice', { x: 0, y: 0, z: 0 })]), camera: frontCamera, locale: 'en' })).toBe('Alice (center of frame)')
  })

  it('orders 2+ characters left to right from the camera perspective and adds depth cues when spread', () => {
    const scene = makeScene([
      character('b', 'Bob', { x: 1.6, y: 0, z: -2 }),
      character('a', 'Alice', { x: -1.6, y: 0, z: 1.5 }),
    ])
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'en' }))
      .toBe('Left to right in frame: Alice (left, closer), Bob (right, farther)')
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'zh' }))
      .toBe('画面从左到右：Alice（左侧，较近）、Bob（右侧，较远）')
  })

  it('omits depth cues when characters are at similar camera distance', () => {
    const scene = makeScene([
      character('b', '小红', { x: 1.5, y: 0, z: 0 }),
      character('a', '小明', { x: -1.5, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'zh' }))
      .toBe('画面从左到右：小明（左侧）、小红（右侧）')
  })

  it('skips hidden ancestors, auxiliary characters, non-characters, and characters behind the camera', () => {
    const hiddenGroup: DirectorObject = {
      id: 'g-hidden', name: 'Hidden', type: 'group',
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
      visible: false, locked: false,
    }
    const prop: DirectorObject = {
      id: 'p1', name: 'Chair', type: 'cube',
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
      visible: true, locked: false,
    }
    const scene = makeScene([
      hiddenGroup,
      prop,
      character('nested-hidden', 'Ghost', { x: -1, y: 0, z: 0 }, { parentId: 'g-hidden' }),
      character('aux', 'Helper', { x: 1, y: 0, z: 0 }, { isAuxiliary: true }),
      character('behind', 'Behind', { x: 0, y: 0, z: 10 }),
      character('ok', 'Hero', { x: 1.8, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'en' })).toBe('Hero (right of frame)')
  })

  it('prefers captured world subjectPositions over raw local position', () => {
    const scene = makeScene([
      character('a', 'Alice', { x: 2, y: 0, z: 0 }),
      character('b', 'Bob', { x: -2, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({
      scene,
      camera: frontCamera,
      subjectPositions: { a: { x: -1.8, y: 0, z: 0 }, b: { x: 1.8, y: 0, z: 0 } },
      locale: 'en',
    })).toBe('Left to right in frame: Alice (left), Bob (right)')
  })
})
