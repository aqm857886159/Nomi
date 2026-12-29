import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  addProjectNodes,
  connectProjectNodes,
  createNamedProject,
  deleteProjectNodes,
  listAllProjects,
  setProjectNodePrompt,
} from './core'
import { ASPECT_EXPLICIT_META_KEY } from '../shared/canvas/aspectExplicit'
import { buildWorld } from '../../tests/world'
import { readCatalog } from '../catalog/catalogStore'
import { installCatalogRowLookup } from './modelSpecRead'
import { catalogRowFor, setCatalogRowLookup } from './modelAdmissionSchema'
import { createProjectGateway, type PlanConfirmInfo, type ProjectGateway } from './gateway'

async function readRawProjectCanvas(projectId: string): Promise<{
  nodes: Array<{ id: string; prompt?: string; result?: unknown }>
  edges: unknown[]
}> {
  return await createProjectGateway(projectId).readDoc() as {
    nodes: Array<{ id: string; prompt?: string; result?: unknown }>
    edges: unknown[]
  }
}

const tempRoots: string[] = []
let mockedDocumentsRoot = ''
let mockedUserDataRoot = ''

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'documents') return mockedDocumentsRoot
      return mockedUserDataRoot
    },
    getAppPath: () => process.cwd(),
  },
}))

function makeTempDir(name = 'nomi-capcore-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name))
  tempRoots.push(dir)
  return dir
}

beforeEach(() => {
  mockedDocumentsRoot = makeTempDir('nomi-capcore-documents-')
  mockedUserDataRoot = makeTempDir('nomi-capcore-user-data-')
  vi.stubEnv("NOMI_PROJECTS_DIR", undefined)
})

afterEach(() => {
  vi.stubEnv("NOMI_PROJECTS_DIR", undefined)
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

describe('capabilityCore/core (磁盘网关：直写 project.json)', () => {
  it('已有视频只记模型名时接竖图首帧按目录铺画幅，不写回商家或替换点名的商家', async () => {
    const world = buildWorld({ projects: [] })
    const restore = world.activate()
    try {
      installCatalogRowLookup()
      const meta = { modelKey: 'viduq3', aspect_ratio: '16:9' }
      const pinned = { ...meta, modelVendor: 'absent' }
      expect(readCatalog().models.filter(row => row.modelKey === meta.modelKey).map(row => row.vendorKey)).toEqual(['apimart'])
      expect(catalogRowFor('', meta.modelKey)).toBeUndefined()
      const project = createNamedProject('只记模型名的已有卡')
      const gateway = createProjectGateway(project.id)
      const empty = await gateway.readDoc()
      const video = { kind: 'video', title: '视频', position: { x: 600, y: 0 } }
      await gateway.apply({ ...empty, nodes: [
        { id: 'tall', title: '竖图', kind: 'image', position: { x: 0, y: 0 }, meta: { aspect_ratio: '9:16' } },
        { ...video, id: 'legacy', meta },
        { ...video, id: 'pinned', meta: pinned },
      ] }, empty)
      const before = await gateway.readDoc()
      expect(before.nodes.find(node => node.id === 'legacy')?.meta).toEqual(meta)
      const result = await connectProjectNodes(gateway, ['legacy', 'pinned'].map(target => ({
        source: 'tall', target, mode: 'first_frame',
      })))
      expect(result.skipped).toEqual([])
      const saved = await createProjectGateway(project.id).readDoc()
      expect(saved.edges.map(edge => edge.target).sort()).toEqual(['legacy', 'pinned'])
      expect(saved.nodes.find(node => node.id === 'pinned')?.meta).toEqual(pinned)
      expect(saved.nodes.find(node => node.id === 'legacy')?.meta).toEqual({ ...meta, aspect_ratio: '9:16' })
    } finally {
      setCatalogRowLookup(undefined)
      restore()
      world.cleanup()
    }
  })

  it('接竖图首帧后重读，已有视频卡随输入铺画幅，保留明确选择', async () => {
    const project = createNamedProject('外部连线画幅')
    const gateway = createProjectGateway(project.id)
    const meta = { modelKey: 'viduq3', modelVendor: 'apimart', aspect_ratio: '16:9' }
    const { ids: [source, target, chosen, noControl, unknown] } = await addProjectNodes(gateway, [
      { kind: 'image', meta: { aspect_ratio: '9:16' } },
      { kind: 'video', meta },
      { kind: 'video', meta: { ...meta, [ASPECT_EXPLICIT_META_KEY]: true } },
      { kind: 'video', meta: { modelVendor: 'apimart', modelKey: 'doubao-seedance-2.5' } },
      { kind: 'video', meta: { ...meta, modelKey: 'veo3.1-fast-official' } },
    ])
    const before = await gateway.readDoc()
    expect(before.nodes.find(node => node.id === target)?.meta?.aspect_ratio).toBe('16:9')
    setCatalogRowLookup(() => (vendor, key) => vendor === meta.modelVendor
      && [meta.modelKey, 'doubao-seedance-2.5'].includes(key) ? {} : undefined)
    try {
      const result = await connectProjectNodes(gateway, [target, chosen, noControl, unknown].map(id => ({ source, target: id, mode: 'first_frame' })))
      expect(result.skipped).toEqual([])
      const saved = await createProjectGateway(project.id).readDoc()
      expect(saved.edges).toHaveLength(4)
      expect(saved.nodes.find(node => node.id === noControl)?.meta?.aspect_ratio).toBeUndefined()
      expect(saved.nodes.find(node => node.id === unknown)?.meta?.aspect_ratio).toBe('16:9')
      expect(saved.nodes.find(node => node.id === chosen)?.meta?.aspect_ratio).toBe('16:9')
      expect(saved.nodes.find(node => node.id === target)?.meta?.aspect_ratio).toBe('9:16')
    } finally {
      setCatalogRowLookup(undefined)
    }
  })

  it('连线画幅要计入已有上传、源视频和先放一边的图片，保留手选方式偏好', async () => {
    const project = createNamedProject('已有上传的连线画幅')
    const gateway = createProjectGateway(project.id)
    const image = 'nomi-local://asset/upload.png'
    const meta = { modelKey: 'happyhorse', modelVendor: 'kie', aspect_ratio: '16:9' }
    const archetype = { id: 'happyhorse', modeId: 'i2v', modeChosenBy: 'human' }
    const uploaded = { ...meta, archetype, referenceImageUrls: [image] }
    const { ids: [source, references, parked, edit] } = await addProjectNodes(gateway, [
      { kind: 'image', meta: { aspect_ratio: '9:16' } },
      { kind: 'video', meta: uploaded },
      { kind: 'video', meta: { ...uploaded, referenceParkedUrls: [image] } },
      { kind: 'video', meta: { ...meta, sourceVideoUrl: 'nomi-local://asset/original.mp4' } },
    ])
    setCatalogRowLookup(() => (vendor, key) => vendor === meta.modelVendor && key === meta.modelKey ? {} : undefined)
    try {
      const result = await connectProjectNodes(gateway, [
        { source, target: references, mode: 'first_frame' },
        { source, target: parked, mode: 'first_frame' },
        { source, target: edit, mode: 'reference' },
      ])
      expect(result.skipped).toEqual([])
      const saved = await createProjectGateway(project.id).readDoc()
      const savedMeta = (id: string) => saved.nodes.find(node => node.id === id)?.meta
      expect(saved.edges).toHaveLength(3)
      expect(savedMeta(parked)).toMatchObject({ ...uploaded, referenceParkedUrls: [image] })
      expect.soft(savedMeta(references)).toMatchObject({ referenceImageUrls: [image], aspect_ratio: '9:16' })
      expect(savedMeta(edit)).toMatchObject({ ...meta, sourceVideoUrl: 'nomi-local://asset/original.mp4' })
    } finally {
      setCatalogRowLookup(undefined)
    }
  })

  it('连线画幅按素材和用途去重，首帧有两个相同来源仍按单图模式', async () => {
    const project = createNamedProject('同图不同节点')
    const gateway = createProjectGateway(project.id)
    const empty = await gateway.readDoc()
    const meta = { modelKey: 'happyhorse', modelVendor: 'kie', aspect_ratio: '16:9' }
    const frame = (id: string) => ({
      id, title: id, kind: 'image', position: { x: 0, y: 0 },
      result: { id, type: 'image', url: 'nomi-local://asset/same.png', width: 720, height: 1280 },
      meta: { aspect_ratio: '9:16' },
    })
    await gateway.apply({ ...empty, nodes: [
      frame('a'), frame('b'), { id: 'target', title: '视频', kind: 'video', position: { x: 600, y: 0 }, meta },
    ], edges: [{ id: 'original', source: 'a', target: 'target', mode: 'first_frame' }] }, empty)
    setCatalogRowLookup(() => () => ({}))
    try {
      const result = await connectProjectNodes(gateway, [{ source: 'b', target: 'target', mode: 'first_frame' }])
      expect(result.skipped).toEqual([])
      const saved = await createProjectGateway(project.id).readDoc()
      expect(saved.edges).toHaveLength(2)
      expect(saved.nodes.find(node => node.id === 'target')?.meta).toMatchObject(meta)
    } finally {
      setCatalogRowLookup(undefined)
    }
  })

  it('外部放回的旧边和没通过连线总闸的边都不重算画幅', async () => {
    const project = createNamedProject('撤回或拒绝')
    const gateway = createProjectGateway(project.id)
    const meta = { modelKey: 'viduq3', modelVendor: 'apimart', aspect_ratio: '1:1' }
    const { ids: [frame, text, restored, rejected] } = await addProjectNodes(gateway, [
      { kind: 'image', meta: { aspect_ratio: '9:16' } }, { kind: 'text' },
      { kind: 'video', meta }, { kind: 'video', meta },
    ])
    const base = await gateway.readDoc()
    setCatalogRowLookup(() => () => ({}))
    try {
      await gateway.apply({ ...base, edges: [
        { id: 'restored', source: frame, target: restored, mode: 'first_frame' },
        { id: 'rejected', source: text, target: rejected, mode: 'first_frame' },
      ] }, base, { restoredEdgeIds: ['restored'] })
      const saved = await createProjectGateway(project.id).readDoc()
      expect(saved.edges.map(edge => edge.id)).toEqual(['restored'])
      expect(saved.nodes.filter(node => node.kind === 'video').map(node => node.meta?.aspect_ratio)).toEqual(['1:1', '1:1'])
    } finally {
      setCatalogRowLookup(undefined)
    }
  })

  it('建项目 → 加节点 → 连线 → 改提示词 → 读画布，全程落盘且重读一致', async () => {
    const project = createNamedProject('能力核测试项目')
    expect(project.id).toBeTruthy()
    expect((await listAllProjects()).some((item) => item.id === project.id)).toBe(true)
    const gateway = createProjectGateway(project.id)

    const { ids } = await addProjectNodes(gateway, [
      { kind: 'text', prompt: '一句产品脚本' },
      { kind: 'image', title: '镜头 1' },
    ])
    expect(ids).toHaveLength(2)

    const connected = await connectProjectNodes(gateway, [{ source: ids[0], target: ids[1], mode: 'reference' }])
    expect(connected.edgeIds).toHaveLength(1)
    expect(connected.skipped).toHaveLength(0)

    const prompted = await setProjectNodePrompt(gateway, ids[1], '电影感写实，黄昏光线')
    expect(prompted.changed).toBe(true)

    // 重新读（从盘）—— 验证持久化往返一致。
    const canvas = await readRawProjectCanvas(project.id)
    expect(canvas.nodes).toHaveLength(2)
    expect(canvas.edges).toHaveLength(1)
    const shot = canvas.nodes.find((node) => node.id === ids[1])
    expect(shot?.prompt).toBe('电影感写实，黄昏光线')
  })

  it('方案门（Phase B）：≥2 节点弹门确认，批准落画布 / 拒绝不落回 cancelled / 单节点不弹', async () => {
    function mockGateway(planApproved: boolean) {
      const planCalls: PlanConfirmInfo[] = []
      let applyCount = 0
      const gateway: ProjectGateway = {
        readDoc: async () => ({ nodes: [], edges: [] }),
        apply: async () => { applyCount += 1 },
        writeDocument: async () => { throw new Error('not a document test') },
        confirmPlan: async (info) => { planCalls.push(info); return planApproved },
      }
      return { gateway, planCalls, getApplyCount: () => applyCount }
    }

    // 批准 → 落画布，方案门带对齐的 nodeCount/titles/projectId。
    const approved = mockGateway(true)
    const okRes = await addProjectNodes(approved.gateway, [{ kind: 'image', title: '镜 1' }, { kind: 'image', title: '镜 2' }], 'proj-1')
    expect(approved.planCalls).toHaveLength(1)
    expect(approved.planCalls[0]).toMatchObject({ nodeCount: 2, projectId: 'proj-1', titles: ['镜 1', '镜 2'] })
    expect(okRes.ids).toHaveLength(2)
    expect(okRes.cancelled).toBeUndefined()
    expect(approved.getApplyCount()).toBe(1)

    // 拒绝 → 不落画布（apply 零调用）、回 cancelled。
    const rejected = mockGateway(false)
    const noRes = await addProjectNodes(rejected.gateway, [{ kind: 'image' }, { kind: 'video' }], 'proj-1')
    expect(rejected.planCalls).toHaveLength(1)
    expect(noRes.cancelled).toBe(true)
    expect(noRes.ids).toEqual([])
    expect(rejected.getApplyCount()).toBe(0)

    // 单节点不算「方案」→ 不弹门，直落。
    const single = mockGateway(true)
    const oneRes = await addProjectNodes(single.gateway, [{ kind: 'image', title: '一张图' }], 'proj-1')
    expect(single.planCalls).toHaveLength(0)
    expect(oneRes.ids).toHaveLength(1)
  })

  it('删节点连带清边，落盘后边为空', async () => {
    const project = createNamedProject('删节点测试')
    const gateway = createProjectGateway(project.id)
    const { ids } = await addProjectNodes(gateway, [{ kind: 'image' }, { kind: 'video' }])
    await connectProjectNodes(gateway, [{ source: ids[0], target: ids[1] }])
    const removed = await deleteProjectNodes(gateway, [ids[0]])
    expect(removed.deleted).toEqual([ids[0]])
    const canvas = await readRawProjectCanvas(project.id)
    expect(canvas.nodes).toHaveLength(1)
    expect(canvas.edges).toHaveLength(0)
  })

  it('未知项目抛清晰错误', async () => {
    await expect(readRawProjectCanvas('ghost-id')).rejects.toThrow(/项目不存在/)
  })
})
