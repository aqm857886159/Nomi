import assert from 'node:assert/strict'
import { test } from 'vitest'
import { affectedTiles, checkSelection, isLabPictureInput, partitionTiles, tilesByFile, tilesForPart, touchedBy, unclaimedInputs } from './pairedSelection.mjs'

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
  for (const file of ['src/ui/colors.css', 'public/mono.woff2', 'src/theme/tokens.ts', 'shell.tsx', 'pnpm-lock.yaml', 'package.json', 'vite.config.ts'])
    assert.deepEqual(affectedTiles([file], before, after).tiles, all)
})

test('docs and unreachable code take zero shots, and an empty graph fails closed', () => {
  assert.deepEqual(affectedTiles(['docs/a.md', 'electron/irrelevant.ts'], before, before), { tiles: [], parts: 0 })
  assert.throws(() => tilesByFile({}, states))
  assert.throws(() => tilesByFile(modules, {}))
  assert.throws(() => tilesByFile(modules, { ...states, 'two.tsx': ['a/one'] }))
})

test('每一格写得出最可能是哪几份请求、凭哪个文件：只牵动几格的排在动了全局的前面，最多三份', () => {
  const merges = [
    { number: '#1', files: ['public/mono.woff2'] },
    { number: '#2', files: ['two.tsx', 'docs/a.md'] },
    { number: '#3', files: ['shared.ts', 'view.tsx'] },
    { number: '#4', files: ['docs/a.md'] },
    { number: '#5', files: ['public/mono.woff2'] },
    { number: '#6', files: ['public/mono.woff2'] },
  ]
  const said = Object.entries(touchedBy(all, merges, before, after)).map(([tile, found]) => [tile, found.map(({ number, file }) => `${number} ${file}`).join('，')])
  const font = number => `${number} public/mono.woff2`
  assert.deepEqual(Object.fromEntries(said), {
    'a/new': [font('#1'), font('#5'), font('#6')].join('，'), 'a/one': ['#3 view.tsx', font('#1'), font('#5')].join('，'),
    'a/other': ['#3 view.tsx', font('#1'), font('#5')].join('，'), 'b/two': ['#2 two.tsx', '#3 shared.ts', font('#1')].join('，'),
  })
})

test('画面会读到的才算改动：界面源码、被界面印出来的文档、对照自己；别的文档和官网不算', () => {
  for (const file of ['src/workbench/timeline/TimelinePanel.tsx', 'electron/shared/mainWindowSize.json', 'electron/productionRun/budgetLedger.ts', 'tailwind.config.ts', 'public/fonts/mono.woff2', 'pnpm-lock.yaml', 'resources/first-film/1.mp4', 'docs/release-notes/v0.25.0.md', 'tests/ux/design-lab/design-lab.visual.spec.mjs'])
    assert.equal(isLabPictureInput(file), true, file)
  for (const file of ['README.md', 'resources/THIRD_PARTY_NOTICES.md', 'docs/plan/x.md', 'electron/preload.ts', 'src/workbench/README.md', 'marketing/site.css', 'scripts/check-design-lab.mjs'])
    assert.equal(isLabPictureInput(file), false, file)
})

test('画面读到了没认领的仓内文件就点名；依赖包、虚拟模块、仓外文件不算', () => {
  const graph = { bundled: new Set(['src/a.ts', 'electron/newcomer.ts', 'node_modules/react/index.js', '\0vite/preload', '/abs/pkg.js', 'virtual:x']), styles: new Set(['src/design/tokens.ts', '../up.ts']) }
  assert.deepEqual(unclaimedInputs(graph, file => file !== 'virtual:x'), ['electron/newcomer.ts'])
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

test('schedule the expensive states first, use the median for new states and keep a single partition plan', () => {
  const times = { 'a/1': 10, 'a/2': 8, 'a/3': 6, 'a/4': 4, 'a/5': 2 }
  const tiles = [...Object.keys(times), 'a/new']
  const shards = partitionTiles(tiles, times)
  assert.deepEqual(shards, [['a/1'], ['a/2'], ['a/3', 'a/4'], ['a/new', 'a/5']])
  assert.deepEqual(partitionTiles(tiles.toReversed(), times), shards)
  const plan = { head: 'new', commit: 'old', tiles, parts: 4, shards }
  assert.deepEqual(tilesForPart(checkSelection(plan, 'new', 'old'), '4'), ['a/new', 'a/5'])
  assert.throws(() => tilesForPart(plan, '5'), /shard/)
  const check = entries => checkSelection({ ...plan, shards: entries }, 'new', 'old')
  for (const changed of [undefined, [], shards.slice(0, 3), [[], ...shards.slice(1)],
    [...shards.slice(0, 3), ['a/1', 'a/5']], [...shards.slice(0, 3), ['a/wrong', 'a/5']]]) {
    assert.throws(() => check(changed), /shard/)
  }
})

test('Tailwind inputs outside the app graph apply globally, even when one screen imports a token directly', () => {
  const cssOwner = tilesByFile(modules, states, ['view.tsx'])
  for (const input of ['tailwind.config.ts', 'view.tsx']) {
    assert.deepEqual(affectedTiles([input], before, cssOwner).tiles, ['a/one', 'a/other', 'b/two'])
  }
  assert.deepEqual(affectedTiles(['one.tsx'], before, cssOwner).tiles, ['a/one', 'a/other'])
})
