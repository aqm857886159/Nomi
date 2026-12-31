import { beforeEach, describe, expect, it, vi } from 'vitest'
import { projectBackupIndexKey, projectBackupKey, projectRecordKey } from './projectStorage'
import { persistNewProject, deleteLocalProject, listLocalProjects, readLocalProject, renameLocalProject, saveProjectRecord } from './projectRepository'
import { isEmptyStoryboardPlan, isUntouchedStarterPlan } from '../generationCanvas/agent/storyboardPlan'
import { planDefaultAspect, resolveShotParams } from '../generationCanvas/agent/storyboardShotScope'
import { migrateProjectRecord } from './projectCategoryMigration'
import { getDesktopBridge } from '../../desktop/bridge'
import type { DesktopBridge } from '../../desktop/bridge'

vi.mock('../../desktop/bridge', () => ({
  getDesktopBridge: vi.fn(),
}))

const mockedGetDesktopBridge = vi.mocked(getDesktopBridge)

// 只实现 projects.create，其余口子留空桩。逐字段 as 是刻意的（"这个口子本测试不用"），
// 但整体不加 as DesktopBridge——那样会把「少实现了一个必填口子」也一并盖住。
function stubBridge(projectsOverride: Partial<DesktopBridge['projects']>): DesktopBridge {
  return {
    platform: 'darwin',
    video: {} as DesktopBridge['video'],
    screenshot: {} as DesktopBridge['screenshot'],
    videoDepth: {} as DesktopBridge['videoDepth'],
    onboarding: {} as DesktopBridge['onboarding'],
    skill: {} as DesktopBridge['skill'],
    workspace: {} as DesktopBridge['workspace'],
    projects: projectsOverride as DesktopBridge['projects'],
    assets: {} as DesktopBridge['assets'],
    exports: {} as DesktopBridge['exports'],
    tasks: {} as DesktopBridge['tasks'],
    modelCatalog: {} as DesktopBridge['modelCatalog'],
    connector: {} as DesktopBridge['connector'],
  }
}

describe('projectRepository workspace project creation', () => {
  beforeEach(() => {
    mockedGetDesktopBridge.mockReset()
  })

  it('desktop persistNewProject does not pass arbitrary rootPath through projects.create', async () => {
    const create = vi.fn(async (record: unknown) => ({ ...(record as object), id: 'desktop-id' }))
    mockedGetDesktopBridge.mockReturnValue(stubBridge({ create }))

    await persistNewProject('Desktop Project', undefined, { rootPath: '/Users/me/Work/Nomi Project' })

    expect(create).toHaveBeenCalledWith(expect.not.objectContaining({ rootPath: expect.any(String) }))
  })

  it('browser fallback still creates local project without rootPath', async () => {
    mockedGetDesktopBridge.mockReturnValue(null)

    const record = await persistNewProject('Browser Project')

    expect(record).toMatchObject({ name: 'Browser Project', version: 1 })
    expect('rootPath' in record).toBe(false)
  })

  it('new blank projects expose an empty two-row storyboard starter', async () => {
    mockedGetDesktopBridge.mockReturnValue(null)

    const record = await persistNewProject('空白项目')
    const payload = record.payload
    const documentId = payload.activeDocumentId
    expect(payload.workbenchDocuments?.[0]?.id).toBe(documentId)
    const starter = documentId ? payload.storyboardDesignsByDocumentId?.[documentId]?.[0]?.plan : undefined

    expect(starter).toMatchObject({ title: '', anchors: [], profileKey: 'genre.free-form' })
    expect(starter!.aspectRatio).toBeUndefined()
    expect(isUntouchedStarterPlan(starter!)).toBe(true)
    expect(resolveShotParams(starter!, starter!.shots[0]!)).toEqual({ aspect_ratio: '16:9' })
    expect(isEmptyStoryboardPlan(starter!)).toBe(true)
    expect(planDefaultAspect(starter!)).toBe('16:9')
    expect(starter?.shots).toHaveLength(2)
    expect(starter?.shots.map((shot) => ({ index: shot.index, prompt: shot.prompt, anchorIds: shot.anchorIds }))).toEqual([
      { index: 1, prompt: '', anchorIds: [] },
      { index: 2, prompt: '', anchorIds: [] },
    ])
  })

  it('reading an existing project preserves legacy storyboard plans without aspectRatio', () => {
    const legacyPlan = {
      title: '老项目分镜',
      anchors: [],
      shots: [{ index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '旧镜' }],
    }
    const v2Record = {
      id: 'ws-legacy-aspect',
      name: 'Legacy Aspect Project',
      version: 2,
      createdAt: 1,
      updatedAt: 2,
      savedAt: 2,
      revision: 3,
      payload: {
        workbenchDocuments: [{ id: 'doc-legacy', version: 1, title: '旧稿', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }],
        activeDocumentId: 'doc-legacy',
        timeline: null,
        generationCanvas: { nodes: [], edges: [], selectedNodeIds: [], groups: [] },
        storyboardDesignsByDocumentId: {
          'doc-legacy': [{
            id: 'sb-legacy',
            documentId: 'doc-legacy',
            title: '老项目分镜',
            plan: legacyPlan,
            committed: false,
            status: 'draft',
            sourceDocumentUpdatedAt: 1,
            createdAt: 1,
            updatedAt: 2,
          }],
        },
      },
    }
    mockedGetDesktopBridge.mockReturnValue(stubBridge({ read: vi.fn(() => v2Record) }))
    const opened = readLocalProject('ws-legacy-aspect')
    const reopenedPlan = opened?.payload.storyboardDesignsByDocumentId?.['doc-legacy']?.[0]?.plan
    expect(reopenedPlan?.aspectRatio).toBeUndefined()
    expect(planDefaultAspect(reopenedPlan!)).toBe('')
  })

  it('same project title still creates independent project records', async () => {
    mockedGetDesktopBridge.mockReturnValue(null)

    const first = await persistNewProject('Storyboard')
    const second = await persistNewProject('Storyboard')

    expect(second.id).not.toBe(first.id)
    expect(second.name).toBe(first.name)
  })

  it('stamps seedKey onto programmatically seeded projects (idempotent example seeding, audit A8)', async () => {
    // seedKey 是播种身份：程序化播种用它判断「这个示例已播过」。名字不是身份——
    // 此前以 projectName 重复 persistNewProject 堆出几十个重名示例项目。
    const create = vi.fn(async (record: unknown) => record)
    mockedGetDesktopBridge.mockReturnValue(stubBridge({ create }))

    await persistNewProject('示例：30 秒产品介绍', undefined, { seedKey: 'example:product-demo' })

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ seedKey: 'example:product-demo' }))

    mockedGetDesktopBridge.mockReturnValue(null)
    const record = await persistNewProject('手动项目')
    expect('seedKey' in record).toBe(false)
  })

  it('stamps draft:true on a freshly created blank project (no seedKey, no rootPath)', async () => {
    // 草稿态：新建空白零编辑会被启动 GC 回收。example（有 seedKey）/打开文件夹（有 rootPath）不打标记。
    const create = vi.fn(async (record: unknown) => record)
    mockedGetDesktopBridge.mockReturnValue(stubBridge({ create }))

    await persistNewProject('新建空白')
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ draft: true }))

    create.mockClear()
    await persistNewProject('示例', undefined, { seedKey: 'example:product-demo' })
    expect(create).toHaveBeenCalledWith(expect.not.objectContaining({ draft: true }))

    create.mockClear()
    await persistNewProject('外部', undefined, { rootPath: '/Users/me/Work/Folder' })
    expect(create).toHaveBeenCalledWith(expect.not.objectContaining({ draft: true }))
  })

  describe('creation invariants (single ProjectCreationSpec construction point)', () => {
    // 防整类创建 bug（审计 A4/A11）：无论哪个入口拼装的创建规格，落地记录都必须满足
    // 同一组不变量——分类齐备、默认节点出生即带 categoryId、身份字段（seedKey/draft）
    // 互斥正确、且过分类迁移必须 no-op（alreadyMigrated）。否则「新建空白被当 legacy
    // 迁移删默认节点」会从任意入口复发。
    beforeEach(() => {
      // 浏览器降级：persistNewProject 返回本地记录（不经 IPC），可对记录断言。
      mockedGetDesktopBridge.mockReturnValue(null)
    })

    it('blank project: draft + no seedKey + builtin categories + 空画布默认 + migration no-op', async () => {
      const record = await persistNewProject()

      expect(record.draft).toBe(true)
      expect('seedKey' in record).toBe(false)
      expect(record.payload.categories!.length).toBeGreaterThan(0)
      // 新建空白项目默认空画布（用户拍板 2026-06-15：删了「剧本片段 + 关键画面」预设两卡）。
      // 进画布即空 → CanvasEmptyState 引导；主链路靠创作区拆镜头灌节点。
      expect(record.payload.generationCanvas.nodes).toHaveLength(0)

      // 空画布天然是「已迁移形态」（无节点可迁移）→ 分类迁移仍 no-op，不弹「已升级」toast。
      const { diagnostic } = migrateProjectRecord(record)
      expect(diagnostic.alreadyMigrated).toBe(true)
      expect(diagnostic.removedNodes).toBe(0)
      expect(diagnostic.migratedNodes).toBe(0)
    })

    it('example project: seedKey + not draft + 空画布默认 + migration still no-op', async () => {
      const record = await persistNewProject('示例：30 秒产品介绍', undefined, {
        seedKey: 'example:product-demo',
      })

      expect(record.seedKey).toBe('example:product-demo')
      expect('draft' in record).toBe(false)
      // 示例项目内容 = 创作区故事稿（buildStoryDocument），不预建画布节点 → 画布同样默认空。
      expect(record.payload.generationCanvas.nodes).toHaveLength(0)

      const { diagnostic } = migrateProjectRecord(record)
      expect(diagnostic.alreadyMigrated).toBe(true)
      expect(diagnostic.removedNodes).toBe(0)
    })
  })

  it('reads a workspace manifest record (version 2, nested payload) without throwing', () => {
    // Regression: the workspace folder migration writes version:2 manifests
    // (.nomi/project.json) with a nested payload + lastKnownRootPath. The
    // renderer previously only accepted version:1 and mis-routed v2 records
    // through the legacy normalizer, throwing "payload 缺少必要字段".
    const v2Record = {
      id: 'ws-1',
      name: 'Workspace Project',
      version: 2,
      createdAt: 1,
      updatedAt: 2,
      savedAt: 2,
      revision: 9,
      lastKnownRootPath: '/Users/me/Work/Nomi Project',
      payload: {
        workbenchDocument: {
          version: 1,
          title: '',
          contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [] }] },
          updatedAt: 1,
        },
        timeline: {
          version: 1,
          fps: 30,
          scale: 1,
          playheadFrame: 0,
          tracks: [
            { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
            { id: 'videoTrack', type: 'video', label: '媒体轨', clips: [] },
          ],
        },
        generationCanvas: { nodes: [], edges: [], selectedNodeIds: [], groups: [] },
        categories: [],
      },
    }
    const read = vi.fn(() => v2Record)
    mockedGetDesktopBridge.mockReturnValue(stubBridge({ read }))

    const record = readLocalProject('ws-1')

    expect(record).toMatchObject({ id: 'ws-1', name: 'Workspace Project', version: 1 })
    expect(record?.payload.workbenchDocuments![0].version).toBe(1)
    // 三轨：旧 2 轨工程加载时 normalizeTimeline 自动补音频轨（migration，幂等）。
    expect(record?.payload.timeline.tracks).toHaveLength(3)
    expect(record?.payload.timeline.tracks.map((t) => t.type)).toEqual(['image', 'video', 'audio'])
  })

  it('opens a freshly-initialized workspace (minimal payload) as an empty default project', () => {
    // Regression: "打开文件夹" on an existing folder writes a minimal manifest
    // payload (just { rootPath }) with no workbenchDocument/timeline/canvas.
    // The renderer used to throw "本地项目记录损坏" → hydrate rejected silently
    // → the project card "打不开". It must now open as an empty project.
    const emptyManifest = {
      id: 'ws-music',
      name: 'Music',
      version: 2,
      createdAt: 1,
      updatedAt: 1,
      savedAt: 1,
      revision: 0,
      lastKnownRootPath: '/Users/me/Music',
      payload: { rootPath: '/Users/me/Music' },
    }
    const read = vi.fn(() => emptyManifest)
    mockedGetDesktopBridge.mockReturnValue(stubBridge({ read }))

    const record = readLocalProject('ws-music')

    expect(record).toMatchObject({ id: 'ws-music', name: 'Music', version: 1 })
    expect(record?.payload.workbenchDocuments![0].version).toBe(1)
    expect(record?.payload.timeline.tracks.length).toBeGreaterThan(0)
    expect(Array.isArray(record?.payload.generationCanvas.nodes)).toBe(true)
  })
})


it('passes the original background binding through the existing desktop save call', async () => {
  const expectedBinding = { projectId: 'project-a', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 3 }
  mockedGetDesktopBridge.mockReturnValue(null)
  const fixture = await persistNewProject('Original')
  const record = { ...fixture, id: expectedBinding.projectId, immutableProjectUuid: expectedBinding.immutableProjectUuid, projectGeneration: expectedBinding.projectGeneration }
  const receipt = { ...record, revision: (record.revision ?? 0) + 1 }
  const save = vi.fn().mockResolvedValueOnce({ ok: true, value: receipt })
  mockedGetDesktopBridge.mockReturnValue(stubBridge({ read: () => record, save }))
  await expect(saveProjectRecord(record.id, record.payload, expectedBinding, { viewportsOnly: true, previousRecord: record }))
    .rejects.toThrow(/binding/i)
  expect(save).not.toHaveBeenCalled()
  await expect(saveProjectRecord(record.id, record.payload, expectedBinding, { previousRecord: record })).resolves.toEqual(receipt)
  expect(save).toHaveBeenCalledExactlyOnceWith(record.id, {
    kind: 'content', baseRevision: record.revision, expectedBinding, payload: record.payload,
  })
})

function installBrowserStorage() {
  const data = new Map<string, string>()
  vi.stubGlobal('window', { localStorage: {
    get length() { return data.size },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  } })
  return data
}

it('browser deletion survives an in-flight save and preserves another project’s backup index', async () => {
  mockedGetDesktopBridge.mockReturnValue(null)
  const data = installBrowserStorage()
  try {
    const project = await persistNewProject()
    const neighbor = projectBackupIndexKey(project.id + '2')
    data.set(neighbor, '[2]')
    data.set(projectBackupIndexKey(project.id), '[1]')
    const pending = saveProjectRecord(project.id, project.payload)
    await deleteLocalProject(project.id, 'unbind')
    await expect(pending).rejects.toThrow('Missing project')
    expect(data.has(projectRecordKey(project.id))).toBe(false)
    expect(data.has(projectBackupIndexKey(project.id))).toBe(false)
    expect(data.get(neighbor)).toBe('[2]')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('delayed browser save after deletion does not resurrect the project (including previousRecord: null)', async () => {
  mockedGetDesktopBridge.mockReturnValue(null)
  const data = installBrowserStorage()
  try {
    const project = await persistNewProject('To Delete')
    const survivor = await persistNewProject('Survivor')
    await deleteLocalProject(project.id, 'unbind')

    await expect(saveProjectRecord(project.id, project.payload)).rejects.toThrow('Missing project')
    await expect(saveProjectRecord(project.id, project.payload, undefined, { previousRecord: null })).rejects.toThrow('Missing project')
    await expect(saveProjectRecord(project.id, project.payload, undefined, { previousRecord: project })).rejects.toThrow('Missing project')

    expect(data.has(projectRecordKey(project.id))).toBe(false)
    expect(data.has(projectBackupKey(project.id))).toBe(false)
    expect(data.has(projectBackupIndexKey(project.id))).toBe(false)
    expect(readLocalProject(project.id)).toBeNull()
    expect((await listLocalProjects()).map((item) => item.id)).toEqual([survivor.id])

    // Legitimate newly created project still saves normally (even with previousRecord: null).
    const savedSurvivor = await saveProjectRecord(survivor.id, survivor.payload, undefined, { previousRecord: null })
    expect(savedSurvivor.revision).toBe(1)
    expect(readLocalProject(survivor.id)?.revision).toBe(1)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('overlapping browser save and consecutive renames keep revision strictly monotonic and backup <= live', async () => {
  mockedGetDesktopBridge.mockReturnValue(null)
  const data = installBrowserStorage()
  try {
    const project = await persistNewProject('Initial Name')
    expect(project.revision).toBe(0)

    const pendingSave = saveProjectRecord(project.id, project.payload)
    // 两次改名都按实际看到的名称提交。r0 正文不能借用后来才看见的版本。
    const rename1 = renameLocalProject(project, 'Rename One')
    const afterFirst = readLocalProject(project.id)!
    expect(afterFirst.name).toBe('Rename One')
    const rename2 = renameLocalProject(afterFirst, 'Rename Two')
    const [renamed1, renamed2] = await Promise.all([
      rename1, rename2, expect(pendingSave).rejects.toThrow('project_binding_stale'),
    ])
    expect(renamed1).toMatchObject({ previousName: 'Initial Name', name: 'Rename One', parentRevision: 0, revision: 1 })
    expect(renamed2).toMatchObject({ previousName: 'Rename One', name: 'Rename Two', parentRevision: 1, revision: 2 })
    await expect(renameLocalProject(project, 'Rename Two')).rejects.toMatchObject({
      reason: { kind: 'name-conflict', currentName: 'Rename Two' },
    })
    const afterSecond = readLocalProject(project.id)!
    expect(afterSecond.revision).toBe(2)
    const saved = await saveProjectRecord(project.id, afterSecond.payload, undefined, { previousRecord: afterSecond })
    expect(saved.revision).toBe(3)
    expect(saved.name).toBe('Rename Two')

    const live = JSON.parse(data.get(projectRecordKey(project.id)) || 'null') as { revision: number; name: string }
    const backup = JSON.parse(data.get(projectBackupKey(project.id)) || 'null') as { revision: number; name: string }
    const backupIndex = JSON.parse(data.get(projectBackupIndexKey(project.id)) || '[]') as number[]

    expect(live.revision).toBe(3)
    expect(live.name).toBe('Rename Two')
    expect(backup.revision).toBe(2)
    expect(backup.revision).toBeLessThanOrEqual(live.revision)
    expect(backupIndex).toEqual([2])
    expect(Math.max(...backupIndex)).toBeLessThanOrEqual(live.revision)

    const listed = (await listLocalProjects()).find((item) => item.id === project.id)
    expect(listed?.revision).toBe(3)
    expect(listed?.name).toBe('Rename Two')

    // 同一份 r3 发出的两条正文只可写一次。另一条必须重新读 r4 才能提交。
    const concurrent = await Promise.allSettled([
      saveProjectRecord(project.id, saved.payload),
      saveProjectRecord(project.id, saved.payload),
    ])
    expect(concurrent).toEqual([
      { status: 'fulfilled', value: expect.objectContaining({ revision: 4, name: 'Rename Two' }) },
      { status: 'rejected', reason: expect.objectContaining({ message: 'project_binding_stale' }) },
    ])
    const afterConcurrent = readLocalProject(project.id)!
    expect(afterConcurrent.revision).toBe(4)
    const retried = await saveProjectRecord(project.id, afterConcurrent.payload, undefined, { previousRecord: afterConcurrent })
    expect(retried.revision).toBe(5)
    const finalLive = JSON.parse(data.get(projectRecordKey(project.id)) || 'null') as { revision: number }
    const finalBackup = JSON.parse(data.get(projectBackupKey(project.id)) || 'null') as { revision: number }
    expect(finalLive.revision).toBe(5)
    expect(finalBackup.revision).toBe(4)
    expect(finalBackup.revision).toBeLessThanOrEqual(finalLive.revision)
  } finally {
    vi.unstubAllGlobals()
  }
})
