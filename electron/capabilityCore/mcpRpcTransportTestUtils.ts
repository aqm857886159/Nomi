// 测试里外部助手的每一次调用都走产品那一跳：真的本机服务、真的租约、真的确认标记和写入记录。
import { appFetch } from '../appFetch'
import type { createMcpConnectionContext } from './mcpConnectionContext'
import { callMcpLoopbackRpc } from './mcpLoopbackRpcCall'
import type { McpTransport } from './mcpProtocol'
import { createDesktopProposalReceiptResolver } from './projectAgentReceiptResolver'
import type { ProjectSessionAuthority } from './projectSessionAuthority'
import { startRpcServer } from './rpcServer'
import { ensureToken, signMcpClient } from './security'

export async function startRpcTransport(fixture: Readonly<{
  runtime: Readonly<{ authority: ProjectSessionAuthority }>
  connection: ReturnType<typeof createMcpConnectionContext>
}>): Promise<{ invoke: McpTransport['invoke']; close: () => Promise<void> }> {
  const server = await startRpcServer({
    runTask: async () => { throw new Error('这条用例不花钱') },
    productionRuns: {} as never,
    projectSessionAuthority: fixture.runtime.authority,
    proposalReceiptFor: createDesktopProposalReceiptResolver(),
  })
  const instance = { port: server.port, token: ensureToken() }
  return {
    invoke: (method, params, options) => callMcpLoopbackRpc({
      instance, fetchImpl: appFetch, clientProof: signMcpClient('codex') ?? '', connection: fixture.connection, method, params,
      ...(options ? { options } : {}),
    }),
    close: server.close,
  }
}
