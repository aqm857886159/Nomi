import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'
import { makeTempDir } from './_test-temp.mjs'
import { audit, blockingFindings, CANARY, EXCEPTIONS, LOCKFILES, OSV_SCANNER_ASSETS, OSV_SCANNER_VERSION, readExceptions, sha256Matches, splitPreexisting, unexcepted, unparsedLockfiles } from './dependency-audit.mjs'

const root = path.resolve(import.meta.dirname, '..')
const today = new Date('2026-12-26T00:00:00Z')
const report = (severity) => ({ results: [{ source: { path: `${root}/pnpm-lock.yaml` }, packages: [{ package: { name: 'a', version: '1.0.0' }, groups: [{ ids: ['GHSA-x'], max_severity: severity }] }] }] })

test('高危和没评分的拦，中低危放行', () => {
  assert.equal(blockingFindings(report('7.0')).length, 1)
  assert.equal(blockingFindings(report('')).length, 1)
  assert.equal(blockingFindings(report('6.9')).length, 0)
})

test('锁文件没解析出包不算通过，子目录那份不能顶根目录那份', () => {
  assert.deepEqual(unparsedLockfiles({ results: [] }, root, LOCKFILES), LOCKFILES)
  assert.deepEqual(unparsedLockfiles(report('1'), root, LOCKFILES), ['marketing-docs/pnpm-lock.yaml'])
  const docsOnly = { results: [{ source: { path: path.join(root, 'marketing-docs/pnpm-lock.yaml') }, packages: [{}] }] }
  assert.deepEqual(unparsedLockfiles(docsOnly, root, LOCKFILES), ['pnpm-lock.yaml'])
})

const good = { name: 'a', version: '1.0.0', id: 'GHSA-x', reason: 'r', until: '2027-03-01' }
const table = (...exceptions) => JSON.stringify({ exceptions })

test('例外缺理由、缺到期日、过期、太远、多字段都红且不生效，90 天内的放行', () => {
  assert.deepEqual(readExceptions(table(good), today), { errors: [], active: [good] })
  const without = (field) => Object.fromEntries(Object.entries(good).filter(([key]) => key !== field))
  const noReason = without('reason')
  const noUntil = without('until')
  for (const bad of [noReason, noUntil, { ...good, reason: ' ' }, { ...good, until: '2026-12-25' }, { ...good, until: '2027-07-01' }, { ...good, until: 'soon' }, { ...good, ignore: true }]) {
    const result = readExceptions(table(bad), today)
    assert.equal(result.errors.length, 1, JSON.stringify(bad))
    assert.deepEqual(result.active, [])
  }
  assert.equal(readExceptions(JSON.stringify({ exceptions: [], IgnoredVulns: [] }), today).errors.length, 1)
})

test('仓里的例外只放过写明的那一个公告：同包同版本冒出新公告照样红', () => {
  const { active } = readExceptions(fs.readFileSync(path.join(root, EXCEPTIONS), 'utf8'), today)
  const finding = (name, version, id) => ({ name, version, id })
  for (const entry of active) assert.deepEqual(unexcepted([finding(entry.name, entry.version, entry.id)], active), [])
  for (const [name, version] of [['tar', '7.5.24'], ['domutils', '3.2.2'], ['xlsx', '0.20.3']]) {
    assert.equal(unexcepted([finding(name, version, 'GHSA-fake-fake-fake')], active).length, 1, name)
  }
  // 同一个公告落在别的版本上（阳性对照那份 0.18.5）也照样红。
  assert.equal(unexcepted([finding('xlsx', '0.18.5', 'GHSA-4r6h-8v6p-xvw6')], active).length, 1)
})

test('仓里的例外表形状合格', () => {
  // 只查形状；到期与否由每天的扫描工作流管，不让日期把无关 PR 变红。
  const { errors } = readExceptions(fs.readFileSync(path.join(root, EXCEPTIONS), 'utf8'), today)
  assert.deepEqual(errors.filter((error) => !error.includes('已到期') && !error.includes('超过')), [])
})

test('校验和对不上就不认，钉的版本和校验和在供应链登记里', () => {
  assert.equal(sha256Matches(Buffer.from('tampered'), OSV_SCANNER_ASSETS['linux-x64'][1]), false)
  const pins = JSON.parse(fs.readFileSync(path.join(root, 'docs/engineering/supply-chain-pins.json'), 'utf8')).pins
  assert.equal(pins.find((pin) => pin.id === 'osv-scanner').pinnedVersion, `OSV_SCANNER_VERSION = '${OSV_SCANNER_VERSION}'`)
})

const grouped = (name, version, ids) => ({ results: [{ source: { path: `${root}/pnpm-lock.yaml` }, packages: [{ package: { name, version }, groups: [{ ids, max_severity: '8.0' }] }] }] })

test('同一组里每个公告号都登记过才放：有一个没登记就红，点名那一个', () => {
  const { active } = readExceptions(fs.readFileSync(path.join(root, EXCEPTIONS), 'utf8'), today)
  for (const name of ['tar', 'domutils', 'xlsx']) {
    const known = active.find((entry) => entry.name === name)
    const left = (ids) => unexcepted(blockingFindings(grouped(name, known.version, ids)), active).map((finding) => finding.id)
    assert.deepEqual(left([known.id]), [], name)
    assert.deepEqual(left(['GHSA-new']), ['GHSA-new'], `${name} 独立新公告`)
    assert.deepEqual(left([known.id, 'GHSA-new']), ['GHSA-new'], `${name} 与已豁免同组`)
    assert.deepEqual(left(['GHSA-new', known.id]), ['GHSA-new'], `${name} 换个次序`)
  }
})

test('高危组没带公告号也拦', () => {
  for (const ids of [[], undefined]) assert.equal(unexcepted(blockingFindings(grouped('a', '1.0.0', ids)), [good]).length, 1)
})

test('日历上不存在的日期算没写', () => {
  for (const until of ['2027-02-30', '2027-02-29', '2027-13-01']) {
    const result = readExceptions(table({ ...good, until }), today)
    assert.equal(result.errors.length, 1, until)
    assert.deepEqual(result.active, [], until)
  }
})

// 2026-12-31 那次事故的回放：真 git 仓、真分叉点，只把联网的扫描器换掉（按锁文件内容报）。
// 测试里的「锁文件」一行一个 包@版本；下面这几个版本算有高危。
const ADVISORIES = { 'js-yaml@4.3.2': 'GHSA-2xrw-5p2q-h55j', 'lodash@4.17.20': 'GHSA-new-package', 'left-pad@2.0.0': 'GHSA-bad-version', 'js-yaml@4.0.0': 'GHSA-2xrw-5p2q-h55j' }
const fakeScan = (dir, lockfiles) => ({ results: lockfiles.map((lockfile) => ({
  source: { path: path.join(dir, lockfile) },
  packages: lockfile === CANARY.lockfile
    ? [{ package: { name: 'xlsx', version: '0.18.5' }, groups: CANARY.ids.map((id) => ({ ids: [id], max_severity: '7.8' })) }]
    : fs.readFileSync(path.join(dir, lockfile), 'utf8').split('\n').filter(Boolean).map((spec) => {
      const [pinned, commit] = spec.split('#')
      const [name, version] = pinned.split('@')
      return { package: { name, version, commit }, groups: ADVISORIES[pinned] ? [{ ids: [ADVISORIES[pinned]], max_severity: '7.5' }] : [] }
    }),
})) })

function incidentRepo(t) {
  const dir = fs.realpathSync(makeTempDir('audit-incident-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim()
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text) }
  const commit = () => { git('add', '-A'); git('commit', '-qm', 'c', '--allow-empty'); return git('rev-parse', 'HEAD') }
  git('init', '-q')
  write(EXCEPTIONS, table())
  write(LOCKFILES[0], 'left-pad@1.0.0\n')
  write(LOCKFILES[1], 'js-yaml@4.3.2\n')
  const main = commit()
  const run = async (since) => {
    const printed = []
    const errors = await audit({ root: dir, since, today, scan: fakeScan, log: (line) => printed.push(line) })
    return { errors, printed }
  }
  return { write, commit, main, run }
}

test('主线本来就有的高危不堵没碰它的请求：打印出来，不红', async (t) => {
  const repo = incidentRepo(t)
  repo.write('README.md', 'x')
  repo.commit()
  const { errors, printed } = await repo.run(repo.main)
  assert.deepEqual(errors, [])
  assert.equal(printed.length, 1)
  assert.match(printed[0], /^主线上本来就有，不算这份的：marketing-docs.pnpm-lock\.yaml：js-yaml@4\.3\.2 GHSA-2xrw-5p2q-h55j/)
})

test('请求自己加一个高危包、把好版本换成坏版本、把旧的高危带进另一份锁文件：红，只点名新带进来的', async (t) => {
  for (const [lockfile, name] of [['left-pad@1.0.0\nlodash@4.17.20\n', /lodash@4\.17\.20/], ['left-pad@2.0.0\n', /left-pad@2\.0\.0/], ['left-pad@1.0.0\njs-yaml@4.3.2\n', /^pnpm-lock\.yaml：js-yaml/]]) {
    const repo = incidentRepo(t)
    repo.write(LOCKFILES[0], lockfile)
    repo.commit()
    const { errors } = await repo.run(repo.main)
    assert.equal(errors.length, 1, lockfile)
    assert.match(errors[0], name)
  }
  // 主线本来就有高危的包，换一个版本（公告号一样）、git 依赖只换提交：都算这次带进来的。
  for (const [before, after] of [['js-yaml@4.3.2', 'js-yaml@4.0.0'], ['js-yaml@4.3.2#aaa', 'js-yaml@4.3.2#bbb']]) {
    const repo = incidentRepo(t)
    repo.write(LOCKFILES[1], `${before}\n`)
    const base = repo.commit()
    repo.write(LOCKFILES[1], `${after}\n`)
    repo.commit()
    const { errors, printed } = await repo.run(base)
    assert.equal(errors.length, 1, after)
    assert.ok(errors[0].includes(`：${after.split('#')[0]} GHSA-2xrw-5p2q-h55j`), errors[0])
    assert.deepEqual(printed, [], after)
  }
  // 公告号只能直接喂给相减：两边是同一次扫描、同一个公告库，同包同版本同提交不会只有一边多一条。
  const finding = (dir, id) => ({ lockfile: path.join(dir, LOCKFILES[0]), name: 'a', version: '1.0.0', id })
  assert.deepEqual(splitPreexisting([finding('/head', 'GHSA-new')], '/head', [finding('/base', 'GHSA-old')], '/base').preexisting, [])
})

test('分叉点读不到、是当前提交、旧锁文件解析不出包：红', async (t) => {
  const repo = incidentRepo(t)
  repo.write(LOCKFILES[0], '')
  const empty = repo.commit()
  repo.write(LOCKFILES[0], 'left-pad@1.0.0\n')
  const head = repo.commit()
  for (const since of ['', 'f'.repeat(40), head]) {
    const { errors } = await repo.run(since)
    assert.ok(errors.some((error) => error.includes('比对')), `${since}: ${errors}`)
    assert.ok(errors.some((error) => error.includes('js-yaml')), '比不了就一条不减')
  }
  assert.ok((await repo.run(empty)).errors.some((error) => /旧 pnpm-lock\.yaml：一个包都没解析出来/.test(error)))
})

test('扫全部（定时、手动、出包）照样红；到期的例外只在扫全部时算红', async (t) => {
  const repo = incidentRepo(t)
  const full = await repo.run(undefined)
  // 整行全等：每天那次红了以后，是照着这一行的形状认「哪份锁文件、哪个包、哪条公告」的。
  assert.deepEqual(full.errors, [`${path.normalize(LOCKFILES[1])}：js-yaml@4.3.2 GHSA-2xrw-5p2q-h55j（7.5） https://osv.dev/GHSA-2xrw-5p2q-h55j`])
  repo.write(EXCEPTIONS, table({ name: 'js-yaml', version: '4.3.2', id: 'GHSA-2xrw-5p2q-h55j', reason: 'r', until: '2026-12-01' }))
  repo.commit()
  assert.ok((await repo.run(undefined)).errors.some((error) => error.includes('已到期')))
  assert.deepEqual((await repo.run(repo.main)).errors, [])
})
