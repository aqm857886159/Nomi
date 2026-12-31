import { isUtf8 } from 'node:buffer'
import { globSync, lstatSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { withoutBreakMarks } from './marketing/html-scan.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const glossary = 'docs/GLOSSARY.md'

function retiredTerms() {
  const lines = readFileSync(path.join(root, glossary), 'utf8').split(/\r?\n/)
  const heading = lines.findIndex((line) => line.trimEnd() === '## 已退役的界面词')
  const rows = []
  for (const line of lines.slice(heading + 1)) {
    if (/^#{1,2} /.test(line)) break
    if (line.startsWith('|')) rows.push(line.trimEnd())
    else if (rows.length) break
  }

  const invalid = () => new Error(`${glossary}: invalid or missing 已退役的界面词 table`)
  if (heading < 0 || rows.length < 3 || !/^\|\s*退役词\s*\|\s*换成什么\s*\|\s*退役日期\s*\|$/.test(rows[0])) throw invalid()
  if (!/^\|(?:\s*:?-{3,}:?\s*\|){3}$/.test(rows[1])) throw invalid()

  return rows.slice(2).map((row) => {
    const fields = row.slice(1, -1).split('|').map((field) => field.trim())
    if (!row.endsWith('|') || fields.length !== 3 || !fields[0] || !fields[1] || !/^\d{4}-\d{2}-\d{2}$/.test(fields[2])) throw invalid()
    return fields[0].replace(/^`(.+)`$/, '$1')
  })
}

const terms = retiredTerms()
// marketing/assets/demo/ 是 build:site 现打包的官网活演示；marketing/skills/*/files/ 是第三方上游技能的附属参考原文（noindex），两者都不是 Nomi 自写界面文案。
const publicFiles = globSync(['README*.md', 'docs/readme/*.md', 'marketing/**/*', 'marketing-docs/src/content/docs/**/*', 'docs/help/**/*'], { cwd: root, exclude: ['marketing/assets/demo/**', 'marketing/skills/*/files/**'] })
for (const file of publicFiles) {
  const absolute = path.join(root, file)
  if (!lstatSync(absolute).isFile()) continue
  const bytes = readFileSync(absolute)
  if (bytes.includes(0) || !isUtf8(bytes)) continue
  const text = file.endsWith('.html') ? withoutBreakMarks(bytes.toString()) : bytes.toString()
  const matches = terms.filter((term) => text.includes(term))
  if (!matches.length) continue

  for (const [index, line] of text.split('\n').entries()) {
    for (const term of matches) {
      if (line.includes(term)) console.error(`${file.split(path.sep).join('/')}:${index + 1}: ${term}`)
    }
  }
  process.exitCode = 1
}
if (!process.exitCode) console.log(`Public docs pass (${terms.length} retired UI terms).`)
