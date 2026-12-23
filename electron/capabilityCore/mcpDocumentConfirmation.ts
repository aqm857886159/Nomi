import { localConfirmationRefusal, type ElicitationClient } from './mcpElicitation'
import type { ResultLocale } from './mcpToolResults'

type DocumentConfirmationDependencies = {
  elicitBooleanConfirm: ElicitationClient['booleanConfirm']
  invokeForRequest: (method: string, params: Record<string, unknown>, options?: { documentConfirmed?: boolean }) => Promise<unknown>
  reply: (id: unknown, result: unknown) => void
  buildToolResultPayload: (toolName: string, args: Record<string, unknown>, result: unknown) => Record<string, unknown>
  locale: () => ResultLocale
}

export async function handleDocumentEditConfirmation(
  input: Readonly<{ id: unknown; args: Record<string, unknown>; routedMethod: string; built: Record<string, unknown>; requestSignal?: AbortSignal }>,
  dependencies: DocumentConfirmationDependencies,
): Promise<void> {
  // 先核租约、问出项目名，再问人：说得清写进哪个项目，租约失效时也不会白问一次。
  const { projectName } = await dependencies.invokeForRequest('document.write-target', {
    leaseHandle: input.built.leaseHandle,
    projectId: input.built.projectId,
  }) as { projectName: string }
  const locale = dependencies.locale()
  const confirm = await dependencies.elicitBooleanConfirm(locale === 'en' ? {
    message: `Write this change into the script of project “${projectName}”?`,
    title: 'Confirm document change',
    description: 'Approve to write the requested content. Decline or timeout leaves the document and receipt unchanged.',
  } : {
    message: `把这次修改写进项目《${projectName}》的剧本？`,
    title: '确认修改文稿',
    description: '批准后写入。拒绝或超时会保留原文稿和回执。',
  }, input.requestSignal)
  if (!confirm.supported || !confirm.confirmed) {
    const message = !confirm.supported
      ? locale === 'en'
        ? 'This client cannot request confirmation. Use a client with MCP form elicitation or reconnect your signed client in Nomi to restore approval for local edits.'
        : '当前客户端无法显示确认框。请换用支持 MCP 表单确认的客户端，或在 Nomi 中重新连接已签名的客户端。'
      : locale === 'en'
        ? 'Not applied: the document change was not approved.'
        : '未生效：这次文稿修改没有获得批准。'
    dependencies.reply(input.id, localConfirmationRefusal(confirm, 'document.write', locale, message))
    return
  }
  const result = await dependencies.invokeForRequest(input.routedMethod, input.built, { documentConfirmed: true })
  dependencies.reply(input.id, dependencies.buildToolResultPayload('nomi_document_edit', input.args, result))
}
