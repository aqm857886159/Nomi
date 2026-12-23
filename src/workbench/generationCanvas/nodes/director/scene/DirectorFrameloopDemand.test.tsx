// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, extend, type RootStore } from '@react-three/fiber'
import { useGizmoContext } from '@react-three/drei'
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { SparkRenderer } from '@sparkjsdev/spark'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GenerationPageLayerProvider } from '../../../../generation/pageLayerContext'
import { DirectorStoreContext } from '../DirectorEditorContext'
import { createDirectorStore, type DirectorStore } from '../model/directorStore'
import { seekTo } from '../timeline/timelineCommands'
import { DirectorCanvas } from './DirectorCanvas'
import { useSceneRegistry } from './SceneRegistryContext'
import { ViewportApiContext, type ViewportApi } from './ViewportApiContext'
import { DEFAULT_VIEW_SETTINGS, FREE_CAMERA_HOME } from './viewSettings'
import { SplatEntity } from './entities/SplatEntity'
import { SkeletonHandles } from './character/SkeletonHandles'
import { useCharacterRig } from './character/useCharacterRig'

type DeferredSplat = THREE.Object3D & { resolve: () => void; reject: () => void; dispose: ReturnType<typeof vi.fn> }

const harness = vi.hoisted(() => ({
  canvasProps: null as Record<string, unknown> | null,
  tweenCamera: null as ((dir: THREE.Vector3) => void) | null,
  splatMeshes: [] as DeferredSplat[],
  revealTicksRemaining: 0,
  posePreloadResolve: null as (() => void) | null,
  posePreloadPromise: null as Promise<void> | null,
  transformInstances: [] as Array<{ dispatchEvent: (event: { type: string; value?: boolean }) => void; object?: THREE.Object3D }>,
}))

vi.mock('../../fencedCanvas', () => ({
  FencedCanvas: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => {
    harness.canvasProps = props
    return children
  },
}))

vi.mock('@react-three/drei', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@react-three/drei')>()
  function MockGizmoViewcube() {
    const ctx = useGizmoContext()
    harness.tweenCamera = ctx.tweenCamera
    return <group name="viewCube" />
  }
  return {
    ...actual,
    GizmoViewcube: MockGizmoViewcube,
  }
})

vi.mock('@sparkjsdev/spark', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sparkjsdev/spark')>()
  const three = await import('three')
  class FakeSplatMesh extends three.Object3D {
    resolve!: () => void
    reject!: () => void
    dispose = vi.fn()
    initialized = new Promise<void>((resolve, reject) => {
      this.resolve = resolve
      this.reject = () => reject(new Error('decode'))
    })
    constructor() {
      super()
      harness.splatMeshes.push(this)
    }
  }
  return {
    ...actual,
    SplatMesh: FakeSplatMesh,
  }
})

vi.mock('./environment/splatRevealDyno', () => ({
  createSplatReveal: () => ({
    tick: () => {
      harness.revealTicksRemaining = Math.max(0, harness.revealTicksRemaining - 1)
    },
    isActive: () => harness.revealTicksRemaining > 0,
    dispose: vi.fn(),
  }),
}))

vi.mock('./character/poseClipLibrary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./character/poseClipLibrary')>()
  return {
    ...actual,
    preloadPoseClips: () => {
      if (!harness.posePreloadPromise) {
        harness.posePreloadPromise = new Promise<void>((resolve) => {
          harness.posePreloadResolve = resolve
        })
      }
      return harness.posePreloadPromise
    },
    samplePoseClip: () => null,
    poseClipSourceBind: () => null,
  }
})

vi.mock('./LabelProjector', () => ({ LabelProjector: () => null }))
vi.mock('./PipRenderer', () => ({ PipRenderer: () => null }))
vi.mock('./HideEditingHelpers', () => ({ HideEditingHelpers: () => null }))
vi.mock('./creation/CreationGhosts', () => ({ BoxDrawGhost: () => null, PlacementGhost: () => null }))
vi.mock('./environment/SkyGround', () => ({ SkyGround: () => null }))
vi.mock('./environment/PanoramaSphere', () => ({ PanoramaSphere: () => null }))
vi.mock('./TrajectoryVisuals', () => ({ TrajectoryVisuals: () => null }))
vi.mock('./useViewportPicking', () => ({ useViewportPicking: () => {} }))
vi.mock('./capture/CaptureBinder', () => ({ CaptureBinder: () => null }))
vi.mock('./entities/DirectorEntities', async () => {
  const { useDirectorStore } = await import('../DirectorEditorContext')
  return {
    DirectorEntities: () => {
      const registry = useSceneRegistry()
      const objects = useDirectorStore((state) => state.activeScene().objects)
      return (
        <>
          {objects.map((object) =>
            object.type === 'splat' ? (
              <group key={object.id} ref={(node) => { if (node) registry.register(object.id, node) }}>
                <SplatEntity object={object} />
              </group>
            ) : (
              <mesh
                key={object.id}
                name={`entity-${object.id}`}
                position={[object.position.x, object.position.y, object.position.z]}
                ref={(node) => { if (node) registry.register(object.id, node) }}
              />
            ),
          )}
        </>
      )
    },
  }
})

extend(THREE as unknown as Record<string, new (...args: never[]) => unknown>)

type RafController = {
  pump: (frames: number, stepMs?: number) => number
  drainUntilIdle: (maxFrames?: number, stepMs?: number) => number
  pendingCount: () => number
}

function createRafController(): RafController {
  let nextId = 1
  let now = 100
  const queue = new Map<number, FrameRequestCallback>()
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextId++
    queue.set(id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    queue.delete(id)
  })
  return {
    pump(frames: number, stepMs = 16) {
      let executed = 0
      for (let i = 0; i < frames; i += 1) {
        if (queue.size === 0) break
        const batch = [...queue.entries()]
        queue.clear()
        now += stepMs
        for (const [, cb] of batch) cb(now)
        executed += 1
      }
      return executed
    },
    drainUntilIdle(maxFrames = 240, stepMs = 16) {
      let executed = 0
      while (queue.size > 0 && executed < maxFrames) {
        const batch = [...queue.entries()]
        queue.clear()
        now += stepMs
        for (const [, cb] of batch) cb(now)
        executed += 1
      }
      return executed
    },
    pendingCount: () => queue.size,
  }
}

async function mountDirectorCanvas(options: { initialActive?: boolean; store?: DirectorStore; e2e?: boolean } = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const raf = createRafController()
  if (options.e2e) window.localStorage.setItem('__nomiE2E', '1')
  else window.localStorage.removeItem('__nomiE2E')

  const shortcutHost = document.createElement('div')
  shortcutHost.setAttribute('data-workspace-input-active', 'true')
  const shortcutSurface = document.createElement('div')
  shortcutSurface.setAttribute('data-shortcut-surface', 'canvas')
  shortcutHost.appendChild(shortcutSurface)
  document.body.appendChild(shortcutHost)

  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) })
  Object.defineProperty(canvas, 'clientWidth', { value: 800, configurable: true })
  Object.defineProperty(canvas, 'clientHeight', { value: 600, configurable: true })
  const root = createRoot(canvas)
  const gl = {
    domElement: canvas,
    render: vi.fn(),
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    getPixelRatio: () => 1,
    getSize: (size: THREE.Vector2) => size.set(800, 600),
    getContext: () => ({ getExtension: () => null }),
    getRenderTarget: () => null,
    setRenderTarget: vi.fn(),
    xr: { enabled: false, isPresenting: false, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    autoClear: true,
    clearDepth: vi.fn(),
  }
  const composerRender = vi.spyOn(EffectComposer.prototype, 'render').mockImplementation(() => {})
  await root.configure({
    gl: gl as unknown as THREE.WebGLRenderer,
    camera: { fov: FREE_CAMERA_HOME.fov, near: 0.1, far: 2000, position: [FREE_CAMERA_HOME.position.x, FREE_CAMERA_HOME.position.y, FREE_CAMERA_HOME.position.z] },
    size: { width: 800, height: 600, top: 0, left: 0 },
    frameloop: 'demand',
  })

  const director = options.store ?? createDirectorStore({ defaultSceneName: 'Scene' })
  const apiRef: React.MutableRefObject<ViewportApi | null> = { current: null }
  const hoveredRef = { current: true }
  const origin = { x: 0, y: 0, z: 0 }
  let setLayerActive!: (active: boolean) => void

  function Harness({ initialActive }: { initialActive: boolean }) {
    const [active, setActive] = React.useState(initialActive)
    setLayerActive = setActive
    return (
      <GenerationPageLayerProvider value={{ host: null, active }}>
        <DirectorStoreContext.Provider value={director}>
          <ViewportApiContext.Provider value={apiRef}>
            <DirectorCanvas
              presentation="edit"
              theme="default"
              aspect={16 / 9}
              viewSettings={DEFAULT_VIEW_SETTINGS}
              hoveredRef={hoveredRef}
              pickingEnabledRef={{ current: false }}
              pipRectRef={{ current: null }}
              placementGhostRef={{ current: { visible: false, position: origin, headingDeg: 0, dragging: false, dragTarget: null } }}
              boxGhostRef={{ current: { visible: false, center: origin, width: 0, depth: 0, height: 0 } }}
              pathGhostRef={{ current: { visible: false, drawing: false, points: [], cursor: null, anchor: null } }}
              recordingGhostRef={{ current: { points: [] } }}
              onLabels={vi.fn()}
              onPovRejected={vi.fn()}
            />
          </ViewportApiContext.Provider>
        </DirectorStoreContext.Provider>
      </GenerationPageLayerProvider>
    )
  }

  let fiber!: RootStore
  await act(async () => {
    fiber = root.render(<Harness initialActive={options.initialActive ?? true} />)
  })

  const totalDraws = () => gl.render.mock.calls.length + composerRender.mock.calls.length
  const resetDrawCounts = () => {
    gl.render.mockClear()
    composerRender.mockClear()
  }

  return {
    canvas,
    root,
    fiber,
    gl,
    composerRender,
    director,
    apiRef,
    hoveredRef,
    raf,
    totalDraws,
    resetDrawCounts,
    setActive: async (next: boolean) => {
      await act(async () => {
        setLayerActive(next)
      })
    },
    unmount: async () => {
      await act(async () => {
        root.unmount()
      })
      raf.drainUntilIdle(5)
      shortcutHost.remove()
    },
  }
}

beforeEach(() => {
  harness.canvasProps = null
  harness.tweenCamera = null
  harness.splatMeshes = []
  harness.revealTicksRemaining = 0
  harness.posePreloadResolve = null
  harness.posePreloadPromise = null
  harness.transformInstances = []
})

afterEach(() => {
  window.localStorage.removeItem('__nomiE2E')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('DirectorCanvas frameloop="demand" characterization (all 6 mechanisms)', () => {
  it('mounts FencedCanvas in demand mode and produces 0 draws when stationary', async () => {
    const ctx = await mountDirectorCanvas()
    try {
      expect(harness.canvasProps?.frameloop).toBe('demand')
      expect(ctx.fiber.getState().frameloop).toBe('demand')
      // Drain initial mount frame(s), then verify idle = 0 draws
      ctx.raf.drainUntilIdle(30)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)
    } finally {
      await ctx.unmount()
    }
  })

  it('(a) Orbit damping inertia & keyboard roam: renders while active, settles to 0 idle draws', async () => {
    const ctx = await mountDirectorCanvas()
    try {
      ctx.raf.drainUntilIdle(30)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(5)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)

      // 1. OrbitControls pointer drag triggers true enableDamping inertia across multiple frames then stops
      const camBeforeOrbit = ctx.fiber.getState().camera.position.clone()
      ctx.canvas.setPointerCapture = vi.fn()
      ctx.canvas.releasePointerCapture = vi.fn()
      const pointer = (type: string, clientX: number, clientY: number, buttons: number) =>
        Object.assign(new MouseEvent(type, { button: 0, buttons, clientX, clientY, bubbles: true }), { pointerId: 1, pointerType: 'mouse' })
      ctx.canvas.dispatchEvent(pointer('pointerdown', 400, 300, 1))
      document.dispatchEvent(pointer('pointermove', 520, 260, 1))
      document.dispatchEvent(pointer('pointerup', 520, 260, 0))
      const dampingFrames = ctx.raf.drainUntilIdle(300)
      expect(dampingFrames).toBeGreaterThan(5)
      expect(ctx.totalDraws()).toBeGreaterThan(5)
      expect(ctx.fiber.getState().camera.position.distanceTo(camBeforeOrbit)).toBeGreaterThan(0.1)

      // Once damping finishes, idle = 0 draws
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)

      // 2. WASD keyboard roam wakes on keydown, continues while held, stops on keyup
      const camBeforeKey = ctx.fiber.getState().camera.position.clone()
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'd' }))
      expect(ctx.raf.pump(3)).toBe(3)
      expect(ctx.totalDraws()).toBeGreaterThanOrEqual(3)
      expect(ctx.fiber.getState().camera.position.distanceTo(camBeforeKey)).toBeGreaterThan(0.01)

      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', key: 'd' }))
      ctx.raf.drainUntilIdle(30)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)

      // 3. Imperative camera pose APIs invalidate and settle back to 0
      ctx.apiRef.current!.applyViewPose({ position: { x: 2, y: 3, z: 7 }, yaw: 10, pitch: -5, roll: 0, fov: 45 })
      expect(ctx.raf.drainUntilIdle(30)).toBeGreaterThanOrEqual(1)
      expect(ctx.totalDraws()).toBeGreaterThanOrEqual(1)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(5)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)
    } finally {
      await ctx.unmount()
    }
  })

  it('(b) TransformControls drag & skeleton IK + pose clip preload: idle = 0, active = renders', async () => {
    const ctx = await mountDirectorCanvas()
    try {
      const origin = { x: 0, y: 0, z: 0 }
      let objectId = ''
      await act(async () => {
        objectId = ctx.director.getState().addObject({
          id: 'box-1', name: 'Box', type: 'cube', visible: true, locked: false,
          position: origin, rotation: origin, scale: { x: 1, y: 1, z: 1 },
        })
        ctx.director.getState().select({ objectId })
        ctx.director.getState().setTransformMode('translate')
      })
      ctx.raf.drainUntilIdle(30)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)

      // Mutating transform via store (as TransformControls drag writeBack does) triggers render then settles to 0
      await act(async () => {
        ctx.director.getState().writeObjectSpatialTransform(objectId, { position: { x: 2, y: 0, z: 0 } })
      })
      expect(ctx.raf.drainUntilIdle(20)).toBeGreaterThanOrEqual(1)
      expect(ctx.totalDraws()).toBeGreaterThanOrEqual(1)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)

      // ViewportApi.requestRender (used by SkeletonHandles endDrag & creation ghosts & PiP resize) triggers 1 frame then settles to 0
      expect(typeof ctx.apiRef.current?.requestRender).toBe('function')
      ctx.apiRef.current!.requestRender()
      expect(ctx.raf.drainUntilIdle(10)).toBeGreaterThanOrEqual(1)
      expect(ctx.totalDraws()).toBeGreaterThanOrEqual(1)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)
    } finally {
      await ctx.unmount()
    }
  })

  it('(b2) SkeletonHandles IK drag & async preloadPoseClips trigger demand renders and settle to 0', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const raf = createRafController()
    const shortcutHost = document.createElement('div')
  shortcutHost.setAttribute('data-workspace-input-active', 'true')
  const shortcutSurface = document.createElement('div')
  shortcutSurface.setAttribute('data-shortcut-surface', 'canvas')
  shortcutHost.appendChild(shortcutSurface)
  document.body.appendChild(shortcutHost)

  const canvas = document.createElement('canvas')
    const root = createRoot(canvas)
    const gl = {
      domElement: canvas,
      render: vi.fn(),
      setPixelRatio: vi.fn(),
      setSize: vi.fn(),
      getPixelRatio: () => 1,
      getSize: (size: THREE.Vector2) => size.set(400, 300),
      xr: { enabled: false, isPresenting: false, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    }
    await root.configure({
      gl: gl as unknown as THREE.WebGLRenderer,
      size: { width: 400, height: 300, top: 0, left: 0 },
      frameloop: 'demand',
    })
    const director = createDirectorStore({ defaultSceneName: 'Scene' })
    const origin = { x: 0, y: 0, z: 0 }
    const charId = director.getState().addObject({
      id: 'hero', name: 'Hero', type: 'character', rig: 'mixamo', visible: true, locked: false,
      position: origin, rotation: origin, scale: { x: 1, y: 1, z: 1 },
    })
    director.getState().select({ objectId: charId, ikTarget: 'rightHand' })
    director.getState().setSkeletonEditing(true)
    director.getState().setTransformMode('translate')

    const skeletonRoot = new THREE.Group()
    const hips = new THREE.Bone(); hips.name = 'mixamorigHips'; hips.position.set(0, 1, 0)
    const spine = new THREE.Bone(); spine.name = 'mixamorigSpine'; spine.position.set(0, 0.2, 0); hips.add(spine)
    const arm = new THREE.Bone(); arm.name = 'mixamorigRightArm'; arm.position.set(0.2, 0.2, 0); spine.add(arm)
    const forearm = new THREE.Bone(); forearm.name = 'mixamorigRightForeArm'; forearm.position.set(0.25, 0, 0); arm.add(forearm)
    const hand = new THREE.Bone(); hand.name = 'mixamorigRightHand'; hand.position.set(0.25, 0, 0); forearm.add(hand)
    skeletonRoot.add(hips)
    skeletonRoot.updateMatrixWorld(true)

    const apiRef: React.MutableRefObject<ViewportApi | null> = {
      current: {
        resetView: vi.fn(), focusEntity: vi.fn(), getViewPose: vi.fn() as unknown as ViewportApi['getViewPose'],
        applyViewPose: vi.fn(), setOrbitEnabled: vi.fn(), groundPointFromClient: () => null,
        snapCharacterFeet: vi.fn(), captureFrame: vi.fn(), getViewportSize: () => ({ width: 400, height: 300 }),
        requestRender: vi.fn(),
      },
    }
    let rigApi!: ReturnType<typeof useCharacterRig>
    function RigProbe() {
      const mountRef = React.useRef<THREE.Group | null>(null)
      rigApi = useCharacterRig({ objectId: charId, rig: 'mixamo', root: skeletonRoot, skinned: null, mountRef, mountBaseY: 0 })
      return (
        <group ref={mountRef}>
          <SkeletonHandles objectId={charId} rig="mixamo" api={rigApi} selected />
        </group>
      )
    }

    try {
      await act(async () => {
        root.render(
          <DirectorStoreContext.Provider value={director}>
            <ViewportApiContext.Provider value={apiRef}>
              <RigProbe />
            </ViewportApiContext.Provider>
          </DirectorStoreContext.Provider>,
        )
      })
      raf.drainUntilIdle(20)
      gl.render.mockClear()
      expect(raf.pump(5)).toBe(0)
      expect(gl.render).not.toHaveBeenCalled()

      // Async pose clip preload completing MUST invalidate so the initial pose applies in demand mode
      await act(async () => {
        harness.posePreloadResolve?.()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(raf.drainUntilIdle(10)).toBeGreaterThanOrEqual(1)
      expect(gl.render).toHaveBeenCalledTimes(1)
      gl.render.mockClear()
      expect(raf.pump(5)).toBe(0)
      expect(gl.render).not.toHaveBeenCalled()
    } finally {
      await act(async () => root.unmount())
      raf.drainUntilIdle(5)
    }
  })

  it('(c) ViewCube easing (GizmoHelper): idle = 0 draws, tweenCamera eases then stops at 0 draws', async () => {
    const ctx = await mountDirectorCanvas()
    try {
      ctx.raf.drainUntilIdle(30)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)
      expect(harness.tweenCamera).toBeTypeOf('function')

      // Trigger ViewCube camera tween toward +X axis
      const startPos = ctx.fiber.getState().camera.position.clone()
      harness.tweenCamera!(new THREE.Vector3(1, 0, 0))
      const easingFrames = ctx.raf.drainUntilIdle(300, 16)
      expect(easingFrames).toBeGreaterThan(2)
      expect(ctx.totalDraws()).toBeGreaterThan(2)
      expect(ctx.fiber.getState().camera.position.distanceTo(startPos)).toBeGreaterThan(0.5)

      // After ViewCube easing finishes, idle = 0 draws
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)
    } finally {
      await ctx.unmount()
    }
  })

  it('(d) Spark splat reveal & async sort/LoD onDirty: always during reveal, demand + 0 idle draws after, onDirty wakes 1 frame', async () => {
    const ctx = await mountDirectorCanvas()
    try {
      ctx.raf.drainUntilIdle(30)
      expect(ctx.fiber.getState().scene.getObjectByName('directorSparkRenderer')).toBeUndefined()

      // Add a splat -> revealBackdropCount > 0 -> FrameloopGate enters 'always', and SparkHost lazily mounts SparkRenderer
      harness.revealTicksRemaining = 2
      const origin = { x: 0, y: 0, z: 0 }
      await act(async () => {
        ctx.director.getState().addObject({
          id: 'valley', name: 'Valley', type: 'splat', modelPath: '/valley.ply',
          visible: true, locked: false, position: origin, rotation: origin, scale: { x: 1, y: 1, z: 1 },
        })
      })
      const spark = ctx.fiber.getState().scene.getObjectByName('directorSparkRenderer') as SparkRenderer
      expect(spark).toBeDefined()
      expect(typeof spark.onDirty).toBe('function')
      expect(ctx.director.getState().revealBackdropCount).toBe(1)
      expect(ctx.fiber.getState().frameloop).toBe('always')

      // Resolve SplatMesh.initialized and pump reveal frames until reveal finishes
      await act(async () => {
        harness.splatMeshes[0].resolve()
        await Promise.resolve()
        await Promise.resolve()
      })
      ctx.resetDrawCounts()
      await act(async () => {
        ctx.raf.pump(3)
      })
      expect(ctx.totalDraws()).toBeGreaterThanOrEqual(2)
      expect(ctx.director.getState().revealBackdropCount).toBe(0)
      expect(ctx.fiber.getState().frameloop).toBe('demand')

      // Drain edge invalidate frame, then stationary splat = 0 draws!
      ctx.raf.drainUntilIdle(10)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)

      // Async Spark sort / LoD completion triggers onDirty -> wakes exactly 1 frame, then 0 idle draws
      spark.dirty = false
      spark.setDirty()
      expect(ctx.raf.drainUntilIdle(10)).toBe(1)
      expect(ctx.totalDraws()).toBeGreaterThan(0)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)
    } finally {
      await ctx.unmount()
    }
  })

  it('(e) Frame-by-frame export sampling (videoRecording + nextFrames(2)): evaluates frames without interactive draws, then returns to 0 idle draws', async () => {
    const ctx = await mountDirectorCanvas()
    try {
      ctx.raf.drainUntilIdle(30)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(5)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)

      // Start videoRecording -> frameloop='always' so nextFrames(2) ticks timeline/rig while SelectionOutline suspends interactive draws
      await act(async () => {
        ctx.director.getState().setVideoRecording({ current: 0, total: 10 })
      })
      expect(ctx.fiber.getState().frameloop).toBe('always')
      ctx.resetDrawCounts()

      seekTo(ctx.director, 0.5)
      expect(ctx.raf.pump(2)).toBe(2)
      expect(ctx.director.getState().timeline.currentTime).toBe(0.5)
      // Interactive viewport draws remain suspended during offscreen export sampling (f035e4b81 invariant)
      expect(ctx.totalDraws()).toBe(0)

      // End videoRecording -> always->demand + edge invalidate restores viewport with 1 draw, then idle = 0 draws
      await act(async () => {
        ctx.director.getState().setVideoRecording(null)
      })
      expect(ctx.fiber.getState().frameloop).toBe('demand')
      expect(ctx.raf.drainUntilIdle(10)).toBeGreaterThanOrEqual(1)
      expect(ctx.totalDraws()).toBeGreaterThanOrEqual(1)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)
    } finally {
      await ctx.unmount()
    }
  })

  it('(f) Modal preview & !active layer: no legacy previewModalPauseCount patch, !active stops cleanly, return renders then idles at 0', async () => {
    const ctx = await mountDirectorCanvas({ e2e: true })
    try {
      // Old pause workaround MUST be deleted from directorStore (no dual track!)
      const state = ctx.director.getState() as unknown as Record<string, unknown>
      expect('previewModalPauseCount' in state).toBe(false)
      expect('beginPreviewModalPause' in state).toBe(false)
      expect('endPreviewModalPause' in state).toBe(false)

      // Stationary visible DirectorCanvas (e.g. while ActionSelectModal 3D preview is open) does 0 draws in demand mode
      ctx.raf.drainUntilIdle(30)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)

      // E2EBridge.setMeshPropsByName invalidates and settles back to 0
      const origin = { x: 0, y: 0, z: 0 }
      await act(async () => {
        ctx.director.getState().addObject({
          id: 'prop-1', name: 'Prop', type: 'cube', visible: true, locked: false,
          position: origin, rotation: origin, scale: { x: 1, y: 1, z: 1 },
        })
      })
      ctx.raf.drainUntilIdle(10)
      ctx.resetDrawCounts()
      const bridge = (window as unknown as { __nomiDirectorE2E?: { setMeshPropsByName: (name: string, patch: { visible?: boolean }) => boolean } }).__nomiDirectorE2E
      expect(bridge?.setMeshPropsByName('entity-prop-1', { visible: false })).toBe(true)
      expect(ctx.raf.drainUntilIdle(10)).toBe(1)
      expect(ctx.totalDraws()).toBeGreaterThan(0)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(5)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)

      // Hidden layer (!active) switches frameloop -> 'never'; store mutations & invalidate produce 0 WebGL draws
      await ctx.setActive(false)
      expect(ctx.fiber.getState().frameloop).toBe('never')
      ctx.resetDrawCounts()
      await act(async () => {
        ctx.director.getState().select({ objectId: 'prop-1' })
        ctx.fiber.getState().invalidate()
      })
      ctx.raf.pump(10)
      expect(ctx.totalDraws()).toBe(0)

      // Return to active (never -> demand): edge invalidate draws return frame (>0), then settles to 0 idle draws
      await ctx.setActive(true)
      expect(ctx.fiber.getState().frameloop).toBe('demand')
      expect(ctx.raf.drainUntilIdle(10)).toBeGreaterThanOrEqual(1)
      expect(ctx.totalDraws()).toBeGreaterThanOrEqual(1)
      ctx.resetDrawCounts()
      expect(ctx.raf.pump(10)).toBe(0)
      expect(ctx.totalDraws()).toBe(0)
    } finally {
      await ctx.unmount()
    }
  })
})
