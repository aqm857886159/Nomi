import { randomUUID } from 'node:crypto'
import { CANVAS_WRITE_CAPABILITY, isCanvasWriteElicitFirstOperation, type CanvasWriteOperation } from '../shared/agentCapabilities/canvasWrite'
import type { ResultLocale } from './mcpToolResults'
import type { ProgressReporter } from './mcpProgress'
import { handleSemanticGenerationGate, waitForOperation } from './mcpSemanticGenerationFlow'
import { canvasEditConfirmElicit, createPlanTrustStore, delegatedLocalApproval, storyboardConfirmElicit } from './mcpPlanTrust'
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
  const en = locale() === 'en'

  function refusal(confirm: Awaited<ReturnType<typeof elicitBooleanConfirm>>, operation: unknown, zh: string, en: string) {
    const language = locale()
    return localConfirmationRefusal(confirm, operation, language, language === 'en' ? en : zh)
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
      return refusal(
        confirm,
        routedMethod,
        '未生效：当前客户端无法显示 Nomi 强制的人为确认，请改在 Nomi 中决定这道门。',
        'Not applied: this client cannot show Nomi\'s required human confirmation. Decide this gate in Nomi instead.',
      )
    }
    if (!confirm.confirmed) {
      return refusal(confirm, routedMethod, '未生效：你没有确认这次创意决定。', 'Not applied: you did not confirm this creative decision.')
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

  if (tool.name === 'nomi_remove_provider' || (tool.name === 'nomi_run_control' && args.action === 'cancel')) {
    const models = Array.isArray(args.modelKeys) ? args.modelKeys.join(', ') : undefined
    const target = tool.name === 'nomi_remove_provider'
      ? en
        ? `Permanently remove ${args.vendorKey}: ${models ?? 'connection, saved key and models'}?`
        : `永久删除 ${args.vendorKey} 的${models ? '以下模型：' + models : '连接、已保存的密钥和模型'}吗？`
      : en
        ? `Cancel production run ${args.runId}? Submitted work may still incur charges.`
        : `取消制作任务 ${args.runId} 吗？已提交的任务仍可能产生费用。`
    const confirm = await elicitBooleanConfirm({
      title: en ? 'Confirm destructive action' : '确认删除或取消操作', message: target, description: target,
    }, requestSignal)
    if (!confirm.supported) throw Object.assign(new Error(en ? 'Human confirmation required' : '需要本人确认'), { code: 'human_approval_required' })
    if (!confirm.confirmed) return refusal(confirm, routedMethod, '操作未获批准。', 'Action not approved.')
  }

  if (tool.name === 'nomi_canvas_maintenance') {
    const maintenanceApproval = delegatedLocalApproval(host.getAuthenticatedClient?.(), routedMethod, built.operation)
    if (maintenanceApproval && 'confirmation' in maintenanceApproval && maintenanceApproval.confirmation) {
      return buildToolResultPayload(tool.name, args, await invokeForRequest(tool.method, { ...built, confirmation: true }))
    }
    const nodeIds = Array.isArray(built.nodeIds) ? built.nodeIds.length : 0
    const undo = built.operation === 'undo_canvas_delete'
    const confirm = await elicitBooleanConfirm({
      message: undo
        ? (en ? 'Restore the canvas nodes from this deletion?' : '恢复这次删除的画布节点吗？')
        : (en ? `Delete ${nodeIds} canvas nodes? You can undo this.` : `删除这 ${nodeIds} 个画布节点吗？可以撤销。`),
      title: undo ? (en ? 'Confirm undo' : '确认撤销删除') : (en ? 'Confirm Canvas deletion' : '确认删除画布节点'),
      description: en
        ? 'Nomi checks the project lease and changes only the nodes in this request.'
        : 'Nomi 会核验项目租约，只更改本次请求涉及的节点。',
    }, requestSignal)
    if (!confirm.supported) {
      throw Object.assign(new Error(en ? 'Human confirmation is required before changing Canvas nodes' : '更改画布节点前需要本人确认'), { code: 'human_approval_required' })
    }
    if (!confirm.confirmed) return undo
      ? refusal(confirm, built.operation, '未批准恢复画布节点。', 'Restoring the canvas nodes was not approved.')
      : refusal(confirm, built.operation, '未批准删除画布节点。', 'Canvas node deletion was not approved.')
    return buildToolResultPayload(tool.name, args, await invokeForRequest(tool.method, { ...built, confirmation: true }))
  }

  const approval = delegatedLocalApproval(host.getAuthenticatedClient?.(), routedMethod, built.operation)
  if (approval && !('confirmation' in approval)) {
    return buildToolResultPayload(tool.name, args, await invokeForRequest(routedMethod, built, approval))
  }

  if (routedMethod === CANVAS_WRITE_CAPABILITY.id && !supportsForm()) {
    throw Object.assign(new Error(en ? 'Human confirmation is required before editing the canvas' : '编辑画布前需要本人确认'), { code: 'human_approval_required' })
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
      if (batch.denied.action !== 'decline') return refusal(batch.denied, built.operation, '未批准画布修改。', 'Canvas change was not approved.')
      return buildToolResultPayload(tool.name, args, { operation: built.operation, ids: [], cancelled: true, reason: 'declined' })
    }
    return buildToolResultPayload(tool.name, args, batch.result)
  }

  if (routedMethod === CANVAS_WRITE_CAPABILITY.id) {
    const operation = built.operation as CanvasWriteOperation
    const confirm = await elicitBooleanConfirm(
      isCanvasWriteElicitFirstOperation(operation)
        ? storyboardConfirmElicit(operation, locale())
        : canvasEditConfirmElicit(operation, locale()),
      requestSignal,
    )
    if (!confirm.confirmed) return refusal(confirm, operation, '未批准画布修改。', 'Canvas change was not approved.')
    return buildToolResultPayload(tool.name, args, await invokeForRequest(routedMethod, built, { planConfirmed: true }))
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
