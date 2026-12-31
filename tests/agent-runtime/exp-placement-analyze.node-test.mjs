import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { makeTempDir } from '../../scripts/_test-temp.mjs'

test('placement measures order across turns, excludes empty, tool and failed replies from pure text', t => {
  const dir = makeTempDir('placement-')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'authority-block.txt'), '- add_shots | write')
  const trials = [
    ['read','bash','add_shots'], ['add_shots','bash'], ['read'], [], [], [], ['bash'],
  ].map((names, index) => ({
    index, trialError: index === 4 ? 'timeout' : undefined,
    turns: [{ assistantText: index === 5 ? '  ' : 'answer', httpCalls: 1 },
      ...names.map(name => ({ calls: [{ name }], httpCalls: 1 }))],
  }))
  fs.writeFileSync(path.join(dir, 'trials-A.json'), JSON.stringify({ trials }))
  const out = execFileSync(process.execPath, ['tests/agent-runtime/exp-placement-analyze.mjs'], {
    env: { ...process.env, EXP_ROOT: dir }, encoding: 'utf8',
  })
  for (const row of ['全程纯文字回复 | 1/7', '先掏替身工具 | 2/7', '先调分镜写入 | 1/7', '试次级异常 | 1 |']) {
    assert.ok(out.includes(row), row)
  }
})
