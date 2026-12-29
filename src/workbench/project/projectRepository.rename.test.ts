// 走真实预览写口，直接核对存下的项目。桌面写口的原始坏分镜另由 itemQuarantine 的真文件夹具覆盖。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { projectSaveRequestSchema } from '../../../electron/shared/contracts/projectSave'
import { renameLocalProject } from './projectRepository'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import { projectRecordKey, readJson } from './projectStorage'

const CUSTOM_CATEGORY_NAME = '我改的分类名'

function fixtureRecord(name: string) {
  const payload = createDefaultWorkbenchProjectPayload()
  if (payload.categories && payload.categories[0]) {
    payload.categories[0] = { ...payload.categories[0], name: CUSTOM_CATEGORY_NAME }
  }
  return { id: 'p1', name, createdAt: 1, updatedAt: 1, revision: 3, version: 1 as const, payload }
}

function preview(project = fixtureRecord('旧名')) {
  const records = new Map([[projectRecordKey(project.id), JSON.stringify(project)]])
  vi.stubGlobal('window', { localStorage: {
    get length() { return records.size },
    key: (i: number) => [...records.keys()][i] ?? null,
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => records.set(key, value),
    removeItem: (key: string) => records.delete(key),
  } })
  return { project, read: () => readJson(projectRecordKey(project.id)) as typeof project }
}

describe('renameLocalProject', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('改名生效，且存回的 payload 仍保留自定义分类名', async () => {
    const { project, read } = preview()
    const result = await renameLocalProject(project, ' 新名 ')
    expect(result).toMatchObject({ previousName: '旧名', name: '新名', parentRevision: 3, revision: 4 })
    expect(result).not.toHaveProperty('payload')
    expect(read().name).toBe('新名')
    expect(read().payload.categories?.some(c => c.name === CUSTOM_CATEGORY_NAME)).toBe(true)
  })

  it('revision +1、内容（generationCanvas）原样不动', async () => {
    const { project, read } = preview()
    const before = read().payload
    await renameLocalProject(project, '新名')
    const saved = read()
    expect(saved.revision).toBe(4)
    expect(saved.payload.generationCanvas).toBeTruthy()
    expect(saved.payload).toEqual(before)
  })

  it('桌面空名或同名不写，已登记的旧目录只发原实例和改名意图', async () => {
    const target = { ...fixtureRecord('旧名'), rootPath: '/fixture', nativeDirectoryInstance: '1'.repeat(64) }
    const read = vi.fn(), save = vi.fn().mockResolvedValueOnce({ ok: true, value: null })
    vi.stubGlobal('window', { nomiDesktop: { projects: { read, save } } })
    expect(await renameLocalProject(target, '   ')).toBeNull()
    expect(await renameLocalProject(target, ' 旧名 ')).toBeNull()
    await expect(renameLocalProject({ ...target, projectGeneration: 1 }, '新名')).rejects.toThrow('project_binding_stale')
    expect(save).not.toHaveBeenCalled()
    expect(await renameLocalProject(target, ' 新名 ')).toBeNull()
    expect(read).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledOnce()
    expect(projectSaveRequestSchema.parse(save.mock.calls[0])).toEqual([target.id, {
      kind: 'rename', operationId: expect.any(String), expectedName: target.name, nextName: '新名',
      expectedRootPath: target.rootPath, expectedInstance: target.nativeDirectoryInstance,
    }])
  })

  it('空 id 或项目已不存在时不创建记录', async () => {
    const { project, read } = preview()
    expect(await renameLocalProject({ ...project, id: '' }, '新名')).toBeNull()
    expect(await renameLocalProject({ ...project, id: 'missing' }, '新名')).toBeNull()
    expect(readJson(projectRecordKey('missing'))).toBeNull()
    expect(read()).toMatchObject({ name: '旧名', revision: 3 })
  })
})
