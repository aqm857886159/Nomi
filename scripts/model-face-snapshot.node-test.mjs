// 工具清单拆成一个工具一份之后，两条不相干的分支不许再撞（2026-12-26，
// 复盘 docs/engineering/direction-checks/2026-12-26-split-ledgers.md）。
//
// 冲突用真的 `git merge` 演，不比对我们自己写的文件格式；落盘和读回都走生产代码。两头都要红：
// 换回一份大文件，合并那几条红；检查见谁都拦，合完该绿的那几条红。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import { makeTempDir } from './_test-temp.mjs'
import { formatEntryJson } from './lib/entryDirectory.mjs'
import { repoRoot } from './lib/repoPaths.mjs'
import { assemblyProblems, entryProblems, MODEL_FACE_DIR, readModelFaceBaseline, rosterProblems, writeModelFaceEntries } from './model-face-snapshot.mjs'

const real = readModelFaceBaseline(repoRoot)
const REAL_TOOLS = real.order.map((name) => real.entries.find((entry) => entry.name === `${name}.json`).value)

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { cwd, env, encoding: 'utf8', stdio: 'pipe' })

/** 改工具的人真会做的两步：手改名单，再重算每个工具那份。 */
function save(root, tools) {
  fs.writeFileSync(path.join(root, MODEL_FACE_DIR, '_meta.json'), formatEntryJson({ order: tools.map((tool) => tool.name) }))
  writeModelFaceEntries(root, tools)
}

function check(root, tools) {
  const baseline = readModelFaceBaseline(root)
  return [...rosterProblems(baseline.order, tools), ...entryProblems(baseline.entries, tools)]
}

/** 两条分支各做一件事，再合到一起；返回冲突的文件名（空 = 合上了）。 */
function mergeTwo(left, right) {
  const root = makeTempDir('model-face-merge-')
  fs.mkdirSync(path.join(root, MODEL_FACE_DIR), { recursive: true })
  save(root, REAL_TOOLS)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'base')
  for (const [branch, tools] of [['left', left], ['right', right]]) {
    git(root, 'checkout', '-q', '-b', branch, 'main')
    save(root, tools)
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', branch)
  }
  const merge = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'merge', '-q', '--no-edit', 'left'], { cwd: root, env, encoding: 'utf8' })
  const conflicts = git(root, 'diff', '--name-only', '-z', '--diff-filter=U').split('\0').filter(Boolean)
  assert.equal(merge.status === 0, conflicts.length === 0, merge.stderr)
  return { root, conflicts }
}

const edit = (tools, name, promptSnippet) => tools.map((tool) => (tool.name === name ? { ...tool, promptSnippet } : tool))
const addAfter = (tools, after, name) => tools.flatMap((tool) => (tool.name === after ? [tool, { ...tool, name }] : [tool]))
const [first, second] = [real.order[3], real.order[4]]
const far = real.order.at(-4)

test('两条分支各改一个工具（名单里还挨着）：合得上，合完是绿的', () => {
  const { root, conflicts } = mergeTwo(edit(REAL_TOOLS, first, '左边改的'), edit(REAL_TOOLS, second, '右边改的'))
  assert.deepEqual(conflicts, [])
  assert.deepEqual(check(root, edit(edit(REAL_TOOLS, first, '左边改的'), second, '右边改的')), [])
})

test('两条分支各加一个工具：合得上，合完是绿的，两个都在', () => {
  const { root, conflicts } = mergeTwo(addAfter(REAL_TOOLS, first, 'left_new'), addAfter(REAL_TOOLS, far, 'right_new'))
  assert.deepEqual(conflicts, [])
  const merged = addAfter(addAfter(REAL_TOOLS, first, 'left_new'), far, 'right_new')
  assert.deepEqual(check(root, merged), [])
  assert.equal(readModelFaceBaseline(root).order.length, REAL_TOOLS.length + 2)
})

test('两条分支在名单同一处各加一个：谁先谁后要人定，只撞名单那一份', () => {
  const { conflicts } = mergeTwo(addAfter(REAL_TOOLS, first, 'left_new'), addAfter(REAL_TOOLS, first, 'right_new'))
  assert.deepEqual(conflicts, [`${MODEL_FACE_DIR}/_meta.json`])
})

test('少一个工具、换先后、多一个没进名单的：都点名', () => {
  const missing = REAL_TOOLS.filter((tool) => tool.name !== first)
  assert.match(rosterProblems(real.order, missing).join('\n'), new RegExp(`^- ${first}（`))
  const swapped = [...REAL_TOOLS]
  ;[swapped[3], swapped[4]] = [swapped[4], swapped[3]]
  assert.match(rosterProblems(real.order, swapped).join('\n'), /^目录\*\*顺序\*\*变了/)
  assert.deepEqual(rosterProblems(real.order, addAfter(REAL_TOOLS, first, 'brand_new')), [`+ brand_new（新工具，名单里还没有；排在 ${first} 后面）`])
})

test('声明和装配逐名对账：漏装的点名在哪声明；声明里数不到的也点名，不当成没事', () => {
  const declared = new Map(REAL_TOOLS.map((tool) => [tool.name, 'verbs/x.ts']))
  assert.deepEqual(assemblyProblems(declared, REAL_TOOLS), [])
  assert.deepEqual(assemblyProblems(declared, REAL_TOOLS.filter((tool) => tool.name !== first)), [`- ${first}（verbs/x.ts 里声明了，没装配上）`])
  declared.delete(first)
  assert.match(assemblyProblems(declared, REAL_TOOLS).join('\n'), new RegExp(`^\\+ ${first}（装配出来了`))
})

test('改了一句话、少一份文件、多一份文件、文件名和里面的名字不一样：都点名', () => {
  assert.deepEqual(entryProblems(real.entries, edit(REAL_TOOLS, first, '换了一句')), [`~ ${first}`])
  assert.deepEqual(entryProblems(real.entries.filter((entry) => entry.name !== `${first}.json`), REAL_TOOLS), [`+ ${first}（还没有 ${first}.json）`])
  assert.deepEqual(entryProblems([...real.entries, { name: 'ghost.json', value: {} }], REAL_TOOLS), ['- ghost.json（没有哪个工具对应这份文件）'])
  const renamed = real.entries.map((entry) => (entry.name === `${first}.json` ? { ...entry, value: { ...entry.value, name: second } } : entry))
  assert.deepEqual(entryProblems(renamed, REAL_TOOLS), [`~ ${first}`])
})

test('重算不替人改名单；拆开前的那份大文件还在就读不了', () => {
  const { root } = mergeTwo(edit(REAL_TOOLS, first, '左边改的'), edit(REAL_TOOLS, second, '右边改的'))
  writeModelFaceEntries(root, addAfter(REAL_TOOLS, first, 'brand_new'))
  assert.deepEqual(readModelFaceBaseline(root).order, real.order)
  fs.writeFileSync(path.join(root, 'scripts/model-face-baseline.json'), '{}\n')
  assert.throws(() => readModelFaceBaseline(root), /旧大文件不该还在/)
})
