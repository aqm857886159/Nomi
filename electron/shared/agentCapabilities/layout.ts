import { z } from 'zod'
import type { CapabilityContract } from './capabilityContract'

// 布局读写由渲染层 RPC 按契约 id 调用，不发布模型工具别名。

const bool = z.boolean()
/** 预览页时间轴存得下的高度。界面拖动（src/workbench/preview/panelLayout.ts）和 Agent 读写布局认同一份。 */
export const EDITING_TIMELINE_HEIGHT = { min: 140, max: 720 } as const
const layoutShape = z.strictObject({
  sourceWidth: z.int().min(240).max(520),
  inspectorWidth: z.int().min(200).max(420),
  assistantWidth: z.int().min(320).max(600),
  timelineHeight: z.int().min(EDITING_TIMELINE_HEIGHT.min).max(EDITING_TIMELINE_HEIGHT.max),
  visibility: z.strictObject({ source: bool, inspector: bool, assistant: bool }),
  preset: z.enum(['default', 'focus', 'result', 'portrait', 'custom']),
})

const layoutReadInputSchema = z.strictObject({ operation: z.literal('read_layout') })
const layoutWriteInputSchema = z.strictObject({ operation: z.literal('write_layout'), layout: layoutShape })
const layoutResultSchema = z.strictObject({ operation: z.enum(['read_layout', 'write_layout']), ok: z.boolean(), layout: layoutShape, undoToken: z.string().optional(), receipt: z.string().optional() })
type LayoutResult = z.infer<typeof layoutResultSchema>

export const LAYOUT_READ_CAPABILITY = {
  id: 'layout.read', version: 1, aliases: {}, inputSchema: layoutReadInputSchema, outputSchema: layoutResultSchema,
  effect: 'read', effectClass: 'reversible_local', execution: { port: 'document', availability: 'renderer_required' }, exposure: 'mcp_safe', requiredScope: 'layout:read', targetKind: 'editing-layout',
} as const satisfies CapabilityContract<z.infer<typeof layoutReadInputSchema>, LayoutResult>

export const LAYOUT_WRITE_CAPABILITY = {
  id: 'layout.write', version: 1, aliases: {}, inputSchema: layoutWriteInputSchema, outputSchema: layoutResultSchema,
  effect: 'reversible_write', effectClass: 'reversible_local', execution: { port: 'document', availability: 'renderer_required' }, exposure: 'mcp_safe', requiredScope: 'layout:write', targetKind: 'editing-layout',
} as const satisfies CapabilityContract<z.infer<typeof layoutWriteInputSchema>, LayoutResult>
