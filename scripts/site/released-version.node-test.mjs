import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { loadReleaseEntries, readCommittedReleaseDates } from '../marketing/changelog-page.mjs'
import { shouldRunSiteDeployRebuild } from '../validation-policy.mjs'
import { REBUILD_SCRIPTS, buildCloudflareBuildEnv, compareBuildSnapshots, evaluateShallowMarketingStatus, shouldVerifyRebuild, snapshotGeneratedMarketing } from './check-shallow-site-build.mjs'
import { refreshSiteReleases } from './refresh-releases.mjs'
import { isReleasedForSite, latestStableVersion, readSiteRelease } from './released-version.mjs'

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
    'scripts/marketing/content.mjs',
    'scripts/marketing/contentShared.mjs',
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

  const release = readSiteRelease(JSON.parse(fs.readFileSync(path.join(root, 'marketing/data/site-data.json'), 'utf8')))
  const dates = readCommittedReleaseDates(path.join(root, 'marketing/data/release-dates.json'))
  assert.ok(dates.has(`v${release.releasedVersion}`))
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
  assert.throws(() => readSiteRelease({}), /releasedVersion/)
  for (const releasedElectronVersion of [undefined, '^45.8.1', 'v45.8.1']) {
    assert.throws(() => readSiteRelease({ ...release, releasedElectronVersion }), /releasedElectronVersion/)
  }
  assert.throws(() => readCommittedReleaseDates(path.join(tmp, 'missing-dates.json')), /release-dates|ENOENT/)
})

test('下载页只随发版标签更新版本号、两种 Mac 安装包要求和首次打开步骤', (t) => {
  const cwd = makeTempDir('site-release-')
  t.after(() => cleanupTestTemp(cwd))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Site Test', '-c', 'user.email=site@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd })
  const manifest = (version, electron) => fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({
    type: 'module', version, devDependencies: { electron },
  }))
  const tag = (version, electron) => {
    manifest(version, electron)
    git('add', 'package.json')
    // Annotated tree tags supply a creation date and a frozen manifest without a branch or commits.
    git('tag', '-a', 'v' + version, '-m', version, git('write-tree').toString().trim())
  }
  git('init', '-q')
  git('config', 'tag.gpgSign', 'false')
  const dataFile = path.join(cwd, 'marketing/data/site-data.json')
  fs.mkdirSync(path.dirname(dataFile), { recursive: true })
  // The shared page template loads the calculator's vendor duration capabilities.
  const { models } = JSON.parse(fs.readFileSync(path.join(root, 'marketing/data/site-data.json'), 'utf8'))
  fs.writeFileSync(dataFile, JSON.stringify({ schemaVersion: 1, models }))
  // 独立工作目录 + 新进程，真实读取各自的 package.json、标签和已提交数据，避免模块缓存掩盖主干变更。
  for (const file of ['marketing/content/prices', 'scripts/marketing', 'scripts/check-site-live-demos.mjs', 'scripts/site/released-version.mjs', 'src/i18n/locales/agentPanelV4.ts', 'electron/catalog/priceSnapshot.json']) {
    fs.cpSync(path.join(root, file), path.join(cwd, file), { recursive: true })
  }
  const render = () => execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { shared } from './scripts/marketing/content.mjs'
    import { renderQuickstart } from './scripts/marketing/template.mjs'
    for (const locale of ['zh-CN', 'en', 'ja']) console.log(renderQuickstart(locale, shared))
  `], { cwd, encoding: 'utf8' })

  tag('0.25.1', '43.4.1')
  git('tag', '-a', 'v0.26.0-rc.1', '-m', 'rc', 'v0.25.1^{}')
  refreshSiteReleases({ cwd })
  const first = render()
  assert.equal(first.match(/"softwareVersion":"0\.25\.1"/g)?.length, 3)
  assert.equal(first.match(/macOS 12\+/g)?.length, 12) // 中英 ×（快速上手、弹窗、无 JS）× 两种芯片
  assert.equal(first.match(/macOS 12以降/g)?.length, 6)
  assert.match(first, /macOS 12では「システム環境設定」→「セキュリティとプライバシー」→「一般」/)
  assert.match(first, /macOS 12 在“系统偏好设置” → “安全性与隐私” → “通用”里/)
  assert.match(first, /on macOS 12: System Preferences → Security &amp; Privacy → General/)
  manifest('0.25.1', '45.8.1')
  assert.ok(render() === first, '只升级主干 Electron 时，生成页面必须逐字不变')
  refreshSiteReleases({ cwd })
  assert.ok(render() === first, '刷新时必须读已发标签里的 Electron')

  tag('0.26.0', '45.8.1')
  manifest('0.27.0', '43.4.1')
  refreshSiteReleases({ cwd })
  const second = render()
  assert.equal(second.match(/"softwareVersion":"0\.26\.0"/g)?.length, 3)
  assert.equal(second.match(/macOS 13\+/g)?.length, 12)
  assert.equal(second.match(/macOS 13以降/g)?.length, 6)
  assert.ok(!second.includes('システム環境設定') && second.includes('このまま開く'))
  assert.ok(!second.includes('macOS 12') && !second.includes('系统偏好设置') && !second.includes('System Preferences'))
  assert.ok(second.includes('仍要打开') && second.includes('Open Anyway'))
  const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'))
  assert.deepEqual(data, { schemaVersion: 1, releasedVersion: '0.26.0', releasedElectronVersion: '45.8.1', models })
  const dates = readCommittedReleaseDates(path.join(cwd, 'marketing/data/release-dates.json'))
  assert.deepEqual([...dates.keys()], ['v0.26.0', 'v0.25.1'])

  refreshSiteReleases({ cwd, releasedVersion: '0.25.1' })
  assert.ok(render() === first, '显式选择旧版也要读取同一个标签的 Electron')
  assert.throws(() => refreshSiteReleases({ cwd, releasedVersion: 'invalid' }), /releasedVersion/)
  assert.throws(() => refreshSiteReleases({ cwd, releasedVersion: '0.99.0' }), /v0.99.0/)
  git('tag', '-a', 'v0.26.1', '-m', 'mismatch', 'v0.26.0^{}')
  assert.throws(() => refreshSiteReleases({ cwd }), /版本/)
  tag('0.27.0', undefined)
  assert.throws(() => refreshSiteReleases({ cwd }), /Electron/)
  assert.ok(render() === first, '坏标签不得覆盖原数据')
})

test('显式刷新步骤在没有正式版标签或 git 失败时退出', (t) => {
  const tmp = makeTempDir('refresh-releases-')
  t.after(() => cleanupTestTemp(tmp))
  assert.throws(() => refreshSiteReleases({ cwd: path.join(tmp, 'missing') }), /git|标签/)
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

test('浅克隆部署不能放过已跟踪的 Pagefind 修改，触发范围保持不变', () => {
  assert.deepEqual(evaluateShallowMarketingStatus({ statusLines: [] }), { ok: true, unexpected: [] })
  const statusLines = [
    ' D marketing/skills/director-3dbox.html',
    ' M marketing/changelog.html',
    ' M marketing/pagefind/pagefind-entry.json',
  ]
  assert.deepEqual(evaluateShallowMarketingStatus({ statusLines }), { ok: false, unexpected: statusLines })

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

test('本地不复建，只有 CI 和显式发布检查才复建', () => {
  assert.equal(shouldVerifyRebuild({}, []), false)
  assert.equal(shouldVerifyRebuild({ GITHUB_ACTIONS: 'false' }, ['--if-needed']), false)
  assert.equal(shouldVerifyRebuild({ GITHUB_ACTIONS: 'true' }, ['--if-needed']), true)
  assert.equal(shouldVerifyRebuild({ WORKERS_CI: '1' }, []), true)
  assert.equal(shouldVerifyRebuild({}, ['--verify-rebuild']), true)
})

test('Wrangler 上传前检查这次的成品，开发和生成类型无需先建站', async (t) => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'wrangler.json'), 'utf8'))
  const command = config.build?.command?.split(' ')
  assert.deepEqual(command, ['node', 'scripts/site/check-shallow-site-build.mjs', '--wrangler'])
  const cwd = makeTempDir('site-deploy-')
  t.after(() => cleanupTestTemp(cwd))
  const run = (action, env = {}) => spawnSync(process.execPath, [path.join(root, command[1]), command[2]], {
    cwd, encoding: 'utf8', env: { ...process.env, WRANGLER_COMMAND: action, ...env },
  })
  // 干净检出的 marketing/ 里已有静态输入，不能只检查目录存在。
  const site = path.join(cwd, config.assets.directory)
  fs.mkdirSync(site)
  fs.writeFileSync(path.join(site, 'paused-features.json'), '{}')
  for (const action of ['dev', 'types']) assert.equal(run(action).status, 0)
  for (const action of ['deploy', 'versions upload', '']) {
    const result = run(action)
    assert.equal(result.status, 1, action)
    assert.match(result.stderr, /marketing\/index\.html/)
  }
  const { REQUIRED_BUILT_FILES } = await import('./check-shallow-site-build.mjs')
  for (const rel of REQUIRED_BUILT_FILES) {
    const target = path.join(cwd, rel)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, 'built')
  }
  assert.equal(run('deploy').status, 0)
  // 成品齐全也不行：Cloudflare 自动构建（WORKERS_CI=1）不许往下走，合进主线不会换掉线上官网。
  for (const action of ['deploy', 'versions upload', '']) {
    const cloud = run(action, { WORKERS_CI: '1' })
    assert.equal(cloud.status, 1, action)
    assert.match(cloud.stderr, /官网只从 pnpm run site:go 上线，云端自动构建不发布/)
  }
  fs.truncateSync(path.join(site, 'sitemap.xml'), 0)
  const homepage = path.join(site, 'en/index.html')
  fs.unlinkSync(homepage)
  fs.mkdirSync(homepage)
  const partial = run('deploy')
  assert.equal(partial.status, 1)
  assert.match(partial.stderr, /marketing\/en\/index\.html/)
  assert.match(partial.stderr, /marketing\/sitemap\.xml/)
})

test('发布模拟保留页面逐份校验，教程、页面和站点地图各执行两遍', () => {
  const build = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts['build:site']
  const steps = build.split('&&').map((step) => step.trim().replace(/^node\s+/, ''))
  const renders = [...steps, ...REBUILD_SCRIPTS].filter((step) => step.startsWith('scripts/build-marketing-'))
  assert.deepEqual(renders.filter((step) => step.startsWith('scripts/build-marketing-site.mjs')), [
    'scripts/build-marketing-site.mjs',
    'scripts/build-marketing-site.mjs --check',
  ])
  for (const script of ['scripts/build-marketing-docs.mjs', 'scripts/build-marketing-sitemap.mjs']) {
    assert.equal(renders.filter((step) => step === script).length, 2, script)
  }
})

test('教程构建快照识别脚本或样式丢失、索引及二进制逐字节漂移', () => {
  const repo = makeTempDir('docs-bundle-')
  try {
    const put = (file, content) => {
      const target = path.join(repo, 'marketing', file)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, content)
    }
    put('_astro/Search.a.js', 'import("./ui-core.a.js")')
    put('_astro/ui-core.a.js', 'export default 1')
    put('_astro/common.a.css', 'body{}')
    put('pagefind/wasm.unknown.pagefind', Buffer.from([0x80]))
    put('pagefind/index/zh-cn_a.pf_index', Buffer.from([0xfe]))
    put('pagefind/fragment/en_b.pf_fragment', 'first')
    const first = snapshotGeneratedMarketing(repo)
    fs.unlinkSync(path.join(repo, 'marketing/_astro/ui-core.a.js'))
    put('_astro/common.a.css', 'body{color:red}')
    put('pagefind/wasm.unknown.pagefind', Buffer.from([0x81]))
    put('pagefind/index/zh-cn_a.pf_index', Buffer.from([0xff]))
    put('pagefind/fragment/en_b.pf_fragment', 'second')
    const { diffs } = compareBuildSnapshots(first, snapshotGeneratedMarketing(repo))
    assert.deepEqual(diffs.map((diff) => diff.split(' ')[1]), [
      'marketing/_astro/common.a.css',
      'marketing/_astro/ui-core.a.js',
      'marketing/pagefind/fragment/en_b.pf_fragment',
      'marketing/pagefind/index/zh-cn_a.pf_index',
      'marketing/pagefind/wasm.unknown.pagefind',
    ])
  } finally {
    cleanupTestTemp(repo)
  }
})

test('浅克隆两次构建快照比对：逐字相同与 JSON 等价放行，内容漂移或漏文件判红', () => {
  const snapA = new Map([
    ['marketing/index.html', { kind: 'sha256', digest: 'aaa' }],
    ['marketing/sitemap.xml', { kind: 'sha256', digest: 'bbb' }],
    ['marketing/pagefind/pagefind-entry.json', { kind: 'json', raw: '{"a":1,"b":2}' }],
  ])
  const snapB = new Map([
    ['marketing/index.html', { kind: 'sha256', digest: 'aaa' }],
    ['marketing/sitemap.xml', { kind: 'sha256', digest: 'bbb' }],
    ['marketing/pagefind/pagefind-entry.json', { kind: 'json', raw: '{"b":2,"a":1}' }],
  ])
  assert.deepEqual(compareBuildSnapshots(snapA, snapB), { ok: true, diffs: [] })

  const drifted = new Map(snapA)
  drifted.set('marketing/sitemap.xml', { kind: 'sha256', digest: 'CHANGED' })
  assert.equal(compareBuildSnapshots(snapA, drifted).ok, false)
  assert.match(compareBuildSnapshots(snapA, drifted).diffs[0], /sitemap\.xml/)

  const missing = new Map(snapA)
  missing.delete('marketing/index.html')
  assert.equal(compareBuildSnapshots(snapA, missing).ok, false)
})
