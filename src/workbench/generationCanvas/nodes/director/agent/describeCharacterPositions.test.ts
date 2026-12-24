import { describe, expect, it } from 'vitest'
import type { DirectorObject, DirectorScene } from '../model/directorTypes'
import { describeCapturedFramePositions, describeCharacterPositions, isDefaultCharacterName } from './describeCharacterPositions'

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
const rearCamera = { position: { x: 0, y: 1.5, z: -5 }, yaw: 0, pitch: 0, roll: 0, fov: 50 }

function makeScene(objects: DirectorObject[], visible = true): Pick<DirectorScene, 'objects' | 'visible'> {
  return { visible, objects }
}

describe('isDefaultCharacterName', () => {
  it('detects built-in default character and mannequin names', () => {
    for (const name of ['角色 1', '角色1', '角色A', '角色 A', 'Character 1', 'Character1', 'Character A', '人偶 1', 'Mannequin 2']) {
      expect(isDefaultCharacterName(name)).toBe(true)
    }
    for (const name of ['林小雨', '陈默', 'Alice', 'Bob', 'Hero', 'Character Alice']) {
      expect(isDefaultCharacterName(name)).toBe(false)
    }
  })
})

describe('describeCharacterPositions', () => {
  it('returns empty string for 0 characters, 1 character, hidden scene, or missing camera', () => {
    expect(describeCharacterPositions({ scene: makeScene([]), camera: frontCamera, locale: 'zh' })).toBe('')
    expect(describeCharacterPositions({ scene: makeScene([character('a', '林小雨', { x: -1.5, y: 0, z: 0 })]), camera: frontCamera, locale: 'zh' })).toBe('')
    expect(describeCharacterPositions({ scene: makeScene([character('a', 'Alice', { x: 0, y: 0, z: 0 })]), camera: frontCamera, locale: 'en' })).toBe('')
    expect(describeCharacterPositions({ scene: makeScene([character('a', 'Alice', { x: -1, y: 0, z: 0 }), character('b', 'Bob', { x: 1, y: 0, z: 0 })], false), camera: frontCamera, locale: 'en' })).toBe('')
    expect(describeCharacterPositions({ scene: makeScene([character('a', 'Alice', { x: -1, y: 0, z: 0 }), character('b', 'Bob', { x: 1, y: 0, z: 0 })]), camera: null, locale: 'zh' })).toBe('')
  })

  it('omits default/unnamed mannequin names and skips the whole line if fewer than 2 named characters remain', () => {
    const onlyDefaults = makeScene([
      character('a', '角色 1', { x: -1.5, y: 0, z: 0 }),
      character('b', 'Character 2', { x: 1.5, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene: onlyDefaults, camera: frontCamera, locale: 'zh' })).toBe('')
    const oneNamedOneDefault = makeScene([
      character('a', '林小雨', { x: -1.5, y: 0, z: 0 }),
      character('b', '角色 1', { x: 1.5, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene: oneNamedOneDefault, camera: frontCamera, locale: 'zh' })).toBe('')
    const twoNamedOneDefault = makeScene([
      character('a', '林小雨', { x: -1.5, y: 0, z: 0 }),
      character('u', '人偶 1', { x: 0, y: 0, z: 0 }),
      character('b', '陈默', { x: 1.5, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene: twoNamedOneDefault, camera: frontCamera, locale: 'zh' }))
      .toBe('画面从左到右：林小雨（左侧）、陈默（右侧）')
  })

  it('orders 2+ characters left to right from the camera perspective and supports openingFrame phrasing', () => {
    const scene = makeScene([
      character('b', 'Bob', { x: 1.6, y: 0, z: -2 }),
      character('a', 'Alice', { x: -1.6, y: 0, z: 1.5 }),
    ])
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'en' }))
      .toBe('Left to right in frame: Alice (left, closer), Bob (right, farther)')
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'zh' }))
      .toBe('画面从左到右：Alice（左侧，较近）、Bob（右侧，较远）')
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'en', openingFrame: true }))
      .toBe('In the opening frame, left to right: Alice (left, closer), Bob (right, farther)')
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'zh', openingFrame: true }))
      .toBe('开头画面里，从左到右：Alice（左侧，较近）、Bob（右侧，较远）')
  })

  it('flips left-to-right order when the camera is rotated to face from the opposite side', () => {
    const scene = makeScene([
      character('a', 'Alice', { x: -1.6, y: 0, z: 0 }),
      character('b', 'Bob', { x: 1.6, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'en', openingFrame: true }))
      .toBe('In the opening frame, left to right: Alice (left), Bob (right)')
    expect(describeCharacterPositions({ scene, camera: rearCamera, locale: 'en', openingFrame: true }))
      .toBe('In the opening frame, left to right: Bob (left), Alice (right)')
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
      character('ok1', 'Alice', { x: -1.8, y: 0, z: 0 }),
      character('ok2', 'Hero', { x: 1.8, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'en' }))
      .toBe('Left to right in frame: Alice (left), Hero (right)')
  })

  it('preserves character names containing interpolation braces verbatim', () => {
    const scene = makeScene([
      character('a', '{{cues}}', { x: -1.6, y: 0, z: 0 }),
      character('b', '{{items}}', { x: 1.6, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'en' }))
      .toBe('Left to right in frame: {{cues}} (left), {{items}} (right)')
    expect(describeCharacterPositions({ scene, camera: frontCamera, locale: 'zh' }))
      .toBe('画面从左到右：{{cues}}（左侧）、{{items}}（右侧）')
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

  it('excludes off-screen characters outside viewport NDC bounds (X/Y beyond [-1, 1])', () => {
    const offRight = makeScene([
      character('a', 'Alice', { x: -1.5, y: 0, z: 0 }),
      character('b', 'Bob', { x: 40, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene: offRight, camera: frontCamera, locale: 'en', openingFrame: true })).toBe('')

    const offLeft = makeScene([
      character('a', 'Alice', { x: -40, y: 0, z: 0 }),
      character('b', 'Bob', { x: 1.5, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene: offLeft, camera: frontCamera, locale: 'en', openingFrame: true })).toBe('')

    const offVerticalAndTwoInFrame = makeScene([
      character('high', 'Sky', { x: 0, y: 20, z: 0 }),
      character('low', 'Floor', { x: 0, y: -20, z: 0 }),
      character('a', 'Alice', { x: -1.5, y: 0, z: 0 }),
      character('b', 'Bob', { x: 1.5, y: 0, z: 0 }),
    ])
    expect(describeCharacterPositions({ scene: offVerticalAndTwoInFrame, camera: frontCamera, locale: 'en', openingFrame: true }))
      .toBe('In the opening frame, left to right: Alice (left), Bob (right)')
  })

  it('returns empty string for black opening frames even when a camera readback is present', () => {
    const scene = makeScene([
      character('a', 'Alice', { x: -1.5, y: 0, z: 0 }),
      character('b', 'Bob', { x: 1.5, y: 0, z: 0 }),
    ])
    expect(describeCapturedFramePositions({
      scene,
      readback: { cameraId: 'black', camera: frontCamera, subjectPositions: {} },
      locale: 'en',
      openingFrame: true,
    })).toBe('')
    expect(describeCapturedFramePositions({
      scene,
      readback: { cameraId: null, camera: frontCamera, subjectPositions: {} },
      locale: 'en',
      openingFrame: true,
    })).toBe('')
    expect(describeCapturedFramePositions({
      scene,
      readback: { cameraId: 'cam-1', camera: frontCamera, subjectPositions: {} },
      locale: 'en',
      openingFrame: true,
    })).toBe('In the opening frame, left to right: Alice (left), Bob (right)')
  })
})
