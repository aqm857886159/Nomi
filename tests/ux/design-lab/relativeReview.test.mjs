import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { test } from 'vitest'
import { makeTempDir } from '../../../scripts/_test-temp.mjs'
import { collectReview, writeReview } from './relativeReview.mjs'
import { partitionTiles } from './pairedSelection.mjs'

const commit = 'a'.repeat(40), head = 'b'.repeat(40)
const plan = { commit, head, passes: 1, parts: 1, tiles: ['sheet/a', 'sheet/b', 'sheet/c', 'sheet/d'], added: ['sheet/c'], removed: ['sheet/d'], touched: {}, merges: [] }
const run = { compared: 2, unstable: [], failures: [], changed: [{ name: 'sheet/b' }], added: plan.added, removed: plan.removed }
const part = {
  shard: 1, parts: 1, status: 'complete', runner: { platform: 'linux' }, browser: 'same',
  baseCommit: commit, headCommit: head, tolerance: { threshold: 0.05, maxDiffPixels: 40 },
  selected: plan.tiles, baseline: ['sheet/a', 'sheet/b', 'sheet/d'], reference: { failures: [] }, runs: [run],
}

test('list actual changes, additions and removals separately, never the identical tile', () => {
  assert.deepEqual(collectReview(plan, [part]), [
    { name: 'sheet/b', kind: 'changed', shard: 1, sides: ['base', 'head', 'diff'] },
    { name: 'sheet/c', kind: 'added', shard: 1, sides: ['head'] },
    { name: 'sheet/d', kind: 'removed', shard: 1, sides: ['base'] },
  ])
  const only = { ...plan, tiles: ['sheet/c', 'sheet/d'] }
  assert.deepEqual(collectReview(only, [{ ...part, selected: only.tiles, baseline: ['sheet/d'],
    runs: [{ ...run, compared: 0, changed: [] }] }]).map(item => item.kind), ['added', 'removed'])
  assert.deepEqual(collectReview({ ...plan, parts: 0, tiles: [], added: [], removed: [] }, []), [])
})

test('画不出来的格点名排最前，别的格照常有结论；点不出格名的失败整趟不算', () => {
  const reason = 'Error: \u001b[31mTimeout\u001b[39m\n  waiting'
  const head = { ...run, compared: 1, failures: [{ name: 'sheet/b', reason }], changed: [{ name: 'sheet/a' }] }
  assert.deepEqual(collectReview(plan, [{ ...part, runs: [head] }]).map(row => [row.name, row.kind, row.sides.join()]),
    [['sheet/b', 'failed', 'base'], ['sheet/a', 'changed', 'base,head,diff'], ['sheet/c', 'added', 'head'], ['sheet/d', 'removed', 'base']])
  const both = { ...part, reference: { failures: [{ name: 'sheet/a', reason }] }, runs: [{ ...run, compared: 1, failures: [{ name: 'sheet/c', reason }] }] }
  assert.deepEqual(collectReview(plan, [both]).slice(0, 2).map(row => [row.name, row.side, row.sides]), [['sheet/a', 'base', []], ['sheet/c', 'head', []]])
  assert.throws(() => collectReview(plan, [{ ...part, runs: [{ ...run, failures: [{ name: 'Playwright', reason }] }] }]), /Playwright/)
})

test('same counts cannot conceal missing tiles, stale files, relaxed tolerances or a changed registry', () => {
  for (const patch of [{ selected: ['sheet/a', 'sheet/a', 'sheet/b', 'sheet/c'] }, { shard: 2 },
    { headCommit: commit }, { baseCommit: head }, { status: 'incomplete' }, { reference: { failures: [{}] } }, { reference: {} },
    { tolerance: { threshold: 0.2, maxDiffPixels: 40 } }, { baseline: plan.tiles }, { runs: [] }]) {
    assert.throws(() => collectReview(plan, [{ ...part, ...patch }]))
  }
  for (const patch of [{ compared: 1 }, { failures: [{}] }, { unstable: ['sheet/a'] }, { added: [] }, { removed: [] },
    { changed: [{ name: 'sheet/c' }] }, { changed: [...run.changed, ...run.changed] }]) {
    assert.throws(() => collectReview(plan, [{ ...part, runs: [{ ...run, ...patch }] }]))
  }
})

test('all four partitions must agree on the browser and account for every pass', () => {
  const tiles = Array.from({ length: 164 }, (_, i) => 'panel/t' + i)
  const self = { ...plan, head: commit, tiles, shards: partitionTiles(tiles), passes: 5, parts: 4, added: [], removed: [] }
  const parts = [1, 2, 3, 4].map(shard => {
    const selected = self.shards[shard - 1]
    const pass = { ...run, changed: [], added: [], removed: [], compared: selected.length }
    return { ...part, selected, baseline: selected, headCommit: commit, parts: 4, shard, runs: Array(5).fill(pass) }
  })
  assert.deepEqual(collectReview(self, parts), [])
  assert.throws(() => collectReview(self, [...parts.slice(1), parts[1]]))
  assert.throws(() => collectReview(self, [{ ...parts[0], browser: 'other' }, ...parts.slice(1)]))
  const first = parts[0]
  first.runs[2] = { ...first.runs[2], changed: [{ name: first.selected[0] }] }
  assert.throws(() => collectReview(self, parts), /same commit/)
})

test('one overview per screen: only the changed area, the original on the left, candidate on the right and each detail linked', async () => {
  const dir = makeTempDir('lab-relative-gallery-')
  const tiles = Array.from({ length: 61 }, (_, i) => (i ? 'panel' : 'sheet') + '/tile' + i)
  const state = { ...plan, tiles, added: [], removed: [] }
  const packet = { ...part, selected: tiles, baseline: tiles, runs: [{ ...run, compared: 61, changed: tiles.map(name => ({ name })), added: [], removed: [] }] }
  // 一张大图里只有角上 8×8 变了：总览要看得见这一块，不是把整张缩小。
  const canvas = createCanvas(900, 640)
  const ctx = canvas.getContext('2d')
  const file = (tile, side) => path.join(dir, 'parts/1', tile + '-' + side + '.png')
  for (const [side, color] of Object.entries({ base: 'lime', head: 'blue', diff: 'red' })) {
    ctx.fillStyle = color
    ctx.fillRect(800, 500, 8, 8)
    const png = canvas.toBuffer('image/png')
    for (const name of tiles) {
      fs.mkdirSync(path.dirname(file(name, side)), { recursive: true })
      fs.writeFileSync(file(name, side), png)
    }
  }
  packet.durationMs = { 'sheet/tile0': 2073, 'panel/tile1': 891, 'not/selected': 1 }
  assert.deepEqual(await writeReview(dir, state, [packet]), { failed: 0, changed: 61, added: 0, removed: 0 })
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'tile-duration-ms.json'), 'utf8')),
    { 'panel/tile1': 891, 'sheet/tile0': 2073 })
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
  assert.equal(html.match(/-overview.png" alt/g).length, 2)
  assert.equal(html.match(/<h3>/g).length, 61)
  assert.match(html, /parts\/1\/sheet\/tile0-diff.png/)
  const overview = await loadImage(path.join(dir, 'sheet-overview.png'))
  const drawing = createCanvas(overview.width, overview.height).getContext('2d')
  drawing.drawImage(overview, 0, 0)
  assert.deepEqual([...drawing.getImageData(12 + 24, 66 + 24, 1, 1).data], [0, 255, 0, 255])
  assert.deepEqual([...drawing.getImageData(257 + 24, 66 + 24, 1, 1).data], [0, 0, 255, 255])
  fs.unlinkSync(file('sheet/tile0', 'diff'))
  await assert.rejects(writeReview(dir, state, [packet]), /ENOENT/)
})

test('文字版：画不出来的写原因，碰过它的请求相同的格写在一起，别处的单号不变成链接；0 格也有一份', async () => {
  const dir = makeTempDir('lab-relative-summary-')
  const png = createCanvas(4, 4).toBuffer('image/png')
  for (const name of ['a-base', 'a-head', 'a-diff', 'b-base', 'c-head', 'd-base']) {
    fs.mkdirSync(path.join(dir, 'parts/1/sheet'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'parts/1/sheet', name + '.png'), png)
  }
  const touched = { 'sheet/a': [{ number: '#5', file: 'src/ui/Bar.tsx' }, { number: '#4', file: 'src/theme/tokens.ts' }], 'sheet/b': [] }
  const merges = [{ number: '#5', title: 'fix: 收掉 `x` (#85)' }, { number: '#2', title: 'feat: 没列到的' }]
  const pass = { ...run, compared: 1, failures: [{ name: 'sheet/b', reason: '\u001b[31mTimeout\u001b[39m\n <waiting>' }], changed: [{ name: 'sheet/a' }] }
  await writeReview(dir, { ...plan, touched, merges }, [{ ...part, runs: [pass] }])
  const text = fs.readFileSync(path.join(dir, 'summary.md'), 'utf8')
  assert.equal(text, [
    '**画不出来 1 格 · 变了 1 格 · 新增 1 格 · 移除 1 格（拍了 4 格）**', '', `从 ${commit} 到 ${head}`, '',
    '### 画不出来', '- `sheet/b` · 没查到碰过它的请求<br>`这一版画不出来：Timeout waiting`', '',
    '### sheet · 变了 1 格', '- 碰过它：#5（Bar.tsx）、#4（tokens.ts）<br>`a`', '',
    '新增 1 格：`sheet/c`', '', '移除 1 格：`sheet/d`', '',
    '### 碰过这些格的请求', "- #5 `fix: 收掉 'x' (#85)`", '',
  ].join('\n'))
  assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /画不出来 · 1 格[^]*Timeout waiting[^]*变化 · sheet\/a/)
  await writeReview(dir, { ...plan, parts: 0, tiles: [], added: [], removed: [], touched: {}, merges: [] }, [])
  assert.match(fs.readFileSync(path.join(dir, 'summary.md'), 'utf8'), /^\*\*变了 0 格/)
})
