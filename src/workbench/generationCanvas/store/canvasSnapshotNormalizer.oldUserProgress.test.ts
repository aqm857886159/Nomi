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
