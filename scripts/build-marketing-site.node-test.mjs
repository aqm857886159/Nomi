import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { resolvePublishedBaseRef, validateRetiredPageRedirects } from './build-marketing-site.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scriptPath = path.join(repoRoot, 'scripts', 'build-marketing-site.mjs')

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

test('resolvePublishedBaseRef: 只认 ROOT_CAUSE_BASE_REF 单一真源，未给或全零返回 null，坏提交直接报错', () => {
  assert.equal(typeof resolvePublishedBaseRef, 'function')
  const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()

  assert.equal(
    resolvePublishedBaseRef(repoRoot, {
      CONCEPT_OWNERS_BASE_REF: headSha,
      NOMI_CHANGED_BASE: headSha,
    }),
    null,
  )
  assert.equal(
    resolvePublishedBaseRef(repoRoot, {
      ROOT_CAUSE_BASE_REF: '0000000000000000000000000000000000000000',
      CONCEPT_OWNERS_BASE_REF: headSha,
    }),
    null,
  )
  assert.equal(
    resolvePublishedBaseRef(repoRoot, {
      ROOT_CAUSE_BASE_REF: 'HEAD',
    }),
    headSha,
  )
  assert.throws(
    () => resolvePublishedBaseRef(repoRoot, { ROOT_CAUSE_BASE_REF: 'deadbeef' }),
    /ROOT_CAUSE_BASE_REF is unavailable: deadbeef/,
  )

  const cliBadRef = spawnSync(process.execPath, [scriptPath, '--check'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, ROOT_CAUSE_BASE_REF: 'deadbeef' },
  })
  assert.notEqual(cliBadRef.status, 0)
  assert.match(cliBadRef.stderr, /ROOT_CAUSE_BASE_REF is unavailable: deadbeef/)
})
