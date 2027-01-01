import os from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openPersistenceFixture } from '../../../tests/fixtures/openPersistenceSession'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import * as session from './workbenchProjectSession'
import { deleteLaneWithUndo } from '../ai/lane/pendingLaneDeletes'
import { clearBlockedExit, passForDeletedProject, passToOpen } from './projectExit'
import { saveBeforeProjectExit, suspendProjectSession } from './useProjectWindowLifecycle'

vi.mock('../../design', () => ({ confirmDialog: async () => true }))
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }))

const canvas = useGenerationCanvasStore.getState
const denied = () => Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })

async function openUnwritableProject() {
  const opened = await openPersistenceFixture('A', undefined, record => {
    record.payload.generationCanvas.nodes[0]!.prompt = 'saved before'
  })
  const disk = { writable: true }
  const realSave = opened.save.getMockImplementation()!
  const realAppend = opened.events.append.getMockImplementation()!
  opened.save.mockImplementation(async (...args) => { if (!disk.writable) throw denied(); return realSave(...args) })
  opened.events.append.mockImplementation(async (...args) => { if (!disk.writable) throw denied(); return realAppend(...args) })
  const nodeId = canvas().nodes[0]!.id
  const prompt = () => canvas().nodes.find(node => node.id === nodeId)?.prompt
  const diskPrompt = () => opened.readDisk().payload.generationCanvas.nodes.find(node => node.id === nodeId)?.prompt
  return { ...opened, disk, nodeId, prompt, diskPrompt }
}

/** 「仍然离开」= 认下这笔没存上的账，解绑订阅；解绑时那次保存照样失败。 */
async function leaveAnyway(dispose: () => Promise<void>) {
  session.acknowledgeUnsavedProjects()
  await expect(dispose()).rejects.toThrow('EACCES')
}

describe('没存上的项目', () => {
  // 欠账在模块里，上一条用例留下的不能带进下一条。
  afterEach(() => { for (const { projectId } of session.unsavedProjects()) session.releaseUnsavedProject(projectId) })

  it('认过的账不再挡着别的项目，但关软件时还认得它是谁', async () => {
    const { disk, dispose, service, guard, projects, nodeId, original } = await openUnwritableProject()
    disk.writable = false
    canvas().updateNodePrompt(nodeId, 'only in memory')
    await expect(session.persistActiveWorkbenchProjectNow()).rejects.toThrow('EACCES')
    await leaveAnyway(dispose)

    disk.writable = true
    const other = projects.find(entry => entry.name.startsWith('项目B'))!
    const opened = await service.hydrateProject(other.id, guard)
    disk.writable = false
    const originalSave = session.unsavedProjects()
    expect(originalSave).toMatchObject([{ projectId: original.id }])
    const disposeOther = service.bindProjectPersistence({
      project: opened!, isHydrating: () => false, canPersist: () => true, onSaved: vi.fn(), onSaveError: vi.fn(),
    })
    await expect(session.persistActiveWorkbenchProjectNow()).resolves.toMatchObject({ id: other.id })
    await expect(session.flushPendingWorkbenchProjectSaves()).rejects.toThrow('EACCES')
    expect(session.unsavedProjects()).toMatchObject([{ projectId: original.id, name: original.name }])
    disk.writable = true
    await disposeOther()
  })
  it('另存走了的那份不再写回原项目', async () => {
    const { disk, dispose, nodeId, original, diskPrompt } = await openUnwritableProject()
    disk.writable = false
    canvas().updateNodePrompt(nodeId, 'taken elsewhere')
    await expect(session.persistActiveWorkbenchProjectNow()).rejects.toThrow('EACCES')
    const content = await session.unsavedContent(original.id)
    expect(content?.payload.generationCanvas.nodes.find(node => node.id === nodeId)?.prompt).toBe('taken elsewhere')
    session.releaseUnsavedProject(original.id)
    disk.writable = true
    await dispose()
    await session.flushPendingWorkbenchProjectSaves()
    expect(diskPrompt()).toBe('saved before')
    expect(session.unsavedProjects()).toEqual([])
  })
  it('写入卡住超过 10 秒说得出「还在存」，写完就收掉', async () => {
    const { dispose, save, nodeId, original } = await openUnwritableProject()
    const realSave = save.getMockImplementation()!
    let finish!: () => void
    const stuck = new Promise<void>((resolve) => { finish = resolve })
    save.mockImplementation(async (...args) => { await stuck; return realSave(...args) })
    vi.useFakeTimers()
    canvas().updateNodePrompt(nodeId, 'slow disk')
    const saving = session.persistActiveWorkbenchProjectNow()
    await vi.advanceTimersByTimeAsync(9_000)
    expect(session.slowSaves()).toEqual([])
    await vi.advanceTimersByTimeAsync(2_000)
    expect(session.slowSaves()).toMatchObject([{ projectId: original.id }])
    finish()
    await vi.advanceTimersByTimeAsync(0)
    vi.useRealTimers()
    await saving
    expect(session.slowSaves()).toEqual([])
    await dispose()
  })
  it('切项目时删对话没删成被拦下：自动存盘还连着，接着写的字照样上盘', async () => {
    const { dispose, save, nodeId, original, diskPrompt } = await openUnwritableProject()
    deleteLaneWithUndo({
      client: {
        context: () => ({ subscriptionId: 'w' }), lanes: () => [{ laneName: 'x', sessionId: 's' }, { laneName: 'y', sessionId: 't' }],
        projection: () => ({ lane: 'y' }), selectLane: vi.fn(), createLane: vi.fn(), deleteLane: async () => { throw new Error('lane busy') },
      } as never,
      name: 'x', newLaneName: () => 'n', checked: command => command, onError: () => {},
    })
    await expect(passToOpen({
      leaving: { id: original.id }, nextProjectId: 'other', unbind: dispose, save: saveBeforeProjectExit, again: vi.fn(), leaveAnyway: vi.fn(),
    })).resolves.toBeNull()
    // 等自动存盘自己写完那一下；一直不写就由用例超时判红。
    const realSave = save.getMockImplementation()!
    const written = new Promise<void>((resolve) => save.mockImplementation(async (...args) => { const result = await realSave(...args); resolve(); return result }))
    canvas().updateNodePrompt(nodeId, 'typed after being stopped')
    await written
    expect(diskPrompt()).toBe('typed after being stopped')
    clearBlockedExit()
    await dispose()
  })
  it('同项目按盘上内容重读、存盘失败：订阅照样解开，没存上的那份重读后还在', async () => {
    const { disk, dispose, service, guard, nodeId, original, prompt } = await openUnwritableProject()
    disk.writable = false
    canvas().updateNodePrompt(nodeId, 'kept across the reread')
    const epoch = { signal: guard.signal, assertCurrent: () => {}, waitUntilSuspended: async () => {} }
    await suspendProjectSession({ beginHydration: () => epoch as never }, () => true, passForDeletedProject(), dispose)
    await service.hydrateProject(original.id, guard)
    expect(prompt()).toBe('kept across the reread')
  })
})
