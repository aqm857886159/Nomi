import { z } from 'zod'
import { desktopT } from '../desktopStrings'
import { parseChangeId } from '../shared/agentCapabilities/changeId'
import { resolveShotIdentities, type ShotEdge, type ShotNumberedNode } from '../shared/canvas/shotNumbering'
import { localConfirmationRefusal, type ElicitationClient } from './mcpElicitation'
import type { ResultLocale } from './mcpToolResults'

// 外部客户端改时间轴（apply / undo）的放行规矩，全在这一个文件：先问人；问不了的，只有 `timelineEditNeedsConfirmation`
// 认得的那一种照做。那一条由主进程按收到的操作判，这边的协议层只转话，不另判一遍。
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
  ask: (operation: 'apply' | 'undo' | 'goBack', locale: ResultLocale) => ({
    message: desktopT(`timeline.${operation}.message`, {}, locale),
    title: desktopT(`timeline.${operation}.title`, {}, locale),
    description: desktopT(`timeline.${operation}.description`, {}, locale),
  }),
  unsupported: (locale: ResultLocale) => desktopT('timeline.unsupported', {}, locale),
  denied: (locale: ResultLocale) => desktopT('timeline.denied', {}, locale),
}

/**
 * 不用问人的时间轴改动只有一种：整笔都是「把画布上的镜头接到片尾」。视频还没出的镜头，可以先拿它的首帧图占着。
 * 写成「认得出才放行」：别的操作、以后新加的操作、多写一格（插到哪、放在第几帧、从哪剪起）都解析不过，整笔要人确认。
 */
const appendsShotsOnly = z.object({
  operation: z.literal('apply'),
  plan: z.strictObject({
    planId: z.unknown().optional(), baseRevision: z.unknown().optional(), summary: z.unknown().optional(),
    operations: z.array(z.strictObject({
      kind: z.literal('place'),
      items: z.array(z.strictObject({ sourceId: z.string() })).min(1),
    })).min(1),
  }),
})

/** 主进程用：这一笔时间轴改动没有人点过头，是不是非要人点头不可。读不到画布就抛，照样不做。 */
export async function timelineEditNeedsConfirmation(
  params: unknown,
  readCanvas: () => Promise<{ nodes: readonly ShotNumberedNode[]; edges: readonly ShotEdge[] }>,
): Promise<boolean> {
  const edit = appendsShotsOnly.safeParse(params)
  if (!edit.success) return true
  const { nodes, edges } = await readCanvas()
  const identities = resolveShotIdentities(nodes, edges)
  // 首帧图认主人：那一镜已经删了，它就只是一张图。
  const isShot = (id: string) => {
    const identity = identities.get(id)
    return identity?.shotRole === 'first_frame' ? Boolean(identity.shotOwnerNodeIds?.length) : Boolean(identity)
  }
  return !edit.data.plan.operations.every(({ items }) => items.every(({ sourceId }) => isShot(sourceId)))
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
  // 撤的是历史版本里的一行，做的是整条换回那一版：问的也是这件事。
  const goesBack = operation === 'undo' && parseChangeId(String(input.built.changeId))?.kind === 'version'
  const confirm = await dependencies.elicitBooleanConfirm(COPY.ask(goesBack ? 'goBack' : operation, locale), input.requestSignal)
  const refuse = (message: string) => {
    dependencies.reply(input.id, localConfirmationRefusal(confirm, `timeline.${operation}`, locale, message))
    return true
  }
  if (confirm.supported && !confirm.confirmed) return refuse(COPY.denied(locale))

  let result: unknown
  try {
    // 问不了人的，照实交给主进程（不带 planConfirmed）：做不做由它判，它说要人点头，才回那句「弹不出确认框」。
    result = await dependencies.invokeForRequest(input.routedMethod, input.built, confirm.supported ? { planConfirmed: true } : undefined)
  } catch (error) {
    if (confirm.supported || (error as { code?: unknown } | null)?.code !== 'human_approval_required') throw error
    return refuse(COPY.unsupported(locale))
  }
  dependencies.reply(input.id, dependencies.buildToolResultPayload(input.toolName, input.args, result))
  return true
}
