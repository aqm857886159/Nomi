import { parseArgs } from 'node:util'

/** 只用于按 --only 选场、按 check 计数的走查。用实际完成的场次核对，平台限定的场次不会被算进去。 */
export function walkScenes({ argv = process.argv.slice(2), list = false } = {}) {
  const { values } = parseArgs({ args: argv, options: { only: { type: 'string', multiple: true } }, strict: false, allowPositionals: true })
  const only = values.only?.[0] ?? null
  const names = typeof only === 'string' ? only.split(',').map(name => name.trim()) : []
  if (values.only && (values.only.length !== 1 || !names.length || (!list && names.length !== 1)
    || names.some(name => !name || name.startsWith('--')) || new Set(names).size !== names.length)) {
    throw new Error(list ? '--only 需要逗号分隔的不重复场次名' : '--only 需要一个场次名')
  }

  const completed = new Set()
  return {
    only,
    includes: name => !names.length || names.includes(name),
    complete(name) { completed.add(name) },
    checkedCount(passed) {
      const missing = names.filter(name => !completed.has(name))
      if (missing.length) throw new Error(`--only 未完成的场次：${missing.join('、')}`)
      if (!completed.size || !passed) throw new Error('走查没有完成场次或断言')
      return passed
    },
  }
}
