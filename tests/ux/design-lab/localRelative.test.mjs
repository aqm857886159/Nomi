import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { PNG } from 'pngjs'
import { utils } from 'playwright-core/lib/coreBundle'
import { makeTempDir } from '../../../scripts/_test-temp.mjs'
import { pairedPass, changedInputs, comparisonPlan, mergesBetween, cacheKey, localConfigSource, readRelativeReport, runLocalRelative, withBaselineSource } from './localRelative.mjs'
import { pairTolerance } from './pairTolerance.mjs'
import { preparedLab } from './pairedRuntime.mjs'
import { partitionTiles, tilesForPart } from './pairedSelection.mjs'
import { LAB_SCREEN_IDS, readLabStates } from './labStates.mjs'

const inputs = { runner: { platform: 'darwin', arch: 'arm64', osVersion: '26.5' }, host: 'developer', browser: 'Chromium 145', viewport: { width: 1440, height: 1000, deviceScaleFactor: 1 }, colorScheme: 'light', commit: 'abc' }
const spec = (id, errors = [], attachments = []) => ({ title: `状态 ${id} · 示例`, tests: [{ results: [{ status: errors.length ? 'failed' : 'passed', errors, attachments }] }] })
const report = (specs, errors = []) => ({ errors, suites: [{ title: 'file', suites: [{ title: 'design lab · settings', specs }] }] })

// 小仓库：真 git 工作树、真 Playwright、真 Chromium，只有页面是假的一格。
// Playwright 单独拷一份进去：和本测试进程用的不是同一份，正是「两边装的不一样」时的样子。
async function relativeRepo() {
  const root = fs.realpathSync(makeTempDir('nomi-relative-real-'))
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
    if (result.status !== 0) throw new Error(result.stderr)
    return result.stdout
  }
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text) }
  const testPackage = fs.realpathSync('node_modules/@playwright/test')
  const playwright = fs.realpathSync(path.join(testPackage, '../../playwright'))
  for (const [name, from] of [['@playwright/test', testPackage], ['playwright', playwright], ['playwright-core', fs.realpathSync(path.join(playwright, '../playwright-core'))]]) {
    fs.cpSync(from, path.join(root, 'node_modules', name), { recursive: true })
  }
  write('package.json', '{"private":true}')
  write('pnpm-lock.yaml', 'lock')
  write('page.html', '<body style="margin:0;background:rgb(0,128,0)">')
  write('serve.mjs', `import fs from 'node:fs'
import http from 'node:http'
http.createServer((_, reply) => reply.setHeader('content-type', 'text/html').end(fs.readFileSync(new URL('page.html', import.meta.url)))).listen(Number(process.argv[2]), '127.0.0.1')`)
  const free = net.createServer()
  const port = await new Promise((resolve) => free.listen(0, '127.0.0.1', () => resolve(free.address().port)))
  await new Promise((resolve) => free.close(resolve))
  const origin = `http://127.0.0.1:${port}`
  write('tests/ux/design-lab/playwright.config.mjs', `export default { testMatch: /visual\\.spec\\.mjs$/, workers: 1, updateSnapshots: 'none', use: { baseURL: '${origin}' }, webServer: { command: 'node serve.mjs ${port}', url: '${origin}' } }`)
  write('tests/ux/design-lab/labOwnershipSetup.mjs', 'export default () => {}')
  write('tests/ux/design-lab/labServer.mjs', "export const labOriginFor = () => 'http://127.0.0.1:5197'")
  write('tests/ux/design-lab/labStates.mjs', "export const LAB_SCREEN_IDS = ['demo']; export const readLabStates = () => [{ id: 'one' }]")
  write('tests/ux/design-lab/design-lab.visual.spec.mjs', `import { expect, test } from '@playwright/test'
import { LAB_SCREEN_IDS, readLabStates } from './labStates.mjs'
for (const screen of LAB_SCREEN_IDS.filter(id => !process.env.NOMI_DESIGN_LAB_SCREEN || id === process.env.NOMI_DESIGN_LAB_SCREEN)) {
  test.describe('design lab · ' + screen, () => {
    for (const { id } of readLabStates(screen)) test('状态 ' + id + ' · 示例', async ({ page }) => {
      await page.goto('/')
      await expect(page).toHaveScreenshot([screen, id + '.png'], { timeout: 1200 })
    })
  })
}`)
  git('init', '--quiet')
  git('add', 'package.json', 'pnpm-lock.yaml', 'page.html', 'serve.mjs', 'tests')
  git('-c', 'commit.gpgsign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'fixture')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  return { root, git, write, port }
}

describe('Linux paired', () => {
  it('builds both revisions with their exact lock even when neither matches the dispatcher', async () => {
    const dispatch = fs.realpathSync(makeTempDir('lab-build-lock-'))
    const buildRoot = path.join(dispatch, 'first')
    for (const [root, lock] of [[dispatch, 'dispatcher'], [buildRoot, 'historical']]) {
      fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true })
      fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), lock)
      fs.writeFileSync(path.join(root, 'node_modules/build-tool'), lock)
    }
    const lab = 'tests/ux/design-lab'
    fs.mkdirSync(path.join(dispatch, lab), { recursive: true })
    fs.writeFileSync(path.join(dispatch, lab, 'design-lab.visual.spec.mjs'), 'this dispatch')
    const git = (_, args) => {
      if (args[1] !== 'add') return
      fs.mkdirSync(path.join(args[3], lab), { recursive: true })
      fs.writeFileSync(path.join(args[3], 'pnpm-lock.yaml'), args[4])
    }
    const options = { repoRoot: dispatch, buildRoot, tempRoot: dispatch, git }
    const preparing = preparedLab(dispatch)
    for (const commit of ['historical', 'dispatcher']) {
      await withBaselineSource({ ...options, commit, preparing }, async source => {
        expect(fs.readFileSync(path.join(source, 'node_modules/build-tool'), 'utf8')).toBe(commit)
        expect(fs.readFileSync(path.join(source, lab, 'design-lab.visual.spec.mjs'), 'utf8')).toBe('this dispatch')
      })
    }
    const paired = { prepared: preparing }
    await expect(withBaselineSource({ ...options, commit: 'third', paired }, async () => {})).rejects.toThrow(/Unverified lab artifact/)
  })

  it('keeps real PNGs for changed, removed and new states with the baseline isolated; 有一格画不出来，别的格照样有图', async () => {
    const { root, git, write, port } = await relativeRepo()
    const visual = 'tests/ux/design-lab/design-lab.visual.spec.mjs'
    write(visual, fs.readFileSync(path.join(root, visual), 'utf8').replace("await page.goto('/')", `$&
      if (id === 'broken') await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 128, 0)', { timeout: 300 })`))
    const prepared = preparedLab(root)
    fs.symlinkSync(fs.realpathSync('node_modules/vite'), path.join(root, 'node_modules/vite'),
      process.platform === 'win32' ? 'junction' : 'dir')
    const home = vi.spyOn(os, 'homedir').mockReturnValue(root)
    const dir = 'tests/ux/design-lab/'
    const snapshot = (ids, color) => {
      write('page.html', '<body style="margin:0;background:' + color + '">')
      write(dir + 'labStates.mjs', "export const LAB_SCREEN_IDS = ['demo']; export const readLabStates = () => " + JSON.stringify(ids.map(id => ({ id }))))
      git('add', 'tests', 'page.html')
      git('-c', 'commit.gpgsign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', color)
      const sha = git('rev-parse', 'HEAD').trim()
      write('.tmp/design-lab-bundle/index.html', fs.readFileSync(path.join(root, 'page.html')))
      prepared.saveBundle(root, sha)
      return sha
    }
    try {
      const url = 'http://127.0.0.1:' + port
      const command = 'node build-must-not-run.mjs && npx vite preview --outDir .tmp/design-lab-bundle --host 127.0.0.1 --strictPort --port ' + port
      write(dir + 'playwright.config.mjs', 'export default ' + JSON.stringify({
        testMatch: '**/design-lab.visual.spec.mjs', use: { baseURL: url }, webServer: { command, url },
      }))
      const commit = snapshot(['one', 'old', 'broken'], 'green')
      const head = snapshot(['one', 'new', 'broken'], 'red')
      const paired = { commit, head, prepared, passes: 1, parts: 1, selected: new Set(['demo/broken', 'demo/old', 'demo/one', 'demo/new']), collect: true }
      const code = await runLocalRelative({ paired, repoRoot: root, resultsDir: path.join(root, 'results'),
        calibration: { viewport: { width: 200, height: 100, deviceScaleFactor: 1 }, colorScheme: 'light' } })
      const packet = path.join(root, 'outputs/design-lab/parts/1')
      const result = JSON.parse(fs.readFileSync(path.join(packet, 'relative.json'), 'utf8'))
      expect({ code, ...result }).toMatchObject({ code: 0, status: 'complete', verdict: 'mismatch', runs: [
        { compared: 1, changed: [{ name: 'demo/one' }], added: ['demo/new'], removed: ['demo/old'], failures: [{ name: 'demo/broken' }] },
      ] })
      expect(JSON.stringify(result)).not.toContain('actual.png')
      expect(Object.keys(result.durationMs).sort()).toEqual(['demo/broken', 'demo/new', 'demo/old', 'demo/one'])
      expect(Object.values(result.durationMs).every(ms => ms > 0)).toBe(true)
      const png = name => PNG.sync.read(fs.readFileSync(path.join(packet, 'demo', name + '.png')))
      for (const name of ['one-base', 'old-base', 'broken-base']) expect([...png(name).data.slice(0, 3)]).toEqual([0, 128, 0])
      for (const name of ['one-head', 'new-head']) expect([...png(name).data.slice(0, 3)]).toEqual([255, 0, 0])
      expect(png('one-diff').width).toBe(200)
      expect(fs.existsSync(path.join(packet, 'demo/broken-head.png'))).toBe(false)
      expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1)
    } finally { home.mockRestore() }
  }, 120_000)
  it('uses the installed Playwright comparator to catch white → pale blue, while identical pixels pass', () => {
    const solid = (...rgb) => PNG.sync.write({ width: 10, height: 10, data: Buffer.alloc(400, Buffer.from([...rgb, 255])) })
    const white = solid(255, 255, 255)
    const blue = solid(235, 241, 246)
    const compare = utils.getComparator('image/png')
    expect(compare(blue, white, { threshold: 0.2, maxDiffPixels: 0 })).toBeNull()
    expect(compare(white, white, pairTolerance)).toBeNull()
    expect(compare(blue, white, pairTolerance)?.errorMessage).toMatch(/^100 pixels/)
  })
  it('assigns each registered state exactly once and keeps its machine when a different state is removed', () => {
    const parts = [1, 2, 3, 4]
    const names = LAB_SCREEN_IDS.flatMap(id => readLabStates(id).map(state => `${id}/${state.id}`))
    const plan = { tiles: names, parts: 4, shards: partitionTiles(names) }
    const slices = parts.map(part => tilesForPart(plan, String(part)))
    expect(slices.flat().sort()).toEqual([...names].sort())
    expect(slices.every(slice => slice.length > 0 && slice.length < names.length * 0.3)).toBe(true)
    for (const [index, slice] of slices.entries()) {
      const head = names.slice(1).reverse().filter(name => tilesForPart(plan, parts[index]).includes(name))
      expect(head.sort()).toEqual(slice.filter(name => name !== names[0]).sort())
    }
    expect(() => tilesForPart(plan, '0')).toThrow(/shard/)
    expect(tilesForPart({ parts: 1, tiles: names })).toEqual(names)
  })
  it('resolves the selected head, rejects a different merge-base, and compares self five times', () => {
    const head = 'a'.repeat(40)
    const base = 'b'.repeat(40)
    const git = vi.fn((_root, args) => args[0] === 'merge-base' ? base : args[2].slice(0, 40))
    expect(comparisonPlan({ head, base, mode: 'paired', git })).toEqual({ head, commit: base, passes: 1 })
    expect(git).toHaveBeenCalledWith(expect.anything(), ['merge-base', head, base])
    expect(() => comparisonPlan({ head, base: 'c'.repeat(40), mode: 'paired', git })).toThrow(/merge-base/)
    expect(comparisonPlan({ head, mode: 'self', git })).toEqual({ head, commit: head, passes: 5 })
    expect(() => comparisonPlan({ head: '--help', mode: 'self', git })).toThrow(/SHA/)
  })
  it('这一对之间改过的文件全交给依赖图去认；package.json 只加了条检查命令不算，换依赖才算', () => {
    const files = ['src/App.tsx', 'electron/main.ts', 'package.json', 'docs/plan.md', 'docs/release-notes/v0.25.0.md']
    const inputs = (before, after) => changedInputs({ commit: 'old', head: 'new' }, (_root, args) =>
      args[0] === 'diff' ? files.join('\0') + '\0' : JSON.stringify(args[1].startsWith('old:') ? before : after))
    const manifest = { dependencies: { react: '1' }, scripts: { build: 'vite build' } }
    const command = { ...manifest, scripts: { ...manifest.scripts, 'check:x': 'node x.mjs' } }
    expect(inputs(manifest, command)).toEqual(files.filter(file => file !== 'package.json'))
    expect(inputs(manifest, { ...manifest, dependencies: { react: '2' } })).toContain('package.json')
  })
  it('这段主干上合过哪几份、各改了哪些文件；直接提交的用提交号', () => {
    const [merge, squash, docs, plain] = ['a', 'b', 'c', 'd'].map(letter => letter.repeat(40))
    const log = [`${merge}\tMerge pull request #12 from o/x\tfix(ui): 换个颜色\n\n第二段`, `${squash}\tfeat: 搬家 (#13)\t`, `${docs}\tMerge pull request #14 from o/y\tdocs`, `${plain}\t直接提交\t`].join('\0\n') + '\0'
    const files = { [merge]: 'src/a.tsx', [squash]: 'src/b.tsx', [docs]: 'docs/a.md', [plain]: 'public/c.png' }
    const git = (_root, args) => args[0] === 'log' ? log : files[args.at(-1)] + '\0'
    expect(mergesBetween({ commit: 'old', head: 'new' }, git)).toEqual([
      { number: '#12', title: 'fix(ui): 换个颜色', files: ['src/a.tsx'] },
      { number: '#13', title: 'feat: 搬家 (#13)', files: ['src/b.tsx'] },
      { number: '#14', title: 'docs', files: ['docs/a.md'] },
      { number: 'd'.repeat(10), title: '直接提交', files: ['public/c.png'] },
    ])
  })
  it('reports a moving reference and keeps the following real pixel change on the same machine', () => {
    const baseline = ['settings/one', 'settings/two']
    const stuck = spec('one', [{ message: 'Screenshot comparison failed: no stable frames' }])
    const recorded = { ...report([stuck, spec('two')]), stats: { unexpected: 1 } }
    const reference = pairedPass(recorded, baseline, { captured: ['settings/two'] })
    expect(reference).toMatchObject({ compared: 1, failures: [{ name: 'settings/one' }], added: [], removed: [], changed: [] })
    const missing = spec('one', [{ message: "A snapshot doesn't exist at one.png" }])
    const changed = spec('two', [{ message: 'Screenshot comparison failed' }], [{ path: 'two-diff.png' }, { path: 'two-actual.png' }])
    const candidate = { ...report([missing, changed]), stats: { unexpected: 2 } }
    const run = pairedPass(candidate, baseline, { invalid: reference.failures.map(item => item.name) })
    expect(run).toMatchObject({ compared: 1, changed: [{ name: 'settings/two', diff: 'two-diff.png' }], added: [], removed: [] })
    const failed = pairedPass(recorded, baseline)
    expect(failed).toMatchObject({ compared: 1, failures: [{ name: 'settings/one' }], changed: [] })
  })
  it('distinguishes a deleted state from a skipped capture and rejects silent missing PNGs', () => {
    const baseline = ['settings/one', 'settings/two']
    const sample = { ...report([spec('one')]), stats: { unexpected: 0 } }
    expect(pairedPass(sample, baseline, { registered: ['settings/one'] })).toMatchObject({ compared: 1, removed: ['settings/two'], failures: [] })
    const added = spec('new')
    const updating = { ...report([spec('one'), added]), stats: { unexpected: 0 } }
    const actuals = new Map()
    expect(pairedPass(updating, baseline, { registered: ['settings/one', 'settings/new'] }).failures).toHaveLength(1)
    added.tests[0].results[0].attachments.push({ path: 'new-actual.png' })
    expect(pairedPass(updating, baseline, { registered: ['settings/one', 'settings/new'], actuals }))
      .toMatchObject({ compared: 1, removed: ['settings/two'], added: ['settings/new'], failures: [] })
    expect(actuals.get('settings/new')).toBe('new-actual.png')
    expect(pairedPass(sample, baseline).removed).toEqual([])
    expect(pairedPass(sample, baseline, { captured: [] }).failures).toEqual([
      { name: 'settings/one', reason: 'reference PNG missing' }, { name: 'settings/two', reason: 'not exercised' },
    ])
  })
  it('only accepts a complete comparison and preserves evidence for every mismatch', () => {
    const baseline = ['settings/one', 'settings/two']
    const clean = { ...report([spec('one'), spec('two')]), stats: { unexpected: 0 } }
    const changed = spec('two', [{ message: 'Screenshot comparison failed' }], [{ path: 'two-diff.png' }, { path: 'two-actual.png' }])
    expect(pairedPass(clean, baseline)).toMatchObject({ compared: 2, changed: [], unstable: [] })
    expect(pairedPass({ ...report([spec('one'), changed]), stats: { unexpected: 1 } }, baseline).changed)
      .toEqual([{ name: 'settings/two', diff: 'two-diff.png', actual: 'two-actual.png' }])
    for (const invalid of [
      { ...clean, ...report([spec('one')]) },
      { ...clean, ...report([spec('one'), spec('replacement')]) },
      { ...clean, stats: { unexpected: 0, skipped: 1 } },
      { ...clean, stats: { unexpected: 0, flaky: 1 } },
    ]) expect(pairedPass(invalid, baseline).failures.length).toBeGreaterThan(0)
  })
})

describe('本机相对视觉检查', () => {
  it('真跑一趟：没改就说没变，改了一格就点名那一格，主分支没有的屏全算新增；两边各装一份 Playwright 也比得出来', async () => {
    const { root, git, write } = await relativeRepo()
    const homedir = vi.spyOn(os, 'homedir').mockReturnValue(root)
    const compare = async (screen = 'demo') => {
      const code = await runLocalRelative({ repoRoot: root, screen, calibration: { viewport: { width: 200, height: 100, deviceScaleFactor: 1 }, colorScheme: 'light' }, resultsDir: path.join(root, 'results') })
      return { code, ...JSON.parse(fs.readFileSync(path.join(root, 'outputs/design-lab/relative.json'), 'utf8')) }
    }
    try {
      expect(await compare()).toMatchObject({ code: 0, status: 'complete', cacheHit: false, compared: 1, changed: [], added: [], removed: [] })
      write('page.html', '<body style="margin:0;background:rgb(200,0,0)">')
      const second = await compare()
      expect(second).toMatchObject({ code: 0, status: 'complete', cacheHit: true, compared: 1 })
      expect(second.changed.map(({ name }) => name)).toEqual(['demo/one'])
      write('tests/ux/design-lab/labStates.mjs', "export const LAB_SCREEN_IDS = ['demo', 'fresh']; export const readLabStates = () => [{ id: 'one' }]")
      expect(await compare('fresh')).toMatchObject({ code: 0, status: 'complete', cacheHit: false, compared: 0, changed: [], added: ['fresh/one'], removed: [] })
      expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1)
    } finally {
      homedir.mockRestore()
    }
  }, 120_000)
  it('缓存隔离机器、浏览器、视口和基准提交', () => {
    expect(cacheKey(inputs)).toBe(cacheKey({ ...inputs }))
    for (const replacement of [{ host: 'other' }, { runner: { ...inputs.runner, osVersion: '26.7' } }, { browser: 'Chromium 146' }, { viewport: { ...inputs.viewport, width: 1280 } }, { commit: 'def' }]) {
      expect(cacheKey({ ...inputs, ...replacement })).not.toBe(cacheKey(inputs))
    }
  })
  it('只对工作树外同机缓存比，CLI 才能更新临时基准', () => {
    const code = localConfigSource({ sourceRoot: '/source', snapshots: '/cache/shots', results: '/results', report: '/report.json', calibration: { viewport: inputs.viewport, colorScheme: inputs.colorScheme }, unstable: ['settings/s-02'] })
    expect(code).toContain(`snapshotPathTemplate: ${JSON.stringify(path.join('/cache/shots', '{arg}{ext}'))}`)
    expect(code).toContain('/source/tests/ux/design-lab/playwright.config.mjs')
    expect(code).not.toContain("updateSnapshots: 'all'")
    expect(code).toContain('s-02')
    expect(spawnSync(process.execPath, ['--input-type=module', '--check'], { input: code, encoding: 'utf8' }).status).toBe(0)
  })
  it('旧提交配置不同也用当前校准上下文，且只排除指定的不稳定格', async () => {
    const root = makeTempDir('nomi-relative-config-')
    const lab = path.join(root, 'tests/ux/design-lab')
    fs.mkdirSync(lab, { recursive: true })
    fs.writeFileSync(path.join(lab, 'playwright.config.mjs'), 'export default { use: { viewport: { width: 1, height: 2 }, deviceScaleFactor: 3, colorScheme: "dark" }, webServer: {} }')
    const file = path.join(root, 'local.mjs')
    fs.writeFileSync(file, localConfigSource({ sourceRoot: root, snapshots: '/cache', results: '/results', report: '/report.json', calibration: { viewport: inputs.viewport, colorScheme: inputs.colorScheme }, unstable: ['settings/s-02'] }))
    const config = (await import(pathToFileURL(file).href)).default
    expect(config.use).toMatchObject({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, colorScheme: 'light' })
    expect(config.grepInvert.test('file design lab · settings 状态 s-02 · demo')).toBe(true)
    expect(config.grepInvert.test('file design lab · settings 状态 s-03 · demo')).toBe(false)
  })
  it('有格变化必须列名字与差异图；新增、删除、不稳定分列', () => {
    const result = readRelativeReport(report([
      spec('same'), spec('changed', [{ message: 'Error: expect(locator).toHaveScreenshot(expected) failed\n1390 pixels (ratio 0.01 of all image pixels) are different.' }], [{ name: 'screenshot-diff', path: '/results/changed-diff.png' }]),
      spec('added', [{ message: "A snapshot doesn't exist at /cache/shots/settings/added.png" }]),
    ]), { baseline: ['settings/same', 'settings/changed', 'settings/removed', 'settings/unstable'], unstable: ['settings/unstable'] })
    expect(result.changed).toEqual([{ name: 'settings/changed', diff: '/results/changed-diff.png' }])
    expect(result.added).toEqual(['settings/added'])
    expect(result.removed).toEqual(['settings/removed'])
    expect(result.unstable).toEqual(['settings/unstable'])
    expect(result.compared).toBe(2)
  })
  it('Playwright 的尺寸差异也算变化，而不是基础设施错误', () => {
    expect(readRelativeReport(report([spec('resized', [{ message: 'Expected an image 800px by 600px, received 800px by 900px.' }], [{ path: '/resized-diff.png' }])]), { baseline: ['settings/resized'] }).changed).toEqual([{ name: 'settings/resized', diff: '/resized-diff.png' }])
  })
  it('基准渲染失败、页面错误、半途没跑完不能冒充没变（即使也有差异图）', () => {
    for (const invalid of [report([spec('broken')], [{ message: 'webServer failed' }]), report([spec('broken', [{ message: 'page.goto: net::ERR_CONNECTION_REFUSED' }])]), report([]), report([spec('mixed', [{ message: 'Screenshot comparison failed' }, { message: 'page crashed' }], [{ path: '/x-diff.png' }])])]) {
      expect(() => readRelativeReport(invalid, { baseline: ['settings/broken'], unstable: [] })).toThrow()
    }
  })
  it('基准真实子进程失败时退出非零，写失败报告并清理临时工作树', async () => {
    const root = makeTempDir('nomi-relative-failure-')
    const git = (...args) => {
      const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
      if (result.status !== 0) throw new Error(result.stderr)
      return result.stdout
    }
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lock')
    fs.writeFileSync(path.join(root, 'package.json'), '{}')
    fs.symlinkSync(fs.realpathSync('node_modules'), path.join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
    const lab = path.join(root, 'tests/ux/design-lab')
    fs.mkdirSync(lab, { recursive: true })
    fs.writeFileSync(path.join(lab, 'playwright.config.mjs'), "throw new Error('baseline render failed')")
    fs.writeFileSync(path.join(lab, 'labServer.mjs'), "export const labOriginFor = () => 'http://127.0.0.1:5197'")
    fs.writeFileSync(path.join(lab, 'labStates.mjs'), "export const LAB_SCREEN_IDS = ['demo']; export const readLabStates = () => [{ id: 'one' }]")
    fs.writeFileSync(path.join(lab, 'design-lab.visual.spec.mjs'), '')
    git('init', '--quiet')
    git('add', 'package.json', 'pnpm-lock.yaml', 'tests')
    git('-c', 'commit.gpgsign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'fixture')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    const homedir = vi.spyOn(os, 'homedir').mockReturnValue(root)
    try {
      expect(await runLocalRelative({ repoRoot: root, screen: 'demo', calibration: { viewport: inputs.viewport, colorScheme: inputs.colorScheme }, resultsDir: path.join(root, 'results') })).toBe(1)
      const receipt = JSON.parse(fs.readFileSync(path.join(root, 'outputs/design-lab/relative.json'), 'utf8'))
      expect(receipt.status).toBe('failed')
      expect(receipt.error).toContain('视觉道失败')
      expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1)
    } finally {
      homedir.mockRestore()
    }
  })

  it('渲染基准只建隔离工作树，用完清掉，不写当前未提交文件；失败也清', async () => {
    const root = makeTempDir('nomi-relative-source-')
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lock')
    fs.mkdirSync(path.join(root, 'node_modules'))
    fs.mkdirSync(path.join(root, 'tests/ux/design-lab'), { recursive: true })
    // 拍照脚本引用 labPage，labPage 又引用 clock；样张清单 labStates 各用各的。
    const lab = 'tests/ux/design-lab'
    const now = {
      'design-lab.visual.spec.mjs': "import { page } from './labPage.mjs'\nimport { ids } from './labStates.mjs'",
      'labPage.mjs': "import {\n  clock,\n} from './clock.mjs'\nexport const page = clock",
      'clock.mjs': 'export const clock = 1',
    }
    for (const [name, text] of Object.entries({ ...now, 'labStates.mjs': '这一版的清单', 'labServer.mjs': '这一版的服务' })) fs.writeFileSync(path.join(root, lab, name), text)
    const old = { 'labPage.mjs': '旧版没有 page 这个名字', 'labStates.mjs': '旧版的清单', 'labServer.mjs': '旧版的服务' }
    const uncommitted = path.join(root, 'draft.txt')
    fs.writeFileSync(uncommitted, '未提交\n')
    const calls = []
    const git = (_root, args) => {
      calls.push(args)
      if (args[1] === 'remove') expect(fs.existsSync(path.join(args[3], 'node_modules'))).toBe(false)
      if (args[0] === 'worktree' && args[1] === 'add') {
        fs.mkdirSync(args[3], { recursive: true })
        fs.writeFileSync(path.join(args[3], 'pnpm-lock.yaml'), 'lock')
        fs.mkdirSync(path.join(args[3], lab), { recursive: true })
        for (const [name, text] of Object.entries(old)) fs.writeFileSync(path.join(args[3], lab, name), text)
      }
      return ''
    }
    await expect(withBaselineSource({ repoRoot: root, commit: 'abc', tempRoot: root, git }, async (source) => {
      expect(source).not.toBe(root)
      expect(fs.realpathSync(path.join(source, 'node_modules'))).toBe(path.join(root, 'node_modules'))
      // 改前那一版用这次的拍照脚本，连它一路引用到的文件；样张清单和服务用它自己当时的。
      const here = Object.fromEntries(fs.readdirSync(path.join(source, lab)).map((name) => [name, fs.readFileSync(path.join(source, lab, name), 'utf8')]))
      expect(here).toEqual({ ...old, ...now })
      throw new Error('baseline render failed')
    })).rejects.toThrow('baseline render failed')
    expect(fs.statSync(path.join(root, 'node_modules')).isDirectory()).toBe(true)
    expect(fs.readFileSync(uncommitted, 'utf8')).toBe('未提交\n')
    expect(calls[0].slice(0, 3)).toEqual(['worktree', 'add', '--detach'])
    expect(calls.at(-1).slice(0, 3)).toEqual(['worktree', 'remove', '--force'])
  })
})
