import { createLaneEditMemory } from '../../electron/agentLane/laneEditMemory'
import type { LaneExtendedDesktopPortsInput } from '../../electron/agentLane/laneExtendedDesktopPorts'
import type { ProjectBinding } from '../../electron/shared/projectBinding'

/** Give each lane its own real conversation. Each test supplies the adapters it exercises. */
export function extendedLaneInputs(binding: ProjectBinding): LaneExtendedDesktopPortsInput {
  const unexpected = (): never => { throw new Error('Unexpected desktop adapter call') }
  const dispose = () => undefined
  return {
    binding, memory: createLaneEditMemory(binding),
    timelineRead: { tryExecute: unexpected, dispose },
    timelineWrite: { prepare: unexpected, execute: unexpected, dispose },
    canvasWrite: { prepare: unexpected, execute: unexpected, dispose },
    phase4: { tryExecuteRead: unexpected, prepareWrite: unexpected, executeWrite: unexpected, dispose },
    transcriptRead: { tryExecute: unexpected, dispose },
    librarySearch: { tryExecute: unexpected, dispose },
    skillWrite: { prepare: unexpected, execute: unexpected, dispose },
    generation: () => undefined,
    receipts: { read: () => null },
    spendCard: { whenCardCloses: unexpected },
    areaEdit: { ask: unexpected, withdraw: unexpected },
  }
}
