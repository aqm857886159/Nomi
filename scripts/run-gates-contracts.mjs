#!/usr/bin/env node
/**
 * `gates:contracts` 的执行体：**全部跑完再汇总**，并按声明把个别门岗降为 advisory。
 *
 * ── 为什么不再用 `&&` 长链（2026-09-05，依据 2026-08-22→09-05 全量 CI 失败审计）──
 * 原来 51 个 check 用 `&&` 串成一行：第一个红就停。于是「一次改动违反 3 个门岗」=
 * 3 轮完整 CI + 3 个补丁 commit。审计里的真实化石：
 *   · `codex/project-agent-host-phase1-20260827` 在文档门上连红 15 轮
 *     （docs-index → ledger → ledger → docs-index → docs-index → doc-status ×4 → ledger ×6）
 *   · `fix/walkthrough-catalog-readonly-20260902`：一篇 md，红 4 轮
 * 早退省下的墙钟（Contracts 跑到红的中位数 0.8 分钟）远小于它逼出来的重推轮次。
 * 这里改成「跑完全部、一次报全」——**fail-closed 不变，只是不早退**。
 *
 * ── advisory 是什么（不是「关掉门岗」）──
 * `--advisory=` 里点名的门岗**照样跑、照样打印**，但它的失败不阻断本次验证，而是
 * 变成一条 GitHub warning 注解 + 汇总里的一行。前提是**这类失败有别的主体负责补齐**：
 * 目前只有三个文档/生成物门（docs-index / doc-status / ledger），补齐方是
 * `.github/workflows/docs-autosync.yml`（main 合入后自动重生成并回写）。
 * 它们的共同点是「红了也拦不住任何生产 bug，只拦记账」，且**补齐动作是确定性的、机器能做**。
 * 判据没有放松：直接跑 `pnpm run check:docs-index` 仍然 exit 1，autosync 就是靠这个语义验收的。
 *
 * 谁能进 advisory 名单：**两类，只有两类**，且都由 `run-gates-contracts.node-test.mjs` 逐条钉住身份。
 *   ① **有机器补齐主体**：失败可由机器确定性补齐，且补齐主体已经存在并会真的跑
 *      （docs-index / doc-status / ledger ← `.github/workflows/docs-autosync.yml`）。
 *   ② **判断题提醒**（2026-09-07 新增，`check:research-sources` 是第一条）：判据本身是判断题，
 *      机器**原理上补不了**，而硬拦会逼出「写一节假的来过门」——那比没有更糟。
 *      入选门槛很窄：判据必须允许「明写理由也算达标」的诚实出口，否则它就不是提醒而是躲。
 *   ③ **用户按门岗账本拍板降级的提示**：目前没有。`check:concept-owners` 曾于 2026-10-02 降为警告档，结果是 10-07 起每个带 `shared_boundaries` 的合同都往里攒未登记边界（37 -> 121）却从没有人被拦住；2026-10-19 用户拍板「改回挡合并（推荐）」，它回到阻断名单，登记 owner 要人判断，在写合同的同一个 commit 登记。
 *      这一类的名单由 `gate-slimming.node-test.mjs` 钉死（现在是空的）；再降级要用户拍板并在那里写清理由。
 *      （`docs-index` / `doc-status` / `research-sources` 在同一次拍板里被**移出** PR 的 Contracts，不再是 advisory。）
 * 「这个门岗老是红、很烦」在前两类里都不是理由——那是要么修根因、要么删门岗，不是降级。
 *
 * ── 分作业（--only / --except，2026-11-14）──
 * CI 的 Contracts 作业曾是一条 108 道门的顺序链，最慢那道（真入口测试，约 8 分钟）占 40% 以上。
 * 现在把**同一份清单**按名字切成两半并行跑：Contracts 作业传 `--except=<慢门>`，
 * 另一个作业传 `--only=<慢门>`；本机 `pnpm run gates` 不传，仍是全量。清单只此一份，不另抄。
 * 切开不是减门：`--except` 点名的门必须在清单里、且**必须有一个 `--only` 作业接手**——
 * 后者由 check:gates-chain 对着 tests/system/profiles.mjs 核对（只写了 except 没人接 = 红）。
 *
 * 用法：node scripts/run-gates-contracts.mjs [--advisory=a,b] [--only=a,b | --except=a,b] <check:x> <check:y> ...
 * 门岗清单仍然逐个写在 package.json 的 `gates:contracts` 里（顺序即执行顺序），
 * 这样 `check:gates-chain` 依旧能从 package.json 一眼看全，不用去解析别的数据文件。
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { recordBlockEvent } from './lib/blockEvents.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 汇总里为每个失败门岗回放的输出行数——够定位，不至于把日志再刷一遍。 */
export const FAILURE_TAIL_LINES = 15

export class GateConfigError extends Error {}

/**
 * 每个 advisory 门岗的**真实补齐机制**（2026-10-06）：汇总里的提示文案只许按这张表出，
 * 不许对所有 advisory 统一说「自动补齐」——要人判断的失败 docs-autosync 补不了，
 * 那句话就是假的。kind: 'machine' = 有机器补齐主体（`by` 是工作流文件，必须真的存在并提到这个门岗）；
 * kind: 'human' = 要人判断，`how` 写清谁、怎么补。没声明的 advisory 一律当 human 处理（不许默认说自动补齐）。
 * 体检：run-gates-contracts.node-test.mjs 逐条核对「声明 ↔ 工作流 ↔ 打出来的文案」。
 */
export const ADVISORY_FILL = Object.freeze({
  'check:docs-index': Object.freeze({ kind: 'machine', by: '.github/workflows/docs-autosync.yml' }),
  'check:doc-status': Object.freeze({ kind: 'machine', by: '.github/workflows/docs-autosync.yml' }),
  'check:ledger': Object.freeze({ kind: 'machine', by: '.github/workflows/docs-autosync.yml' }),
})

/** 一个 advisory 门岗在汇总 / 注解里的补齐说明（文案唯一出处）。 */
export function advisoryNote(name) {
  const fill = ADVISORY_FILL[name]
  if (fill?.kind === 'machine') return { machine: true, text: `由 main 上的 ${fill.by} 自动补齐，不必为它单开 commit` }
  return { machine: false, text: fill?.how ?? '没有声明补齐机制，按人工处理：请人判断并补上，不会有机器代劳' }
}

/**
 * 解析命令行。**任何不认识的东西都报错**：这条链是验证的总入口，
 * 「看不懂就跳过」会把一个本该跑的门岗变成静默不跑（正是 check:gates-chain 立项要防的事）。
 */
export function parseGateArgs(argv) {
  const gates = []
  const advisory = new Set()
  const only = new Set()
  const except = new Set()
  const collect = (target, arg, prefix) => {
    for (const name of arg.slice(prefix.length).split(',')) {
      const trimmed = name.trim()
      if (trimmed) target.add(trimmed)
    }
  }
  for (const arg of argv) {
    if (arg.startsWith('--only=')) { collect(only, arg, '--only='); continue }
    if (arg.startsWith('--except=')) { collect(except, arg, '--except='); continue }
    if (arg.startsWith('--advisory=')) {
      for (const name of arg.slice('--advisory='.length).split(',')) {
        const trimmed = name.trim()
        if (trimmed) advisory.add(trimmed)
      }
      continue
    }
    if (arg.startsWith('-')) throw new GateConfigError(`未知参数：${arg}`)
    gates.push(arg)
  }
  if (gates.length === 0) throw new GateConfigError('没有给出任何门岗名——链是空的，等于什么都没验')
  const duplicates = gates.filter((name, index) => gates.indexOf(name) !== index)
  if (duplicates.length > 0) throw new GateConfigError(`门岗重复：${[...new Set(duplicates)].join('、')}`)
  const orphanAdvisory = [...advisory].filter((name) => !gates.includes(name))
  if (orphanAdvisory.length > 0) {
    throw new GateConfigError(
      `--advisory 点名了不在链里的门岗：${orphanAdvisory.join('、')}（名单过期了，删掉或把它接回链里）`,
    )
  }
  if (only.size > 0 && except.size > 0) throw new GateConfigError('--only 和 --except 不能同时给')
  const unknownSplit = [...only, ...except].filter((name) => !gates.includes(name))
  if (unknownSplit.length > 0) {
    throw new GateConfigError(`--only / --except 点名了不在链里的门岗：${unknownSplit.join('、')}（名单过期了，删掉或把它接回链里）`)
  }
  const selected = only.size > 0 ? gates.filter((name) => only.has(name)) : gates.filter((name) => !except.has(name))
  if (selected.length === 0) throw new GateConfigError('--only / --except 之后没有任何门岗可跑——等于什么都没验')
  const deferred = gates.filter((name) => !selected.includes(name))
  return { gates: selected, advisory: new Set([...advisory].filter((name) => selected.includes(name))), deferred }
}

/** 门岗名必须是 package.json 里真实存在的脚本，否则 pnpm 只会说 "Command not found" 而没人看。 */
export function assertGatesExist(gates, scripts) {
  const missing = gates.filter((name) => !Object.hasOwn(scripts, name))
  if (missing.length > 0) {
    throw new GateConfigError(`package.json 里没有这些脚本：${missing.join('、')}`)
  }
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
 * 跑完整条链并汇总。逐步比对 Git 状态，在处理成功和 advisory 之前归责工作区变更。
 * 返回 { failures, advisoryFailures, exitCode }。
 */
export async function runGateSuite({ gates, advisory, runGate, readWorktreeSnapshot, write = (text) => process.stdout.write(text), env = process.env }) {
  const inActions = env.GITHUB_ACTIONS === 'true'
  const failures = []
  const advisoryFailures = []
  const started = Date.now()
  let baseline = readWorktreeSnapshot?.()

  for (const [index, name] of gates.entries()) {
    const label = `[${index + 1}/${gates.length}] ${name}${advisory.has(name) ? '（advisory）' : ''}`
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
    const record = { name, code, tail: tail(output), seconds }
    if (advisory.has(name)) {
      advisoryFailures.push(record)
      write(`⚠️ ${name} 未通过（advisory，退出码 ${code}，${seconds}s）——不阻断，见文末汇总\n`)
    } else {
      failures.push(record)
      write(`❌ ${name} 失败（退出码 ${code}，${seconds}s）——继续跑完剩下的门岗\n`)
    }
  }

  const totalSeconds = ((Date.now() - started) / 1000).toFixed(1)
  write(`\n${'─'.repeat(60)}\n`)
  write(
    `gates:contracts 汇总：${gates.length} 个门岗 · `
      + `${gates.length - failures.length - advisoryFailures.length} 通过 · `
      + `${failures.length} 阻断失败 · ${advisoryFailures.length} advisory 失败 · ${totalSeconds}s\n`,
  )

  if (advisoryFailures.length > 0) {
    write('\n⚠️ advisory 失败（不阻断；补齐方式因门岗而异，见每条）：\n')
    for (const failure of advisoryFailures) {
      const note = advisoryNote(failure.name)
      write(`  · ${failure.name}——${note.text}\n`)
      for (const line of failure.tail) write(`      ${line}\n`)
      if (inActions) {
        write(
          `${annotation(
            'warning',
            note.machine ? 'docs-autosync' : failure.name,
            note.machine
              ? `${failure.name} 未通过：这是文档/生成物记账门，合入 main 后由 docs-autosync 工作流自动补齐并回写；本 PR 无需为它单开一个 commit。想现在就修：pnpm run ${failure.name}`
              : `${failure.name} 未通过：${note.text}。想看详情：pnpm run ${failure.name}`,
          )}\n`,
        )
      }
    }
  }

  if (failures.length > 0) {
    write(`\n❌ ${failures.length} 个门岗阻断失败：\n`)
    for (const failure of failures) {
      write(`  · ${failure.name}（退出码 ${failure.code}）\n`)
      // 红的是哪一道报成注解：请求页面直接看得见，推送时数轮次也靠它认出是不是同一条（scripts/lib/pushRound.mjs）。
      if (inActions) write(`${annotation('error', failure.name, `${failure.name} 没过。本机重跑：pnpm run ${failure.name}`)}\n`)
      for (const line of failure.tail) write(`      ${line}\n`)
    }
    write('\n  这一轮已经跑完全部门岗，上面就是**全部**需要修的东西——一次改完，不用一轮推一个。\n')
    return { failures, advisoryFailures, exitCode: 1 }
  }

  write('\n✅ 全部阻断性门岗通过。\n')
  return { failures, advisoryFailures, exitCode: 0 }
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
  const { gates, advisory, deferred } = parseGateArgs(process.argv.slice(2))
  if (deferred.length > 0) {
    process.stdout.write(`本次不跑（由并行的另一个作业用 --only 接手，见 check:gates-chain 的核对）：${deferred.join('、')}\n`)
  }
  const scripts = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).scripts ?? {}
  assertGatesExist(gates, scripts)
  const startedAt = Date.now()
  const { exitCode, failures } = await runGateSuite({
    gates, advisory, runGate: spawnGate, readWorktreeSnapshot: readGitSnapshot,
  })
  // 本机被拦留一条记录（CI 里不写；写不成只警告，退出码不变）。量具见 scripts/lib/blockEvents.mjs。
  if (exitCode !== 0) recordBlockEvent({ stage: 'gates', gates: failures.map((failure) => failure.name), durationMs: Date.now() - startedAt, cwd: repoRoot })
  process.exit(exitCode)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    if (error instanceof GateConfigError) {
      console.error(`✖ gates:contracts 配置有误：${error.message}`)
      console.error('  → 门岗清单写在 package.json 的 "gates:contracts" 里；改完跑 pnpm run check:gates-chain 复核')
    } else {
      console.error(error)
    }
    process.exit(1)
  })
}
