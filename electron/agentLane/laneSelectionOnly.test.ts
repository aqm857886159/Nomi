import { expect, it } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { CANVAS_READ_CAPABILITY } from '../shared/agentCapabilities/canvasRead'
import { createCanvasLaneTools } from './laneCanvasTools'
import { openLane } from './laneHost.mts'
import { LANE_DEFERRED_TOOL_CATALOG, LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'
import { bindLaneTool } from './laneRuntimePort'

const look = CANVAS_READ_CAPABILITY.aliases.pi
const prompt = { kind: 'prompt', text: 'Which of my selected cards are videos?' } as const
const pick = (i: number) => ({ resultId: 'original-' + i, versionNo: 1 })
type Request = {
  tools?: { function: { name: string } }[]
  messages: { role: string; content: unknown; tool_call_id?: string }[]
}

async function fixture(tool: string, change: 'switch' | 'delete' | 'none',
  exercise: (state: {
    lane: Awaited<ReturnType<typeof openLane>>
    requests: Request[]
    events: string[]
    ordinary: () => void
  }) => Promise<void>) {
  const projectDir = makeTempDir('lane-selected-read-')
  const nodes = Array.from({ length: 44 }, (_, i) => ({
    id: 'node-' + i, kind: i % 2 ? 'video' : 'image', title: i === 0 || i === 2 ? 'Same title' : 'Card ' + i,
    status: i === 0 || i === 2 ? 'success' as const : 'idle' as const,
    position: { x: i, y: 0 }, versions: i === 0 || i === 2 ? [pick(i)] : [],
    prompt: 'private-prompt', url: 'nomi-local://asset/hidden',
  }))
  const items = nodes.slice(0, 40).map(n => ({
    targetId: n.id, revision: '7', ...(n.versions[0] ? { canvasResult: n.versions[0] } : {}),
  }))
  const data = { revision: '7', selectedNodeIds: items.map(item => item.targetId), nodes }
  const events: string[] = []
  const requests: Request[] = []
  let scoped = true
  const options = {
    capture: () => ({
      approvalPolicy: { mode: 'direct' as const }, ...(scoped ? { readSelection: { items } } : {}),
    }),
    readCanvasSelection: async () => data,
    activate: () => {}, rewritePayload: (value: unknown) => value,
    providerContent: async (message: { content: string }) => message.content,
  }
  const canvas = createCanvasLaneTools({
    read: async () => { events.push('whole canvas'); throw new Error('unexpected whole canvas') },
    readPricedOverview: async () => { events.push('prices'); return null },
    write: async () => { events.push('write'); throw new Error('unexpected write') },
  })
  const script = bindLaneTool(LANE_MODEL_TOOL_CATALOG.find(spec => spec.name === 'read_script')!, async () => {
    events.push('read_script')
    return { ok: true, text: 'script body' }
  })
  const generate = bindLaneTool(LANE_DEFERRED_TOOL_CATALOG.find(spec => spec.name === 'generate')!, async () => {
    events.push('generate')
    throw new Error('unexpected generation')
  })
  const tools = [...canvas, script, generate]
  const calls = tool === look ? [{ name: look, args: {} }] : [
    { name: 'link_canvas_nodes', args: { links: [{ fromId: 'node-0', toId: 'node-1', role: 'character_ref' }] } },
    { name: 'generate', args: { shotIds: ['node-1'] } },
    { name: tool, args: {} },
  ]
  try {
    // A missing registration or invalid arguments must not count as a refusal.
    for (const { name, args } of calls) {
      expect(tools.find(candidate => candidate.name === name)?.schema.safeParse(args).success).toBe(true)
    }
    const lane = await openLane({
      projectDir, tools, systemPrompt: 'Fixture.', input: options,
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'm1',
        baseURL: 'http://127.0.0.1:1/v1', authType: 'none', contextWindow: 96000 },
      approval: { hasUserInterface: false, spendPolicy: () => ({ mode: 'direct' }) },
      limits: { maxModelRequests: 2 },
      toolLifecycle: {
        prepare: async call => { events.push('prepare:' + call.toolName) },
        approved: async call => { events.push('approved:' + call.toolName) },
        settled: () => {},
      },
      // The transport itself is in memory. Mutate the fixture only after accepting the user's question.
      fetch: async (_url, init) => {
        const request: Request = JSON.parse(String(init?.body))
        requests.push(request)
        const call = requests.length === 1
        if (call && change !== 'none') {
          data.selectedNodeIds = ['node-43']
          data.revision = '8'
          nodes[0].versions = [{ resultId: 'new-cover', versionNo: 2 }, ...(change === 'switch' ? [pick(0)] : [])]
        }
        const delta = call ? { role: 'assistant', tool_calls: calls.map(({ name, args }, index) => ({
          index, id: index === 0 ? 'call_one' : 'call_' + index, type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        })) } : { role: 'assistant', content: 'End of transport probe.' }
        const chunk = (part: object, reason: string | null) => 'data: ' + JSON.stringify({
          id: 'chatcmpl-fixture', object: 'chat.completion.chunk', created: 1, model: 'm1',
          choices: [{ index: 0, delta: part, finish_reason: reason }],
        }) + '\n\n'
        return new Response(chunk(delta, null) + chunk({}, call ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } })
      },
    })
    try {
      await lane.execute(prompt)
      await exercise({ lane, requests, events, ordinary: () => { scoped = false } })
    } finally {
      await lane.close()
    }
  } finally {
    cleanupTestTemp(projectDir)
  }
}

const names = (body: Request) => body.tools?.map(entry => entry.function.name)

it('uses just the forty sent IDs and the exact two same-title versions after a cover switch', async () => {
  await fixture(look, 'switch', async ({ requests, events }) => {
    expect(requests).toHaveLength(2)
    for (const body of requests) expect(names(body)).toEqual([look])
    expect(events).toEqual(['prepare:' + look, 'approved:' + look])
    const receipt = requests[1].messages.find(m => m.role === 'tool' && m.tool_call_id === 'call_one')
    const rows = String(receipt?.content).split('\n').filter(line => line.startsWith('- node-'))
    expect(rows.map(row => row.slice(2).split(' | ')[0]).sort()).toEqual(
      Array.from({ length: 40 }, (_, i) => 'node-' + i).sort())
    expect(rows.filter(row => row.includes(' | video | '))).toHaveLength(20)
    expect(rows.filter(row => row.includes('Same title'))).toHaveLength(2)
    for (const id of [0, 2]) expect(rows.find(row => row.startsWith('- node-' + id + ' | '))).toContain('original-' + id)
    expect(JSON.stringify(requests)).not.toMatch(/node-4[0-3]|new-cover|private-prompt|nomi-local:|script body/)
  })
})

it('rejects valid link, generation and extra read calls before preparation and restores ordinary tools next turn', async () => {
  await fixture('read_script', 'none', async ({ lane, requests, events, ordinary }) => {
    expect(lane.projection().parts.filter(part => part.kind === 'tool')).toMatchObject([
      { toolCall: { toolCallId: 'call_one', name: 'link_canvas_nodes', status: 'failed' } },
      { toolCall: { toolCallId: 'call_1', name: 'generate', status: 'failed' } },
      { toolCall: { toolCallId: 'call_2', name: 'read_script', status: 'failed' } },
    ])
    expect(requests).toHaveLength(1)
    expect(events).toEqual([])
    for (const body of requests) expect(names(body)).toEqual([look])
    ordinary()
    const start = requests.length
    await lane.execute({ ...prompt, text: 'A separate question.' })
    expect(requests).toHaveLength(start + 1)
    expect(names(requests[start])).toEqual(expect.arrayContaining([look, 'link_canvas_nodes', 'generate', 'read_script']))
    expect(events).toEqual([])
    expect(JSON.stringify(requests[start].messages)).not.toContain('call_one')
  })
})

it('stops before another request or ordinary canvas fallback if the original version was deleted', async () => {
  await fixture(look, 'delete', async ({ lane, requests, events }) => {
    expect(lane.projection().parts.filter(part => part.kind === 'tool')).toMatchObject([
      { toolCall: { toolCallId: 'call_one', name: look, status: 'failed' } },
    ])
    expect(requests).toHaveLength(1)
    expect(events).toEqual(['prepare:' + look, 'approved:' + look])
    expect(JSON.stringify(requests)).not.toMatch(/original-0|new-cover|node-43/)
  })
})
