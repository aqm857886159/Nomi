const PLAN_REFERENCE = /docs\/plan\/[\w./+-]+\.md/g

/** PR 正文里引用到的计划文档路径（去重，保序）。 */
export function referencedPlans(body) {
  const found = new Set()
  for (const match of String(body ?? '').matchAll(PLAN_REFERENCE)) found.add(match[0])
  return [...found]
}
