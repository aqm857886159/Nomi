/** 旧项目用两个端点给连线编号，不同用途的线可能重号。项目、日志快照与后台编辑
 * 必须认出同一条线。先留出所有原号，再按文件顺序分配旧版的 ::次序，只复制重号的行。
 * 不改引用次序、未知字段或入参。普通事件仍按原编号去重。
 */
export function disambiguateSnapshotEdges<T>(rows: T[]): T[] {
  const reserved = new Set<string>()
  for (const row of rows) {
    if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string') reserved.add(row.id.trim())
  }
  if (reserved.size === rows.length) return rows

  const used = new Set<string>()
  return rows.map(row => {
    if (!row || typeof row !== 'object' || !('id' in row) || typeof row.id !== 'string') return row
    const id = row.id.trim()
    if (!id) return row
    if (!used.has(id)) {
      used.add(id)
      return row
    }
    const order = 'order' in row ? row.order : undefined
    let suffix = typeof order === 'number' && Number.isSafeInteger(order) ? order : used.size
    let next = `${id}::${suffix}`
    while (reserved.has(next) || used.has(next)) {
      suffix = suffix < Number.MAX_SAFE_INTEGER ? suffix + 1 : used.size
      next = `${id}::${suffix}`
    }
    used.add(next)
    return { ...row, id: next }
  })
}
