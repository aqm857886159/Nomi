import { useEffect, useState } from 'react'
import type { ModelCatalogHealthDto } from '../workbench/api/modelCatalogApi'
import type { ModelOption, NodeKind } from './models'
import {
  deriveModelCatalogStatus,
  normalizeCatalogLoadError,
  resolveCatalogKind,
  type ModelCatalogStatus,
} from './modelCatalogStatus'
import {
  MODEL_REFRESH_EVENT,
  getCatalogHealth,
  peekCatalogHealth,
  peekCatalogModelOptions,
  optionsAfterReadFailure,
  preloadModelOptions,
  subscribeCatalogCache,
  type ModelQueryMode,
} from './modelCatalogCache'

// 重导出：实现已拆到兄弟模块（resolvers / mappers / status / cache），
// 现役调用方沿用 useModelOptions.ts 的 import 路径；退役的名字过滤不再导出。
export {
  MODEL_REFRESH_EVENT,
  notifyModelOptionsRefresh,
  preloadModelOptions,
  resolveExecutableImageModel,
} from './modelCatalogCache'
export {
  deriveModelCatalogStatus,
  normalizeCatalogLoadError,
  type ModelCatalogStatus,
} from './modelCatalogStatus'
export {
  inferImageModelVendor,
  findModelOptionByIdentifier,
  resolveExecutableImageModelFromOptions,
  type ResolvedExecutableImageModel,
} from './modelOptionResolvers'
export { toCatalogModelOptions } from './modelOptionMappers'

export type ModelOptionsState = {
  options: ModelOption[]
  error: Error | null
  healthError: Error | null
  loading: boolean
  health: ModelCatalogHealthDto | null
  status: ModelCatalogStatus
  statusMessage: string
}

/**
 * 拿到的永远是「现在就能跑」的那一份：没接入的供应商在 catalog 派生层就被
 * `keepUsableModelRows` 挡掉了（2026-09-06 用户拍板），这里没有放宽口，调用方也不需要自己再滤。
 */
export function useModelOptionsState(kind?: NodeKind, requiredMode?: ModelQueryMode): ModelOptionsState {
  // 同步首值：缓存里有就直接当初始 state（选中节点时 composer 重新挂载也拿得到），
  // 免得第一帧画「无模型·配置模型」（2026-10-11 走查第 4 条）。
  const [options, setOptions] = useState<ModelOption[]>(() => peekCatalogModelOptions(kind, requiredMode) ?? [])
  const [error, setError] = useState<Error | null>(null)
  const [healthError, setHealthError] = useState<Error | null>(null)
  // 健康度同理取内存首值：否则缓存全命中时也要多一轮「null → 对象」的重渲（每挂一次生成框就多一次提交）。
  const [health, setHealth] = useState<ModelCatalogHealthDto | null>(() => peekCatalogHealth())
  const [loading, setLoading] = useState(() => peekCatalogModelOptions(kind, requiredMode) === null)
  const [refreshSeq, setRefreshSeq] = useState(0)

  useEffect(() => {
    const cached = peekCatalogModelOptions(kind, requiredMode)
    if (cached && cached.length > 0) {
      // 有缓存就别归零：归零会让界面退回到「无模型」那一帧。空数组是「问过了、现在没有」，还要再问。
      setOptions(cached)
      setLoading(false)
      return
    }
    setOptions([])
    setError(null)
    setHealthError(null)
    setHealth(null)
    // null = 还没问过，才用骨架。[] = 问过且是空，模型钮留着。
    setLoading(cached === null)
  }, [kind, requiredMode])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handler = () => setRefreshSeq((prev) => prev + 1)
    window.addEventListener(MODEL_REFRESH_EVENT, handler)
    return () => window.removeEventListener(MODEL_REFRESH_EVENT, handler)
  }, [])

  useEffect(() => {
    let canceled = false
    let attempt = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    // 已有缓存值时**不要**翻回 loading：那会把真实芯片换成骨架（同一类闪烁的另一面）。
    const applyPeek = (): boolean => {
      const next = peekCatalogModelOptions(kind, requiredMode)
      if (!next || next.length === 0) return false
      setOptions(next)
      setError(null)
      const healthNow = peekCatalogHealth()
      if (healthNow) setHealth(healthNow)
      setLoading(false)
      return true
    }
    if (peekCatalogModelOptions(kind, requiredMode) === null) setLoading(true)

    const run = async (): Promise<void> => {
      if (applyPeek()) return
      let catalogOptions: ModelOption[] = []
      let failed = false
      try {
        catalogOptions = await preloadModelOptions(kind, requiredMode)
        if (canceled) return
        setError(null)
        setOptions(catalogOptions)
      } catch (caught: unknown) {
        if (canceled) return
        failed = true
        // 读失败不许把选项清空：留住上一份读成功的清单，把原因交给 error（界面说得出为什么）。
        // 从没读成功过才是空态——那时空态也带着原因，不假装有选项。
        setError(normalizeCatalogLoadError(caught))
        setOptions((current) => optionsAfterReadFailure(current, kind, requiredMode) as ModelOption[])
      }
      let healthNow: ModelCatalogHealthDto | null = null
      try {
        healthNow = await getCatalogHealth()
        if (canceled) return
        setHealth(healthNow)
        setHealthError(null)
      } catch (caught: unknown) {
        if (canceled) return
        failed = true
        setHealth(null)
        setHealthError(normalizeCatalogLoadError(caught))
      }
      if (canceled) return
      const accountModels = healthNow?.counts.enabledModels ?? 0
      const kindEnabled = healthNow?.byKind.find((item) => item.kind === resolveCatalogKind(kind))?.enabledModels
      const confirmedEmpty = Boolean(healthNow) && (accountModels === 0 || kindEnabled === 0)
      // 空清单且健康度还说「有模型」或健康度本身还没到：继续等，不要落成「连接模型」。
      // 这一轮已经问完：模型钮留着。再问发生在后台，不要把选择器换成骨架。
      setLoading(false)
      if (!failed && catalogOptions.length === 0 && !confirmedEmpty && attempt < 30) {
        attempt += 1
        timer = setTimeout(() => { void run() }, 500)
        return
      }
    }
    void run()
    const unsubscribe = subscribeCatalogCache(() => { applyPeek() })

    return () => {
      canceled = true
      if (timer) clearTimeout(timer)
      unsubscribe()
    }
  }, [kind, requiredMode, refreshSeq])

  const derived = deriveModelCatalogStatus({ kind, options, health, error, healthError, loading })
  return {
    options,
    error,
    healthError,
    loading,
    health,
    status: derived.status,
    statusMessage: derived.message,
  }
}

export function useModelOptions(kind?: NodeKind, requiredMode?: ModelQueryMode): ModelOption[] {
  const state = useModelOptionsState(kind, requiredMode)
  // 读失败但手里还有上一份清单时不抛：界面照常用，原因由 status 交出去。
  if (state.error && state.options.length === 0) throw state.error

  return state.options
}
