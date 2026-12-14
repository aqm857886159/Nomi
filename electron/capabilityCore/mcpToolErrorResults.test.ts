import { expect, it } from 'vitest'
import { MCP_TOOL_RESOLVER, READ_TARGETS } from './mcpToolCatalog'
import { buildToolErrorOutcome } from './mcpToolErrorResults'

const internal = /\b(?:read_timeline|save_skill|list_models|read_canvas|edit_timeline|edit_canvas)\b/
it.each(['en', 'zh-CN'] as const)('projects only external recovery directions in %s', locale => {
  const message = 'list_models read_canvas read_timeline save_skill edit_canvas edit_timeline'
  const result = buildToolErrorOutcome('nomi_canvas_edit', new Error(message), locale)
  for (const target of ['models', 'canvas', 'timeline']) expect(result.text).toContain(`nomi_read (target="${target}")`)
  expect(JSON.stringify(result)).not.toMatch(internal)
  for (const code of ['timeline_plan_invalid', 'move_overlap', 'clip_not_found', 'text_clip_not_found', 'undo_stale_revision', 'skill_invalid', 'lease_invalid']) {
    const projected = buildToolErrorOutcome('nomi_timeline_edit', { code, message, nextAction: message, details: { issues: [{ hint: message }], revision: 2 } }, locale)
    expect(JSON.stringify(projected)).not.toMatch(internal)
    expect(projected.outcome.errorCode).toBe(code)
    expect(projected.outcome.details).toMatchObject({ revision: 2, issues: [{ hint: expect.stringContaining('nomi_read') }] })
    if (code === 'skill_invalid') expect(projected.text).toContain('SKILL.md')
    else if (code !== 'lease_invalid') expect(projected.text).toContain('nomi_read (target="timeline")')
  }
})

it('routes the advertised timeline recovery to the existing leased read', () => {
  const read = MCP_TOOL_RESOLVER.resolve('nomi_read')!
  const direct = MCP_TOOL_RESOLVER.resolve('nomi_timeline_read')!
  const args = { projectId: 'p', leaseHandle: 'lease' }
  expect(READ_TARGETS).toContain('timeline')
  expect(read.resolveMethod?.({ target: 'timeline' })).toBe(direct.method)
  expect(read.build({ target: 'timeline', ...args })).toEqual(direct.build(args))
  expect(() => read.build({ target: 'timeline' })).toThrow()
})
