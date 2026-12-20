import type { createMcpProtocol, McpHost, McpTransport } from '../mcpProtocol'

/**
 * 单测专用的 McpHost 完整桩：createNomiMcpServer 生产工厂入参已收紧为 Required<McpHost>
 * （由 TypeScript 编译器替代已退役的 check:transport-assembly 门岗），测试只需覆盖关心的回调，
 * 其余成员显式填默认桩以满足编译期必填约束。
 */
export function createTestMcpHost(
  overrides: Partial<Required<McpHost>> & Pick<McpHost, 'invoke' | 'isAppOpen'>,
): Required<McpHost> {
  return {
    invokeIfOpen: async () => undefined,
    getAuthenticatedClient: () => 'codex',
    verifyClientGenerationConfirmation: async () => ({ confirmed: false }),
    confirmGenerationInNomi: async () => ({ confirmed: false }),
    getLocale: () => 'zh-CN',
    onClientDetected: () => {},
    onClientConnected: null,
    ...overrides,
  }
}

export type LiveReply = { id?: unknown; result?: unknown; error?: unknown }

/**
 * 活着的 Nomi（同一个 createNomiMcpServer，技能库读不到）对一串请求的回答，被动目录逐字节对比的标准。
 * 每帧的回答由协议发帧时直接交回（等的是回答本身，不设墙钟上限）。createProtocol 由调用方传入：
 * 用例里 vi.mock 过目录模块时，拿到的是同一份被改过的目录。
 */
export async function askLiveNomi(
  createProtocol: typeof createMcpProtocol,
  locale: 'zh-CN' | 'en',
  frames: ReadonlyArray<{ jsonrpc: '2.0'; id: number; method: string; params?: Record<string, unknown> }>,
): Promise<LiveReply[]> {
  const answered = new Map<unknown, (reply: LiveReply) => void>()
  const transport: McpTransport = {
    send: (message) => answered.get((message as LiveReply).id)?.(message as LiveReply),
    invoke: async () => undefined, invokeIfOpen: async () => undefined, isAppOpen: () => false, getLocale: () => locale,
  }
  const protocol = createProtocol(transport)
  const replies: LiveReply[] = []
  for (const frame of frames) {
    const reply = new Promise<LiveReply>((resolve) => answered.set(frame.id, resolve))
    protocol.handleIncoming(frame)
    replies.push(await reply)
  }
  protocol.dispose()
  return replies
}
