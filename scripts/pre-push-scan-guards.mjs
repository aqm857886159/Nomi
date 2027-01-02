// 结构测试由文件名和默认 Vitest 车道决定，测试本身加入仓库就会在下次推送运行。
import { gitPaths } from './lib/gitPaths.mjs'
import { isDefaultVitestFile } from './lib/testLanes.mjs'

export const SCAN_GUARDS_GATE = 'test:scan-guards'
export const VITEST_ENTRY = 'node_modules/vitest/vitest.mjs'

export function structureTests(tracked = gitPaths(['ls-files', '--', '*.structure.test.*'], { cwd: new URL('../', import.meta.url) })) {
  return tracked.filter((file) => /\.structure\.test\.\w+$/.test(file) && isDefaultVitestFile(file))
}

/** 批量跑红了：失败输出只回放最后几行，会只剩最后一个红的；这里把所有红的守卫测试文件点名，并给出只重跑它们的命令（放在输出末尾，回放时一定看得到）。 */
export function failedGuardSummary(output, ran) {
  const lines = String(output).split('\n').filter((line) => line.includes('FAIL'))
  const failed = ran.filter((file) => lines.some((line) => line.includes(file)))
  if (failed.length === 0) return '[pre-push] 批量守卫红了，但输出里没认出是哪几个（看上面的 FAIL 行）'
  return [`[pre-push] 红的守卫测试 ${failed.length} 个：`, ...failed.map((file) => `  ${file}`), `只重跑它们：node node_modules/vitest/vitest.mjs run ${failed.join(' ')}`].join('\n')
}
