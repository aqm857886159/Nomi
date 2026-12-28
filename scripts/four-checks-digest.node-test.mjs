import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeAxeScreens } from '../tests/ux/fullcheck/report.mjs'
import { renderFourChecksDigest } from './four-checks-digest.mjs'

test('一页汇总同时呈现四项检查的一眼结论，诚实区分跳过与通过，并在任一红灯时标红', () => {
  const axe = summarizeAxeScreens([
    {
      cell: 'zh-light-1100',
      world: 'connected',
      screen: 'library',
      reached: true,
      violations: [],
    },
  ])
  const vlmSkipped = {
    status: 'skipped',
    skippedIsNotPass: true,
    reason: 'missing_local_api_key',
    model: 'google/gemini-2.5-flash',
  }
  const mutation = {
    pass: true,
    blocks: [
      {
        id: 'spend-price-totals',
        label: '扣钱分桶核',
        kind: 'core',
        target: 'electron/shared/contracts/vendorPriceTotals.ts',
        totalMutants: 30,
        killedCount: 27,
        survivedCount: 3,
        missRate: 0.1,
        durationSec: 2.1,
        pass: true,
      },
      {
        id: 'weak-control-356',
        label: '#356 弱测试对照',
        kind: 'weak-control',
        target: 'fixture:#356',
        totalMutants: 20,
        killedCount: 3,
        survivedCount: 17,
        missRate: 0.85,
        durationSec: 1.4,
        pass: true,
      },
    ],
  }
  const unit = {
    reportBytes: 2048,
    totals: { files: 3, tests: 12, passed: 12, failed: 0, skipped: 0, flakyPassedOnRetry: 1 },
    topSlowestTests: [{ rank: 1, file: 'src/a.test.ts', fullName: 'slowest case', durationMs: 1420, durationSec: 1.42, shard: 'shard-1' }],
    flakyTests: [{ file: 'src/b.test.ts', fullName: 'flaky retry case', retryCount: 1, durationMs: 200, shard: 'shard-2' }],
  }

  const green = renderFourChecksDigest({ axe, vlm: vlmSkipped, mutation, unit, generatedAt: '2026-12-27T06:00:00Z' })
  assert.equal(green.pass, true)
  assert.deepEqual(green.failedChecks, [])
  assert.match(green.markdown, /# 四项质量体检一页汇总/)
  assert.match(green.markdown, /1\. 读屏（axe）/)
  assert.match(green.markdown, /跳过≠通过/)
  assert.match(green.markdown, /slowest case/)
  assert.match(green.markdown, /flaky retry case/)

  const red = renderFourChecksDigest({
    axe,
    vlm: {
      status: 'failed',
      model: 'google/gemini-2.5-flash',
      maxCostUsd: 0.2,
      spentCostUsd: 0.0021,
      vlmCalls: 1,
      screensChecked: 1,
      credentialSource: 'GEMINI_API_KEY',
      failedScreens: [{ screen: 'canvas-crop', failedAssertions: ['A2'], summary: 'Crop bar clipped' }],
      results: [{
        screen: 'canvas-crop',
        pass: false,
        failedAssertions: ['A2'],
        assertions: { A2: { pass: false, evidence: 'Bottom bar clipped' } },
        summary: 'Crop bar clipped',
        costUsd: 0.0021,
      }],
    },
    mutation,
    unit,
  })
  assert.equal(red.pass, false)
  assert.deepEqual(red.failedChecks, ['vlm'])
  assert.match(red.markdown, /未达标项：vlm/)

  // 4 项全部跳过时绝不报 pass:true，且当单测只有套件导入失败（0 条失败用例）时也必须判红
  const allSkipped = renderFourChecksDigest({ axe: summarizeAxeScreens([]), vlm: vlmSkipped, mutation: null, unit: null })
  assert.equal(allSkipped.pass, false)
  assert.match(allSkipped.markdown, /全部 4 项均跳过/)

  const unitImportFail = renderFourChecksDigest({
    axe,
    vlm: vlmSkipped,
    mutation,
    unit: {
      reportBytes: 512,
      totals: { files: 1, tests: 0, passed: 0, failed: 0, failedSuites: 1, skipped: 0, flakyPassedOnRetry: 0 },
      topSlowestTests: [],
      flakyTests: [],
    },
  })
  assert.equal(unitImportFail.pass, false)
  assert.deepEqual(unitImportFail.failedChecks, ['unit-merge'])
})
