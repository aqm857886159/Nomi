import { expect, it } from 'vitest'
import type { BatchPlacement } from './batchPlacement'
import type { confirmAndRunPlan, runPlanWithToasts } from './batchPlanPreview'
import type { runGroupGenerate } from './groupGenerate'

it('requires the two placement capabilities through all three entry points', () => {
  function contract(group: typeof runGroupGenerate, confirm: typeof confirmAndRunPlan, execute: typeof runPlanWithToasts,
    plan: Parameters<typeof confirmAndRunPlan>[0], project: Parameters<typeof runPlanWithToasts>[1]['project'], placement: BatchPlacement) {
    group(plan.members, placement)
    void confirm(plan, { initiator: 'user', placement })
    void execute(plan, { project, placement })
    // @ts-expect-error the group must supply a placement
    group(plan.members)
    // @ts-expect-error an initiator alone cannot place the result
    void confirm(plan, { initiator: 'user' })
    // @ts-expect-error execution must keep the originating placement
    void execute(plan, { project })
    // @ts-expect-error missing isVisible
    group(plan.members, { viewResults: placement.viewResults })
    // @ts-expect-error missing viewResults
    void confirm(plan, { initiator: 'user', placement: { isVisible: placement.isVisible } })
    // @ts-expect-error counts are derived, no presentation callback
    void execute(plan, { project, placement: { ...placement, present: placement.viewResults } })
  }
  expect(typeof contract).toBe('function')
})
