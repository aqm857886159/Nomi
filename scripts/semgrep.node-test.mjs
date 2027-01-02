import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { installHint, LOCAL_SEMGREP_PATH, PINNED_SEMGREP_VERSION, resolveSemgrepBin, semgrepEnv, summarizeFindings } from './semgrep.mjs'

test('优先使用 NOMI_SEMGREP_BIN，再找本机固定路径，最后查 PATH；找不到返回 null', () => {
  assert.equal(
    resolveSemgrepBin({
      env: { NOMI_SEMGREP_BIN: '/custom/semgrep', PATH: '/usr/bin' },
      exists: (p) => p === '/custom/semgrep',
    }),
    '/custom/semgrep',
  )
  assert.equal(
    resolveSemgrepBin({
      env: { PATH: '/usr/bin' },
      exists: (p) => p === LOCAL_SEMGREP_PATH,
    }),
    LOCAL_SEMGREP_PATH,
  )
  assert.equal(
    resolveSemgrepBin({
      env: { PATH: ['/opt/tools', '/usr/bin'].join(path.delimiter) },
      exists: (p) => p === path.join('/opt/tools', 'semgrep'),
      platform: 'linux',
    }),
    path.join('/opt/tools', 'semgrep'),
  )
  assert.equal(
    resolveSemgrepBin({
      env: { PATH: '/usr/bin' },
      exists: () => false,
    }),
    null,
  )
})

test('找不到 semgrep 时给出锁定版本的安装指引，不悄悄跳过', () => {
  const hint = installHint()
  assert.match(hint, new RegExp(`semgrep==${PINNED_SEMGREP_VERSION.replaceAll('.', '\\.')}`))
  assert.match(hint, /不悄悄跳过/)
})

test('运行环境始终关闭遥测与版本检查', () => {
  const env = semgrepEnv({ PATH: '/usr/bin', SEMGREP_SEND_METRICS: 'on' }, { platform: 'linux' })
  assert.equal(env.SEMGREP_SEND_METRICS, 'off')
  assert.equal(env.SEMGREP_ENABLE_VERSION_CHECK, '0')
})

test('按规则汇总命中数并去掉 semgrep 前缀', () => {
  const summary = summarizeFindings([
    { check_id: 'semgrep.auth-type-coerced-to-bearer', path: 'electron/a.ts', start: { line: 10 } },
    { check_id: 'semgrep.one-home.one-home-own-menu', path: 'src/b.tsx', start: { line: 20 } },
    { check_id: 'semgrep.auth-type-coerced-to-bearer', path: 'electron/c.ts', start: { line: 30 } },
  ])
  assert.equal(summary.total, 3)
  assert.deepEqual(
    summary.rows.map((r) => [r.ruleId, r.count]),
    [['auth-type-coerced-to-bearer', 2], ['one-home-own-menu', 1]],
  )
})
