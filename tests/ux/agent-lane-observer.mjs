// Read only the JSONL files produced by the app in an isolated walk project.
// Never open a second SDK session or reconstruct a retired Host snapshot.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

function normalizeHeaderCwd(rawCwd) {
  return String(rawCwd ?? '').replace(/\\/g, '/').replace(/^[A-Za-z]:(?=\/nomi-lane\/)/, '')
}

export function readLaneTranscripts(projectRoot) {
  const root = path.join(projectRoot, '.nomi', 'agent-sessions')
  if (!fs.existsSync(root)) return []
  const sessions = []
  // Sessions come back oldest-first, ordered by the ISO timestamp the app puts at the head of each
  // transcript's file name. `readdirSync` order is not that order: one lane folder per conversation,
  // named 「新对话 N」, sorts 10…19 ahead of 2…9. Anything that splits one flat call list back into
  // rounds by count — `askback-trajectory.mjs` does exactly that — then files every round's calls
  // under the wrong case id. Caught 2026-09-22 in run4: every per-case `trajectories/<id>.jsonl`
  // had the right length and the wrong contents. Sorting here is where it belongs: this is the
  // boundary that turns a directory into an observation sequence.
  // 列目录与读文件不是一个原子动作：app 删对话时，文件可能在「列出来之后、读之前」消失
  // （2026-09-24 Windows 真机，删对话那一步的 `expect.poll` 里撞到 ENOENT）。消失了的那条
  // 已经不在这一刻的观测里——跳过它；其它错误照抛。
  const vanished = (error) => error?.code === 'ENOENT'
  const transcripts = []
  for (const directory of fs.readdirSync(root, { withFileTypes: true })) {
    if (!directory.isDirectory() || directory.isSymbolicLink()) continue
    const folder = path.join(root, directory.name)
    let files
    try { files = fs.readdirSync(folder, { withFileTypes: true }) } catch (error) { if (vanished(error)) continue; throw error }
    for (const file of files) {
      if (!file.isFile() || file.isSymbolicLink() || !file.name.endsWith('.jsonl')) continue
      transcripts.push({ name: file.name, filePath: path.join(folder, file.name) })
    }
  }
  transcripts.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  for (const { filePath } of transcripts) {
    let bytes
    try { bytes = fs.readFileSync(filePath, 'utf8') } catch (error) { if (vanished(error)) continue; throw error }
    // A writer may currently be appending an entry. Only complete newline-terminated
    // JSONL records are committed observations; the full bytes remain available.
    const lastNewline = bytes.lastIndexOf('\n')
    if (lastNewline === -1) continue
    const lines = bytes.slice(0, lastNewline).split('\n').map((line) => line.replace(/\r$/, ''))
    if (!lines[0]) continue
    const header = JSON.parse(lines[0])
    assert.equal(header.type, 'session', 'The app must write the current pi JSONL header')
    assert.equal(header.version, 3, 'The app must write the current pi JSONL header')
    assert.equal(typeof header.id, 'string')
    assert.ok(header.id.length > 0)
    assert.equal(typeof header.timestamp, 'string')
    assert.ok(Number.isFinite(Date.parse(header.timestamp)), 'Session header carries a valid ISO timestamp')
    const normalizedCwd = normalizeHeaderCwd(header.cwd)
    assert.ok(normalizedCwd.startsWith('/nomi-lane/'), 'Lane identity comes from the actual session header')
    const entries = lines.slice(1).filter(Boolean).map((line) => {
      const entry = JSON.parse(line)
      assert.equal(typeof entry, 'object')
      assert.ok(entry !== null && !Array.isArray(entry), 'SessionManager v3 writes flat SessionEntry records')
      assert.equal(typeof entry.type, 'string')
      assert.notEqual(entry.type, 'session', 'Session header only appears once')
      assert.equal(typeof entry.id, 'string')
      // 创作者的话 2026-12-27 起存成 pi 的 `custom_message`，更早的行是自造角色。走查要问的只是「人说了什么」，
      // 两种存法在这里读成同一个样子；盘上原样的字节在 `bytes` 里。
      return entry.type === 'custom_message' && entry.customType === 'nomi.input'
        ? { type: 'message', id: entry.id, parentId: entry.parentId, timestamp: entry.timestamp,
            message: { role: 'nomi.input', content: entry.content, context: entry.details } }
        : entry
    })
    sessions.push({
      laneName: normalizedCwd.slice('/nomi-lane/'.length),
      sessionId: header.id,
      path: filePath,
      bytes,
      header,
      writes: entries,
      entries,
    })
  }
  return sessions
}

export function laneMessages(session) {
  return session.entries.filter((entry) => entry.type === 'message').map((entry) => entry.message)
}

export function laneMessageText(message) {
  return typeof message.content === 'string' ? message.content : (message.content ?? [])
    .filter((part) => part.type === 'text').map((part) => part.text).join('')
}

/** Full-file equality catches configuration, notes and branches as well as text. */
export function laneDiskSnapshot(projectRoot) {
  return Object.fromEntries(readLaneTranscripts(projectRoot).map((session) => [
    path.relative(projectRoot, session.path), session.bytes,
  ]))
}
