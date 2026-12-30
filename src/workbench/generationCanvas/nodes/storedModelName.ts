// 单独一个文件：分镜失败按钮这类轻界面只要这一句，不该为它把整个画布库带进来。
export function storedModelLabel(meta: Record<string, unknown> | undefined): string {
  return typeof meta?.modelLabel === 'string' ? meta.modelLabel.trim() : ''
}

/** 节点上存下的这个模型的显示名。和 id 一样的不算名字（落节点时清单里查不到就只能写 id）。 */
export function storedModelName(
  nodes: ReadonlyArray<{ meta?: Record<string, unknown> }>,
  vendorKey: string | null | undefined,
  modelKey: string,
): string | undefined {
  for (const node of nodes) {
    const meta = node.meta
    if (!meta || meta.modelKey !== modelKey || (vendorKey && (meta.modelVendor || meta.vendor) !== vendorKey)) continue
    const label = storedModelLabel(meta)
    if (label && label !== modelKey && label !== meta.modelAlias) return label
  }
  return undefined
}
