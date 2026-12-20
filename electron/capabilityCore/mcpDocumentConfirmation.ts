import { desktopT } from '../desktopStrings'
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
  const locale = dependencies.locale()
  const confirm = await dependencies.elicitBooleanConfirm({
    message: desktopT('document.confirm.message', {}, locale),
    title: desktopT('document.confirm.title', {}, locale),
    description: desktopT('document.confirm.description', {}, locale),
  }, input.requestSignal)
  if (!confirm.supported || !confirm.confirmed) {
    const message = !confirm.supported
      ? desktopT('document.unsupported', {}, locale)
      : desktopT('document.denied', {}, locale)
    dependencies.reply(input.id, localConfirmationRefusal(confirm, 'document.write', locale, message))
    return
  }
  const result = await dependencies.invokeForRequest(input.routedMethod, input.built, { documentConfirmed: true })
  dependencies.reply(input.id, dependencies.buildToolResultPayload('nomi_document_edit', input.args, result))
}
