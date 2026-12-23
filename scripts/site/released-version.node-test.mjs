import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { loadReleaseEntries, readCommittedReleaseDates } from '../marketing/changelog-page.mjs'
import { shouldRunSiteDeployRebuild } from '../validation-policy.mjs'
import { buildCloudflareBuildEnv, evaluateShallowMarketingStatus } from './check-shallow-site-build.mjs'
import { refreshSiteReleases } from './refresh-releases.mjs'
import { isReleasedForSite, latestStableVersion, readCommittedReleasedVersion } from './released-version.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

test('版本没到的技能不导出', () => {
  assert.equal(isReleasedForSite('0.24.0', '0.23.1'), false)
})

test('版本到了（含超过）就导出', () => {
  assert.equal(isReleasedForSite('0.24.0', '0.24.0'), true)
  assert.equal(isReleasedForSite('0.24.0', '0.25.2'), true)
  assert.equal(isReleasedForSite('0.9.0', '0.23.1'), true)
})

test('没声明的技能照旧展示，哪怕拿不到已发布版本', () => {
  assert.equal(isReleasedForSite(undefined, '0.23.1'), true)
  assert.equal(isReleasedForSite(undefined, null), true)
})

test('拿不到已发布版本时，声明了版本的技能不展示', () => {
  assert.equal(isReleasedForSite('0.24.0', null), false)
})

test('最新已发布版本按数值比较并忽略预发布标签', () => {
  assert.equal(latestStableVersion(['v0.9.6', 'v0.23.1', 'v0.23.0', 'v0.24.0-rc.1', 'junk']), '0.23.1')
  assert.equal(latestStableVersion([]), null)
})

test('构建路径只读已提交数据，不调 git 标签、不读 NOMI_SITE_RELEASED_VERSION，缺文件或坏版本直接抛错', (t) => {
  for (const rel of [
    'scripts/site/released-version.mjs',
    'scripts/site/export-site-data.mts',
    'scripts/marketing/changelog-page.mjs',
    'scripts/build-marketing-docs.mjs',
    'scripts/build-marketing-site.mjs',
    'scripts/build-marketing-sitemap.mjs',
  ]) {
    const source = fs.readFileSync(path.join(root, rel), 'utf8')
    assert.doesNotMatch(source, /\bNOMI_SITE_RELEASED_VERSION\b/, `${rel} 不得在构建路径读 NOMI_SITE_RELEASED_VERSION`)
    assert.doesNotMatch(source, /['"]git['"]/, `${rel} 构建路径不得调用 git`)
    assert.doesNotMatch(source, /\breadGitTagDates\b|\bresolveReleasedVersion\b/, `${rel} 不得保留读 git 标签的函数调用`)
  }

  assert.equal(readCommittedReleasedVersion(path.join(root, 'marketing/data/site-data.json')), '0.25.0')
  const dates = readCommittedReleaseDates(path.join(root, 'marketing/data/release-dates.json'))
  assert.equal(dates.get('v0.25.0'), '2026-12-11')
  assert.ok(dates.size >= 69)
  const officialReleaseCount = fs.readdirSync(path.join(root, 'docs/release-notes'))
    .filter((name) => /^v\d+\.\d+\.\d+\.md$/.test(name)).length
  assert.ok(officialReleaseCount >= 37)
  const entries = loadReleaseEntries()
  assert.equal(entries.length, officialReleaseCount)
  assert.ok(entries.every((entry) => /^\d{4}-\d{2}-\d{2}$/.test(entry.date)), `${officialReleaseCount} 个正式版本的更新日志都必须从已提交数据或发版清单拿到日期`)

  const tmp = makeTempDir('released-version-read-')
  t.after(() => cleanupTestTemp(tmp))
  assert.throws(() => readCommittedReleasedVersion(path.join(tmp, 'missing.json')), /releasedVersion|ENOENT/)
  const badSiteData = path.join(tmp, 'bad-site-data.json')
  fs.writeFileSync(badSiteData, JSON.stringify({ schemaVersion: 1 }))
  assert.throws(() => readCommittedReleasedVersion(badSiteData), /releasedVersion/)
  assert.throws(() => readCommittedReleaseDates(path.join(tmp, 'missing-dates.json')), /release-dates|ENOENT/)
})

test('显式刷新步骤 refreshSiteReleases：无标签或 git 失败时报错退出，有标签时写出版本号与全部日期', (t) => {
  const tmp = makeTempDir('refresh-releases-')
  t.after(() => cleanupTestTemp(tmp))
  const siteDataFile = path.join(tmp, 'site-data.json')
  const releaseDatesFile = path.join(tmp, 'release-dates.json')
  fs.writeFileSync(siteDataFile, `${JSON.stringify({ schemaVersion: 1, releasedVersion: '0.23.0', models: [] }, null, 2)}\n`)

  assert.throws(
    () => refreshSiteReleases({ siteDataFile, releaseDatesFile, listTagLines: () => { throw new Error('no git') } }),
    /git|标签/,
  )
  assert.throws(
    () => refreshSiteReleases({ siteDataFile, releaseDatesFile, listTagLines: () => [] }),
    /标签/,
  )
  assert.throws(
    () => refreshSiteReleases({ siteDataFile, releaseDatesFile, listTagLines: () => ['v0.26.0-rc.1 2026-12-12'] }),
    /标签/,
  )
  assert.throws(
    () => refreshSiteReleases({ siteDataFile, releaseDatesFile, releasedVersion: 'invalid', listTagLines: () => ['v0.25.0 2026-12-11'] }),
    /版本号|releasedVersion/,
  )

  const refreshed = refreshSiteReleases({
    siteDataFile,
    releaseDatesFile,
    listTagLines: () => ['v0.23.1 2026-10-08', 'v0.25.0 2026-12-11', 'v0.24.0-rc.1 2026-10-20', 'v0.24.0 2026-10-29'],
  })
  assert.equal(refreshed.releasedVersion, '0.25.0')
  assert.deepEqual(JSON.parse(fs.readFileSync(siteDataFile, 'utf8')), {
    schemaVersion: 1,
    releasedVersion: '0.25.0',
    models: [],
  })
  assert.deepEqual(JSON.parse(fs.readFileSync(releaseDatesFile, 'utf8')), {
    schemaVersion: 1,
    dates: {
      'v0.25.0': '2026-12-11',
      'v0.24.0': '2026-10-29',
      'v0.23.1': '2026-10-08',
    },
  })

  const injected = refreshSiteReleases({
    siteDataFile,
    releaseDatesFile,
    releasedVersion: '0.24.0',
    listTagLines: () => ['v0.25.0 2026-12-11', 'v0.24.0 2026-10-29'],
  })
  assert.equal(injected.releasedVersion, '0.24.0')
  assert.equal(JSON.parse(fs.readFileSync(siteDataFile, 'utf8')).releasedVersion, '0.24.0')

  // 真实无标签 git 克隆里跑 CLI 必须非零退出并报缺标签
  const emptyRepo = path.join(tmp, 'no-tags-repo')
  fs.mkdirSync(path.join(emptyRepo, 'marketing/data'), { recursive: true })
  fs.writeFileSync(path.join(emptyRepo, 'marketing/data/site-data.json'), '{"schemaVersion":1,"releasedVersion":"0.25.0"}\n')
  execFileSync('git', ['init', '-q', emptyRepo])
  const cli = spawnSync(process.execPath, [path.join(root, 'scripts/site/refresh-releases.mjs')], {
    cwd: emptyRepo,
    env: { ...process.env, NOMI_SITE_RELEASED_VERSION: '' },
    encoding: 'utf8',
  })
  assert.notEqual(cli.status, 0)
  assert.match(`${cli.stdout}\n${cli.stderr}`, /正式版 git 标签|git fetch --tags/)
})

function exportedSkillNamesByParam(versions) {
  const script = `
    import { exportedSkillNames } from './scripts/site/export-site-data.mts';
    const versions = JSON.parse(process.argv[1]);
    const out = {};
    for (const v of versions) out[v] = await exportedSkillNames(v);
    console.log(JSON.stringify(out));
  `
  const out = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script, JSON.stringify(versions)], {
    cwd: root,
    encoding: 'utf8',
  })
  return JSON.parse(out.trim().split(/\r?\n/).at(-1))
}

test('导出脚本按函数参数注入版本：director-3dbox 0.23.1 不导出、0.24.0 导出；CLI 忽略环境变量覆盖只读已提交版本', () => {
  const byVersion = exportedSkillNamesByParam(['0.23.1', '0.24.0'])
  const before = byVersion['0.23.1']
  const after = byVersion['0.24.0']
  assert.equal(before.includes('director-3dbox'), false)
  assert.equal(after.includes('director-3dbox'), true)
  assert.deepEqual(after.filter((name) => name !== 'director-3dbox'), before)

  const cliOut = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/site/export-site-data.mts', '--names'], {
    cwd: root,
    env: { ...process.env, NOMI_SITE_RELEASED_VERSION: '0.23.1' },
    encoding: 'utf8',
  })
  const cliNames = JSON.parse(cliOut.trim().split(/\r?\n/).at(-1))
  assert.equal(cliNames.includes('director-3dbox'), true, '构建路径必须忽略 NOMI_SITE_RELEASED_VERSION，只认已提交 site-data.json')
})

test('模拟部署环境浅克隆判据与触发范围：仅放行 JSON 相等的 pagefind-entry.json，其余任何差异判红', () => {
  assert.deepEqual(evaluateShallowMarketingStatus({ statusLines: [] }), { ok: true, unexpected: [] })

  const beforeEntry = JSON.stringify({ version: '1.5.2', languages: { en: { hash: 'en_1', page_count: 6 }, 'zh-cn': { hash: 'zh_1', page_count: 6 } } })
  const reorderedEntry = JSON.stringify({ languages: { 'zh-cn': { page_count: 6, hash: 'zh_1' }, en: { page_count: 6, hash: 'en_1' } }, version: '1.5.2' })
  const driftedEntry = JSON.stringify({ version: '1.5.2', languages: { en: { hash: 'en_CHANGED', page_count: 6 }, 'zh-cn': { hash: 'zh_1', page_count: 6 } } })

  assert.deepEqual(
    evaluateShallowMarketingStatus({
      statusLines: [' M marketing/pagefind/pagefind-entry.json'],
      committedPagefindEntry: beforeEntry,
      currentPagefindEntry: reorderedEntry,
    }),
    { ok: true, unexpected: [] },
  )
  assert.equal(
    evaluateShallowMarketingStatus({
      statusLines: [' M marketing/pagefind/pagefind-entry.json'],
      committedPagefindEntry: beforeEntry,
      currentPagefindEntry: driftedEntry,
    }).ok,
    false,
  )
  const orphanFailure = evaluateShallowMarketingStatus({
    statusLines: [
      ' D marketing/skills/director-3dbox.html',
      ' M marketing/changelog.html',
      ' M marketing/pagefind/pagefind-entry.json',
    ],
    committedPagefindEntry: beforeEntry,
    currentPagefindEntry: reorderedEntry,
  })
  assert.equal(orphanFailure.ok, false)
  assert.deepEqual(orphanFailure.unexpected, [
    ' D marketing/skills/director-3dbox.html',
    ' M marketing/changelog.html',
  ])

  for (const hit of [
    'marketing/index.html',
    'marketing-docs/src/content/docs/docs/index.mdx',
    'scripts/site/export-site-data.mts',
    'scripts/marketing/changelog-page.mjs',
    'scripts/build-marketing-site.mjs',
    'skills/director-3dbox/SKILL.md',
    'docs/release-notes/v0.25.0.md',
    'electron/catalog/seedBuiltins.ts',
    '.github/workflows/site-data-sync.yml',
  ]) {
    assert.equal(shouldRunSiteDeployRebuild([hit]), true, `${hit} 必须触发浅克隆官网重建门岗`)
  }
  for (const miss of ['src/workbench/timeline/TimelinePanel.tsx', 'docs/lessons/foo.md', 'README.md']) {
    assert.equal(shouldRunSiteDeployRebuild([miss]), false, `${miss} 无关改动不该白跑官网重建`)
  }

  const syncWorkflow = fs.readFileSync(path.join(root, '.github/workflows/site-data-sync.yml'), 'utf8')
  const fetchIdx = syncWorkflow.indexOf('git fetch --tags')
  const refreshIdx = syncWorkflow.indexOf('pnpm run site:refresh-releases')
  const buildIdx = syncWorkflow.indexOf('pnpm run build:site')
  assert.ok(fetchIdx >= 0 && refreshIdx > fetchIdx && buildIdx > refreshIdx, 'site-data-sync 必须在拉取标签后先跑 site:refresh-releases 再跑 build:site')
})

test('模拟部署门岗的构建环境是显式白名单：不带 CI 变量，带 Cloudflare 默认变量，父进程的 ROOT_CAUSE_BASE_REF 传不进去', () => {
  const env = buildCloudflareBuildEnv({
    PATH: '/usr/bin',
    HOME: '/home/x',
    ROOT_CAUSE_BASE_REF: 'deadbeef',
    VOCAB_BASE_REF: 'abc',
    GITHUB_ACTIONS: 'true',
    GITHUB_EVENT_NAME: 'pull_request',
    NOMI_SITE_RELEASED_VERSION: '9.9.9',
  })
  assert.equal(env.ROOT_CAUSE_BASE_REF, undefined)
  assert.equal(env.VOCAB_BASE_REF, undefined)
  assert.equal(env.NOMI_SITE_RELEASED_VERSION, undefined)
  assert.deepEqual(Object.keys(env).filter((key) => key.startsWith('GITHUB_')), [])
  assert.equal(env.WORKERS_CI, '1')
  assert.equal(env.CI, 'true')
  assert.equal(env.PATH, '/usr/bin')
  assert.equal(env.NOMI_SITE_QR_STATE, 'committed') // 检查路径不读墙上时间
})
