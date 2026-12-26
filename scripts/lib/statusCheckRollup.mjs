// 共享的 statusCheckRollup 判定唯一主人（merge-preflight.mjs 与 merge-pr.mjs 共用，纯 Node 无第三方依赖）。
//
// 核心不变量：
//   1. 「Quality Gate」聚合检查（workflowName === 'Quality Gate'，name === 'Quality Gate' 或 'Quality Gate / Quality Gate'）
//      必须存在、全部已完成，且按完成时间（completedAt || startedAt）降序的最新一次结论严格为 SUCCESS；
//      SKIPPED / NEUTRAL / CANCELLED / TIMED_OUT / FAILURE / 缺失一律拒合（#2230 草稿跳过、#254）。
//      绝不按数字 runId 判「Quality Gate」先后：PR #2230 上草稿 run 51738604100（06:20:43Z SKIPPED）的
//      runId 大于转待审重跑 51738603865（07:05:39Z SUCCESS）。
//   2. 同 commit 同 workflow 下被严格更大 runId 且全绿的 Quality Gate 运行取代的旧轮 CANCELLED 占位条目可忽略
//      （保留 #2215 / 23bcc4f4d3 语义；旧轮真实 FAILURE / IN_PROGRESS 仍 fail-closed）。
//   3. PR Body 检查统一委托给 ./prBodyCheck.mjs（单一主人）。
//   4. 其余非 Quality Gate 检查保留既有语义：仅允许 COMPLETED 且结论在 SUCCESS / SKIPPED / NEUTRAL 内（供路径作用域跳过的可选 job 如 Mac Package 正常放行）。
import { PR_BODY_CHECK_NAME, PR_BODY_WORKFLOW_NAME, isPrBodyCheckEntry, prBodyCheckVerdict } from './prBodyCheck.mjs'

export const QUALITY_GATE_WORKFLOW_NAME = 'Quality Gate'
export const QUALITY_GATE_CHECK_NAME = 'Quality Gate'

const SUCCESS_CONCLUSIONS = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL'])
const HARD_FAILURE_CONCLUSIONS = new Set(['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED', 'STALE'])
const PENDING_STATUS_STATES = new Set(['PENDING', 'EXPECTED'])
const ACTIONS_RUN_PATH_RE = /^\/([^/]+\/[^/]+)\/actions\/runs\/([1-9]\d*)(?:\/|$)/

const checkTimestamp = (value) => {
  const ms = Date.parse(value ?? '')
  return Number.isFinite(ms) ? ms : 0
}

/** 识别 Quality Gate 工作流的聚合 job（不接受 StatusContext 或其他工作流同名检查）。 */
export const isQualityGateCheckEntry = (entry) => {
  if (!entry || entry.__typename === 'StatusContext') return false
  const name = String(entry.name ?? '').trim()
  const workflow = entry.workflowName === undefined || entry.workflowName === null
    ? QUALITY_GATE_WORKFLOW_NAME
    : String(entry.workflowName).trim()
  return workflow === QUALITY_GATE_WORKFLOW_NAME
    && (name === QUALITY_GATE_CHECK_NAME || name === `${QUALITY_GATE_WORKFLOW_NAME} / ${QUALITY_GATE_CHECK_NAME}`)
}

/**
 * 严格判定「Quality Gate」聚合检查：
 *   - 缺失 → missing（拒合）
 *   - 任一在跑 → pending（拒合）
 *   - 存在无法排序的条目（缺失 completedAt 与 startedAt）且含非 SUCCESS → failure（拒合）
 *   - 按 completedAt || startedAt 取最新一组（并列时间戳全检查），必须全部为 SUCCESS（拒绝 SKIPPED / NEUTRAL / CANCELLED / TIMED_OUT / FAILURE）
 */
export function qualityGateCheckVerdict(rollup) {
  const runs = (Array.isArray(rollup) ? rollup : []).filter(isQualityGateCheckEntry)
  if (runs.length === 0) {
    return {
      ok: false,
      state: 'missing',
      conclusion: 'MISSING',
      line: `✖ PR 当前 head 上没有「${QUALITY_GATE_CHECK_NAME}」检查（草稿、尚未触发或检查列表缺失），拒绝合并`,
    }
  }
  if (runs.some((run) => String(run.status ?? '').toUpperCase() !== 'COMPLETED')) {
    return {
      ok: false,
      state: 'pending',
      line: `✖ 「${QUALITY_GATE_CHECK_NAME}」检查还在跑：等跑完变绿再合并`,
    }
  }
  const scored = runs.map((entry) => ({
    entry,
    ts: checkTimestamp(entry.completedAt) || checkTimestamp(entry.startedAt),
  }))
  if (scored.some((item) => item.ts === 0)) {
    const bad = scored.find((item) => String(item.entry.conclusion ?? '').toUpperCase() !== 'SUCCESS')
    if (bad) {
      const conclusion = String(bad.entry.conclusion ?? '').toUpperCase() || 'UNKNOWN'
      return {
        ok: false,
        state: 'failure',
        conclusion,
        line: `✖ 「${QUALITY_GATE_CHECK_NAME}」检查存在无法排序的 ${conclusion} 记录${bad.entry.detailsUrl ? `（${bad.entry.detailsUrl}）` : ''}：必须严格为 SUCCESS`,
      }
    }
    return {
      ok: true,
      state: 'success',
      conclusion: 'SUCCESS',
      line: `✅ 「${QUALITY_GATE_CHECK_NAME}」检查在 PR 当前 head 上是绿的`,
    }
  }
  const maxTs = Math.max(...scored.map((item) => item.ts))
  const latestRuns = scored.filter((item) => item.ts === maxTs).map((item) => item.entry)
  const bad = latestRuns.find((entry) => String(entry.conclusion ?? '').toUpperCase() !== 'SUCCESS')
  if (bad) {
    const conclusion = String(bad.conclusion ?? '').toUpperCase() || 'UNKNOWN'
    return {
      ok: false,
      state: 'failure',
      conclusion,
      line: `✖ 「${QUALITY_GATE_CHECK_NAME}」检查最新一次是 ${conclusion}${bad.detailsUrl ? `（${bad.detailsUrl}）` : ''}：必须严格为 SUCCESS（拒绝 ${conclusion}）`,
    }
  }
  return {
    ok: true,
    state: 'success',
    conclusion: 'SUCCESS',
    line: `✅ 「${QUALITY_GATE_CHECK_NAME}」检查在 PR 当前 head 上是绿的`,
  }
}

/** 从 GitHub Actions detailsUrl 解析 `{ repo, runId }`（BigInt）；缺失、非 https://github.com 或无法解析一律返回 null。 */
function extractActionsRunInfo(detailsUrl) {
  if (typeof detailsUrl !== 'string' || !detailsUrl.trim()) return null
  let parsed
  try {
    parsed = new URL(detailsUrl.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com' || parsed.username || parsed.password) {
    return null
  }
  const match = ACTIONS_RUN_PATH_RE.exec(parsed.pathname)
  if (!match) return null
  return {
    repo: match[1].toLowerCase(),
    runId: BigInt(match[2]),
  }
}

function isCheckGroupPassing(entries, { strictSuccess = false } = {}) {
  const isGreen = strictSuccess
    ? (entry) => String(entry.conclusion ?? '').toUpperCase() === 'SUCCESS'
    : (entry) => SUCCESS_CONCLUSIONS.has(String(entry.conclusion ?? '').toUpperCase())
  if (entries.some((entry) => String(entry.status ?? '').toUpperCase() !== 'COMPLETED')) return false
  if (entries.length === 1) return isGreen(entries[0])
  const scored = entries.map((entry) => ({ entry, ts: checkTimestamp(entry.completedAt) || checkTimestamp(entry.startedAt) }))
  if (scored.some((item) => item.ts === 0)) return scored.every((item) => isGreen(item.entry))
  const maxTs = Math.max(...scored.map((item) => item.ts))
  return scored.filter((item) => item.ts === maxTs).every((item) => isGreen(item.entry))
}

/**
 * 找出每个 `(repo, workflowName)` 中已全部完成、无失败、且其 `Quality Gate` 检查结论严格为 `SUCCESS` 的最大数字 runId。
 * 仅用于判定同 commit 同 workflow 的旧一轮 `CANCELLED` 条目是否已被严格更新的一轮取代；其余结论与在跑条目绝不忽略。
 */
function findMaxGreenQualityGateRunIds(validEntries) {
  const runsByWorkflow = new Map()
  for (const entry of validEntries) {
    if (entry.__typename === 'StatusContext') continue
    const workflow = String(entry.workflowName ?? '').trim()
    if (!workflow) continue
    const runInfo = extractActionsRunInfo(entry.detailsUrl)
    if (!runInfo) continue
    const wfKey = `${runInfo.repo}::${workflow}`
    if (!runsByWorkflow.has(wfKey)) runsByWorkflow.set(wfKey, new Map())
    const runMap = runsByWorkflow.get(wfKey)
    if (!runMap.has(runInfo.runId)) runMap.set(runInfo.runId, [])
    runMap.get(runInfo.runId).push(entry)
  }

  const maxGreenRunId = new Map()
  for (const [wfKey, runMap] of runsByWorkflow.entries()) {
    for (const [runId, entries] of runMap.entries()) {
      const byName = new Map()
      for (const entry of entries) {
        const name = String(entry.name ?? '').trim() || '(unnamed)'
        if (!byName.has(name)) byName.set(name, [])
        byName.get(name).push(entry)
      }
      const gateEntries = byName.get(QUALITY_GATE_CHECK_NAME)
      if (!gateEntries || !isCheckGroupPassing(gateEntries, { strictSuccess: true })) continue
      if (![...byName.values()].every((group) => isCheckGroupPassing(group))) continue
      const current = maxGreenRunId.get(wfKey)
      if (current === undefined || runId > current) maxGreenRunId.set(wfKey, runId)
    }
  }
  return maxGreenRunId
}

/** 校验 head 上所有检查均已完成且通过，且「Quality Gate」最新一次严格为 SUCCESS；空列表或非数组一律 fail-closed。 */
export function verifyChecksGreen(rollup) {
  if (!Array.isArray(rollup)) {
    return { ok: false, pending: [], failed: [], line: '✖ 无法读取 PR 检查列表（statusCheckRollup 缺失或不是数组）' }
  }
  if (rollup.length === 0) {
    return { ok: false, pending: [], failed: [], line: '✖ PR 当前 head 没有任何检查记录（statusCheckRollup 为空），拒绝合并' }
  }
  const validEntries = rollup.filter((entry) => entry && typeof entry === 'object')
  const maxGreenRunIds = findMaxGreenQualityGateRunIds(validEntries)
  const isSupersededCancelled = (entry) => {
    if (entry.__typename === 'StatusContext') return false
    if (String(entry.status ?? '').toUpperCase() !== 'COMPLETED') return false
    if (String(entry.conclusion ?? '').toUpperCase() !== 'CANCELLED') return false
    const workflow = String(entry.workflowName ?? '').trim()
    if (!workflow) return false
    const runInfo = extractActionsRunInfo(entry.detailsUrl)
    if (!runInfo) return false
    const newerRunId = maxGreenRunIds.get(`${runInfo.repo}::${workflow}`)
    return newerRunId !== undefined && newerRunId > runInfo.runId
  }

  const byKey = new Map()
  let superseded = 0
  for (const entry of validEntries) {
    if (isPrBodyCheckEntry(entry)) continue
    if (isSupersededCancelled(entry)) {
      superseded += 1
      continue
    }
    if (isQualityGateCheckEntry(entry)) {
      // Quality Gate 的缺失 / 在跑 / SKIPPED / NEUTRAL / CANCELLED 及跨 runId 先后由 qualityGateCheckVerdict 按时间戳统一裁决；
      // 旧轮硬失败（FAILURE / TIMED_OUT / STARTUP_FAILURE 等）仍留在这里 fail-closed。
      const status = String(entry.status ?? '').toUpperCase()
      const conclusion = String(entry.conclusion ?? '').toUpperCase()
      if (status !== 'COMPLETED' || !HARD_FAILURE_CONCLUSIONS.has(conclusion)) continue
    }
    const isStatus = entry.__typename === 'StatusContext'
    const name = String(isStatus ? entry.context ?? '' : entry.name ?? '').trim() || '(unnamed)'
    const workflow = isStatus ? '' : String(entry.workflowName ?? '')
    const runInfo = isStatus ? null : extractActionsRunInfo(entry.detailsUrl)
    const isCancelledCheck = !isStatus
      && String(entry.status ?? '').toUpperCase() === 'COMPLETED'
      && String(entry.conclusion ?? '').toUpperCase() === 'CANCELLED'
    const key = isStatus
      ? `status:${name}`
      : runInfo
        ? `check:${workflow}::${name}::run:${runInfo.repo}:${runInfo.runId}`
        : isCancelledCheck
          ? `check:${workflow}::${name}::cancelled-unidentifiable`
          : `check:${workflow}::${name}`
    const label = !isStatus && workflow ? `${workflow} / ${name}` : name
    if (!byKey.has(key)) byKey.set(key, { label, runs: [] })
    byKey.get(key).runs.push(entry)
  }
  const prBodyLabel = `${PR_BODY_WORKFLOW_NAME} / ${PR_BODY_CHECK_NAME}`
  const qgLabel = `${QUALITY_GATE_WORKFLOW_NAME} / ${QUALITY_GATE_CHECK_NAME}`
  // PR Body 允许同 commit 随正文编辑反复重跑，唯一判据归 scripts/lib/prBodyCheck.mjs；缺失时由 merge-preflight 拦截，此处不拦无 PR Body 的旧夹具。
  const prBodyVerdict = prBodyCheckVerdict(validEntries)
  const hasPrBody = prBodyVerdict.state !== 'missing'
  const qgVerdict = qualityGateCheckVerdict(validEntries)
  if (byKey.size === 0 && !hasPrBody && qgVerdict.state === 'missing') {
    return { ok: false, pending: [], failed: [], line: '✖ PR 检查列表没有有效条目，拒绝合并' }
  }
  const isEntryGreen = (entry) => entry.__typename === 'StatusContext'
    ? String(entry.state ?? '').toUpperCase() === 'SUCCESS'
    : SUCCESS_CONCLUSIONS.has(String(entry.conclusion ?? '').toUpperCase())
  const statusOf = (entry) => entry.__typename === 'StatusContext'
    ? (String(entry.state ?? '').toUpperCase() || 'UNKNOWN')
    : (String(entry.conclusion ?? '').toUpperCase() || 'UNKNOWN')
  const pending = []
  const failed = []
  const pushUnique = (list, item) => { if (!list.includes(item)) list.push(item) }
  for (const { label, runs } of byKey.values()) {
    const isPending = (entry) => entry.__typename === 'StatusContext'
      ? PENDING_STATUS_STATES.has(String(entry.state ?? '').toUpperCase())
      : String(entry.status ?? '').toUpperCase() !== 'COMPLETED'
    if (runs.some(isPending)) {
      pushUnique(pending, label)
      continue
    }
    if (runs.length === 1) {
      if (!isEntryGreen(runs[0])) pushUnique(failed, `${label} (${statusOf(runs[0])})`)
      continue
    }
    const scored = runs.map((entry) => ({ entry, ts: checkTimestamp(entry.completedAt) || checkTimestamp(entry.startedAt) }))
    // 同名重跑中若有缺失时间戳，无法可靠判定先后 → 任一失败即 fail-closed
    if (scored.some((item) => item.ts === 0)) {
      const bad = scored.find((item) => !isEntryGreen(item.entry))
      if (bad) pushUnique(failed, `${label} (${statusOf(bad.entry)})`)
      continue
    }
    const maxTs = Math.max(...scored.map((item) => item.ts))
    const latestRuns = scored.filter((item) => item.ts === maxTs)
    const bad = latestRuns.find((item) => !isEntryGreen(item.entry))
    if (bad) pushUnique(failed, `${label} (${statusOf(bad.entry)})`)
  }
  if (hasPrBody) {
    if (prBodyVerdict.state === 'pending') pushUnique(pending, prBodyLabel)
    else if (prBodyVerdict.state === 'failure') pushUnique(failed, `${prBodyLabel} (${prBodyVerdict.conclusion || 'UNKNOWN'})`)
  }
  if (qgVerdict.state === 'pending') pushUnique(pending, qgLabel)
  else if (qgVerdict.state === 'missing') pushUnique(failed, `${qgLabel} (MISSING)`)
  else if (qgVerdict.state === 'failure') pushUnique(failed, `${qgLabel} (${qgVerdict.conclusion || 'UNKNOWN'})`)

  const totalChecks = byKey.size + (hasPrBody ? 1 : 0) + (qgVerdict.state !== 'missing' ? 1 : 0)
  if (pending.length > 0 || failed.length > 0) {
    const parts = []
    if (pending.length > 0) parts.push(`仍在跑：${pending.join('、')}`)
    if (failed.length > 0) parts.push(`未通过：${failed.join('、')}`)
    return { ok: false, pending, failed, line: `✖ PR 当前 head 检查未全部通过（${parts.join('；')}）` }
  }
  const suffix = superseded > 0 ? `（已忽略被更新一轮 Quality Gate 成功取代的 ${superseded} 条 CANCELLED 记录）` : ''
  return { ok: true, pending: [], failed: [], superseded, line: `✅ PR 当前 head 全部 ${totalChecks} 项检查均已完成且通过${suffix}` }
}
