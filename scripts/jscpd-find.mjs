import { realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { getJscpdReport } from 'jscpd'

import config from '../.jscpd.json' with { type: 'json' }

const [filename, ...extra] = process.argv.slice(2)
if (!filename || extra.length > 0) {
  console.error('用法：pnpm jscpd:find <保存待查代码的文件，如 overlay.tsx>')
  process.exit(2)
}

try {
  const snippet = realpathSync(filename)
  if (!statSync(snippet).isFile()) throw new Error('请传入一个代码文件')
  const report = getJscpdReport(['--absolute', ...config.path, snippet])
  const root = path.toNamespacedPath(process.cwd())
  const target = path.toNamespacedPath(snippet)
  const isSnippet = (file) => path.relative(target, path.toNamespacedPath(file.name)) === ''
  const matches = new Set()
  for (const clone of report.duplicates) {
    const { firstFile, secondFile, kind } = clone
    const match = isSnippet(firstFile) ? secondFile : isSnippet(secondFile) ? firstFile : null
    if (match && !isSnippet(match)) {
      const relative = path.relative(root, path.toNamespacedPath(match.name)).split(path.sep).join('/')
      matches.add(`${relative}:${match.start}-${match.end} (${kind})`)
    }
  }

  console.log([...matches].join('\n') || '没有达到 jscpd 阈值的片段。')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
