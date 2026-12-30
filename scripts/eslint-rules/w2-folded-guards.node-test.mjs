import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const eslint = new ESLint({ cwd: repoRoot })

async function lintErrors(relFile, code) {
  const [res] = await eslint.lintText(code, { filePath: path.join(repoRoot, relFile) })
  return res.messages.filter((m) => m.severity === 2).map((m) => m.ruleId)
}

test('w2-network-entry/single-owner blocks bare fetch and raw http clients in electron', async () => {
  const bare = await lintErrors('electron/net/probeFetch.ts', 'export const run = () => fetch("https://example.com");\n')
  assert.ok(bare.includes('w2-network-entry/single-owner'), JSON.stringify(bare))
  const rawHttp = await lintErrors('electron/net/probeHttp.ts', 'import { request } from "node:https"; export { request };\n')
  assert.ok(rawHttp.includes('w2-network-entry/single-owner'), JSON.stringify(rawHttp))
  const owner = await lintErrors('electron/appFetch.ts', 'export const run = () => fetch("https://example.com");\n')
  assert.ok(!owner.includes('w2-network-entry/single-owner'))
})

test('w2-main-guard/portable blocks hand-built file:// argv URLs and bare pnpm spawn', async () => {
  const argv = await lintErrors('scripts/probeMain.mjs', 'if (import.meta.url === `file://${process.argv[1]}`) console.log(1);\n')
  assert.ok(argv.includes('w2-main-guard/portable'), JSON.stringify(argv))
  const bareSpawn = await lintErrors('scripts/probeSpawn.mjs', 'import { spawnSync } from "node:child_process"; spawnSync("pnpm", ["test"]);\n')
  assert.ok(bareSpawn.includes('w2-main-guard/portable'), JSON.stringify(bareSpawn))
  const ok = await lintErrors('scripts/probeGood.mjs', 'import { pathToFileURL } from "node:url"; if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(1);\n')
  assert.ok(!ok.includes('w2-main-guard/portable'))
})

test('w2-storyboard-owner/single-owner blocks raw shot.params outside allowed owners', async () => {
  const red = await lintErrors('src/workbench/creation/probeShot.ts', 'export const p = (shot: any) => shot.params;\n')
  assert.ok(red.includes('w2-storyboard-owner/single-owner'), JSON.stringify(red))
  const green = await lintErrors('src/workbench/generationCanvas/agent/storyboardShotScope.ts', 'export const p = (shot: any) => shot.params;\n')
  assert.ok(!green.includes('w2-storyboard-owner/single-owner'))
})

test('storyboard owner detects direct, optional and computed params access', async () => {
  const rule = 'w2-storyboard-owner/single-owner'
  const files = [
    'src/workbench/creation/probeShot.ts',
    'src/workbench/generationCanvas/agent/storyboardPlan.ts',
    'src/workbench/creation/storyboard/exec/storyboardProjection.ts',
  ]
  for (const file of files) {
    for (const expression of [
      'shot.params',
      'shot?.params',
      "shot['params']",
      "shot?.['params']",
      'keyframe.params',
      'keyframe?.params',
      'keyframe["params"]',
    ]) {
      const errors = await lintErrors(
        file,
        `export const read = (shot: any, keyframe: any) => ${expression};\n`,
      )
      assert.equal(
        errors.filter((id) => id === rule).length,
        1,
        `${file}: ${expression} — ${JSON.stringify(errors)}`,
      )
    }
  }
})

test('storyboard owner ignores unrelated bindings, comments and strings', async () => {
  const errors = await lintErrors(
    'src/workbench/creation/probeShot.ts',
    `
      // shot.params
      /* keyframe?.params */
      export const note = "shot.params";
      export const read = (snapshot: any, shot: any, params: string) =>
        [snapshot.params, snapshot?.params, snapshot['params'], shot[params]];
    `,
  )
  assert.ok(!errors.includes('w2-storyboard-owner/single-owner'))
})

test('storyboard owner permits computed access in the scope owner', async () => {
  const errors = await lintErrors(
    'src/workbench/generationCanvas/agent/storyboardShotScope.ts',
    "export const read = (shot: any) => shot?.['params'];\n",
  )
  assert.ok(!errors.includes('w2-storyboard-owner/single-owner'))
})

test('w2-heavy-path/zero-debt blocks main-process sync child processes and ffmpeg -loop', async () => {
  const syncChild = await lintErrors('electron/probeHeavy.ts', 'import { execFileSync } from "node:child_process"; export const x = () => execFileSync("echo", ["hi"]);\n')
  assert.ok(syncChild.includes('w2-heavy-path/zero-debt'), JSON.stringify(syncChild))
  const loop = await lintErrors('electron/export/probeLoop.ts', 'export const args = ["-loop", "1"];\n')
  assert.ok(loop.includes('w2-heavy-path/zero-debt'), JSON.stringify(loop))
})

test('w2-ffmpeg-owner/single-owner blocks direct ffmpeg/ffprobe spawn across matrix outside owner registry', async () => {
  const matrix = [
    { file: 'electron/video/probeFfmpeg.ts', code: 'import { spawn } from "node:child_process"; export const run = () => spawn("ffmpeg", ["-version"]);\n', expectBlocked: true },
    { file: 'electron/assets/probeFfprobe.ts', code: 'import { execFile } from "node:child_process"; export const run = () => execFile("ffprobe", ["-version"]);\n', expectBlocked: true },
    { file: 'electron/export/mediaProbe.ts', code: 'import { spawn } from "node:child_process"; export const run = () => spawn("ffmpeg", ["-version"]);\n', expectBlocked: false },
  ]
  for (const row of matrix) {
    const hits = await lintErrors(row.file, row.code)
    assert.equal(hits.includes('w2-ffmpeg-owner/single-owner'), row.expectBlocked, `${row.file}: ${JSON.stringify(hits)}`)
  }
})

test('w2-canvas-edges/single-owner blocks unowned .edges writes', async () => {
  const red = await lintErrors('src/workbench/generationCanvas/probeEdge.ts', 'export const add = (state: any, e: any) => { state.edges.push(e); };\n')
  assert.ok(red.includes('w2-canvas-edges/single-owner'), JSON.stringify(red))
  const owner = await lintErrors('src/workbench/generationCanvas/store/canvasEdgeWrite.ts', 'export const add = (state: any, e: any) => { state.edges.push(e); };\n')
  assert.ok(!owner.includes('w2-canvas-edges/single-owner'))
})

test('w2-error-surface/no-diagnostic-sink blocks leaking diagnostic into toast/setError', async () => {
  const red = await lintErrors('src/workbench/ai/probeDiag.ts', 'export const show = (toast: any, res: any) => toast(res.diagnostic);\n')
  assert.ok(red.includes('w2-error-surface/no-diagnostic-sink'), JSON.stringify(red))
  const green = await lintErrors('src/workbench/ai/probeDiagOk.ts', 'export const show = (log: any, res: any) => log(res.diagnostic);\n')
  assert.ok(!green.includes('w2-error-surface/no-diagnostic-sink'))
})
