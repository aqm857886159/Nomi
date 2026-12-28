import { describe, expect, it } from 'vitest'
import { TIMELINE_OPERATIONS } from '../../../../electron/shared/timeline/timelineOperations'
import { TIMELINE_TOOLS, type TimelineToolName } from '../../../../electron/shared/timeline/timelineTools'
import { TIMELINE_OPERATION_TOOL_COVERAGE } from './timelineToolCoverage'

describe('TIMELINE_OPERATION_TOOL_COVERAGE', () => {
  it('agrees with TIMELINE_OPERATIONS and TIMELINE_TOOLS with zero drift or empty omit rationale', () => {
    const exposedTools = new Set<TimelineToolName>()
    for (const [kind, entry] of Object.entries(TIMELINE_OPERATION_TOOL_COVERAGE)) {
      const spec = (TIMELINE_OPERATIONS as Record<string, { tools: readonly string[] } | undefined>)[kind]
      if ('omit' in entry) {
        expect(entry.omit.trim().length, `${kind} omission rationale must be non-empty`).toBeGreaterThanOrEqual(10)
        expect(spec?.tools ?? [], `${kind} is marked omit but still lists tools in TIMELINE_OPERATIONS`).toEqual([])
      } else {
        expect(spec, `${kind} declared as exposed in TIMELINE_OPERATION_TOOL_COVERAGE must exist in TIMELINE_OPERATIONS`).toBeDefined()
        expect([...entry].sort(), `${kind} tool list must match TIMELINE_OPERATIONS.${kind}.tools`).toEqual([...(spec?.tools ?? [])].sort())
        for (const tool of entry) {
          expect(TIMELINE_TOOLS[tool], `${tool} must exist in TIMELINE_TOOLS`).toBeDefined()
          exposedTools.add(tool)
        }
      }
    }
    expect([...exposedTools].sort()).toEqual(Object.keys(TIMELINE_TOOLS).sort())
  })
})
