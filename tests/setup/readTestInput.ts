import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseSync } from 'oxc-parser'
import postcss from 'postcss'
import { stripComments } from '../../scripts/lib/colorMixHue.mjs'

type File = string | URL

function filename(file: File): string {
  return typeof file === 'string' ? file : fileURLToPath(file)
}

/**
 * 结构测试查活代码。保留字符串、正则、换行和 UTF-16 列号，免得示例注释冒充实现，
 * 或把 https:// 后半行当注释。补丁是带差异前缀的片段，不能当作整个模块解析。
 */
export function readSource(file: File): string {
  const name = filename(file)
  const text = readFileSync(file, 'utf8')
  if (name.endsWith('.css')) return stripComments(text, { lineComments: false })
  if (name.endsWith('.patch')) return stripComments(text)

  let code = ''
  let at = 0
  for (const { start, end } of parseSync(name, text).comments) {
    code += text.slice(at, start) + text.slice(start, end).replace(/[^\r\n]/g, ' ')
    at = end
  }
  return code + text.slice(at)
}

/** 仅供查出处、设计理由等写在注释里的约定。 */
export function readSourceComments(file: File): string {
  const name = filename(file)
  const text = readFileSync(file, 'utf8')
  if (name.endsWith('.css')) {
    const comments: string[] = []
    postcss.parse(text, { from: name }).walkComments(comment => { comments.push(comment.text) })
    return comments.join('\n')
  }
  return parseSync(name, text).comments.map(({ start, end }) => text.slice(start, end)).join('\n')
}

export function readJson<T = unknown>(file: File): T {
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function readMarkdown(file: File): string {
  if (!filename(file).endsWith('.md')) throw new Error('readMarkdown 只读 Markdown')
  return readFileSync(file, 'utf8')
}
