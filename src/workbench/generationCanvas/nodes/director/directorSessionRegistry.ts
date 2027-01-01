import { produce } from 'immer'
import { flushEmbeddedEditors } from '../../agent/embeddedEditorFlush'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import type { CanvasMutationOptions } from '../../store/canvasGuards'
import { DIRECTOR_PROJECT_META_KEY } from './model/directorNodeMeta'
import { normalizeDirectorProject } from './model/directorProject'
import { withDirectorOutput, type DirectorNewOutput } from './model/storeOutputActions'
import type { DirectorProject } from './model/directorTypes'
import type { DirectorStore } from './model/directorStore'
import type { DirectorShotFocus } from './model/directorShotFocus'

type Session = {
  store: DirectorStore
  defaultSceneName: string
  /** Persist the same export that the mounted editor now owns. */
  onExternalProjectChange?: (project: DirectorProject, options?: CanvasMutationOptions) => void
  /** 3D-BOX: which planned shots the user has selected right now (Agent send reads it; the composer tag subscribes). */
  shotFocus?: () => DirectorShotFocus | null
  /** Clear that selection (the tag's ×): the editor's selection is the one owner, so the tag never keeps its own copy. */
  clearShotFocus?: () => void
  /** Notify when the editor state behind shotFocus may have changed. */
  subscribe?: (listener: () => void) => () => void
}
const sessions = new Map<string, Session>()
const focusListeners = new Set<() => void>()
const notifyFocus = () => { for (const listener of [...focusListeners]) listener() }

export function registerDirectorSession(nodeId: string | undefined, session: Session): () => void {
  if (!nodeId) return () => undefined
  sessions.set(nodeId, session)
  const unsubscribe = session.subscribe?.(notifyFocus)
  notifyFocus()
  return () => {
    unsubscribe?.()
    if (sessions.get(nodeId) === session) sessions.delete(nodeId)
    notifyFocus()
  }
}

const nodeById = (nodeId: string) => useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)

/** 值为 undefined 的键 = 删掉。总是接着节点最新的 meta 写。 */
function patchNodeMeta(nodeId: string, patch: Record<string, unknown>, options?: CanvasMutationOptions): void {
  const node = nodeById(nodeId)
  if (!node || Object.keys(patch).length === 0) return
  const meta: Record<string, unknown> = { ...(node.meta ?? {}), ...patch }
  for (const [key, value] of Object.entries(patch)) if (value === undefined) delete meta[key]
  useGenerationCanvasStore.getState().updateNode(nodeId, { meta }, options)
}

/**
 * 编辑器外面要读这个节点的工程时问这里。编辑器开着时它的 store 才是真相（节点 meta 最多落后一个空闲保存周期），
 * 关着读节点 meta。拿节点 meta 上的旧工程整份写回，会把用户还没落盘的手改冲掉，撤销也找不回。
 */
export function readDirectorProject(nodeId: string): DirectorProject {
  return sessions.get(nodeId)?.store.getState().exportProject()
    ?? normalizeDirectorProject(nodeById(nodeId)?.meta?.[DIRECTOR_PROJECT_META_KEY])
}

/** 整份换工程，只给 director.write 用：传进来的那份必须是从 readDirectorProject 当场算出来的。 */
export function replaceDirectorProject(nodeId: string, project: DirectorProject, metaPatch: Record<string, unknown>): void {
  const session = sessions.get(nodeId)
  if (!session) {
    patchNodeMeta(nodeId, { ...metaPatch, [DIRECTOR_PROJECT_META_KEY]: project })
    return
  }
  session.store.getState().loadProject(project, session.defaultSceneName, { keepView: true })
  // External AI/stage writes must cross the node boundary immediately. Waiting for
  // the editor's idle save leaves a reload/close window where the old node meta wins.
  session.onExternalProjectChange?.(session.store.getState().exportProject())
  patchNodeMeta(nodeId, metaPatch)
}

/** 系统写节点：不是他做的事，画布那本撤销账也不记（记了，他按一次撤销退掉的是一张他没做过的图）。 */
const BACKGROUND_WRITE: CanvasMutationOptions = { history: false, origin: 'runtime' }

/** 后台出完一件图或片：只把这一件加进清单。编辑器开着时手改和撤销历史原样留着，导演台和画布两边都不占撤销步。 */
export function addDirectorOutput(nodeId: string, output: DirectorNewOutput, metaPatch: Record<string, unknown> = {}): void {
  const session = sessions.get(nodeId)
  if (!session) {
    const project = produce(readDirectorProject(nodeId), withDirectorOutput(output))
    patchNodeMeta(nodeId, { ...metaPatch, [DIRECTOR_PROJECT_META_KEY]: project }, BACKGROUND_WRITE)
    return
  }
  // 他还没落盘的手改先按他自己的保存写进节点，下面那一笔才只带后台这一件。
  flushEmbeddedEditors()
  session.store.getState().addBackgroundOutput(output)
  session.onExternalProjectChange?.(session.store.getState().exportProject(), BACKGROUND_WRITE)
  patchNodeMeta(nodeId, metaPatch, BACKGROUND_WRITE)
}

export function hasDirectorSession(nodeId: string): boolean {
  return sessions.has(nodeId)
}

export function subscribeDirectorShotFocus(listener: () => void): () => void {
  focusListeners.add(listener)
  return () => { focusListeners.delete(listener) }
}

export function clearDirectorShotFocus(): void {
  for (const session of sessions.values()) session.clearShotFocus?.()
}

/** The mounted editor's shot focus (one editor is open at a time; the newest registration wins). */
export function readDirectorShotFocus(): DirectorShotFocus | null {
  for (const session of [...sessions.values()].reverse()) {
    const focus = session.shotFocus?.()
    if (focus) return focus
  }
  return null
}
