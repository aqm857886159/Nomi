import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { blockingFindings, CONFIG, exceptionErrors, LOCKFILES, OSV_SCANNER_ASSETS, OSV_SCANNER_VERSION, sha256Matches, unparsedLockfiles } from './dependency-audit.mjs'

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

test('例外缺理由、缺到期日、过期、太远都红，90 天内的放行', () => {
  const block = (lines) => `[[IgnoredVulns]]\nid = "GHSA-x"\n${lines}\n`
  assert.deepEqual(exceptionErrors(block('reason = "r"\neffectiveUntil = 2027-03-01'), today), [])
  for (const lines of ['effectiveUntil = 2027-03-01', 'reason = "r"', 'reason = "r"\neffectiveUntil = 2026-12-26', 'reason = "r"\neffectiveUntil = 2027-06-01']) {
    assert.equal(exceptionErrors(block(lines), today).length, 1, lines)
  }
})

test('仓里的例外表形状合格', () => {
  const toml = fs.readFileSync(path.join(root, CONFIG), 'utf8')
  // 只查形状；到期与否由每天的扫描工作流管，不让日期把无关 PR 变红。
  assert.deepEqual(exceptionErrors(toml, today).filter((error) => !error.includes('已到期') && !error.includes('超过')), [])
})

test('校验和对不上就不认，钉的版本和校验和在供应链登记里', () => {
  assert.equal(sha256Matches(Buffer.from('tampered'), OSV_SCANNER_ASSETS['linux-x64'][1]), false)
  const pins = JSON.parse(fs.readFileSync(path.join(root, 'docs/engineering/supply-chain-pins.json'), 'utf8')).pins
  assert.equal(pins.find((pin) => pin.id === 'osv-scanner').pinnedVersion, `OSV_SCANNER_VERSION = '${OSV_SCANNER_VERSION}'`)
})
