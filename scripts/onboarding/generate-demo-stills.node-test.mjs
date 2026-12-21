// 守住 2026-12-21 那类坏法：镜头里有某个角色，生成时却没带它的外观与参考图 → 每镜长得不一样。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ANCHORS, JOBS, composeJob } from './generate-demo-stills.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotJobs = JOBS.filter((job) => job.id.startsWith('shot-'))

/** 读示例分镜（中英两版）里每个镜头声明的出场锚。 */
function planAnchors() {
  const source = fs.readFileSync(path.join(root, 'src/workbench/onboarding/demoProject.ts'), 'utf8')
  const rows = [...source.matchAll(/index: (\d+), durationSec: \d+, anchorIds: \[([^\]]*)\]/g)]
  return rows.map(([, index, ids]) => ({ id: `shot-${index}`, anchors: ids.split(',').map((s) => s.trim().replace(/'/g, '')).filter(Boolean) }))
}

test('每个镜头的提示词都带上出场角色的完整外观，参考图也全带上', () => {
  assert.equal(shotJobs.length, 8)
  for (const job of shotJobs) {
    const composed = composeJob(job)
    for (const id of job.anchors) {
      assert.ok(composed.prompt.includes(ANCHORS[id].spec), `${job.id} 缺 ${id} 的外观`)
      for (const ref of ANCHORS[id].refs) assert.ok(composed.refs.includes(ref), `${job.id} 缺 ${id} 的参考图`)
    }
  }
})

test('生成器的出场角色与示例分镜一致（rooftop 锚图就是 shot-8 本身，故 shot-8 不自引）', () => {
  const plan = planAnchors()
  assert.equal(plan.length, 16, '中英两版各 8 镜')
  for (const row of plan) {
    const job = shotJobs.find((candidate) => candidate.id === row.id)
    const expected = row.id === 'shot-8' ? row.anchors.filter((id) => id !== 'rooftop') : row.anchors
    assert.deepEqual([...job.anchors].sort(), [...expected].sort(), `${row.id} 出场角色和分镜对不上`)
  }
})

test('反例：只写「the small robot」、不带锚的旧式镜头会被拦下', () => {
  const legacy = composeJob({ id: 'shot-x', anchors: [], prompt: 'Medium shot of the child looking at the small robot.', out: 'x.jpg' })
  assert.ok(!legacy.prompt.includes(ANCHORS.robot.spec))
  assert.equal(legacy.refs.length, 0)
})

test('镜头一律 16:9：画布把镜头落成 16:9 视频卡、按 16:9 排行距，方图会把卡撑高压住下一排', () => {
  for (const job of shotJobs) assert.equal(composeJob(job).size, '16:9', `${job.id} 不是 16:9`)
})
