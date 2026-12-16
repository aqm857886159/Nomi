// SDK owns capability negotiation (including legacy elicitation: {}), wire frames, validation,
// cancellation and the default 60s timeout. Nomi owns the decision and its user-facing meaning.
import { SdkError, SdkErrorCode, type ElicitResult, type Server } from '@modelcontextprotocol/server'
import type { ResultLocale } from './mcpToolResults'

type ElicitationAction = ElicitResult['action'] | 'timeout' | 'client_error'

/**
 * 花钱那一问在等人：人什么时候回来答都算数，不替他答「否」（Nomi 里的卡 2026-09-11 拍板没有墙钟期限，外部同理）。
 * 取 setTimeout 能接受的最大值（约 24.8 天）：SDK 不传就按 60s、传 0 会立刻超时，没有「不限」这个值。
 * 客户端取消这次调用照样立刻结束（signal）。
 */
export const HUMAN_DECISION_TIMEOUT_MS = 2_147_483_647

type Decision = { supported: boolean; action?: ElicitationAction }
export type ElicitationClient = {
  supportsForm: () => boolean
  booleanConfirm(
    input: { message: string; title: string; description: string; timeoutMs?: number },
    signal?: AbortSignal,
  ): Promise<Decision & { confirmed?: boolean; answer?: { action: ElicitResult['action']; confirm?: unknown } }>
  /** URL 的 accept 只同意打开页面。密钥绝不进表单，是否保存由主进程会话判定。 */
  requestUrl(
    input: { elicitationId: string; url: string; message: string },
    signal?: AbortSignal,
  ): Promise<Decision>
  notifyComplete(elicitationId: string, signal?: AbortSignal): Promise<void>
}

function failedAction(error: unknown, signal?: AbortSignal) {
  if (signal?.aborted) throw error
  return error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout ? 'timeout' : 'client_error'
}

export function createElicitationClient(
  server: Pick<Server, 'getClientCapabilities' | 'elicitInput' | 'createElicitationCompletionNotifier'>,
  requestIdBySignal?: WeakMap<AbortSignal, string | number>,
): ElicitationClient {
  const supportsForm = () => Boolean(server.getClientCapabilities()?.elicitation?.form)
  const options = (signal?: AbortSignal) => ({
    signal, relatedRequestId: signal && requestIdBySignal?.get(signal),
  })
  return {
    supportsForm,
    async booleanConfirm(input, signal) {
      if (!supportsForm()) return { supported: false }
      try {
        const { action, content } = await server.elicitInput({
          mode: 'form',
          message: input.message,
          requestedSchema: {
            type: 'object',
            properties: {
              confirm: { type: 'boolean', title: input.title, description: input.description },
            },
            required: ['confirm'],
          },
        }, { ...options(signal), timeout: input.timeoutMs })
        // SDK validates content when present. An accept with no content cannot be a human answer.
        if (action === 'accept' && typeof content?.confirm !== 'boolean') {
          return { supported: true, confirmed: false, action: 'client_error' }
        }
        // 只有明确勾选才进批准路径。主进程仍要独立核验人的原话，签收据。
        return {
          supported: true, confirmed: action === 'accept' && content?.confirm === true,
          action, answer: { action, confirm: content?.confirm },
        }
      } catch (error) {
        return { supported: true, confirmed: false, action: failedAction(error, signal) }
      }
    },
    async requestUrl(input, signal) {
      if (!server.getClientCapabilities()?.elicitation?.url) return { supported: false }
      try {
        const { action } = await server.elicitInput({ mode: 'url', ...input }, options(signal))
        return { supported: true, action }
      } catch (error) {
        return { supported: true, action: failedAction(error, signal) }
      }
    },
    notifyComplete(elicitationId, signal) {
      return server.createElicitationCompletionNotifier(elicitationId, options(signal))()
    },
  }
}

/** Call only for a decision which did not grant approval. */
export function localDecisionReason(confirm: Decision) {
  if (!confirm.supported) return 'client_cannot_confirm'
  switch (confirm.action) {
    case 'accept': return 'unchecked'
    case 'decline': return 'declined'
    case 'cancel': return 'cancelled'
    case 'timeout': return 'timeout'
    default: return 'client_error'
  }
}

export type DenialReason = ReturnType<typeof localDecisionReason>

export function confirmationMessage(reason: DenialReason, locale: ResultLocale, fallback: string) {
  const en = locale === 'en'
  switch (reason) {
    case 'unchecked': return en ? 'The confirmation box was left unchecked.' : '未勾选确认。'
    case 'cancelled': return en ? 'Confirmation was cancelled.' : '确认已取消。'
    case 'timeout': return en ? 'The confirmation request timed out.' : '确认请求超时。'
    case 'client_error': return en ? 'The client could not complete the confirmation request. Check the MCP connection and client support.' : '客户端未能完成确认请求。请检查 MCP 连接和客户端的确认功能。'
    default: return fallback
  }
}

/** All unapproved local actions report the same machine-readable reason and leave the project unchanged. */
export function localConfirmationRefusal(
  confirm: Decision, operation: unknown, locale: ResultLocale, fallback: string,
) {
  const reason = localDecisionReason(confirm)
  const nextAction = reason === 'timeout' ? 'ask_user' : 'stop'
  return {
    content: [{ type: 'text', text: confirmationMessage(reason, locale, fallback) }],
    isError: true,
    structuredContent: { nomiOutcome: { operation, applied: false, denied: true, reason } },
    nextAction,
  }
}
