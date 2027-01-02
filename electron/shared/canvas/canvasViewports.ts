import { z } from 'zod'

export const CANVAS_MIN_ZOOM = 0.2
export const CANVAS_MAX_ZOOM = 3

export const categoryViewportsSchema = z.record(z.string().min(1), z.object({
  zoom: z.number().finite().min(CANVAS_MIN_ZOOM).max(CANVAS_MAX_ZOOM),
  offset: z.object({ x: z.number().finite(), y: z.number().finite() }),
}))
export type CategoryViewports = z.infer<typeof categoryViewportsSchema>

// 必须在 schema 剥掉会话标记之前投影。自动取景不能替换上次手动留下的视角。
export function persistableCategoryViewports(
  live: Record<string, CategoryViewports[string] & { automatic?: true }>,
  stored?: CategoryViewports,
): CategoryViewports {
  return { ...stored, ...Object.fromEntries(Object.entries(live ?? {}).filter(([, view]) => !view.automatic)
    // 动画走到头的缩放常差一点点（1 → 0.2 算出 0.19999999999999996）：写进项目之前夹回上下限。
    .map(([categoryId, view]) => [categoryId, { ...view, zoom: Math.min(CANVAS_MAX_ZOOM, Math.max(CANVAS_MIN_ZOOM, view.zoom)) }])) }
}

// 退出时只欠视角：沿用项目保存通道，在最新原始记录上合并。不能把打开时的迁移、旧名字或旧游标写回去。
export function withSavedViewports<T extends { payload?: unknown }>(current: T, input: unknown) {
  const { categoryViewports } = z.object({ categoryViewports: categoryViewportsSchema }).parse(input)
  if (!current.payload || typeof current.payload !== 'object' || Array.isArray(current.payload)) throw new Error('Invalid project payload')
  const stored = 'categoryViewports' in current.payload ? current.payload.categoryViewports : undefined
  const previous = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
  return { ...current, payload: { ...current.payload, categoryViewports: { ...previous, ...categoryViewports } } }
}
