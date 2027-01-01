#!/usr/bin/env node
// 坏例子：同一份代码照主线的类型要编得过（改之前放得进去），照改后的类型要按写明的错号编不过。
// 写明「挡不住」的是没根治的口子，仍要编得过；哪天挡住了就把错号补上。比基线少一份、改一份也红。
//   node scripts/bad-examples/run.mjs [--base <提交>]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const dir = import.meta.dirname, root = path.resolve(dir, '../..')
const base = process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : 'origin/main'
const { config } = ts.readConfigFile(path.join(root, 'tsconfig.app.json'), ts.sys.readFile)
const options = { ...ts.parseJsonConfigFileContent(config, ts.sys, root).options, noEmit: true, noUnusedLocals: false }
const groups = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
const cases = groups.flatMap((group) => fs.readdirSync(path.join(dir, group)).filter((f) => f.endsWith('.bad.txt')).sort().map((file) => {
  const code = fs.readFileSync(path.join(dir, group, file), 'utf8')
  return { group, name: `${group}/${file.replace('.bad.txt', '')}`, code, how: code.match(/^\/\/ 写法：(.+)$/m)[1], want: code.match(/^\/\/ 该红：(.+)$/m)[1] }
}))
const virtual = new Map(cases.flatMap((c) => ['before', 'after'].map((side) => [path.join(dir, c.group, `__${side}__${path.basename(c.name)}.tsx`), c.code.replace("'./types'", `'./${side}'`)])))
const host = ts.createCompilerHost(options), { fileExists, readFile, getSourceFile } = host
host.fileExists = (f) => virtual.has(f) || fileExists(f)
host.readFile = (f) => virtual.get(f) ?? readFile(f)
host.getSourceFile = (f, v, ...rest) => (virtual.has(f) ? ts.createSourceFile(f, virtual.get(f), v, true) : getSourceFile.call(host, f, v, ...rest))
const program = ts.createProgram([...virtual.keys()], options, host)
const codes = (c, side) => {
  const file = program.getSourceFile(path.join(dir, c.group, `__${side}__${path.basename(c.name)}.tsx`))
  return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)].map((d) => (said.push(`${c.name} ${side} TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ').slice(0, 200)}`), `TS${d.code}`))
}
const wrong = [], said = []
for (const c of cases) {
  const before = codes(c, 'before'), after = codes(c, 'after'), open = c.want === '挡不住'
  const ok = !before.length && (open ? !after.length : after.includes(c.want))
  if (!ok) wrong.push(c.name)
  console.log([c.name, c.how, before.length ? `改前就红 ${before}` : '改前放进去了', after.length ? `改后挡住 ${after}` : '改后放进去了', ok ? (open ? '没根治' : '') : '不对'].join('\t'))
}
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
for (const line of git('ls-tree', '-r', base, '--', 'scripts/bad-examples').split('\n').filter((l) => l.endsWith('.bad.txt'))) {
  const [meta, file] = line.split('\t'), now = fs.existsSync(path.join(root, file)) ? git('hash-object', file).trim() : '没了'
  // 基线里写「挡不住」的，如今挡住了、只改了那一行，是收紧。
  const closed = now !== '没了' && git('show', `${base}:${file}`).includes('该红：挡不住') && git('show', `${base}:${file}`).replace('该红：挡不住', '') === fs.readFileSync(path.join(root, file), 'utf8').replace(/该红：TS\d+/, '')
  if (now !== meta.split(' ')[2] && !closed) { wrong.push(file); console.log(`${file}\t比基线少了或改了`) }
}
if (process.argv.includes('--why')) console.log(said.join('\n'))
console.log(`共 ${cases.length} 份，不对 ${wrong.length} 处`)
process.exit(wrong.length ? 1 : 0)
