import assert from 'node:assert/strict'
import test from 'node:test'
import { nodeTestSuite } from './run-node-test-suites.mjs'

test('每份 node 测试恰好跑一次：检查自己带着的归检查，其余全归整套，新加的不用登记', () => {
  const scripts = { 'check:a': 'node --test ./scripts/a.node-test.mjs scripts/a-*.node-test.mjs && node scripts/a.mjs', 'test:b': 'node --test tests/b.node-test.mjs' }
  const tracked = ['evals/t-text/tier2.node-test.mjs', 'scripts/a-more.node-test.mjs', 'scripts/a.node-test.mjs', 'scripts/check-site-links.node-test.mjs', 'scripts/new.node-test.mjs', 'tests/b.node-test.mjs']
  assert.deepEqual(nodeTestSuite(scripts, tracked), ['scripts/new.node-test.mjs', 'tests/b.node-test.mjs'])
})
