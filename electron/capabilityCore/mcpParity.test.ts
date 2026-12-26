import { describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/client'
import { InMemoryTransport } from '@modelcontextprotocol/server'
import { LANE_MODEL_TOOL_CATALOG, LANE_DEFERRED_TOOL_CATALOG } from '../agentLane/laneToolCatalog'
import { toPublishedJsonSchema } from '../shared/agentCapabilities/modelVisibleJsonSchema'
import { transportSchemaFromZod } from './mcpTransportSchemaFromZod'
import { TIMELINE_EDIT_NAME_ONLY_NOTES } from './mcpCapabilityProjection'
import { MCP_TOOL_RESOLVER, presentTimelineRead } from './mcpToolCatalog'
import { createMcpProtocol, createNomiMcpServer } from './mcpProtocol'
import { createTestMcpHost } from './__tests__/mcpHostTestUtils'
import { productionRunToolDescriptors } from '../shared/agentCapabilities/productionRunDescriptors'
import { createTimelineLaneTools } from '../agentLane/laneTimelineTools'
import { createLaneTools } from '../agentLane/laneTools.mjs'
import { timelineEditPlanModelSchema } from '../shared/agentCapabilities/timelineRead'
import { FILM_IMAGE_MAX_BASE64, noPicture } from '../shared/agentCapabilities/filmSheet'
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
    const expected = transportSchemaFromZod(timelineEditPlanModelSchema, { label: 'timelinePlan', omitNotes: TIMELINE_EDIT_NAME_ONLY_NOTES })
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
  const build = (args: Record<string, unknown>) => tool.build(args)
  const lease = { leaseHandle: 'test-lease' }
  const range = { startFrame: 30, endFrame: 90 }
  const facts = { operation: 'preview_timeline', projectId: 'p', revision: 'abc', aspectRatio: '16:9', fps: 30, ...range,
    captionsChecked: 2, findings: [{ clipId: 'shot', startFrame: 30, endFrame: 60, time: '0:01.00-0:02.00', verdict: 'usable' }, { startFrame: 60, endFrame: 90, time: '0:02.00-0:03.00', verdict: 'broken', why: 'no picture for 1.0s' }], findingsOmitted: 0, unfinished: 'Clips not fully measured yet: 1.' }
  const shown = { given: true, width: 768, height: 432, cells: [{ frame: 59, clipId: 'shot' }, { frame: 89 }] }
  const image = { type: 'image', mimeType: 'image/jpeg', data: '/9j/2Q==' }
  const film = { ...facts, picture: { ...shown, image } }

  /** 应用内那条路：模型真正收到的内容块。 */
  const inside = async (result: unknown, support: 'supported' | 'unknown' | 'unsupported') => {
    const read = vi.fn(async () => result)
    const preview = createLaneTools(createTimelineLaneTools({ read, imageInput: () => support })).find(t => t.name === 'preview_timeline')!
    expect(preview.replay).toBe('safe')
    const answer = await preview.execute('read', range, new AbortController().signal)
    expect(read).toHaveBeenCalledWith({ operation: 'preview_timeline', ...range }, expect.anything())
    return answer
  }
  /** 外部那条路：真客户端连真服务，走完校验、分派、展示。 */
  const outside = async (result: unknown) => {
    const invoke = vi.fn(async () => result)
    const nomi = createNomiMcpServer(createTestMcpHost({ invoke, isAppOpen: () => true }))
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'film-test', version: '1' })
    try {
      await Promise.all([nomi.connect(serverSide), client.connect(clientSide)])
      const answer = await client.callTool({ name: 'nomi_read', arguments: { target: 'timeline_picture', ...lease, ...range } })
      return { answer, invoke }
    } finally { await Promise.all([nomi.close(), client.close()]) }
  }

  it('reads the whole timeline or a range, and looks at the film only when asked for the picture', () => {
    expect(tool.runtimeInputSchema.required).toEqual(['target'])
    expect(tool.inputSchema.properties).toMatchObject({ startFrame: { minimum: 0 }, endFrame: { minimum: 1 }, target: { enum: expect.arrayContaining(['timeline', 'timeline_picture']) } })
    expect(tool.inputSchema.properties).not.toHaveProperty('frame')
    for (const [target, whole, part] of [['timeline', 'read_timeline', 'inspect_timeline_range'], ['timeline_picture', 'preview_timeline', 'preview_timeline']]) {
      expect(tool.resolveMethod!({ target })).toBe('timeline.read')
      expect(build({ target, ...lease })).toEqual({ ...lease, operation: whole })
      expect(build({ target, ...lease, ...range })).toEqual({ ...lease, ...range, operation: part })
      expect(() => build({ target }), 'no lease').toThrow()
      expect(() => build({ target, ...lease, startFrame: 0 }), 'one end only').toThrow()
      expect(() => build({ target, ...lease, startFrame: 9, endFrame: 9 }), 'empty range').toThrow()
      expect(() => build({ target, ...lease, frame: 0 }), 'the retired single frame').toThrow()
    }
    expect(build({ target: 'timeline', ...lease, offset: 0 })).toEqual({ ...lease, operation: 'read_timeline', offset: 0 })
    expect(() => build({ target: 'timeline_picture', ...lease, offset: 0 }), 'offset is read_timeline only').toThrow()
    expect(() => build({ target: 'timeline', ...lease, offset: 0, startFrame: 0 }), 'offset cannot mix with half range').toThrow()
  })

  it.each(['supported', 'unknown'] as const)('gives the same picture and the same findings inside and outside (%s)', async support => {
    const internal = await inside(film, support)
    const { answer: external, invoke } = await outside(film)
    expect(invoke).toHaveBeenCalledWith('timeline.read', { ...lease, ...range, operation: 'preview_timeline' }, expect.anything())
    expect(external.isError).toBeFalsy()
    for (const content of [internal.content, external.content] as Array<Array<{ type: string; text?: string }>>) {
      expect(content).toEqual([{ type: 'text', text: expect.any(String) }, image])
      expect(content[0].text).not.toContain(image.data)
      expect(JSON.parse(content[0].text!)).toEqual({ ...facts, picture: shown })
    }
    expect(internal.details).toEqual({ ...facts, picture: shown })
    expect(external.structuredContent).toEqual({ ...facts, picture: shown })
  })

  it('says so when no picture was given, and still hands over every finding', async () => {
    const unseen = { given: false, why: expect.stringMatching(/Nobody has seen how the film looks, so do not say you looked at it/) }
    const blind = await inside(film, 'unsupported')
    expect(blind.content).toEqual([{ type: 'text', text: expect.any(String) }])
    expect(blind.details).toEqual({ ...facts, picture: unseen })
    const failed = { ...facts, picture: noPicture('The sheet could not be drawn this time.') }
    const internal = await inside(failed, 'supported')
    const { answer: external } = await outside(failed)
    expect(external.content).toEqual([{ type: 'text', text: expect.any(String) }])
    expect(internal.details).toEqual({ ...facts, picture: unseen })
    expect(external.structuredContent).toEqual({ ...facts, picture: unseen })
  })

  it('rejects unbounded or malformed output', () => {
    for (const data of ['fake', '/9j/' + 'A'.repeat(FILM_IMAGE_MAX_BASE64)]) {
      expect(() => presentTimelineRead({ ...facts, picture: { ...shown, image: { ...image, data } } })).toThrow('capability_output_invalid')
    }
    expect(() => presentTimelineRead({ ...film, extra: image.data })).toThrow()
    // 没给图就写不出格子，给了图就一定有图。
    expect(() => presentTimelineRead({ ...facts, picture: shown })).toThrow()
    expect(() => presentTimelineRead({ ...facts, picture: { ...shown, given: false, why: 'x' } })).toThrow()
  })
})
