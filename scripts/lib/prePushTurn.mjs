// 一台电脑同时只跑一份推送检查（2026-12-23：几个工作树同时跑，每份开满 CPU，负载三次冲到 147–219；任务书写了要排队，没人记得）。
// 锁用现成的 scripts/with-gates-lock.py（系统锁，持有者死了内核自动放，按先后排队）；锁文件单独一个，免得被半小时的走查堵住。
// 做法：另起一个只占位的进程拿着锁。它盯着推送检查的 pid，推送检查一没（跑完、被强停都算）就退出，后一份马上接上。
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { killProcessTree, processTreeSpawnOptions } from './processTree.mjs'

const WRAPPER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../with-gates-lock.py')
const LOCK = path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'nomi-pre-push.lock')
/** 已经轮到的那一份给自己的子进程留的记号：门岗里的测试会再起一次推送检查，它们不能反过来等自己的上级。 */
export const TURN_ENV = 'NOMI_PRE_PUSH_TURN'

const HOLDER = `
const alive = () => { try { process.kill(Number(process.argv[1]), 0); return true } catch { return false } }
if (alive()) { process.stdout.write('turn'); setInterval(() => { if (!alive()) process.exit(0) }, 200) }
`

/** 等到轮到自己；返回「让给下一份」。CI 上、以及轮到的那一份自己起的子进程，不排。 */
export async function takeTurn(env = process.env) {
  if (env.CI === 'true' || env[TURN_ENV]) return async () => {}
  const say = (line) => console.error(line)
  const holder = spawn('python3', [WRAPPER, '--', process.execPath, '-e', HOLDER, String(process.pid)], {
    env: { ...env, NOMI_GATES_LOCK_PATH: env.NOMI_PRE_PUSH_LOCK_PATH ?? LOCK }, stdio: ['ignore', 'pipe', 'pipe'], ...processTreeSpawnOptions(),
  })
  const closed = new Promise((resolve) => { holder.on('close', resolve); holder.on('error', (error) => { say(error.message); resolve() }) })
  // 锁自己会报「前面还有 N 个（正在跑：pid / 工作树 / 已跑多久）；排队等待」，30 秒一次；这里只补一句它在等什么
  let told = false
  holder.stderr.on('data', (chunk) => {
    if (!told && String(chunk).includes('排队等待')) { told = true; say('[pre-push] 另一份推送检查正在跑，排在它后面（等待不算进超时）') }
    say(String(chunk).trimEnd())
  })
  const got = await Promise.race([new Promise((resolve) => { holder.stdout.once('data', () => resolve(true)) }), closed.then(() => false)])
  // 排队是为了不压垮机器，不是一道门：锁本身起不来（例如 Windows 商店的 python3 空壳）就说清楚、照跑，不能让这台机器从此推不了
  if (!got) { say('[pre-push] 排不了队（上面是原因），这次直接跑'); return async () => {} }
  env[TURN_ENV] = '1'
  return async () => { delete env[TURN_ENV]; killProcessTree(holder, 'SIGTERM'); await closed }
}
