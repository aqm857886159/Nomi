// 被动目录只有一个主人（docs/plan/2026-12-17-mcp-session-home.md ★2）：Nomi 关着时转发口本地答（answerPassiveRequest），
// 与活着的 Nomi 会话 Server（createMcpProtocol，技能库读不到）对同一帧必须逐字节相同——zh / en 两种语言、每个支持的握手版本。
// 反例（目录加一项，判定不改也跟上）在 mcpPassiveDiscovery.addedPanel.test.ts。
import type { ListToolsResult } from '@modelcontextprotocol/server'
import { describe, expect, it } from 'vitest'

import { NOMI_LIVE_DRAFT_UI_URI } from './mcpAppWidget'
import { answerPassiveRequest, isPassiveRequest, SUPPORTED_PROTOCOL_VERSIONS } from './mcpPassiveDiscovery'
import { createMcpProtocol } from './mcpProtocol'
import { askLiveNomi } from './__tests__/mcpHostTestUtils'

type Frame = { jsonrpc: '2.0'; id: number; method: string; params?: Record<string, unknown> }

const initialize = (protocolVersion: string): Omit<Frame, 'jsonrpc' | 'id'> => ({
  method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name: 'parity', version: '1' } },
})
const FRAMES: ReadonlyArray<Omit<Frame, 'jsonrpc' | 'id'>> = [
  ...SUPPORTED_PROTOCOL_VERSIONS.map(initialize),
  initialize('1999-01-01'),
  { method: 'tools/list' },
  { method: 'resources/list' },
  { method: 'resources/templates/list' },
  { method: 'prompts/list' },
  { method: 'ping' },
  { method: 'resources/read', params: { uri: NOMI_LIVE_DRAFT_UI_URI } },
]

describe('Nomi 关着时本地答的被动帧 = 活着的 Nomi 答的，逐字节', () => {
  it('publishes typed receipts and conservative retry hints in both catalogs', async () => {
    const frame = { jsonrpc: '2.0', id: 1, method: 'tools/list' } as const
    const passive = await answerPassiveRequest(frame, 'en')
    const [live] = await askLiveNomi(createMcpProtocol, 'en', [frame])
    for (const reply of [passive, live]) {
      const { tools } = (reply as { result: ListToolsResult }).result
      const schemas = new Map(tools.map(tool => [tool.name, tool.outputSchema]))
      expect(schemas.get('nomi_document_read')).toEqual({
        type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false,
      })
      expect(schemas.get('nomi_document_edit')).toMatchObject({ required: ['applied', 'revision', 'contentHash'] })
      for (const name of ['nomi_canvas_edit', 'nomi_canvas_maintenance', 'nomi_transcript_read']) {
        expect(schemas.get(name), name).toMatchObject({
          type: 'object', properties: { operation: { enum: expect.any(Array) } }, required: expect.arrayContaining(['operation']),
        })
      }
      // Internal list_models, the timeline tools and export_video do not describe these aggregate public results.
      for (const name of ['nomi_read', 'nomi_timeline_edit', 'nomi_export_job', 'nomi_try_model']) {
        expect(schemas.get(name), name).toBeUndefined()
      }
      for (const tool of tools) {
        expect(tool.annotations?.idempotentHint, tool.name).toBe(tool.annotations?.readOnlyHint === true)
      }
    }
  })

  it.each(['zh-CN', 'en'] as const)('%s：每个握手版本（含不支持的版本回落）、四个列表、ping、静态面板', async (locale) => {
    const frames = FRAMES.map((frame, index): Frame => ({ jsonrpc: '2.0', id: index + 1, ...frame }))
    for (const frame of frames) expect(isPassiveRequest(frame), frame.method).toBe(true)
    const live = await askLiveNomi(createMcpProtocol, locale, frames)
    for (const [index, frame] of frames.entries()) {
      const local = await answerPassiveRequest(frame, locale)
      expect(JSON.stringify(local), `${frame.method} ${JSON.stringify(frame.params ?? {})}`).toBe(JSON.stringify(live[index]))
      expect(local).toHaveProperty('result')
    }
  })

  it('真活不是被动帧：工具调用、读技能 / 产物、prompt 正文、宿主回答、通知', () => {
    expect(isPassiveRequest({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'nomi_read' } })).toBe(false)
    expect(isPassiveRequest({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'nomi://skill/x/1/SKILL.md' } })).toBe(false)
    expect(isPassiveRequest({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: {} })).toBe(false)
    expect(isPassiveRequest({ jsonrpc: '2.0', id: 1, method: 'prompts/get', params: { name: 'x' } })).toBe(false)
    expect(isPassiveRequest({ jsonrpc: '2.0', id: 1, result: {} })).toBe(false)
    expect(isPassiveRequest({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBe(false)
  })
})
