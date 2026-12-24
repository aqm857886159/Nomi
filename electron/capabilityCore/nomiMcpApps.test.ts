import { afterEach, describe, expect, it, vi } from 'vitest'
import { desktopT } from '../desktopStrings'
import { createMcpProtocol, type McpTransport } from './mcpProtocol'
import {
  NOMI_LIVE_DRAFT_UI_URI,
  MCP_APP_MIME_TYPE,
  MCP_UI_EXTENSION_ID,
  NOMI_LIVE_DRAFT_WIDGET_HTML,
  buildNomiRunFromProjection,
} from './mcpAppWidget'

// MCP Apps ProductionRun widget serving（扩展 io.modelcontextprotocol/ui，Stable 2026-01-26）：
// - ProductionRun tools 挂 _meta.ui.resourceUri；resources/list 含 ui:// 资源；
//   resources/read 回 text/html;profile=mcp-app 的 widget HTML。
// - 没声明的纯终端客户端会忽略 widget 扩展字段，文本结果仍可用。
// 纯逻辑（注入假 transport），不碰 electron/fs/进程。渲染在真 GUI 宿主里的效果需宿主验（本机无）。

type RpcMessage = { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code?: number; message?: string } }

class AppsHarness {
  readonly invoke = vi.fn(async (method: string, _params: Record<string, unknown>) => {
    if (method === 'skills.list') return { skills: [{ name: 'director.cinematography', directoryName: 'director-cinematography', description: '镜头语言。' }] }
    throw new Error(`意外的 invoke: ${method}`)
  })
  private protocol: ReturnType<typeof createMcpProtocol>
  private queue: RpcMessage[] = []
  private waiters: Array<(msg: RpcMessage) => void> = []

  constructor(locale: 'zh-CN' | 'en' = 'zh-CN') {
    const transport: McpTransport = {
      getLocale: () => locale,
      send: (message) => {
        const msg = message as RpcMessage
        const waiter = this.waiters.shift()
        if (waiter) waiter(msg)
        else this.queue.push(msg)
      },
      invoke: this.invoke,
      isAppOpen: () => true,
    }
    this.protocol = createMcpProtocol(transport)
  }

  private next(timeoutMs = 5000): Promise<RpcMessage> {
    const queued = this.queue.shift()
    if (queued) return Promise.resolve(queued)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('等待 MCP 消息超时')), timeoutMs)
      this.waiters.push((msg) => { clearTimeout(timer); resolve(msg) })
    })
  }

  async call(id: number, method: string, params?: Record<string, unknown>): Promise<RpcMessage> {
    this.protocol.handleIncoming({ jsonrpc: '2.0', id, method, params })
    const res = await this.next()
    expect(res.id).toBe(id)
    return res
  }

  /** 声明 UI 扩展的宿主 initialize。 */
  initUi(): Promise<RpcMessage> {
    return this.call(1, 'initialize', {
      protocolVersion: '2026-01-26',
      capabilities: { extensions: { [MCP_UI_EXTENSION_ID]: { mimeTypes: [MCP_APP_MIME_TYPE] } } },
    })
  }
  /** 纯终端客户端 initialize（不声明 UI 扩展）。 */
  initPlain(): Promise<RpcMessage> {
    return this.call(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {} })
  }
}

let h: AppsHarness | null = null
afterEach(() => { h = null })

describe('nomi-mcp · MCP Apps ProductionRun widget serving', () => {
  it('ProductionRun and operation tools advertise the live widget; nomi_generate stays retired', async () => {
    h = new AppsHarness()
    await h.initUi()
    const res = await h.call(2, 'tools/list')
    const tools = (res.result as { tools: Array<{ name: string; _meta?: Record<string, unknown> }> }).tools
    expect(tools.some((tool) => tool.name === 'nomi_generate')).toBe(false)
    // 面收敛：挂活 widget 的工具 = nomi_run_start（建 Run）+ nomi_read（run/run_events/artifact target 运行时挂 frame，name 级预声明 _meta）。
    for (const name of ['nomi_run_start', 'nomi_read', 'nomi_operation_gate', 'nomi_operation_execute']) {
      const meta = tools.find((tool) => tool.name === name)?._meta as {
        ui?: { resourceUri?: string }
        'openai/outputTemplate'?: string
      } | undefined
      expect(meta?.ui?.resourceUri).toBe(NOMI_LIVE_DRAFT_UI_URI)
      expect(meta?.['openai/outputTemplate']).toBe(NOMI_LIVE_DRAFT_UI_URI)
    }
    // 非 widget 的写工具不预声明 _meta。
    const canvasEdit = tools.find((t) => t.name === 'nomi_canvas_edit')
    expect(canvasEdit?._meta).toBeUndefined()
  })

  // 宿主按 readOnlyHint 决定要不要每次弹确认。标漏会让查询反复确认，标多会静默放行写入。
  it('只读工具标 readOnlyHint，会改/会花钱的一律不标（决定宿主要不要每次问）', async () => {
    h = new AppsHarness()
    await h.initPlain()
    const res = await h.call(2, 'tools/list')
    const tools = (res.result as { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> }).tools
    const readOnly = tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name).sort()
    // 面收敛：读侧全部并入 nomi_read（整体只读）；nomi_operation_preview 编译预演无状态写，也只读。
    expect(readOnly).toEqual([
      'nomi_document_read',
      'nomi_export_job',
      'nomi_media_query',
      'nomi_operation_preview',
      'nomi_read',
      'nomi_transcript_read',
    ])
    const local = new Set(['nomi_session_open', 'nomi_project_create', 'nomi_document_edit', 'nomi_canvas_edit',
      'nomi_timeline_edit', 'nomi_operation_plan', 'nomi_asset_import', 'nomi_model_setup', 'nomi_artifact_review', 'nomi_run_start', 'nomi_run_control', 'nomi_operation_control'])
    expect(tools.map(t => t.name)).toEqual(expect.arrayContaining([...local]))
    for (const tool of tools) {
      expect(tool.annotations, tool.name).toEqual(readOnly.includes(tool.name) ? { readOnlyHint: true, idempotentHint: true }
        : local.has(tool.name) ? { readOnlyHint: false, destructiveHint: false, openWorldHint: false, idempotentHint: false }
          : { destructiveHint: true, idempotentHint: false })
    }
    expect(tools.some((tool) => tool.name === 'nomi_generate')).toBe(false)
  })

  it('声明 UI 扩展的宿主：resources/list 含 ui:// widget 资源（正确 mimeType）', async () => {
    h = new AppsHarness()
    await h.initUi()
    const res = await h.call(2, 'resources/list')
    const resources = (res.result as { resources: Array<{ uri: string; mimeType: string }> }).resources
    const ui = resources.find((r) => r.uri === NOMI_LIVE_DRAFT_UI_URI)
    expect(ui).toBeTruthy()
    expect(ui?.mimeType).toBe(MCP_APP_MIME_TYPE)
    expect(ui?.mimeType).toBe('text/html;profile=mcp-app')
  })

  it('serves English metadata, controls, statuses and confirmation guidance together', async () => {
    h = new AppsHarness('en')
    const listed = await h.call(1, 'resources/list')
    expect(listed.result).toMatchObject({ resources: [{
      uri: NOMI_LIVE_DRAFT_UI_URI, mimeType: MCP_APP_MIME_TYPE,
      name: desktopT('mcpWidget.resource.name', {}, 'en'),
      description: desktopT('mcpWidget.resource.description', {}, 'en'),
    }] })
    const read = await h.call(2, 'resources/read', { uri: NOMI_LIVE_DRAFT_UI_URI })
    const html = (read.result as { contents: Array<{ text: string }> }).contents[0].text
    for (const label of [
      '<html lang="en">',
      `<title>${desktopT('mcpWidget.title', {}, 'en')}</title>`,
      `>${desktopT('mcpWidget.openInNomi', {}, 'en')}<`,
      desktopT('mcpWidget.status.running', {}, 'en'),
      desktopT('mcpWidget.shotStatus.queued', {}, 'en'),
      desktopT('mcpWidget.approve', {}, 'en'),
      desktopT('mcpWidget.batch', {}, 'en'),
      desktopT('mcpWidget.gateHint.contract', {}, 'en'),
      desktopT('mcpWidget.submitted', {}, 'en'),
    ]) {
      expect(html.includes(label), label).toBe(true)
    }
    expect(html).not.toMatch(/\p{Script=Han}/u)
  })

  it('resources/read ui:// → 回自包含 widget HTML（含握手 + Nomi 标识）', async () => {
    h = new AppsHarness()
    await h.initUi()
    const res = await h.call(2, 'resources/read', { uri: NOMI_LIVE_DRAFT_UI_URI })
    const contents = (res.result as { contents: Array<{ uri: string; mimeType: string; text: string }> }).contents
    expect(contents[0].uri).toBe(NOMI_LIVE_DRAFT_UI_URI)
    expect(contents[0].mimeType).toBe(MCP_APP_MIME_TYPE)
    expect(contents[0].text).toContain('<!DOCTYPE html>')
    expect(contents[0].text).toContain('ui/notifications/tool-result') // 标准宿主注入通道（Claude/参考宿主）
    expect(contents[0].text).toContain('ui/initialize') // 视图↔宿主握手
    expect(contents[0].text).toContain('window.openai') // ChatGPT 桥（双桥并存）
    expect(contents[0].text).toContain('openai:set_globals') // ChatGPT 数据更新事件
    expect(contents[0].text).toContain(desktopT('mcpWidget.title', {}, 'zh-CN'))
  })

})

// 交付④：签名 asset 预览 URL 必须能过 widget 现有的 safePreviewUrl 校验（run 路复用的那把，形状相同）。
describe('safePreviewUrl 接受签名 asset 预览（交付④ · 形状与 production 相同，不改校验器）', () => {
  it('run 投影里若 preview.url 是签名 asset 链（同 /production-preview?preview= 形状）→ 放行入 widget', () => {
    const run = buildNomiRunFromProjection({
      projectId: 'p1',
      runId: 'r1',
      result: {
        projectId: 'p1', runId: 'r1', status: 'running', playbook: { name: 'x' },
        artifacts: [{ artifactId: 'a1', kind: 'image', status: 'ready', preview: { url: 'http://127.0.0.1:65535/production-preview?preview=SIGNED', expiresAt: '2026-08-08T10:01:00.000Z' } }],
      },
    })
    expect(run.shots?.[0]?.thumbnailUrl).toBe('http://127.0.0.1:65535/production-preview?preview=SIGNED')
  })
})

describe('buildNomiRunFromProjection（纯函数）', () => {
  it('localizes fallback titles, messages, artifacts and recovery while preserving supplied content', () => {
    const project = (result: unknown) => buildNomiRunFromProjection({ result, locale: 'en' })
    expect(project({})).toMatchObject({
      title: `Nomi · ${desktopT('mcpWidget.productionRun', {}, 'en')}`,
      message: desktopT('mcpWidget.noStatus', {}, 'en'),
    })
    expect(project({ status: 'draft', artifacts: [{ preview: { url: 'nomi-local://asset/p/a.png' } }] })).toMatchObject({
      message: desktopT('mcpWidget.resultReady', {}, 'en'),
      shots: [{ title: desktopT('mcpWidget.artifactFallback', { index: 1 }, 'en') }],
    })
    expect(project({ jobs: [{ status: 'cancel_requested' }] }).message).toContain('Nomi stopped waiting')
    expect(project({ events: [{ message: '原文' }] }).message).toBe('原文')
  })

  it('只把安全 nomi-local 预览和 Nomi 深链带入 widget', () => {
    const run = buildNomiRunFromProjection({
      projectId: 'project-1',
      runId: 'run-1',
      result: {
        projectId: 'project-1',
        runId: 'run-1',
        status: 'running',
        playbook: { name: 'brand.promo' },
        artifacts: [{ artifactId: 'a1', kind: 'image', status: 'ready', preview: { url: 'nomi-local://asset/project-1/a.png', expiresAt: '2026-08-08T10:01:00.000Z' } }],
        openInNomi: 'nomi://project/project-1/run/run-1',
      },
    })
    expect(run.kind).toBe('production')
    expect(run.shots?.[0]).toMatchObject({ status: 'success', thumbnailUrl: 'nomi-local://asset/project-1/a.png' })
    expect(run.deepLink).toBe('nomi://project/project-1/run/run-1')
  })

  it('production widget consumes the canonical nomiRun frame and exposes one exact Nomi action', () => {
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).toContain('sc.nomiRun')
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).toContain('structuredContent.nomiRun')
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML.match(new RegExp(`>${desktopT('mcpWidget.openInNomi', {}, 'zh-CN')}<`, 'g'))).toHaveLength(1)
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).not.toContain('>在 Nomi 中打开<')
  })

  it('selects only the newest safe preview instead of rendering every artifact', () => {
    const run = buildNomiRunFromProjection({
      projectId: 'project-1',
      runId: 'run-1',
      result: {
        projectId: 'project-1',
        runId: 'run-1',
        status: 'running',
        artifacts: [
          { artifactId: 'new-without-preview', kind: 'timeline', status: 'ready', createdAt: '2026-08-08T10:03:00.000Z' },
          { artifactId: 'old', kind: 'image', status: 'ready', createdAt: '2026-08-08T10:01:00.000Z', preview: { url: 'http://127.0.0.1:3131/production-preview?preview=old' } },
          { artifactId: 'new', kind: 'video', status: 'adopted', createdAt: '2026-08-08T10:02:00.000Z', preview: { url: 'http://127.0.0.1:3131/production-preview?preview=new' } },
        ],
      },
    })
    expect(run.shots).toHaveLength(1)
    expect(run.shots?.[0]).toMatchObject({ title: 'video', kind: 'video', thumbnailUrl: 'http://127.0.0.1:3131/production-preview?preview=new' })
  })

  it('does not invent running progress for event-only or ready-artifact projections', () => {
    const eventOnly = buildNomiRunFromProjection({
      projectId: 'project-1',
      runId: 'run-1',
      result: { events: [{ cursor: 4, type: 'stage.updated', message: '分镜规划已完成' }], nextCursor: 4 },
    })
    expect(eventOnly.status).toBe('unknown')
    expect(eventOnly.message).toBe('分镜规划已完成')

    const artifact = buildNomiRunFromProjection({
      projectId: 'project-1',
      runId: 'run-1',
      result: {
        artifactId: 'artifact-1',
        kind: 'storyboard',
        status: 'ready',
        preview: { url: 'http://127.0.0.1:3131/production-preview?preview=ready' },
      },
    })
    expect(artifact.status).toBe('available')
    expect(artifact.shots).toHaveLength(1)
  })

  it('shows degraded-provider recovery guidance without adding a retry button', () => {
    const run = buildNomiRunFromProjection({
      projectId: 'project-1',
      runId: 'run-1',
      result: {
        projectId: 'project-1', runId: 'run-1', status: 'needs_attention',
        jobs: [{ jobId: 'job-1', status: 'submission_unknown' }],
      },
    })
    expect(run.recovery).toMatchObject({ profile: 'submit_only', allowAutomaticRetry: false, allowNewAttempt: true })
    expect(run.message).toContain('不会自动重提')
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).not.toContain('自动重试')
  })
})

describe('buildNomiRunFromProjection · B6 gate 卡映射', () => {
  const base = { projectId: 'p1', runId: 'r1' }
  it('direction waiting gate → kind=direction + 候选/标题/摘要透传', () => {
    const state = buildNomiRunFromProjection({ ...base, result: {
      runId: 'r1', projectId: 'p1', status: 'awaiting_direction',
      gates: [{ gateId: 'gate-direction-v1', scope: 'stage', status: 'waiting', title: '确认创意方向', summary: '选一个再拟分镜', directionCandidates: [
        { key: 'a', title: '方向 A', oneLiner: '一句话 A' },
        { key: 'b', title: '方向 B' },
        { key: 'c', title: '方向 C', oneLiner: '一句话 C' },
      ] }],
    } })
    expect(state.gate).toMatchObject({ gateId: 'gate-direction-v1', kind: 'direction', title: '确认创意方向' })
    expect(state.gate?.candidates).toHaveLength(3)
    expect(state.gate?.candidates?.[1]).toEqual({ key: 'b', title: '方向 B' })
  })
  it('sample / contract / export gate 识别正确；非 waiting 门不产出 gate', () => {
    const sample = buildNomiRunFromProjection({ ...base, result: { runId: 'r1', status: 'running', gates: [{ gateId: 'gate-sample-v1', scope: 'stage', status: 'waiting', title: '样片等你过目' }] } })
    expect(sample.gate?.kind).toBe('sample')
    const contract = buildNomiRunFromProjection({ ...base, result: { runId: 'r1', status: 'awaiting_contract', gates: [{ gateId: 'gate-contract-v1', scope: 'budget_envelope', status: 'waiting' }] } })
    expect(contract.gate?.kind).toBe('contract')
    const exportGate = buildNomiRunFromProjection({ ...base, result: { runId: 'r1', status: 'awaiting_export', gates: [{ gateId: 'gate-export-v1', scope: 'export', status: 'waiting' }] } })
    expect(exportGate.gate?.kind).toBe('export')
    const decided = buildNomiRunFromProjection({ ...base, result: { runId: 'r1', status: 'running', gates: [{ gateId: 'gate-direction-v1', scope: 'stage', status: 'approved', directionCandidates: [{ key: 'a', title: 'A' }] }] } })
    expect(decided.gate).toBeUndefined()
  })
  it('widget HTML 含 gate 容器与卡内决议通道（nomi_decide_gate via tools/call），钱门只读提示在', () => {
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).toContain('id="gate"')
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).toContain('nomi_run_gate')
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).toContain(desktopT('mcpWidget.approve', {}, 'zh-CN'))
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).toContain(desktopT('mcpWidget.batch', {}, 'zh-CN'))
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).toContain(desktopT('mcpWidget.gateHint.contract', {}, 'zh-CN'))
  })
})

describe('leased operation results', () => {
  const candidate = { modelId: 'studio', mode: 'text-to-video', parameters: { aspectRatio: '9:16', duration: 5, resolution: '720p' } }
  const result = { operation: { projectId: 'p', operationId: 'op', candidate, state: 'submitted' }, executionState: 'succeeded',
    budget: { currency: 'CNY', actual: 4 }, artifacts: [{ kind: 'video', preview: { url: 'https://example.org/out.mp4' } }] }

  it('renders one video, pricing, parameters, a deep link and actionable failure copy', () => {
    expect(buildNomiRunFromProjection({ result })).toMatchObject({
      kind: 'generation', status: 'succeeded', deepLink: 'nomi://project/p/run/op',
      chips: ['studio', 'text-to-video', '9:16', '5s', '720p', 'Spent CNY 4'],
      shots: [{ videoUrl: 'https://example.org/out.mp4', kind: 'video' }],
    })
    expect(buildNomiRunFromProjection({ result: { ...result, executionState: 'failed', artifacts: [] } })).toMatchObject({
      status: 'failed', message: expect.stringContaining('Nomi'), shots: [],
    })
    expect(buildNomiRunFromProjection({ result: { ...result, executionState: 'cancelled', artifacts: [] } }).status).toBe('cancelled')
    const poster = { url: 'https://example.org/poster.jpg' }
    const shot = buildNomiRunFromProjection({ result: { ...result, artifacts: [{ kind: 'video', preview: poster, poster }] } }).shots?.[0]
    expect(shot?.thumbnailUrl).toBe(poster.url)
    expect(shot?.videoUrl).toBeUndefined()
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).toContain('class="chips"')
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).toContain('grid.hero')
    expect(NOMI_LIVE_DRAFT_WIDGET_HTML).not.toMatch(/<(script|link).*?(src|href)=/i)
  })

  it('nomi_operation_gate returns immediately after opening the spend card without starting generation', async () => {
    const frames: RpcMessage[] = []
    const invoke = vi.fn(async (method: string): Promise<unknown> => {
      expect(method).toBe('nomi_present_generation_plan')
      return {
        projectId: 'p',
        operationId: 'op',
        shots: ['s1'],
        canvasLanding: { state: 'placed', nodes: [{ shotId: 's1', nodeId: 'node-1' }], shotCount: 1 },
        nextAction: 'await_user',
      }
    })
    let markResponse!: () => void
    const responseArrived = new Promise<void>(resolve => { markResponse = resolve })
    const protocol = createMcpProtocol({
      send: msg => {
        const frame = msg as RpcMessage
        frames.push(frame)
        if (frame.id === 2) markResponse()
      },
      invoke,
      isAppOpen: () => true,
      getLocale: () => 'en',
    })
    try {
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })
      await vi.waitFor(() => expect(frames).toHaveLength(1))
      protocol.handleIncoming({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
        name: 'nomi_operation_gate', arguments: { leaseHandle: 'lease', operationId: 'op', phase: 'request' },
      } })
      await responseArrived
      const response = frames.find(frame => frame.id === 2)?.result
      expect(response).toMatchObject({
        _meta: { ui: { resourceUri: NOMI_LIVE_DRAFT_UI_URI } },
        structuredContent: { nomiOutcome: { operationId: 'op', nextAction: 'await_user', canvasLanding: { state: 'placed' } } },
        content: [{ type: 'text', text: expect.stringContaining('operationId: op') }],
      })
      expect(JSON.stringify(response)).not.toMatch(/handoff|_nomiThumbnail|receiptToken|private/)
      expect(invoke.mock.calls.map(([method]) => method)).toEqual(['nomi_present_generation_plan'])
    } finally { protocol.dispose() }
  })

  it.each(['nomi_operation_execute', 'nomi_read'])('%s observes the same operation without submitting twice', async name => {
    const frames: RpcMessage[] = []
    const invoke = vi.fn(async (method: string, params: Record<string, unknown>): Promise<unknown> => {
      if (method === 'nomi_start_generation') return { projectId: 'p', operationId: 'op', state: 'submitted' }
      expect(method).toBe('nomi_operation_read')
      expect(params.leaseHandle).toBe('lease')
      expect(params).not.toHaveProperty('receiptToken')
      if (name === 'nomi_read' && invoke.mock.calls.length === 1) return { projectId: 'p', operationId: 'op', executionState: 'submitted' }
      expect(params).toMatchObject({ projectId: 'p', operationId: 'op' })
      return { ...result, _nomiThumbnail: { data: 'YWJj', mimeType: 'image/jpeg' } }
    })
    let markResponse!: () => void
    const responseArrived = new Promise<void>(resolve => { markResponse = resolve })
    const protocol = createMcpProtocol({
      send: msg => {
        const frame = msg as RpcMessage
        frames.push(frame)
        if (frame.id === 2) markResponse()
      },
      invoke,
      isAppOpen: () => true,
      getLocale: () => 'en',
    })
    try {
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } })
      await vi.waitFor(() => expect(frames).toHaveLength(1))
      const extra = name === 'nomi_read' ? { target: 'operation' } : {}
      protocol.handleIncoming({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
        name, _meta: { progressToken: 42 }, arguments: { leaseHandle: 'lease', operationId: 'op', waitMs: 500, ...extra },
      } })
      await responseArrived
      const response = frames.find(frame => frame.id === 2)?.result
      expect(response).toMatchObject({
        _meta: { ui: { resourceUri: NOMI_LIVE_DRAFT_UI_URI } },
        structuredContent: { nomiOutcome: { status: 'succeeded', nextActions: ['view_output'] }, nomiRun: { kind: 'generation', shots: [{ kind: 'video' }] } },
        content: [{ type: 'text', text: expect.stringContaining('9:16') }, { type: 'image', mimeType: 'image/jpeg' }],
      })
      expect(JSON.stringify(response)).not.toMatch(/handoff|_nomiThumbnail|receiptToken|private/)
      expect(frames).toContainEqual(expect.objectContaining({ method: 'notifications/progress', params: expect.objectContaining({ progressToken: 42 }) }))
      expect(invoke.mock.calls.filter(([method]) => method === 'nomi_start_generation')).toHaveLength(name === 'nomi_read' ? 0 : 1)
    } finally { protocol.dispose() }
  })
})
