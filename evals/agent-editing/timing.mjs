// Where one trial's waiting went, read from the trace the app writes beside its conversation
// (`<session id>.trace/trace.jsonl`, `timing` from electron/agentLane/lanePhaseTiming.mts).
// Numbers only: no text, key or path leaves the isolated copy.
import fs from 'node:fs'
import path from 'node:path'

export const phases = [['queueMs', '排队'], ['firstTokenMs', '等模型第一个字'], ['writingMs', '模型写'], ['toolMs', '工具执行'], ['confirmMs', '等点确认']]

// One missing number empties its own phase only. A partial sum would read as a shorter wait.
const total = values => values.every(Number.isFinite) ? values.reduce((sum, value) => sum + value, 0) : null

function turnsOf(projectRoot) {
  const root = path.join(projectRoot, '.nomi', 'agent-sessions')
  if (!fs.existsSync(root)) return []
  return fs.readdirSync(root, { recursive: true }).map(String)
    .filter(file => file.endsWith('.trace' + path.sep + 'trace.jsonl'))
    .flatMap(file => fs.readFileSync(path.join(root, file), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line).timing))
}

export function readTiming(projectRoot) {
  let turns = []
  try { turns = turnsOf(projectRoot) } catch { /* unreadable reads as missing, and the summary says so */ }
  if (!turns.length || turns.some(turn => !turn)) return { requests: null, ...Object.fromEntries(phases.map(([key]) => [key, null])) }
  const requests = turns.flatMap(turn => turn.model), calls = turns.flatMap(turn => turn.calls)
  const ran = calls.filter(call => !call.blocked)
  return {
    requests: requests.length,
    queueMs: total(turns.map(turn => turn.queue.durationMs)),
    firstTokenMs: requests.length ? total(requests.map(request => request.ttftMs)) : null,
    writingMs: requests.length ? total(requests.map(r => Number.isFinite(r.ttftMs) ? r.durationMs - r.ttftMs : null)) : null,
    // Calls of one batch can overlap; the batch already holds their union.
    toolMs: ran.every(call => call.execute) ? total(turns.flatMap(turn => turn.batches.map(batch => batch.executeUnionMs))) : null,
    confirmMs: ran.every(call => call.approval) ? total(calls.filter(call => call.approval?.waitedForUser).map(call => call.approval.durationMs)) : null,
  }
}

// The only way a trial's folder goes: its numbers are copied out first, finished or not.
export function retire({ tempRoot, projectRoot, trial, evidence, save }) {
  try {
    trial.timing = readTiming(projectRoot)
    if (evidence) save({ ...evidence, timing: trial.timing })
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3 })
  }
}
