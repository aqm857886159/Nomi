import { declareStoreLifetime } from '../../project/storeLifetime'
import { create } from 'zustand'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { AssetLocalizationEvent } from '../../../desktop/bridge'

/**
 * 导入中节点的进度真相（渲染侧）。
 *
 * 为什么单独一份而不是塞进节点 meta：拷 1.38GB 会连发上百条，写进画布 store 就是上百次持久化 +
 * 全画布重渲染。这里只活在内存、只被那张卡订阅，导入结束即清。
 *
 * `previewUrl` 是主进程在**拷贝开始前**从源文件派生的那一帧（图片缩 1024 / 视频抽首帧），
 * 拷完它会被认领成这份素材的正式画布预览——所以渐显完就是真预览，不再切一次图。
 */
export type AssetImportProgress = {
  copiedBytes: number
  totalBytes: number
  previewUrl?: string
  /**
   * 这一刻在干什么。老主进程不发这一格 → 按 `copying` 读，行为和以前一样。
   * 类型直接取自事件契约：阶段词表只有那一个 owner，抄一份就是等着两边哪天不一样。
   */
  phase?: AssetLocalizationEvent['phase']
}

type AssetImportProgressState = {
  byNode: Record<string, AssetImportProgress>
  /** 已经收尾的节点：预览是和拷贝并行派生的，可能在收尾之后才到，不能让它复活一条死进度。 */
  settled: Record<string, true>
  report: (nodeId: string, progress: AssetImportProgress) => void
  clear: (nodeId: string) => void
}

export const useAssetImportProgressStore = create<AssetImportProgressState>((set) => ({
  byNode: {},
  settled: {},
  report: (nodeId, progress) => set((state) => {
    // 只有开场事件代表一次新导入。转换从零开始时仍属于同一轮，沿用已有预览。
    if (progress.phase === 'preparing' && progress.copiedBytes === 0) {
      const settled = { ...state.settled }
      delete settled[nodeId]
      return { settled, byNode: { ...state.byNode, [nodeId]: progress } }
    }
    if (state.settled[nodeId]) return state
    const previous = state.byNode[nodeId]
    // 只在同一阶段内比较进度。复制和转换的分母不同。
    const copiedBytes = previous && previous.phase === progress.phase
      ? Math.max(previous.copiedBytes, progress.copiedBytes) : progress.copiedBytes
    return { byNode: { ...state.byNode, [nodeId]: { ...progress, copiedBytes, previewUrl: progress.previewUrl ?? previous?.previewUrl } } }
  }),
  clear: (nodeId) => set((state) => {
    const byNode = { ...state.byNode }
    delete byNode[nodeId]
    return { byNode, settled: { ...state.settled, [nodeId]: true } }
  }),
}))

/** 导入进度比例（0..1）。总字节还不知道时算 0：一个格子都不显，而不是假装满了。 */
export function importRevealRatio(progress: AssetImportProgress | undefined): number {
  if (!progress || !(progress.totalBytes > 0)) return 0
  return Math.max(0, Math.min(1, progress.copiedBytes / progress.totalBytes))
}

let detach: (() => void) | undefined

/** 幂等：导入路径启动时接上主进程的拷贝进度广播（生成本地化那种不带 bytes 的事件不归这里管）。 */
export function ensureAssetImportProgressBridge(): void {
  if (detach) return
  const subscribe = getDesktopBridge()?.assets?.onLocalizationStarted
  if (!subscribe) return
  detach = subscribe((event: AssetLocalizationEvent) => {
    if (typeof event?.totalBytes !== 'number' || typeof event?.copiedBytes !== 'number') return
    useAssetImportProgressStore.getState().report(event.nodeId, {
      copiedBytes: event.copiedBytes,
      totalBytes: event.totalBytes,
      ...(event.phase ? { phase: event.phase } : {}),
      ...(event.previewUrl ? { previewUrl: event.previewUrl } : {}),
    })
  })
}

/** @internal 只给测试用 */
export function __detachAssetImportProgressBridgeForTests(): void {
  detach?.()
  detach = undefined
  useAssetImportProgressStore.setState({ byNode: {}, settled: {} })
}

/**
 * C1 寿命声明：按**节点 id** 存的导入进度。节点 id 是项目内的标识，换项目后同一个 id
 * 指的是别的东西——留着就是把上一个项目的进度条画到新项目的节点上。
 */
declareStoreLifetime({
  store: 'useAssetImportProgressStore',
  fields: { byNode: 'project', settled: 'project' },
  releaseProject: () => useAssetImportProgressStore.setState({ byNode: {}, settled: {} }),
})
