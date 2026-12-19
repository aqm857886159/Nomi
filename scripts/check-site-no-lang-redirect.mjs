#!/usr/bin/env node
// 门岗：官网任何页面都不许按浏览器语言自动跳转（2026-12-20 拍板）。
//
// 为什么：Googlebot 以英文渲染 `/` 时，按 navigator.language 触发的 location.replace('/en/') 会把它带去英文首页，
// Google 就把中英两个首页并成一页，`/en/` 判「重复」不收录。语言建议只能是页面上的一条提示，由访客自己点。
// 判据：内联 <script> 里的 location.replace(...)、location.assign(...)、location.href = ...、window.location = ...，只要它所在的那一行、
// 或包着它的 if 条件、或它的目标，读了 navigator.language(s)（含经变量一路传过来的值），就红。读了语言只用来显示提示条、
// 下载按钮自己的 location.href = 下载地址，都不红。
// 为什么是事后扫描而不是源头消灭：页面脚本是自由 JS，没有类型能让「按语言跳转」写不出来；扫的是构建产物（爬虫看到的东西），不是源码写法。
// 实际拦得住的范围（只此而已）：同一个内联脚本里，location.replace(...)、location.assign(...)、location.href = ...、window.location = ...
// 这四种写法，所在行、外层 if 条件或目标，直接读了 navigator.language(s)，或读了由它经 const / let / var 一路赋值传过来的变量。
// 拦不住的（实测判绿，靠评审）：把语言或跳转拆进不同函数、通过参数或对象属性传递；location = '...'、location.pathname = ...；
// 跳转写在 else 分支里；先 `let l` 再赋值 `l = navigator.language`；先用 if 提前 return 再跳转；
// 用脚本插入 <meta http-equiv="refresh">；服务端按请求头跳转。
//
// 用法：node scripts/check-site-no-lang-redirect.mjs [--root <官网副本目录>]
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { listHtmlFiles, readRelative, rootFromArgs } from './marketing/html-scan.mjs'

const READS_LANGUAGE = /navigator\s*\.\s*languages?\b/
const NAVIGATES = /\blocation\s*\.\s*(?:replace|assign)\s*\(|\blocation\s*\.\s*href\s*=(?!=)|\b(?:window|document)\s*\.\s*location\s*=(?!=)/g
const INLINE_SCRIPT = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi
const DECLARATION = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g

const mentions = (text, names) => READS_LANGUAGE.test(text) || [...names].some((name) => new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(text))

/** 脚本里「值来自浏览器语言」的变量名：右边（含续行的 .map(...) 链）读了 navigator.language(s) 或已污染的变量，就算，一直传到不动为止。 */
function languageDerivedNames(body) {
  const declarations = [...body.matchAll(DECLARATION)].map((match) => {
    const start = match.index + match[0].length
    const rest = body.slice(start)
    const end = rest.search(/\n\s*[^\s.?:|&+,)\]]/)
    return { name: match[1], rhs: end < 0 ? rest : rest.slice(0, end) }
  })
  const names = new Set()
  for (let changed = true; changed;) {
    changed = false
    for (const { name, rhs } of declarations) {
      if (!names.has(name) && mentions(rhs, names)) {
        names.add(name)
        changed = true
      }
    }
  }
  return names
}

/** 跳转语句所在的整行，加上往外每一层 `if (...) {` 的条件：任何一处和浏览器语言挂钩，这次跳转就是「按语言跳转」。 */
function controllingText(body, position) {
  const lineStart = body.lastIndexOf('\n', position) + 1
  const lineEnd = body.indexOf('\n', position)
  const parts = [body.slice(lineStart, lineEnd < 0 ? body.length : lineEnd)]
  const before = body.slice(0, lineStart)
  const previous = before.trimEnd().split('\n').at(-1) ?? ''
  if (/^\s*(?:\}\s*)?(?:else\s+)?if\s*\(.*\)\s*$/.test(previous)) parts.push(previous)
  let depth = 0
  for (let index = position; index >= 0; index -= 1) {
    const char = body[index]
    if (char === '}') depth += 1
    else if (char === '{') {
      if (depth > 0) depth -= 1
      else parts.push(body.slice(Math.max(0, index - 200), index).split('\n').at(-1))
    }
  }
  return parts.join('\n')
}

export function findLanguageRedirects(pages) {
  const problems = []
  for (const [file, html] of pages) {
    for (const script of html.matchAll(INLINE_SCRIPT)) {
      const body = script[1]
      const names = languageDerivedNames(body)
      for (const nav of body.matchAll(NAVIGATES)) {
        const context = controllingText(body, nav.index)
        // 跳转目标本身也算：location.replace('/' + lang)、location.href = base + navigator.language
        const statementEnd = body.indexOf('\n', nav.index)
        const statement = body.slice(nav.index, statementEnd < 0 ? body.length : statementEnd)
        if (mentions(context, names) || mentions(statement, names)) {
          problems.push(`${file}: 由浏览器语言决定的页面跳转：${context.trim().replace(/\s+/g, ' ').slice(0, 90)}`)
        }
      }
    }
  }
  return problems
}

export function main({ root = rootFromArgs(), log = console.log, error = console.error } = {}) {
  const files = listHtmlFiles(root)
  const problems = findLanguageRedirects(new Map(files.map((file) => [file, readRelative(root, file)])))
  if (problems.length) {
    error(`✖ 官网按语言自动跳转门岗未通过：${problems.length} 处`)
    for (const problem of problems) error(`  - ${problem}`)
    error('  → 语言建议只做成页面上一条能关掉的提示（scripts/marketing/client.mjs 的 data-locale-hint），不要自动跳转，否则 Google 会把中英首页并成一页。')
    return 1
  }
  log(`✅ 官网按语言自动跳转门岗通过：${files.length} 个页面的内联脚本里没有由浏览器语言触发的跳转`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main()
