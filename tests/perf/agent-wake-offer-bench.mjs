#!/usr/bin/env node
// 一批到头没有那张小表在最坏规模下花多久（设计卡 agent-wake ★7）：40 镜、每镜写 20 次账本。
// 真函数：electron/shared/productionOfferEnd.ts#createOfferEndTable + 真仓库读盘。纯本机，零花费零外网。
//   · followTotalMs（主指标）：一整批里账本变更事件喂给小表的总耗时（800 次）；
//   · tickMs：记录行每一拍问一次（40 镜全在表里，不读盘）；
//   · reopenMs：重开项目第一次问，40 镜各读一次盘。
// 接口同 tests/perf/node-json-bench.mjs 的约定：--runs N --out 文件 → { runs, noisy, metrics: { 名字: number[] } }。
import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { require as tsxRequire } from 'tsx/cjs/api'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { currentPerfMachine } from '../../scripts/perf-scenarios-lib.mjs'

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1] }
const runs = Number(arg('--runs', 5))
const output = arg('--out', '')
if (!output || !Number.isInteger(runs) || runs < 1) throw new Error('Use --out <result.json> and a positive --runs')

const SHOTS = 40
const WRITES = 20
const { createOfferEndTable } = tsxRequire('../../electron/shared/productionOfferEnd.ts', import.meta.url)
const { createProductionRunRepository } = tsxRequire('../../electron/productionRun/productionRunRepository.ts', import.meta.url)

const root = makeTempDir('nomi-offer-bench-')
const repository = createProductionRunRepository({ projectDirResolver: () => root })
const shotIds = Array.from({ length: SHOTS }, (_, index) => `s${index + 1}`)
// 真画布单镜 Run 一份约几十 KB；提示词撑到这个量级。
const canvasRuns = shotIds.map((shotId) => repository.createGenerationDraft({
  operationId: `canvas-${shotId}`, projectId: 'bench', origin: { host: 'canvas', nodeId: shotId },
  candidate: { candidateId: shotId, revision: 1, moduleId: 'm', providerId: 'p', modelId: 'm', mode: 't2v', prompt: '镜头'.repeat(4000), parameters: {}, references: [] },
}))
const at = '2026-12-24T00:00:00.000Z'
const source = { runId: 'r', projectId: 'bench', gates: [], jobs: [], generationPlan: { operationId: 'op', candidate: { candidateId: 'c' }, presentations: [{
  presentationId: 'o1', shotIds, openedAt: at, fromGate: 0, closed: { at, by: 'handed_to_canvas' },
  handOvers: shotIds.map((shotId) => ({ shotId, by: 'gesture', at, canvasRunId: `canvas-${shotId}`, settled: { at, outcome: 'accepted' } })),
}] } }
const time = (work) => { const started = performance.now(); work(); return performance.now() - started }
const read = (projectId, runId) => repository.read(projectId, runId)

const metrics = { followTotalMs: [], tickMs: [], reopenMs: [] }
for (let run = -1; run < runs; run += 1) {
  const table = createOfferEndTable(read)
  const reopenMs = time(() => table.of(source))
  const followTotalMs = time(() => { for (let write = 0; write < WRITES; write += 1) for (const canvas of canvasRuns) table.follow(canvas) })
  const tickMs = time(() => table.of(source))
  if (run < 0) continue // 第一轮只热身
  metrics.followTotalMs.push(followTotalMs); metrics.tickMs.push(tickMs); metrics.reopenMs.push(reopenMs)
}
fs.rmSync(root, { recursive: true, force: true })
fs.writeFileSync(output, `${JSON.stringify({ runs, noisy: false, machine: currentPerfMachine(), metrics }, null, 2)}\n`)
