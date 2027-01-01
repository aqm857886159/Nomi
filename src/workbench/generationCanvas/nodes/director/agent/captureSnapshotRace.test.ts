import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../../../i18n'
import { useGenerationCanvasStore } from '../../../store/generationCanvasStore'
import { DIRECTOR_NODE_KIND, DIRECTOR_PREVIEW_META_KEY, DIRECTOR_PROJECT_META_KEY, STAGING_AUTO_CAPTURE_META_KEY } from '../model/directorNodeMeta'
import { createDefaultProject } from '../model/directorProject'
import { readDirectorPreview } from '../model/directorPreviewState'
import type { DirectorProject } from '../model/directorTypes'
import type { HeadlessCaptureResult } from './DirectorHeadlessCapture'

const persistMocks = vi.hoisted(() => ({
  screenshot: vi.fn(),
  video: vi.fn(),
}))

vi.mock('../bridge/persistOutputs', () => ({
  persistDirectorScreenshot: persistMocks.screenshot,
  persistDirectorFramesVideo: persistMocks.video,
}))

import { persistStagingCaptureResult } from './stagingCapturePersist'
import { createDirectorStore } from '../model/directorStore'
import { createDirectorEditorPersistence } from '../directorEditorPersistence'
import { registerDirectorSession } from '../directorSessionRegistry'
import { persistPreview } from './directorPreviewPersist'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function projectWithNames(first: string, second: string): DirectorProject {
  const project = createDefaultProject('Scene 1')
  project.scenes[0].objects = [
    {
      id: 'char-a', name: first, type: 'character',
      position: { x: -1.5, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
      visible: true, locked: false,
    },
    {
      id: 'char-b', name: second, type: 'character',
      position: { x: 1.5, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
      visible: true, locked: false,
    },
  ]
  return project
}

const captureResult: HeadlessCaptureResult = {
  frames: ['data:image/png;base64,AA==', 'data:image/png;base64,AA=='],
  width: 960,
  height: 540,
  cameraIds: ['cam-1', 'cam-1'],
  frameReadbacks: [
    {
      cameraId: 'cam-1',
      camera: { position: { x: 0, y: 1.5, z: 5 }, yaw: 180, pitch: 0, roll: 0, fov: 50 },
      subjectPositions: { 'char-a': { x: -1.5, y: 0, z: 0 }, 'char-b': { x: 1.5, y: 0, z: 0 } },
      characterPoses: {},
    },
  ],
}

describe('capture snapshot isolation during async persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const state = useGenerationCanvasStore.getState()
    for (const node of [...state.nodes]) state.deleteNode(node.id)
  })

  it('StagingCaptureHost persists character positions from the captured scene even if the node mutates during save', async () => {
    const save = deferred<{ url: string; assetId: string; localOnly: boolean; raw: undefined }>()
    persistMocks.screenshot.mockReturnValue(save.promise)

    const capturedProject = projectWithNames('Alice', 'Bob')
    const store = useGenerationCanvasStore.getState()
    const director = store.addNode({
      kind: DIRECTOR_NODE_KIND,
      title: 'Staging',
      prompt: '',
      position: { x: 0, y: 0 },
      meta: { [DIRECTOR_PROJECT_META_KEY]: capturedProject, [STAGING_AUTO_CAPTURE_META_KEY]: {} },
    })

    const task = persistStagingCaptureResult({
      nodeId: director.id,
      capturedProject,
      capture: captureResult,
      title: 'Staging ref',
      prompt: '3D staging reference',
      originProject: null,
    })

    // Mutate the live director node to Alice, Carol WHILE async screenshot save is in flight.
    store.updateNode(director.id, {
      meta: { ...director.meta, [DIRECTOR_PROJECT_META_KEY]: projectWithNames('Alice', 'Carol') },
    })
    save.resolve({ url: 'nomi-local://asset/p/staging.png', assetId: 'asset-s1', localOnly: false, raw: undefined })
    await task

    const imageNode = useGenerationCanvasStore.getState().nodes.find((node) => node.kind === 'image' && node.meta?.stagingComposition === true)
    expect(imageNode?.meta?.stagingCharacterPositions).toBe('画面从左到右：Alice（左侧）、Bob（右侧）')
    expect(String(imageNode?.meta?.stagingCharacterPositions)).not.toContain('Carol')
  })

  it('adds the shot to the open editor without dropping the unsaved edit, and one undo takes back that edit while the shot stays', async () => {
    persistMocks.screenshot.mockResolvedValue({ url: 'nomi-local://asset/p/open.png', assetId: 'asset-o1', localOnly: false, raw: undefined })
    const capturedProject = projectWithNames('Alice', 'Bob')
    const canvas = useGenerationCanvasStore.getState()
    const director = canvas.addNode({ kind: DIRECTOR_NODE_KIND, title: 'Staging', prompt: '', position: { x: 0, y: 0 }, meta: { [DIRECTOR_PROJECT_META_KEY]: capturedProject, [STAGING_AUTO_CAPTURE_META_KEY]: {} } })
    const raw = () => useGenerationCanvasStore.getState().nodes.find((node) => node.id === director.id)!.meta?.[DIRECTOR_PROJECT_META_KEY]
    const store = createDirectorStore({ rawProject: raw(), defaultSceneName: 'Scene 1' })
    const write = (project: unknown) => useGenerationCanvasStore.getState().updateNode(director.id, { meta: { [DIRECTOR_PROJECT_META_KEY]: project } })
    const persistence = createDirectorEditorPersistence({ store, defaultSceneName: 'Scene 1', initialRaw: raw(), write })
    const unregister = registerDirectorSession(director.id, { store, defaultSceneName: 'Scene 1', onExternalProjectChange: persistence.persist })
    try {
      const names = () => store.getState().project.scenes[0].objects.map((object) => object.name)
      store.getState().renameObject('char-a', 'Renamed by hand')
      await persistStagingCaptureResult({ nodeId: director.id, capturedProject, capture: captureResult, title: 'Staging ref', prompt: 'p', originProject: null })
      persistence.adoptNodeProject(raw())
      expect(names()).toContain('Renamed by hand')
      expect(store.getState().project.outputs.screenshots).toHaveLength(1)
      expect((raw() as DirectorProject).outputs.screenshots).toHaveLength(1)
      store.getState().undo()
      expect(names()).toContain('Alice')
      expect(store.getState().project.outputs.screenshots).toHaveLength(1)
    } finally {
      unregister()
    }
  })

  it('CameraMoveCaptureHost persists opening-frame characterLayout from the captured scene even if the node mutates during encode', async () => {
    const save = deferred<{ url: string; assetId: string; localOnly: boolean }>()
    persistMocks.video.mockReturnValue(save.promise)

    const capturedProject = projectWithNames('Alice', 'Bob')
    const store = useGenerationCanvasStore.getState()
    const shot = store.addNode({
      kind: 'video',
      title: 'Shot 1',
      prompt: 'Two characters talk',
      position: { x: 400, y: 0 },
      meta: { archetype: { id: 'seedance-2-apimart', modeId: 't2v' } },
    })
    const director = store.addNode({
      kind: DIRECTOR_NODE_KIND,
      title: 'Preview',
      prompt: '',
      position: { x: 0, y: 0 },
      meta: {
        [DIRECTOR_PROJECT_META_KEY]: capturedProject,
        [DIRECTOR_PREVIEW_META_KEY]: { status: 'rendering', revision: 'rev-1', targetNodeId: shot.id, updatedAt: 1 },
      },
    })

    const task = persistPreview(director.id, 'rev-1', 'fp-v2', 24, i18n.t('director.agent.boxPreview'), captureResult, null, capturedProject)

    // Mutate the live director node to Alice, Carol WHILE async video persistence is in flight.
    store.updateNode(director.id, {
      meta: { ...director.meta, [DIRECTOR_PROJECT_META_KEY]: projectWithNames('Alice', 'Carol') },
    })
    save.resolve({ url: 'nomi-local://asset/p/preview.mp4', assetId: 'asset-p1', localOnly: false })
    expect(await task).toBe(true)

    const updatedDirector = useGenerationCanvasStore.getState().nodes.find((node) => node.id === director.id)
    const updatedShot = useGenerationCanvasStore.getState().nodes.find((node) => node.id === shot.id)
    expect(readDirectorPreview(updatedDirector)?.characterLayout).toBe('开头画面里，从左到右：Alice（左侧）、Bob（右侧）')
    expect(updatedShot?.prompt).toContain('3D-BOX 人物位置：开头画面里，从左到右：Alice（左侧）、Bob（右侧）')
    expect(updatedShot?.prompt).not.toContain('Carol')
  })
})
