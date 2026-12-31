import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { makeTempDir, cleanupTestTemp } from './_test-temp.mjs'
import { BUILD_GATE_STATUS, BUILD_GATE_WALK } from './nightly-build-gate.mjs'
import { nightlyWalkBatchIds, nightlyWalkInventory, PAID_REHEARSAL_BATCH, walksForBatch } from './nightly-walk-selection.mjs'
import { assessDebt, loadDatedDebts, todayUtc } from './lib/datedDebts.mjs'
import { execGhReadSync, execGhWriteSync } from './lib/transientRetry.mjs'
import { nightlyCommentMark } from './lib/nightlyIssueComment.mjs'
import { perfSmokePlanFor } from './nightly-perf-smoke.mjs'
// 只引证据目录的主人（纯 Node 内置）：--manifest 那一步在 pnpm install 之前跑；uiDriverOptions.mjs 一加载就扫旧数据夹具，不引。
import { isEvidenceTempDir } from '../tests/ux/_walkEvidence.mjs'
import { WALK_SKIPPED_EXIT_CODE } from '../tests/ux/_walkSkipCode.mjs'

export const WAKE_FAIL_RATE = 0.2
export const WAKE_FAIL_COUNT = 30
export const ISSUE_TITLE = '夜跑走查失败'
export const ISSUE_TITLE_RED = '【夜跑整体红】夜跑走查失败'
const START = '<!-- nightly-state:start -->'
const END = '<!-- nightly-state:end -->'
const REPORT_START = '<!-- nightly-report:start -->'
const REPORT_END = '<!-- nightly-report:end -->'
const PACKAGED = 'tests/ux/packaged-mcp-smoke.e2e.mjs'
const PERF_SMOKE = 'perf-smoke'
const BATCHES = [...nightlyWalkBatchIds(), PAID_REHEARSAL_BATCH, 'packaged-mac', PERF_SMOKE]
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const titles = { gate: '构建 / 门岗', env: '环境', unknown: '未定' }
const cell = (value) => String(value ?? 'unknown').replaceAll('@', '＠').replaceAll('|', '∣').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/[\r\n]/g, ' ')

export const ENV_SIGNATURES = [
  { id: 'local-server-refused', pattern: /ECONNREFUSED|ERR_CONNECTION_REFUSED/, note: '本地服务（Vite 等）连接被拒' },
  { id: 'hardcoded-mac-path', pattern: /ENOENT[^\n]*\/Users\//, note: '写死的 macOS 项目路径不存在' },
  { id: 'module-not-found', pattern: /ERR_MODULE_NOT_FOUND/, note: 'TS / 模块解析失败' },
  { id: 'real-config-missing', pattern: /model-catalog[^\n]*(ENOENT|not found|missing|缺失)/i, note: '测试依赖真实模型配置，CI 上没有' },
  { id: 'real-media-missing', pattern: /ENOENT[^\n]*(Movies|Pictures|real-media)/i, note: '真实媒体目录不存在' },
]


/**
 * 一条走查的结论只在这里判：0 绿；跳过码（唯一出处 tests/ux/_walkSkipCode.mjs）= 声明了没跑，不算绿也不算红；其余、含读不出的，红。
 * 工作流 bash 不比对数字：每条的码写进 results-*.tsv，job 成败由 --verdict 读这张表按这里的结论定。
 */
export function walkVerdict(status) {
  const code = Number(status)
  if (code === 0) return 'green'
  if (code === WALK_SKIPPED_EXIT_CODE) return 'skipped'
  return 'red'
}

/** 一张 results-*.tsv 里有没有红：0 = 没有（全绿或跳过），1 = 有。读不到文件按红，不当成「没有走查」。strict（性能冒烟用）：没有「声明了没跑」这回事，非 0 一律红。 */
export function verdictExitCode(tsvFile, { strict = false } = {}) {
  if (!fs.existsSync(tsvFile)) return 1
  const reds = fs.readFileSync(tsvFile, 'utf8').split('\n').filter(Boolean).filter((line) => {
    const status = line.split('\t')[1]
    return !/^\d+$/.test(status ?? '') || (strict ? Number(status) !== 0 : walkVerdict(status) === 'red')
  })
  return reds.length ? 1 : 0
}

export function readRows(root) {
  if (!fs.existsSync(root)) return []
  return fs.readdirSync(root, { recursive: true }).filter((f) => String(f).endsWith('.tsv')).flatMap((file) =>
    fs.readFileSync(path.join(root, file), 'utf8').split('\n').filter(Boolean).map((line) => {
      const [walk, status, seconds, log] = line.split('\t')
      return { walk, batch: path.basename(String(file)).match(/^results-(.+)\.tsv$/)?.[1], status: /^\d+$/.test(status ?? '') ? Number(status) : NaN, seconds: seconds?.trim() ? Number(seconds) : NaN, log }
    })).sort((a, b) => a.walk.localeCompare(b.walk))
}

export function classifyRow(row, logText) {
  if (row.walk === BUILD_GATE_WALK || row.status === BUILD_GATE_STATUS) return { kind: 'gate', reason: '构建自检未过' }
  if (logText == null) return { kind: 'unknown', reason: '无日志' }
  if (/构建产物比源码旧/.test(logText)) return { kind: 'gate', reason: '构建产物比源码旧（assertFreshBuild）' }
  const hit = ENV_SIGNATURES.find((entry) => entry.pattern.test(logText))
  if (hit) return { kind: 'env', reason: hit.note }
  return { kind: 'unknown', reason: row.status === 124 ? '超时，未定责' : '未定责' }
}

export function wakeVerdict({ failed, total, gate }) {
  const reasons = []
  if (gate > 0) reasons.push(`${gate} 个 job 构建门失败（没启动走查）`)
  if (total > 0 && failed / total > WAKE_FAIL_RATE) reasons.push(`失败率 ${(failed / total * 100).toFixed(1)}% > ${WAKE_FAIL_RATE * 100}%`)
  if (failed > WAKE_FAIL_COUNT) reasons.push(`失败 ${failed} 条 > ${WAKE_FAIL_COUNT}`)
  return { red: reasons.length > 0, reasons }
}

function currentReceipt(env = process.env) {
  const run = env.GITHUB_RUN_ID || 'unknown'
  return { run, sha: env.GITHUB_SHA || 'unknown', attempt: env.GITHUB_RUN_ATTEMPT || '1', time: new Date().toISOString(), url: `${env.GITHUB_SERVER_URL || 'https://github.com'}/${env.GITHUB_REPOSITORY || 'unknown'}/actions/runs/${run}` }
}

export function expectedBatches() {
  const walks = nightlyWalkInventory()
  const perf = perfSmokePlanFor(repoRoot, {})
  // 性能场景冒烟这一批的「应跑」就是登记表里夜里该量的场景（需真素材 / 待测的不在内，另列）。夜跑机器没有素材目录，所以按空环境算。
  // 演练那一批名下没有走查：它的红由 paid-rehearsal/summary.json 单列，job 成败照常进完整性。
  const special = { [PAID_REHEARSAL_BATCH]: [], 'packaged-mac': [PACKAGED], [PERF_SMOKE]: perf.runnable }
  return BATCHES.map((batch) => ({ batch, walks: special[batch] ?? walksForBatch(walks, batch) }))
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

function readEvidence(root) {
  let needs = null
  try { needs = JSON.parse(process.env.NIGHTLY_NEEDS) } catch { /* Missing context remains unknown. */ }
  return { receipt: currentReceipt(), expectedBatches: expectedBatches(), manifests: BATCHES.map((id) => readJson(path.join(root, `selected-${id}.json`))), sentinels: BATCHES.map((id) => readJson(path.join(root, `batch-${id}.json`))), needs, rehearsalReds: readJson(path.join(root, 'paid-rehearsal', 'summary.json'))?.nightlyProblems }
}

function parseAttempt(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

function validBatchAttemptPair(manifest, sentinel, receipt) {
  const receiptAttempt = parseAttempt(receipt?.attempt)
  if (!receiptAttempt || !receipt.run || receipt.run === 'unknown' || !receipt.sha || receipt.sha === 'unknown') return false
  const sameId = (value) => value && value.sha === receipt.sha && value.run === receipt.run
  const manifestAttempt = parseAttempt(manifest?.attempt)
  const sentinelAttempt = parseAttempt(sentinel?.attempt)
  return Boolean(
    sameId(manifest) &&
    sameId(sentinel) &&
    manifestAttempt !== null &&
    sentinelAttempt !== null &&
    manifestAttempt === sentinelAttempt &&
    manifestAttempt <= receiptAttempt,
  )
}

export function summarizeRows(rows, readLog = () => null, options = {}) {
  const { receipt = currentReceipt(), expectedBatches: batches = expectedBatches(), manifests = [], sentinels = [], needs, perfPlan = perfSmokePlanFor(repoRoot, {}), rehearsalReds = [] } = options
  const perfSet = new Set(batches.find((b) => b.batch === PERF_SMOKE)?.walks ?? [])
  const expected = batches.flatMap((b) => b.walks)
  const expectedSet = new Set(expected)
  const issues = []
  const batchResults = batches.map((batch) => {
    const selected = manifests.filter((m) => m?.batch === batch.batch)
    const finished = sentinels.filter((s) => s?.batch === batch.batch)
    const manifest = selected[0]; const sentinel = finished[0]
    const pairValid = validBatchAttemptPair(manifest, sentinel, receipt)
    const valid = selected.length === 1 && pairValid && Array.isArray(manifest.walks) && JSON.stringify(manifest.walks) === JSON.stringify(batch.walks)
    const ended = finished.length === 1 && pairValid && ['success', 'failure'].includes(sentinel.result)
    if (!valid || !ended) issues.push(`批次 ${batch.batch} manifest/哨兵缺失、未完成或身份无效`)
    return { batch: batch.batch, result: ended ? sentinel.result : 'unknown', expected: batch.walks.length, manifestValid: valid, ended }
  })
  // 性能场景冒烟 job 因为有场景没数而退出非 0 是内容、不是基础设施问题（内容在下面逐条列）；它没跑完 / 没结论才算基础设施问题。
  for (const job of ['walks', 'packaged-mac', ...(perfSet.size || needs?.[PERF_SMOKE] ? [PERF_SMOKE] : [])]) {
    if (!['success', 'failure'].includes(needs?.[job]?.result)) issues.push(`${job}: ${needs?.[job]?.result ?? 'unknown'}（job 批次失败或未完成）`)
  }
  if (expectedSet.size !== expected.length || !expected.length) issues.push('应跑清单为空或重复')
  const groups = new Map()
  for (const r of rows) {
    if (!expectedSet.has(r.walk) && r.walk !== BUILD_GATE_WALK) issues.push(`未选入的结果：${r.walk}`)
    const list = groups.get(r.walk) ?? []; list.push(r); groups.set(r.walk, list)
  }
  const validRows = rows.filter((r) => {
    const valid = (!r.batch || batches.some((b) => b.batch === r.batch && b.walks.includes(r.walk)) || r.walk === BUILD_GATE_WALK) && (expectedSet.has(r.walk) || r.walk === BUILD_GATE_WALK) && (r.walk === BUILD_GATE_WALK || groups.get(r.walk).length === 1) && Number.isInteger(r.status) && r.status >= 0 && r.status <= 255 && Number.isFinite(r.seconds) && r.seconds >= 0
    if (!valid) issues.push(`结果无效或重复：${r.walk}`)
    return valid
  })
  const observed = new Set(validRows.map((r) => r.walk))
  const allMissing = expected.filter((walk) => !observed.has(walk))
  if (allMissing.length) issues.push(`缺失 ${allMissing.length} 条结果`)
  // 走查与性能场景冒烟分开数：性能场景的红单列，不混进走查的计数和「整体红」判据。
  const walkRows = validRows.filter((r) => !perfSet.has(r.walk))
  const perfRows = validRows.filter((r) => perfSet.has(r.walk))
  const walkExpected = expected.filter((walk) => !perfSet.has(walk))
  const missing = allMissing.filter((walk) => !perfSet.has(walk))
  const perfMissing = allMissing.filter((walk) => perfSet.has(walk))
  const passed = walkRows.filter((r) => r.status === 0)
  const skipped = walkRows.filter((r) => walkVerdict(r.status) === 'skipped')
  const failed = walkRows.filter((r) => walkVerdict(r.status) === 'red')
  const perfPassed = perfRows.filter((r) => r.status === 0)
  const perfFailed = perfRows.filter((r) => r.status !== 0)
  const columns = { gate: [], env: [], unknown: [] }
  const evidence = new Map()
  for (const r of [...failed, ...perfFailed]) {
    const log = readLog(r)
    if (!perfSet.has(r.walk)) { const verdict = classifyRow(r, log); columns[verdict.kind].push({ row: r, reason: verdict.reason }) }
    const failureLine = log?.split('\n').find((line) => /error|fail|✗|✖|失败|不通过|超时/i.test(line)) ?? log?.split('\n').find(Boolean) ?? '无日志'
    evidence.set(r.walk, { failureLine: cell(failureLine).slice(0, 400), log: path.basename(r.log || 'unknown'), logUrl: `${receipt.url}#artifacts` })
  }
  const validBatchSet = new Set(batchResults.filter((b) => b.manifestValid && b.ended).map((b) => b.batch))
  const stateRows = validRows.filter((r) => batches.some((b) => validBatchSet.has(b.batch) && b.walks.includes(r.walk)))
  const jobsSuccessful = ['walks', 'packaged-mac'].every((job) => needs?.[job]?.result === 'success') && batchResults.filter((b) => b.batch !== PERF_SMOKE).every((b) => b.result === 'success')
  const integrity = { complete: issues.length === 0, jobsSuccessful, issues: [...new Set(issues)], batches: batchResults }
  const total = passed.length + failed.length
  const wake = wakeVerdict({ failed: failed.length, total, gate: columns.gate.length })
  if (!jobsSuccessful && integrity.complete) { wake.red = true; wake.reasons.unshift('批次已完成，job 有失败') }
  if (!integrity.complete) { wake.red = true; wake.reasons.unshift('本夜未完整完成（infrastructure failed/unknown）') }
  // 夜跑汇总即使没有新提交也检查全账。与走查计数分开，报告和退出码取同一份结论。
  const today = options.today ?? todayUtc()
  const debts = options.debts ?? loadDatedDebts(repoRoot, { required: true })
  const deadlines = debts.map((debt) => assessDebt(debt, today, { strictExpired: true }))
  // 用行内代码保留 @scope/pkg 的原名，避免登记文字触发提及或改变报告结构。
  const debtLines = deadlines.filter((item) => item.error || item.warning).map(({ error, warning }) =>
    '- ' + (error ? '✖ ' : '⚠️ ') + '`' + (error ?? warning).replace(/[`\r\n]/g, ' ') + '`')
  const debtBlocked = deadlines.some((item) => item.error)
  if (debtBlocked) { wake.red = true; wake.reasons.push('欠账门岗未过') }
  // 演练的红不在「N/M passed」里：两条从 12-30 起每晚都红，报数里看不出来，没人领。条数写进第一行，名字在下面逐条列。
  if (rehearsalReds.length) { wake.red = true; wake.reasons.push(`付费走查演练红 ${rehearsalReds.length} 条`) }
  const markdown = [
    ...(wake.red ? [`## 【夜跑整体红】：${wake.reasons.join('；')}`, ''] : []),
    `本夜：[run ${receipt.run}](${receipt.url})；SHA ${receipt.sha}；${receipt.time}`,
    `Nightly walkthroughs: ${passed.length}/${walkExpected.length} passed; ${failed.length} failed; ${skipped.length} skipped.`,
    `应跑 ${walkExpected.length}，实收有效 ${walkRows.filter((r) => expectedSet.has(r.walk)).length}；绿 ${passed.length}，跳过 ${skipped.length}，缺失 ${missing.length}。`,
    `Perf scenario smoke: ${perfPassed.length}/${perfSet.size} have data; ${perfFailed.length} no-data; ${perfMissing.length} missing; ${perfPlan.needsRealMedia.length} need real media (not measured overnight); ${perfPlan.pending.length} pending (not in smoke).`,
    '完整性不足时不可与其它夜跑原始红数比较；跳过与缺失均不算通过。',
    `完整性：${integrity.complete ? 'complete' : 'infrastructure failed/unknown'}`,
    ...['walks', 'packaged-mac'].map((job) => `- ${job}: ${needs?.[job]?.result ?? 'unknown'}`),
    ...integrity.issues.map((message) => `- ${cell(message)}`),
    ...debtLines,
    '', '| 批次 | Job 结果 | 应跑 | 实收 |', '|---|---|---:|---:|',
    ...batchResults.map((b) => `| ${b.batch} | ${b.result} | ${b.expected} | ${batches.find((x) => x.batch === b.batch).walks.filter((w) => observed.has(w)).length} |`),
    ...Object.keys(titles).flatMap((kind) => ['', `### ${titles[kind]}（${columns[kind].length}）`, '| Walkthrough | Exit | Seconds | 判定 / 日志 |', '|---|---:|---:|---|', ...columns[kind].map(({ row: r, reason }) => `| ${cell(r.walk)} | ${r.status} | ${r.seconds} | ${reason}；[${cell(path.basename(r.log || 'unknown'))}][nightly-logs] |`)]),
    ...(skipped.length ? ['', `### 跳过（${skipped.length}）`, ...skipped.map((r) => `- ${cell(r.walk)} | ${cell(readLog(r)?.split('\n')[0] || 'skipped')}`)] : []),
    // 付费走查的零花费演练不进 results-*.tsv，红了只让演练那一批的 job 失败；不列出来就没人知道是哪一条（run 51033131598）。
    ...(rehearsalReds.length ? ['', `### 付费走查演练红（${rehearsalReds.length}）`, ...rehearsalReds.map((line) => `- ${cell(line).slice(0, 400)}`)] : []),
    ...(missing.length ? ['', `### 缺失（${missing.length}）`, ...missing.map((w) => `- ${cell(w)}`)] : []),
    '', `### 性能场景冒烟（只看有没有数，不判预算）：有数 ${perfPassed.length}/${perfSet.size}，没数 ${perfFailed.length}，缺失 ${perfMissing.length}`,
    ...(perfFailed.length ? ['| 场景 | Exit | Seconds | 日志 |', '|---|---:|---:|---|', ...perfFailed.map((r) => `| ${cell(r.walk)} | ${r.status} | ${r.seconds} | ${cell(evidence.get(r.walk)?.failureLine)}；[${cell(path.basename(r.log || 'unknown'))}][nightly-logs] |`)] : []),
    ...(perfMissing.length ? ['缺失：', ...perfMissing.map((w) => `- ${cell(w)}`)] : []),
    ...(perfPlan.needsRealMedia.length ? ['', `### 需真素材，夜里不量（${perfPlan.needsRealMedia.length}）：不算没数、不算红；设了 NOMI_REAL_MEDIA_DIR 的机器照常量`, ...perfPlan.needsRealMedia.map((id) => `- ${cell(id)}`)] : []),
    '', '通过的不逐行列出；逐条日志见本次 run 的 nightly-walks-* artifacts，红了的那几条截图见 nightly-walk-failure-shots-*（保留 7 天）。', `[nightly-logs]: ${receipt.url}#artifacts`,
  ].join('\n') + '\n'
  const perf = { ids: perfSet, expected: [...perfSet], passed: perfPassed, failed: perfFailed, missing: perfMissing, needsRealMedia: perfPlan.needsRealMedia, pending: perfPlan.pending }
  return { debtBlocked, debtLines, passed, failed, skipped, missing, stateRows, expected, perf, columns, wake, total, integrity, receipt, evidence, markdown }
}

/**
 * 夜跑红了要有图可看（2026-12-17）：run 49820308325 的 late-resend 红在「等确认卡」，只有日志，
 * 定不了是「卡没出」还是「卡出了但确认 / 收起卡住」——截图留在跑完就销毁的机器上，没人传上去。
 * 每条走查跑完由工作流调一次。定时跑只有红的（非 0、非跳过 125）才把它跑的那段时间里写下的截图证据
 * 按走查名归档到 into。点名跑保留所有结论的截图，归档不改变结论。
 * 收哪几处：
 * - 检出目录里的 artifacts/feel、tests/ux/shots；
 * - 感受观察器 contact-sheet.json 点到的、在检出目录里的图（lock-exit 的失败帧写在 .tmp/generation-lock-exit/<语言>-FAIL.png）；
 * - 系统临时区里证据目录两家主人的落点：walkEvidenceDir 建的 nomi-walk-*、驱动默认落点 nomi-verify/，归到 tmp/ 下。
 *   临时区里别的东西（Electron 资料目录、缓存）一概不碰。
 * 一批里的走查一条接一条跑，所以「这段时间写下的」就是这条走查的。
 */
export const FAILURE_SHOT_DIRS = Object.freeze(['artifacts/feel', 'tests/ux/shots'])
export function collectFailureShots({ root = repoRoot, scratch = os.tmpdir(), walk, status, since, into }) {
  if (!walk || !into || ![status, since].every((value) => /^\d+$/.test(String(value)))) throw new Error('用法：--failure-shots <归档目录> <走查> <退出码> <开跑毫秒>')
  // 点名跑（工作流给了 WALKS）绿的也收，好让人看图。
  if (!process.env.WALKS && walkVerdict(status) !== 'red') return []
  const fresh = (file) => fs.statSync(file).mtimeMs >= Number(since)
  const inCheckout = (file) => { const relative = path.relative(root, file); return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative) }
  const sheetShots = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).map((record) => record?.screenshot).filter((shot) => typeof shot === 'string') } catch { return [] } }
  const files = new Map()
  const collect = (home, base, prefix = '') => {
    if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) return
    for (const entry of fs.readdirSync(base, { recursive: true, withFileTypes: true })) {
      const file = path.join(entry.parentPath, entry.name)
      if (!entry.isFile() || !fresh(file)) continue
      files.set(path.join(prefix, path.relative(home, file)), file)
      if (entry.name !== 'contact-sheet.json') continue
      for (const shot of sheetShots(file).map((shot) => path.resolve(root, shot))) {
        if (inCheckout(shot) && fs.existsSync(shot) && fs.statSync(shot).isFile() && fresh(shot)) files.set(path.relative(root, shot), shot)
      }
    }
  }
  for (const dir of FAILURE_SHOT_DIRS) collect(root, path.join(root, dir))
  if (fs.existsSync(scratch)) for (const name of fs.readdirSync(scratch).filter(isEvidenceTempDir)) collect(scratch, path.join(scratch, name), 'tmp')
  for (const [name, source] of files) {
    const target = path.join(into, path.basename(walk), name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(source, target)
  }
  return [...files.keys()].map((name) => name.replaceAll(path.sep, '/')).sort()
}

export function makeLogReader(root) {
  const byName = new Map()
  if (fs.existsSync(root)) for (const file of fs.readdirSync(root, { recursive: true })) byName.set(path.basename(String(file)), path.join(root, String(file)))
  return (row) => {
    const found = byName.get(path.basename(row.log ?? ''))
    try { return found && fs.statSync(found).isFile() ? fs.readFileSync(found, 'utf8') : null } catch { return null }
  }
}

function validReceipt(value) {
  return value && ['run', 'sha', 'attempt', 'time', 'url'].every((key) => typeof value[key] === 'string' && value[key].length > 0)
}

export function readState(body) {
  const begin = body.indexOf(START); const end = body.indexOf(END)
  if (begin < 0 || end < begin || body.indexOf(START, begin + START.length) >= 0 || body.indexOf(END, end + END.length) >= 0) return { status: 'unknown', state: null }
  try {
    const envelope = JSON.parse(body.slice(begin + START.length, end).trim())
    if (envelope.version !== 1 || envelope.encoding !== 'gzip-base64' || typeof envelope.data !== 'string') throw new Error('invalid envelope')
    const state = JSON.parse(gunzipSync(Buffer.from(envelope.data, 'base64'), { maxOutputLength: 8 * 1024 * 1024 }).toString('utf8'))
    if (state.version !== 1 || !state.walks || typeof state.walks !== 'object' || Array.isArray(state.walks) || typeof state.integrityComplete !== 'boolean' || typeof state.recovered !== 'boolean' || !validReceipt(state.latestRun) || !(state.pendingComment === null || (state.pendingComment && /^[a-f0-9]{64}$/.test(state.pendingComment.id) && typeof state.pendingComment.body === 'string'))) throw new Error('invalid state')
    for (const entry of Object.values(state.walks)) {
      if (!entry || !['red', 'green', 'unknown'].includes(entry.lastKnownStatus) || !(entry.firstObservedRed === null || validReceipt(entry.firstObservedRed)) || !(entry.lastGreen === null || validReceipt(entry.lastGreen)) || !Array.isArray(entry.episodes) || typeof entry.latestEvidenceRun !== 'string' || typeof entry.proposedOwner !== 'string' || !['green', 'red', 'skipped', 'missing'].includes(entry.lastObservedStatus)) throw new Error('invalid walk state')
      if (entry.episodes.some((episode) => !(episode.firstObservedRed === null || validReceipt(episode.firstObservedRed)) || !validReceipt(episode.resolved))) throw new Error('invalid episode')
    }
    return { status: 'ok', state }
  } catch { return { status: 'unknown', state: null } }
}

function stateBlock(state) {
  // Standard gzip keeps hundreds of per-walk receipts within GitHub's issue body limit.
  return `${START}\n${JSON.stringify({ version: 1, encoding: 'gzip-base64', data: gzipSync(JSON.stringify(state)).toString('base64') })}\n${END}`
}

function mergeState(result, prior) {
  const state = prior.state ? structuredClone(prior.state) : { version: 1, walks: {}, integrityComplete: false, recovered: false }
  const newRed = []
  for (const walk of result.expected) {
    state.walks[walk] ??= { lastKnownStatus: 'unknown', firstObservedRed: null, lastGreen: null, latestEvidenceRun: 'unknown', proposedOwner: '协调分诊', episodes: [] }
    state.walks[walk].lastObservedStatus = 'missing'
  }
  for (const r of result.stateRows) {
    const previous = state.walks[r.walk]
    const entry = previous
    const verdict = walkVerdict(r.status)
    entry.lastObservedStatus = verdict
    if (verdict === 'skipped') continue
    if (verdict === 'green') {
      if (entry.lastKnownStatus === 'red') entry.episodes.push({ firstObservedRed: entry.firstObservedRed, resolved: result.receipt })
      entry.lastKnownStatus = 'green'; entry.lastGreen = result.receipt
      entry.firstObservedRed = null
    } else {
      const changed = entry.lastKnownStatus !== 'red'
      if (changed) entry.firstObservedRed = prior.status === 'ok' ? result.receipt : null
      entry.lastKnownStatus = 'red'
      if (changed && prior.status === 'ok') newRed.push({ walk: r.walk, baselineUnknown: previous?.lastKnownStatus !== 'green', firstObservedRed: entry.firstObservedRed, lastGreen: entry.lastGreen, proposedOwner: entry.proposedOwner, ...result.evidence.get(r.walk) })
    }
    entry.latestEvidenceRun = result.receipt.run
    state.walks[r.walk] = entry
  }
  // 状态账里每一条都得有主人，主人不在了旧红就清出去，否则永远挡着 recovered：
  // · 走查键（仓内路径）的主人是今晚的应跑清单：从夜跑表拿掉、文件删了，都不再属于夜跑——改表的 PR 不会顺手改状态账
  //   （vendor-connection-health 11-18 随 #1560 删掉，#1121 的「仍记红」里挂了一个月）；
  // · 性能场景键的主人是场景登记表（和应跑清单同一份），登记表里没了就没主人。
  // 只是「这晚没看到」、主人还在的红照旧保留——没观察到不等于修好了。
  if (result.integrity.complete) {
    const plan = perfSmokePlanFor(repoRoot, {})
    const scenarios = new Set([...plan.runnable, ...plan.needsRealMedia, ...plan.pending])
    const hasOwner = (key) => key.includes('/') ? result.expected.includes(key) : scenarios.has(key)
    const observed = new Set(result.stateRows.map((r) => r.walk))
    for (const walk of Object.keys(state.walks)) if (!observed.has(walk) && !hasOwner(walk)) delete state.walks[walk]
  }
  const recovered = !result.debtBlocked && prior.status === 'ok' && result.integrity.complete && result.integrity.jobsSuccessful && result.failed.length === 0 && result.skipped.length === 0 && Object.values(state.walks).every((w) => w.lastKnownStatus === 'green')
  const integrityRegressed = prior.status === 'ok' && prior.state.integrityComplete && !result.integrity.complete
  const justRecovered = recovered && !prior.state?.recovered
  state.latestRun = result.receipt
  state.integrityComplete = result.integrity.complete
  state.recovered = recovered
  return { state, newRed, integrityRegressed, justRecovered }
}

function gh(args) {
  return ['list', 'view'].includes(args[1]) ? execGhReadSync(args) : execGhWriteSync(args)
}

/**
 * 问题单只有一个写入方：main 上的定时夜跑。分支上手动触发的试跑（workflow_dispatch 或别的分支）
 * 只写本次 run 的汇总，不碰问题单——否则试跑里的红项会冒充 main 的新增红项（#1121 的 12-15 那条）。
 */
export function mayWriteIssue(env = process.env) {
  return Boolean(env.GH_REPO) && env.GITHUB_EVENT_NAME === 'schedule' && env.GITHUB_REF === 'refs/heads/main'
}

export function updateIssue({ result, repo, run = gh }) {
  const existing = JSON.parse(run(['issue', 'list', '--repo', repo, '--state', 'open', '--search', `${ISSUE_TITLE} in:title`, '--json', 'number,title']))
  if (existing.length > 1) throw new Error('Multiple nightly issues; refusing to overwrite an ambiguous ledger')
  const issue = existing[0]
  const previousIssue = issue ? JSON.parse(run(['issue', 'view', String(issue.number), '--repo', repo, '--json', 'body,comments'])) : { body: '', comments: [] }
  const oldBody = previousIssue.body
  if (typeof oldBody !== 'string') throw new Error('Unable to read nightly issue body')
  const prior = readState(oldBody)
  const { state, newRed, integrityRegressed, justRecovered } = mergeState(result, prior)
  const title = result.wake.red ? ISSUE_TITLE_RED : ISSUE_TITLE
  const report = [REPORT_START, result.markdown, `状态账读取：${prior.status}；首次红 SHA 只表示首次观测，不表示致因提交。`,
    `本次新红 ${newRed.length}；仍记红 ${Object.values(state.walks).filter((w) => w.lastKnownStatus === 'red').length}。`,
    '| 走查 | 已知状态 | 首次观测红 SHA / run | 上次绿 SHA | 最近证据 run | 建议主人 |', '|---|---|---|---|---|---|',
    ...Object.entries(state.walks).filter(([, e]) => e.lastKnownStatus === 'red').map(([w, e]) => `| ${cell(w)} | red | ${e.firstObservedRed ? `${e.firstObservedRed.sha.slice(0, 9)} / ${e.firstObservedRed.run}` : 'unknown（存量）'} | ${e.lastGreen?.sha.slice(0, 9) ?? 'unknown'} | ${e.latestEvidenceRun} | ${cell(e.proposedOwner)} |`), REPORT_END].join('\n')
  let preserved = oldBody
  if (oldBody.trim() && !oldBody.includes(REPORT_START)) preserved = `<details><summary>历史正文 / 人工备注（非本夜结论）</summary>\n\n${oldBody}\n\n</details>`
  if (prior.status === 'ok') preserved = preserved.slice(0, preserved.indexOf(START)) + preserved.slice(preserved.indexOf(END) + END.length)
  const reportStart = preserved.indexOf(REPORT_START); const reportEnd = preserved.indexOf(REPORT_END)
  if (reportStart >= 0 && reportEnd > reportStart) preserved = preserved.slice(0, reportStart) + preserved.slice(reportEnd + REPORT_END.length)
  // Keep malformed original state as evidence outside the active block, without leaving duplicate markers.
  preserved = preserved.replaceAll(START, '<!-- invalid-nightly-state:start -->').replaceAll(END, '<!-- invalid-nightly-state:end -->')
  const comment = [
    ...(newRed.length ? ['新增红项（首次观测点，不声明致因提交）：', ...newRed.map((e) => `- ${result.perf.ids.has(e.walk) ? '性能场景 ' : ''}${cell(e.walk)}：${e.baselineUnknown ? '首次观测红、基线未知；' : ''}${e.failureLine}；[日志 ${cell(e.log)}][logs-${e.firstObservedRed.run}-${e.firstObservedRed.attempt}]；首红 SHA ${e.firstObservedRed.sha} / [run ${e.firstObservedRed.run}][run-${e.firstObservedRed.run}] / ${e.firstObservedRed.time}；上次绿 SHA ${e.lastGreen?.sha ?? 'unknown'}；建议主人：${cell(e.proposedOwner)}`)] : []),
    ...(integrityRegressed ? [`完整性由 complete 变为 infrastructure failed/unknown：[run](${result.receipt.url})；${result.integrity.issues.map(cell).join('；')}`] : []),
    ...(justRecovered ? [`夜跑已恢复：${result.passed.length} 条明确通过，0 跳过，0 缺失，全部批次成功。[run](${result.receipt.url})`] : []),
  ]
  if (newRed.length) comment.push(`\n[logs-${result.receipt.run}-${result.receipt.attempt}]: ${result.receipt.url}#artifacts`, `[run-${result.receipt.run}]: ${result.receipt.url}`)
  const currentComment = comment.join('\n').replaceAll('@', '＠')
  const pending = prior.state?.pendingComment
  if (pending && !Array.isArray(previousIssue.comments)) throw new Error('Cannot verify pending nightly comment receipt')
  const alreadySent = pending && previousIssue.comments.some((entry) => typeof entry.body === 'string' && entry.body.includes(nightlyCommentMark(pending.id)))
  const commentBody = [pending && !alreadySent ? pending.body : '', currentComment].filter(Boolean).join('\n\n')
  state.pendingComment = commentBody ? { id: createHash('sha256').update(commentBody).digest('hex'), body: commentBody } : null
  const renderBody = () => [report, stateBlock(state), preserved.trim()].filter(Boolean).join('\n\n')
  const body = renderBody()
  if (body.length > 65000) throw new Error('Nightly issue body exceeds safe size; existing ledger left untouched')
  if (commentBody.length > 65000) throw new Error('Nightly comment exceeds safe size; existing ledger left untouched')
  const temp = makeTempDir('nomi-nightly-body-')
  try {
    const bodyFile = path.join(temp, 'body.md'); fs.writeFileSync(bodyFile, body)
    if (issue) run(['issue', 'edit', String(issue.number), '--repo', repo, '--title', title, '--body-file', bodyFile])
    else run(['issue', 'create', '--repo', repo, '--title', title, '--body-file', bodyFile])
    if (issue && commentBody) {
      const commentFile = path.join(temp, 'comment.md'); fs.writeFileSync(commentFile, `${commentBody}\n\n${nightlyCommentMark(state.pendingComment.id)}`)
      run(['issue', 'comment', String(issue.number), '--repo', repo, '--body-file', commentFile])
      state.pendingComment = null
      fs.writeFileSync(bodyFile, renderBody())
      run(['issue', 'edit', String(issue.number), '--repo', repo, '--title', title, '--body-file', bodyFile])
    }
  } finally { cleanupTestTemp(temp) }
  return { state, newRed }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, target, batch] = process.argv.slice(2)
  if (mode === '--read-state') {
    let result
    try { result = readState(fs.readFileSync(target, 'utf8')) } catch { result = { status: 'unknown', state: null } }
    console.log(JSON.stringify(result)); process.exitCode = result.status === 'ok' ? 0 : 1
  } else if (mode === '--verdict') {
    // 工作流每批 / 冒烟跑完后问一次：这张结果表里有没有红。跳过（声明了没跑）不算红；这是 job 成败的唯一依据。
    process.exitCode = verdictExitCode(target, { strict: batch === 'strict' })
  } else if (mode === '--failure-shots') {
    const [walk, status, since] = process.argv.slice(4)
    const copied = collectFailureShots({ walk, status, since, into: target })
    if (copied.length) {
      const label = { green: '本条通过', skipped: '已跳过', red: '红了' }[walkVerdict(status)]
      console.log(`[failure-shots] ${walk} ${label}（退出码 ${status}）：${copied.length} 个截图证据文件归档进 ${target}，随 nightly-walk-failure-shots-* 上传、保留 7 天`)
    }
  } else if (mode === '--manifest' || mode === '--finish') {
    if (!BATCHES.includes(batch)) throw new Error('Invalid nightly batch')
    fs.mkdirSync(target, { recursive: true })
    const receipt = currentReceipt()
    if (mode === '--manifest') fs.writeFileSync(path.join(target, `selected-${batch}.json`), JSON.stringify({ ...receipt, ...expectedBatches().find((b) => b.batch === batch) }))
    fs.writeFileSync(path.join(target, `batch-${batch}.json`), JSON.stringify({ ...receipt, batch, result: mode === '--manifest' ? 'running' : process.env.BATCH_RESULT }))
  } else {
    const root = mode || 'nightly-results'; const output = target || 'nightly-summary.md'
    const result = summarizeRows(readRows(root), makeLogReader(root), readEvidence(root))
    fs.writeFileSync(output, result.markdown)
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, result.markdown)
    for (const line of result.debtLines) console.log(line)
    if (result.debtBlocked) process.exitCode = 1
    if (mayWriteIssue()) updateIssue({ result, repo: process.env.GH_REPO })
  }
}
