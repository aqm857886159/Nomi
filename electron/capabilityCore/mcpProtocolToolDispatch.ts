import { desktopT, type DesktopTranslationKey } from '../desktopStrings'
import { randomUUID } from 'node:crypto'
import { CANVAS_WRITE_CAPABILITY, isCanvasWriteElicitFirstOperation } from '../shared/agentCapabilities/canvasWrite'
import type { ResultLocale } from './mcpToolResults'
import type { ProgressReporter } from './mcpProgress'
import { handleSemanticGenerationGate, waitForOperation } from './mcpSemanticGenerationFlow'
import { createPlanTrustStore, storyboardConfirmElicit } from './mcpPlanTrust'
import { elicitCreativeGateDecision } from './mcpCreativeGate'
import { handleDocumentEditConfirmation } from './mcpDocumentConfirmation'
import { handleTimelineEditConfirmation } from './mcpTimelineConfirmation'
import type { createGenerationGateConfirmation } from './mcpGateConfirmation'
import { handleTrustDowngrade } from './mcpTrustDowngrade'
import { createElicitationClient, localConfirmationRefusal } from './mcpElicitation'
import { runIntegrationCredentialElicitation } from './mcpCredentialElicitation'
import type { MCP_TOOL_RESOLVER } from './mcpToolCatalog'
import type { McpHost, McpInvokeOptions } from './mcpProtocol'

export type CatalogTool = ReturnType<typeof MCP_TOOL_RESOLVER.list>[number]

export type McpToolDispatchDeps = Readonly<{
  host: Required<McpHost>
  locale: () => ResultLocale
  clientHost: () => string
  elicitation: ReturnType<typeof createElicitationClient>
  planTrust: ReturnType<typeof createPlanTrustStore>
  requestGenerationConfirmation: ReturnType<typeof createGenerationGateConfirmation>['requestGenerationConfirmation']
  buildToolResultPayload: (toolName: string, args: Record<string, unknown>, result: unknown) => Record<string, unknown>
  withRequestSignal: (params: Record<string, unknown>, signal?: AbortSignal) => Record<string, unknown>
}>

/**
 * 审批与派发：付费 / 破坏性 / 方案类工具在这里拦在领域之前；其余原样派发。返回线上的工具结果。
 * 领域确认流（mcp*Confirmation / mcpTrustDowngrade / mcpSemanticGenerationFlow）通过 reply 回话，这里收住它。
 */
export async function dispatchMcpToolCall(
  deps: McpToolDispatchDeps,
  tool: CatalogTool,
  args: Record<string, unknown>,
  requestSignal: AbortSignal,
  progress: ProgressReporter,
): Promise<Record<string, unknown>> {
  const {
    host,
    locale,
    clientHost,
    elicitation,
    planTrust,
    requestGenerationConfirmation,
    buildToolResultPayload,
    withRequestSignal,
  } = deps
  const { booleanConfirm: elicitBooleanConfirm, supportsForm } = elicitation
  const language = locale()

  function refusal(confirm: Awaited<ReturnType<typeof elicitBooleanConfirm>>, operation: unknown, key: DesktopTranslationKey) {
    const replyLocale = locale()
    return localConfirmationRefusal(confirm, operation, replyLocale, desktopT(key, {}, replyLocale))
  }

  let replied: Record<string, unknown> | undefined
  const reply = (_id: unknown, result: unknown) => { replied = result as Record<string, unknown> }
  const answered = () => {
    if (!replied) throw new Error('MCP confirmation flow finished without a result')
    return replied
  }
  const callRef = { tool: tool.name, id: randomUUID() }
  const invokeForRequest = (methodName: string, paramsValue: Record<string, unknown>, options?: McpInvokeOptions) => {
    // The launcher refreshes its locale immediately before serializing the live RPC.
    const scoped = methodName === 'models.list' || methodName === 'models.read'
      ? { ...paramsValue, get locale() { return locale() } } : paramsValue
    const forwardedParams = withRequestSignal(scoped, options?.signal ?? requestSignal)
    const { signal: _signal, ...forwardedOptions } = options ?? {}
    return host.invoke(methodName, forwardedParams, { ...forwardedOptions, call: callRef })
  }
  const id = undefined
  const observe = {
    progress,
    invoke: (method: string, params: Record<string, unknown>, signal?: AbortSignal) =>
      invokeForRequest(method, params, { signal }),
  }
  const built = tool.build(args) as Record<string, unknown>
  const routedMethod = typeof (tool as { resolveMethod?: unknown }).resolveMethod === 'function'
    ? (tool as { resolveMethod: (a: Record<string, unknown>) => string }).resolveMethod(args)
    : tool.method
  if (tool.name === 'nomi_run_start') built.actorId = clientHost()

  if (tool.name === 'nomi_run_gate' && args.action === 'decide') {
    const confirm = await elicitCreativeGateDecision(
      elicitation,
      locale,
      args,
      (method, params) => invokeForRequest(method, params),
      requestSignal,
    )
    if (!confirm.supported) {
      return refusal(confirm, routedMethod, 'edit.unsupported')
    }
    if (!confirm.confirmed) {
      return refusal(confirm, routedMethod, 'edit.creativeDenied')
    }
    return buildToolResultPayload(tool.name, args, await invokeForRequest(routedMethod, built))
  }

  if (
    tool.name === 'nomi_run_control' &&
    await handleTrustDowngrade(
      { id, toolName: tool.name, args, built, routedMethod, requestSignal },
      { invokeForRequest, requestGenerationConfirmation, reply, buildToolResultPayload, locale },
    )
  ) {
    return answered()
  }

  if (tool.name === 'nomi_canvas_maintenance') {
    const nodeIds = Array.isArray(built.nodeIds) ? built.nodeIds.length : 0
    const undo = built.operation === 'undo_canvas_delete'
    const confirm = await elicitBooleanConfirm({
      message: undo
        ? desktopT('edit.restore', {}, language)
        : desktopT('edit.delete', { nodeIds }, language),
      title: undo ? desktopT('edit.undoTitle', {}, language) : desktopT('edit.deleteTitle', {}, language),
      description: desktopT('edit.detail', {}, language),
    }, requestSignal)
    if (!confirm.supported) {
      throw Object.assign(new Error(desktopT('edit.required', {}, language)), { code: 'human_approval_required' })
    }
    if (!confirm.confirmed) return undo
      ? refusal(confirm, built.operation, 'edit.restoreDenied')
      : refusal(confirm, built.operation, 'edit.deleteDenied')
    return buildToolResultPayload(tool.name, args, await invokeForRequest(tool.method, { ...built, confirmation: true }))
  }

  if (routedMethod === CANVAS_WRITE_CAPABILITY.id && isCanvasWriteElicitFirstOperation(built.operation) && supportsForm() && host.isAppOpen()) {
    const operation = built.operation
    const confirm = await elicitBooleanConfirm(storyboardConfirmElicit(operation, locale()), requestSignal)
    if (!confirm.confirmed) {
      return refusal(confirm, operation, 'edit.storyboardDenied')
    }
  }

  if (
    tool.name === 'nomi_timeline_edit' &&
    await handleTimelineEditConfirmation(
      { id, toolName: tool.name, args, routedMethod, built, requestSignal },
      { elicitBooleanConfirm, invokeForRequest, reply, buildToolResultPayload, locale },
    )
  ) {
    return answered()
  }

  if (tool.name === 'nomi_document_edit') {
    await handleDocumentEditConfirmation(
      { id, args, routedMethod, built, requestSignal },
      { elicitBooleanConfirm, invokeForRequest, reply, buildToolResultPayload, locale },
    )
    return answered()
  }

  if (
    routedMethod === CANVAS_WRITE_CAPABILITY.id &&
    supportsForm() &&
    host.isAppOpen() &&
    built.operation === 'create_canvas_nodes' &&
    Array.isArray(built.nodes) &&
    built.nodes.length >= 2
  ) {
    const batch = await planTrust(
      built,
      built.nodes.length,
      elicitBooleanConfirm,
      () => invokeForRequest(tool.method, built, { planConfirmed: true }),
      requestSignal,
      locale(),
    )
    if (batch.denied) {
      if (batch.denied.action !== 'decline') return refusal(batch.denied, built.operation, 'edit.canvasDenied')
      return buildToolResultPayload(tool.name, args, { operation: built.operation, ids: [], cancelled: true, reason: 'declined' })
    }
    return buildToolResultPayload(tool.name, args, batch.result)
  }

  if (tool.name === 'nomi_operation_gate' && args.phase === 'request') {
    await handleSemanticGenerationGate(
      id,
      tool.name,
      args,
      built,
      {
        ...observe,
        requestConfirmation: (challenge, signal) => requestGenerationConfirmation(challenge, signal),
        buildResult: buildToolResultPayload,
        reply,
        locale,
      },
      requestSignal,
    )
    return answered()
  }

  if (tool.name === 'nomi_model_setup' && args.action === 'connect_provider') {
    const outcome = await runIntegrationCredentialElicitation({
      built,
      method: routedMethod,
      invoke: (method, params) => invokeForRequest(method, params),
      elicitation,
      locale: locale(),
      signal: requestSignal,
    })
    if (outcome.kind === 'error') throw new Error(outcome.message)
    return buildToolResultPayload(tool.name, args, outcome.result)
  }

  const result = await invokeForRequest(routedMethod, built)
  const observed = routedMethod === 'nomi_start_generation' || routedMethod === 'nomi_operation_read'
    ? await waitForOperation(result, built, args.waitMs, observe, requestSignal)
    : result
  return buildToolResultPayload(tool.name, args, observed)
}
