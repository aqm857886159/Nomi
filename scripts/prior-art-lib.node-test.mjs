import assert from 'node:assert/strict'
import test from 'node:test'
import { referencedPlans } from './prior-art-lib.mjs'

test('正文里的方案路径去重保序', () => {
  const refs = referencedPlans('a docs/plan/b.md, docs/plan/a.md 再提一次 docs/plan/b.md')
  assert.deepEqual(refs, ['docs/plan/b.md', 'docs/plan/a.md'])
})
