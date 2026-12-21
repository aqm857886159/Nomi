// 反例（协调拍板 ④）：被动帧判定不写死 URI。往静态资源目录（MCP_APP_STATIC_RESOURCES）加一项，不改判定也要同时
// 「算被动帧」「本地列表里有」「本地读得到」，并且与活着的 Nomi 答的逐字节相同——以后加静态面板只改目录这一处。
import { describe, expect, it, vi } from 'vitest'

import { answerPassiveRequest, isPassiveRequest } from './mcpPassiveDiscovery'
import { createMcpProtocol } from './mcpProtocol'
import { askLiveNomi } from './__tests__/mcpHostTestUtils'

const ADDED = vi.hoisted(() => ({
  uri: 'ui://nomi/added-panel.html', mimeType: 'text/html;profile=mcp-app',
  localized: {
    en: { name: 'added panel', description: 'added', text: '<p>added</p>' },
    'zh-CN': { name: '新面板', description: '新增', text: '<p>新增</p>' },
  },
}))
vi.mock('./mcpAppWidget', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./mcpAppWidget')>()
  return { ...actual, MCP_APP_STATIC_RESOURCES: [...actual.MCP_APP_STATIC_RESOURCES, ADDED] }
})

describe('静态资源目录加一项：判定、本地列表、本地读、活着的 Nomi 一起跟上', () => {
  it('新面板不改判定也算被动帧，本地答出来，且与活着的 Nomi 逐字节相同', async () => {
    const read = { jsonrpc: '2.0' as const, id: 1, method: 'resources/read', params: { uri: ADDED.uri } }
    const list = { jsonrpc: '2.0' as const, id: 2, method: 'resources/list' }
    expect(isPassiveRequest(read)).toBe(true)
    const localRead = await answerPassiveRequest(read, 'en') as { result?: unknown }
    const localList = await answerPassiveRequest(list, 'en') as { result?: { resources?: Array<{ uri: string }> } }
    expect(JSON.stringify(localRead.result)).toContain(ADDED.localized.en.text)
    expect(localList.result?.resources?.map((resource) => resource.uri)).toContain(ADDED.uri)
    const [liveRead, liveList] = await askLiveNomi(createMcpProtocol, 'en', [read, list])
    expect(JSON.stringify(localRead)).toBe(JSON.stringify(liveRead))
    expect(JSON.stringify(localList)).toBe(JSON.stringify(liveList))
  })
})
