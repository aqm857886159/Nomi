import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { makeTempDir } from './_test-temp.mjs'
import {
  PENDING_LABEL,
  TAGGED_LABEL,
  extractVersionFromManifestContent,
  extractVersionFromTitle,
  syncTaggedReleasePullRequests,
} from './ci/releasePleaseSyncLabels.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readText = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8')
const readJson = (rel) => JSON.parse(readText(rel))

const FULL_SHA_RE = /^googleapis\/release-please-action@[0-9a-f]{40}$/
// 与 googleapis/release-please src/updaters/changelog.ts 的 DEFAULT_VERSION_HEADER_REGEX 保持一致。
const RP_CHANGELOG_HEADER_RE = /\n###? v?[0-9[]/s

test('release-please workflow pins action by 40-char SHA, uses built-in GITHUB_TOKEN, and never creates tags or releases', () => {
  const raw = readText('.github/workflows/release-please.yml')
  const workflow = load(raw)
  assert.deepEqual(workflow.on, {
    schedule: [{ cron: '37 0 * * *' }],
    workflow_dispatch: {},
  })
  assert.deepEqual(workflow.concurrency, { group: 'release-please', 'cancel-in-progress': false })
  // 最小写权限：只推发布 PR 分支与同步标签；不给 actions / packages / deployments / id-token。
  assert.deepEqual(workflow.permissions, {
    contents: 'write',
    issues: 'write',
    'pull-requests': 'write',
  })
  assert.doesNotMatch(raw, /secrets\.(?!GITHUB_TOKEN\b)/, '禁止引入新的 PAT 或自定义密钥')

  const job = workflow.jobs['release-pr']
  assert.ok(job, 'release-pr job must exist')
  assert.equal(job.if, "github.ref == 'refs/heads/main'")
  assert.equal(job['runs-on'], 'ubuntu-24.04')
  assert.ok(Number.isFinite(job['timeout-minutes']) && job['timeout-minutes'] > 0)

  const syncIndex = job.steps.findIndex((step) => step.run === 'node scripts/ci/releasePleaseSyncLabels.mjs')
  const rpIndex = job.steps.findIndex((step) => typeof step.uses === 'string' && step.uses.startsWith('googleapis/release-please-action@'))
  assert.ok(syncIndex >= 0, 'label sync step must run before release-please')
  assert.ok(rpIndex > syncIndex, 'release-please must run after label sync')

  const rpStep = job.steps[rpIndex]
  assert.match(rpStep.uses, FULL_SHA_RE, 'release-please-action must be pinned to a full 40-char commit SHA')
  assert.equal(rpStep.with.token, '${{ secrets.GITHUB_TOKEN }}')
  assert.equal(rpStep.with['skip-github-release'], true, 'release-please must never create tags or GitHub Releases')
  assert.equal(rpStep.with['config-file'], 'release-please-config.json')
  assert.equal(rpStep.with['manifest-file'], '.release-please-manifest.json')

  // 确认该 40 位 SHA 同步登记在 supply-chain-pins.json，升级时受门岗监督。
  const sha = rpStep.uses.split('@')[1]
  const pins = readJson('docs/engineering/supply-chain-pins.json').pins
  const entry = pins.find((pin) => pin.sourceFile === '.github/workflows/release-please.yml')
  assert.ok(entry, 'release-please-action pin must be registered in docs/engineering/supply-chain-pins.json')
  assert.equal(entry.pinnedVersion, sha)
})

test('desktop-release.yml retains exclusive tag and GitHub Release ownership with unchanged permissions', () => {
  const desktopRelease = load(readText('.github/workflows/desktop-release.yml'))
  assert.deepEqual(desktopRelease.permissions, { actions: 'read', contents: 'write' })
  assert.equal(desktopRelease.jobs.promote.environment, 'production-release')
})

test('release-please config and manifest match package.json and enforce PR-only draft mode', () => {
  const config = readJson('release-please-config.json')
  const manifest = readJson('.release-please-manifest.json')
  const pkg = readJson('package.json')

  assert.equal(config['release-type'], 'node')
  assert.equal(config['skip-github-release'], true)
  assert.equal(config['draft-pull-request'], true)
  assert.equal(config['bump-minor-pre-major'], true)
  assert.equal(config['bump-patch-for-minor-pre-major'], false)
  assert.equal(config['include-v-in-tag'], true)
  assert.equal(config['include-component-in-tag'], false)
  assert.equal(config['changelog-path'], 'CHANGELOG.md')
  assert.equal(config['ignore-pull-request-overrides'], true)
  assert.ok(config['commit-search-depth'] >= 5000, 'must exceed Nomi multi-PR batch depth between releases')

  assert.equal(config.packages?.['.']?.['release-type'], 'node')
  assert.equal(config.packages?.['.']?.['skip-github-release'], true)
  assert.equal(config.packages?.['.']?.['changelog-path'], 'CHANGELOG.md')
  assert.equal(config.packages?.['.']?.['package-name'], pkg.name)
  assert.equal(manifest['.'], pkg.version, '.release-please-manifest.json must match current package.json version')
})

test('Quality Gate and PR Body both listen to ready_for_review and reopened so GITHUB_TOKEN draft PRs need zero new secrets', () => {
  const qualityGate = load(readText('.github/workflows/quality-gate.yml'))
  const prBody = load(readText('.github/workflows/pr-body.yml'))
  for (const [name, workflow] of [['quality-gate.yml', qualityGate], ['pr-body.yml', prBody]]) {
    const types = workflow.on?.pull_request?.types ?? []
    for (const required of ['ready_for_review', 'reopened', 'synchronize']) {
      assert.ok(types.includes(required), `${name} must listen to pull_request.${required}`)
    }
  }
})

test('dry-run simulation: CHANGELOG.md header regex and package.json/manifest version bump work cleanly without clobbering existing history', (t) => {
  const root = makeTempDir('nomi-release-please-dry-run-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const originalPkg = readText('package.json')
  const originalManifest = JSON.parse(readText('.release-please-manifest.json'))
  const originalChangelog = readText('CHANGELOG.md')

  // 1) CHANGELOG.md 必须能被 release-please 的 DEFAULT_VERSION_HEADER_REGEX 匹配到第一个正式版标题（跳过 # 更新日志 与 ## 未发布）。
  const insertAt = originalChangelog.search(RP_CHANGELOG_HEADER_RE)
  assert.ok(insertAt > 0, 'CHANGELOG.md must contain a version heading matching release-please')
  const currentVersion = originalManifest['.']
  assert.equal(originalChangelog.slice(insertAt).match(/^\n## v(\d+\.\d+\.\d+)\b/)?.[1], currentVersion)

  // 仅演练插入一条紧邻当前版本的测试记录，实际发版号仍由 release-please 决定。
  const [major, minor, patch] = currentVersion.split('.').map(Number)
  const nextVersion = `${major}.${minor}.${patch + 1}`
  assert.notEqual(currentVersion, nextVersion)
  const entry = `## [${nextVersion}](https://github.com/aqm857886159/Nomi/compare/v${currentVersion}...v${nextVersion}) (2026-12-27)\n\n\n### Features\n\n* **canvas:** sample feature ([abcdef0](https://github.com/aqm857886159/Nomi/commit/abcdef0))\n`
  const updatedChangelog = `${originalChangelog.slice(0, insertAt)}\n${entry}\n${originalChangelog.slice(insertAt)}`
  const updatedPkg = originalPkg.replace(/"version": "[^"]+"/, `"version": "${nextVersion}"`)
  const updatedManifest = `${JSON.stringify({ '.': nextVersion }, null, 2)}\n`

  fs.writeFileSync(path.join(root, 'package.json'), updatedPkg)
  fs.writeFileSync(path.join(root, '.release-please-manifest.json'), updatedManifest)
  fs.writeFileSync(path.join(root, 'CHANGELOG.md'), updatedChangelog)

  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, nextVersion)
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.release-please-manifest.json'), 'utf8'))['.'], nextVersion)
  const writtenLog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')
  assert.ok(writtenLog.startsWith('# 更新日志\n'), 'preserves Chinese changelog header')
  assert.ok(writtenLog.includes('## 未发布'), 'preserves unreleased section')
  assert.ok(writtenLog.startsWith(`\n## [${nextVersion}](`, insertAt))
  assert.ok(writtenLog.indexOf('## v0.25.1') > insertAt, 'retains the historical v0.25.1 entry')
  assert.equal(writtenLog.replace(`\n${entry}\n`, ''), originalChangelog, 'only the new entry may change')
})

test('release-process docs remove the old manual package.json version-bump step', () => {
  const processDoc = readText('docs/release-process.md')
  assert.doesNotMatch(processDoc, /把\s*`package\.json`\s*版本改为/, 'old manual version-bump step must be deleted')
  assert.match(processDoc, /release-please--branches--main/)
  assert.match(processDoc, /gh workflow run release-please\.yml --ref main/)
  assert.match(processDoc, /gh pr ready/)
})

test('releasePleaseSyncLabels transitions only merged release PRs whose tag already exists on GitHub', () => {
  const manifest0252 = Buffer.from(JSON.stringify({ '.': '0.25.2' })).toString('base64')
  const manifest0260 = Buffer.from(JSON.stringify({ '.': '0.26.0' })).toString('base64')
  const writes = []
  const notFound = () => Object.assign(new Error('HTTP 404: Not Found'), { stderr: 'gh: Not Found (HTTP 404)' })

  const ghRead = (route) => {
    if (route.startsWith('repos/o/r/issues?state=closed')) {
      return [
        { number: 101, pull_request: {} }, // merged + tagged -> transition
        { number: 102, pull_request: {} }, // merged + untagged -> keep pending
        { number: 103, pull_request: {} }, // closed without merge -> ignore
        { number: 104 },                   // plain issue -> ignore
      ]
    }
    if (route === 'repos/o/r/pulls/101') return { number: 101, merged: true, base: { ref: 'main' }, merge_commit_sha: 'aaa', title: 'chore(release): bump version to 0.25.2' }
    if (route === 'repos/o/r/pulls/102') return { number: 102, merged: true, base: { ref: 'main' }, merge_commit_sha: 'bbb', title: 'chore(release): bump version to 0.26.0' }
    if (route === 'repos/o/r/pulls/103') return { number: 103, merged: false, base: { ref: 'main' }, merge_commit_sha: null, title: 'chore(release): bump version to 0.25.9' }
    if (route === 'repos/o/r/contents/.release-please-manifest.json?ref=aaa') return { content: manifest0252 }
    if (route === 'repos/o/r/contents/.release-please-manifest.json?ref=bbb') return { content: manifest0260 }
    if (route === 'repos/o/r/git/ref/tags/v0.25.2') return { ref: 'refs/tags/v0.25.2' }
    if (route === 'repos/o/r/git/ref/tags/v0.26.0') throw notFound()
    throw new Error(`unexpected route: ${route}`)
  }

  const result = syncTaggedReleasePullRequests({
    repo: 'o/r',
    ghRead,
    ghWrite: (route, method, body) => writes.push({ route, method, body }),
    log: () => {},
  })

  assert.deepEqual(result.transitioned, [{ number: 101, version: '0.25.2', tag: 'v0.25.2' }])
  assert.deepEqual(result.waiting, [{ number: 102, version: '0.26.0', tag: 'v0.26.0', reason: 'awaiting-desktop-release-tag' }])
  assert.deepEqual(writes, [
    { route: `repos/o/r/issues/101/labels/${encodeURIComponent(PENDING_LABEL)}`, method: 'DELETE', body: undefined },
    { route: 'repos/o/r/issues/101/labels', method: 'POST', body: { labels: [TAGGED_LABEL] } },
  ])

  assert.equal(extractVersionFromManifestContent(manifest0252), '0.25.2')
  assert.equal(extractVersionFromManifestContent(Buffer.from('not-json').toString('base64')), null)
  assert.equal(extractVersionFromTitle('chore(release): bump version to 0.26.0'), '0.26.0')
  assert.equal(extractVersionFromTitle('chore: no version here'), null)
})
