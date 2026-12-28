import React from 'react'
import { expect, it } from 'vitest'
import type { LanePart, LaneProjection, LaneToolMeta } from '../../../../electron/shared/agentLane/laneContracts'
import fixture from '../../../../tests/agent-runtime/__fixtures__/lane-projection.json'
import { laneViewTestLabels } from '../../../../tests/fixtures/laneViewTestLabels'
import { laneViewModel } from '../lane/laneViewModel'
import { collapseV4Flow } from './agentPanelV4Collapse'
import { useV4DockStatus } from './agentPanelV4DockStatus'
import { createReactTestRenderer } from './testReactRenderer'

const user = (sequence: number): LanePart => ({
  sequence, entrySeq: sequence + 1, contentIndex: 0, entryId: String(sequence), kind: 'user', text: 'Check the film.',
})
function step(sequence: number, status: 'in_progress' | 'failed' | 'completed', meta: LaneToolMeta = {}, name = 'preview_timeline'): LanePart {
  return {
    sequence, entrySeq: sequence + 1, contentIndex: 0, kind: 'tool',
    toolCall: {
      toolCallId: String(sequence), title: name, name, kind: 'other',
      status, rawInput: {}, _meta: { nomi: meta },
    },
  }
}

it('keeps a stopped preview out of the done hint, including when the previous hint was still visible', ({ onTestFinished }) => {
  const host = createReactTestRenderer()
  onTestFinished(() => host.close())
  const settled = { status: 'done', faceStatus: 'done' }
  const idle = { status: 'idle', faceStatus: 'idle' }
  let dock: ReturnType<typeof useV4DockStatus>
  function Probe(props: { parts: LanePart[]; running: boolean; failed: boolean }) {
    const view = laneViewModel({ ...(fixture as unknown as LaneProjection), parts: props.parts, running: props.running }, laneViewTestLabels)
    dock = useV4DockStatus({ ...view, conversation: 'project-a:lane-a', pendingCount: 0, failed: props.failed })
    return null
  }
  function frame(parts: LanePart[], running: boolean, failed = false) {
    host.render(React.createElement(Probe, { parts, running, failed }))
    host.flushPassiveEffects()
    return dock
  }
  const first = [user(0), step(1, 'completed')]
  frame([user(0), step(1, 'in_progress')], true)
  expect(frame(first, false)).toEqual(settled)

  const second = [...first, user(2)]
  frame([...second, step(3, 'in_progress')], true)
  const stopped = [...second, step(3, 'failed', { stopOutcome: 'stopped' })]
  expect(frame(stopped, false)).toEqual(idle)
  const again = [...stopped, user(4)]
  frame([...again, step(5, 'in_progress')], true)
  expect(frame([...again, step(5, 'completed')], false)).toEqual(settled)

  frame([user(6), step(7, 'in_progress', {}, 'move_clips')], true)
  const unknown = [user(6), step(7, 'failed', { stopOutcome: 'check' }, 'move_clips')]
  expect(frame(unknown, false)).toEqual(idle)
  expect(frame(unknown, false, true)).toEqual({ status: 'failed', faceStatus: 'failed' })
})

it('reprojects the old stopped preview separately from the next completed preview', () => {
  const parts = [user(0), step(1, 'failed', { stopOutcome: 'stopped' }), user(2), step(3, 'completed')]
  const model = laneViewModel({ ...(fixture as unknown as LaneProjection), parts, running: false }, laneViewTestLabels)
  const flow = collapseV4Flow(model.items, key => key, undefined, false)
  const processes = flow.filter(item => item.kind === 'process')
  expect(processes).toHaveLength(2)
  expect(processes[0]?.details?.map(detail => detail.item)).toMatchObject([
    { kind: 'tool', receipt: { status: 'output-denied', stopOutcome: 'stopped' } },
  ])
  expect(processes[1]?.details?.map(detail => detail.item)).toMatchObject([
    { kind: 'tool', receipt: { status: 'output-available' } },
  ])
})
