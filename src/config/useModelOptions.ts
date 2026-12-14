import { useEffect, useSyncExternalStore } from 'react'
import type { ModelCatalogHealthDto } from '../workbench/api/modelCatalogApi'
import type { ModelOption, NodeKind } from './models'
import {
  type CollectionRemoteState,
  type EmptyCatalogReason,
  type ModelCatalogStatus,
} from './modelCatalogStatus'
import {
  getCatalogStoreGeneration,
  getCatalogStoreState,
  hydrateModelCatalog,
  hydrateModelCatalogBucket,
  selectModelOptionsState,
  subscribeCatalogStore,
  type CatalogStoreState,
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
  deriveCatalogCollectionState,
  deriveModelCatalogStatus,
  isConfirmedEmptyCatalogStatus,
  normalizeCatalogLoadError,
  type CollectionRemoteState,
  type EmptyCatalogReason,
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
  catalogState: CollectionRemoteState<ModelOption, Error, EmptyCatalogReason>
  error: Error | null
  healthError: Error | null
  loading: boolean
  health: ModelCatalogHealthDto | null
  status: ModelCatalogStatus
  statusMessage: string
}

/**
 * 单一目录状态机（`modelCatalogCache.ts`）的薄投影 hook：
 * 零 `useState` 副本、零 `30×500ms` 轮询循环、零 DOM 双事件监听。
 */
export function useModelOptionsState(kind?: NodeKind, requiredMode?: ModelQueryMode): ModelOptionsState {
  const getSnapshot = () => selectModelOptionsState(kind, requiredMode)
  const state = useSyncExternalStore(subscribeCatalogStore, getSnapshot, getSnapshot)
  const generation = useSyncExternalStore(subscribeCatalogStore, getCatalogStoreGeneration, getCatalogStoreGeneration)

  useEffect(() => {
    void hydrateModelCatalogBucket(kind, requiredMode)
  }, [kind, requiredMode, generation])

  return state
}

export function useCatalogStoreState(): CatalogStoreState {
  const state = useSyncExternalStore(subscribeCatalogStore, getCatalogStoreState, getCatalogStoreState)
  const fullModelsLoaded = state.status === 'ready' ? state.data.fullModelsLoaded : false
  const generation = useSyncExternalStore(subscribeCatalogStore, getCatalogStoreGeneration, getCatalogStoreGeneration)
  useEffect(() => {
    if (state.status === 'uninitialized') {
      void hydrateModelCatalog()
    } else if (state.status === 'ready' && !fullModelsLoaded) {
      void hydrateModelCatalog({ force: true })
    }
  }, [state.status, fullModelsLoaded, generation])
  return state
}

export function useModelOptions(kind?: NodeKind, requiredMode?: ModelQueryMode): ModelOption[] {
  const state = useModelOptionsState(kind, requiredMode)
  // 读失败但手里还有上一份清单时不抛：界面照常用，原因由 status 交出去。
  if (state.error && state.options.length === 0) throw state.error

  return state.options
}
