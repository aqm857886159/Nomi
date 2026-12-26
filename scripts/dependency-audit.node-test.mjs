import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { blockingFindings, EXCEPTIONS, LOCKFILES, OSV_SCANNER_ASSETS, OSV_SCANNER_VERSION, readExceptions, sha256Matches, unexcepted, unparsedLockfiles } from './dependency-audit.mjs'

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
