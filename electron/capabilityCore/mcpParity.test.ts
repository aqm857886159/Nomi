import { describe, expect, it, vi } from 'vitest'
import { LANE_MODEL_TOOL_CATALOG, LANE_DEFERRED_TOOL_CATALOG } from '../agentLane/laneToolCatalog'
import { toPublishedJsonSchema } from '../shared/agentCapabilities/modelVisibleJsonSchema'
import { transportSchemaFromZod } from './mcpTransportSchemaFromZod'
import { MCP_TOOL_RESOLVER, presentTimelineRead } from './mcpToolCatalog'
import { createMcpProtocol } from './mcpProtocol'
import { productionRunToolDescriptors } from '../shared/agentCapabilities/productionRunDescriptors'
import { createTimelineLaneTools } from '../agentLane/laneTimelineTools'
import { createLaneTools } from '../agentLane/laneTools.mjs'
import { PREVIEW_MAX_BASE64, timelineEditPlanModelSchema } from '../shared/agentCapabilities/timelineRead'
import { TIMELINE_TOOLS } from '../shared/timeline/timelineTools'
import { McpConnectionAuthenticationError } from './mcpConnectionContext'

const lane = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG]

describe('B6 external MCP parity', () => {
  it('publishes the exact lane timeline plan, not a second field table', () => {
    const actual = MCP_TOOL_RESOLVER.resolve('nomi_timeline_edit')!.inputSchema as {
      type: string, properties: { plan: unknown },
    }
    // 对外还是一整批：`plan` 从契约上的 `timelineEditPlanModelSchema` 机械派生，没有第二份字段表；应用内那几个小工具不上这一面。
    expect(Object.keys(TIMELINE_TOOLS).filter(name => !lane.some(tool => tool.name === name) || MCP_TOOL_RESOLVER.resolve(name))).toEqual([])
    const expected = transportSchemaFromZod(timelineEditPlanModelSchema, { label: 'timelinePlan' })
    expect(actual.type).toBe('object')
    expect(actual).not.toHaveProperty('$ref')
    expect(actual.properties.plan).toEqual({ ...expected, description: '[for preview, apply] Required.' })
  })

  it('retains production semantic field types and bounds inside the external envelope', () => {
    const fields = (name: keyof typeof productionRunToolDescriptors) =>
      toPublishedJsonSchema(productionRunToolDescriptors[name].parameters).properties as Record<string, unknown>
    const external = (name: string) => MCP_TOOL_RESOLVER.resolve(name)!.inputSchema.properties as Record<string, unknown>
    const brief = external('nomi_run_start').brief as { properties: Record<string, unknown> }
    const { playbook: _playbook, playbookVersion: _version, ...semanticBrief } = fields('start_production_run')
    expect(brief.properties).toMatchObject(semanticBrief)
    const { action, ...control } = fields('control_production_run')
    expect(external('nomi_run_control')).toMatchObject({ ...control, action: { enum: ['pause', 'resume', 'set_trust'] } })
    expect(external('nomi_run_cancel').runId).toEqual(control.runId)
    expect(action).toMatchObject({ enum: expect.arrayContaining(['cancel']) })
    expect(external('nomi_run_gate')).toMatchObject(fields('decide_production_gate'))
    expect(external('nomi_run_gate')).toMatchObject(fields('materialize_production_storyboard'))
    expect(external('nomi_artifact_review')).toMatchObject(fields('revise_production_artifact'))
  })

  it.each(['initialize', 'tools/list', 'tools/call', 'resources/list', 'resources/read', 'prompts/list', 'prompts/get'])(
    'rejects unverified %s before any invocation and preserves the typed code', async method => {
      const frames: unknown[] = []
      const invoke = vi.fn(async () => ({}))
      const protocol = createMcpProtocol({ send: frame => frames.push(frame), invoke, isAppOpen: () => false,
        getAuthenticatedClient: () => { throw new McpConnectionAuthenticationError() },
      })
      try {
        protocol.handleIncoming({ id: 1, method, params: { name: 'nomi_project_create', arguments: {} } })
        await vi.waitFor(() => expect(frames).toHaveLength(1))
        expect(frames[0]).toMatchObject({ id: 1, error: { code: -32001, data: { code: 'mcp_connection_unauthenticated' } } })
        expect(invoke).not.toHaveBeenCalled()
      } finally { protocol.dispose() }
    },
  )
})

describe('timeline composite read', () => {
  const tool = MCP_TOOL_RESOLVER.resolve('nomi_read')!
  const build = (args: Record<string, unknown>) => tool.build({ target: 'timeline', ...args })
  const lease = { leaseHandle: 'test-lease' }
  const metadata = { operation: 'preview_timeline', projectId: 'p', frame: 0, revision: 'abc',
    aspectRatio: '16:9', width: 768, height: 432 }
  const image = { type: 'image', mimeType: 'image/jpeg', data: '/9j/2Q==' }

  it('supports whole and range calls and selects preview only with frame', () => {
    expect(tool.runtimeInputSchema.required).toEqual(['target'])
    expect(tool.inputSchema.properties).toMatchObject({ startFrame: { minimum: 0 }, endFrame: { minimum: 1 }, frame: { minimum: 0 } })
    expect(() => build({})).toThrow()
    expect(() => build({ ...lease, startFrame: 0 })).toThrow()
    expect(build(lease)).toEqual({ ...lease, operation: 'read_timeline' })
    const range = { ...lease, startFrame: 0, endFrame: 2 }
    expect(build(range)).toEqual({ ...range, operation: 'inspect_timeline_range' })
    expect(build({ ...lease, frame: 0 })).toEqual({ ...lease, operation: 'preview_timeline', frame: 0 })
    expect(() => build({ ...range, frame: 1 })).toThrow()
    expect(() => build({ ...lease, frame: -1 })).toThrow()
    expect(() => build({ ...lease, frame: [1, 2] })).toThrow()
  })

  it.each(['supported', 'unknown'] as const)('delivers the same native image and metadata in both profiles (%s)', async support => {
    const result = { ...metadata, image }
    const external = presentTimelineRead(result)
    const read = vi.fn(async () => result)
    const preview = createLaneTools(createTimelineLaneTools({ read, imageInput: () => support }))
      .find(t => t.name === 'preview_timeline')!
    expect(preview.replay).toBe('safe')
    const internal = await preview.execute('read', { frame: 0 }, new AbortController().signal)
    for (const content of [internal.content, external.content]) {
      expect(content).toEqual([{ type: 'text', text: expect.any(String) }, image])
      expect(content[0].type === 'text' && JSON.parse(content[0].text)).toEqual(metadata)
    }
    expect(internal.details).toEqual(metadata)
    expect(external.structuredContent).toEqual(metadata)
    expect(read).toHaveBeenCalledWith({ operation: 'preview_timeline', frame: 0 }, expect.anything())
  })

  it('rejects explicitly unsupported vision before dispatch and rejects unbounded or malformed output', async () => {
    const read = vi.fn()
    const preview = createLaneTools(createTimelineLaneTools({ read, imageInput: () => 'unsupported' }))
      .find(t => t.name === 'preview_timeline')!
    await expect(preview.execute('read', { frame: 0 }, new AbortController().signal)).rejects.toThrow(/cannot receive images/)
    expect(read).not.toHaveBeenCalled()
    for (const data of ['fake', '/9j/' + 'A'.repeat(PREVIEW_MAX_BASE64)]) {
      expect(() => presentTimelineRead({ ...metadata, image: { ...image, data } })).toThrow('capability_output_invalid')
    }
    expect(() => presentTimelineRead({ ...metadata, image, extra: image.data })).toThrow()
  })
})
