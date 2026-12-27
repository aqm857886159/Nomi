#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { discoverFullLaneRunnerNodeTests } from './node-test-discovery.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..')
// 规矩文字评测的演练只在分类器选中时跑（validation-policy.mjs 的 evals）；没人说不跑就照跑。
const skipEvals = process.env.NOMI_EVAL_REHEARSAL === 'false'
const files = discoverFullLaneRunnerNodeTests(repoRoot).filter((file) => !(skipEvals && file.startsWith('evals/t-text/')))

if (process.argv.includes('--list')) {
  for (const file of files) console.log(file)
} else if (files.length > 0) {
  // 空列表不能交给 node --test，否则它会自行搜索其它测试。
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  const result = spawnSync(process.execPath, ['--test', ...files], { cwd: repoRoot, stdio: 'inherit', env })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
