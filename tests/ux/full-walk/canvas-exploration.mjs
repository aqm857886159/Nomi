import { classifyEgress } from './egress.mjs'

export function inspectCanvasEgress(entries, vendorHosts) {
  const guard = classifyEgress(entries, vendorHosts)
  let failure = null
  if (guard.guardErrors.length) failure = 'guard-error'
  else if (entries.some(({ kind }) => kind === 'unparsable')) failure = 'unreadable-guard-log'
  else if (guard.vendor.length) failure = 'egress-to-real-vendor: ' + guard.vendor[0].host
  else if (!guard.guardReady) failure = 'guard-not-ready'
  return { ...guard, failure }
}

/** Screen-space count rendered in one visible batch header. */
export function readCompletionCount(label) {
  const counts = /([0-9]+)\s*\/\s*([0-9]+)/.exec(label)
  if (!counts) throw new Error('Batch completion count is absent from the visible header: ' + label)
  return { completed: Number(counts[1]), total: Number(counts[2]) }
}

/** Use with an unchanged batch whose supplier is holding every accepted job in processing. */
export function queuedCancellationViolation(before, after) {
  if (before.total !== after.total || before.completed !== 0) {
    throw new Error('Expected the same batch with zero completed jobs before cancellation')
  }
  return after.completed > before.completed || after.summaryCompleted > before.summaryCompleted ? 'cancel-increases-completed' : null
}

export function summarizeInventory(scenes, clicks) {
  const controls = new Map()
  const clicked = new Set(clicks.map(({ id }) => id))
  for (const { stage, controls: visible } of scenes) {
    for (const control of visible) {
      if (!controls.has(control.id)) controls.set(control.id, { ...control, seenIn: [], clicked: clicked.has(control.id) })
      controls.get(control.id).seenIn.push(stage)
    }
  }
  const rows = [...controls.values()]
  return { discovered: rows.length, clicked: rows.filter((row) => row.clicked).length, controls: rows }
}

/** Match a new visible clip to the original image observed in the canvas lightbox. */
export function findNewImageClip(before, clips, source) {
  return source ? clips.find(({ id, imageSources }) => id && !before.includes(id) && imageSources.includes(source)) : undefined
}

export function processingSplitFailure(snapshot, promptsByTitle) {
  const { batchId, completed, summaryCompleted, total, rows, submissions } = snapshot
  const queued = rows.filter(({ group }) => group === 'queued')
  const running = rows.filter(({ group }) => group === 'running')
  if (!batchId || total !== promptsByTitle.size || completed !== 0 || summaryCompleted !== 0
    || rows.length !== total || !queued.length || !running.length || queued.length + running.length !== total
    || new Set(rows.map(({ id }) => id)).size !== total
    || new Set(rows.map(({ title }) => title)).size !== total
    || rows.some(({ id, nodeId, title }) => !id || !nodeId || !promptsByTitle.has(title))) {
    return 'uncovered: no identifiable batch with running and queued rows'
  }
  // A synchronous image response contributes an images record but never has a task ID or polls.
  if (submissions.length !== running.length || new Set(submissions.map(({ taskId }) => taskId)).size !== running.length
    || running.some(({ title }) => submissions.filter(({ prompt, taskId, acceptedAt, polls }) =>
      prompt === promptsByTitle.get(title) && taskId && acceptedAt > 0 && polls > 0).length !== 1)) {
    return 'uncovered: visible running rows lack matching accepted task IDs and processing polls'
  }
  return null
}

export function cancellationEvidenceFailure(before, after, cancelledText) {
  if (before.batchId !== after.batchId || before.total !== after.total || after.rows.length !== before.rows.length) {
    return 'uncovered: cannot observe cancellation in the same batch'
  }
  if (!Number.isSafeInteger(after.summaryCompleted)) return 'uncovered: cannot read the completed count in the task header'
  for (const row of before.rows) {
    const current = after.rows.find(({ id, nodeId, title }) => id === row.id && nodeId === row.nodeId && title === row.title)
    if (row.group === 'queued') {
      if (current?.group !== 'done' || !current.text.split(/\r?\n/).some((line) => line.trim() === cancelledText)) {
        return 'uncovered: a previously queued row has no visible cancellation outcome'
      }
    } else if (current?.group !== 'running') {
      return 'uncovered: an accepted row did not remain running after cancellation'
    }
  }
  if (after.submissions.length !== before.submissions.length || before.submissions.some(({ taskId, prompt, polls }) =>
    !after.submissions.some((record) => record.taskId === taskId && record.prompt === prompt && record.polls > polls))) {
    return 'uncovered: accepted tasks lack continuing processing polls, or the batch submitted additional jobs'
  }
  return null
}

/** Match each decoded delivery to its original receiver task, persisted run and current image version. */
export function acceptedDeliveries(stopped, settled, nodes, promptsByTitle) {
  return stopped.rows.filter(({ group }) => group === 'running').flatMap((row) => {
    const original = stopped.submissions.find(({ prompt }) => prompt === promptsByTitle.get(row.title))
    if (!original?.taskId) return []
    const finalRecord = settled.submissions.find(({ taskId, prompt }) => taskId === original.taskId && prompt === original.prompt)
    const finalRow = settled.rows.find(({ id, nodeId }) => id === row.id && nodeId === row.nodeId)
    const node = nodes.find(({ id }) => id === row.nodeId)
    const result = node?.result
    if (!finalRecord || finalRecord.polls <= original.polls || finalRow?.group !== 'done'
      || !finalRow.decodedImage || result?.type !== 'image' || !result.id || !result.url?.startsWith('nomi-local://asset/')) return []
    const run = node.runs?.find(({ taskId, resultId, status }) => taskId === original.taskId && resultId === result.id && status === 'success')
    return run ? [{ nodeId: row.nodeId, taskId: run.taskId, resultId: result.id }] : []
  })
}

export function settledBatchViolation(stopped, settled, deliveries, cancelledText) {
  if (settled.submissions.length !== stopped.submissions.length || stopped.submissions.some(({ taskId, prompt }) =>
    !settled.submissions.some((record) => record.taskId === taskId && record.prompt === prompt))) return 'cancelled-batch-submitted-more-work'
  if (settled.batchId !== stopped.batchId || settled.total !== stopped.total || settled.rows.length !== stopped.rows.length) {
    return 'cancelled-batch-identity-changed'
  }
  const wasCancelled = ({ text }) => text.split(/\r?\n/).some((line) => line.trim() === cancelledText)
  for (const row of stopped.rows.filter(wasCancelled)) {
    const finalRow = settled.rows.find(({ id, nodeId }) => id === row.id && nodeId === row.nodeId)
    if (finalRow?.group !== 'done' || !wasCancelled(finalRow) || finalRow.decodedImage) return 'cancelled-item-did-not-stay-cancelled'
  }
  if (deliveries.length !== stopped.submissions.length) return 'accepted-items-did-not-deliver'
  return settled.completed !== deliveries.length || settled.summaryCompleted !== deliveries.length
    ? 'settled-count-disagrees-with-delivery'
    : null
}
