import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// 目录归属（2026-10-28）：本助手发放的每个目录，名字都是 nomi-<前缀>-p<创建者进程号>-<6 位随机>（前缀已以 nomi- 开头的不重复加）。
//
// 为什么：这些目录原来只靠创建者进程里的 process.once('exit') 清理。进程被 SIGKILL（门岗超时、手动杀、崩溃、断电）时它不会跑
// （Node 文档：'SIGKILL' cannot have a listener installed），目录既没人认领、也没人敢删——10-24 到 10-28 漏了 10 份、约 8.6G，
// 磁盘两天到 99%。把「谁建的」写进名字以后，「这个目录还有没有人要」就是个能确定回答的问题（创建者进程还活着吗），
// 不再依赖创建者活到最后。做法照 electron/assets/scratchCleanup.ts 的 `.nomi-upload-p<pid>-xxxxxx`；不共用那份实现的理由
// （TS 产品代码 vs 零依赖的纯 node 脚本，本文件被构建链和 electron-build.test.mjs 单文件拷贝）见 docs/engineering/self-written.json 的 test-temp-owner-reclaim。
//
// 回收和下面的退出钩子是同一件事的两半，不是两套：
//   · 创建者正常退出：退出钩子立刻删它自己登记在 owned 里的目录（即时清理，不等下一个进程）；
//   · 创建者没走到退出钩子（被杀）：由别人回收「创建者已死」的目录——下一个进程第一次分配时（见 makeTempDir），
//     或杀它的一方（本文件的 terminateAndReclaim，推送前门岗超时时调用）等整棵进程树没了之后。
// 两者作用在同一批带进程号的目录上；区别只在「谁来删、什么时候删」，没有第二份命名、登记或判据。
//
// 回收只认本仓库的名字——nomi- 开头、带 -p<进程号>-<6 位随机> 的尾巴（makeTempDir 给不以 nomi- 开头的前缀补上 nomi-，所以它发放的每个目录都认得出；
// 别的程序的目录哪怕形状碰巧一样，名字不以 nomi- 开头，不会被碰）——并且只动：创建者进程确实已死（kill(pid, 0) 报 ESRCH；
// EPERM 和一切未知错误都算活）、属主是当前用户、lstat 看是真目录（符号链接不动，也不跟进）的目录。
// 进程号被别的进程复用只会让回收变慢（把死进程当活），不会误删。
const REPO_PREFIX = 'nomi-'
const OWNER_NAME = /^nomi-(?:.*-)?p(\d{1,10})-[A-Za-z0-9]{6}$/

const owned = new Set()
// Windows 上 Electron 刚退出时，子进程还可能占着 user-data 里的文件（EBUSY / EPERM）；交给 Node 自带的重试，不手写等待。
const REMOVE_OPTIONS = Object.freeze({ recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
let installed = false
// 每个进程对每个临时根只回收一次：热循环里反复 makeTempDir 不会反复 readdir。
const swept = new Set()

function installExitCleanup() {
  if (installed) return
  installed = true
  process.once('exit', () => {
    for (const root of owned) fs.rmSync(root, REMOVE_OPTIONS)
    owned.clear()
  })
}

export function registerTestTemp(root) {
  owned.add(root)
  installExitCleanup()
  return root
}

function ownerOf(name) {
  const match = OWNER_NAME.exec(name)
  return match ? Number(match[1]) : null
}

/** 创建者确实不在了？只有 ESRCH 才算；EPERM（有这个进程、只是没权限）、非法进程号、一切未知错误都当「还在」，宁可不收。 */
export function ownerIsGone(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return error?.code === 'ESRCH'
  }
}

/**
 * 回收 base 下「创建者已死」的测试临时目录，返回删掉的目录名。读不了 base、删不掉某个目录（被占用 / 别的进程正在收同一个）都不抛：
 * 留给下一次。创建者就是本进程的不收（还在用，或者进程号被复用过——退出钩子 / 下一个进程会处理）。
 */
export function reclaimAbandonedTestTemp(base = os.tmpdir()) {
  let names
  try {
    names = fs.readdirSync(base)
  } catch {
    return []
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : null
  const reclaimed = []
  for (const name of names) {
    const owner = ownerOf(name)
    if (owner === null || owner === process.pid || !ownerIsGone(owner)) continue
    const dir = path.join(base, name)
    try {
      const stat = fs.lstatSync(dir)
      if (!stat.isDirectory() || (uid !== null && stat.uid !== uid)) continue
      // 创建者已死：被占用的目录不值得为它阻塞重试，下一次分配再收。
      fs.rmSync(dir, { recursive: true, force: true })
      reclaimed.push(name)
    } catch {
      // 下一次再收。
    }
  }
  return reclaimed
}

/** 杀完以后最多等多久让整棵进程树真的退出（SIGKILL 整组实测 1–17 毫秒；等不到就不回收，留给下一次分配）。 */
const TREE_GONE_WAIT_MS = 5_000
const TREE_GONE_POLL_MS = 10

/**
 * 这棵进程树退干净了吗？POSIX 子进程自成进程组（processTreeSpawnOptions），组里只要还剩一个成员（含还没被收尸的僵尸）
 * kill(-pgid, 0) 就不报 ESRCH；Windows 没有进程组，只看组长。
 */
async function treeGone(child, waitMs) {
  const pid = child?.pid
  if (!pid) return true
  const target = process.platform === 'win32' ? pid : -pid
  const giveUp = Date.now() + waitMs
  for (;;) {
    try {
      process.kill(target, 0)
    } catch (error) {
      if (error?.code === 'ESRCH') return true
    }
    if (Date.now() >= giveUp) return false
    await new Promise((resolve) => setTimeout(resolve, TREE_GONE_POLL_MS))
  }
}

/**
 * 终止进程树 → 等它们真的没了 → 回收被杀进程留下的测试临时目录。单门超时与整体超时两处都只走这一个口子（结构测试守着：
 * 本文件里 killProcessTree 的每一处调用都在这里，推送前门岗 scripts/pre-push-contracts.mjs 里一处直接杀树都没有）。
 *
 * 2026-12-05 从 pre-push-contracts.mjs 搬回这里（复盘 docs/engineering/direction-checks/2026-12-05-pre-push-timeout-soft-pass.md）：
 * 杀后回收是临时目录主人的事，留在门岗调度器里只会让两边的修补互相连坐。
 *
 * 为什么杀的一方要收：被 SIGKILL 的进程跑不了 _test-temp.mjs 的退出钩子，它建的目录（pre-push-contracts.node-test.mjs 整仓克隆 0.85G）
 * 就留在系统临时目录里——10-24 到 10-28 漏了 10 份、约 8.6G。目录名带创建者的进程号，所以这里调的就是 _test-temp.mjs 的同一个回收函数，
 * 不另写判据。创建目录的往往是被杀进程的后代（node --test 再起文件子进程），runner 只认识组长，所以不按组长的进程号点名，
 * 而是等整组退干净后回收「创建者已死」的全部目录。必须先等：SIGKILL 刚发出去时进程还没真的死（实测 40 次里 40 次
 * 孙进程与僵尸组长都还「活着」），此刻回收会把它们的目录当成还有人要。
 * 前提：runner 与被杀的子进程共用同一个临时根——runNode 只加门岗自己的环境变量，从不改 TMPDIR / TEMP / TMP；
 * 子进程自己换了临时根的，那个根里的目录留给它的下一次分配时回收。
 * 杀其它进程树的入口（git-hook 分发器、git-delivery 等）不在这里改：它们留下的目录由下一个进程第一次分配时回收。
 */
export async function terminateAndReclaim(children) {
  // 懒加载：本文件对 makeTempDir 的使用方保持零静态依赖（nightly-build-gate.node-test.mjs 会把它单文件拷走），只有真要杀树时才加载。
  const { killProcessTree } = await import('./lib/processTree.mjs')
  for (const child of children) killProcessTree(child, 'SIGKILL')
  const gone = (await Promise.all(children.map((child) => treeGone(child, TREE_GONE_WAIT_MS)))).every(Boolean)
  return { reclaimed: reclaimAbandonedTestTemp(), gone }
}

/** 超时输出末尾追加的一句：回收了几个；有进程树没退出就如实说「留给下一次」。 */
export const reclaimNote = ({ reclaimed, gone }) => [
  reclaimed.length > 0 ? `；已回收 ${reclaimed.length} 个被杀进程留下的临时目录` : '',
  gone ? '' : `；有进程树 ${TREE_GONE_WAIT_MS / 1000} 秒内没退出，它们的临时目录留给下一次分配时回收`,
].join('')

function sweepOnce(base) {
  if (swept.has(base)) return
  swept.add(base)
  reclaimAbandonedTestTemp(base)
}

/** nomi-<前缀>-p<进程号>-：前缀不以 nomi- 开头就补上，不以横线结尾也补一个，mkdtemp 再接 6 位随机。 */
function ownedPrefix(prefix) {
  const head = prefix.startsWith(REPO_PREFIX) ? prefix : `${REPO_PREFIX}${prefix}`
  return `${head}${head.endsWith('-') ? '' : '-'}p${process.pid}-`
}

// 返回解过符号链接的真路径：macOS 的 tmpdir 是 /var → /private/var 的链接，而 import.meta.url、
// git rev-parse --show-toplevel、子进程 cwd 拿到的都是真路径。返回链接路径时，拿它比路径的测试只在 Mac 上红，
// Linux CI 永远看不见（2026-10-08 迁到本助手时丢了四处各自的 realpath，三道门岗在 Mac 上红了十天）。
export function makeTempDir(prefix = 'nomi-test-', { retain = false } = {}) {
  const base = os.tmpdir()
  // Walkthrough evidence must remain readable after the process exits.
  if (retain) return fs.realpathSync(fs.mkdtempSync(path.join(base, prefix)))
  sweepOnce(base)
  return registerTestTemp(fs.realpathSync(fs.mkdtempSync(path.join(base, ownedPrefix(prefix)))))
}

export async function makeTempDirAsync(prefix = 'nomi-test-') {
  const base = os.tmpdir()
  sweepOnce(base)
  return registerTestTemp(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(base, ownedPrefix(prefix)))))
}

export function cleanupTestTemp(root) {
  if (!root) return
  owned.delete(root)
  fs.rmSync(root, REMOVE_OPTIONS)
}
