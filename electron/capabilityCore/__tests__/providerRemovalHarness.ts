import { dispatch, type DispatchContext } from '../dispatcher'
import { createMcpConnectionContext } from '../mcpConnectionContext'
import { createMcpProtocol, type McpHost } from '../mcpProtocol'
import { createProductionProjectSessionRuntime, createVerifiedProjectSessionBinding } from '../projectSessionRuntime'
import { CAPABILITY_DIR_ENV, ensureToken, signMcpClient } from '../security'

export function removalSession() {
  if (!process.env[CAPABILITY_DIR_ENV]) throw new Error('Install a temporary capability directory before testing removal')
  const token = ensureToken()
  const proof = signMcpClient('codex')!
  const connection = createMcpConnectionContext({ client: 'codex', proof })
  const runtime = createProductionProjectSessionRuntime({ getOpenProjectSelection: () => null, isServerAllowlisted: () => false })
  const projectSession = createVerifiedProjectSessionBinding(runtime, connection)
  const context: Partial<DispatchContext> = {
    origin: { host: 'codex' }, projectSession, approvalPolicy: () => ({ mode: 'direct' }), planConfirmed: true,
  }
  const invoke: McpHost['invoke'] = (method, params) => dispatch(method, params, context as DispatchContext)
  return { token, proof, projectSession, connection, invoke }
}

type Reply = { isError?: boolean; structuredContent: Record<string, unknown>; content: Array<{ text: string }> }
type Frame = { method?: string; id?: number; params?: { message?: string }; result?: Reply; error?: unknown }
export const acceptRemoval = { action: 'accept', content: { confirm: true } }

/** Drive the real tools/call and elicitation/create handlers. No approval fields in model arguments. */
export async function callRemovalTool(
  args: Record<string, unknown>,
  answer: Record<string, unknown> | null,
  invoke = removalSession().invoke,
  locale: 'en' | 'zh-CN' = 'en',
) {
  const prompts: string[] = []
  let receive: (frame: Frame) => void
  const protocol = createMcpProtocol({
    invoke, isAppOpen: () => false, getAuthenticatedClient: () => 'codex', getLocale: () => locale,
    send(message) {
      const frame = message as Frame
      if (frame.method === 'elicitation/create') {
        prompts.push(frame.params?.message ?? '')
        protocol.handleIncoming({ jsonrpc: '2.0', id: frame.id, result: answer ?? { action: 'cancel' } })
      } else if (!frame.method) receive(frame)
    },
  })
  const request = (id: number, method: string, params: Record<string, unknown>) => new Promise<Reply>((resolve, reject) => {
    receive = frame => {
      if (frame.id !== id || !frame.result) reject(new Error(JSON.stringify(frame.error ?? frame)))
      else resolve(frame.result)
    }
    protocol.handleIncoming({ jsonrpc: '2.0', id, method, params })
  })
  try {
    await request(1, 'initialize', {
      protocolVersion: '2025-11-25', capabilities: answer ? { elicitation: { form: {} } } : {},
      clientInfo: { name: 'codex', version: 'test' },
    })
    protocol.handleIncoming({ jsonrpc: '2.0', method: 'notifications/initialized' })
    const result = await request(2, 'tools/call', { name: 'nomi_remove_provider', arguments: args })
    return { result, prompts }
  } finally {
    protocol.dispose()
  }
}
