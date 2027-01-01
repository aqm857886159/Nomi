import assert from 'node:assert/strict'
import test from 'node:test'
import { NIGHTLY_RUN_NAME, whyNoNightly, whyNotNow } from './mainFullRound.mjs'

const at = (beijing) => Date.parse(`2026-12-27T${beijing}:00+08:00`)
const round = (beijing, head_sha = 'old') => ({ head_sha, created_at: new Date(at(beijing)).toISOString() })
const done = { status: 'completed' }

test('清早、傍晚各起一遍；主干没动过、这一段跑过了、夜跑在跑、不在这两段里都不起', () => {
  const start = (over) => whyNotNow({ now: at('05:30'), head: 'new', round: undefined, night: done, ...over }) === null
  assert.equal(start(), true)
  assert.equal(start({ now: at('16:00'), round: round('05:30') }), true, '清早跑过，傍晚照样起')
  assert.equal(start({ now: at('16:00'), round: round('05:30', 'new') }), false, '主干没动过')
  assert.equal(start({ now: at('20:59'), round: round('15:01') }), false, '傍晚这一段已经跑过')
  assert.equal(start({ now: at('08:59'), round: round('03:00') }), false, '清早这一段已经跑过')
  assert.equal(start({ now: at('18:00'), night: { status: 'in_progress' } }), false, '夜跑在跑')
  for (const quiet of ['00:10', '02:59', '09:00', '14:59', '21:00']) assert.equal(start({ now: at(quiet) }), false, quiet)
})

test('夜跑只在北京 3–7 点起，每晚一次；点名跑和性能对比不算今晚起过', () => {
  const run = (beijing, display_title = NIGHTLY_RUN_NAME) => ({ display_title, created_at: new Date(at(beijing)).toISOString() })
  const start = (beijing, runs = []) => whyNoNightly({ now: at(beijing), runs }) === null
  assert.equal(start('18:00'), false, '北京 18 点起不来')
  for (const quiet of ['02:59', '07:00', '12:00', '23:30']) assert.equal(start(quiet), false, quiet)
  assert.equal(start('04:00'), true)
  assert.equal(start('04:00', [run('04:00')]), false, '起过了，再喂一次不重起')
  assert.equal(start('06:59', [run('03:00')]), false)
  assert.equal(start('04:00', [run('03:10', 'Nightly Walkthroughs · manual')]), true, '手动点名的不算')
  assert.equal(whyNoNightly({ now: Date.parse('2026-12-28T04:00:00+08:00'), runs: [run('04:00')] }), null, '昨晚那次不算今晚')
})
