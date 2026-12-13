#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gitPaths } from './lib/gitPaths.mjs'
import {
  classifyTrackedFile,
  compare,
  createReferenceScan,
  referenceStats,
  sampleTrackedFilesDeterministic,
  timings,
} from './lib/ai-context-map-lib.mjs'
import { scanBoilerplate, toolReports } from './lib/ai-context-map-layer-e.mjs'

export { classifyTrackedFile, sampleTrackedFilesDeterministic }

const thisFile = fileURLToPath(import.meta.url)
const defaultRoot = path.dirname(path.dirname(thisFile))

function readHead(cwd) {
  const metadata = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  if (metadata('rev-parse', '--show-prefix')) throw new Error('--root 必须指向 Git 仓库根目录')
  const headCommit = metadata('rev-parse', '--verify', 'HEAD')
  const headCommitDate = metadata('show', '-s', '--format=%cI', 'HEAD')
  // 字节数和锚点由工作树读取。索引或文件偏离 HEAD 时拒绝把混合数据署名为该提交。
  for (const flags of [['--cached', headCommit], []]) {
    try {
      metadata('diff', '--quiet', ...flags, '--')
    } catch (cause) {
      throw new Error('跟踪文件或暂存区与 HEAD 不一致，无法生成精确地图', { cause })
    }
  }
  return { headCommit, headCommitDate }
}

function lastDates(cwd, tracked, headCommit) {
  // combined 纳入合并时才产生的改动，普通合并不会给整个分支重打日期。
  const records = gitPaths(
    ['log', '--format=__COMMIT__%cI', '--name-only', '-z', '--diff-merges=combined', '--no-renames', headCommit],
    { cwd },
  )
  const dates = new Map()
  let date
  let firstPath = false
  for (const token of records) {
    const header = /^__COMMIT__(\d{4}-\d\d-\d\d)T\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/.exec(token)
    if (header) {
      date = header[1]
      firstPath = true
      continue
    }
    // Git 仅在每个提交的第一个路径前插入一个 LF，文件名本身可包含换行。
    const file = firstPath ? token.replace(/^\n/, '') : token
    firstPath = false
    if (tracked.has(file) && !dates.has(file)) dates.set(file, date)
    if (dates.size === tracked.size) break
  }
  return dates
}

function inventory(cwd, paths, headCommit) {
  const tracked = new Set(paths)
  const dates = lastDates(cwd, tracked, headCommit)
  const files = new Map()
  for (const file of paths) {
    const abs = path.join(cwd, file)
    const lastCommitDate = dates.get(file)
    if (!lastCommitDate) throw new Error('缺少提交日期 ' + file)
    if (
      fs.lstatSync(abs).isSymbolicLink() &&
      !tracked.has(path.relative(cwd, fs.realpathSync(abs)).split(path.sep).join('/'))
    ) {
      throw new Error('链接目标不在跟踪清单中 ' + file)
    }
    const stat = fs.statSync(abs)
    if (!stat.isFile()) throw new Error('无法按普通文件审计 ' + file)
    files.set(file, { path: file, ...classifyTrackedFile(file), bytes: stat.size, lastCommitDate })
  }
  return files
}

function ageStats(rows, headCommitDate) {
  const dates = rows.map((file) => file.lastCommitDate).sort(compare)
  const today = Date.parse(headCommitDate.slice(0, 10))
  const older = (days) => dates.filter((date) => today - Date.parse(date) > days * 86400000).length
  return {
    oldest: dates[0] ?? null,
    newest: dates.at(-1) ?? null,
    median: dates[Math.floor(dates.length / 2)] ?? null,
    staleOver30dCount: older(30),
    staleOver60dCount: older(60),
  }
}

function totals(rows) {
  return { fileCount: rows.length, totalBytes: rows.reduce((sum, file) => sum + file.bytes, 0) }
}

function outsideRepo() {
  const sampleTargetCount = 20
  return {
    macCoordinatorSelfAudit: {
      status: 'pending_mac_coordinator_self_audit',
      items: ['.claude/violations.log', 'privateMemory', 'privateLedgers'].map((source) => ({
        source,
        findings: null,
        repoProofPaths: [],
      })),
    },
    pr1924RecentRulingsCheck: {
      sampleTargetCount,
      samples: Array.from({ length: sampleTargetCount }, (_, i) => ({
        index: i + 1,
        rulingId: null,
        commentUrl: null,
        date: null,
        decisionSummary: null,
        landedInRepo: null,
        repoProofPaths: [],
        status: 'pending',
      })),
    },
  }
}

function assembleLayers(files, refs, headCommitDate) {
  const layers = {}
  const grouped = Map.groupBy(files.values(), (row) => row.layer)
  for (const [layer, loadingTiming] of Object.entries(timings)) {
    const rows = grouped.get(layer) ?? []
    const subBuckets = {}
    const groups = Map.groupBy(rows, (row) => row.subBucket)
    for (const key of [...groups.keys()].sort(compare)) {
      const group = groups.get(key)
      subBuckets[key] = { ...totals(group), rationale: group[0].rationale }
    }
    layers[layer] = {
      ...totals(rows),
      loadingTiming,
      subBuckets,
      lastModified: ageStats(rows, headCommitDate),
      ...referenceStats(rows, refs, /^[ABC]_/.test(layer)),
    }
    if (layer === 'B_PATH_SCOPED') {
      layers[layer].subdirClaudeMd = (groups.get('B1_subdir_claude_md') ?? []).map(
        ({ path, bytes, lastCommitDate }) => ({
          path,
          bytes,
          lastCommitDate,
          deadAnchorCount: refs.dead.get(path)?.length ?? 0,
        }),
      )
    }
    if (layer === 'F_OUT_OF_REPO') Object.assign(layers[layer], outsideRepo())
  }
  return layers
}

export function buildContextMap({ root = defaultRoot, skipTools = false, sampleCount = 20 } = {}) {
  const cwd = fs.realpathSync(root)
  const head = readHead(cwd)
  const paths = gitPaths(['ls-files'], { cwd }).sort(compare)
  const untrackedUnignored = gitPaths(['ls-files', '--others', '--exclude-standard'], { cwd }).sort(compare)
  const sample = sampleTrackedFilesDeterministic(paths, head.headCommit, sampleCount)
  const files = inventory(cwd, paths, head.headCommit)
  const refs = createReferenceScan(cwd, files)
  for (const row of files.values()) {
    const data = fs.readFileSync(path.join(cwd, row.path))
    if (!data.includes(0)) refs.scan(row, data.toString('utf8'))
  }
  const layers = assembleLayers(files, refs, head.headCommitDate)
  const overview = Object.fromEntries(
    Object.entries(layers).map(([name, item]) => [
      name,
      {
        fileCount: item.fileCount,
        totalBytes: item.totalBytes,
        loadingTiming: item.loadingTiming,
        totalInboundEdges: item.inboundRefs.totalInboundEdges,
        totalDeadAnchors: item.deadAnchors.totalDeadAnchors,
      },
    ]),
  )
  const layerECodeBoilerplate = { ...scanBoilerplate(cwd, files), ...toolReports(cwd, files, skipTools) }
  if (readHead(cwd).headCommit !== head.headCommit) throw new Error('扫描期间 HEAD 已变化')
  return {
    summary: {
      ...head,
      totalTrackedFiles: files.size,
      docsTrackedFiles: paths.filter((file) => file.startsWith('docs/')).length,
      untrackedUnignoredCount: untrackedUnignored.length,
      layers: overview,
    },
    untrackedUnignored,
    layers,
    hookStalePlanOrResearchRefs: refs.hookStalePlanOrResearchRefs,
    layerECodeBoilerplate,
    randomSample20: sample.map((file, index) => {
      const { path, layer, subBucket, loadingTiming, bytes, lastCommitDate } = files.get(file)
      return { index: index + 1, path, layer, subBucket, loadingTiming, bytes, lastCommitDate }
    }),
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string', default: defaultRoot },
      out: { type: 'string' },
      'skip-tools': { type: 'boolean', default: false },
      'sample-count': { type: 'string', default: '20' },
    },
  })
  if (!/^\d+$/.test(values['sample-count'])) throw new Error('sample-count 必须是非负整数')
  const requestedRoot = path.resolve(values.root)
  const root = fs.realpathSync(requestedRoot)
  const report = buildContextMap({ root, skipTools: values['skip-tools'], sampleCount: Number(values['sample-count']) })
  // 代码片段或 JSDoc 也可能含本机路径。截断绝对路径前缀，不改变跟踪清单和抽样顺序。
  const json =
    JSON.stringify(
      report,
      (_, value) => {
        if (typeof value !== 'string') return value
        return value
          .replaceAll(root + path.sep, '')
          .replaceAll(requestedRoot + path.sep, '')
          .replace(/\/(?:Users|home)\/[^\s"'`]*/g, '<local-path>')
      },
      2,
    ) + '\n'
  if (!values.out) {
    process.stdout.write(json)
    return
  }
  const out = path.resolve(values.out)
  const rel = path
    .relative(root, fs.realpathSync(path.dirname(out)) + path.sep + path.basename(out))
    .split(path.sep)
    .join('/')
  if (
    fs.existsSync(out) &&
    (fs.lstatSync(out).isSymbolicLink() || gitPaths(['ls-files'], { cwd: root }).includes(rel))
  ) {
    throw new Error('不能覆盖跟踪文件或符号链接')
  }
  fs.writeFileSync(out, json, 'utf8')
}

if (process.argv[1] && path.resolve(process.argv[1]) === thisFile) main()
