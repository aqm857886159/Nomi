// 历史小窗里每条对话的名字 = 他在里面说的第一句话。只读不存；读到就停，长对话不整份读进来。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { laneSessionCwd, laneSessionDirectory, listLaneSessions } from '../../electron/agentLane/laneSession.mjs'
import { openLaneWorkspace } from '../../electron/agentLane/laneWorkspace.mjs'
import { createLaneFixture } from './laneFixture.mjs'

const HEADER = (name: string, version: 3 | 4) => version === 3
  ? { type: 'session', version: 3, id: `id-${name}`, timestamp: '2026-12-26T10:00:00.000Z', cwd: laneSessionCwd(name) }
  : { v: 4, kind: 'header', storageVersion: 1, id: `id-${name}`, cwd: laneSessionCwd(name), createdAt: 1_700_000_000_000 }
const said = (content: string, details: object = {}) => ({ type: 'custom_message', customType: 'nomi.input', content, display: true, details })
const LINES: Record<string, readonly unknown[]> = {
  now: [{ type: 'custom', customType: 'nomi.trace', data: {} }, said('发给模型的整段上下文', { displayText: '先不生成，\n把这 6 条镜头放到画布上' }), said('第二句')],
  'old-role': [{ type: 'message', message: { role: 'nomi.input', content: '照这条爆款拆一版我的', context: {} } }],
  v4: [[{ kind: 'entry', seq: 1, type: 'message', message: { role: 'user', content: [{ type: 'text', text: '以前那版软件里说的话' }] } }]],
  'picture-only': [said('', { attachments: [{ name: 'a.png' }] }), said('后来才说的话')],
  silent: [{ type: 'model_change', modelId: 'm' }],
}

test('every conversation is named by the first thing the creator said, whichever format it was saved in', async t => {
  const projectDir = await mkdtemp(join(tmpdir(), 'nomi-title-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))
  const save = async (name: string, text: string) => {
    const directory = laneSessionDirectory(projectDir, name)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, `${name}.jsonl`), text)
  }
  for (const [name, lines] of Object.entries(LINES)) await save(name, [HEADER(name, name === 'v4' ? 4 : 3), ...lines].map(line => `${JSON.stringify(line)}\n`).join(''))
  // 找到第一句就停：它后面哪怕是坏的也不碰；开头很久都没说话的不会把整份读进来，列表照样打得开。
  await save('stops', `${JSON.stringify(HEADER('stops', 3))}\n${JSON.stringify(said('只读到这里'))}\n{坏掉的一行\n`)
  await save('long', `${JSON.stringify(HEADER('long', 3))}\n${JSON.stringify({ type: 'custom', data: 'x'.repeat(400_000) })}\n${JSON.stringify(said('太靠后了'))}\n`)

  const titles = Object.fromEntries((await listLaneSessions(projectDir)).map(lane => [lane.laneName, lane.title]))
  assert.deepEqual(titles, {
    now: '先不生成， 把这 6 条镜头放到画布上', 'old-role': '照这条爆款拆一版我的', v4: '以前那版软件里说的话',
    'picture-only': '', silent: undefined, stops: '只读到这里', long: undefined,
  })
})

test('the open conversation gets its name with the first message, and nothing extra is written to disk', async t => {
  const fixture = await createLaneFixture(t, [{ type: 'text', text: 'Fixture reply.' }])
  const workspace = await openLaneWorkspace(fixture.options)
  t.after(() => workspace.close())
  const name = () => workspace.projection().lanes.find(lane => lane.laneName === 'main')
  assert.equal(name()?.title, undefined)
  await workspace.execute({ kind: 'prompt', text: '给这条片子起五个名字' })
  assert.equal(name()?.title, '给这条片子起五个名字')
  await workspace.execute({ kind: 'lane-create', laneName: 'next' })
  assert.equal(name()?.title, '给这条片子起五个名字')
  const pointer = await readFile(join(fixture.projectDir, '.nomi', 'agent-workspace.json'), 'utf8')
  assert.deepEqual(Object.keys(JSON.parse(pointer)).sort(), ['laneName', 'sessionId'])
})
