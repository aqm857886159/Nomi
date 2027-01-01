import { ignoreExpectedError } from '../../../electron/shared/expectedError'
import { logRendererError } from '../../desktop/rendererLog'
import { acknowledgeUnsavedProjects, subscribeUnsavedProjects, unsavedProjects } from './workbenchProjectSession'

declare const exitPass: unique symbol
/**
 * 「这个项目可以放手了」的条子。让窗口放开一个项目的两个口（suspendProjectSession / releaseProjectSession）
 * 都要它，而它只能从这个文件里拿：没问过存没存上就换项目、回项目库的写法编译不过。
 */
export type ProjectExitPass = Readonly<{ [exitPass]: true }>
const PASS = Object.freeze({}) as ProjectExitPass

/**
 * 离开当前项目的每一条路（换项目、回项目库、关软件、硬重载）只在这里判一次：存上了就走，没存上就停下，
 * 红字里给出路。「仍然离开」永远在场——不许因为存不上把人锁在原地。
 */
export type ProjectExit = Readonly<{
  trigger: 'switch' | 'leave' | 'window-close' | 'hard-reload'
  projectId: string
  name?: string
  save: () => Promise<unknown>
  proceed: (pass: ProjectExitPass) => unknown
  /** 「再存一次」：把这条路原样再走一遍。 */
  again: () => unknown
  leaveAnyway: (pass: ProjectExitPass) => unknown
  /** 走了内存就没了（关软件、重载）。换项目和回项目库时那份还留着。 */
  losesDraft?: boolean
}>

/** 离开前删对话没删成：不是存盘的事，没有欠账，内容照常存了。 */
export class LaneDeleteUnfinished extends Error {
  constructor(cause: unknown) {
    super('lane delete unfinished', { cause })
    this.name = 'LaneDeleteUnfinished'
  }
}

/** `stepOnly` = 拦下来的不是存盘欠账：没有「另存一份」可给，也没有改动留在软件里。 */
type BlockedExit = Omit<ProjectExit, 'leaveAnyway'> & { error: unknown; stepOnly: boolean; leaveAnyway: () => unknown }

let blocked: BlockedExit | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
function setBlocked(next: BlockedExit | null): void {
  blocked = next
  listeners.forEach((listener) => listener())
}
export const blockedExit = (): BlockedExit | null => blocked
export const subscribeBlockedExit = subscribe
export const clearBlockedExit = (): void => setBlocked(null)

// 欠账在后台补上了，那条「走不了」也就没了。
subscribeUnsavedProjects(() => { if (blocked && !blocked.stepOnly && unsavedProjects().length === 0) setBlocked(null) })

export async function leaveWhenSaved(exit: ProjectExit): Promise<ProjectExitPass | null> {
  try {
    await exit.save()
  } catch (error) {
    logRendererError('project-save-failed', error, { trigger: exit.trigger })
    // 「仍然离开」是人点的：条子只在这里发。
    const stepOnly = error instanceof LaneDeleteUnfinished || unsavedProjects().length === 0
    setBlocked({ ...exit, error, stepOnly, leaveAnyway: () => { setBlocked(null); return exit.leaveAnyway(PASS) } })
    return null
  }
  setBlocked(null)
  await exit.proceed(PASS)
  return PASS
}

/** 「仍然离开」时当前项目的订阅要解掉：认账，解绑（那次保存还会失败，内容由保存队列留着）。 */
export async function setAsideUnsaved(unbind?: (() => Promise<void>) | null): Promise<void> {
  acknowledgeUnsavedProjects()
  await unbind?.().catch((error) => ignoreExpectedError('unsaved-project-set-aside', error))
}

/**
 * 打开另一个项目之前拿条子。手上没开着别的（或是同一个项目按盘上内容重读——那是外部改动撞了保存之后的恢复路，
 * 问了就永远回不来）直接给；换项目要先存上，或者人点了「仍然离开」。
 */
export async function passToOpen(input: {
  leaving: Readonly<{ id: string; name?: string }> | null | undefined
  nextProjectId: string
  unbind: (() => Promise<void>) | null | undefined
  save: (unbind: () => Promise<void>) => Promise<unknown>
  again: () => unknown
  leaveAnyway: () => unknown
}): Promise<ProjectExitPass | null> {
  const { leaving, nextProjectId, unbind } = input
  if (!leaving || !unbind || leaving.id === nextProjectId) return PASS
  return leaveWhenSaved({
    trigger: 'switch', projectId: leaving.id, name: leaving.name, save: () => input.save(unbind), proceed: () => {},
    again: input.again, leaveAnyway: input.leaveAnyway,
  })
}

/** 删项目：人已经在确认框里点过「删」，这份内容本来就不要了。 */
export const passForDeletedProject = (): ProjectExitPass => PASS
