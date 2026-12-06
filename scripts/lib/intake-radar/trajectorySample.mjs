// Read one turn at a time. Only opt-in local sampling reads dialogue, never the aggregate report.
import { require as tsxRequire } from 'tsx/cjs/api'
const { redactLogValue } = tsxRequire('../../../electron/logging/redact.ts', import.meta.url)
const { redactResidentSensitiveText } = tsxRequire('../../../src/workbench/ai/resident/residentToolText.ts', import.meta.url)

export function safeIdentifier(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][\w./:-]{0,119}$/.test(value) || value.includes('://')) return null
  return redactLogValue(value) === value && redactResidentSensitiveText(value) === value ? value : null
}

export function* trajectoryTurns(events, versionOf) {
  for (const event of events) {
    if (event.eventName !== 'agent.trajectory.submitted' || !event.props) continue
    const envelope = event.props
    for (const turn of Array.isArray(envelope.turns) ? envelope.turns : [envelope]) {
      if (!turn || typeof turn !== 'object') continue
      const tools = turn.steps ?? turn.tools ?? turn['nomi.turn.tool_calls']
      const outcome = turn.result ?? turn.outcome ?? turn.status ?? turn['gen_ai.response.finish_reasons']?.[0]
      if (!Array.isArray(tools) || typeof outcome !== 'string') continue
      const models = turn['gen_ai.request.model']
      const model = safeIdentifier(turn.model ?? envelope.model)
        ?? (Array.isArray(models) ? [...new Set(models.map(safeIdentifier).filter(Boolean))].sort().join(' + ') : '')
      yield { turn, tools, outcome, model: model || 'unknown', version: versionOf({ ...event, version: turn.version ?? envelope.version ?? event.version }),
        contentAllowed: envelope.contentIncluded !== false && turn.contentIncluded !== false }
    }
  }
}

function toolFacts(step) {
  const code = step?.code ?? step?.result?.code ?? step?.failureCode ?? step?.['nomi.tool.failure_code']
  const rejected = step?.errorKind === 'arg_rejected' || Boolean(step?.rejectedFields?.length || step?.issues?.length)
    || code === 'tool_arguments_invalid' || code === 'laneTool.tool_arguments_invalid'
  return {
    name: safeIdentifier(step?.tool ?? step?.toolName ?? step?.name ?? step?.['gen_ai.tool.name']),
    rejected,
    failed: rejected || step?.result === 'failure' || step?.failed === true || step?.isError === true || step?.errorKind === 'domain_failed' || step?.['nomi.tool.failed'] === true || Boolean(code),
  }
}

export function summarizeTrajectories(turns, ratio) {
  const groups = new Map()
  for (const { turn, tools, outcome, model, version } of turns) {
    const key = `${model}|${version}`
    const row = groups.get(key) ?? { model, version, turns: 0, successes: 0, firstTry: 0, firstTryKnown: 0,
      calls: 0, rejected: 0, repeatedFailures: 0, maxConsecutiveFailures: 0 }
    row.turns++
    let lastFailed = null
    let streak = 0
    let hadFailure = false
    for (const step of tools) {
      if (!step || typeof step !== 'object') continue
      const { name, rejected, failed } = toolFacts(step)
      row.calls++
      if (rejected) row.rejected++
      hadFailure ||= failed
      streak = name && failed ? (lastFailed === name ? streak + 1 : 1) : 0
      if (streak > 1) row.repeatedFailures++
      lastFailed = failed ? name : null
      row.maxConsecutiveFailures = Math.max(row.maxConsecutiveFailures, streak)
    }
    const success = outcome === 'success' || outcome === 'completed'
    if (success) row.successes++
    const retries = turn.retryCount ?? turn['nomi.turn.retry_count']
    const observedRetries = Number.isSafeInteger(retries) && retries >= 0
    const retriedStep = tools.some(step => step?.retryCount > 0 || step?.retryOf)
    const firstAttempt = observedRetries ? retries === 0 : tools.length > 0 && tools.every(step => step?.retryCount === 0)
    // A successful legacy turn without retry telemetry cannot prove a first-try pass.
    if (!success || hadFailure || retriedStep || observedRetries || firstAttempt) row.firstTryKnown++
    if (success && !hadFailure && !retriedStep && firstAttempt) row.firstTry++
    groups.set(key, row)
  }
  return [...groups.values()].map(row => ({ ...row, rejectionRate: ratio(row.rejected, row.calls),
    successRate: ratio(row.successes, row.turns), firstTryRate: ratio(row.firstTry, row.firstTryKnown) }))
    .sort((a, b) => a.model.localeCompare(b.model) || a.version.localeCompare(b.version, 'en', { numeric: true }))
}

function preview(value) {
  if (typeof value !== 'string') return null
  // Omit a whole excerpt containing contact details or a credential assignment. Only two dialogue fields are readable.
  if (/@|\b\d[\d ()-]{8,}\d\b|(?:password|token|secret|authorization|api[_ -]?key)["']?\s*[:=]/i.test(value)) return '[redacted]'
  return redactLogValue(redactResidentSensitiveText(value))
}

export function sampleTurns(turns, limit) {
  const samples = []
  for (const { turn, tools, model, version, outcome, contentAllowed } of turns) {
    if (samples.length >= limit) break
    samples.push({ model, version, outcome: safeIdentifier(outcome), tools: tools.map(toolFacts),
      input: contentAllowed ? preview(turn['gen_ai.input.messages'] ?? turn.prompt) : null,
      output: contentAllowed ? preview(turn['gen_ai.output.messages'] ?? turn.response) : null })
  }
  return samples
}
