// MCP stdio entry that runs under Electron's bundled Node runtime. It never creates an
// NSApplication: an existing Nomi is reached over loopback RPC, and a missing Nomi is started once.
//
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'

import { createNomiMcpServer, MCP_REQUEST_SIGNAL, type McpInvokeOptions } from './mcpProtocol'
import { MCP_CANCELLED_IN_FLIGHT_EVENT, MCP_TRANSPORT_ERROR_EVENT } from './mcpStdioDiagnostics'
import { recordDetectedMcpClient } from './mcpDetectedClients'
import type { InstanceAdvertisement } from './instanceAdvert'
import { MCP_CLIENT_ENV as CLIENT_ENV, MCP_CLIENT_PROOF_ENV as CLIENT_PROOF_ENV } from './security'
import { readLiveInstance, createLauncherLocale, probeLoopbackConnect, runWithLiveInstance, stopTestInstance } from './mcpInstanceBoot'
import {
  createMcpConnectionContext,
  type McpConnectionContext,
} from './mcpConnectionContext'
import { callMcpLoopbackRpc, createLoopbackClientConnected, createLoopbackGenerationConfirmation } from './mcpLoopbackRpcCall'

async function callViaRpc(
  instance: InstanceAdvertisement,
  method: string,
  params: Record<string, unknown>,
  options?: McpInvokeOptions,
): Promise<unknown> {
  // 裸 Node 的原生 fetch：不读系统代理，本机回环必直连（appFetch 对回环同样直连，见 systemProxy 的 LOCAL_BYPASS_RULES），两边等价。
  return callMcpLoopbackRpc({
    instance,
    fetchImpl: fetch,
    clientProof: String(process.env[CLIENT_PROOF_ENV] || '').trim(),
    connection: launcherConnection(),
    method,
    params,
    options,
  })
}

const launcherLocale = createLauncherLocale<InstanceAdvertisement>((instance, signal) =>
  callViaRpc(instance, 'nomi_get_locale', {}, signal ? { signal } : undefined),
)
let connection: McpConnectionContext | null = null
// Mint lazily but at most once for this stdio transport. Lazy construction
// keeps pure helper imports side-effect free; the first real RPC still fails
// closed when the installed client proof is absent or invalid.
function launcherConnection(): McpConnectionContext {
  connection ??= createMcpConnectionContext({
    client: process.env[CLIENT_ENV],
    proof: process.env[CLIENT_PROOF_ENV],
  })
  return connection
}

async function invokeLiveRpc(
  instance: InstanceAdvertisement,
  method: string,
  params: Record<string, unknown>,
  options?: McpInvokeOptions,
): Promise<unknown> {
  const requestSignal = (params as Record<PropertyKey, unknown>)[MCP_REQUEST_SIGNAL] as AbortSignal | undefined
  return callViaRpc(instance, method, params, requestSignal ? { ...options, signal: requestSignal } : options)
}

function rpcIfOpen(method: string, params: Record<string, unknown>) {
  const instance = readLiveInstance()
  return instance ? callViaRpc(instance, method, params) : undefined
}

const launcherGenerationConfirmation = createLoopbackGenerationConfirmation({
  rpcIfOpen,
  authenticatedClient: () => launcherConnection().authenticatedClient,
})

const mcp = createNomiMcpServer({
  invoke: async (method, params, options) => {
    const requestSignal = (params as Record<PropertyKey, unknown>)[MCP_REQUEST_SIGNAL] as AbortSignal | undefined
    const ready = async (instance: InstanceAdvertisement, signal?: AbortSignal) => {
      if (await probeLoopbackConnect(instance.port, signal) === 'refused') return 'refused' as const
      return launcherLocale.admit(instance, signal)
    }
    return runWithLiveInstance({ signal: requestSignal, ready }, async (instance) => {
      await launcherLocale.refresh(instance)
      return invokeLiveRpc(instance, method, params, options)
    })
  },
  invokeIfOpen: async (method, params, options) => {
    const instance = readLiveInstance()
    if (!instance) return undefined
    return invokeLiveRpc(instance, method, params, options)
  },
  isAppOpen: () => Boolean(readLiveInstance()),
  getAuthenticatedClient: () => launcherConnection().authenticatedClient,
  onClientConnected: createLoopbackClientConnected(rpcIfOpen),
  // 打包态：裸 Node 没有自己的 Electron 主进程，不能弹应用内卡，也铸不了收据：两条确认都经回环 RPC 交给
  // GUI 主进程（它持有 macKey，是唯一能签 client_elicitation 收据的一方）。实现与另两个装配点共用一份。
  confirmGenerationInNomi: launcherGenerationConfirmation.confirmGenerationInNomi,
  verifyClientGenerationConfirmation: launcherGenerationConfirmation.verifyClientGenerationConfirmation,
  getLocale: launcherLocale.get,
  // 打包态（裸 Node）与开发态（Electron stdio）共用同一套检测档案。
  // mcpDetectedClients 是 bare-Node safe，不引 electron，可安全接入。
  onClientDetected: (name) => { recordDetectedMcpClient(name) },
})

// stdin/stdout 分帧、读缓冲上限、stdin 关闭即断连都归 SDK 的 StdioServerTransport。裸 Node 够不着 logger
// （它要 electron 的 app.getPath），所以诊断直写 stderr，事件名与 Electron 那条共用同一个常量。
mcp.server.onerror = (error) => {
  process.stderr.write(`[nomi-mcp] ${MCP_TRANSPORT_ERROR_EVENT} message=${JSON.stringify(error.message)}\n`)
}
// 断连时 SDK 中止全部在途请求的信号（别把付费生成留在后台跑），然后本进程退出、不留孤儿。
mcp.onClose((inFlightAtClose) => {
  if (inFlightAtClose > 0) process.stderr.write(`[nomi-mcp] ${MCP_CANCELLED_IN_FLIGHT_EVENT} count=${inFlightAtClose}\n`)
  stopTestInstance()
  process.exit(0)
})
void mcp.connect(new StdioServerTransport())
