import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ESLint } from 'eslint'
import { load } from 'js-yaml'
import { trackedFiles } from './lib/gitPaths.mjs'

const cwd = path.resolve(import.meta.dirname, '..')
const lint = new ESLint({ cwd })

test('Git 路径规则只认同一次调用，中文转义与缓冲两条分别守住', async () => {
  for (const [source, expected, file = 'scripts/a.mjs'] of [
    ['execSync("git diff --name-only HEAD~1")', 'quoting'],
    ["execFileSync('git', ['ls-files', 'src'])", 'buffer'],
    ["git(['diff', '--name-status', base])", 'quoting'],
    ["gitText(['ls-tree', '--name-only', base])", 'quoting', 'scripts/probe.config.ts'],
    ["gitText(['diff', '--name-only', '--diff-filter=AMR', base, head])", 'quoting'],
    ["const args = ['diff', '--name-only'];\ngit(args)", 'quoting'],
    ["const args = ['ls-files', '-z'];\nexecFileSync('git', [...args])", 'buffer'],
    ["git(['diff', '-z', '--name-only']);\ngit(['diff', '--name-only'])", 'quoting'],
    ["execFileSync('git', [\n  'ls-files', '-z',\n  '--', 'src',\n])", 'buffer'],
    ['execSync("git ls-files -z")', 'buffer'],
    ["gitNameStatus(['ls-files', 'src'])", 'buffer'],
    ["gitNameStatus(['diff', '--name-status', base])"],
    ["gitLines(root, ['ls-files', '--', '*.ts'])", 'buffer'],
    ["git(['diff', '--name-only'])", 'quoting', '.github/actions/read.js'],
    ['execSync("git diff -z --name-only HEAD~1")'],
    ['execSync("git -c core.quotePath=false diff --name-only HEAD~1")'],
    ["gitPaths(\n  ['ls-files', '--cached'],\n  { cwd },\n)"],
    ["execFileSync('git', ['ls-files', '-z'], { cwd: temp })", undefined, 'scripts/a.node-test.mjs'],
    ["execFileSync('git', ['ls-files', '-z'], { cwd: temp })", undefined, 'scripts/a.test.ts'],
    ['// git diff --name-only\nproblems.push("git diff --name-only")'],
    ["// execFileSync('git', ['ls-files'])\nsites.push({ kind: 'git ls-files|grep' })"],
  ]) {
    const [result] = await lint.lintText(source, { filePath: path.join(cwd, file) })
    assert.equal(result.fatalErrorCount, 0, source)
    const errors = result.messages.filter((m) => m.ruleId === 'w2-git-path/quoting')
    assert.deepEqual(errors.map((m) => m.messageId), expected ? [expected] : [], source)
  }
})

// Shell 与工作流不走 ESLint。保留旧命令位置判据，先连反斜线续行，再看本行，不能借邻行 -z。
function unsafeCommands(source) {
  const lines = source.replace(/\\\r?\n/g, ' ').split('\n')
  const invocation = /(?:^|[;&|(`]|\$\(|\brun:)\s*git\s/m
  return lines.filter((line, i) => {
    if (/^\s*(?:#|\/\/|\*)/.test(line) || !/--name-only|--name-status|\bls-files\b/.test(line)) return false
    // 单行命令独立判断。工作流折叠标量的参数可能在下一行，保留原来的跨行窗口。
    const command = invocation.test(line) ? line : lines.slice(Math.max(0, i - 2), i + 2).join('\n')
    return invocation.test(command) && !/(^|[\s'"[(])-z($|[\s'"\],)])|core\.quotePath\s*=\s*false/.test(command)
  })
}

function unsafeInFile(source, file) {
  const raw = unsafeCommands(source)
  if (!/^\.github\/(?:workflows|actions)\/.*\.ya?ml$/.test(file)) return raw
  // 工作流的单引号、双引号和折叠标量由项目已有的 js-yaml 还原。
  const workflow = load(source)
  const jobs = Object.values(workflow?.jobs ?? {})
  const steps = [...(workflow?.runs?.steps ?? []), ...jobs.flatMap((job) => job?.steps ?? [])]
  return [...new Set([...raw, ...steps.flatMap((step) => typeof step?.run === 'string' ? unsafeCommands(step.run) : [])])]
}

test('脚本与 GitHub 工作流列路径须关闭引号转义', () => {
  const shell = 'is_docs_only < <(git diff --name-only origin/main...HEAD 2>/dev/null) && continue'
  assert.deepEqual(unsafeCommands(shell), [shell])
  assert.deepEqual(unsafeCommands(shell.replace('diff ', 'diff -z ')), [])
  assert.deepEqual(unsafeCommands('# 说明：git ls-files\ngit ls-files -z'), [])
  assert.equal(unsafeCommands('FILES="$(git diff --name-only origin/main...HEAD)"').length, 1)
  assert.equal(unsafeCommands('  run: git diff --name-only HEAD').length, 1)
  assert.equal(unsafeCommands('  run: |\n    git diff \\\n      --name-status HEAD').length, 1)
  assert.equal(unsafeCommands('  run: >-\n    git diff\n    --name-only HEAD').length, 1)
  assert.equal(unsafeCommands('git diff --name-only HEAD\ngit diff -z --name-only HEAD').length, 1)
  const workflow = "jobs:\n  smoke:\n    steps:\n      - run: 'git diff --name-status HEAD'\n"
  assert.equal(unsafeInFile(workflow, '.github/workflows/test.yml').length, 1)
  assert.deepEqual(unsafeInFile(workflow.replace('diff ', 'diff -z '), '.github/workflows/test.yml'), [])
  const files = trackedFiles({ cwd, roots: ['scripts', '.github'] }).filter((file) => /\.(sh|ya?ml)$/.test(file))
  const errors = files.flatMap((file) =>
    unsafeInFile(fs.readFileSync(path.join(cwd, file), 'utf8'), file).map((line) => file + ' ' + line.trim()))
  assert.deepEqual(errors, [], 'Shell 和工作流请用 git ... -z 或 -c core.quotePath=false')
})
