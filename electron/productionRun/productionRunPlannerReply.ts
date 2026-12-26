// 渲染层拟稿回话（方向、脚本、分镜）的读取：形状不对就抛，driver 保持现状，不硬塞半截结果。

export function planValue(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Storyboard planner returned no plan')
  const record = value as Record<string, unknown>
  const plan = record.plan
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('Storyboard planner returned no structured plan')
  return plan as Record<string, unknown>
}

/** B1：把 renderer 拟的方向候选清洗成 2-3 个安全条目（key 唯一/安全、title+oneLiner 非空截断）；
 * 不足 2 个或全废 → 抛错，让 driver 保持现状 gate（title/summary 兜底），不硬塞空候选。 */
export function normalizeDirectionCandidates(value: unknown): Array<{ key: string; title: string; oneLiner: string }> {
  const list = Array.isArray(value) ? value : []
  const seen = new Set<string>()
  const out: Array<{ key: string; title: string; oneLiner: string }> = []
  for (let index = 0; index < list.length && out.length < 3; index += 1) {
    const item = list[index]
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const raw = item as Record<string, unknown>
    const rawKey = typeof raw.key === 'string' ? raw.key.trim() : ''
    const key = /^[A-Za-z0-9._-]{1,40}$/.test(rawKey) ? rawKey : `dir-${index + 1}`
    const title = typeof raw.title === 'string' ? raw.title.trim() : ''
    const oneLiner = typeof raw.oneLiner === 'string' ? raw.oneLiner.trim() : ''
    if (!title || !oneLiner || seen.has(key)) continue
    seen.add(key)
    out.push({ key, title: title.slice(0, 80), oneLiner: oneLiner.slice(0, 200) })
  }
  if (out.length < 2) throw new Error('Direction planner returned fewer than two usable candidates')
  return out
}

export function scriptText(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Script planner returned no draft')
  const record = value as Record<string, unknown>
  const nested = record.script && typeof record.script === 'object' && !Array.isArray(record.script)
    ? record.script as Record<string, unknown>
    : undefined
  const text = [record.text, record.content, nested?.text, nested?.content]
    .find((candidate): candidate is string => typeof candidate === 'string' && candidate.trim().length > 0)
  if (!text) throw new Error('Script planner returned no draft text')
  return text
}
