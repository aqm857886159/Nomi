import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { win32 } from 'node:path'
import readline from 'node:readline'

/** 子进程必须自成进程组，超时时才能在 POSIX 上一次终止整个后代树。 */
export function processTreeSpawnOptions() {
  return process.platform === 'win32' ? {} : { detached: true }
}

const exited = child => child.exitCode != null || child.signalCode != null

// PID 只在发起 /T 时使用。重复收尾认原对象，不能向已退出对象的旧 pid 再发一次。
const windowsStops = new WeakMap()
export function stopWindowsTree(child, launch, systemRoot) {
  if (windowsStops.has(child)) return windowsStops.get(child)
  const stop = requestWindowsStop(child, launch, systemRoot)
  windowsStops.set(child, stop)
  return stop
}

async function requestWindowsStop(child, launch, systemRoot) {
  if (!Number.isSafeInteger(child.pid) || child.pid <= 0 || exited(child)) return false
  const deadline = new AbortController()
  const options = { signal: deadline.signal }
  const timer = setTimeout(() => deadline.abort(), 2_000)
  let helper
  try {
    // 不依赖待关闭程序的工作目录或 PATH。只操作本机指定 PID 的子树。
    if (!/^[a-z]:[\\/]/i.test(systemRoot ?? '')) throw new Error('SystemRoot unavailable')
    const cwd = win32.join(systemRoot, 'System32')
    helper = launch(win32.join(cwd, 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], {
      cwd, shell: false, windowsHide: true, stdio: 'ignore',
    })
    // 断管看守只有已登记的 PID，只能核工具回执。握有 ChildProcess 的调用方还要核根退出。
    await Promise.all([
      once(helper, 'close', options).then(([code]) => {
        if (code !== 0) throw new Error('taskkill exit ' + code)
      }),
      child.once && !exited(child) ? once(child, 'exit', options) : undefined,
    ])
    return true
  } catch (error) {
    console.error('[processTree] Windows cleanup unconfirmed:', error.code ?? error.message)
    // 超时时只结束本次的辅助程序。根句柄兜底不等于子树已经停完，仍返回失败。
    for (const target of [helper, child]) {
      if (!target?.pid || !target.kill || exited(target) || target.killed) continue
      target.once?.('error', () => {})
      try { target.kill('SIGKILL') } catch { /* 未确认 */ }
    }
    helper?.unref()
    return false
  } finally {
    clearTimeout(timer)
    deadline.abort()
  }
}

/** Windows 返回 Promise<boolean>，等待系统工具与自己创建的进程。POSIX 保留同步信号及组长检查。 */
export function killProcessTree(child, signal = 'SIGKILL') {
  const pid = child?.pid
  // 测试替身没有 pid 时仍保留 ChildProcess 的信号语义；真实 spawn 必须带 pid 才能进入这里。
  if (!pid) return child?.kill?.(signal) ?? false
  if (process.platform === 'win32') return stopWindowsTree(child, spawn, process.env.SystemRoot)
  try {
    process.kill(-pid, signal)
    return true
  } catch (error) {
    // macOS：组里只剩退出了还没收尸的进程时，对整组发信号报 EPERM 而不是成功。自己起的进程不会真没权限，所以就是没有活的可杀了。
    if (error?.code === 'EPERM') return false
    if (error?.code === 'ESRCH') {
      if (child?.exitCode === null && child?.signalCode === null) {
        throw new Error('killProcessTree: live child is not a process-group leader; spawn it with processTreeSpawnOptions()', { cause: error })
      }
      return false
    }
    throw error
  }
}

/**
 * 看守：自成一组的子进程，起它的人没了它也不会跟着没（2026-12-27：推送前钩子崩掉或被外面杀掉，类型检查等四个进程还跑了十分钟）。
 * 所以起一个就登记一个；起它的人不管怎么没的（崩了、SIGKILL、终端关了），管道一断，看守把还登记着的整组杀掉。
 */
export function startTreeGuard() {
  const code = `import(${JSON.stringify(import.meta.url)}).then((lib) => lib.guardTrees())`
  const guard = spawn(process.execPath, ['-e', code], { detached: true, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
  guard.unref()
  guard.stdin.unref()
  guard.on('error', () => {})
  guard.stdin.on('error', () => {})
  const tell = (sign, child) => { if (child.pid) guard.stdin.write(`${sign}${child.pid}\n`) }
  return { track: (child) => tell('+', child), release: (child) => tell('-', child) }
}

export async function guardTrees(input = process.stdin) {
  const trees = new Set()
  for await (const line of readline.createInterface({ input })) {
    if (line.startsWith('+')) trees.add(Number(line.slice(1)))
    else trees.delete(Number(line.slice(1)))
  }
  const results = await Promise.all([...trees].map(pid => killProcessTree({ pid })))
  if (process.platform === 'win32' && results.includes(false)) process.exitCode = 1
}
