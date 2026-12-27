import fs from 'node:fs'
import path from 'node:path'
import { createPatch } from 'diff'
import { laneMessages, laneMessageText } from './agent-lane-observer.mjs'

const line = id => id + '\u3000清晨的渔港，雾还没散。老渔民阿福把缆绳一圈圈绕在木桩上，远处的汽笛声压着浪头，他回头看了一眼空荡荡的码头，像是在等一个不会回来的人。'
const scenes = [1, 2, 3]
export function longScript(rounds) {
  const length = Math.max(75, Math.ceil(rounds / scenes.length))
  return scenes.map(scene => [`第${scene}场 · 海港`,
    ...Array.from({ length }, (_, i) => line(`${scene}-${i + 1}`))].join('\n')).join('\n\n')
}

// Keep the long script and rotate scenes. Each request names one unique, still unedited paragraph.
export function scriptEdit(round) {
  const scene = scenes[(round - 1) % scenes.length]
  const id = `${scene}-${Math.ceil(round / scenes.length)}`
  const replacement = `${id} 雾笼渔港，阿福系好缆绳，回望空码头。`
  const ask = `第 ${round} 轮：先读全文，再收紧第${scene}场。请把文稿中选中的 ${id} 段原样替换为「${replacement}」，写回文稿，其余内容保持不变。`
  return { round, ask, original: line(id), replacement }
}

// Bound by the actual prompt and its next input within one lane. An absent turn cannot shift the rest.
export function turnTranscript(sessions, ask) {
  const inputs = []
  const cached = []
  let costUsd = 0
  let endsAt = 0
  const replyTexts = []
  const toolCalls = []
  let matches = 0
  let assistantFailed = false
  let last
  for (const session of sessions) {
    const calls = new Map()
    let inTurn = false
    for (const message of laneMessages(session)) {
      if (message.role === 'user' || message.role === 'nomi.input') {
        inTurn = laneMessageText(message) === ask
        if (inTurn) matches += 1
        continue
      }
      if (!inTurn) continue
      last = message
      if (message.role === 'toolResult') {
        const call = calls.get(message.toolCallId)
        if (call?.id && call.name === message.toolName) call.ok = message.isError === false
      }
      if (message.role !== 'assistant') continue
      const { usage, stopReason } = message
      if (usage) {
        inputs.push((Number(usage.input) || 0) + (Number(usage.cacheRead) || 0) + (Number(usage.cacheWrite) || 0))
        cached.push(Number(usage.cacheRead) || 0)
        costUsd += Number(usage.cost?.total) || 0
        endsAt = inputs.at(-1) + (Number(usage.output) || 0)
      }
      if (stopReason === 'error' || stopReason === 'aborted') assistantFailed = true
      const text = laneMessageText(message)
      if (text) replyTexts.push(text)
      for (const part of Array.isArray(message.content) ? message.content : []) {
        if (part.type !== 'toolCall') continue
        const call = { id: part.id, name: part.name, where: part.arguments?.where, scope: part.arguments?.scope, ok: null }
        toolCalls.push(call)
        calls.set(call.id, call)
      }
    }
  }
  const complete = matches === 1 && last?.role === 'assistant' && last.stopReason === 'stop' && !!laneMessageText(last).trim()
  const wrote = toolCalls.some(call => call.name === 'write_script' && call.ok)
  return { inputs, cached, costUsd, endsAt, replyTexts, toolCalls, assistantFailed, complete, matches, wrote }
}

export function judgeTurn(edit, before, after, transcript, harnessError) {
  const { round, ask, original, replacement } = edit
  const reasons = []
  if (harnessError) reasons.push(harnessError)
  if (!transcript.complete || transcript.assistantFailed) reasons.push('missing, ambiguous or failed assistant turn')
  if (!transcript.wrote) reasons.push('no successful write_script')
  if (!before?.id || !after?.id) reasons.push('missing persisted document')
  else if (before.id !== after.id) reasons.push('active document changed')
  else if (before.text === after.text) reasons.push('persisted document unchanged')
  else if (!before.text.split('\n').includes(original) || after.text !== before.text.replace(original, replacement)) {
    reasons.push('saved script differs from the requested single replacement')
  }
  const diff = before && after && before.text !== after.text ? createPatch(before.id, before.text, after.text) : ''
  return { round, ask, ...transcript, before, after, diff, harnessError, passed: !reasons.length, reason: reasons.join(', ') }
}

export function turnEvidenceDirectory(outputDir) {
  return fs.mkdtempSync(path.join(outputDir, 'long-chat-'))
}

export function saveTurn(directory, turn) {
  const file = path.join(directory, `turn-${turn.round}.json`)
  fs.writeFileSync(file, JSON.stringify(turn, null, 2) + '\n')
  return file
}
