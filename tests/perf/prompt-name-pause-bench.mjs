#!/usr/bin/env node
// 写提示词停手那一下：全片名单 + 字里叫得到谁 + 放得下几张，在最坏规模下要多久（设计卡 docs/design/boards/2026-12-26-tab-and-connect/design-card.md ★7）。
// 真函数：canvasCallSheet（画布交名单）与 promptReferenceOffer（算该给什么标签），和提示词框停手 200ms 后问的是同一对。纯计算，零花费、零外网。
// 接口同 tests/perf/node-json-bench.mjs 的约定：--runs N --out 文件 → { runs, noisy, metrics: { 名字: number[] } }。
import { currentPerfMachine } from '../../scripts/perf-scenarios-lib.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { require as tsxRequire } from 'tsx/cjs/api'

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1] }
const runs = Number(arg('--runs', 5))
const output = arg('--out', '')
if (!output || !Number.isInteger(runs) || runs < 1) throw new Error('Use --out <result.json> and a positive --runs')

const load = (file) => tsxRequire(`../../src/workbench/${file}`, import.meta.url)
const { canvasCallSheet } = load('generationCanvas/store/canvasAutoReference.ts')
const { promptReferenceOffer } = load('assets/promptReferenceOffer.ts')
const { promptDoc } = load('assets/promptDoc.testkit.ts')

const NAMED = 400
const SHOTS = 100
const LINES = 600
const MENTIONED = 20

const name = (index) => `角色${String.fromCharCode(0x4e00 + index)}${String.fromCharCode(0x5000 + index)}`
const cast = Array.from({ length: NAMED }, (_, index) => ({
  id: `c${index}`, kind: 'image', title: `${name(index)} · 定妆`, categoryId: 'shots', position: { x: 0, y: index }, status: 'success',
  result: { id: `r${index}`, type: 'image', url: `nomi-local://asset/${index}.png`, createdAt: 1 },
}))
const prompt = `${cast.slice(0, MENTIONED).map((_, index) => name(index)).join('在雨夜的街口停下来，回头看了一眼')}${'路灯一盏一盏亮起来，镜头慢慢推近。'.repeat(80)}`
const shots = Array.from({ length: SHOTS }, (_, index) => ({
  id: `s${index}`, kind: 'video', title: '镜头', categoryId: 'shots', position: { x: 400, y: index }, status: 'idle', shotIndex: index + 1, prompt,
  meta: { modelKey: 'seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 'omni' } },
}))
const nodes = [...cast, ...shots]
const writing = shots.at(-1).id
const edges = Array.from({ length: LINES }, (_, index) => ({ id: `e${index}`, source: `c${index % NAMED}`, target: `s${index % (SHOTS - 1)}`, mode: 'reference' }))
const doc = promptDoc(prompt)

function onePause() {
  const started = performance.now()
  const offer = promptReferenceOffer({ doc, caret: null, whole: true, skipped: new Set() }, { ...canvasCallSheet(nodes, edges, writing, false), shot: prompt })
  const elapsed = performance.now() - started
  if (offer?.picks?.length !== MENTIONED) throw new Error(`the pause offered ${offer?.picks?.length ?? 0} pictures instead of ${MENTIONED}`)
  return Number(elapsed.toFixed(2))
}

const busy = () => os.loadavg()[1] >= 10
let noisy = busy()
for (let index = 0; index < 10; index += 1) onePause()
const pauseMs = Array.from({ length: runs }, onePause)
noisy = noisy || busy()

fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true })
fs.writeFileSync(output, JSON.stringify({
  scope: `${nodes.length} cards, ${LINES} lines, a ${prompt.length}-character prompt naming ${MENTIONED} of ${NAMED} pictures; one pause through the real canvasCallSheet / promptReferenceOffer`,
  date: new Date().toISOString(), machine: currentPerfMachine(), node: process.version, noisy, runs, metrics: { pauseMs },
}, null, 2))
console.log(JSON.stringify({ pauseMs, noisy }))
