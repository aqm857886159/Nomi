#!/usr/bin/env node
// 整套 node 测试：仓里每一份 `*.node-test.mjs`，减去每次必跑的检查自己带着的那些。两边合起来恰好每份一次，新加的不用登记。
// 规矩文字评测的演练（evals/t-text）不在这里：真跑评测之前先 `node --test evals/t-text/*.node-test.mjs`。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SITE_STEPS } from './check-site.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { contractGates } from './run-gates-contracts.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..')

export function nodeTestSuite(scripts, tracked) {
  const commands = [...contractGates(scripts).map((name) => scripts[name] ?? ''), ...SITE_STEPS.flatMap((step) => step.args)]
  const named = commands.flatMap((command) => command.match(/[^\s'"]+\.node-test\.mjs/g) ?? []).map(path.posix.normalize)
  return tracked.filter((file) => !file.startsWith('evals/t-text/') && !named.some((pattern) => path.matchesGlob(file, pattern)))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  const files = nodeTestSuite(scripts, gitPaths(['ls-files', '--', '*.node-test.mjs'], { cwd: repoRoot }))
  // 空列表不能交给 node --test，否则它会自行搜索其它测试。
  if (files.length === 0) throw new Error('一份 node 测试都没找到')
  if (process.argv.includes('--list')) {
    for (const file of files) console.log(file)
  } else {
    const env = { ...process.env }
    delete env.NODE_TEST_CONTEXT
    // 云端把红的那条报成注解；写了 --test-reporter 就不再自动带默认的那份输出，所以两份都列。
    const reporters = process.env.GITHUB_ACTIONS === 'true'
      ? ['spec', './scripts/ci/nodeTestAnnotations.mjs'].flatMap((name) => [`--test-reporter=${name}`, '--test-reporter-destination=stdout'])
      : []
    const result = spawnSync(process.execPath, ['--test', ...reporters, ...files], { cwd: repoRoot, stdio: 'inherit', env })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  }
}
