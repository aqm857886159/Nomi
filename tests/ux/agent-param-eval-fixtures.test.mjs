import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { draftCardHidden } from '../../electron/shared/productionGenerationPresentation'
import { createProductionRunRepository } from '../../electron/productionRun/productionRunRepository'
import { draftFixture, seedDraftFixture } from './agent-param-eval-fixtures.mjs'
import { readDraftPlans, readRunJsons } from './agent-param-eval-collect.mjs'
import { planShotsFromRuns } from './agent-param-eval-judge.mjs'

describe('固定草稿前提', () => {
  it.each([1, 3, 6])('%i 镜夹具由真实 production repository 和评测读口读回', (count) => {
    const dir = makeTempDir('param-eval-fixture-')
    fs.mkdirSync(path.join(dir, '.nomi'), { recursive: true })
    const file = path.join(dir, '.nomi/project.json')
    const original = JSON.stringify({ id: 'isolated', revision: 1, payload: { generationCanvas: { nodes: draftFixture(count).nodes } } })
    fs.writeFileSync(file, original)
    const seeded = seedDraftFixture(dir, count)
    expect(fs.readFileSync(file, 'utf8')).toBe(original)
    const repository = createProductionRunRepository({ projectDirResolver: (id) => id === 'isolated' ? dir : null })
    const run = repository.read('isolated', seeded.runId)
    expect(run.generationPlan.shots).toHaveLength(count)
    expect(run.jobs).toEqual([])
    expect(draftCardHidden(run.generationPlan)).toBe(true)
    expect(run.generationPlan.presentations).toEqual([])
    expect(run.budget.actual).toBe(0)
    const read = readRunJsons(dir)
    expect(read.unreadable).toEqual([])
    expect(planShotsFromRuns(read.runs)).toHaveLength(count)
    const project = JSON.parse(fs.readFileSync(path.join(dir, '.nomi/project.json')))
    expect(project.payload.generationCanvas.nodes.map((node) => node.meta.productionShotId)).toEqual(run.generationPlan.shots.map((shot) => shot.shotId))
    expect(run.generationPlan.shots.every((shot) => shot.candidate.parameters.duration === 5)).toBe(true)
  })
  it('同号文稿覆盖旧快照，保留不同方案、角色卡及其绑定', () => {
    const dir = makeTempDir('param-eval-append-')
    fs.mkdirSync(path.join(dir, '.nomi'), { recursive: true })
    const { payload } = draftFixture('documentDraft')
    const { plan } = payload.storyboardDesignsByDocumentId[payload.activeDocumentId][0]
    plan.anchors.push({ id: 'a', name: '小林', description: '黑发' })
    plan.shots.push({ ...plan.shots[2], index: 4, shotId: 'shot-4', anchorIds: ['a'] })
    fs.writeFileSync(path.join(dir, '.nomi/project.json'), JSON.stringify({ id: 'isolated', payload }))
    seedDraftFixture(dir, 'documentDraft')
    seedDraftFixture(dir, 'independentImages')
    const rows = planShotsFromRuns(readDraftPlans(dir).runs)
    expect(rows.filter((row) => row.role !== 'anchor')).toHaveLength(7)
    expect(rows.filter((row) => row.role === 'anchor')).toHaveLength(1)
    expect(rows.find((row) => row.shotId === 'shot-4').anchorIds).toEqual(['a'])
  })
  it('没有登记的规模不写盘', () => expect(() => seedDraftFixture('/unused', 2)).toThrow('Unknown draft fixture size'))
})
