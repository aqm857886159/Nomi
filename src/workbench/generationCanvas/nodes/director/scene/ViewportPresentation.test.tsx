// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, extend, type RootStore } from '@react-three/fiber'
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { afterEach, expect, it, vi } from 'vitest'
import { DirectorStoreContext } from '../DirectorEditorContext'
import { createDirectorStore } from '../model/directorStore'
import { DirectorCanvas } from './DirectorCanvas'
import { useSceneRegistry } from './SceneRegistryContext'
import { DEFAULT_VIEW_SETTINGS } from './viewSettings'

// Run the real R3F frame scheduler, store, playback and outline. Scene markers expose
// the lifetime of the overlay subsystems without a second renderer or a gizmo portal.
vi.mock('../../fencedCanvas', () => ({ FencedCanvas: ({ children }: React.PropsWithChildren) => children }))
vi.mock('@react-three/drei', () => ({
  GizmoHelper: ({ children }: React.PropsWithChildren) => children,
  GizmoViewcube: () => <group name="viewCube" />,
}))
vi.mock('./LabelProjector', () => ({ LabelProjector: () => <group name="labels" /> }))
vi.mock('./PipRenderer', () => ({ PipRenderer: ({ followProgram }: { followProgram: boolean }) => <group name={followProgram ? 'programPip' : 'editPip'} /> }))
vi.mock('./HideEditingHelpers', () => ({ HideEditingHelpers: () => <group name="hideHelpers" /> }))
vi.mock('./entities/DirectorEntities', () => ({
  DirectorEntities: () => {
    const registry = useSceneRegistry()
    return <group ref={(object) => { if (object) registry.register('subject', object) }} />
  },
}))
vi.mock('./creation/CreationGhosts', () => ({ BoxDrawGhost: () => null, PlacementGhost: () => null }))
vi.mock('./environment/SkyGround', () => ({ SkyGround: () => null }))
vi.mock('./environment/PanoramaSphere', () => ({ PanoramaSphere: () => null }))
vi.mock('./environment/SparkHost', () => ({ SparkHost: () => null }))
vi.mock('./TrajectoryVisuals', () => ({ TrajectoryVisuals: () => null }))
vi.mock('./TransformGizmo', () => ({ TransformGizmo: () => null }))
vi.mock('./ViewCamera', () => ({ ViewCamera: () => null }))
vi.mock('./useViewportPicking', () => ({ useViewportPicking: () => {} }))
vi.mock('./capture/CaptureBinder', () => ({ CaptureBinder: () => null }))
vi.mock('./E2EBridge', () => ({ E2EBridge: () => null }))

extend({ Group: THREE.Group })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it.each(['edit', 'director'] as const)('yields viewport draws while export seeks, then resumes in %s', async (presentation) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', () => 1)
  const canvas = document.createElement('canvas')
  const root = createRoot(canvas)
  const gl = {
    domElement: canvas, render: vi.fn(), setPixelRatio: vi.fn(), setSize: vi.fn(),
    getPixelRatio: () => 1, getSize: (size: THREE.Vector2) => size.set(64, 64),
  }
  await root.configure({ gl: gl as unknown as THREE.WebGLRenderer, size: { width: 64, height: 64, top: 0, left: 0 } })
  const composer = vi.spyOn(EffectComposer.prototype, 'render').mockImplementation(() => {})
  const dispose = vi.spyOn(EffectComposer.prototype, 'dispose')
  const director = createDirectorStore({ defaultSceneName: 'Scene' })
  const origin = { x: 0, y: 0, z: 0 }
  director.getState().addObject({ id: 'subject', name: 'Subject', type: 'group', visible: true, locked: false,
    position: origin, rotation: origin, scale: { x: 1, y: 1, z: 1 } })
  director.getState().clearSelection()
  let fiber!: RootStore
  try {
    await act(async () => {
      fiber = root.render(
        <DirectorStoreContext.Provider value={director}>
          <DirectorCanvas presentation={presentation} theme="default" aspect={1} viewSettings={DEFAULT_VIEW_SETTINGS}
            hoveredRef={{ current: false }} pickingEnabledRef={{ current: false }} pipRectRef={{ current: null }}
            placementGhostRef={{ current: { visible: false, position: origin, headingDeg: 0, dragging: false, dragTarget: null } }}
            boxGhostRef={{ current: { visible: false, center: origin, width: 0, depth: 0, height: 0 } }}
            pathGhostRef={{ current: { visible: false, drawing: false, points: [], cursor: null, anchor: null } }}
            recordingGhostRef={{ current: { points: [] } }} onLabels={vi.fn()} onPovRejected={vi.fn()} />
        </DirectorStoreContext.Provider>,
      )
    })
    const state = fiber.getState()
    const markers = () => ['editPip', 'programPip', 'labels', 'viewCube', 'hideHelpers'].filter(name => state.scene.getObjectByName(name))
    const idle = presentation === 'edit' ? ['editPip', 'labels', 'viewCube'] : ['programPip', 'labels', 'hideHelpers']
    expect(markers()).toEqual(idle)
    state.advance(0)
    expect(gl.render).toHaveBeenCalledExactlyOnceWith(state.scene, state.camera)

    act(() => director.getState().select({ objectId: 'subject' }))
    state.advance(1)
    expect(composer).toHaveBeenCalledTimes(1)
    act(() => director.getState().setVideoRecording({ current: 0, total: 30 }))
    expect.soft(markers()).toEqual(presentation === 'edit' ? [] : ['hideHelpers'])
    expect(state.internal.subscribers.filter(sub => sub.priority === 1)).toHaveLength(1)
    director.getState().setTimelineContext({ isPlaying: true })
    state.advance(2)
    expect(director.getState().timeline.isPlaying).toBe(false)
    act(() => director.getState().clearSelection())
    state.advance(3)
    expect.soft(gl.render).toHaveBeenCalledTimes(1)
    expect.soft(composer).toHaveBeenCalledTimes(1)
    expect(dispose).not.toHaveBeenCalled()

    act(() => director.getState().setVideoRecording(null))
    expect(markers()).toEqual(idle)
    state.advance(4)
    expect(gl.render).toHaveBeenCalledTimes(2)
    act(() => director.getState().select({ objectId: 'subject' }))
    state.advance(5)
    expect(composer).toHaveBeenCalledTimes(2)
    expect(composer.mock.contexts[1]).toBe(composer.mock.contexts[0])
  } finally {
    await act(async () => root.unmount())
  }
})
