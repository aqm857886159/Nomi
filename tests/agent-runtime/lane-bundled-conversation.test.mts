import assert from 'node:assert/strict'
import test from 'node:test'
import { seedBundledConversation } from '../../electron/agentLane/laneBundledConversation.mjs'
import { openLaneSession } from '../../electron/agentLane/laneSession.mjs'
import { openLaneWorkspace } from '../../electron/agentLane/laneWorkspace.mjs'
import { createLaneFixture } from './laneFixture.mjs'

const laneName = '冬禾护手霜'
const turns = [
  { role: 'user', text: '接着剪吧' },
  { role: 'assistant', text: '剪好了，你听一遍。' },
  { role: 'user', text: '第二段剪短一秒' },
  { role: 'assistant', text: '已剪短。' },
] as const

test('a bundled conversation opens as an ordinary one: right order, no usage, no "imported" notice', async t => {
  const fixture = await createLaneFixture(t, [])
  await seedBundledConversation({ projectDir: fixture.projectDir, laneName, turns })
  const workspace = await openLaneWorkspace(fixture.options)
  t.after(() => workspace.close())
  const { lanes, active } = workspace.projection()
  assert.deepEqual(lanes.map(lane => lane.laneName), [laneName])
  assert.equal(active.lane, laneName)
  assert.deepEqual(active.parts.map(part => part.kind), ['user', 'assistant-text', 'user', 'assistant-text'])
  assert.deepEqual(active.parts.map(part => 'text' in part ? part.text : ''), turns.map(turn => turn.text))
  assert.equal(active.legacy, undefined)
  assert.equal(active.usage.totalTokens ?? 0, 0)
})

test('interrupted half way, the next try only writes what is missing', async t => {
  const fixture = await createLaneFixture(t, [])
  await seedBundledConversation({ projectDir: fixture.projectDir, laneName, turns: turns.slice(0, 1) })
  await seedBundledConversation({ projectDir: fixture.projectDir, laneName, turns })
  await seedBundledConversation({ projectDir: fixture.projectDir, laneName, turns })
  const { session, release } = await openLaneSession({ projectDir: fixture.projectDir, laneName, readOnly: true })
  t.after(release)
  assert.equal(session.entries().filter(entry => entry.type === 'message').length, turns.length)
})
