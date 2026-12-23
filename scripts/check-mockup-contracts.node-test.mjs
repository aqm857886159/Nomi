import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { makeTempDir } from './_test-temp.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const checker = 'scripts/check-mockup-contracts.mjs'
const mockup = 'docs/design/mockups/fixture.html'
const doc = 'docs/design/approved.md'
const contract = 'docs/design/mockups/contracts/fixture.intent.mjs'
const approved = '拍板 v1\n'
const sha256 = text => createHash('sha256').update(text).digest('hex')

function fixture({ sample = mockup, authority = sample, grandfathered = true, omitHash = false } = {}) {
  const cwd = makeTempDir('mockup-contracts')
  function write(file, text) {
    const target = path.join(cwd, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, text)
  }
  for (const file of [checker, 'tests/ux/design-lab/labStates.mjs']) write(file, fs.readFileSync(path.join(root, file)))
  write('src/devlab/designLab/labScreens.ts', '')
  write('tests/ux/fixture.walk.mjs', `import '../../${contract}'\n`)
  if (sample !== authority) write(sample, 'old mockup\n')
  if (sample === mockup && grandfathered) write('scripts/mockup-contracts-html-baseline.json', JSON.stringify([path.basename(contract)]))
  write(authority, approved)
  const mechanizes = { migratedAt: '2026-09-01' }
  if (authority !== sample) mechanizes.doc = authority
  if (!omitHash) mechanizes.authoritySha256 = sha256(approved)
  write(contract, `export default ${JSON.stringify({ mockup: sample, mechanizes, layer: 'intent' })}\n`)
  return cwd
}

function check(cwd) {
  const result = spawnSync(process.execPath, [checker], { cwd, encoding: 'utf8' })
  assert.ifError(result.error)
  return result
}

test('新验收合同没有 labScreen 时门岗必须红', () => {
  const result = check(fixture({ sample: doc }))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /缺少 labScreen/)
})

test('新 HTML 验收合同不能绕过 exploration 基线', () => {
  const result = check(fixture({ grandfathered: false }))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /新 HTML 样张只能标 layer: 'exploration'/)
})

test('authoritySha256 按正本内容核对：浅克隆里无关提交日期更晚也通过', () => {
  const source = fixture({ authority: doc })
  const clone = path.join(makeTempDir('mockup-shallow'), 'repo')
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const commit = date => {
    git(source, 'add', '.')
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', date], {
      cwd: source, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
    })
  }
  git(source, 'init', '-q')
  commit('2026-09-01T12:00:00Z')
  fs.writeFileSync(path.join(source, 'unrelated.txt'), 'later')
  commit('2026-12-20T12:00:00Z')
  git(source, 'clone', '-q', '--depth', '1', pathToFileURL(source).href, clone)
  assert.equal(git(clone, 'rev-parse', '--is-shallow-repository'), 'true')
  assert.equal(git(clone, 'rev-list', '--count', 'HEAD'), '1')
  const result = check(clone)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /1 份契约/)
})

test('authoritySha256 统一换行，正本改一个字节就报出路径和两份摘要', () => {
  const cwd = fixture({ authority: doc })
  fs.writeFileSync(path.join(cwd, doc), approved.replace('\n', '\r\n'))
  assert.equal(check(cwd).status, 0)
  const changed = approved.replace('1', '2')
  fs.writeFileSync(path.join(cwd, doc), changed.replace('\n', '\r\n'))
  const result = check(cwd)
  assert.equal(result.status, 1)
  for (const detail of [contract, doc, 'mechanizes.authoritySha256', sha256(approved), sha256(changed), checker]) {
    assert.ok(result.stderr.includes(detail), result.stderr)
  }
})

test('authoritySha256 缺失时给出默认正本 mockup 的路径及当前摘要，日期不能代替摘要', () => {
  const result = check(fixture({ omitHash: true }))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /缺少 mechanizes\.authoritySha256/)
  for (const detail of [contract, mockup, sha256(approved), checker]) assert.ok(result.stderr.includes(detail), result.stderr)
})
