import { z } from 'zod'
import type { CapabilityContract } from './capabilityContract'

// 布局读写由渲染层 RPC 按契约 id 调用，不发布模型工具别名。

const bool = z.boolean()
/** 预览页时间轴存得下的高度。界面拖动（src/workbench/preview/panelLayout.ts）和 Agent 读写布局认同一份。 */
export const EDITING_TIMELINE_HEIGHT = { min: 140, max: 720 } as const
const sizes = {
  sourceWidth: z.number().int().min(240).max(520),
  assistantWidth: z.number().int().min(300).max(600),
  timelineHeight: z.number().int().min(EDITING_TIMELINE_HEIGHT.min).max(EDITING_TIMELINE_HEIGHT.max),
}
/** 剪辑页此刻的样子。右边只有一张卡（选中东西是属性，不选是对话），`rightCardWidth: null` = 没人拖过。 */
const layoutShape = z.object({ ...sizes, rightCardWidth: z.number().int().min(300).max(600).nullable(), visibility: z.object({ source: bool, rightCard: bool }).strict() }).strict()
/** 第 1 版的写法：那时属性和对话是两栏。照样收，哪一栏开着都算右边那张卡开着；属性栏的宽和预设名不再有意义。 */
const firstLayoutShape = z.object({
  ...sizes, inspectorWidth: z.number().int().min(200).max(420),
  visibility: z.object({ source: bool, inspector: bool, assistant: bool }).strict(),
  preset: z.enum(['default', 'focus', 'result', 'portrait', 'custom']),
}).strict()

type Layout = z.infer<typeof layoutShape>
type FirstLayout = z.infer<typeof firstLayoutShape>

/** 两种写法收成一种：没说到的就不动。 */
export function layoutPatchOf(layout: Partial<Layout> | Partial<FirstLayout>): Partial<Omit<Layout, 'visibility'>> & { visibility?: Partial<Layout['visibility']> } {
  const { inspectorWidth: _inspectorWidth, preset: _preset, visibility, ...rest } = layout as Partial<Omit<Layout, 'visibility'> & Omit<FirstLayout, 'visibility'>> & { visibility?: Partial<Layout['visibility'] & FirstLayout['visibility']> }
  if (!visibility) return rest
  const { source, rightCard, inspector, assistant } = visibility
  const card = rightCard ?? (inspector === undefined && assistant === undefined ? undefined : Boolean(inspector || assistant))
  return { ...rest, visibility: { ...(source === undefined ? {} : { source }), ...(card === undefined ? {} : { rightCard: card }) } }
}

const layoutReadInputSchema = z.object({ operation: z.literal('read_layout') }).strict()
const layoutWriteInputSchema = z.object({ operation: z.literal('write_layout'), layout: z.union([layoutShape, firstLayoutShape]) }).strict()
const layoutResultSchema = z.object({ operation: z.enum(['read_layout', 'write_layout']), ok: z.boolean(), layout: layoutShape, undoToken: z.string().optional(), receipt: z.string().optional() }).strict()
type LayoutResult = z.infer<typeof layoutResultSchema>

export const LAYOUT_READ_CAPABILITY = {
  id: 'layout.read', version: 2, aliases: {}, inputSchema: layoutReadInputSchema, outputSchema: layoutResultSchema,
  effect: 'read', effectClass: 'reversible_local', execution: { port: 'document', availability: 'renderer_required' }, exposure: 'mcp_safe', requiredScope: 'layout:read', targetKind: 'editing-layout',
} as const satisfies CapabilityContract<z.infer<typeof layoutReadInputSchema>, LayoutResult>

export const LAYOUT_WRITE_CAPABILITY = {
  id: 'layout.write', version: 2, aliases: {}, inputSchema: layoutWriteInputSchema, outputSchema: layoutResultSchema,
  effect: 'reversible_write', effectClass: 'reversible_local', execution: { port: 'document', availability: 'renderer_required' }, exposure: 'mcp_safe', requiredScope: 'layout:write', targetKind: 'editing-layout',
} as const satisfies CapabilityContract<z.infer<typeof layoutWriteInputSchema>, LayoutResult>
