import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-site-paused-features.mts')

function check(list) {
  const dir = makeTempDir('nomi-paused-list-')
  try {
    const file = path.join(dir, 'list.json')
    fs.writeFileSync(file, typeof list === 'string' ? list : JSON.stringify(list))
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', 'tsx', script, file], { encoding: 'utf8' })
    return { status, said: stdout + stderr }
  } finally {
    cleanupTestTemp(dir)
  }
}

test('写对的名单放行，并说清停了什么', () => {
  const { status, said } = check({ pausedFeatures: ['tidy'], heldUpdates: [{ version: '0.26.0', platform: 'win32', arch: 'arm64' }] })
  assert.equal(status, 0, said)
  assert.match(said, /tidy/)
  assert.match(said, /0\.26\.0 win32 arm64/)
})

test('名字写错、版本写成范围、多打一个逗号：都上不了线，并说出是哪一处', () => {
  for (const [list, saying] of [
    [{ pausedFeatures: ['tidyy'], heldUpdates: [] }, /tidyy/],
    [{ pausedFeatures: [], heldUpdates: [{ version: '>=0.26.0' }] }, />=0\.26\.0/],
    [{ pausedFeatures: [], heldUpdates: [{ version: '0.26.0', platform: 'windows' }] }, /windows/],
    ['{ "pausedFeatures": [], "heldUpdates": [], }', /not JSON/],
  ]) {
    const { status, said } = check(list)
    assert.equal(status, 1, said)
    assert.match(said, saying)
  }
})
