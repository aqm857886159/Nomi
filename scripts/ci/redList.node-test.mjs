import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { makeTempDir } from '../_test-temp.mjs'
import { describeReds, traceReds } from './redList.mjs'

test('红的检查各说一行：上次改是哪笔、这次改没改它、谁碰了它读的文件；扫整仓的说没找到', () => {
  const cwd = makeTempDir('red-list-')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  const commit = (message, files) => {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
      fs.writeFileSync(path.join(cwd, file), text)
    }
    git('add', '-A')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message)
  }
  git('init', '-qb', 'main')
  commit('检查写下来', {
    'package.json': JSON.stringify({ scripts: { 'check:pages': 'pnpm run pages', pages: 'node ./scripts/check-pages.mjs' } }),
    'src/button.tsx': 'export const Button = 1\n',
    'src/button.test.tsx': "import { Button } from './button'\n",
    'src/other.ts': 'export const other = 1\n',
    'scripts/check-pages.mjs': "read('src/pages.json')\n",
    'src/pages.json': '[]\n',
  })
  git('checkout', '-qb', 'work')
  commit('按钮换了名字', { 'src/button.tsx': 'export const Button = 2\n', 'src/other.ts': 'export const other = 2\n' })
  commit('多了一页', { 'src/pages.json': '["a"]\n' })

  const red = (what, extra) => ({ job: 'Unit (1)', what, path: '.github', message: '', ...extra })
  const [button, pages, step] = traceReds([
    red('src/button.test.tsx > 名字', { path: 'src/button.test.tsx', message: 'expected 1' }),
    red('src/button.test.tsx > 大小', { path: 'src/button.test.tsx' }),
    red('check:pages'),
    red('Node test suites'),
  ], { cwd, base: 'main' })

  assert.deepEqual([button.names.length, button.own, button.touched.map(({ file }) => file)], [2, false, ['src/button.tsx']], '同一份检查并一行，没读的文件不算')
  assert.match(button.last, /^\d{4}-\d\d-\d\d \w+ 检查写下来$/)
  assert.match(button.touched[0].commits[0], /按钮换了名字/)
  assert.deepEqual(pages.touched.map(({ file }) => file), ['src/pages.json'], '门岗读的不是代码也认得')
  assert.deepEqual([step.last, step.touched], ['', []], '只有一步的名字，没有哪份检查')

  const said = describeReds([button, { ...pages, own: true, touched: [] }, step], 'https://run')
  assert.match(said, /红了 3 处/)
  assert.match(said, /button\.test\.tsx.*这次没改它.*按钮换了名字/)
  assert.match(said, /check:pages.*这次改过它.*没找到/)
  assert.match(said, /Node test suites.*看 Unit \(1\) 的日志/)
})

test('node:test 红了报成注解：哪份文件、哪一条、原话；外层因为里头红的不重复报', () => {
  const file = path.join(makeTempDir('node-annotation-'), 'a.node-test.mjs')
  fs.writeFileSync(file, "import test from 'node:test'\ntest('外层', async (t) => { await t.test('里头', () => { throw new Error('坏了') }) })\ntest('好的', () => {})\n")
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  const { stdout } = spawnSync(process.execPath, ['--test', '--test-reporter=./scripts/ci/nodeTestAnnotations.mjs', '--test-reporter-destination=stdout', file], { encoding: 'utf8', env })
  assert.match(stdout, /^::error file=\S*a\.node-test\.mjs,line=2,title=\S*a\.node-test\.mjs > 里头::坏了\n$/)
})
