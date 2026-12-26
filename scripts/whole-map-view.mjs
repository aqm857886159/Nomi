// 一件事的全图怎么写给要动手的人（派工检查写进任务书末尾的就是它）。判据和三样字段的说明在 whole-map.mjs。
// 这里不解析源码：派工钩子每派一个人就跑一次。
import path from 'node:path'

export const NO_OWNER = '没有'
export const TEST_FILE = /\.(?:test|spec|node-test|e2e|testkit|testFixtures)\.[^./]+$|(?:TestUtils|TestSupport)\.[^./]+$|(?:^|\/)__tests__\//

export const ownersOf = (thing) => (thing.owner === NO_OWNER ? [] : [thing.owner, ...(thing.owner.through ?? [])])
/** 主人自己、问它的口、每一处：动了其中任何一个都算动了这件事。 */
export const membersOf = (thing) => [...ownersOf(thing), ...thing.places]

/** 设计实验室的样张不是用户看得到的界面。 */
const LAB = /(?:^|\/)(?:devlab|designLab|labs?)\//i
const IMPORT = /(?:from\s*|import\s*\(\s*|import\s+|require\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g

/** 现算：哪些测试守着、哪几屏看得到（从每一处往外找第一层界面文件）。 */
export function guardsOf(thing, { files, read }) {
  const known = new Set(files)
  const importers = new Map()
  for (const file of files) {
    if (!/\.(?:[cm]?[jt]sx?)$/.test(file)) continue
    for (const [, specifier] of String(read(file) ?? '').matchAll(IMPORT)) {
      const base = path.posix.join(path.posix.dirname(file), specifier).replace(/\.(?:js|jsx|mjs|cjs)$/, '')
      const target = [`${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.mts`, `${base}/index.ts`, `${base}/index.tsx`, base].find((candidate) => known.has(candidate))
      if (target) importers.set(target, [...(importers.get(target) ?? []), file])
    }
  }
  const home = [...new Set(membersOf(thing).map((member) => member.path))]
  // 用到最多处的测试排前面，离得最近的界面排前面：任务书里只写得下前几个。
  const guards = new Map()
  for (const file of home.flatMap((one) => importers.get(one) ?? [])) if (TEST_FILE.test(file)) guards.set(file, (guards.get(file) ?? 0) + 1)
  const screens = new Set()
  const visited = new Set(home)
  let layer = home.filter((file) => file.startsWith('src/'))
  while (layer.length) {
    const next = []
    for (const file of layer) {
      if (file.endsWith('.tsx')) { screens.add(file); continue }
      for (const user of importers.get(file) ?? []) if (!TEST_FILE.test(user) && !LAB.test(user) && !visited.has(user)) { visited.add(user); next.push(user) }
    }
    layer = next
  }
  return { tests: [...guards].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([file]) => file), screens: [...screens] }
}

const few = (files, limit) => files.slice(0, limit).map((file) => path.posix.basename(file)).join('、') + (files.length > limit ? ` 等 ${files.length} 个` : '')

/** 一件事的全部地方，按目录并一行：写进任务书的就是它。 */
export function describeThing(thing, { version, guards }) {
  const folders = new Map()
  for (const { path: file, symbol } of thing.places) {
    const folder = folders.get(path.posix.dirname(file)) ?? new Map()
    folder.set(path.posix.basename(file), [...(folder.get(path.posix.basename(file)) ?? []), symbol])
    folders.set(path.posix.dirname(file), folder)
  }
  const owner = thing.owner === NO_OWNER ? '没有主人，这几处各算各的' : `听 \`${thing.owner.path}\` 的 ${thing.owner.symbol}`
  return [
    `**${thing.name}**：${thing.places.length} 处，${owner}（图的版本 ${version}）。逐处动，或写清为什么不用动。`,
    ...[...folders].map(([folder, files]) => `- \`${folder}/\` ${[...files].map(([file, symbols]) => `${file}：${symbols.join('、')}`).join('；')}`),
    ...(guards.screens.length ? [`- 看得到它的界面：${few(guards.screens, 6)}`] : []),
    ...(guards.tests.length ? [`- 守着它的测试：${few(guards.tests, 6)}`] : []),
  ].join('\n')
}
