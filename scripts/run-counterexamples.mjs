#!/usr/bin/env node
// 反例真跑一遍：在隔离副本里改坏、跑命令、还原、再跑命令，记成一份日志（工作区一个字节都不碰，副本机制见 gate-mutation-harness.mjs）。
// 日志长什么样只在 pr-judgement-evidence-lib.mjs 定，正文判据读的是同一份。
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createGateMutationHarness, repoRoot } from './gate-mutation-harness.mjs'
import { renderCounterexampleLog } from './pr-judgement-evidence-lib.mjs'

const USAGE = `用法：node scripts/run-counterexamples.mjs <名单.json> <日志路径>
名单（放临时目录，不用提交）：[{ "name": "全部拦下", "edits": [["scripts/a.mjs", "原来的一段", "改成的一段"]], "run": "node --test scripts/a.node-test.mjs" }]
日志提交进分支，例：docs/evidence/<日期>-<名字>/counterexamples.txt。新文件要先 git add，副本才看得见。`

export function checkList(list) {
  if (!Array.isArray(list) || !list.length) return ['名单是空的']
  const names = list.map((item) => item?.name)
  return list.flatMap(({ name, edits, run } = {}, index) => [
    (typeof name !== 'string' || !name.trim() || /[;；。|\n]/.test(name)) && `第 ${index + 1} 条的 name 要有，且不带分号、句号、竖线、换行`,
    names.indexOf(name) !== index && `「${name}」重名`,
    !(Array.isArray(edits) && edits.length && edits.every((edit) => edit?.length === 3 && edit[1] !== edit[2])) && `「${name}」的 edits 要写 [文件, 原来, 改成]，且真的改了`,
    !run && `「${name}」没写 run`,
  ].filter(Boolean))
}

/** 逐条改坏、跑、还原、再跑。harness 可注入。 */
export function runCounterexamples(list, harness = createGateMutationHarness({ gate: '' })) {
  const root = harness.copyRootForTests()
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  const plain = (text) => [[root, '.'], [fs.realpathSync(root), '.'], [repoRoot, '.'], [os.homedir(), '~']].reduce((out, [from, to]) => out.replaceAll(from, to), text)
  const once = (command) => {
    const child = spawnSync(command, { cwd: root, env, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    // 被信号打断的不是测试红：直接停，不记成「改坏红」
    if (child.status === null) throw new Error(`命令没跑完（${child.signal ?? child.error?.message}）：${command}`)
    // eslint-disable-next-line no-control-regex
    return { exit: child.status, output: plain(`${child.stdout}${child.stderr}`).replace(/\u001b\[[0-9;]*m/g, '').split('\n') }
  }
  // 只留说得出红在哪、过了几条的行；没有这种行就留最后几行
  const brief = ({ exit, output }) => {
    const telling = output.filter((line) => /✖|×|not ok|FAIL|Error:|Tests |ℹ (?:pass|fail) /.test(line)).map((line) => line.trim())
    return { exit, output: (telling.length ? [...new Set(telling)] : output.filter((line) => line.trim()).slice(-6)).slice(0, 10).join('\n') }
  }
  return list.map(({ name, edits, run }) => ({
    name: name.trim(), command: run, edits,
    broken: harness.withMutation(edits.map(([file, from, to]) => [file, from, () => to]), () => brief(once(run))),
    restored: brief(once(run)),
  }))
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.join(repoRoot, 'scripts', 'run-counterexamples.mjs')) {
  const [listFile, logFile] = process.argv.slice(2)
  if (!logFile) { console.error(USAGE); process.exit(2) }
  const list = JSON.parse(fs.readFileSync(listFile, 'utf8'))
  const wrong = checkList(list)
  if (wrong.length) { console.error(wrong.join('\n')); process.exit(2) }
  const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()
  const runs = runCounterexamples(list)
  fs.mkdirSync(path.dirname(path.resolve(logFile)), { recursive: true })
  fs.writeFileSync(logFile, renderCounterexampleLog({ head: `${git('rev-parse', '--short=10', 'HEAD')}${git('status', '--porcelain', '--untracked-files=no') ? '（带没提交的改动）' : ''}`, runs }))
  for (const { name, broken, restored } of runs) console.log(`${broken.exit > 0 && restored.exit === 0 ? '✓' : '✖'} ${name}：改坏后 exit ${broken.exit}，还原后 exit ${restored.exit}`)
  console.log(`\n★9 里写：反例：${runs.map(({ name }) => name).join('；')}\n验收证据里写：- 反例日志：${path.relative(repoRoot, path.resolve(logFile)).split(path.sep).join('/')}`)
  process.exit(runs.every(({ broken, restored }) => broken.exit > 0 && restored.exit === 0) ? 0 : 1)
}
