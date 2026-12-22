import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'

const root = path.resolve(import.meta.dirname, '..')
const baselinePath = 'scripts/deadcode-knip-baseline.json'
const baselineFile = path.join(root, baselinePath)

// Knip 6.57.0 emits every enabled column on every row, even when empty.
// Count a duplicate group once. Owners are metadata and suppressed rows are not active findings.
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
const count = z.number().int().nonnegative().safe()
const baselineSchema = z.object(Object.fromEntries(categories.map(key => [key, count]))).strict()

function scan() {
  // --no-exit-code leaves scan errors fatal while allowing existing findings.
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
  return Object.fromEntries(categories.map(key => [key, issues.reduce((sum, entry) => sum + entry[key].length, 0)]))
}

function rejectGrowth(label, current, baseline) {
  const increases = categories.filter(key => current[key] > baseline[key])
  if (increases.length) {
    throw new Error(increases.map(key => `${label} ${key}: current ${current[key]}, baseline ${baseline[key]}`).join('\n'))
  }
}

function main() {
  const { values } = parseArgs({ options: { 'update-baseline': { type: 'boolean' } } })
  const baseline = baselineSchema.parse(JSON.parse(fs.readFileSync(baselineFile, 'utf8')))
  // Also reject a manually raised ceiling. Only the first rollout has no baseline at the merge base.
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const base = process.env.KNIP_BASE_REF?.trim() || git('merge-base', 'HEAD', 'origin/main')
  if (git('ls-tree', '--name-only', base, '--', baselinePath)) {
    const previous = baselineSchema.parse(JSON.parse(git('show', `${base}:${baselinePath}`)))
    rejectGrowth('Knip baseline', baseline, previous)
  }

  const counts = scan()
  rejectGrowth('Knip', counts, baseline)
  const lower = categories.filter(key => counts[key] < baseline[key])
  if (lower.length && values['update-baseline']) {
    fs.writeFileSync(baselineFile, JSON.stringify(counts, null, 2) + '\n')
    console.log(`Tightened Knip baseline for ${lower.join(', ')}`)
  } else if (lower.length) {
    console.log(`Tighten the baseline for ${lower.join(', ')}: node scripts/check-deadcode-knip.mjs --update-baseline`)
  }
  console.log('check:deadcode-knip passed', JSON.stringify(counts))
}

try {
  main()
} catch (error) {
  console.error(`check:deadcode-knip failed: ${error.message}`)
  process.exitCode = 1
}
