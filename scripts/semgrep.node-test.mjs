import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import {
  checkBaselineScanCoverage,
  checkFullScanCoverage,
  filterScannableCodeFiles,
  handleMissingSemgrep,
  installHint,
  LOCAL_MISSING_NOTICE,
  PINNED_SEMGREP_VERSION,
  resolveSemgrepBin,
  semgrepEnv,
  summarizeFindings,
} from './semgrep.mjs'

test('只认 NOMI_SEMGREP_BIN 和 PATH，不含任何本机写死路径；找不到返回 null', () => {
  assert.equal(
    resolveSemgrepBin({
      env: { NOMI_SEMGREP_BIN: '/custom/semgrep', PATH: '/usr/bin' },
      exists: (p) => p === '/custom/semgrep',
    }),
    '/custom/semgrep',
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
  assert.doesNotMatch(installHint(), /\/Users\//)
  assert.match(installHint(), new RegExp(`semgrep==${PINNED_SEMGREP_VERSION.replaceAll('.', '\\.')}`))
})

test('CI 环境下找不到 semgrep 必须红（退出 1）并提示锁定版本安装', () => {
  const logs = []
  const errors = []
  const code = handleMissingSemgrep({
    env: { CI: 'true' },
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
  })
  assert.equal(code, 1)
  assert.equal(logs.length, 0)
  assert.match(errors.join('\n'), new RegExp(`semgrep==${PINNED_SEMGREP_VERSION.replaceAll('.', '\\.')}`))
})

test('本机未装 semgrep 时提示「这台没装，没查，云端会查」并退出 0，不卡住本机', () => {
  const logs = []
  const errors = []
  const code = handleMissingSemgrep({
    env: {},
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
  })
  assert.equal(code, 0)
  assert.equal(errors.length, 0)
  assert.deepEqual(logs, [LOCAL_MISSING_NOTICE])
})

test('全仓扫描扫到 0 份文件必须红（拒绝假绿）', () => {
  const zero = checkFullScanCoverage(0)
  assert.equal(zero.ok, false)
  assert.match(zero.message, /0 份/)
  assert.equal(checkFullScanCoverage(12).ok, true)
})

test('基线门岗改了受检代码却扫到 0 份必须红；未改受检代码扫 0 份放行', () => {
  const bad = checkBaselineScanCoverage(0, ['src/a.ts'])
  assert.equal(bad.ok, false)
  assert.match(bad.message, /0 份/)
  assert.equal(checkBaselineScanCoverage(1, ['src/a.ts']).ok, true)
  assert.equal(checkBaselineScanCoverage(0, []).ok, true)
})

test('只把受检目录下的产品代码算进改动清单，测试与文档不算', () => {
  assert.deepEqual(
    filterScannableCodeFiles([
      'docs/engineering/commands.md',
      'src/workbench/a.ts',
      'src/workbench/a.test.ts',
      'electron/b.ts',
      'scripts/semgrep.mjs',
      'scripts/semgrep.node-test.mjs',
    ]),
    ['src/workbench/a.ts', 'electron/b.ts', 'scripts/semgrep.mjs'],
  )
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
