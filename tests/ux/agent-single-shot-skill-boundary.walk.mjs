#!/usr/bin/env node
// A rejected single-shot leaves history empty until the first conversation turn.
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { assertOutsideRepo } from './uiDriverOptions.mjs'
import { expect } from './_assert.mjs'
import { flattenRequestText } from './agent-runtime-fixture.mjs'
import { CREATION_PANEL, createRuntimeWalk, expandResidentPanel, sendCreation, waitForV4TurnIdle } from './agent-runtime-walk-support.mjs'
import { laneDiskSnapshot, readLaneTranscripts } from './agent-lane-observer.mjs'

const output = process.env.NOMI_WALK_OUT || process.env.EVIDENCE_DIR
process.env.NOMI_WALK_OUT = output ? assertOutsideRepo(output) : makeTempDir('agent-single-shot-skill-boundary-')
process.env.EVIDENCE_DIR = process.env.NOMI_WALK_OUT
const walk = await createRuntimeWalk('single-shot-skill-boundary')
let failure
try {
  const { win } = await walk.start({ first: true })
  const { projectId, projectRoot } = await walk.newProject()
  const before = laneDiskSnapshot(projectRoot)
  expect(before).toEqual({})
  const result = await win.evaluate((id) => window.nomiDesktop.agentLane.send({
    kind: 'single-shot', requestId: 'missing-installed-skill', projectId: id,
    featureKey: 'fixture-negative-control', prompt: 'No provider request is allowed.',
    context: { approvalPolicy: { mode: 'request' }, skillKey: 'fixture.nonexistent-installed-skill' },
  }), projectId)
  expect(result).toMatchObject({ ok: false, code: 'agent_skill_unavailable', diagnostic: 'agent_skill_unavailable' })
  expect(walk.fixture.requests).toHaveLength(0)
  expect(laneDiskSnapshot(projectRoot)).toEqual(before)
  walk.fixture.assertClean()

  const prompt = '请记住这个项目的代号是蓝桥。'
  const reply = '已记住项目代号蓝桥。'
  walk.fixture.expectText({
    label: 'first conversation turn after the missing skill rejection',
    match: (body) => flattenRequestText(body).includes(prompt),
    reply: { type: 'text', text: reply },
  })
  await expandResidentPanel(win)
  expect(readLaneTranscripts(projectRoot)).toHaveLength(0)
  await sendCreation(win, prompt)
  await waitForV4TurnIdle(win, {
    panel: CREATION_PANEL,
    settledBy: win.locator(CREATION_PANEL).getByText(reply, { exact: true }),
  })
  await expect.poll(() => readLaneTranscripts(projectRoot).length).toBe(1)
  expect(walk.fixture.requests).toHaveLength(1)
  walk.fixture.assertClean()
  walk.report.verified = ['explicit-missing-skill-is-rejected-before-provider-and-history',
    'first-conversation-turn-persists-one-transcript']
} catch (error) { failure = error; process.exitCode = 1 }
finally { await walk.finish(failure) }
