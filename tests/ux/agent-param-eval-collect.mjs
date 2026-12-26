// 参数题库跑器的「取证」：从一个项目目录读出这一题的轨迹、草稿计划、画布概况。全部读盘，不信 Agent 自述。
import fs from 'node:fs'
import path from 'node:path'

import { laneMessageText, laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import { annotateRetries } from './askback-trajectory.mjs'

/** 读原生 run 快照；尚无快照的固定夹具读事件日志末态（坏文件记名字）。 */
export function readRunJsons(projectDir) {
  const root = path.join(projectDir, '.nomi', 'runs')
  const runs = []
  const unreadable = []
  if (!fs.existsSync(root)) return { runs, unreadable }
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = path.join(root, entry.name, 'run.json')
    const events = path.join(root, entry.name, 'events.ndjson')
    if (!fs.existsSync(file) && !fs.existsSync(events)) continue
    try {
      if (fs.existsSync(file)) runs.push(JSON.parse(fs.readFileSync(file, 'utf8')))
      else {
        const last = fs.readFileSync(events, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse).at(-1)
        if (!last?.payload?.run) throw new Error('Missing run in event journal')
        runs.push(last.payload.run)
      }
    } catch { unreadable.push(entry.name) }
  }
  return { runs, unreadable }
}

/** A document owns its latest design, including edits and appends made after the run. */
export function readDraftPlans(projectDir) {
  const { runs, unreadable } = readRunJsons(projectDir)
  const file = path.join(projectDir, '.nomi', 'project.json')
  if (!fs.existsSync(file)) return { runs, unreadable }
  const designs = Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).payload?.storyboardDesignsByDocumentId ?? {}).flat()
  const current = new Map()
  for (const { id, plan, createdAt } of designs) {
    if (!id || !Array.isArray(plan?.shots) || current.has(id)) throw new Error('Missing or ambiguous storyboard')
    const anchors = plan.anchors ?? []
    const shots = [...anchors, ...plan.shots].map((row, index) => {
      const anchor = index < anchors.length
      const parameters = { ...row.params }
      if (!anchor && row.durationSec != null) {
        const saved = parameters.duration ?? parameters.durationSeconds
        if (saved != null && Number.parseFloat(String(saved)) !== row.durationSec) parameters.durationConflict = saved
        parameters.duration = row.durationSec
      }
      return {
        shotId: anchor ? row.id : row.shotId ?? 'shot-' + row.index, role: anchor ? 'anchor' : 'shot',
        title: row.name ?? row.title, anchorIds: row.anchorIds,
        candidate: { prompt: row.prompt ?? row.description, modelId: row.modelKey, providerId: row.modelVendor,
          parameters, references: Object.values(row.referenceBindings ?? {}).flat() },
      }
    })
    current.set(id, { runId: id, createdAt, generationPlan: { operationId: id, shots } })
  }
  const independent = runs.filter((item) => {
    const run = item.run ?? item
    return !current.has(run.generationPlan?.operationId ?? run.runId)
  })
  return { runs: [...independent, ...current.values()], unreadable }
}

/** Only save identities and directed edges, never node metadata values or media URLs.
 * Called directly in the test window so a still-pending project save cannot hide the last edit. */
export function canvasSummary(canvas = window.__nomiCanvasStore.getState()) {
  const nodes = Array.isArray(canvas?.nodes) ? canvas.nodes : []
  const edges = Array.isArray(canvas?.edges) ? canvas.edges : []
  return {
    nodes: nodes.map(({ id, kind, title, prompt, status, meta }) => ({
      id, kind, title, prompt, status, metaKeys: Object.keys(meta ?? {}),
      runId: meta?.productionRunId, shotId: meta?.productionShotId,
    })),
    edges: edges.map(({ source, target, mode }) => ({ source, target, mode })),
  }
}

/** Disk evidence for failed walks where the window is gone. */
export function readCanvasSummary(projectDir) {
  const file = path.join(projectDir, '.nomi', 'project.json')
  return canvasSummary(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8'))?.payload?.generationCanvas ?? {} : {})
}

/** 只认本轮最后一次工具回执之后的助手正文。 */
export function lastAssistantText(projectDir) {
  let last = ''
  for (const session of readLaneTranscripts(projectDir)) {
    for (const message of laneMessages(session)) {
      if (message.role === 'user' || message.role === 'toolResult') last = ''
      if (message.role !== 'assistant') continue
      const text = laneMessageText(message).trim()
      if (text) last = text
    }
  }
  return last
}

/** 先切段再标重试，避免预演错误污染测试；userSays 只挂在测试段第一调用。 */
export function taskTrajectory(task, calls, preludeCalls = 0) {
  return [
    ...annotateRetries(calls.slice(0, preludeCalls)).map((call) => ({ ...call, caseId: task.id, phase: 'prelude' })),
    ...annotateRetries(calls.slice(preludeCalls)).map((call, index) => ({ ...call, caseId: task.id, phase: 'test', ...(index === 0 ? { userSays: task.say } : {}) })),
  ]
}
