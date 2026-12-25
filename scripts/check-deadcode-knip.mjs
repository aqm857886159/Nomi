import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'

const root = path.resolve(import.meta.dirname, '..')

// Knip 6.57.0 emits every enabled column on every row, even when empty.
// Owners are metadata and suppressed rows are not active findings.
const items = z.array(z.object({ name: z.string().min(1) }))
const columns = {
  binaries: items,
  catalog: items,
  catalogReferences: items,
  dependencies: items,
  devDependencies: items,
  duplicates: z.array(items.nonempty()),
  enumMembers: items,
  exports: items,
  files: items,
  namespaceMembers: items,
  optionalPeerDependencies: items,
  subpaths: items,
  types: items,
  unlisted: items,
  unresolved: items,
}
const categories = Object.keys(columns)
const row = z.object({ file: z.string().min(1), owners: items.optional(), ...columns }).strict()
const report = z.object({ issues: z.array(row), suppressed: z.array(row) }).strict()

function scan() {
  // --no-exit-code leaves scan errors fatal while letting us format findings.
  const output = execFileSync(process.execPath, [
    path.join(root, 'node_modules/knip/bin/knip.js'), '--reporter', 'json', '--no-exit-code',
  ], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 })
  let issues
  try {
    issues = report.parse(JSON.parse(output)).issues
  } catch (error) {
    const issue = error.issues?.[0]
    throw new Error(`Invalid Knip report: ${issue ? issue.path.join('.') + ' ' + issue.message : error.message}`, { cause: error })
  }
  return issues
}

function main() {
  parseArgs()
  const findings = []
  for (const entry of scan()) {
    for (const category of categories) {
      const names = entry[category].flat().map(item => item.name)
      if (names.length) findings.push(`${entry.file} ${category}: ${names.join(', ')}`)
    }
  }
  if (findings.length) throw new Error('\n' + findings.join('\n'))
  console.log('check:deadcode-knip passed (0 findings)')
}

try {
  main()
} catch (error) {
  console.error(`check:deadcode-knip failed: ${error.message}`)
  process.exitCode = 1
}
