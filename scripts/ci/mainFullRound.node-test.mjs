import assert from 'node:assert/strict'
import test from 'node:test'
import { whyNotNow } from './mainFullRound.mjs'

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
