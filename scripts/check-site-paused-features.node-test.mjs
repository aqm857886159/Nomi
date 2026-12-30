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
  const { status, said } = check({ pausedFeatures: ['tidy'], pausedModels: [{ vendor: 'apimart', model: 'gpt-image-2' }], heldUpdates: [{ version: '0.26.0', platform: 'win32', arch: 'arm64' }] })
  assert.equal(status, 0, said)
  assert.match(said, /tidy/)
  assert.match(said, /0\.26\.0 win32 arm64/)
  assert.match(said, /apimart\/gpt-image-2/)
  assert.doesNotMatch(said, /停不住/)
})

test('按原文 UTF-8 字节计，刚好 64 KiB 能发，超一个字节就拦住整份名单', () => {
  const json = JSON.stringify({
    pausedFeatures: [],
    pausedModels: [{ vendor: 'relay', model: '本地' }],
    heldUpdates: [{ version: '0.26.0', platform: 'win32' }],
  })
  const full = json + ' '.repeat(64 * 1024 - Buffer.byteLength(json))
  const valid = check(full)
  assert.equal(valid.status, 0, valid.said)
  assert.match(valid.said, /0\.26\.0 win32/)
  const tooLarge = check(full + ' ')
  assert.equal(tooLarge.status, 1, tooLarge.said)
  assert.match(tooLarge.said, /65536/)
})

test('模型名或供应商打错一个字：放行但当场说出来，并列出认得的名字', () => {
  for (const [entry, saying] of [
    [{ vendor: 'apimart', model: 'gpt-image2' }, /没有「gpt-image2」.*停不住.*gpt-image-2/],
    [{ vendor: 'apimar', model: 'gpt-image-2' }, /没有「apimar」.*停不住.*apimart/],
  ]) {
    const { status, said } = check({ pausedFeatures: [], pausedModels: [entry], heldUpdates: [] })
    assert.equal(status, 0, said)
    assert.match(said, saying)
  }
})

test('名字写错、版本写成范围、多打一个逗号：都上不了线，并说出是哪一处', () => {
  for (const [list, saying] of [
    [{ pausedFeatures: ['tidyy'], pausedModels: [], heldUpdates: [] }, /tidyy/],
    [{ pausedFeatures: [], pausedModels: ['gpt-image-2'], heldUpdates: [] }, /pausedModels\[0\]/],
    [{ pausedFeatures: [], pausedModels: [], heldUpdates: [{ version: '>=0.26.0' }] }, />=0\.26\.0/],
    [{ pausedFeatures: [], pausedModels: [], heldUpdates: [{ version: '0.26.0', platform: 'windows' }] }, /windows/],
    ['{ "pausedFeatures": [], "heldUpdates": [], }', /not JSON/],
  ]) {
    const { status, said } = check(list)
    assert.equal(status, 1, said)
    assert.match(said, saying)
  }
})
