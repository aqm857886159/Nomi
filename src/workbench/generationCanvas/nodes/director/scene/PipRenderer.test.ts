import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const card = { current: null as null | (() => Promise<string | null>) }
const captureFrame = vi.fn()

const stateRef: {
  frameCallback: (() => void) | null
  scene: THREE.Scene
  gl: {
    getViewport: ReturnType<typeof vi.fn>
    getScissor: ReturnType<typeof vi.fn>
    getScissorTest: ReturnType<typeof vi.fn>
    setScissorTest: ReturnType<typeof vi.fn>
    setViewport: ReturnType<typeof vi.fn>
    setScissor: ReturnType<typeof vi.fn>
    render: ReturnType<typeof vi.fn>
  }
  storeState: {
    activeCameraId: string | null
    previewCameraId: string | null
    selectedId: string | null
    timeline: { isPlaying: boolean; currentTime: number }
    recording: null
    evaluatedPoses: Record<string, never>
    activeScene: () => {
      sceneConfig: { position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number }; scale: number }
      objects: Array<{ id: string; isAuxiliary?: boolean }>
      cameras: Array<{ id: string; name: string; position: { x: number; y: number; z: number }; pitch: number; yaw: number; roll: number; fov: number }>
      cameraTrack: Array<never>
    }
  }
} = {
  frameCallback: null,
  scene: new THREE.Scene(),
  gl: {
    getViewport: vi.fn(),
    getScissor: vi.fn(),
    getScissorTest: vi.fn(() => false),
    setScissorTest: vi.fn(),
    setViewport: vi.fn(),
    setScissor: vi.fn(),
    render: vi.fn(),
  },
  storeState: {
    activeCameraId: null,
    previewCameraId: 'cam-1',
    selectedId: null,
    timeline: { isPlaying: false, currentTime: 0 },
    recording: null,
    evaluatedPoses: {},
    activeScene: () => ({
      sceneConfig: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: 1 },
      objects: [],
      cameras: [{ id: 'cam-1', name: 'Cam 1', position: { x: 0, y: 1.6, z: 4 }, pitch: 0, yaw: 0, roll: 0, fov: 50 }],
      cameraTrack: [],
    }),
  },
}

const { FakeSparkRenderer } = vi.hoisted(() => {
  // Minimal base matching Object3D.name + autoUpdate; test inserts via scene.add(spark as unknown as THREE.Object3D) or sets prototype.
  class HoistedSparkRenderer {
    name = ''
    autoUpdate = true
  }
  return { FakeSparkRenderer: HoistedSparkRenderer }
})

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react')
  return {
    ...actual,
    default: {
      ...actual,
      useMemo: <T,>(factory: () => T) => factory(),
      useContext: () => card,
      useImperativeHandle: (ref: typeof card, make: () => typeof card.current) => { ref.current = make() },
    },
  }
})

vi.mock('@react-three/fiber', () => ({
  useThree: () => ({ gl: stateRef.gl, scene: stateRef.scene, size: { width: 1280, height: 720 } }),
  useFrame: (callback: () => void) => {
    stateRef.frameCallback = callback
  },
}))

vi.mock('@sparkjsdev/spark', () => ({
  SparkRenderer: FakeSparkRenderer,
}))

vi.mock('../DirectorEditorContext', () => ({
  DirectorCardFrameContext: {},
  useDirectorStoreApi: () => ({ getState: () => stateRef.storeState }),
}))

vi.mock('./SceneRegistryContext', () => ({
  useSceneRegistry: () => ({ get: () => undefined, captureFrame }),
}))

import { DIRECTOR_SPARK_RENDERER_NAME } from './environment/SparkHost'
import { PipRenderer } from './PipRenderer'

Object.setPrototypeOf(FakeSparkRenderer.prototype, THREE.Object3D.prototype)

describe('PipRenderer card frame', () => {
  it('takes just one frame on demand from the same monitor, respecting the active tab and framing', async () => {
    const original = stateRef.storeState.activeScene
    const scene = original()
    scene.cameras.push({ ...scene.cameras[0]!, id: 'cam-2', name: 'Cam 2' })
    const rectRef = { current: { x: 4, y: 8, width: 270, height: 480 } }
    captureFrame.mockReset().mockImplementation(async ({ cameraId }) => ({ dataUrl: cameraId }))
    try {
      stateRef.storeState.activeScene = () => scene
      PipRenderer({ rectRef, followProgram: true })
      stateRef.frameCallback?.()
      expect(captureFrame).not.toHaveBeenCalled()
      expect(card.current).toBeTypeOf('function')
      expect(await card.current?.()).toBe('cam-2')
      expect(captureFrame).toHaveBeenCalledExactlyOnceWith({ cameraId: 'cam-2', width: 270, height: 480, burnLabels: false })

      // 精修明确选了第一台，退出不能串成导演页的第二台。
      PipRenderer({ rectRef, followProgram: false })
      expect(await card.current?.()).toBe('cam-1')
      expect(captureFrame).toHaveBeenCalledTimes(2)
      scene.cameras.length = 0
      PipRenderer({ rectRef, followProgram: true })
      expect(await card.current?.()).toBeNull()
      expect(captureFrame).toHaveBeenCalledTimes(2)
    } finally {
      stateRef.storeState.activeScene = original
      card.current = null
      captureFrame.mockReset()
    }
  })
})

describe('PipRenderer SparkRenderer.autoUpdate guard', () => {
  beforeEach(() => {
    stateRef.frameCallback = null
    stateRef.scene = new THREE.Scene()
    vi.clearAllMocks()
  })

  it('temporarily disables SparkRenderer.autoUpdate during PiP gl.render and restores it afterward', () => {
    const spark = Object.assign(new THREE.Object3D(), { name: DIRECTOR_SPARK_RENDERER_NAME, autoUpdate: true })
    Object.setPrototypeOf(spark, FakeSparkRenderer.prototype)
    stateRef.scene.add(spark)

    let autoUpdateDuringRender: boolean | undefined
    stateRef.gl.render.mockImplementation(() => {
      autoUpdateDuringRender = spark.autoUpdate
    })

    PipRenderer({ rectRef: { current: { x: 12, y: 400, width: 280, height: 158 } } })
    expect(stateRef.frameCallback).toBeTypeOf('function')
    stateRef.frameCallback?.()

    expect(stateRef.gl.render).toHaveBeenCalledTimes(1)
    expect(autoUpdateDuringRender).toBe(false)
    expect(spark.autoUpdate).toBe(true)
  })

  it('restores SparkRenderer.autoUpdate even when gl.render throws', () => {
    const spark = Object.assign(new THREE.Object3D(), { name: DIRECTOR_SPARK_RENDERER_NAME, autoUpdate: true })
    Object.setPrototypeOf(spark, FakeSparkRenderer.prototype)
    stateRef.scene.add(spark)

    stateRef.gl.render.mockImplementation(() => {
      expect(spark.autoUpdate).toBe(false)
      throw new Error('simulated WebGL failure')
    })

    PipRenderer({ rectRef: { current: { x: 12, y: 400, width: 280, height: 158 } } })
    expect(() => stateRef.frameCallback?.()).toThrow('simulated WebGL failure')
    expect(spark.autoUpdate).toBe(true)
  })
})
