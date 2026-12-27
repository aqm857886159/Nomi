#!/usr/bin/env node
// 核心纯逻辑变异检查（nomi-collab#443 第 3 项）：
//   · 只针对三块核心纯逻辑（画布落点 canvasNodeLayout.ts、扣钱分桶核 vendorPriceTotals.ts、存盘同步基线核 workspaceSyncBaseline.ts）
//     外加一条 #356 类「只验选择器/存在性、不验几何边界」的弱测试对照；
//   · 采用与 StrykerJS v10 等价的 TypeScript AST 单次插桩开关（__nomiMutant）+ 单进程 Vitest 顺序回放：
//     零工作树改写（Vite load/transform 内存拦截）、零新增 npm 依赖、单 worker 零 CPU 抖动，单块耗时数秒（远低于 3 分钟上限）；
//   · 判据：弱测试对照漏抓率 >= 70%；三块核心逻辑每块漏抓率 < 30% 且单块耗时 < 180 秒；
//   · 入口只进手动全量 / 汇总脚本，绝不进 PR CI。

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import ts from 'typescript'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const CORE_MAX_MISS_RATE = 0.30
export const WEAK_MIN_MISS_RATE = 0.70
export const MAX_BLOCK_DURATION_MS = 3 * 60 * 1000
const LOOP_TICK_LIMIT = 200_000

export const DEFAULT_CORE_BLOCKS = Object.freeze([
  Object.freeze({
    id: 'canvas-layout',
    label: '画布落点与避让核',
    kind: 'core',
    target: 'electron/shared/canvas/canvasNodeLayout.ts',
    tests: Object.freeze([
      'electron/shared/canvas/canvasNodeLayout.test.ts',
      'electron/shared/canvas/exactGroupPlacement.test.ts',
    ]),
  }),
  Object.freeze({
    id: 'spend-price-totals',
    label: '扣钱分桶与换算核',
    kind: 'core',
    target: 'electron/shared/contracts/vendorPriceTotals.ts',
    tests: Object.freeze([
      'electron/shared/contracts/vendorPriceTotals.test.ts',
    ]),
  }),
  Object.freeze({
    id: 'save-sync-baseline',
    label: '存盘同步基线与并发写核',
    kind: 'core',
    target: 'electron/workspace/workspaceSyncBaseline.ts',
    tests: Object.freeze([
      'electron/workspace/workspaceSyncBaseline.test.ts',
    ]),
  }),
])

/** #356 类弱测试对照夹具：实现有完整视口裁剪防出屏数学，但弱测试只查选择器字符串与返回字段存在性，不验坐标边界。 */
export const WEAK_356_SOURCE = [
  'export type Box = { x: number; y: number; width: number; height: number }',
  'export function placeCropToolbarInViewport(anchor: Box, bar: { width: number; height: number }, viewport: { width: number; height: number }, pad = 12) {',
  '  let left = anchor.x + (anchor.width - bar.width) / 2',
  '  if (left < pad) left = pad',
  '  if (left + bar.width > viewport.width - pad) left = Math.max(pad, viewport.width - pad - bar.width)',
  '  let top = anchor.y + anchor.height + 8',
  '  let flippedAbove = false',
  '  if (top + bar.height > viewport.height - pad) {',
  '    top = anchor.y - bar.height - 8',
  '    flippedAbove = true',
  '  }',
  '  if (top < pad) top = pad',
  '  const insideViewport = left >= pad && top >= pad && left + bar.width <= viewport.width - pad && top + bar.height <= viewport.height - pad',
  '  return { actionSelector: \'[data-toolbar-action="crop"]\', left, top, flippedAbove, insideViewport }',
  '}',
].join('\n')

export const WEAK_356_TEST = [
  'import { describe, expect, it } from "vitest"',
  'import { placeCropToolbarInViewport } from "./weakCropToolbar"',
  'describe("#356 style vacuous toolbar test", () => {',
  '  it("only checks toolbar selector presence and numeric shape without asserting viewport bounds", () => {',
  '    const placed = placeCropToolbarInViewport({ x: 900, y: 700, width: 120, height: 80 }, { width: 260, height: 44 }, { width: 1000, height: 740 })',
  '    expect(placed.actionSelector).toContain(\'data-toolbar-action="crop"\')',
  '    expect(typeof placed.left).toBe("number")',
  '    expect(typeof placed.top).toBe("number")',
  '  })',
  '})',
].join('\n')

const ASSIGNMENT_KINDS = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.PlusEqualsToken,
  ts.SyntaxKind.MinusEqualsToken,
  ts.SyntaxKind.AsteriskEqualsToken,
  ts.SyntaxKind.SlashEqualsToken,
  ts.SyntaxKind.PercentEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
])

const BINARY_MUTATIONS = new Map([
  [ts.SyntaxKind.EqualsEqualsEqualsToken, [{ op: ts.SyntaxKind.ExclamationEqualsEqualsToken, text: '!==', kind: 'EqualityOperator' }]],
  [ts.SyntaxKind.ExclamationEqualsEqualsToken, [{ op: ts.SyntaxKind.EqualsEqualsEqualsToken, text: '===', kind: 'EqualityOperator' }]],
  [ts.SyntaxKind.EqualsEqualsToken, [{ op: ts.SyntaxKind.ExclamationEqualsToken, text: '!=', kind: 'EqualityOperator' }]],
  [ts.SyntaxKind.ExclamationEqualsToken, [{ op: ts.SyntaxKind.EqualsEqualsToken, text: '==', kind: 'EqualityOperator' }]],
  [ts.SyntaxKind.LessThanToken, [
    { op: ts.SyntaxKind.LessThanEqualsToken, text: '<=', kind: 'RelationalBoundary' },
    { op: ts.SyntaxKind.GreaterThanEqualsToken, text: '>=', kind: 'RelationalNegation' },
  ]],
  [ts.SyntaxKind.LessThanEqualsToken, [
    { op: ts.SyntaxKind.LessThanToken, text: '<', kind: 'RelationalBoundary' },
    { op: ts.SyntaxKind.GreaterThanToken, text: '>', kind: 'RelationalNegation' },
  ]],
  [ts.SyntaxKind.GreaterThanToken, [
    { op: ts.SyntaxKind.GreaterThanEqualsToken, text: '>=', kind: 'RelationalBoundary' },
    { op: ts.SyntaxKind.LessThanEqualsToken, text: '<=', kind: 'RelationalNegation' },
  ]],
  [ts.SyntaxKind.GreaterThanEqualsToken, [
    { op: ts.SyntaxKind.GreaterThanToken, text: '>', kind: 'RelationalBoundary' },
    { op: ts.SyntaxKind.LessThanToken, text: '<', kind: 'RelationalNegation' },
  ]],
  [ts.SyntaxKind.AmpersandAmpersandToken, [{ op: ts.SyntaxKind.BarBarToken, text: '||', kind: 'LogicalOperator' }]],
  [ts.SyntaxKind.BarBarToken, [{ op: ts.SyntaxKind.AmpersandAmpersandToken, text: '&&', kind: 'LogicalOperator' }]],
  [ts.SyntaxKind.PlusToken, [{ op: ts.SyntaxKind.MinusToken, text: '-', kind: 'ArithmeticOperator' }]],
  [ts.SyntaxKind.MinusToken, [{ op: ts.SyntaxKind.PlusToken, text: '+', kind: 'ArithmeticOperator' }]],
  [ts.SyntaxKind.AsteriskToken, [{ op: ts.SyntaxKind.SlashToken, text: '/', kind: 'ArithmeticOperator' }]],
  [ts.SyntaxKind.SlashToken, [{ op: ts.SyntaxKind.AsteriskToken, text: '*', kind: 'ArithmeticOperator' }]],
])

function isStringLikeNode(node) {
  return (
    ts.isStringLiteral(node)
    || ts.isNoSubstitutionTemplateLiteral(node)
    || ts.isTemplateExpression(node)
  )
}

function makeMutantCheckCall(id) {
  return ts.factory.createBinaryExpression(
    ts.factory.createPropertyAccessExpression(
      ts.factory.createParenthesizedExpression(
        ts.factory.createAsExpression(
          ts.factory.createIdentifier('globalThis'),
          ts.factory.createKeywordTypeNode(ts.SyntaxKind.AnyKeyword),
        ),
      ),
      '__NOMI_ACTIVE_MUTANT__',
    ),
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.factory.createNumericLiteral(id),
  )
}

function wrapMutantAlternates(originalExpr, mutatedVariants) {
  let acc = ts.factory.createParenthesizedExpression(originalExpr)
  for (let i = mutatedVariants.length - 1; i >= 0; i -= 1) {
    const { id, expr } = mutatedVariants[i]
    acc = ts.factory.createParenthesizedExpression(
      ts.factory.createConditionalExpression(
        makeMutantCheckCall(id),
        ts.factory.createToken(ts.SyntaxKind.QuestionToken),
        ts.factory.createParenthesizedExpression(expr),
        ts.factory.createToken(ts.SyntaxKind.ColonToken),
        acc,
      ),
    )
  }
  return acc
}

function wrapLoopBodyWithTick(statement) {
  const tickCall = ts.factory.createExpressionStatement(
    ts.factory.createCallExpression(ts.factory.createIdentifier('__nomiLoopTick'), undefined, []),
  )
  if (ts.isBlock(statement)) {
    return ts.factory.updateBlock(statement, [tickCall, ...statement.statements])
  }
  return ts.factory.createBlock([tickCall, statement], true)
}

/**
 * 用 TypeScript 官方 AST 对目标源码做一次性变异开关插桩，返回 `{ instrumentedCode, mutants }`。
 */
export function instrumentTypeScriptSource(sourceText, fileName = 'target.ts') {
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const mutants = []
  let nextId = 1

  const recordMutant = (node, kind, originalText, replacementText) => {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
    const id = nextId++
    mutants.push({
      id,
      kind,
      line: pos.line + 1,
      column: pos.character + 1,
      original: originalText.slice(0, 120),
      replacement: replacementText.slice(0, 120),
    })
    return id
  }

  const transformer = (context) => {
    const visitNoMutate = (node) => node

    const visit = (node) => {
      if (!node) return node
      if (
        ts.isTypeNode(node)
        || ts.isTypeAliasDeclaration(node)
        || ts.isInterfaceDeclaration(node)
        || ts.isImportDeclaration(node)
        || ts.isExportDeclaration(node)
        || ts.isEnumDeclaration(node)
      ) {
        return node
      }

      // 跳过 throw new Error(...) 里的参数变异（避免篡改错误文案而产生无意义变异）
      if (ts.isThrowStatement(node)) {
        return node
      }

      // 循环：条件与循环体正常变异，但跳过 for 的 incrementor（i += 1），并在循环体首行加死循环熔断器
      if (ts.isForStatement(node)) {
        const initializer = node.initializer ? ts.visitEachChild(node.initializer, visitNoMutate, context) : undefined
        const condition = node.condition ? ts.visitNode(node.condition, visit) : undefined
        const incrementor = node.incrementor ? ts.visitEachChild(node.incrementor, visitNoMutate, context) : undefined
        const body = wrapLoopBodyWithTick(ts.visitNode(node.statement, visit))
        return ts.factory.updateForStatement(node, initializer, condition, incrementor, body)
      }
      if (ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) {
        const visited = ts.visitEachChild(node, visit, context)
        if (ts.isWhileStatement(visited)) {
          return ts.factory.updateWhileStatement(visited, visited.expression, wrapLoopBodyWithTick(visited.statement))
        }
        if (ts.isDoStatement(visited)) {
          return ts.factory.updateDoStatement(visited, wrapLoopBodyWithTick(visited.statement), visited.expression)
        }
        if (ts.isForOfStatement(visited)) {
          return ts.factory.updateForOfStatement(visited, visited.awaitModifier, visited.initializer, visited.expression, wrapLoopBodyWithTick(visited.statement))
        }
        if (ts.isForInStatement(visited)) {
          return ts.factory.updateForInStatement(visited, visited.initializer, visited.expression, wrapLoopBodyWithTick(visited.statement))
        }
      }

      // 赋值语句左侧绝不变异
      if (ts.isBinaryExpression(node) && ASSIGNMENT_KINDS.has(node.operatorToken.kind)) {
        const right = ts.visitNode(node.right, visit)
        return ts.factory.updateBinaryExpression(node, node.left, node.operatorToken, right)
      }

      if (ts.isBinaryExpression(node)) {
        const specs = BINARY_MUTATIONS.get(node.operatorToken.kind)
        const skipStringPlus = node.operatorToken.kind === ts.SyntaxKind.PlusToken
          && (isStringLikeNode(node.left) || isStringLikeNode(node.right))
        const left = ts.visitNode(node.left, visit)
        const right = ts.visitNode(node.right, visit)
        const updated = ts.factory.updateBinaryExpression(node, left, node.operatorToken, right)
        if (!specs || skipStringPlus) return updated

        const origOpText = node.operatorToken.getText(sourceFile)
        const origSnippet = node.getText(sourceFile).replace(/\s+/g, ' ')
        const variants = specs.map((spec) => {
          const id = recordMutant(node, spec.kind, origSnippet, `${origOpText} -> ${spec.text}`)
          return {
            id,
            expr: ts.factory.createBinaryExpression(left, ts.factory.createToken(spec.op), right),
          }
        })
        return wrapMutantAlternates(updated, variants)
      }

      if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
        const operand = ts.visitNode(node.operand, visit)
        const updated = ts.factory.updatePrefixUnaryExpression(node, operand)
        const origSnippet = node.getText(sourceFile).replace(/\s+/g, ' ')
        const id = recordMutant(node, 'UnaryNegation', origSnippet, 'remove !')
        return wrapMutantAlternates(updated, [{ id, expr: operand }])
      }

      if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) {
        const parent = node.parent
        if (parent && (ts.isLiteralTypeNode(parent) || ts.isPropertyAssignment(parent) && parent.name === node)) {
          return node
        }
        const isTrue = node.kind === ts.SyntaxKind.TrueKeyword
        const id = recordMutant(node, 'BooleanLiteral', isTrue ? 'true' : 'false', isTrue ? 'false' : 'true')
        return wrapMutantAlternates(
          isTrue ? ts.factory.createTrue() : ts.factory.createFalse(),
          [{ id, expr: isTrue ? ts.factory.createFalse() : ts.factory.createTrue() }],
        )
      }

      return ts.visitEachChild(node, visit, context)
    }

    return (rootNode) => ts.visitNode(rootNode, visit)
  }

  const transformed = ts.transform(sourceFile, [transformer])
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed })
  const printed = printer.printFile(transformed.transformed[0])
  transformed.dispose()

  const prelude = [
    `function __nomiLoopTick(): void {`,
    `  const g = globalThis as any;`,
    `  g.__NOMI_LOOP_TICKS__ = (g.__NOMI_LOOP_TICKS__ || 0) + 1;`,
    `  if (g.__NOMI_LOOP_TICKS__ > ${LOOP_TICK_LIMIT}) throw new Error("NOMI_MUTANT_LOOP_LIMIT");`,
    `}`,
  ].join('\n')

  return {
    instrumentedCode: `${prelude}\n${printed}`,
    mutants,
  }
}

/**
 * 把目标测试文件的非 import 顶层语句包进 `for (const __mId of [0, 1, ..., N])` 的 Vitest describe 套壳里，
 * 使 1 次 Vitest 进程即可顺序跑完基线（0）与全部变异体（1..N）。
 */
export function wrapTestSourceForMutantIds(testSourceText, mutantIds, fileName = 'target.test.ts') {
  const sf = ts.createSourceFile(fileName, testSourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const importChunks = []
  const bodyChunks = []
  for (const stmt of sf.statements) {
    const chunk = testSourceText.slice(stmt.getFullStart(), stmt.getEnd())
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier) && stmt.moduleSpecifier.text === 'vitest') {
      const clause = stmt.importClause
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        const rewritten = clause.namedBindings.elements.map((el) => {
          const imported = (el.propertyName ?? el.name).text
          const local = el.name.text
          if (el.isTypeOnly) return `type ${el.propertyName ? `${imported} as ${local}` : local}`
          if (local === 'it') return `${imported} as __nomiOrigIt`
          if (local === 'test') return `${imported} as __nomiOrigTest`
          return el.propertyName ? `${imported} as ${local}` : local
        })
        importChunks.push(`import { ${rewritten.join(', ')} } from "vitest";`)
        continue
      }
    }
    if (ts.isImportDeclaration(stmt)) importChunks.push(chunk)
    else bodyChunks.push(chunk)
  }
  return [
    `import { beforeAll as __nomiBeforeAll, beforeEach as __nomiBeforeEach, describe as __nomiDescribe, it as __nomiFallbackIt, test as __nomiFallbackTest } from "vitest";`,
    ...importChunks,
    `const __nomiRawIt = typeof __nomiOrigIt !== "undefined" ? __nomiOrigIt : __nomiFallbackIt;`,
    `const __nomiRawTest = typeof __nomiOrigTest !== "undefined" ? __nomiOrigTest : __nomiFallbackTest;`,
    `for (const __nomiId of ${JSON.stringify([0, ...mutantIds])}) {`,
    `  (globalThis as any).__NOMI_ACTIVE_MUTANT__ = __nomiId;`,
    `  (globalThis as any).__NOMI_LOOP_TICKS__ = 0;`,
    `  const __nomiGuard = (fn: any) => fn && (async (...args: any[]) => {`,
    `    const g = globalThis as any;`,
    `    g.__NOMI_ACTIVE_MUTANT__ = __nomiId;`,
    `    g.__NOMI_LOOP_TICKS__ = 0;`,
    `    g.__NOMI_KILLED__ = g.__NOMI_KILLED__ || new Set();`,
    `    if (__nomiId > 0 && g.__NOMI_KILLED__.has(__nomiId)) return;`,
    `    try {`,
    `      return await fn(...args);`,
    `    } catch (err) {`,
    `      if (__nomiId > 0) g.__NOMI_KILLED__.add(__nomiId);`,
    `      throw err;`,
    `    }`,
    `  });`,
    `  const it: any = Object.assign((name: any, fn: any, timeout?: any) => __nomiRawIt(name, __nomiGuard(fn), timeout), __nomiRawIt);`,
    `  const test: any = Object.assign((name: any, fn: any, timeout?: any) => __nomiRawTest(name, __nomiGuard(fn), timeout), __nomiRawTest);`,
    `  void it; void test;`,
    `  __nomiDescribe("__nomi_mutant_" + __nomiId + "__", () => {`,
    `    __nomiBeforeAll(() => { (globalThis as any).__NOMI_ACTIVE_MUTANT__ = __nomiId; (globalThis as any).__NOMI_LOOP_TICKS__ = 0; });`,
    `    __nomiBeforeEach(() => { (globalThis as any).__NOMI_ACTIVE_MUTANT__ = __nomiId; (globalThis as any).__NOMI_LOOP_TICKS__ = 0; });`,
    ...bodyChunks,
    `  });`,
    `}`,
  ].join('\n')
}

/** Vitest Reporter：当 `NOMI_MUTATION_RESULT_FILE` 存在时，按 `__nomi_mutant_<id>__` 汇总每个变异体是否被杀掉。 */
export default class MutationResultReporter {
  onTestRunEnd(testModules) {
    const outFile = process.env.NOMI_MUTATION_RESULT_FILE
    if (!outFile) return
    const perMutant = {}
    for (const mod of testModules ?? []) {
      for (const tc of mod.children?.allTests?.() ?? []) {
        const fullName = String(tc.fullName ?? '')
        const match = fullName.match(/__nomi_mutant_(\d+)__/)
        if (!match) continue
        const id = Number(match[1])
        const state = String(tc.result?.()?.state ?? 'unknown')
        perMutant[id] ??= { total: 0, failed: 0, passed: 0 }
        perMutant[id].total += 1
        if (state === 'failed') perMutant[id].failed += 1
        else if (state === 'passed') perMutant[id].passed += 1
      }
    }
    fs.writeFileSync(outFile, JSON.stringify({ perMutant }))
  }
}

/** 执行单个模块的变异测试，返回详细命中 / 存活统计与耗时。 */
export function runMutationBlock({
  id,
  label,
  kind = 'core',
  targetPath,
  testPaths,
  cwd = repoRoot,
} = {}) {
  const startedAt = Date.now()
  const rawTarget = path.resolve(cwd, targetPath)
  if (!fs.existsSync(rawTarget)) throw new Error(`变异目标文件不存在：${rawTarget}`)
  const absTarget = fs.realpathSync(rawTarget).replaceAll('\\', '/')
  const absTests = testPaths
    .map((p) => path.resolve(cwd, p))
    .filter((p) => fs.existsSync(p))
    .map((p) => fs.realpathSync(p).replaceAll('\\', '/'))
  if (absTests.length === 0) throw new Error(`变异目标 ${id} 没有找到任何单测文件`)

  const rawSource = fs.readFileSync(absTarget, 'utf8')
  const { instrumentedCode, mutants } = instrumentTypeScriptSource(rawSource, absTarget)
  if (mutants.length === 0) throw new Error(`变异目标 ${id} 未生成任何可执行变异算子`)

  const mutantIds = mutants.map((m) => m.id)
  const wrappedTests = Object.fromEntries(
    absTests.map((tPath) => [tPath, wrapTestSourceForMutantIds(fs.readFileSync(tPath, 'utf8'), mutantIds, tPath)]),
  )

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `nomi-mutation-${id}-`))
  const payloadFile = path.join(tmpDir, 'mutation-payload.json')
  const setupFile = path.join(tmpDir, 'vitest.mutation.setup.mjs')
  const configFile = path.join(tmpDir, 'vitest.mutation.config.mjs')
  const resultFile = path.join(tmpDir, 'mutation-result.json')

  try {
    fs.writeFileSync(payloadFile, JSON.stringify({ absTarget, instrumentedCode, wrappedTests }))
    fs.writeFileSync(setupFile, [
      'try {',
      '  const mod = await import("fast-check")',
      '  const fc = mod.default ?? mod',
      '  fc?.configureGlobal?.({ endOnFailure: true })',
      '} catch {}',
    ].join('\n'))
    fs.writeFileSync(configFile, [
      'import fs from "node:fs"',
      `const payload = JSON.parse(fs.readFileSync(${JSON.stringify(payloadFile)}, "utf8"))`,
      'const norm = (p) => String(p).split("?")[0].replaceAll("\\\\", "/")',
      'export default {',
      '  plugins: [{',
      '    name: "nomi-mutation-virtual-loader",',
      '    enforce: "pre",',
      '    load(id) {',
      '      const clean = norm(id)',
      '      if (clean === payload.absTarget) return payload.instrumentedCode',
      '      if (Object.prototype.hasOwnProperty.call(payload.wrappedTests, clean)) return payload.wrappedTests[clean]',
      '      return null',
      '    },',
      '  }],',
      '  test: {',
      `    include: ${JSON.stringify(absTests)},`,
      `    setupFiles: [${JSON.stringify(setupFile)}],`,
      '    environment: "node",',
      '    pool: "forks",',
      '    maxWorkers: 1,',
      '    isolate: false,',
      '    testTimeout: 10000,',
      '    sequence: { concurrent: false },',
      '  },',
      '}',
    ].join('\n'))

    const vitestCli = path.join(repoRoot, 'node_modules', 'vitest', 'vitest.mjs')
    const selfReporter = fileURLToPath(import.meta.url)
    const run = spawnSync(
      process.execPath,
      [
        vitestCli,
        'run',
        '--config',
        configFile,
        `--reporter=${selfReporter}`,
        ...absTests,
      ],
      {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, NOMI_MUTATION_RESULT_FILE: resultFile },
        maxBuffer: 64 * 1024 * 1024,
      },
    )

    if (!fs.existsSync(resultFile)) {
      throw new Error(`Vitest 变异运行未产出结果（block=${id}, exit=${run.status}）：${(run.stderr || run.stdout || '').slice(0, 600)}`)
    }

    const { perMutant } = JSON.parse(fs.readFileSync(resultFile, 'utf8'))
    const baseline = perMutant[0] ?? perMutant['0']
    if (!baseline || baseline.total === 0 || baseline.failed > 0) {
      throw new Error(`变异基线（未改坏的原代码）单测未通过（block=${id}）：${JSON.stringify(baseline)}`)
    }

    const killed = []
    const survived = []
    for (const mutant of mutants) {
      const outcome = perMutant[mutant.id] ?? perMutant[String(mutant.id)]
      if (outcome && outcome.failed > 0) killed.push(mutant)
      else survived.push(mutant)
    }

    const durationMs = Date.now() - startedAt
    const total = mutants.length
    const missRate = Number((survived.length / total).toFixed(4))
    const killRate = Number((killed.length / total).toFixed(4))
    const withinTimeBudget = durationMs < MAX_BLOCK_DURATION_MS
    const pass = kind === 'weak-control'
      ? missRate >= WEAK_MIN_MISS_RATE && withinTimeBudget
      : missRate < CORE_MAX_MISS_RATE && withinTimeBudget

    return {
      id,
      label: label ?? id,
      kind,
      target: path.relative(repoRoot, absTarget).replaceAll('\\', '/'),
      tests: absTests.map((t) => path.relative(repoRoot, t).replaceAll('\\', '/')),
      durationMs,
      durationSec: Number((durationMs / 1000).toFixed(2)),
      withinTimeBudget,
      totalMutants: total,
      killedCount: killed.length,
      survivedCount: survived.length,
      killRate,
      missRate,
      pass,
      survivedMutants: survived.slice(0, 40),
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

/** 运行内置 #356 弱测试对照块（在临时目录落盘，不污染工作树）。 */
export function runWeak356ControlBlock() {
  const scratchBase = path.join(repoRoot, '.tmp')
  fs.mkdirSync(scratchBase, { recursive: true })
  const tmpDir = fs.mkdtempSync(path.join(scratchBase, 'nomi-weak356-control-'))
  try {
    const srcFile = path.join(tmpDir, 'weakCropToolbar.ts')
    const testFile = path.join(tmpDir, 'weakCropToolbar.test.ts')
    fs.writeFileSync(srcFile, WEAK_356_SOURCE)
    fs.writeFileSync(testFile, WEAK_356_TEST)
    const res = runMutationBlock({
      id: 'weak-control-356',
      label: '#356 类弱测试对照（只查选择器与形状、不验视口边界）',
      kind: 'weak-control',
      targetPath: srcFile,
      testPaths: [testFile],
      cwd: repoRoot,
    })
    return {
      ...res,
      target: 'fixture:#356-vacuous-crop-toolbar',
      tests: ['fixture:#356-vacuous-crop-toolbar.test.ts'],
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

export function runAllMutationChecks({ onlyIds = null, includeWeakControl = true } = {}) {
  const selected = onlyIds
    ? DEFAULT_CORE_BLOCKS.filter((b) => onlyIds.includes(b.id))
    : [...DEFAULT_CORE_BLOCKS]
  const blocks = selected.map((block) =>
    runMutationBlock({
      id: block.id,
      label: block.label,
      kind: block.kind,
      targetPath: block.target,
      testPaths: [...block.tests],
    }),
  )
  if (includeWeakControl && (!onlyIds || onlyIds.includes('weak-control-356'))) {
    blocks.push(runWeak356ControlBlock())
  }
  const pass = blocks.every((b) => b.pass)
  return {
    schemaVersion: 1,
    thresholds: {
      coreMaxMissRate: CORE_MAX_MISS_RATE,
      weakMinMissRate: WEAK_MIN_MISS_RATE,
      maxBlockDurationSec: MAX_BLOCK_DURATION_MS / 1000,
    },
    pass,
    blocks,
  }
}

export function formatMutationMarkdown(report) {
  const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
  if (!report || !Array.isArray(report.blocks) || report.blocks.length === 0) {
    return [
      '## 3. 故意改坏（核心纯逻辑变异检查）',
      '',
      '- 状态：⏭️ 跳过（本轮未运行变异检查；跳过 ≠ 通过）',
      '',
    ].join('\n')
  }
  const verdict = report.pass
    ? `✅ 通过（核心块漏抓率均 < ${(CORE_MAX_MISS_RATE * 100).toFixed(0)}%，#356 弱测试对照漏抓率 >= ${(WEAK_MIN_MISS_RATE * 100).toFixed(0)}%，单块均 < 3 分钟）`
    : '❌ 未通过（存在核心块漏抓率 >= 30%、弱测试对照未识出或单块超时）'
  const lines = [
    '## 3. 故意改坏（核心纯逻辑变异检查）',
    '',
    `- 结论：${verdict}`,
    '',
    '| 模块 | 类型 | 变异总数 | 抓出 | 漏抓 | 漏抓率 | 耗时 | 判定 |',
    '|---|---|---:|---:|---:|---:|---:|---|',
    ...report.blocks.map((b) => {
      const pct = `${(b.missRate * 100).toFixed(1)}%`
      const rule = b.kind === 'weak-control' ? '对照需 ≥70%' : '核心需 <30%'
      return `| ${cell(b.label)} (\`${cell(b.target)}\`) | ${rule} | ${b.totalMutants} | ${b.killedCount} | ${b.survivedCount} | ${pct} | ${b.durationSec.toFixed(1)}s | ${b.pass ? '✅ 达标' : '❌ 未达标'} |`
    }),
    '',
  ]
  for (const b of report.blocks.filter((item) => item.kind === 'core' && item.survivedMutants?.length > 0)) {
    lines.push(
      `<details><summary>${cell(b.label)} 剩余漏抓明细（前 ${Math.min(10, b.survivedMutants.length)} 条）</summary>`,
      '',
      ...b.survivedMutants.slice(0, 10).map((m) => `- \`${b.target}:${m.line}:${m.column}\` [${m.kind}] \`${m.original}\` → \`${m.replacement}\``),
      '',
      '</details>',
      '',
    )
  }
  return lines.join('\n')
}

function main() {
  const { values } = parseArgs({
    options: {
      only: { type: 'string' },
      out: { type: 'string', default: 'artifacts/experience-full-run/mutation-report.json' },
      markdown: { type: 'string', default: 'artifacts/experience-full-run/mutation-report.md' },
    },
  })
  const onlyIds = values.only ? values.only.split(',').map((s) => s.trim()).filter(Boolean) : null
  const report = runAllMutationChecks({ onlyIds })
  const outPath = path.resolve(values.out)
  const mdPath = path.resolve(values.markdown)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.mkdirSync(path.dirname(mdPath), { recursive: true })
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`)
  const md = formatMutationMarkdown(report)
  fs.writeFileSync(mdPath, md)
  process.stdout.write(md)
  if (!report.pass) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
