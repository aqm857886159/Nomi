// 扫描型门岗共用的两个省力气动作（2026-12-27：推送前那一遍，大头是同一份源码被反复解析成语法树）。
// 只省重复的力气，不判对错：该扫哪些文件、什么算违规，仍由各门岗自己定。
import { loadTypeScript } from './moduleReferences.mjs'

let last = null

/** 几道判据连着问同一份源码时只解析一次。只记最近一份，不攒内存。语法按文件扩展名认，和 createSourceFile 一样。 */
export function parseOnce(file, source) {
  const extension = /\.[^./\\]*$/.exec(file)?.[0] ?? ''
  if (last?.source !== source || last.extension !== extension) {
    const ts = loadTypeScript()
    last = { source, extension, tree: ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true) }
  }
  return last.tree
}

/**
 * 解析之前先看字面：判据要找的词在源码里一个都没有，语法树里也不会有，这份就不用解析。
 * 用转义拼出来的词（\u0077、\x77、行尾反斜杠）字面上看不见，有这类转义就照旧解析。
 */
export function mightContain(source, words) {
  return words.test(source) || /\\[ux0-9\r\n]/.test(source)
}
