// 能力核 · `asset.import` 的路由体（从 dispatcher.ts 外移，同 productionTrustGrantChallenge.ts 的做法；参数尺子仍取 dispatcherParams）。
// 回环 RPC 传入连接的取消信号，进程内直调也可以从不可枚举的 MCP_REQUEST_SIGNAL 取信号。
import { importProjectAsset } from './core'
import { assertOnlyFields, requiredIdentifier } from './dispatcherParams'
import { MCP_REQUEST_SIGNAL } from './mcpProtocol'

export function dispatchAssetImport(params: Record<string, unknown>, signal?: AbortSignal) {
  assertOnlyFields(params, new Set(['projectId', 'path', 'title']))
  const effectiveSignal = signal ?? (params as Record<PropertyKey, unknown>)[MCP_REQUEST_SIGNAL]
  return importProjectAsset({
    projectId: requiredIdentifier(params.projectId, 'project'),
    path: String(params.path || ''),
    ...(typeof params.title === 'string' && params.title.trim() ? { title: params.title.trim() } : {}),
    ...(effectiveSignal instanceof AbortSignal ? { signal: effectiveSignal } : {}),
  })
}
