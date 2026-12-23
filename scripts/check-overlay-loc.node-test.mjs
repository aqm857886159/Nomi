import assert from 'node:assert/strict'
import test from 'node:test'
import { countLines, overlayLocErrors } from './check-overlay-loc.mjs'

const file = 'src/design/overlay.ts'
const lines = n => ({ [file]: n })
const check = overrides => overlayLocErrors({
  previous: lines(10), baseline: lines(10), baseLines: lines(10), currentLines: lines(10),
  ...overrides,
})

test('counts physical lines, including blank lines and an unterminated final line', () => {
  assert.equal(countLines(''), 0)
  assert.equal(countLines('a\r\n\r\nb\r\n'), 3)
  assert.equal(countLines('a\n\nb'), 3)
})

test('accepts unchanged and reduced files, including first adoption', () => {
  assert.deepEqual(check(), [])
  assert.deepEqual(check({ baseline: lines(8), currentLines: lines(8) }), [])
  assert.deepEqual(check({ previous: {}, baseline: lines(8), currentLines: lines(8) }), [])
})

test('rejects growth beyond the current limit or a prior unrecorded reduction', () => {
  assert.match(check({ baseline: lines(9) })[0], /10 LOC exceeds 9/)
  assert.match(check({ baseLines: lines(8) })[0], /10 LOC exceeds 8/)
})

test('rejects raising a baseline even if the source shrinks', () => {
  assert.match(check({ baseline: lines(11), currentLines: lines(9) })[0], /上调/)
  assert.match(check({ previous: {}, baseline: lines(11) })[0], /merge-base/)
})

test('a file and its limit can only be retired together', () => {
  assert.match(check({ baseline: {} })[0], /cannot drop/)
  assert.match(check({ currentLines: {} })[0], /obsolete/)
  assert.deepEqual(check({ baseline: {}, currentLines: {} }), [])
})

test('a nonnumeric limit cannot disable a file check', () => {
  assert.match(check({ baseline: lines('unlimited') })[0], /invalid/)
})
