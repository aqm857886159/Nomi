import React from 'react'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { createDirectorStore } from '../model/directorStore'
import { buildCameraFromPreset, CAMERA_PRESETS } from '../model/cameraPresets'
import type { DirectorScene } from '../model/directorTypes'
import { actionClipsLoading, isTPose, resolveHeadlessCameraId } from './DirectorHeadlessCaptureUtils'

const captureMocks = vi.hoisted(() => ({
  captureFrame: vi.fn().mockResolvedValue({ dataUrl: 'data:image/png;base64,AA==', camera: null, subjectPositions: {}, characterPoses: {} }),
  effects: [] as Array<() => (() => void) | void>,
  store: null as ReturnType<typeof createDirectorStore> | null,
}))

vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>()
  return {
    ...actual,
    default: {
      ...actual,
      useMemo: <T,>(fn: () => T) => fn(),
      useRef: <T,>(current: T) => ({ current }),
      useEffect: (fn: () => (() => void) | void) => { captureMocks.effects.push(fn) },
    },
  }
})
vi.mock('@react-three/fiber', () => ({ useThree: () => ({ gl: { domElement: {} }, invalidate: vi.fn() }) }))
vi.mock('../../fencedCanvas', () => ({ FencedCanvas: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children) }))
vi.mock('../scene/SceneRegistryContext', () => ({
  SceneRegistryContext: React.createContext(null),
  useSceneRegistry: () => ({ get: () => null, captureFrame: captureMocks.captureFrame }),
}))
vi.mock('../DirectorEditorContext', async (original) => {
  const actual = await original<typeof import('../DirectorEditorContext')>()
  return { ...actual, useDirectorStoreApi: () => captureMocks.store! }
})
vi.mock('../scene/environment/SkyGround', () => ({ SkyGround: () => null }))
vi.mock('../scene/environment/PanoramaSphere', () => ({ PanoramaSphere: () => null }))
vi.mock('../scene/entities/DirectorEntities', () => ({ DirectorEntities: () => null }))
vi.mock('../scene/capture/CaptureBinder', () => ({ CaptureBinder: () => null }))
vi.mock('../scene/useTimelinePlayback', () => ({ useTimelinePlayback: () => undefined }))

import { DirectorHeadlessCapture, type DirectorHeadlessCaptureProps } from './DirectorHeadlessCapture'

const scene = { cameras: [{ id: 'camera-a' }, { id: 'camera-b' }] } as DirectorScene

afterEach(() => {
  captureMocks.effects = []
  captureMocks.captureFrame.mockClear()
  vi.unstubAllGlobals()
})

describe('resolveHeadlessCameraId', () => {
  it('uses the first camera when no selector is provided', () => {
    expect(resolveHeadlessCameraId(scene, 0, undefined)).toBe('camera-a')
  })

  it('allows a renderer to select a camera per sample time, including black frames', () => {
    expect(resolveHeadlessCameraId(scene, 1.25, (time) => time > 1 ? 'camera-b' : null)).toBe('camera-b')
    expect(resolveHeadlessCameraId(scene, 0.5, () => null)).toBeNull()
  })

  it('does not wait for characters without action clips', () => {
    expect(actionClipsLoading({ objects: [{ type: 'character', visible: true, actionClips: [] }] } as unknown as DirectorScene)).toBe(false)
  })

  it('flags horizontal hands only when the frame has an active ready action', () => {
    expect(isTPose({ leftShoulder: { x: -0.2, y: 1.5, z: 0 }, rightShoulder: { x: 0.2, y: 1.5, z: 0 }, leftHand: { x: -0.9, y: 1.5, z: 0 }, rightHand: { x: 0.9, y: 1.5, z: 0 } })).toBe(true)
    expect(isTPose({ leftShoulder: { x: -0.2, y: 1.5, z: 0 }, rightShoulder: { x: 0.2, y: 1.5, z: 0 }, leftHand: { x: -0.9, y: 1.1, z: 0 }, rightHand: { x: 0.9, y: 1.1, z: 0 } })).toBe(false)
  })
})

function findElementByName(node: unknown, name: string): React.ReactElement<Record<string, unknown>> | null {
  if (!React.isValidElement(node)) return null
  const element = node as React.ReactElement<Record<string, unknown>>
  if (typeof element.type === 'function' && element.type.name === name) return element
  const children = element.props?.children
  if (Array.isArray(children)) {
    for (const child of children) {
      const hit = findElementByName(child, name)
      if (hit) return hit
    }
    return null
  }
  return findElementByName(children, name)
}

describe('DirectorHeadlessCapture never burns labels', () => {
  it('omits burnLabels from its public props and always captures with burnLabels: false', async () => {
    expectTypeOf<DirectorHeadlessCaptureProps>().not.toHaveProperty('burnLabels')
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { queueMicrotask(() => fn(0)); return 1 })
    const store = createDirectorStore({ defaultSceneName: 'Scene' })
    store.getState().addCamera(buildCameraFromPreset({ preset: CAMERA_PRESETS[0], id: 'camera-a', name: 'Cam A' }))
    captureMocks.store = store
    const onResult = vi.fn()
    const tree = DirectorHeadlessCapture({ project: store.getState().project, times: [0], onResult })
    const driver = findElementByName(tree, 'CaptureDriver')
    expect(driver).not.toBeNull()
    expect(driver!.props).not.toHaveProperty('burnLabels')
    ;(driver!.type as (props: Record<string, unknown>) => null)(driver!.props)
    const cleanups = captureMocks.effects.map((effect) => effect()).filter((fn): fn is () => void => Boolean(fn))
    await vi.waitFor(() => expect(onResult).toHaveBeenCalledTimes(1))
    cleanups.forEach((cleanup) => cleanup())
    expect(captureMocks.captureFrame).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'camera-a', burnLabels: false }))
  })
})
