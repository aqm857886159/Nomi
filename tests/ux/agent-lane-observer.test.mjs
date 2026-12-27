import { makeTempDir } from '../../scripts/_test-temp.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { laneDiskSnapshot, laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'

const folders = []
afterEach(() => { for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true }) })
function fixture(records) {
  const root = makeTempDir('nomi-lane-observer-')
  folders.push(root)
  const folder = path.join(root, '.nomi', 'agent-sessions', '--nomi-lane-main--')
  fs.mkdirSync(folder, { recursive: true })
  const file = path.join(folder, 'session.jsonl')
  fs.writeFileSync(file, [...records.map((record) => JSON.stringify(record)), ''].join('\n'))
  return { root, file }
}
const header = {
  type: 'session',
  version: 3,
  id: 'session-1',
  timestamp: '2026-11-28T00:00:00.000Z',
  cwd: '/nomi-lane/main',
}

test('observes committed SessionManager v3 entries without changing roles, entries, order or bytes', () => {
  const user = { type: 'message', id: 'user-1', parentId: null, timestamp: '2026-11-28T00:00:01.000Z', message: { role: 'nomi.input', content: 'A real input' } }
  const note = { type: 'custom', id: 'note-1', parentId: 'user-1', timestamp: '2026-11-28T00:00:02.000Z', customType: 'nomi.ui.task', data: { productionRunId: 'run-1' } }
  const reply = { type: 'message', id: 'assistant-1', parentId: 'note-1', timestamp: '2026-11-28T00:00:03.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Reply' }] } }
  const input = fixture([header, user, note, reply])
  const before = fs.readFileSync(input.file, 'utf8')
  const [session] = readLaneTranscripts(input.root)
  expect(session).toMatchObject({ laneName: 'main', sessionId: 'session-1', bytes: before })
  expect(session.entries).toEqual([user, note, reply])
  expect(laneMessages(session)).toEqual([user.message, reply.message])
  expect(laneDiskSnapshot(input.root)).toEqual({ [path.relative(input.root, input.file)]: before })
  expect(fs.readFileSync(input.file, 'utf8')).toBe(before)
})

test('reads creator input the same way whether it was written before or after the custom_message change', () => {
  const at = { id: 'user-1', parentId: null, timestamp: '2026-12-27T00:00:01.000Z' }
  const context = { attachments: [{ assetId: 'a1', version: 1 }] }
  const written = [
    { type: 'message', ...at, message: { role: 'nomi.input', content: '一句话', context } },
    { type: 'custom_message', ...at, customType: 'nomi.input', content: '一句话', display: true, details: context },
  ].map((entry) => readLaneTranscripts(fixture([header, entry]).root)[0].entries)
  expect(written[1]).toEqual(written[0])
})

test('retains complete records when a live append has an incomplete final line', () => {
  const input = fixture([header])
  fs.appendFileSync(input.file, '{"type":"message","id":"partial"')
  expect(readLaneTranscripts(input.root)[0].entries).toEqual([])
  expect(readLaneTranscripts(input.root)[0].bytes).toContain('{"type":"message","id":"partial"')
})

test('rejects retired formats and never treats a legacy Host file as lane evidence', () => {
  const retiredV4 = fixture([{ v: 4, kind: 'header', storageVersion: 1, id: 'legacy-v4', createdAt: 1, cwd: '/nomi-lane/main' }])
  expect(() => readLaneTranscripts(retiredV4.root)).toThrow(/current pi JSONL header/)
  const retiredV2 = fixture([{ type: 'session', version: 2, id: 'legacy-v2', timestamp: '2026-11-28T00:00:00.000Z', cwd: '/nomi-lane/main' }])
  expect(() => readLaneTranscripts(retiredV2.root)).toThrow(/current pi JSONL header/)
  fs.rmSync(path.join(retiredV4.root, '.nomi', 'agent-sessions'), { recursive: true })
  fs.writeFileSync(path.join(retiredV4.root, '.nomi', 'agent-session.json'), '{"messages":[]}')
  expect(readLaneTranscripts(retiredV4.root)).toEqual([])
})

test('a transcript deleted between listing and reading is no longer part of the observation', () => {
  // 删对话时 app 可能正好在「列出来之后、读之前」删掉文件（2026-09-24 Windows 真机撞到 ENOENT）。
  const input = fixture([header])
  const gone = path.join(path.dirname(input.file), 'deleted.jsonl')
  fs.writeFileSync(gone, `${JSON.stringify({ ...header, id: 'session-gone' })}\n`)
  const read = fs.readFileSync
  const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...rest) => {
    if (file === gone) { fs.rmSync(gone); return read(file, ...rest) }
    return read(file, ...rest)
  })
  try {
    expect(readLaneTranscripts(input.root).map((session) => session.sessionId)).toEqual(['session-1'])
  } finally { spy.mockRestore() }
  // 别的读错误照抛，不被当成「消失了」吞掉。
  const broken = vi.spyOn(fs, 'readFileSync').mockImplementation(() => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) })
  try { expect(() => readLaneTranscripts(input.root)).toThrow(/denied/) } finally { broken.mockRestore() }
})
