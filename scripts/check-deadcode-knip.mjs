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
// Knip leaves these columns out of a production report.
const productionColumns = z.object(columns)
  .omit({ catalog: true, catalogReferences: true, devDependencies: true, subpaths: true }).shape

function scan(flags, expected) {
  const row = z.object({ file: z.string().min(1), owners: items.optional(), ...expected }).strict()
  const report = z.object({ issues: z.array(row), suppressed: z.array(row) }).strict()
  // --no-exit-code leaves scan errors fatal while letting us format findings.
  const output = execFileSync(process.execPath, [
    path.join(root, 'node_modules/knip/bin/knip.js'), '--config', 'scripts/knip.jsonc', ...flags, '--reporter', 'json', '--no-exit-code',
  ], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 })
  let issues
  try {
    issues = report.parse(JSON.parse(output)).issues
  } catch (error) {
    const issue = error.issues?.[0]
    throw new Error(`Invalid Knip report: ${issue ? issue.path.join('.') + ' ' + issue.message : error.message}`, { cause: error })
  }
  return issues.flatMap(entry => Object.keys(expected).flatMap((category) => {
    const names = entry[category].flat().map(item => item.name)
    return names.length ? [`${entry.file} ${category}: ${names.join(', ')}`] : []
  }))
}

function main() {
  parseArgs()
  // The default scan owns dev dependencies and test helpers. The production scan ignores test
  // references, so product code that only its tests still import is reported too.
  const findings = new Set([...scan([], columns), ...scan(['--production'], productionColumns)])
  if (findings.size) {
    throw new Error('\n' + [...findings].join('\n')
      + '\n没人用的删掉，连同它的测试；只给测试留的口子，在导出上写 /** @internal 只给测试用 */。')
  }
  console.log('check:deadcode-knip passed (0 findings)')
}

try {
  main()
} catch (error) {
  console.error(`check:deadcode-knip failed: ${error.message}`)
  process.exitCode = 1
}
