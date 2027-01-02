import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import {
  MAX_MERGED_REPORT_BYTES,
  buildMergedUnitSummary,
  formatMergedUnitMarkdown,
  mergeVitestBlobsToJson,
} from './merge-unit-reports.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const vitestCli = path.join(repoRoot, 'node_modules', 'vitest', 'vitest.mjs')

test('三片单测 JSON 合并：准确排最慢 10 条用例、标出重跑才过的 Flaky 用例、且体积严格 < 5 MB', () => {
  const mkSuite = (file, cases) => ({
    name: path.join(repoRoot, file),
    startTime: 1000,
    endTime: 1000 + cases.reduce((s, c) => s + c.duration, 0),
    assertionResults: cases.map((c) => ({
      fullName: c.name,
      status: c.status ?? 'passed',
      duration: c.duration,
      retryCount: c.retryCount ?? 0,
      failureMessages: c.failureMessages ?? [],
    })),
  })

  const shard1 = {
    shard: 'shard-1',
    report: {
      testResults: [
        mkSuite('src/a.test.ts', [
          { name: 'case-50ms', duration: 50 },
          { name: 'case-900ms', duration: 900 },
          { name: 'case-120ms', duration: 120 },
          { name: 'case-400ms', duration: 400 },
        ]),
      ],
    },
  }
  const shard2 = {
    shard: 'shard-2',
    report: {
      testResults: [
        mkSuite('src/b.test.ts', [
          { name: 'case-1500ms-slowest', duration: 1500 },
          { name: 'case-300ms', duration: 300 },
          { name: 'case-flaky-retry-pass', duration: 620, retryCount: 2 },
          { name: 'case-80ms', duration: 80 },
        ]),
      ],
    },
  }
  const shard3 = {
    shard: 'shard-3',
    report: {
      testResults: [
        mkSuite('electron/c.test.ts', [
          { name: 'case-1200ms', duration: 1200 },
          { name: 'case-750ms', duration: 750 },
          { name: 'case-510ms', duration: 510 },
          { name: 'case-210ms', duration: 210 },
          { name: 'case-15ms-dropped-from-top10', duration: 15 },
        ]),
      ],
    },
  }

  const merged = buildMergedUnitSummary({ vitestReports: [shard1, shard2, shard3] })
  assert.equal(merged.shardsMerged, 3)
  assert.equal(merged.totals.files, 3)
  assert.equal(merged.totals.tests, 13)
  assert.equal(merged.totals.flakyPassedOnRetry, 1)
  assert.equal(merged.topSlowestTests.length, 10)
  assert.equal(merged.topSlowestTests[0].fullName, 'case-1500ms-slowest')
  assert.equal(merged.topSlowestTests[1].fullName, 'case-1200ms')
  assert.equal(merged.topSlowestTests[2].fullName, 'case-900ms')
  assert.equal(merged.topSlowestTests.at(-1).fullName, 'case-120ms')
  assert.ok(!merged.topSlowestTests.some((t) => t.fullName === 'case-80ms'))
  assert.ok(!merged.topSlowestTests.some((t) => t.fullName === 'case-15ms-dropped-from-top10'))

  assert.equal(merged.flakyTests.length, 1)
  assert.deepEqual(merged.flakyTests[0], {
    file: 'src/b.test.ts',
    fullName: 'case-flaky-retry-pass',
    retryCount: 2,
    durationMs: 620,
    shard: 'shard-2',
  })
  assert.ok(merged.reportBytes > 0 && merged.reportBytes < MAX_MERGED_REPORT_BYTES)

  const md = formatMergedUnitMarkdown(merged)
  assert.match(md, /case-1500ms-slowest/)
  assert.match(md, /case-flaky-retry-pass/)
  assert.match(md, /< 5 MB/)
})

test('超大失败堆栈自动裁剪保证产物 < 5 MB；硬上限越界则 fail-closed 报错', () => {
  const giantStack = 'Error: boom\n' + '    at frame (file.ts:1:1)\n'.repeat(40_000)
  const shard = {
    shard: 'shard-1',
    report: {
      testResults: [{
        name: path.join(repoRoot, 'src/huge.test.ts'),
        startTime: 0,
        endTime: 100,
        assertionResults: Array.from({ length: 40 }, (_, i) => ({
          fullName: `fail-${i}`,
          status: 'failed',
          duration: 10 + i,
          failureMessages: [giantStack],
        })),
      }],
    },
  }
  const merged = buildMergedUnitSummary({ vitestReports: [shard] })
  assert.ok(merged.reportBytes < MAX_MERGED_REPORT_BYTES)
  assert.throws(() => buildMergedUnitSummary({ vitestReports: [shard], maxBytes: 256 }), /超出上限 256 B/)
})

test('真 Vitest --reporter=blob 三片运行 + --merge-reports 合成为一份报告并识出重跑才过的 Flaky 用例', () => {
  const tmp = makeTempDir('vitest-blob-merge-')
  try {
    const blobDir = path.join(tmp, '.vitest-reports')
    const flagFile = path.join(tmp, 'flaky-once.flag')
    fs.writeFileSync(path.join(tmp, 'vitest.blob.config.mjs'), [
      'export default {',
      '  test: {',
      '    include: ["**/*.spec.mjs"],',
      '    retry: 1,',
      '  },',
      '}',
    ].join('\n'))

    fs.writeFileSync(path.join(tmp, 'alpha.spec.mjs'), [
      'import { expect, test } from "vitest"',
      'test("alpha fast", () => { expect(1 + 1).toBe(2) })',
    ].join('\n'))

    fs.writeFileSync(path.join(tmp, 'beta.spec.mjs'), [
      'import fs from "node:fs"',
      'import { expect, test } from "vitest"',
      `const flag = ${JSON.stringify(flagFile)}`,
      'test("beta flaky passes on retry", () => {',
      '  if (!fs.existsSync(flag)) {',
      '    fs.writeFileSync(flag, "1")',
      '    throw new Error("first attempt transient failure")',
      '  }',
      '  expect(true).toBe(true)',
      '})',
    ].join('\n'))

    fs.writeFileSync(path.join(tmp, 'gamma.spec.mjs'), [
      'import { expect, test } from "vitest"',
      'test("gamma plain", () => {',
      '  expect("ok").toBe("ok")',
      '})',
    ].join('\n'))

    for (const shard of [1, 2, 3]) {
      const res = spawnSync(
        process.execPath,
        [
          vitestCli,
          'run',
          '--config',
          path.join(tmp, 'vitest.blob.config.mjs'),
          `--shard=${shard}/3`,
          '--reporter=blob',
          `--outputFile=${path.join(blobDir, `blob-${shard}.blob`)}`,
        ],
        { cwd: tmp, encoding: 'utf8' },
      )
      assert.equal(res.status, 0, `shard ${shard} failed: ${res.stderr || res.stdout}`)
    }

    const mergedJson = mergeVitestBlobsToJson(blobDir, {
      cwd: tmp,
      configPath: path.join(tmp, 'vitest.blob.config.mjs'),
    })
    const summary = buildMergedUnitSummary({
      vitestReports: [{ shard: 'blob-merged', report: mergedJson }],
      root: tmp,
    })

    assert.equal(summary.totals.files, 3)
    assert.equal(summary.totals.tests, 3)
    assert.equal(summary.totals.failed, 0)
    // 真跑出来的时长随机器忙闲变，这里只核对三条都进了榜；谁排第几由上面喂定好时长的那条管。
    assert.deepEqual(summary.topSlowestTests.map((t) => t.fullName).sort(), ['alpha fast', 'beta flaky passes on retry', 'gamma plain'])
    assert.equal(summary.flakyTests.length, 1)
    assert.equal(summary.flakyTests[0].fullName, 'beta flaky passes on retry')
    assert.ok(summary.flakyTests[0].retryCount >= 1)
    assert.ok(summary.reportBytes < MAX_MERGED_REPORT_BYTES)
  } finally {
    cleanupTestTemp(tmp)
  }
})

test('分片 JSON 存在测试文件导入失败（0 条用例但 status=failed 或 success=false）时绝不误判为绿', () => {
  const brokenShard = {
    shard: 'shard-broken',
    report: {
      success: false,
      numFailedTestSuites: 1,
      testResults: [
        {
          name: path.join(repoRoot, 'src/broken-import.test.ts'),
          status: 'failed',
          message: 'SyntaxError: Unexpected token',
          startTime: 0,
          endTime: 10,
          assertionResults: [],
        },
        {
          name: path.join(repoRoot, 'src/ok.test.ts'),
          status: 'passed',
          startTime: 0,
          endTime: 5,
          assertionResults: [{ fullName: 'ok case', status: 'passed', duration: 5 }],
        },
      ],
    },
  }
  const merged = buildMergedUnitSummary({ vitestReports: [brokenShard] })
  assert.equal(merged.totals.tests, 1)
  assert.equal(merged.totals.failed, 0)
  assert.equal(merged.totals.failedSuites, 1)
  assert.equal(merged.failedSuites.length, 1)
  assert.equal(merged.failedSuites[0].file, 'src/broken-import.test.ts')
  const md = formatMergedUnitMarkdown(merged)
  assert.match(md, /❌ 失败 0 条用例、1 个导入\/套件错误/)
})
