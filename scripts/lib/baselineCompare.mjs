// 存量清单（scripts/*baseline*.json 一类）的唯一读法：现状比清单多的才算违规；清单里有、现状已经没有的只打一行提示。
// 修好一处毛病不该因为清单里还留着那一行就红。清多余的行交给各检查自己的 --update-baseline（夜里那趟跑一次）。

/** 身份数组 → 每个 1 处；Map / 普通对象 → 身份对应处数。 */
function counts(input) {
  if (input instanceof Map) return input
  if (Array.isArray(input) || input instanceof Set) {
    const out = new Map()
    for (const id of input) out.set(id, (out.get(id) ?? 0) + 1)
    return out
  }
  return new Map(Object.entries(input))
}

/** 提示行的开头；夜里那趟按它把各检查的提示收进报告。 */
export const SHRUNK_MARK = '[清单有多余行]'

export function noteShrunk(label, gone) {
  if (gone.length === 0) return
  const shown = gone.slice(0, 5).join('、')
  console.log(`${SHRUNK_MARK} ${label}：${gone.length} 条现状已经没有或变少了（不拦）：${shown}${gone.length > 5 ? ' 等' : ''}`)
}

/**
 * @param {string} label 哪份清单
 * @param {Map<string, number> | Record<string, number> | Iterable<string>} current 现状
 * @param {Map<string, number> | Record<string, number> | Iterable<string>} listed 清单
 * @returns {{ id: string, count: number, allowed: number }[]} 比清单多的那些；少了的在这里直接打提示
 */
export function extrasOverBaseline(label, current, listed) {
  const now = counts(current)
  const known = counts(listed)
  noteShrunk(label, [...known].filter(([id, allowed]) => (now.get(id) ?? 0) < allowed).map(([id]) => id))
  return [...now].filter(([id, count]) => count > (known.get(id) ?? 0)).map(([id, count]) => ({ id, count, allowed: known.get(id) ?? 0 }))
}
