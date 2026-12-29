import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { makeTempDir } from '../../../scripts/_test-temp.mjs'
import { seedOldUserData } from '../../../tests/world'
import { readProject, readProjectAsync, saveProject } from '../../../electron/projects/repository'
import { projectSaveRequestSchema } from '../../../electron/shared/contracts/projectSave'
import { bindWorkspaceLocation } from '../../../electron/workspace/workspaceRegistry'
import { useWorkbenchStore } from '../workbenchStore'
import { createWorkbenchProjectPersistenceService } from './projectPersistenceService'
import { persistActiveWorkbenchProjectNow } from './workbenchProjectSession'
import { readLocalProjectAsync } from './projectRepository'
import type { TimelineState } from '../timeline/timelineTypes'

const dirs = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: {
  isPackaged: false, getPath: (name: string) => path.join(dirs.root, name),
  getAppPath: () => process.cwd(), getName: () => 'Nomi', getVersion: () => '0.25.0', on: () => {},
} }))

function snapshot(folder: string) {
  return fs.readdirSync(folder, { recursive: true, encoding: 'utf8' }).sort().map(relative => {
    const file = path.join(folder, relative)
    const stat = fs.statSync(file, { bigint: true })
    return stat.isFile()
      ? [relative, createHash('sha256').update(fs.readFileSync(file)).digest('hex'), stat.mtimeNs]
      : [relative]
  })
}

// Freeze the 0.25 read surface independently of the new normalizer. Unknown keys are stripped.
const media025 = z.object({
  id: z.string().min(1), sourceNodeId: z.string().min(1), type: z.enum(['image', 'video', 'audio']),
  startFrame: z.number(), endFrame: z.number(), url: z.string().optional(),
})
const timeline025 = z.object({
  version: z.literal(1), fps: z.number(), scale: z.number(), playheadFrame: z.number(),
  tracks: z.array(z.object({ id: z.string(), type: media025.shape.type, clips: z.array(media025) })),
  textClips: z.array(z.object({ id: z.string(), text: z.string(), startFrame: z.number(), endFrame: z.number() })).default([]),
})

function read025(record: unknown) {
  const { payload } = z.object({
    version: z.union([z.literal(1), z.literal(2)]),
    payload: z.object({ timeline: timeline025, generationCanvas: z.object({ nodes: z.array(z.unknown()) }) }),
  }).parse(record)
  return payload.timeline
}

function clipIds(timeline?: TimelineState) {
  return [
    ...timeline?.tracks.flatMap(track => track.clips.map(clip => clip.id)) ?? [],
    ...timeline?.textClips?.map(clip => clip.id) ?? [],
  ].sort()
}

describe('composition upgrade and 0.25 rollback', () => {
  it.each([
    ['v0.20.0-library', 3, 0],
    ['v0.24.0-library', 3, 0],
    ['v0.24.1-pending-asset', 1, 0],
    ['v0.24.1-readonly-open', 3, 4],
    ['v0.24.1-storyboard', 1, 0],
    ['v0.25.0-timeline', 1, 11],
    ['v0.25.1-timeline', 1, 11],
  ] as const)('opens %s without writes and saves every clip under timeline', async (group, projects, clipCount) => {
    const rootDir = makeTempDir('nomi-composition-')
    // Standalone projects ship without the library's settings folder.
    fs.mkdirSync(path.join(rootDir, 'old-user', 'userData'), { recursive: true })
    const world = seedOldUserData(`projects/${group}`, { rootDir })
    const restore = world.activate()
    dirs.root = path.join(world.rootDir, 'old-user')
    const save = vi.fn(async (id: string, input: unknown) => {
      const [, command] = projectSaveRequestSchema.parse([id, input])
      return { ok: true, value: await saveProject(id, command) }
    })
    vi.stubGlobal('window', {
      nomiDesktop: { projects: { read: readProject, readAsync: readProjectAsync, save, listAsync: async () => [] } },
      localStorage: { getItem: () => null, setItem: () => {} },
      dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {},
    })
    try {
      const manifests = fs.readdirSync(dirs.root, { recursive: true, encoding: 'utf8' })
        .filter(file => file.endsWith(path.join('.nomi', 'project.json')))
      expect(manifests).toHaveLength(projects)
      let clips = 0
      for (const relative of manifests) {
        const file = path.join(dirs.root, relative)
        const rootPath = path.dirname(path.dirname(file))
        const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))
        const original = read()
        const { id, name } = original
        const oldTimeline = original.payload.timeline
        const ids = clipIds(oldTimeline)
        clips += ids.length
        bindWorkspaceLocation(world.settingsDir, { id, name, rootPath })
        const before = snapshot(rootPath)
        const revision = useWorkbenchStore.getState().persistRevision
        save.mockClear()
        const service = createWorkbenchProjectPersistenceService({ setActiveProject: () => {}, isActiveProject: key => key === id })
        const project = await service.hydrateProject(id, { signal: new AbortController().signal, assertCurrent: () => {}, readProject: async key => ({ record: await readProjectAsync(key) }) })
        expect(project).not.toBeNull()
        const dispose = service.bindProjectPersistence({
          project: project!, isHydrating: () => false, canPersist: () => true, onSaved: () => {}, onSaveError: error => { throw error },
        })
        let chosen: Record<string, unknown> = {}
        try {
          await persistActiveWorkbenchProjectNow()
          expect(save).not.toHaveBeenCalled()
          expect(snapshot(rootPath)).toEqual(before)
          const state = useWorkbenchStore.getState()
          expect(state.persistRevision).toBe(revision)
          expect(clipIds(state.timeline)).toEqual(ids)
          expect(state.timeline).toMatchObject({
            fps: oldTimeline?.fps ?? 30, scale: oldTimeline?.scale ?? 1, resolution: '1080p', quality: 'standard',
          })
          if (group === 'v0.24.1-storyboard') expect(state.timeline).toMatchObject({ aspects: ['9:16'], aspectAuthority: 'storyboard' })
          // 有画面的老项目选 4:5 是再加一种，原来那种还是主画幅；还没放画面的直接换。
          const hasPicture = state.timeline.tracks.some(track => track.clips.some(clip => clip.type !== 'audio'))
          chosen = hasPicture ? { aspect: state.timeline.aspects![0], otherAspects: ['4:5'], viewAspect: '4:5' } : { aspect: '4:5' }
          state.setCompositionAspect('4:5')
          state.setCompositionResolution('720p')
          state.setCompositionQuality('high')
          await persistActiveWorkbenchProjectNow()
          expect(save).toHaveBeenCalledTimes(1)
          expect(save).toHaveBeenCalledWith(id, expect.objectContaining({ kind: 'content', baseRevision: original.revision ?? 0 }))
        } finally {
          await dispose()
        }
        const saved = read()
        const profile = { ...chosen, aspectAuthority: 'explicit', resolution: '720p', quality: 'high' }
        for (const key of ['previewAspect', 'composition', 'exportResolution', 'exportQuality']) {
          expect(saved.payload).not.toHaveProperty(key)
        }
        expect(saved.payload.timeline).toMatchObject(profile)
        expect((await readLocalProjectAsync(id))?.payload.timeline).toMatchObject(profile)
        const rollback = read025(saved)
        expect(rollback.tracks.flatMap(track => track.clips.map(clip => clip.id))
          .concat(rollback.textClips.map(clip => clip.id)).sort()).toEqual(ids)
        if (oldTimeline) expect(rollback).toEqual(timeline025.parse(oldTimeline))
      }
      expect(clips).toBe(clipCount)
    } finally {
      vi.unstubAllGlobals()
      restore()
      world.cleanup()
    }
  })
})
