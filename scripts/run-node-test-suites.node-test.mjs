import assert from 'node:assert/strict'
import test from 'node:test'
import { SITE_STEPS } from './check-site.mjs'
import { nodeTestSuite } from './run-node-test-suites.mjs'

test('每份 node 测试恰好跑一次：检查自己带着的归检查，其余全归整套，新加的不用登记', () => {
  const scripts = { 'check:a': 'node --test ./scripts/a.node-test.mjs scripts/a-*.node-test.mjs && node scripts/a.mjs', 'test:b': 'node --test tests/b.node-test.mjs' }
  const tracked = ['evals/t-text/tier2.node-test.mjs', 'scripts/a-more.node-test.mjs', 'scripts/a.node-test.mjs', 'scripts/check-site-links.node-test.mjs', 'scripts/new.node-test.mjs', 'tests/b.node-test.mjs']
  assert.deepEqual(nodeTestSuite(scripts, tracked), ['scripts/new.node-test.mjs', 'tests/b.node-test.mjs'])
})

test('官网浏览器测试归 ci:site，免浏览器的官网测试仍归通用 Node 套件', () => {
  const browserTests = ['scripts/marketing/library/prompts-pages.node-test.mjs', 'scripts/site/click-site.node-test.mjs']
  const sourceTest = 'scripts/marketing/download-flow.node-test.mjs'

  assert.deepEqual(nodeTestSuite({}, [...browserTests, sourceTest]), [sourceTest])
  for (const file of browserTests) {
    const steps = SITE_STEPS.filter(({ args }) => args.includes('--test') && args.includes(`./${file}`))
    assert.equal(steps.length, 1, `${file} 应由 ci:site 实际执行一次`)
  }
})
