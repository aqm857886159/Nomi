import assert from 'node:assert/strict'
import test from 'node:test'
import { walkScenes } from './_walkScenes.mjs'

test('未选场时照常全跑，实际完成场次和断言后才能报通过', () => {
  const all = walkScenes({ argv: [] })
  assert.equal(all.only, null)
  assert.equal(all.includes('agent'), true)
  assert.throws(() => all.checkedCount(0), /没有完成/)
  all.complete('agent')
  assert.throws(() => all.checkedCount(0), /没有完成/)
  assert.equal(all.checkedCount(9), 9)
})

test('单场原名保留。拼错或当前平台未执行的场次都报错', () => {
  const chosen = walkScenes({ argv: ['--only', 'agent'] })
  assert.equal(chosen.only, 'agent')
  assert.equal(chosen.includes('agent-empty'), false)
  assert.equal(chosen.includes('agent'), true)
  chosen.complete('agent')
  assert.equal(chosen.checkedCount(9), 9)
  for (const name of ['unknown', 'disk-full']) {
    const missing = walkScenes({ argv: ['--only', name] })
    assert.throws(() => missing.checkedCount(0), { message: `--only 未完成的场次：${name}` })
  }
})

test('多场只执行了一部分时，即便已有断言通过也不能报通过', () => {
  const some = walkScenes({ argv: ['--only=quiet,placed'], list: true })
  assert.equal(some.includes('pictures'), false)
  assert.equal(some.includes('placed'), true)
  some.complete('placed')
  assert.throws(() => some.checkedCount(9), /未完成的场次：quiet/)
  some.complete('quiet')
  assert.equal(some.checkedCount(12), 12)
})

test('缺值、空名、重复选择和在单场入口传列表都不能悄悄跑全套或部分场次', () => {
  for (const argv of [['--only'], ['--only='], ['--only', '--nightly'], ['--only', 'quiet,'], ['--only=quiet,quiet'], ['--only=x', '--only=y']]) {
    assert.throws(() => walkScenes({ argv, list: true }), /--only/)
  }
  assert.throws(() => walkScenes({ argv: ['--only', 'agent,agent-empty'] }), /--only/)
})
