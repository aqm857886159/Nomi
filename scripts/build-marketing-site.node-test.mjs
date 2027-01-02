import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { validateRetiredPageRedirects, withSlashTwins } from './build-marketing-site.mjs'

test('每条搬家规则带斜杠和不带斜杠都走得通，重跑不翻倍', () => {
  const once = withSlashTwins('# 说明\n/docs/guides  /docs  301\n')
  assert.equal(once, '# 说明\n/docs/guides  /docs  301\n/docs/guides/  /docs  301\n')
  assert.equal(withSlashTwins(once), once)
  assert.equal(withSlashTwins(once.replace('/docs/guides  /docs ', '/docs/guides  /faq ')), once.replaceAll('/docs  301', '/faq  301'))
  const committed = fs.readFileSync(new URL('../marketing/_redirects', import.meta.url), 'utf8')
  assert.equal(committed, withSlashTwins(committed))
})

test('validateRetiredPageRedirects: 已上线页被删且没配 301 → 报错', () => {
  const problems = validateRetiredPageRedirects({
    expectedOutputs: new Set(['marketing/index.html', 'marketing/prompts/composition.html']),
    publishedRoutes: ['/', '/skills/curated-cross-view'],
    redirectsText: '',
  })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /^\/skills\/curated-cross-view: .*301/)
})

test('validateRetiredPageRedirects: 301 目标页不存在 → 报错', () => {
  const problems = validateRetiredPageRedirects({
    expectedOutputs: new Set(['marketing/index.html']),
    publishedRoutes: ['/', '/skills/curated-cross-view'],
    redirectsText: '/skills/curated-cross-view /prompts/missing-target 301\n',
  })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /^\/skills\/curated-cross-view -> \/prompts\/missing-target: 301 目标页在本次构建产物中不存在$/)
})

test('validateRetiredPageRedirects: 已下线页配齐 301 且目标页存在 → 通过', () => {
  const problems = validateRetiredPageRedirects({
    expectedOutputs: new Set([
      'marketing/index.html',
      'marketing/en/index.html',
      'marketing/prompts/composition.html',
      'marketing/en/prompts/composition.html',
    ]),
    publishedRoutes: [
      '/',
      '/en/',
      '/skills/curated-cross-view',
      '/en/skills/curated-cross-view',
    ],
    redirectsText: [
      '/skills/curated-cross-view /prompts/composition 301',
      '/en/skills/curated-cross-view /en/prompts/composition 301',
    ].join('\n'),
  })
  assert.deepEqual(problems, [])
})

test('validateRetiredPageRedirects: 搬去 R2 的片子只认登记过的，没登记的照旧报错', () => {
  const problems = validateRetiredPageRedirects({
    expectedOutputs: new Set(),
    publishedRoutes: [],
    redirectsText: '/old.mp4 /clips/nomi-promo-zh.mp4 301\n/gone.mp4 /clips/never-registered.mp4 301\n',
  })
  assert.deepEqual(problems, ['/gone.mp4 -> /clips/never-registered.mp4: 301 目标页在本次构建产物中不存在'])
})
