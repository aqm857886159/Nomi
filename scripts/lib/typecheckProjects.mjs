import { fileURLToPath } from 'node:url'

// 整库类型检查实际编译哪些 tsconfig 的唯一正本（scripts/typecheck.mjs、scripts/check-test-types.mjs、推送前门岗与合并树核验都从这里读）。
// 2026-10-09 复审：推送前选择器曾手写一份目录清单，选中的文件有一大半根本没有任何 tsc program 编译——选择范围和实际执行脱节。
export const TYPECHECK_PROJECTS = Object.freeze({
  app: 'tsconfig.app.json',
  electron: 'electron/tsconfig.json',
  electronPi: 'electron/tsconfig.pi.json',
  // 浏览器测试夹具（tests/ux/fixtures/*.tsx）：vite 直接加载、不在任何 import 图里（2026-10-18，#1231 × #1241 合并后 main 红）
  fixtures: 'tsconfig.fixtures.json',
  // check:test-types 的两份：全部测试文件 / agent-runtime 原生测试
  test: 'tsconfig.test.json',
  nativeTest: 'tests/agent-runtime/tsconfig.json',
})

export const TEST_TYPES_JOB = Object.freeze({ name: 'check:test-types', kind: 'script', script: 'scripts/check-test-types.mjs', projects: Object.freeze([TYPECHECK_PROJECTS.test, TYPECHECK_PROJECTS.nativeTest]) })
export const INCREMENTAL_DIR = fileURLToPath(new URL('../../node_modules/.cache/nomi-typecheck/ts7', import.meta.url))

/**
 * 改动里的文件会不会影响类型检查结果。不看 import 图：任何代码 / JSON 文件（含 tsconfig、package.json、棘轮基线）和锁文件都算，
 * 算上就五份全跑（全套约十几秒）。少一套「这次挑哪几份」的判据，也就没有漏挑。推送前门岗和合并树核验共用这一条。
 */
export const TYPECHECK_INPUT = /\.(?:[cm]?[jt]sx?|json)$|(?:^|\/)pnpm-lock\.yaml$/
