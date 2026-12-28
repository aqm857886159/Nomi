// 外部（MCP / 能力核 / 自动成片）碰一个项目内容的唯一入口：每一次读、每一次写都在**动手那一刻**问同一份登记
// （canvasReadSurfaceRegistry 的 projectPresence），不在请求开头定死走哪条路——等创作者确认的那段时间里，项目可能刚被打开或关上。
//
//   开着     → 交给窗口改（窗口里那份是现值，直接写盘会被它下一次保存整份盖掉）；
//   没开     → 在盘上改，锁内从现值推；
//   正在打开 → 等它开完或没开成，再按那时的样子走。打开已经在读盘了，这时写盘，新内容会被打开后的第一次保存盖掉。
//
// 「看一眼没开」和「排进写盘队列」在同一拍里，中间没有 await；打开项目的读盘先登记再等队列清空（readForOpening）。
// 所以外部那一笔要么被这次打开读到，要么等到打开之后交给窗口，没有第三种。
import { updateProject, type ProjectRecord } from '../projects/repository'
import { SurfacePortError, type CanvasReadSurfaceRegistry } from './canvasReadSurfaceRegistry'
import { canvasReadSurfaceRuntime } from './canvasReadSurfaceRuntime'
import { ProjectNotOpenInWindowError } from './rendererBridge'
import { throwIfRequestAborted } from './rpcError'

/** 等一次打开结束的上限。比回环 RPC 自己的等待短，调用方拿得到「没写进去」而不是断线。 */
const PROJECT_OPENING_WAIT_MS = 30_000
/** 登记说开着、窗口说还不能写（刚提交、它还没接手完；或它正要离开）：登记一变就再判，没变也隔这么久再问一次。 */
const WINDOW_NOT_READY_RECHECK_MS = 250

type ProjectWindowState = Pick<CanvasReadSurfaceRegistry, 'projectPresence' | 'lifecycleVersion' | 'waitForLifecycleChange'>

type OutsideAccess = Readonly<{
  projectId: string
  /** 请求方还在不在；断开之后绝不再写。 */
  signal?: AbortSignal
  windowState?: ProjectWindowState
}>

type Settled<W, D> = { where: 'window'; result: W } | { where: 'disk'; result: D }

async function atTheMomentOfUse<W, D>(
  { projectId, signal, windowState = canvasReadSurfaceRuntime.registry }: OutsideAccess,
  inWindow: () => Promise<W>,
  /** 同步调用、第一步就排进写盘队列（或开始读）；不许先 await 别的。 */
  onDisk: () => Promise<D>,
  waitForOpening: boolean,
): Promise<Settled<W, D>> {
  let deadline: AbortSignal | undefined
  for (;;) {
    let recheck: AbortSignal | undefined
    throwIfRequestAborted(signal)
    const seen = windowState.lifecycleVersion()
    const presence = windowState.projectPresence(projectId)
    if (presence === 'closed' || (presence === 'opening' && !waitForOpening)) return { where: 'disk', result: await onDisk() }
    if (presence === 'open') {
      try {
        return { where: 'window', result: await inWindow() }
      } catch (error) {
        // 窗口说「这个项目此刻不在我这儿」：它没有执行，所以可以再判一次。
        if (!(error instanceof ProjectNotOpenInWindowError)) throw error
        recheck = AbortSignal.timeout(WINDOW_NOT_READY_RECHECK_MS)
      }
    }
    deadline ??= AbortSignal.timeout(PROJECT_OPENING_WAIT_MS)
    await windowState.waitForLifecycleChange(seen, AbortSignal.any([deadline, signal, recheck].filter((each) => each !== undefined)))
    throwIfRequestAborted(signal)
    if (deadline.aborted) throw new SurfacePortError('surface_port_suspended')
  }
}

/** 读：开着读窗口里的现值，没开读盘。读到的只是算改动的底稿，不必等打开结束。 */
export function readProjectFromOutside<W, D>(access: OutsideAccess, inWindow: () => Promise<W>, onDisk: () => Promise<D>): Promise<W | D> {
  return atTheMomentOfUse(access, inWindow, onDisk, false).then(({ result }) => result)
}

type DiskChange = (current: ProjectRecord) => ProjectRecord | null

/** 仅在实际走磁盘时同步准备锁外数据，随后立即入队，锁内从最新记录算出改动。 */
export async function writeProjectFromOutside<W>(
  access: OutsideAccess,
  inWindow: () => Promise<W>,
  change: DiskChange | { prepare: () => DiskChange },
): Promise<Settled<W, ProjectRecord>> {
  const settled = await atTheMomentOfUse(access, inWindow, () => {
    const apply = typeof change === 'function' ? change : change.prepare()
    return updateProject(access.projectId, apply)
  }, true)
  if (settled.where === 'window') return settled
  if (!settled.result) throw new Error(`项目不存在: ${access.projectId}`)
  return { where: 'disk', result: settled.result }
}
