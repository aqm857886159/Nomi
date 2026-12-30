import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
const dirs = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: (name: string) => path.join(dirs.root, name), getAppPath: () => process.cwd(), getName: () => 'Nomi', getVersion: () => '0.24.1', on: () => undefined } }))
import { createProject, readProject, saveProject } from './repository'
import { openWorkspaceFolder } from '../workspace/workspaceIpc'
import { createWorkbenchProjectPersistenceService } from '../../src/workbench/project/projectPersistenceService'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { changeAnchorKind, removeAnchor, updateAnchor } from '../../src/workbench/generationCanvas/agent/storyboardPlanEdits'
import type { StoryboardPlan } from '../../src/workbench/generationCanvas/agent/storyboardPlan'
import { migrateLegacyShotKeyframeInput } from '../shared/storyboard/shotFrames'
const fixtureOf = (name: string) => fileURLToPath(new URL(`../../tests/fixtures/old-user-data/projects/${name}`, import.meta.url))
const WORDS_ONLY = 'v0.25.1-storyboard-words-only-cards'
function snapshot(folder: string): Record<string, { bytes: string; mtime: string }> {
  return Object.fromEntries(fs.readdirSync(folder, { recursive: true }).flatMap(name => {
    const relative = String(name), file = path.join(folder, relative)
    return fs.statSync(file).isFile() ? [[relative, { bytes: fs.readFileSync(file).toString('base64'), mtime: fs.statSync(file, { bigint: true }).mtimeNs.toString() }]] : []
  }))
}
it.each(['v0.24.1-storyboard', WORDS_ONLY])('opens a real %s with every authored field and no project writes', async (name) => {
  const fixture = fixtureOf(name)
  dirs.root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-storyboard-upgrade-')))
  vi.stubEnv('NOMI_SETTINGS_DIR', path.join(dirs.root, 'settings'))
  vi.stubEnv('NOMI_PROJECTS_DIR', path.join(dirs.root, 'projects'))
  const folder = path.join(dirs.root, 'old-project')
  fs.cpSync(path.join(fixture, 'project'), folder, { recursive: true })
  const manifest = JSON.parse(fs.readFileSync(path.join(fixture, 'manifest.json'), 'utf8'))
  const originalRecord = JSON.parse(fs.readFileSync(path.join(folder, '.nomi/project.json'), 'utf8'))
  const before = snapshot(folder)
  const save = vi.fn(saveProject)
  const storage = new Map<string, string>()
  vi.stubGlobal('window', { nomiDesktop: { projects: { read: readProject, readAsync: async (id: string) => readProject(id), save } },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} })
  try {
    await openWorkspaceFolder({ rootPath: folder, initialize: false }, { createProject, selectedRootPaths: new Set([folder]), confirmInitialize: () => true, homedir: dirs.root })
    const service = createWorkbenchProjectPersistenceService({ setActiveProject: () => {}, isActiveProject: id => id === manifest.projectId })
    const opened = await service.hydrateProject(manifest.projectId, { signal: new AbortController().signal, assertCurrent: () => {}, readProject: async id => ({ record: readProject(id) }) })
    expect(opened).not.toBeNull()
    const migratePlan = (plan: { shots: unknown[] }) => ({ ...plan, shots: plan.shots.map(migrateLegacyShotKeyframeInput) })
    const expectedDesigns = Object.fromEntries(
      Object.entries(originalRecord.payload.storyboardDesignsByDocumentId as Record<string, Array<{ plan: { shots: unknown[] } }>>).map(
        ([docId, designs]) => [docId, designs.map((item) => ({ ...item, plan: migratePlan(item.plan) }))],
      ),
    )
    expect(opened?.payload).toEqual({
      ...originalRecord.payload,
      storyboardDesignsByDocumentId: expectedDesigns,
      // 属性和对话合成右边一张卡以后，老版分开记的那几项不再读：片库、右边那张卡、时间轴的大小照旧，摆法由大小算出来。
      editingPanelLayout: { sourceWidth: 300, assistantWidth: 390, timelineHeight: 260, visibility: { source: true } },
      timeline: { ...originalRecord.payload.timeline, aspect: '9:16', aspectAuthority: 'storyboard', resolution: '1080p', quality: 'standard' },
    })
    expect(useWorkbenchStore.getState().workbenchDocuments).toEqual(originalRecord.payload.workbenchDocuments)
    const design = useWorkbenchStore.getState().storyboardDesignsByDocumentId[manifest.documentId].find(value => value.id === manifest.designId)
    expect(design?.plan).toEqual(migratePlan(manifest.expectedPlan))
    expect(design?.plan.shots.map(shot => shot.durationSec)).toEqual([5, 8])
    expect(save).not.toHaveBeenCalled()
    expect(snapshot(folder)).toEqual(before)
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    fs.rmSync(dirs.root, { recursive: true, force: true })
  }
})

it('keeps cards that hold only words: readable, renamable, removable, and a real card once given a kind', () => {
  const plan = JSON.parse(fs.readFileSync(path.join(fixtureOf(WORDS_ONLY), 'manifest.json'), 'utf8')).expectedPlan as StoryboardPlan
  const [, style, words] = plan.anchors
  expect([style, words].map(card => [card.kind, card.carrier])).toEqual([['style', 'text'], ['character', 'text']])
  expect(updateAnchor(plan, style.id, { name: 'Look' }).anchors[1]).toEqual({ ...style, name: 'Look' })
  expect(removeAnchor(plan, style.id).anchors.map(card => card.id)).toEqual([plan.anchors[0].id, words.id])
  expect(changeAnchorKind(plan, style.id, 'scene').anchors[1]).toMatchObject({ kind: 'scene', carrier: 'visual', description: style.description })
})
