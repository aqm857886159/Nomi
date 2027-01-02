import os from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { openPersistenceFixture } from '../../../tests/fixtures/openPersistenceSession'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import * as session from './workbenchProjectSession'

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

// 这个文件只走修之前就有的入口（订阅、解绑、重新打开），好让它放回旧代码上是「断言红」而不是「符号不存在」。
describe('没存上就离开，再打开同一个项目', () => {
  it('看到的是没存上的那份，接着打字两边都不丢', async () => {
    const { disk, dispose, reopen, bind, nodeId, prompt, diskPrompt } = await openUnwritableProject()
    disk.writable = false
    canvas().updateNodePrompt(nodeId, 'typed while unwritable')
    await expect(session.persistActiveWorkbenchProjectNow()).rejects.toThrow('EACCES')
    await expect(dispose()).rejects.toThrow('EACCES')

    const again = await reopen()
    expect(prompt()).toBe('typed while unwritable')
    const disposeAgain = bind(again!)
    canvas().updateNodePrompt(nodeId, `${prompt()} and after return`)
    disk.writable = true
    await session.persistActiveWorkbenchProjectNow()
    await session.flushPendingWorkbenchProjectSaves()
    expect(diskPrompt()).toBe('typed while unwritable and after return')
    await disposeAgain()
  })
})
