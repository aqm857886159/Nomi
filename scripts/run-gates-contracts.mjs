#!/usr/bin/env node
/**
 * `gates:contracts` 的执行体：每次都要跑的检查全跑完再汇总，一轮把要修的说全；任何一道没过就不放行。
 * 为什么不第一个红就停：一次改动违反三道，就要三轮云端、三个补丁提交（2026-08-22 到 09-05 的失败审计，最多连红 15 轮）。
 *
 * 跑哪几道不写名单，从 package.json 现算（contractGates）。加一道检查就是加一条 `check:` 命令，不用再登记；
 * 只在打包、装机、发版时才用得上的叫 `verify:`，挂在用它的那条命令上。没有「只提醒不拦」这一档。
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { recordBlockEvent } from './lib/blockEvents.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 汇总里为每个失败门岗回放的输出行数——够定位，不至于把日志再刷一遍。 */
export const FAILURE_TAIL_LINES = 15

/** 推送和云端按同一份脚本定义选择检查。只在云端运行的步骤命名为 ci:。 */
export function contractGates(scripts, { local = false } = {}) {
  const checks = Object.keys(scripts).filter(name => name.startsWith('check:') || (!local && name.startsWith('ci:')))
  return [...checks, local ? 'lint:changed' : 'lint:ci', 'typecheck']
}

/** 云端单开一台机器跑的检查（慢、和别的检查互不依赖）。名单仍是上面那一份，这里只分台。 */
const OWN_RUNNER = Object.freeze({ site: Object.freeze(['ci:site']) })

/**
 * 云端哪一台跑哪几道：不指定就全跑（本机）；`contracts` 跑其余全部。两台合起来恰好是整份名单。
 * 认不出的台名、分到空名单都报错：少跑不能看着像通过。
 */
export function runnerGates(gates, runner) {
  if (!runner) return gates
  const own = Object.values(OWN_RUNNER).flat()
  if (runner !== 'contracts' && !Object.hasOwn(OWN_RUNNER, runner)) throw new Error(`不认识的 NOMI_GATE_RUNNER：${runner}`)
  const picked = gates.filter((name) => (runner === 'contracts' ? !own.includes(name) : OWN_RUNNER[runner].includes(name)))
  if (picked.length === 0) throw new Error(`NOMI_GATE_RUNNER=${runner} 一道检查都没分到`)
  return picked
}

function tail(output) {
  const lines = output.split('\n').filter((line) => line.trim() !== '')
  return lines.slice(-FAILURE_TAIL_LINES)
}

/** GitHub Actions workflow command：注解正文必须单行，换行要转义。 */
function annotation(level, title, message) {
  return `::${level} title=${title}::${message.replaceAll('\n', '%0A')}`
}

function readGitSnapshot() {
  const options = { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' } }
  const head = spawnSync('git', ['rev-parse', 'HEAD'], options)
  if (head.error) throw head.error
  if (head.status !== 0) {
    if (head.stderr.startsWith('fatal: not a git repository ')) return null
    throw new Error(`无法读取 Contracts 工作区 HEAD：${head.stderr.trim() || head.signal || head.status}`)
  }
  const status = execFileSync('git', [
    '-c', 'core.quotePath=false', 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none',
  ], options)
  return { head: head.stdout.trim(), status }
}

function snapshotChanges(before, after) {
  const changes = []
  if (before?.head !== after?.head) {
    changes.push(`HEAD: ${before?.head ?? '无 Git 仓库'} -> ${after?.head ?? '无 Git 仓库'}`)
  }
  if (before?.status !== after?.status) {
    const previous = new Set(before?.status.split('\n').filter(Boolean))
    const current = new Set(after?.status.split('\n').filter(Boolean))
    for (const entry of previous) if (!current.has(entry)) changes.push(`- ${entry}`)
    for (const entry of current) if (!previous.has(entry)) changes.push(`+ ${entry}`)
  }
  return changes
}

/**
 * 跑完全部并汇总。逐步比对 Git 状态，谁动了被测的树就算谁没过。
 * 返回 { failures, exitCode }。
 */
export async function runGateSuite({ gates, runGate, readWorktreeSnapshot, write = (text) => process.stdout.write(text), env = process.env }) {
  const inActions = env.GITHUB_ACTIONS === 'true'
  const failures = []
  const started = Date.now()
  let baseline = readWorktreeSnapshot?.()

  for (const [index, name] of gates.entries()) {
    const label = `[${index + 1}/${gates.length}] ${name}`
    write(`\n▶ ${label}\n`)
    const gateStarted = Date.now()
    const { code, output } = await runGate(name)
    const after = readWorktreeSnapshot?.()
    const seconds = ((Date.now() - gateStarted) / 1000).toFixed(1)
    if (after?.head !== baseline?.head || after?.status !== baseline?.status) {
      const changes = snapshotChanges(baseline, after)
      baseline = after
      const diagnostic = `❌ ${name} 篡改了被测仓库工作区或 HEAD（${seconds}s）`
      write(`${diagnostic}\n`)
      for (const line of changes) write(`  ${line}\n`)
      failures.push({ name, code: code === 0 ? 1 : code, tail: [diagnostic, ...changes, ...tail(output)], seconds })
      continue
    }
    if (code === 0) {
      write(`✅ ${name} (${seconds}s)\n`)
      continue
    }
    failures.push({ name, code, tail: tail(output), seconds })
    write(`❌ ${name} 失败（退出码 ${code}，${seconds}s）——继续跑完剩下的门岗\n`)
  }

  const totalSeconds = ((Date.now() - started) / 1000).toFixed(1)
  write(`\n${'─'.repeat(60)}\n`)
  write(
    `gates:contracts 汇总：${gates.length} 个门岗 · `
      + `${gates.length - failures.length} 通过 · ${failures.length} 阻断失败 · ${totalSeconds}s\n`,
  )

  if (failures.length > 0) {
    write(`\n❌ ${failures.length} 个门岗阻断失败：\n`)
    for (const failure of failures) {
      write(`  · ${failure.name}（退出码 ${failure.code}）\n`)
      // 红的是哪一道报成注解：请求页面直接看得见，推送时数轮次也靠它认出是不是同一条（scripts/lib/pushRound.mjs）。
      // 原话的尾巴跟在后面：scripts/ci/redList.mjs 从里面认出点了名的文件，对上这次改动里是谁碰的。
      if (inActions) write(`${annotation('error', failure.name, [`${failure.name} 没过。本机重跑：pnpm run ${failure.name}`, ...failure.tail].join('\n'))}\n`)
      for (const line of failure.tail) write(`      ${line}\n`)
    }
    write('\n  这一轮已经跑完全部门岗，上面就是**全部**需要修的东西——一次改完，不用一轮推一个。\n')
    return { failures, exitCode: 1 }
  }

  write('\n✅ 全部门岗通过。\n')
  return { failures, exitCode: 0 }
}

/** 真实执行体：`pnpm run <name>`，输出边流边收（既能实时看，又能在汇总里回放尾巴）。 */
function spawnGate(name) {
  return new Promise((resolve, reject) => {
    const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
    const child = spawn(command, ['run', name], {
      cwd: repoRoot,
      shell: process.platform === 'win32',
    })
    let output = ''
    const capture = (chunk) => {
      const text = chunk.toString()
      output += text
      process.stdout.write(text)
    }
    child.stdout.on('data', capture)
    child.stderr.on('data', capture)
    child.on('error', reject)
    child.on('close', (code, signal) => {
      // 被信号打断（超时/取消）不是「通过」——没有退出码就当失败，fail-closed。
      resolve({ code: code === null ? `signal:${signal}` : code, output })
    })
  })
}

async function main() {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  const startedAt = Date.now()
  const { exitCode, failures } = await runGateSuite({
    gates: runnerGates(contractGates(scripts), process.env.NOMI_GATE_RUNNER), runGate: spawnGate, readWorktreeSnapshot: readGitSnapshot,
  })
  // 本机被拦留一条记录（CI 里不写；写不成只警告，退出码不变）。量具见 scripts/lib/blockEvents.mjs。
  if (exitCode !== 0) recordBlockEvent({ stage: 'gates', gates: failures.map((failure) => failure.name), durationMs: Date.now() - startedAt, cwd: repoRoot })
  process.exit(exitCode)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
