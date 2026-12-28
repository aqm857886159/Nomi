import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CORE_MAX_MISS_RATE,
  MAX_BLOCK_DURATION_MS,
  WEAK_356_SOURCE,
  WEAK_MIN_MISS_RATE,
  formatMutationMarkdown,
  instrumentTypeScriptSource,
  runMutationBlock,
  runWeak356ControlBlock,
} from './mutation-check.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('TypeScript AST 插桩：生成核心关系/等值/逻辑/算术/布尔算子，跳过 TS 类型声明与 throw 错误文本', () => {
  const sample = [
    'export type Flag = true | false',
    'export function check(a: number, b: number, ok = true): boolean {',
    '  if (!ok) throw new Error("bad" + "msg")',
    '  return a < b && a + 1 === b',
    '}',
  ].join('\n')
  const { instrumentedCode, mutants } = instrumentTypeScriptSource(sample, 'sample.ts')
  assert.ok(mutants.length >= 5)
  assert.ok(mutants.some((m) => m.kind === 'RelationalBoundary'))
  assert.ok(mutants.some((m) => m.kind === 'EqualityOperator'))
  assert.ok(mutants.some((m) => m.kind === 'LogicalOperator'))
  assert.ok(mutants.some((m) => m.kind === 'ArithmeticOperator'))
  assert.ok(mutants.some((m) => m.kind === 'UnaryNegation'))
  assert.ok(!mutants.some((m) => m.original.includes('"bad"')))
  assert.match(instrumentedCode, /__NOMI_ACTIVE_MUTANT__/)
})

test('变异量具红绿对照：#356 类弱测试漏抓率 >= 70%；补上真边界断言或跑核心块后漏抓率 < 30% 且单块 < 3 分钟', () => {
  // 1. 弱测试对照（模拟 #356 只查选择器存在性、不验视口坐标边界）：漏抓率必须 >= 70%
  const weak = runWeak356ControlBlock()
  assert.ok(
    weak.missRate >= WEAK_MIN_MISS_RATE,
    `期望 #356 类弱测试漏抓率 >= 70%，实际 ${(weak.missRate * 100).toFixed(1)}%`,
  )
  assert.ok(weak.durationMs < MAX_BLOCK_DURATION_MS)
  assert.equal(weak.pass, true)

  // 2. 同一份浮条代码配上真实几何边界单测后：漏抓率骤降到 < 30%
  const scratchBase = path.join(repoRoot, '.tmp')
  fs.mkdirSync(scratchBase, { recursive: true })
  const tmpDir = fs.mkdtempSync(path.join(scratchBase, 'nomi-strong356-test-'))
  try {
    const srcFile = path.join(tmpDir, 'weakCropToolbar.ts')
    const strongTestFile = path.join(tmpDir, 'strongCropToolbar.test.ts')
    fs.writeFileSync(srcFile, WEAK_356_SOURCE)
    fs.writeFileSync(strongTestFile, [
      'import { describe, expect, it } from "vitest"',
      'import { placeCropToolbarInViewport } from "./weakCropToolbar"',
      'describe("strong viewport geometry assertions", () => {',
      '  it("centers below anchor with default pad=12 when inside viewport", () => {',
      '    const r = placeCropToolbarInViewport({ x: 200, y: 100, width: 100, height: 50 }, { width: 200, height: 40 }, { width: 800, height: 600 })',
      '    expect(r).toEqual({ actionSelector: \'[data-toolbar-action="crop"]\', left: 150, top: 158, flippedAbove: false, insideViewport: true })',
      '  })',
      '  it("clamps left/right to pad and flips above only when bottom strictly exceeds viewport.height - pad", () => {',
      '    const leftClamp = placeCropToolbarInViewport({ x: 0, y: 100, width: 20, height: 40 }, { width: 200, height: 40 }, { width: 800, height: 600 }, 12)',
      '    expect(leftClamp.left).toBe(12)',
      '    expect(leftClamp.insideViewport).toBe(true)',
      '    const exactBottomFit = placeCropToolbarInViewport({ x: 200, y: 500, width: 100, height: 40 }, { width: 200, height: 40 }, { width: 800, height: 600 }, 12)',
      '    expect(exactBottomFit).toMatchObject({ top: 548, flippedAbove: false, insideViewport: true })',
      '    const exactRightFit = placeCropToolbarInViewport({ x: 588, y: 100, width: 200, height: 40 }, { width: 200, height: 40 }, { width: 800, height: 600 }, 12)',
      '    expect(exactRightFit).toMatchObject({ left: 588, insideViewport: true })',
      '    const rightBottom = placeCropToolbarInViewport({ x: 750, y: 501, width: 40, height: 40 }, { width: 200, height: 40 }, { width: 800, height: 600 }, 12)',
      '    expect(rightBottom).toMatchObject({ left: 588, top: 453, flippedAbove: true, insideViewport: true })',
      '  })',
      '  it("clamps top to pad and checks horizontal vs vertical overflow independently", () => {',
      '    const topClampOnly = placeCropToolbarInViewport({ x: 200, y: 550, width: 100, height: 40 }, { width: 200, height: 560 }, { width: 800, height: 600 }, 12)',
      '    expect(topClampOnly).toMatchObject({ top: 12, flippedAbove: true, insideViewport: true })',
      '    const tooWideOnly = placeCropToolbarInViewport({ x: 0, y: 100, width: 20, height: 20 }, { width: 780, height: 40 }, { width: 800, height: 600 }, 12)',
      '    expect(tooWideOnly).toMatchObject({ left: 12, insideViewport: false })',
      '    const tooTallOnly = placeCropToolbarInViewport({ x: 100, y: 10, width: 20, height: 20 }, { width: 100, height: 580 }, { width: 800, height: 600 }, 12)',
      '    expect(tooTallOnly).toMatchObject({ top: 12, insideViewport: false })',
      '  })',
      '})',
    ].join('\n'))

    const strong = runMutationBlock({
      id: 'strong-control-356',
      label: '补强边界断言后的浮条',
      kind: 'core',
      targetPath: srcFile,
      testPaths: [strongTestFile],
      cwd: repoRoot,
    })
    assert.ok(
      strong.missRate < CORE_MAX_MISS_RATE,
      `期望补强后漏抓率 < 30%，实际 ${(strong.missRate * 100).toFixed(1)}%`,
    )
    assert.ok(strong.durationMs < MAX_BLOCK_DURATION_MS)
    assert.equal(strong.pass, true)

    // 3. 真实核心块抽检（扣钱分桶核 vendorPriceTotals.ts）：漏抓率 < 30% 且 < 3 分钟
    const spendCore = runMutationBlock({
      id: 'spend-price-totals',
      label: '扣钱分桶核',
      kind: 'core',
      targetPath: 'electron/shared/contracts/vendorPriceTotals.ts',
      testPaths: ['electron/shared/contracts/vendorPriceTotals.test.ts'],
      cwd: repoRoot,
    })
    assert.ok(
      spendCore.missRate < CORE_MAX_MISS_RATE,
      `期望扣钱核心块漏抓率 < 30%，实际 ${(spendCore.missRate * 100).toFixed(1)}%`,
    )
    assert.ok(spendCore.durationMs < MAX_BLOCK_DURATION_MS)
    assert.equal(spendCore.pass, true)

    const md = formatMutationMarkdown({ pass: true, blocks: [spendCore, weak] })
    assert.match(md, /扣钱分桶核/)
    assert.match(md, /对照需 ≥70%/)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
