import assert from 'node:assert/strict'
import { test } from 'vitest'
import { affectedTiles, checkSelection, tilesByFile } from './pairedSelection.mjs'

const modules = {
  'index.ts': ['one.tsx', 'two.tsx', 'shell.tsx'],
  'one.tsx': ['shared.ts', 'lazy.tsx?raw'],
  'two.tsx': ['shared.ts'],
  'lazy.tsx?raw': ['view.tsx'],
  'view.tsx': ['one.tsx'],
  'shared.ts': [],
  'shell.tsx': [],
}
const states = { 'one.tsx': ['a/one', 'a/other'], 'two.tsx': ['b/two'] }
const before = tilesByFile(modules, states)
const after = tilesByFile({ 'index.ts': modules['index.ts'], 'one.tsx': ['new.tsx'], 'new.tsx': [],
  'two.tsx': ['shared.ts'], 'shared.ts': [], 'shell.tsx': [] },
  { ...states, 'one.tsx': ['a/one', 'a/new'] })
const all = ['a/new', 'a/one', 'a/other', 'b/two']

test('a lazy import, its query suffix and an import cycle belong to exactly the associated registry', () => {
  for (const file of ['one.tsx', 'lazy.tsx', 'view.tsx'])
    assert.deepEqual(affectedTiles([file], before, before).tiles, ['a/one', 'a/other'])
})

test('the union retains additions and removals even when a dependency changed sides', () => {
  for (const file of ['new.tsx', 'view.tsx', 'one.tsx']) {
    const selected = affectedTiles([file], before, after)
    assert.deepEqual(selected.tiles, ['a/new', 'a/one', 'a/other'])
    assert.equal(selected.parts, 1)
  }
  assert.deepEqual(affectedTiles(['shared.ts'], before, after).tiles, all)
})

test('global resources and the common shell cannot skip pending screens', () => {
  for (const file of ['src/ui/colors.css', 'public/mono.woff2', 'src/theme/tokens.ts', 'shell.tsx', 'pnpm-lock.yaml'])
    assert.deepEqual(affectedTiles([file], before, after).tiles, all)
})

test('docs and unreachable code take zero shots, and an empty graph fails closed', () => {
  assert.deepEqual(affectedTiles(['docs/a.md', 'electron/irrelevant.ts'], before, before), { tiles: [], parts: 0 })
  assert.throws(() => tilesByFile({}, states))
  assert.throws(() => tilesByFile(modules, {}))
  assert.throws(() => tilesByFile(modules, { ...states, 'two.tsx': ['a/one'] }))
})

test('a shared change uses four partitions for a large selection', () => {
  const large = tilesByFile({ ...modules }, { 'one.tsx': Array.from({ length: 300 }, (_, i) => 'a/' + i) })
  assert.equal(affectedTiles(['shared.ts'], large, large).parts, 4)
})

test('a report cannot silently reuse another head or lose tiles through bad partitions', () => {
  const selection = { head: 'new', commit: 'old', tiles: ['a/tile'], parts: 1 }
  const check = changes => checkSelection({ ...selection, ...changes }, 'new', 'old')
  assert.equal(check({}).tiles.length, 1)
  for (const changes of [{ head: 'other' }, { commit: 'other' }, { parts: 0 }, { tiles: [] },
    { tiles: ['a/one', 'a/one'] }, { tiles: ['../outside'] }, { tiles: ['a/two/b'] }]) assert.throws(() => check(changes))
})
