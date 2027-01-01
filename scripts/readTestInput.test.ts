import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { readJson, readMarkdown, readSource, readSourceComments } from '../tests/setup/readTestInput'

const directory = mkdtempSync(join(tmpdir(), 'nomi-structure-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

function input(name: string, text: string) {
  const file = join(directory, name)
  writeFileSync(file, text)
  return pathToFileURL(file)
}

describe('结构断言的输入', () => {
  it('保留网址、正则、模板和 JSX，去掉真的注释，不移动后面的代码', () => {
    const text = [
      'const a = "🎬https://example.com" /* 旧实现',
      ' 已弃用 */; const b = /\\/\\//; // 假调用()',
      'const el = <span>{`// 文本`}{/* 另一处 */}{a}</span>',
    ].join('\r\n')
    const file = input('panel.tsx', text)
    const code = readSource(file)
    expect(code).toHaveLength(text.length)
    expect(code.split('\r\n')).toHaveLength(3)
    for (const live of ['https://example.com', '/\\/\\//', '// 文本', '{a}']) {
      expect(code.indexOf(live)).toBe(text.indexOf(live))
      expect(code).toContain(live)
    }
    expect(code).not.toMatch(/旧实现|已弃用|假调用|另一处/)
    expect(readSourceComments(file)).toContain('假调用')
    expect(readSourceComments(file)).not.toContain('文本')
  })

  it('样式注释、文案和声明互不冒充', () => {
    const file = input('theme.css', '/* 单独的理由 */\n.a::after { content: "/* 字面 */"; }')
    expect(readSource(file)).toContain('/* 字面 */')
    expect(readSource(file)).not.toContain('单独的理由')
    expect(readSourceComments(file)).toBe('单独的理由')
  })

  it('登记表和说明原样读取，不能把源码当说明', () => {
    expect(readJson(input('a.json', '{"path":"https://example.com"}'))).toEqual({ path: 'https://example.com' })
    expect(readMarkdown(input('a.md', '// 不是注释'))).toBe('// 不是注释')
    expect(() => readMarkdown(input('a.ts', '// 注释'))).toThrow('Markdown')
  })
})
