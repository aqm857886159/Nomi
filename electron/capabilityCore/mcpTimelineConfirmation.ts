import { desktopT } from '../desktopStrings'
import { localConfirmationRefusal, type ElicitationClient } from './mcpElicitation'
import type { ResultLocale } from './mcpToolResults'

// The protocol resolves authenticated delegation first. This is the human confirmation
// path for timeline apply/undo without that delegation.
//
// Why it had to be added rather than merely fixed: `rpcServer.ts` already refused apply/undo unless the
// request carried `planConfirmed: true`, but nothing in the protocol layer ever set that flag for
// timeline.write — it was only ever minted for `canvas.write / create_canvas_nodes`. Combined with
// `timeline:write` being absent from every project-session scope grant, the tool could preview an edit
// and then never apply it, from any client, ever. Two independently unreachable gates in front of a
// tool that is advertised in `tools/list` and whose preview works: the user's agent proposes a change,
// shows them the diff, and then dies on "Project lease scope is insufficient".
//
// (Same shape as the 2026-09-03 finding where the client-confirmation surface was unreachable in
// production. The lesson repeats: "the client supports it" and "our side can reach it" are two separate
// facts and both have to be checked.)
//
// Import desktopStrings directly so the bare Node launcher never loads Electron.

type TimelineConfirmationDependencies = {
  elicitBooleanConfirm: ElicitationClient['booleanConfirm']
  invokeForRequest: (method: string, params: Record<string, unknown>, options?: { planConfirmed?: boolean }) => Promise<unknown>
  reply: (id: unknown, result: unknown) => void
  buildToolResultPayload: (toolName: string, args: Record<string, unknown>, result: unknown) => Record<string, unknown>
  locale: () => ResultLocale
}

/** Only apply/undo change the timeline; `preview` is read-shaped and needs no approval. */
function timelineWriteOperation(built: Record<string, unknown>): 'apply' | 'undo' | null {
  return built.operation === 'apply' || built.operation === 'undo' ? built.operation : null
}

const COPY = {
  ask: (operation: 'apply' | 'undo', locale: ResultLocale) => ({
    message: desktopT(`timeline.${operation}.message`, {}, locale),
    title: desktopT(`timeline.${operation}.title`, {}, locale),
    description: desktopT(`timeline.${operation}.description`, {}, locale),
  }),
  unsupported: (locale: ResultLocale) => desktopT('timeline.unsupported', {}, locale),
  denied: (locale: ResultLocale) => desktopT('timeline.denied', {}, locale),
}

/**
 * Returns `true` when it has already replied (approved-and-invoked, denied, or unsupported) and the
 * caller must stop; `false` when this request is not a timeline write and should follow the normal path.
 */
export async function handleTimelineEditConfirmation(
  input: Readonly<{
    id: unknown
    toolName: string
    args: Record<string, unknown>
    routedMethod: string
    built: Record<string, unknown>
    requestSignal?: AbortSignal
  }>,
  dependencies: TimelineConfirmationDependencies,
): Promise<boolean> {
  if (input.toolName !== 'nomi_timeline_edit') return false
  const operation = timelineWriteOperation(input.built)
  if (!operation) return false

  const locale = dependencies.locale()
  const confirm = await dependencies.elicitBooleanConfirm(COPY.ask(operation, locale), input.requestSignal)
  if (!confirm.supported || !confirm.confirmed) {
    const message = confirm.supported ? COPY.denied(locale) : COPY.unsupported(locale)
    dependencies.reply(input.id, localConfirmationRefusal(confirm, `timeline.${operation}`, locale, message))
    return true
  }

  const result = await dependencies.invokeForRequest(input.routedMethod, input.built, { planConfirmed: true })
  dependencies.reply(input.id, dependencies.buildToolResultPayload(input.toolName, input.args, result))
  return true
}
