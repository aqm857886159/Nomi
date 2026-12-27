import { describe, expect, it } from 'vitest'
import { createDirectorEditorPersistence } from '../directorEditorPersistence'
import { createDirectorStore } from '../model/directorStore'
import type { DirectorProject } from '../model/directorTypes'
import { pipCameraIdOf } from './pipCamera'

const view = { position: { x: 3, y: 2, z: 7 }, yaw: 140, pitch: 12, roll: 0, fov: 47 }
const open = () => createDirectorStore({ defaultSceneName: 'Stage' })

describe('director and refine share the same camera session', () => {
  it('shows a captured view before the first cut, without making it a program frame', () => {
    const store = open()
    const director = () => pipCameraIdOf(store.getState(), { followProgram: true })
    const state = store.getState()
    expect(director()).toBeNull()
    const first = state.captureCurrentView(view, 'A')!
    expect(director()).toBe(first)
    const second = state.captureCurrentView({ ...view, yaw: 38 }, 'B')!
    expect(state.findCamera(second)).toMatchObject({ yaw: 38, position: view.position })
    expect(pipCameraIdOf(store.getState())).toBe(second)
    expect(director()).toBe(second)
    state.select({ cameraId: first })
    expect(pipCameraIdOf(store.getState())).toBe(first)
    expect(director()).toBe(second)
    state.setTimelineContext({ isPlaying: true })
    expect(director()).toBeNull()
    state.setTimelineContext({ isPlaying: false })
    expect(state.startRecording(first)).toBe(true)
    expect(director()).toBeNull()
    state.cancelRecording()
    state.deleteCamera(second)
    expect(director()).toBe(first)
    state.deleteCamera(first)
    expect(director()).toBeNull()
  })

  it('keeps a real cut and its gaps authoritative even after adding another static camera', () => {
    const store = open()
    const state = store.getState()
    const shot = state.captureCurrentView(view, 'Shot')!
    state.addTrajectoryClip(shot, 0, 3)
    const other = state.captureCurrentView(view, 'Other')!
    state.setTimelineContext({ currentTime: 1 })
    expect(pipCameraIdOf(store.getState())).toBe(other)
    expect(pipCameraIdOf(store.getState(), { followProgram: true })).toBe(shot)
    state.setTimelineContext({ currentTime: 5 })
    expect(pipCameraIdOf(store.getState(), { followProgram: true })).toBeNull()
  })

  it('does not duplicate the camera being looked through when capturing the current view', () => {
    const store = open()
    const state = store.getState()
    const id = state.captureCurrentView(view, 'A')!
    expect(state.enterCameraPOV(id).allowed).toBe(true)
    const before = store.getState().project
    expect(state.captureCurrentView(view, 'Duplicate')).toBeNull()
    expect(store.getState().project).toBe(before)
    expect(store.getState().previewCameraId).toBe(id)
    state.exitCameraPOV()
    expect(state.captureCurrentView(view, 'B')).toBeTruthy()
    expect(state.activeScene().cameras).toHaveLength(2)
  })

  it('keeps a rejected write dirty so the next exit saves the actual camera once', () => {
    const store = open()
    const writes: DirectorProject[] = []
    let rejected = true
    const persistence = createDirectorEditorPersistence({
      store, defaultSceneName: 'Stage', initialRaw: store.getState().project,
      write: (project) => {
        if (rejected) throw new Error('write rejected')
        writes.push(project)
      },
    })
    const id = store.getState().captureCurrentView(view, 'A')
    expect(persistence.saveNow).toThrow('write rejected')
    expect(persistence.isDirty()).toBe(true)
    rejected = false
    persistence.saveNow()
    persistence.saveNow()
    expect(writes).toHaveLength(1)
    expect(writes[0].scenes[0].cameras.map((camera) => camera.id)).toEqual([id])
    expect(persistence.isDirty()).toBe(false)
  })
})
