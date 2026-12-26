import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { test } from 'vitest'
import { makeTempDir } from '../../../scripts/_test-temp.mjs'
import { collectReview, writeReview } from './relativeReview.mjs'
import { partitionTiles } from './pairedSelection.mjs'

const commit = 'a'.repeat(40), head = 'b'.repeat(40)
const plan = { commit, head, passes: 1, parts: 1, tiles: ['sheet/a', 'sheet/b', 'sheet/c', 'sheet/d'], added: ['sheet/c'], removed: ['sheet/d'] }
const run = { compared: 2, unstable: [], failures: [], changed: [{ name: 'sheet/b' }], added: plan.added, removed: plan.removed }
const part = {
  shard: 1, parts: 1, status: 'complete', runner: { platform: 'linux' }, browser: 'same',
  baseCommit: commit, headCommit: head, tolerance: { threshold: 0.05, maxDiffPixels: 40 },
  selected: plan.tiles, baseline: ['sheet/a', 'sheet/b', 'sheet/d'], reference: { failures: [] }, runs: [run],
}

test('list actual changes, additions and removals separately, never the identical tile', () => {
  assert.deepEqual(collectReview(plan, [part]), [
    { name: 'sheet/b', kind: 'changed', shard: 1 },
    { name: 'sheet/c', kind: 'added', shard: 1 },
    { name: 'sheet/d', kind: 'removed', shard: 1 },
  ])
  const only = { ...plan, tiles: ['sheet/c', 'sheet/d'] }
  assert.deepEqual(collectReview(only, [{ ...part, selected: only.tiles, baseline: ['sheet/d'],
    runs: [{ ...run, compared: 0, changed: [] }] }]).map(item => item.kind), ['added', 'removed'])
  assert.deepEqual(collectReview({ ...plan, parts: 0, tiles: [], added: [], removed: [] }, []), [])
})

test('same counts cannot conceal missing tiles, stale files, relaxed tolerances or a changed registry', () => {
  for (const patch of [{ selected: ['sheet/a', 'sheet/a', 'sheet/b', 'sheet/c'] }, { shard: 2 },
    { headCommit: commit }, { baseCommit: head }, { status: 'incomplete' }, { reference: { failures: [{}] } },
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

test('many changes yield one overview per screen with the original on the left, candidate on the right and each detail linked', async () => {
  const dir = makeTempDir('lab-relative-gallery-')
  const tiles = Array.from({ length: 61 }, (_, i) => (i ? 'panel' : 'sheet') + '/tile' + i)
  const state = { ...plan, tiles, added: [], removed: [] }
  const packet = { ...part, selected: tiles, baseline: tiles, runs: [{ ...run, compared: 61, changed: tiles.map(name => ({ name })), added: [], removed: [] }] }
  const canvas = createCanvas(8, 8)
  const ctx = canvas.getContext('2d')
  const file = (tile, side) => path.join(dir, 'parts/1', tile + '-' + side + '.png')
  for (const [side, color] of Object.entries({ base: 'red', head: 'blue', diff: 'green' })) {
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 8, 8)
    const png = canvas.toBuffer('image/png')
    for (const name of tiles) {
      fs.mkdirSync(path.dirname(file(name, side)), { recursive: true })
      fs.writeFileSync(file(name, side), png)
    }
  }
  packet.durationMs = { 'sheet/tile0': 2073, 'panel/tile1': 891, 'not/selected': 1 }
  assert.equal(await writeReview(dir, state, [packet]), 61)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'tile-duration-ms.json'), 'utf8')),
    { 'panel/tile1': 891, 'sheet/tile0': 2073 })
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
  assert.equal(html.match(/-overview.png" alt/g).length, 2)
  assert.equal(html.match(/<h3>/g).length, 61)
  assert.match(html, /parts\/1\/sheet\/tile0-diff.png/)
  const { mark } = JSON.parse(fs.readFileSync(path.join(dir, 'changes.json'), 'utf8'))
  assert.match(mark, /^[0-9a-f]{12}$/)
  assert.match(html, new RegExp('图看过 ' + mark))
  const overview = await loadImage(path.join(dir, 'sheet-overview.png'))
  const drawing = createCanvas(overview.width, overview.height).getContext('2d')
  drawing.drawImage(overview, 0, 0)
  assert.deepEqual([...drawing.getImageData(12, 66, 1, 1).data], [255, 0, 0, 255])
  assert.deepEqual([...drawing.getImageData(257, 66, 1, 1).data], [0, 0, 255, 255])
  // 图号只跟着变了的那些图走：换一对提交、多一格新增都不变；任何一张图不同就变。
  const markOf = async (selection, packets) => {
    await writeReview(dir, selection, packets)
    return JSON.parse(fs.readFileSync(path.join(dir, 'changes.json'), 'utf8')).mark
  }
  const extra = { ...state, head: 'c'.repeat(40), tiles: [...tiles, 'sheet/new'], added: ['sheet/new'] }
  const added = { ...packet, headCommit: extra.head, selected: extra.tiles, runs: [{ ...packet.runs[0], added: ['sheet/new'] }] }
  fs.copyFileSync(file('sheet/tile0', 'head'), file('sheet/new', 'head'))
  assert.equal(await markOf(extra, [added]), mark)
  fs.copyFileSync(file('sheet/tile0', 'diff'), file('panel/tile1', 'head'))
  assert.notEqual(await markOf(state, [packet]), mark)
  const still = { ...packet, runs: [{ ...packet.runs[0], changed: [] }] }
  assert.equal(await writeReview(dir, state, [still]), 0)
  assert.equal(await markOf(state, [still]), '')
  fs.unlinkSync(file('sheet/tile0', 'diff'))
  await assert.rejects(writeReview(dir, state, [packet]), /ENOENT/)
})
