import { spawn, spawnSync } from 'node:child_process'
import readline from 'node:readline'

/** 子进程必须自成进程组，超时时才能在 POSIX 上一次终止整个后代树。 */
export function processTreeSpawnOptions() {
  return process.platform === 'win32' ? {} : { detached: true }
}

/** 终止自己创建的进程及其后代；活进程不是组长时显式报调用方误用。 */
export function killProcessTree(child, signal = 'SIGKILL') {
  const pid = child?.pid
  // 测试替身没有 pid 时仍保留 ChildProcess 的信号语义；真实 spawn 必须带 pid 才能进入这里。
  if (!pid) return child?.kill?.(signal) ?? false
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    } else {
      process.kill(-pid, signal)
    }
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
  for (const pid of trees) killProcessTree({ pid })
}
