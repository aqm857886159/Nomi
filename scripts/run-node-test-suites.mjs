#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { discoverFullLaneRunnerNodeTests } from './node-test-discovery.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..')
const files = discoverFullLaneRunnerNodeTests(repoRoot)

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
