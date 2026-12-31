// Work from Vite's resolved module ids. A registry module is the smallest safe
// entry point, including states that come through the same shared factory.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import timings from './tile-duration-ms.json' with { type: 'json' }

// 一改就可能每一格都变的文件。package.json 只在 scripts 以外变了才算（localRelative.mjs 的 changedInputs）。
const GLOBAL_INPUTS = [
  /^public\//,
  /^src\/(?:styles|theme)\//,
  /^src\/design\/tokens\./,
  /^src\/.*\.(?:css|woff2?|ttf|otf)$/i,
  /^design-lab\.html$/,
  /^(?:vite|tailwind|postcss)\.config\./,
  /^tsconfig(?:\.app|\.base)?\.json$/,
  /^(?:pnpm-lock\.yaml|package\.json)$/,
  /^scripts\/build-tailwind\./,
  /^tests\/ux\/design-lab\/(?:vite\.lab\.config|labStates|labPage)\./,
]

// 再加画面会读到的其余文件。这段时间里没动过它们，就不用打包、不用拍。具体影响哪几格由打包出来的真实依赖图算；
// 图里有哪个文件这里没认领，对照当场点名判红（unclaimedInputs），所以漏一处不会变成「没比所以没变」。
const PICTURE_INPUTS = [
  ...GLOBAL_INPUTS,
  /^tests\/ux\/(?:design-lab|fixtures\/b3-refs)\//,
  /^(?:src|electron\/(?:shared|catalog))\/(?!.*\.md$)/,
  /^electron\/(?:assets\/mediaTypes|connectors\/(?:referenceSearch|__fixtures__\/[^/]+)|desktopLocale|desktopStrings|jsonUtils)\.(?:ts|json)$/,
  /^electron\/productionRun\/(?:budgetLedger|productionPolicyReadiness|productionRunTypes)\.ts$/,
  /^evals\/director\/(?:cardSchema\.ts|cards\/all\.json|s1OraclePlans\.ts)$/,
  // 随包带的图、片子和声音，样张页拿的就是这几份真文件。不逐个文件夹点名：点名的那次漏了示例片，每天那遍比图和主干全开连红两天。
  /^resources\/(?!.*\.md$)/,
  // 界面直接把这几类文档的正文印出来。
  /^docs\/release-notes\/v[^/]+\.(?:md|showcase\.json)$/,
  /^agent-skills\/nomi-add-model\/SKILL\.md$/,
]

export const isLabPictureInput = file => PICTURE_INPUTS.some(pattern => pattern.test(file))

const fileName = id => id.replaceAll('\\', '/').split('?')[0]

export function tilesByFile(modules, states, styleInputs = []) {
  const all = new Set()
  const owners = new Map()
  const bundled = new Set(Object.keys(modules).map(fileName))
  for (const [source, names] of Object.entries(states)) {
    if (!names.length) continue
    if (!Object.hasOwn(modules, source)) throw new Error(`Lab registry missing from build: ${source}`)
    for (const name of names) {
      if (all.has(name)) throw new Error(`Duplicate lab tile: ${name}`)
      all.add(name)
    }
    const queue = [source], seen = new Set()
    while (queue.length) {
      const id = queue.pop()
      if (seen.has(id)) continue
      seen.add(id)
      const file = fileName(id)
      const touched = owners.get(file) ?? new Set()
      for (const name of names) touched.add(name)
      owners.set(file, touched)
      queue.push(...(modules[id] ?? []))
    }
  }
  if (!all.size) throw new Error('Empty lab registry')
  return { all, owners, bundled, styles: new Set(styleInputs.map(fileName)) }
}

// 一个文件改了会碰到哪几格。The lab shell and global assets can change pixels outside any registry.
function tilesOf(file, side) {
  const common = GLOBAL_INPUTS.some(pattern => pattern.test(file)) || side.styles.has(file) || (side.bundled.has(file) && !side.owners.has(file))
  return common ? side.all : side.owners.get(file) ?? []
}

/** 每一格最可能是哪几份请求改的，最多三份，带上凭的是哪个文件。碰得最专的排前面：只牵动几格的文件，比每一格都用到的文件更可能是原因。 */
export function touchedBy(tiles, merges, base, head) {
  const found = new Map(tiles.map(tile => [tile, new Map()]))
  for (const { number, files } of merges) for (const file of files.map(fileName)) for (const side of [base, head]) {
    const touched = [...tilesOf(file, side)]
    for (const tile of touched) {
      const seen = found.get(tile)
      if (seen && !(seen.get(number)?.reach <= touched.length)) seen.set(number, { number, file, reach: touched.length })
    }
  }
  return Object.fromEntries([...found].map(([tile, seen]) => [tile,
    [...seen.values()].sort((a, b) => a.reach - b.reach).slice(0, 3).map(({ number, file }) => ({ number, file }))]))
}

export function affectedTiles(files, base, head) {
  const selection = new Set()
  for (const side of [base, head]) {
    for (const tile of side.all) {
      if (!base.all.has(tile) || !head.all.has(tile)) selection.add(tile)
    }
    for (const file of files.map(fileName)) for (const tile of tilesOf(file, side)) selection.add(tile)
  }
  const tiles = [...selection].sort()
  return { tiles, parts: !tiles.length ? 0 : tiles.length <= 120 ? 1 : 4 }
}

// 画面真实依赖、PICTURE_INPUTS 却没认领的仓内文件。漏认领的下场是改了它不比画面，所以在算图的时候就判红。
export function unclaimedInputs({ bundled, styles }, exists) {
  return [...bundled, ...styles].filter(file => !path.isAbsolute(file) && !/^(?:\.\.|node_modules)\/|\0/.test(file)
    && exists(file) && !isLabPictureInput(file)).sort()
}

// Resolve the aliases and plugins of the revision being measured, including old
// revisions where the selection helper did not yet exist.
export async function labGraph(root) {
  const from = createRequire(path.join(root, 'package.json'))
  const { build, loadConfigFromFile } = await import(pathToFileURL(from.resolve('vite')).href)
  // Tailwind generates a public stylesheet before Vite starts. Its imported
  // token files can affect every state even if only one component imports them.
  const css = await loadConfigFromFile({ command: 'build', mode: 'production' }, path.join(root, 'tailwind.config.ts'), root)
  const lab = path.join(root, 'tests/ux/design-lab')
  const { LAB_SCREENS, parseLabStateFile } = await import(pathToFileURL(path.join(lab, 'labStates.mjs')).href)
  const idOf = id => id.startsWith(root.replaceAll('\\', '/') + '/') ? id.slice(root.length + 1) : id
  const modules = Object.create(null)
  const states = Object.create(null)
  for (const [screen, { registryDir }] of Object.entries(LAB_SCREENS)) {
    for (const file of fs.readdirSync(registryDir).filter(name => name.endsWith('.tsx'))) {
      const source = path.join(registryDir, file)
      const entries = parseLabStateFile(fs.readFileSync(source, 'utf8'), file)
      states[fileName(path.relative(root, source))] = entries.map(state => screen + '/' + state.id)
    }
  }
  execFileSync(process.execPath, ['scripts/build-tailwind.mjs'], { cwd: root, stdio: 'inherit' })
  await build({
    root,
    configFile: path.join(lab, 'vite.lab.config.mjs'),
    build: { reportCompressedSize: false },
    plugins: [{
      name: 'collect-lab-dependencies',
      generateBundle() {
        for (const id of this.getModuleIds()) {
          const info = this.getModuleInfo(id)
          modules[idOf(id)] = [...info.importedIds, ...info.dynamicallyImportedIds].map(idOf)
        }
      },
    }],
  })
  return tilesByFile(modules, states, css.dependencies.map(file => path.relative(root, file)))
}

export function medianMs(values) {
  const all = [...values].sort((a, b) => a - b)
  return Math.round((all[Math.floor((all.length - 1) / 2)] + all[Math.floor(all.length / 2)]) / 2)
}

// Compute one plan for the union. New and removed states cannot move peers
// between the reference and the reruns. Times come from prior Playwright runs.
export function partitionTiles(tiles, measured = timings) {
  const median = medianMs(Object.values(measured))
  const cost = name => measured[name] ?? median
  const loads = [0, 0, 0, 0]
  const shards = loads.map(() => [])
  for (const name of [...tiles].sort().sort((a, b) => cost(b) - cost(a))) {
    const index = loads.indexOf(Math.min(...loads))
    shards[index].push(name)
    loads[index] += cost(name)
  }
  return shards
}

export function tilesForPart(plan, shard) {
  if (plan.parts === 1 && !shard) return plan.tiles
  if (plan.parts !== 4 || !/^[1-4]$/.test(shard)) throw new Error('Expected lab shard 1–4')
  return plan.shards[Number(shard) - 1]
}

const tileName = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/

export function checkSelection(plan, head, base) {
  if (plan.head !== head || plan.commit !== base) throw new Error('Pair belongs to a different revision')
  if (!Array.isArray(plan.tiles) || plan.tiles.some(tile => typeof tile !== 'string' ||
    !tileName.test(tile) || tile.split('/').some(segment => /^\.{1,2}$/.test(segment))) ||
    new Set(plan.tiles).size !== plan.tiles.length) throw new Error('Invalid lab selection')
  if (!([1, 4].includes(plan.parts) && plan.tiles.length || plan.parts === 0 && !plan.tiles.length))
    throw new Error('Inconsistent lab partitions')
  if (plan.parts === 4) {
    const remaining = new Set(plan.tiles)
    if (!Array.isArray(plan.shards) || plan.shards.length !== 4 ||
      plan.shards.some(names => !Array.isArray(names) || !names.length || names.some(name => !remaining.delete(name))) ||
      remaining.size) throw new Error('Invalid lab shard coverage')
  }
  return plan
}
