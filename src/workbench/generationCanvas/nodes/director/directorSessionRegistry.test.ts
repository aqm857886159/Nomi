import { describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { createDirectorEditorPersistence } from './directorEditorPersistence'
import { DIRECTOR_NODE_KIND, DIRECTOR_PROJECT_META_KEY } from './model/directorNodeMeta'
import type { DirectorProject } from './model/directorTypes'
import { createDirectorStore } from './model/directorStore'
import { createDefaultProject } from './model/directorProject'
import { addDirectorOutput, hasDirectorSession, registerDirectorSession, replaceDirectorProject } from './directorSessionRegistry'

describe('director session registry', () => {
  it('routes an external write into the mounted store and removes it on unmount', () => {
    const store = createDirectorStore({ defaultSceneName: 'Scene 1' })
    const persisted: { project: ReturnType<typeof store.getState>['project'] | null } = { project: null }
    const unregister = registerDirectorSession('node-1', {
      store,
      defaultSceneName: 'Scene 1',
      onExternalProjectChange: project => { persisted.project = project },
    })
    const project = createDefaultProject('Scene 1')
    project.scenes[0].name = 'AI revision'
    project.scenes[0].cameras = [
      { id: 'camera-1', name: 'Wide', position: { x: 0, y: 1, z: 4 }, yaw: 0, pitch: 0, roll: 0, fov: 45, focalLengthMm: 29 },
      { id: 'camera-2', name: 'Medium', position: { x: 0, y: 1, z: 3 }, yaw: 0, pitch: 0, roll: 0, fov: 45, focalLengthMm: 29 },
      { id: 'camera-3', name: 'Close', position: { x: 0, y: 1, z: 2 }, yaw: 0, pitch: 0, roll: 0, fov: 45, focalLengthMm: 29 },
    ]
    replaceDirectorProject('node-1', project, {})
    expect(store.getState().project.scenes[0].name).toBe('AI revision')
    if (!persisted.project) throw new Error('external write was not persisted')
    expect(persisted.project.scenes[0].cameras).toHaveLength(3)
    const reloaded = createDirectorStore({ rawProject: persisted.project, defaultSceneName: 'Scene 1' })
    expect(reloaded.getState().project.scenes[0].cameras).toHaveLength(3)
    expect(hasDirectorSession('node-1')).toBe(true)
    unregister()
    expect(hasDirectorSession('node-1')).toBe(false)
  })
})

const projectWithCamera = () => {
  const project = createDefaultProject('Scene 1')
  project.scenes[0].cameras = [{ id: 'camera-1', name: 'Wide', position: { x: 0, y: 1, z: 4 }, yaw: 0, pitch: 0, roll: 0, fov: 45, focalLengthMm: 29 }]
  return project
}
const directorNode = () => useGenerationCanvasStore.getState().addNode({ kind: DIRECTOR_NODE_KIND, title: 'Box', prompt: '', position: { x: 0, y: 0 }, meta: { [DIRECTOR_PROJECT_META_KEY]: projectWithCamera() } })
const savedProject = (nodeId: string) => useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)!.meta![DIRECTOR_PROJECT_META_KEY] as DirectorProject
const lateImage: Parameters<typeof addDirectorOutput>[1] = { kind: 'image', value: { name: 'late', cameraName: 'Wide', assetUrl: 'nomi-local://asset/p/late.png' } }

describe('a background result is not something the creator did', () => {
  it('stays put while undo and redo walk the camera move around it', () => {
    const node = directorNode()
    const store = createDirectorStore({ rawProject: savedProject(node.id), defaultSceneName: 'Scene 1' })
    const persistence = createDirectorEditorPersistence({ store, defaultSceneName: 'Scene 1', initialRaw: savedProject(node.id), write: (project, options) => useGenerationCanvasStore.getState().updateNode(node.id, { meta: { [DIRECTOR_PROJECT_META_KEY]: project } }, options) })
    const unregister = registerDirectorSession(node.id, { store, defaultSceneName: 'Scene 1', onExternalProjectChange: persistence.persist })
    try {
      const x = () => store.getState().project.scenes[0].cameras[0].position.x
      const images = () => store.getState().project.outputs.screenshots.map((shot) => shot.id)
      // 拖机位拖到一半，后台图出完了，手还没松。
      store.getState().saveState()
      store.getState().updateCamera('camera-1', { position: { x: 1, y: 1, z: 4 } })
      const steps = store.temporal.getState().pastStates.length
      addDirectorOutput(node.id, lateImage)
      store.getState().updateCamera('camera-1', { position: { x: 2, y: 1, z: 4 } })
      expect(store.temporal.getState().pastStates).toHaveLength(steps)
      const added = images()
      expect(added).toHaveLength(1)
      expect(savedProject(node.id).outputs.screenshots).toHaveLength(1)

      store.getState().undo()
      expect([x(), images()]).toEqual([0, added])
      store.getState().redo()
      expect([x(), images()]).toEqual([2, added])
    } finally {
      unregister()
    }
  })

  it('does not become a canvas undo step either', () => {
    const node = directorNode()
    const note = useGenerationCanvasStore.getState().addNode({ kind: 'text', title: 'before', prompt: '', position: { x: 600, y: 0 } })
    useGenerationCanvasStore.getState().updateNode(note.id, { title: 'after' })
    addDirectorOutput(node.id, lateImage)
    useGenerationCanvasStore.getState().undo()
    expect(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === note.id)?.title).toBe('before')
    expect(savedProject(node.id).outputs.screenshots).toHaveLength(1)
  })
})
