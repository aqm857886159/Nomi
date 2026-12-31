// 新建项目、拖一批素材进来、还没存过盘就被强退:卡只在画布日志里,重开要从头接回来。
// 「日志位置是 0 或没有」有两种来历:从没带着位置存过的新画布(盘上是空的),和加这个数以前的老项目(盘上有卡,不能重放)。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { readEvents } from '../../../electron/events/eventLogRepository'
import { saveWorkspaceProject } from '../../../electron/workspace/workspaceRepository'
import { openPersistenceFixture } from '../../../tests/fixtures/openPersistenceSession'
import { settleCanvasEventAppends } from '../generationCanvas/events/canvasEventEmitter'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { persistActiveWorkbenchProjectNow } from './workbenchProjectSession'

vi.mock('../../design', () => ({ confirmDialog: async () => true }))
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }))

const canvas = useGenerationCanvasStore.getState
const cards = () => canvas().nodes.map(node => node.title)
const add = (title: string, meta?: Record<string, unknown>) =>
  canvas().addNode({ kind: 'asset', title, position: { x: 0, y: 0 }, ...(meta ? { meta } : {}) })

/** 刚建好的样子:盘上画布是空的,没有日志位置,也还没有日志。 */
const asNewProject = () => openPersistenceFixture('A', undefined, (record, rootPath) => {
  record.payload.generationCanvas = { ...record.payload.generationCanvas, nodes: [], edges: [], groups: [], selectedNodeIds: [] }
  delete record.payload.generationCanvasLastSeq
  fs.rmSync(path.join(rootPath, '.nomi/events'), { recursive: true, force: true })
})

it('brings back the cards of a new project that was force-quit before its first save', async () => {
  const { original, dispose, reopen, readDisk, bind } = await asNewProject()
  await dispose() // 从这里起没有存盘者:等同于存盘还没轮到就被强退。
  add('第一张')
  add('没导完的那张', { source: 'local-drop', uploadStatus: 'uploading', fileName: 'clip.mp4' })
  await settleCanvasEventAppends(original.id)
  expect(readDisk().payload.generationCanvas.nodes).toEqual([])

  const restored = await reopen()
  expect(cards()).toEqual(['第一张', '没导完的那张'])
  expect(canvas().nodes[1]).toMatchObject({ status: 'error', meta: { uploadStatus: 'failed', retryableImport: true } })

  const close = bind(restored!)
  add('重开后加的')
  await persistActiveWorkbenchProjectNow()
  await close()
  expect(readDisk().payload.generationCanvas.nodes).toHaveLength(3)
  expect(readDisk().payload.generationCanvasLastSeq).toBe(readEvents(original.id).at(-1)?.seq)
})

it('does not replay the log over an older project that has cards but no log position', async () => {
  const { original, dispose, reopen, readDisk, bytes } = await openPersistenceFixture('A')
  await dispose()
  // 日志里有一整套读得出来的后续改动(真手势写的)。
  canvas().updateNode(canvas().nodes[0]!.id, { title: '日志里的改动' })
  add('日志里的卡')
  await settleCanvasEventAppends(original.id)
  // 真写者存一次「画布还是旧的、日志位置是 0」:老项目重开后不动画布、只改别处再存,盘上就是这样。
  const record = readDisk()
  await saveWorkspaceProject(original.id, { kind: 'content', baseRevision: record.revision ?? 0,
    payload: { ...record.payload, generationCanvasLastSeq: 0 } },
    { settingsRoot: process.env.NOMI_SETTINGS_DIR!, defaultProjectsRoot: process.env.NOMI_PROJECTS_DIR! })
  expect(readDisk().payload.generationCanvasLastSeq).toBe(0)
  const before = bytes()

  await reopen()
  expect(cards()).toEqual(original.payload.generationCanvas.nodes.map(node => node.title))
  expect(bytes()).toBe(before)
})

it('keeps the canvas empty after every card was deleted and saved', async () => {
  const { original, dispose, reopen, readDisk, events } = await asNewProject()
  add('要删掉的')
  await persistActiveWorkbenchProjectNow()
  canvas().deleteNode(canvas().nodes[0]!.id)
  await persistActiveWorkbenchProjectNow()
  expect(readDisk().payload.generationCanvas.nodes).toEqual([])
  // 整条规则靠的前提:删光再存,盘上记着大于 0 的日志位置,重开从那里接,不从头放。
  const saved = readDisk().payload.generationCanvasLastSeq
  expect(saved).toBeGreaterThan(0)
  await dispose()
  await settleCanvasEventAppends(original.id)

  await reopen()
  expect(cards()).toEqual([])
  expect(events.recoveryTail).toHaveBeenLastCalledWith(original.id, saved)
})
