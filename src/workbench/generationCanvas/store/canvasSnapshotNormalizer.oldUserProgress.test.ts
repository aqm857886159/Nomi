import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { seedOldUserData } from '../../../../tests/world'
import { normalizeStoreSnapshot } from './canvasSnapshotNormalizer'
import { taskCancelRoute } from '../model/taskCancelRoute'
import { progressViewOf } from '../model/progressView'

// ★1c（2026-12-18 进度分栏）：用 v0.24.1 真实落盘的项目（退出时一张视频卡正在提交，进度是一层扁平的
// { runId, phase: 'waiting', message: '提交中', taskId }，
// 运行记录上也挂着一份同样扁平的进度），走载入时的同一个收敛函数：卡收成「可找回」、任务号还在，
// 节点和运行记录上的旧进度都清掉，这一次没有停止钮。
describe('升级：v0.24.1 存盘时正在跑的卡（旧扁平进度）', () => {
  it('载入后收成可找回、任务号还在、新旧进度都清空、没有停止钮', () => {
    const world = seedOldUserData('projects/v0.24.1-readonly-open')
    try {
      const manifest = fs.readdirSync(world.projectsDir, { recursive: true, encoding: 'utf8' })
        .find((file) => file.endsWith(path.join('.nomi', 'project.json')) && file.includes('mwxpslgf'))
      expect(manifest).toBeTruthy()
      const record = JSON.parse(fs.readFileSync(path.join(world.projectsDir, manifest!), 'utf8'))
      const stored = record.payload.generationCanvas.nodes.find((node: { id: string }) => node.id === 'gen-v2-video-mwxpstwo-iz0y')
      // 夹具确实是旧扁平形状：没有两栏，节点和运行记录上各一份。
      expect(stored).toMatchObject({ status: 'running', progress: { phase: 'waiting', taskId: 's-walk-video-8' } })
      expect(stored.progress).not.toHaveProperty('heartbeat')
      expect(stored.runs[0].progress).toMatchObject({ phase: 'waiting' })

      const loaded = normalizeStoreSnapshot(record.payload.generationCanvas).nodes.find((node) => node.id === stored.id)!
      expect(loaded.status).toBe('recoverable')
      expect(loaded.progress).toBeUndefined()
      expect(progressViewOf(loaded)).toBeUndefined()
      expect(loaded.runs?.[0]).toMatchObject({ status: 'recoverable', taskId: 's-walk-video-8' })
      expect(loaded.runs?.[0].progress).toBeUndefined()
      expect(taskCancelRoute(loaded)).toBeNull()
    } finally {
      world.cleanup()
    }
  })
})

// 2026-12-27：节点参数里多了一个可选标记 `modelAuto`（没人点名型号、宿主替新装的人挑的）。老项目没有它，也不能因为打开一次就多出来。
describe('升级：老项目里选过模型的卡', () => {
  it('v0.24.1 真实项目：读出来再存回去，参数一个字节都不变', () => {
    const world = seedOldUserData('projects/v0.24.1-readonly-open')
    try {
      const files = fs.readdirSync(world.projectsDir, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith(path.join('.nomi', 'project.json')))
      const checked = files.flatMap((file) => {
        const canvas = JSON.parse(fs.readFileSync(path.join(world.projectsDir, file), 'utf8')).payload.generationCanvas
        const saved = normalizeStoreSnapshot(normalizeStoreSnapshot(canvas)).nodes
        return canvas.nodes.filter((node: { meta?: { modelKey?: string } }) => node.meta?.modelKey).map((node: { id: string; meta: unknown }) => {
          expect(JSON.stringify(saved.find((item) => item.id === node.id)!.meta)).toBe(JSON.stringify(node.meta))
          return node.id
        })
      })
      expect(checked.length, '夹具里确实有选过模型的卡').toBeGreaterThan(2)
    } finally {
      world.cleanup()
    }
  })
})
