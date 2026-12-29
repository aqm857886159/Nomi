import { z } from 'zod'
import {
  CANVAS_READ_CAPABILITY, canvasReadSemanticInputSchema, projectCanvasRead, type CanvasReadResult,
} from '../shared/agentCapabilities/canvasRead'
import { projectCanvasForAgent } from '../shared/agentCapabilities/canvasReadCompact'
import {
  isCanvasResult, MAX_AGENT_CONTEXT_SNAPSHOT_HANDLES, type CanvasResultSubject,
} from '../shared/agentContextSnapshot'
import { bindLaneTool, LaneDomainFailure, type LaneToolDescriptor } from './laneRuntimePort'

const item = z.object({
  targetId: z.string().min(1).max(120).refine(id => !/[\s|]/u.test(id)),
  revision: z.string().regex(/^\d{1,16}$/).refine(value => Number.isSafeInteger(Number(value))),
  canvasResult: z.custom<CanvasResultSubject['canvasResult']>(isCanvasResult).optional(),
}).strict()
const scope = z.object({ items: z.array(item).min(1).max(MAX_AGENT_CONTEXT_SNAPSHOT_HANDLES) }).strict()
export type CanvasQuestion = z.input<typeof scope>

/** Supplied by the bound project session, never by the model or a persisted request.
 * Check the same open project instance on both sides of any await. Use the canvas
 * owner's stable version list. Do not project/de-duplicate nodes before checking IDs. */
export type ReadCanvasSelection = (signal: AbortSignal) => Promise<{
  revision: string
  selectedNodeIds: readonly string[]
  nodes: readonly (Pick<CanvasReadResult['nodes'][number], 'id' | 'kind' | 'title' | 'status' | 'position'> & {
    versions: readonly CanvasResultSubject['canvasResult'][]
  })[]
}>

function stale(): never {
  throw new LaneDomainFailure({
    code: 'capability_target_stale',
    message: 'The selected canvas version is no longer available in this view.',
    nextAction: 'Ask the user to reselect the version. Do not substitute the current image.',
  })
}

/** Single admission. The returned closure and its pins never enter Pi's session file. */
export async function prepareCanvasQuestion(
  question: CanvasQuestion, read: ReadCanvasSelection, spec: LaneToolDescriptor, signal: AbortSignal,
) {
  const { items } = scope.parse(question)
  const ids = items.map(i => i.targetId)
  const selected = new Set(ids)
  if (selected.size !== ids.length || spec.name !== CANVAS_READ_CAPABILITY.aliases.pi
    || spec.contractId !== CANVAS_READ_CAPABILITY.id || spec.effect !== CANVAS_READ_CAPABILITY.effect) stale()

  function verify(view: Awaited<ReturnType<ReadCanvasSelection>>, admission: boolean) {
    if (admission && (view.selectedNodeIds.length !== ids.length
      || new Set(view.selectedNodeIds).size !== ids.length
      || view.selectedNodeIds.some(id => !selected.has(id))
      || items.some(i => i.revision !== view.revision))) stale()
    const byId = new Map<string, (typeof view.nodes)[number]>()
    for (const node of view.nodes) {
      if (!selected.has(node.id)) continue
      if (byId.has(node.id)) stale()
      byId.set(node.id, node)
    }
    return items.map(({ targetId, canvasResult }) => {
      const node = byId.get(targetId)
      if (!node) stale()
      const { id, kind, title, status, position, versions } = node
      if (canvasResult) {
        const matches = versions.filter(version => version.resultId === canvasResult.resultId)
        if (matches.length !== 1 || matches[0]?.versionNo !== canvasResult.versionNo) stale()
      } else if (versions.length) stale()
      return { id, kind, title, status, position, ...(canvasResult ? { result: { id: canvasResult.resultId } } : {}) }
    })
  }

  const captured = verify(await read(signal), true)
  signal.throwIfAborted()
  const view = projectCanvasRead({ nodes: captured, selectedNodeIds: ids, groups: [], edges: [] })
  const pins = items.flatMap(i => i.canvasResult ? [{ ...i, canvasResult: i.canvasResult }] : [])
  const projection = projectCanvasForAgent(view, [], pins)
  if (projection.selection.listed !== ids.length || projection.selection.omitted) stale()

  let received = false
  const tool = bindLaneTool({
    ...spec, schema: canvasReadSemanticInputSchema, prepareArguments: undefined,
    description: 'Read only the cards selected for this question. No arguments.',
    examples: [],
  }, async (args, context) => {
    canvasReadSemanticInputSchema.parse(args)
    const live = verify(await read(context.signal), false)
    context.signal.throwIfAborted()
    if (live.some((node, i) => node.kind !== captured[i]?.kind)) stale()
    received = true
    return { ok: true, text: projection.text, details: { nodeCount: ids.length, selection: projection.selection } }
  })
  function allows(name: string, args: unknown) {
    return !received && name === tool.name && canvasReadSemanticInputSchema.safeParse(args).success
  }
  return { tool, received: () => received, allows }
}

export type CanvasQuestionTurn = Awaited<ReturnType<typeof prepareCanvasQuestion>>
