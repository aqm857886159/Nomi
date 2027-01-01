/**
 * 仓库测试车道的唯一正本：什么算测试文件、归谁跑、没人认领怎么红，都只在这里。
 * `vitest.config.ts`（include 与孤儿自检）和 `scripts/test-focused.mjs`（快检选测）只来问，不自己猜。
 *
 * @typedef {{ root?: string, dir?: string, suffix: string }} LaneRule
 * @typedef {LaneRule & { script: string, why: string }} OtherLaneRule
 */

/**
 * 默认 vitest 车道认领哪些文件——include 与「孤儿自检」读同一份，不写第二份。
 * 用「目录 + 后缀」而不是 glob 字符串，是为了自检不需要 glob 引擎（也不必新增依赖）；
 * `vitest.config.ts` 的 `include` 由它机械生成。
 * @type {readonly LaneRule[]}
 */
export const VITEST_LANE = Object.freeze([
  ...['electron', 'src'].flatMap((root) => [{ root, suffix: '.test.ts' }, { root, suffix: '.test.tsx' }]),
  { root: 'evals', suffix: '.test.ts' },
  { root: 'evals', suffix: '.test.mjs' },
  { root: 'scripts', suffix: '.test.mjs' },
  { root: 'scripts', suffix: '.test.ts' },
  { root: 'tests', suffix: '.test.mjs' },
  { root: 'worker', suffix: '.test.ts' },
])

/**
 * 不在默认车道、但**确有人跑**的测试样式文件。每条必须写明 runner（package.json 的 script 名），
 * 单测 scripts/vitest-lanes.structure.test.ts 会核对这个 script 真的存在——「登记了却没人跑」同样过不了。
 * 新增一种测试样式文件，要么加进 VITEST_LANE，要么在这里认领；两处都没有 → vitest 起不来。
 * @type {readonly OtherLaneRule[]}
 */
export const OTHER_LANES = Object.freeze([
  { suffix: '.realMedia.test.ts', script: 'test:real-media', why: '真素材腿，缺素材硬红，不进默认车道' },
  { dir: 'tests/agent-runtime', suffix: '.test.mts', script: 'test:agent-runtime', why: 'tsc 编译后 node --test' },
  { dir: 'scripts/packaging', suffix: '.test.cjs', script: 'test:packaging', why: 'node 直跑的打包断言' },
  { dir: 'tests/ux/design-lab', suffix: '.spec.mjs', script: 'ci:design-lab', why: 'Playwright 画面对照与短末行' },
  { dir: 'tests/ux', suffix: '.spec.ts', script: 'test:toast-layout', why: '真浏览器几何断言，tsx --test，故意不混进无浏览器的 vitest' },
])

/**
 * 判断一条车道规则是否认领给定仓库相对路径。
 * @param {LaneRule} rule
 * @param {string} file
 * @returns {boolean}
 */
export function ruleClaims(rule, file) {
  if (!file.endsWith(rule.suffix)) return false
  if (rule.dir !== undefined) return file.startsWith(`${rule.dir}/`) && !file.slice(rule.dir.length + 1).includes('/')
  if (rule.root !== undefined) return file.startsWith(`${rule.root}/`)
  return true
}

/**
 * 长得像测试的文件。`.node-test.*` 不在内，它由 `test:node-suites` 收。
 * @param {string} file
 * @returns {boolean}
 */
export function isTestStyleFile(file) {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)
}

/**
 * 认领这份文件的专用车道；归默认 Vitest 车道的、没人认领的都是 undefined。
 * @param {string} file
 * @returns {OtherLaneRule | undefined}
 */
export function otherLaneOf(file) {
  return OTHER_LANES.find((rule) => ruleClaims(rule, file))
}

/**
 * 是否由默认 Vitest 车道认领（在 VITEST_LANE 内且不属于 OTHER_LANES 专用车道）。
 * @param {string} file
 * @returns {boolean}
 */
export function isDefaultVitestFile(file) {
  return VITEST_LANE.some((rule) => ruleClaims(rule, file)) && !otherLaneOf(file)
}

/**
 * 没有任何车道认领的测试样式文件 = 静静躺着不跑的测试。
 * @param {readonly string[]} files
 * @returns {string[]}
 */
export function findOrphanTests(files) {
  return files.filter((file) => isTestStyleFile(file) && !isDefaultVitestFile(file) && !otherLaneOf(file))
}

/**
 * 有孤儿就红：写了测试却没人跑，比没写更糟（看起来有覆盖）。
 * @param {readonly string[]} files
 */
export function assertTestsClaimed(files) {
  const orphans = findOrphanTests(files)
  if (orphans.length === 0) return
  throw new Error(
    `以下测试文件没有任何车道认领，会静静躺着不跑：\n  ${orphans.join('\n  ')}\n`
      + '改 scripts/lib/testLanes.mjs：放进 VITEST_LANE，或在 OTHER_LANES 登记 runner。',
  )
}
