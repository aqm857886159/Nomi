// 全量体检探查器的驱动客户端：每条命令就是一次 `node tests/ux/ui.mjs <命令>`（常驻驱动的现成客户端），不另写 IPC。
//
// 驱动的回执不带请求号：客户端等超时以后，驱动还在做上一条，下一条命令会读到上一条的迟到回执（2026-12-05 第 0 步实测：
// `goto mode-menu` 超时后，`goto model-settings` 拿到的是 mode-menu 的报错）。所以这里把「超时」和「回执形状不对」
// 都当成「驱动状态未知」抛 DriverDesync，由探查器 down → up → 重新 goto → 从断点接着跑，不在坏实例上继续取证。
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CLIENT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui.mjs')

/**
 * down 之后收尸：驱动卡在一条命令里时，`ui.mjs down` 的 quit 等不到回执（60 秒后退出 3，不会去结束进程），
 * 登记着的旧 pid 还活着，紧接着的 up 就被拒（2026-12-05 两次实测：goto mode-menu 卡住 → 重启 up 失败 → 这一屏记成进不去）。
 * 这里在 down 之后检查旧驱动 pid：还活着就 SIGTERM，等最多 waitMs，仍不退再 SIGKILL。只动我们自己记下的那个 pid。
 * 返回 'dead'（本来就没了）| 'term'（SIGTERM 后退了）| 'kill'（SIGKILL 才退）| 'stuck'（杀不掉）。
 */
export function reapDriver(pid, { alive, kill, sleep, waitMs = 10_000, stepMs = 200 }) {
  if (!Number.isInteger(pid) || pid <= 0 || !alive(pid)) return 'dead'
  const waitDead = () => {
    for (let waited = 0; waited < waitMs; waited += stepMs) {
      if (!alive(pid)) return true
      sleep(stepMs)
    }
    return !alive(pid)
  }
  kill(pid, 'SIGTERM')
  if (waitDead()) return 'term'
  kill(pid, 'SIGKILL')
  return waitDead() ? 'kill' : 'stuck'
}

export class DriverDesync extends Error {
  constructor(message) {
    super(message)
    this.name = 'DriverDesync'
  }
}

/** 从客户端输出里取 JSON 回执（doctor / features 是多行缩进 JSON，其余是一行）。 */
export function parseReply(text) {
  const start = text.indexOf('{')
  if (start < 0) return null
  try {
    return JSON.parse(text.slice(start))
  } catch {
    return null
  }
}

/** 每种命令的回执应该带的键；带 `error` 的是驱动明确报错（不是失步）。 */
export const REPLY_KEYS = Object.freeze({
  goto: 'at', snap: 'snap', shot: 'shot', click: 'ok', press: 'ok', move: 'ok', hover: 'ok',
  fill: 'ok', read: 'value', wait: 'ok', doctor: 'doctor', features: 'features',
})

/** 回执和命令对不上 = 读到了别的命令的回执（或驱动没回）。 */
export function replyProblem(action, reply) {
  if (!reply) return `${action}：没有 JSON 回执`
  if ('error' in reply) return null
  const key = REPLY_KEYS[action]
  if (key && !(key in reply)) return `${action}：回执里没有 ${key}（${Object.keys(reply).join(',')}）——多半读到了上一条命令的迟到回执`
  return null
}

export function createUiClient({ env = process.env, journal = null } = {}) {
  function run(args, timeout) {
    const result = spawnSync(process.execPath, [CLIENT, ...args], { env, encoding: 'utf8', timeout, maxBuffer: 64 << 20 })
    const text = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
    journal?.({ t: new Date().toISOString(), args: args.map((arg) => (arg.length > 160 ? `${arg.slice(0, 160)}…(${arg.length})` : arg)), status: result.status, text: text.slice(0, 300) })
    if (result.error?.code === 'ETIMEDOUT') throw new DriverDesync(`${args[0]}：客户端 ${timeout}ms 没等到回执`)
    if (/超时：驱动没响应/.test(text)) throw new DriverDesync(`${args[0]}：驱动没响应（${text.slice(0, 120)}）`)
    return { status: result.status, text }
  }
  function command(action, args = [], timeout = 200_000) {
    const { status, text } = run([action, ...args], timeout)
    const reply = parseReply(text)
    const problem = replyProblem(action, reply)
    if (problem) throw new DriverDesync(problem)
    return { status, reply }
  }
  return {
    up: (args) => run(['up', ...args], 200_000),
    down: () => run(['down'], 90_000),
    doctor: () => command('doctor').reply.doctor,
    goto: (name, args = []) => command('goto', [name, ...args]).reply,
    snap: () => command('snap').reply.snap,
    shot: (name) => command('shot', [name]).reply.shot,
    click: (target) => command('click', [target]).reply,
    press: (key) => command('press', [key]).reply,
    move: (x, y) => command('move', [String(x), String(y)]).reply,
    fill: (target, value) => command('fill', [target, value]).reply,
    wait: (ms) => command('wait', [String(ms)]).reply,
    /** 只读探针：表达式求值。驱动报错时返回 { error }。 */
    read: (js) => command('read', [js]).reply,
  }
}
