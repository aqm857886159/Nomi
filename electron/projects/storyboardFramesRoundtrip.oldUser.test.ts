import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { buildWorld, seedOldUserData } from '../../tests/world'
import type { ProjectSaveCommand } from '../shared/contracts/projectSave'
import { LEGACY_KEYFRAME_FRAME_ID, type ShotFrame } from '../shared/storyboard/shotFrames'
import { createProject, readProject, readProjectAsync, saveProject } from './repository'
import { openWorkspaceFolder } from '../workspace/workspaceIpc'
import { withWorkspaceManifestTransactionSync } from '../workspace/workspaceManifestTransaction'
import { workspaceProjectFile } from '../workspace/workspacePaths'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { storyboardShotToCreateNodesArgs, type PlanShot } from '../../src/workbench/generationCanvas/agent/storyboardPlan'
import { findShotFrameNode, findShotKeyframeNode } from '../../src/workbench/creation/storyboard/exec/storyboardNodeBinding'
import { createWorkbenchProjectPersistenceService } from '../../src/workbench/project/projectPersistenceService'
import { persistActiveWorkbenchProjectNow } from '../../src/workbench/project/workbenchProjectSession'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'

const dirs = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => path.join(dirs.root, name),
    getAppPath: () => process.cwd(),
    getName: () => 'Nomi',
    getVersion: () => '0.25.1',
    on: () => undefined,
  },
}))

function seedStoryboardFixture(prefix: string) {
  const tempRoot = makeTempDir(prefix)
  fs.mkdirSync(path.join(tempRoot, 'old-user', 'userData'), { recursive: true })
  const seeded = seedOldUserData('projects/v0.24.1-storyboard', { rootDir: tempRoot })
  const manifest = JSON.parse(
    fs.readFileSync(path.join(tempRoot, 'old-user', 'manifest.json'), 'utf8'),
  ) as { projectId: string; documentId: string; designId: string }
  const folder = path.join(tempRoot, 'old-user', 'project')
  return {
    folder,
    manifest,
    cleanup: () => {
      seeded.cleanup()
      fs.rmSync(tempRoot, { recursive: true, force: true })
    },
  }
}

function snapshot(folder: string): Record<string, { bytes: string; mtime: string }> {
  return Object.fromEntries(fs.readdirSync(folder, { recursive: true }).flatMap((entry) => {
    const relative = String(entry)
    const file = path.join(folder, relative)
    return fs.statSync(file).isFile()
      ? [[relative, { bytes: fs.readFileSync(file).toString('base64'), mtime: fs.statSync(file, { bigint: true }).mtimeNs.toString() }]]
      : []
  }))
}

/**
 * 照 `git show v0.25.1:electron/shared/storyboard/storyboardPlanSchema.ts` 复制的 0.25.1 镜头 schema（无 passthrough），
 * 用来在测试里模拟 0.25.1 打开项目、剥掉不认识的新字段、改另一镜再按 0.25.1 `workspaceManifest.replace`
 * （`{ ...mainRawBaseline, ...nextRaw }`）写盘。
 */
const v0251RefBindingsSchema = z.record(z.string(), z.array(z.object({
  url: z.string().min(1),
  name: z.string().optional(),
  sourceNodeId: z.string().min(1).optional(),
  anchorId: z.string().min(1).optional(),
  ignore: z.string().optional(),
})))

const v0251PlanShotSchema = z.object({
  index: z.number().int(),
  shotId: z.string().min(1).optional(),
  sceneId: z.string().min(1).optional(),
  shotKind: z.enum(['image', 'video']).optional(),
  durationSec: z.number().finite(),
  anchorIds: z.array(z.string()),
  referenceBindings: v0251RefBindingsSchema.optional(),
  autoReferenced: z.array(z.string()).optional(),
  prompt: z.string(),
  promptSegments: z.array(z.object({ key: z.string().min(1), start: z.number().int().min(0), end: z.number().int().min(0) })).optional(),
  modelKey: z.string().optional(),
  modelVendor: z.string().optional(),
  modeId: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  variationType: z.enum(['large', 'medium', 'small']).optional(),
  camIdx: z.number().int().min(0).optional(),
  ffDesc: z.string().optional(),
  lfDesc: z.string().optional(),
  motionDesc: z.string().optional(),
  continuity: z.union([z.string(), z.number().finite(), z.record(z.string(), z.unknown())]).optional(),
  keyframe: z.object({
    enabled: z.boolean().optional(),
    prompt: z.string().optional(),
    modelKey: z.string().optional(),
    modelVendor: z.string().optional(),
    modeId: z.string().optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  }).optional(),
})

function simulateV0251EditAndSave(
  rootPath: string,
  editShots: (shots: Array<z.infer<typeof v0251PlanShotSchema>>) => Array<z.infer<typeof v0251PlanShotSchema>>,
): void {
  withWorkspaceManifestTransactionSync(rootPath, (tx) => {
    const raw = tx.readJson(tx.manifestPath) as Record<string, unknown>
    const payload = structuredClone(raw.payload) as Record<string, unknown>
    const designsByDoc = payload.storyboardDesignsByDocumentId as Record<string, Array<{ plan: { shots: unknown[] } }>>
    for (const designs of Object.values(designsByDoc)) {
      for (const design of designs) {
        const stripped = design.plan.shots.map((shot) => v0251PlanShotSchema.parse(shot))
        design.plan.shots = editShots(stripped)
      }
    }
    // 0.25.1 workspaceManifest.ts:407: `let merged = { ...(mainRawBaseline ?? {}), ...nextRaw }`
    const merged = {
      ...raw,
      revision: (typeof raw.revision === 'number' ? raw.revision : 0) + 1,
      updatedAt: Date.now(),
      savedAt: Date.now(),
      payload,
    }
    tx.replaceJson(tx.manifestPath, merged)
  })
}

const releases: Array<() => Promise<void>> = []
const cleanups: Array<() => void> = []

async function openAt(folder: string, projectId: string): Promise<void> {
  for (const release of releases.splice(0)) await release()
  await openWorkspaceFolder(
    { rootPath: folder, initialize: false },
    { createProject, selectedRootPaths: new Set([folder]), confirmInitialize: () => true, homedir: dirs.root },
  )
  const service = createWorkbenchProjectPersistenceService({
    setActiveProject: () => {},
    isActiveProject: () => true,
  })
  const project = await service.hydrateProject(projectId, {
    signal: new AbortController().signal,
    assertCurrent: () => {},
    readProject: async (id) => ({ record: await readProjectAsync(id) }),
  })
  expect(project).not.toBeNull()
  releases.push(
    service.bindProjectPersistence({
      project: project!,
      isHydrating: () => false,
      canPersist: () => true,
      onSaved: () => {},
      onSaveError: (error) => { throw error },
    }),
  )
}

beforeEach(() => {
  const storage = new Map<string, string>()
  const save = async (id: string, command: ProjectSaveCommand) => ({ ok: true, value: await saveProject(id, structuredClone(command)) })
  vi.stubGlobal('window', {
    nomiDesktop: {
      projects: { read: readProject, readAsync: readProjectAsync, listAsync: async () => [], save },
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    setTimeout,
    clearTimeout,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const release of releases.splice(0)) await release()
  vi.unstubAllGlobals()
  for (const cleanup of cleanups.splice(0)) cleanup()
})

describe('分镜多画面存盘：旧项目迁移与 0.25.1 往返', () => {
  it('v0.24.1-storyboard 只读打开不写盘，两镜手写首帧提示词都找得回：开着接回原图和结果，关着留作可恢复草稿不出图不计费', async () => {
    const world = buildWorld({ projects: [], builtinSeeds: false })
    dirs.root = world.rootDir
    const seeded = seedStoryboardFixture('nomi-99a-v0241-')
    cleanups.push(world.activate(), world.cleanup, seeded.cleanup)

    const { folder, manifest } = seeded
    const before = snapshot(folder)

    // 1. 只读打开真实 v0.24.1 夹具：磁盘字节与时间戳一字不动
    await openAt(folder, manifest.projectId)
    expect(snapshot(folder)).toEqual(before)

    const design = useWorkbenchStore.getState().storyboardDesignsByDocumentId[manifest.documentId]
      ?.find((item) => item.id === manifest.designId)
    expect(design).toBeDefined()
    const [shot1, shot2] = design!.plan.shots

    // 镜 1（开着）：迁成 frames[0]，稳定 ID = frame-1，旧 keyframe 不再留在内存中
    expect(shot1.frames).toEqual([
      { id: LEGACY_KEYFRAME_FRAME_ID, source: { kind: 'generate', prompt: 'Keep this authored first frame' } },
    ])
    expect((shot1 as Record<string, unknown>).keyframe).toBeUndefined()

    // 镜 2（关着）：留成可恢复草稿 inactiveFirstFrameDraft，frames 为空 → 不建首帧图节点、不出图、不计费
    expect(shot2.frames).toBeUndefined()
    expect(shot2.inactiveFirstFrameDraft).toEqual({ prompt: 'Keep this authored first frame' })
    expect((shot2 as Record<string, unknown>).keyframe).toBeUndefined()
    const shot2Args = storyboardShotToCreateNodesArgs(design!.plan, shot2, {
      creationDocumentId: manifest.documentId,
      storyboardDesignId: manifest.designId,
    })
    expect(shot2Args.nodes.some((node) => node.storyboardKeyframe)).toBe(false)

    // 2. 带有既有已采用结果的旧首帧画布节点：开着的镜 1 直接接回原节点和结果，且重复迁移 ID 稳定
    const adoptedLegacyNode: GenerationCanvasNode = {
      id: 'node-legacy-kf-1',
      kind: 'image',
      title: '镜 1 首帧',
      prompt: 'Keep this authored first frame',
      position: { x: 0, y: 0 },
      status: 'success',
      result: { id: 'res-kf-1', type: 'image', url: 'nomi-local://asset/p/assets/kf1.png', createdAt: 1700000000000 },
      history: [{ id: 'res-kf-1', type: 'image', url: 'nomi-local://asset/p/assets/kf1.png', createdAt: 1700000000000 }],
      meta: { storyboardDesignId: manifest.designId, shotId: 'shot-1', storyboardKeyframe: true },
    }
    const boundByFrameId = findShotFrameNode([adoptedLegacyNode], manifest.designId, shot1, LEGACY_KEYFRAME_FRAME_ID)
    expect(boundByFrameId?.id).toBe('node-legacy-kf-1')
    expect(boundByFrameId?.result?.id).toBe('res-kf-1')
    expect(findShotKeyframeNode([adoptedLegacyNode], manifest.designId, shot1)?.id).toBe('node-legacy-kf-1')
    expect(findShotKeyframeNode([adoptedLegacyNode], manifest.designId, shot2)).toBeNull()
  })

  it('新格式存盘经 0.25.1 读写（改另一镜再存）后重开：画面顺序、提示词、首尾、角色图、过渡词、结果与草稿逐项一致', async () => {
    const world = buildWorld({ projects: [], builtinSeeds: false })
    dirs.root = world.rootDir
    const seeded = seedStoryboardFixture('nomi-99a-v0251-')
    cleanups.push(world.activate(), world.cleanup, seeded.cleanup)

    const { folder, manifest } = seeded

    await openAt(folder, manifest.projectId)

    const extension = { futureCrop: { focus: [0, 1], locked: false } }
    const frames: ShotFrame[] = [
      {
        ...extension,
        id: 'frame-1',
        role: 'first',
        source: {
          ...extension,
          kind: 'generate',
          prompt: '红衣林夏推开玻璃门 @Reader',
          modelKey: 'gpt-image-2',
          modelVendor: 'apimart',
          modeId: 'edit',
          variantId: 'pro',
          params: { aspect_ratio: '9:16' },
          referenceBindings: {
            image_ref: [{ url: 'https://example.invalid/old-reader.png', name: 'Reader', anchorId: 'anchor-1' }],
          },
          autoReferenced: ['anchor-1', 'anchor-removed'],
        },
      },
      {
        id: 'frame-2',
        source: {
          kind: 'asset',
          binding: { url: 'nomi-local://asset/p/assets/mid-a.png', name: '站台灯牌' },
        },
      },
      {
        id: 'frame-3',
        source: {
          kind: 'previous-tail',
          sourceShotId: 'shot-0',
          sourceNodeId: 'node-prev-video',
          sourceResultId: 'res-prev-video-1',
          binding: { url: 'nomi-local://asset/p/assets/prev-tail.png', name: '上镜尾帧', sourceNodeId: 'node-prev-video' },
        },
      },
      {
        id: 'frame-4',
        source: {
          kind: 'asset',
          binding: { url: 'nomi-local://asset/p/assets/mid-a.png', name: '站台灯牌' },
        },
      },
      {
        id: 'frame-5',
        role: 'last',
        source: {
          kind: 'generate',
          prompt: '列车停稳，怀表表盖合上',
          modelKey: 'gpt-image-2',
          modelVendor: 'apimart',
        },
      },
    ]
    const frameTransitions = [
      { fromFrameId: 'frame-1', toFrameId: 'frame-2', prompt: '镜头推向雨中玻璃门' },
      { fromFrameId: 'frame-2', toFrameId: 'frame-3', prompt: '灯牌闪烁切到站台' },
      { fromFrameId: 'frame-3', toFrameId: 'frame-4', prompt: '列车驶过带起风衣' },
      { fromFrameId: 'frame-4', toFrameId: 'frame-5', prompt: '怀表特写落定' },
    ]
    const endpointChoice = { modelKey: 'kling-v4', modeId: 'i2v', frameIds: ['frame-2', 'frame-4'] as [string, string] }
    const inactiveDraft = {
      ...extension,
      prompt: '保留给镜 2 的未启用首帧草稿',
      modelKey: 'gpt-image-2',
      referenceBindings: {
        image_ref: [{ url: 'https://example.invalid/old-reader.png', name: 'Reader', anchorId: 'anchor-1' }],
      },
      autoReferenced: ['anchor-1'],
    }

    // 1. 新版写入多画面 + 绑定帧节点结果并保存
    const adoptedFrameNode: GenerationCanvasNode = {
      id: 'node-shot1-frame1',
      kind: 'image',
      title: '镜 1 · 画面 1',
      prompt: '红衣林夏推开玻璃门 @Reader',
      position: { x: 120, y: 80 },
      status: 'success',
      result: { id: 'res-s1-f1', type: 'image', url: 'nomi-local://asset/p/assets/s1-f1.png', createdAt: 1700000100000, versionNo: 1 },
      history: [{ id: 'res-s1-f1', type: 'image', url: 'nomi-local://asset/p/assets/s1-f1.png', createdAt: 1700000100000, versionNo: 1 }],
      meta: {
        storyboardDesignId: manifest.designId,
        shotId: 'shot-1',
        storyboardFrameId: 'frame-1',
        storyboardKeyframe: true,
      },
    }
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [adoptedFrameNode],
      edges: [],
      selectedNodeIds: [],
      groups: [],
      workflowTemplates: [],
    }, manifest.projectId)

    useWorkbenchStore.getState().editStoryboardPlan(
      { documentId: manifest.documentId, designId: manifest.designId },
      (latest) => ({
        ...latest,
        shots: latest.shots.map((shot) => {
          if (shot.shotId === 'shot-1') {
            return { ...shot, frames, frameTransitions, endpointChoice }
          }
          if (shot.shotId === 'shot-2') {
            return { ...shot, inactiveFirstFrameDraft: inactiveDraft }
          }
          return shot
        }),
      }),
    )
    await persistActiveWorkbenchProjectNow()

    const savedOnDisk = JSON.parse(fs.readFileSync(workspaceProjectFile(folder), 'utf8')) as Record<string, unknown>
    expect(savedOnDisk.version).toBe(2)
    expect(savedOnDisk.storyboardFramesV1).toBeDefined()

    // 2. 用 0.25.1 的读写逻辑打开（剥掉不认得的新字段）、修改镜 2 提示词再存盘
    simulateV0251EditAndSave(folder, (shots) =>
      shots.map((shot) => (shot.shotId === 'shot-2' ? { ...shot, prompt: 'Edited in v0.25.1' } : shot)),
    )

    // 证实 0.25.1 确实把 payload 里的 frames/frameTransitions/endpointChoice 剥掉了，但外层保驾字段还在
    const afterV0251 = JSON.parse(fs.readFileSync(workspaceProjectFile(folder), 'utf8')) as Record<string, unknown>
    const strippedShots = (
      (afterV0251.payload as Record<string, unknown>).storyboardDesignsByDocumentId as Record<string, Array<{ plan: { shots: Array<Record<string, unknown>> } }>>
    )[manifest.documentId][0].plan.shots
    expect(strippedShots[0].frames).toBeUndefined()
    expect(strippedShots[0].frameTransitions).toBeUndefined()
    expect(strippedShots[0].endpointChoice).toBeUndefined()
    expect(strippedShots[1].inactiveFirstFrameDraft).toBeUndefined()
    expect(afterV0251.storyboardFramesV1).toBeDefined()

    // 3. 新版重新打开（只读不写盘），逐项核对
    const bytesAfterV0251 = fs.readFileSync(workspaceProjectFile(folder), 'utf8')
    await openAt(folder, manifest.projectId)
    expect(fs.readFileSync(workspaceProjectFile(folder), 'utf8')).toBe(bytesAfterV0251)

    const reopened = useWorkbenchStore.getState().storyboardDesignsByDocumentId[manifest.documentId]
      ?.find((item) => item.id === manifest.designId)
    const [reopenedShot1, reopenedShot2] = reopened!.plan.shots
    expect(reopenedShot1.frames).toEqual(frames)
    expect(reopenedShot1.frameTransitions).toEqual(frameTransitions)
    expect(reopenedShot1.endpointChoice).toEqual(endpointChoice)
    expect(reopenedShot2.prompt).toBe('Edited in v0.25.1')
    expect(reopenedShot2.inactiveFirstFrameDraft).toEqual(inactiveDraft)

    const reopenedNode = findShotFrameNode(useGenerationCanvasStore.getState().nodes, manifest.designId, reopenedShot1, 'frame-1')
    expect(reopenedNode?.result).toEqual(adoptedFrameNode.result)
    expect(reopenedNode?.history).toEqual(adoptedFrameNode.history)

    // 4. 回到 0.25.1 又在同一镜（shot-1）新开/改了首帧再保存：两样都不丢，0.25.1 那张放成第一张画面，
    //    原来的 5 张按原顺序跟在后面，编号不撞且原过渡词与首尾选择保留
    simulateV0251EditAndSave(folder, (shots) =>
      shots.map((shot) => (shot.shotId === 'shot-1'
        ? { ...shot, keyframe: { enabled: true, prompt: '在 0.25.1 新开的首帧', modelKey: 'gpt-image-2' } }
        : shot)),
    )
    await openAt(folder, manifest.projectId)
    const reopenedAfterBoth = useWorkbenchStore.getState().storyboardDesignsByDocumentId[manifest.documentId]
      ?.find((item) => item.id === manifest.designId)
    const mergedShot1 = reopenedAfterBoth!.plan.shots[0]
    expect(mergedShot1.frames).toHaveLength(frames.length + 1)
    expect(mergedShot1.frames?.[0].source).toEqual({
      kind: 'generate',
      prompt: '在 0.25.1 新开的首帧',
      modelKey: 'gpt-image-2',
    })
    expect(mergedShot1.frames?.slice(1)).toEqual(frames)
    const mergedIds = (mergedShot1.frames ?? []).map((frame) => frame.id)
    expect(new Set(mergedIds).size).toBe(mergedIds.length)
    expect(mergedShot1.frameTransitions).toEqual(frameTransitions)
    expect(mergedShot1.endpointChoice).toEqual(endpointChoice)

    // 原归档里有五个时间点。旧版手写了提示词后又关掉首帧，新稿仍只恢复那五张。
    const disabled = { prompt: '留作备选，不出图', modelKey: 'gpt-image-2' }
    simulateV0251EditAndSave(folder, (shots) =>
      shots.map((shot) => (shot.shotId === 'shot-1'
        ? { ...shot, keyframe: { ...disabled, enabled: false } }
        : shot)),
    )
    await openAt(folder, manifest.projectId)
    const disabledShot = useWorkbenchStore.getState().storyboardDesignsByDocumentId[manifest.documentId]
      ?.find((item) => item.id === manifest.designId)?.plan.shots[0]
    expect(disabledShot?.frames).toEqual(frames)
    expect(disabledShot?.inactiveFirstFrameDraft).toEqual(disabled)
    expect(disabledShot?.frameTransitions).toEqual(frameTransitions)
    expect(disabledShot?.endpointChoice).toEqual(endpointChoice)
  })

  it('0.25.1 删镜、串项目外层副本或清空画面后绝不误回填，普通新版编辑保存仍正常', async () => {
    const world = buildWorld({ projects: [], builtinSeeds: false })
    dirs.root = world.rootDir
    const seeded = seedStoryboardFixture('nomi-99a-guard-')
    cleanups.push(world.activate(), world.cleanup, seeded.cleanup)

    const { folder, manifest } = seeded
    await openAt(folder, manifest.projectId)

    // 触发一次真实新格式保存（落盘为新格式 + storyboardFramesV1）；在 0.25.1 删掉 shot-1，重开不复活 shot-1
    useWorkbenchStore.getState().editStoryboardPlan(
      { documentId: manifest.documentId, designId: manifest.designId },
      (latest) => ({ ...latest, title: 'Saved in new format' }),
    )
    await persistActiveWorkbenchProjectNow()
    simulateV0251EditAndSave(folder, (shots) => shots.filter((shot) => shot.shotId !== 'shot-1'))
    await openAt(folder, manifest.projectId)
    const afterDelete = useWorkbenchStore.getState().storyboardDesignsByDocumentId[manifest.documentId]
      ?.find((item) => item.id === manifest.designId)
    expect(afterDelete).toBeDefined()
    expect(afterDelete?.plan.shots.map((shot: PlanShot) => shot.shotId)).toEqual(['shot-2'])
    expect(afterDelete?.plan.shots[0].inactiveFirstFrameDraft).toEqual({ prompt: 'Keep this authored first frame' })

    // 篡改 owner（模拟把外层副本拷进别的项目）：重开绝不回填
    withWorkspaceManifestTransactionSync(folder, (tx) => {
      const raw = tx.readJson(tx.manifestPath) as Record<string, unknown>
      const archive = raw.storyboardFramesV1 as Record<string, unknown>
      tx.replaceJson(tx.manifestPath, {
        ...raw,
        storyboardFramesV1: { ...archive, owner: '0'.repeat(64) },
      })
    })
    await openAt(folder, manifest.projectId)
    const afterForeign = useWorkbenchStore.getState().storyboardDesignsByDocumentId[manifest.documentId]
      ?.find((item) => item.id === manifest.designId)
    expect(afterForeign).toBeDefined()
    expect(afterForeign?.plan.shots[0].inactiveFirstFrameDraft).toBeUndefined()

    // 新版清空所有画面与草稿并正常保存：顶层 storyboardFramesV1 被清除
    useWorkbenchStore.getState().editStoryboardPlan(
      { documentId: manifest.documentId, designId: manifest.designId },
      (latest) => ({
        ...latest,
        shots: latest.shots.map((shot) => ({ ...shot, prompt: 'Clean video shot', frames: undefined, inactiveFirstFrameDraft: undefined })),
      }),
    )
    await persistActiveWorkbenchProjectNow()
    const cleanDisk = JSON.parse(fs.readFileSync(workspaceProjectFile(folder), 'utf8')) as Record<string, unknown>
    expect(cleanDisk).not.toHaveProperty('storyboardFramesV1')
  })
})
